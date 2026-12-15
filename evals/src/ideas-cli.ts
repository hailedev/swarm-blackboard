import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import {
  calendarMonth,
  err,
  estimateInput,
  fitCall,
  isPaidProvider,
  ok,
  type Clock,
  type Model,
  type ResolvedModel,
  type Result,
  type Roster,
} from '@team/core';
import { SCENARIO_PRICING } from '@team/core/testing';
import {
  createCliLogger,
  createUuidV7Generator,
  loadRosterFile,
  ModelCallStore,
  monthlyBudgetFromEnv,
  openDatabase,
  SqliteSpendLedger,
  systemClock,
  type Env,
} from '@team/host';
import {
  createModelFactory,
  describeFactoryError,
  describeOllamaEmbedError,
  describeOllamaModel,
  describeOllamaPreflightError,
  embedWithOllama,
  listLoadedOllamaModels,
  listOllamaModels,
  patientFetch,
  PRICE_TABLE,
  probeOllamaThinking,
  traceModel,
  unloadOllamaModel,
  type Fetch,
} from '@team/providers';

import {
  baselineStandIn,
  DEFAULT_DATABASE_URL,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_PASS_CAP_USD,
  DEFAULT_RESULTS_DIR,
  gitCommit,
  integer,
  money,
  type EvalIo,
} from './cli';
import {
  aliasesOf,
  answerTokens,
  loadIdeasDesign,
  slotsOf,
  type IdeasDesignRecord,
} from './ideas-design';
import { runIdeasEmbed, type Embedder } from './ideas-embed';
import { createFakeEmbedder, createFakeIdeaModel, createFakeRater } from './ideas-fake';
import { ideasCallSchema, ideasPrompt, runIdeasGenerate } from './ideas-generate';
import { countCandidates, runIdeasJudge } from './ideas-judge';
import { runIdeasPairs } from './ideas-pairs';
import { drawsBySlot, slotState } from './ideas-pools';
import {
  DEFAULT_IDEA_PROBLEMS_DIR,
  heldOutFirst,
  loadIdeaProblems,
  type IdeaProblem,
} from './ideas-problems';
import {
  changedIdeaPrompts,
  DEFAULT_IDEA_PROMPTS_DIR,
  ideaPromptRefs,
  loadIdeaPrompts,
} from './ideas-prompts';
import { runIdeasRate } from './ideas-rate';
import {
  edgeFor,
  loadSameIdeaRules,
  PAIR_KINDS,
  pairKey,
  verdictsOf,
  type JudgePlan,
  type SameIdeaRecord,
} from './ideas-same';
import { blindFiles, doubtfulFiles, renderIdeasReport } from './ideas-report';
import {
  fileIdeasStore,
  spentOn,
  type DistancesRecord,
  type IdeasManifest,
  type IdeasStore,
  type RatingPlan,
} from './ideas-store';
import { summariseIdeas } from './ideas-summary';
import { describeTally } from './measure';
import {
  findMeasurementDir,
  ollamaSighting,
  recordSighting,
  thinksOnAnthropic,
} from './measure-cli';
import type { MonthGuard } from './pass';

// pnpm eval:ideas <generate|embed|pairs|rate|judge|report> — the side experiment on pools
// of ideas (ADR-0022). Six subcommands on one results folder, found by its label:
//
//   generate  every model makes its answers on every problem        (draws/)
//   embed     the distance between every two ideas of a problem     (distances/)
//   pairs     a rehearsal: a sample of pairs judged same or different, and the threshold
//             that separates them                                   (pairs/, threshold.json)
//   rate      every idea rated once, in batches that mix the arms   (ratings/)
//   judge     every pair of good ideas that share a pool and lie under the edge judged the
//             same idea or not, and some a second time (ADR-0024)   (judged/)
//   report    report.md, report.json, blind/ and doubtful/ from what is on disk
//
// What the measurement is comes from a design file (ideas-design.ts), read when it is first
// generated and copied into the manifest; the rules of the judging come from a file of their
// own (ideas-same.ts), read when the first problem is ready to be judged. `generate`,
// `pairs`, `rate` and `judge` are resumable and each has a dollar cap over the whole stage,
// across invocations. The wiring is that of `pnpm eval:measure`: the same roster, ledger and
// traced models.

const STAGES = ['generate', 'embed', 'pairs', 'rate', 'judge', 'report'] as const;
type Stage = (typeof STAGES)[number];

/** A local model writing a list of 32 ideas, or one that is slow, is given this long. */
const LOCAL_TIMEOUT_MS = 20 * 60_000;
/** Just under the five minutes after which Node's fetch drops a reply that is not streamed. */
const API_TIMEOUT_MS = 290_000;

export const IDEAS_USAGE = [
  'Usage: pnpm eval:ideas generate --label <name> --design <file> [--only <alias>,…] [--problems a,b]',
  '                                [--max-cost <usd>] [--yes]',
  '       pnpm eval:ideas embed    --label <name> [--problems a,b]',
  '       pnpm eval:ideas pairs    --label <name> [--closest N] [--max-cost <usd>] [--yes]',
  '       pnpm eval:ideas rate     --label <name> [--problems a,b] [--batches N] [--max-cost <usd>] [--yes]',
  '       pnpm eval:ideas judge    --label <name> [--rules <file>] [--problems a,b] [--batches N] [--max-cost <usd>] [--yes]',
  '       pnpm eval:ideas report   --label <name>',
  '',
  '  generate   every model of the design makes its answers: plain, briefed, and the list',
  '  embed      embed every idea and keep the distance between every two of a problem',
  '  pairs      have the rater judge a sample of pairs of the development problems, and fit the',
  '             distance under which two ideas are the same idea',
  '  rate       have the rater rate every idea once, in batches that mix every arm',
  '  judge      have the judge say, for every pair of good ideas that share a pool and lie under',
  '             the edge, whether they are the same idea; and for some pairs a second time',
  '  report     render report.md, report.json, blind/ and doubtful/ from what is on disk',
  '',
  '  --label <name>     names the results folder: <out>/<date>-<label>; a later stage finds it',
  '                     by the label, whatever the date',
  '  --design <file>    what the measurement is (ideas-design.ts). Read when it is first',
  '                     generated and copied into the manifest; it cannot be changed after',
  '  --only <alias>,…   only these models in this invocation of generate',
  '  --problems a,b     only these problems in this invocation; the measurement is of them all',
  '  --batches N        at most N batches in this invocation of rate or judge',
  '  --rules <file>     the rules of the judging (ideas-same.ts): the judge, the edge, the pairs',
  '                     to a call, the pairs judged twice. Kept in the manifest from the first',
  '                     invocation that has a problem embedded and rated; not changed after',
  "  --closest N        spread the sample of pairs over a problem's N closest pairs, in place of",
  "                     the design's: where the line falls is known only once the distances are",
  '  --sample <name>    a further sample of pairs beside the first, kept under this name:',
  '                     --per-problem N pairs a problem, of --two-models only, with distances',
  '                     --from <d> up to --to <d>. For checking that no pair past an edge is the same',
  `  --max-cost <usd>   cap on the whole stage, across every invocation of it (default ${String(DEFAULT_PASS_CAP_USD)})`,
  '  --dry-run          say what the stage would do and what it could cost at worst, and stop',
  '  --yes              skip the confirmation a paid stage asks for',
  '  --fake             scripted models; nothing is billed (results under <out>/fake)',
  '  --roster <file>, --db <url>, --out <dir>   as for pnpm eval',
  `  --problems-dir <dir>   the idea problems (default ${DEFAULT_IDEA_PROBLEMS_DIR})`,
  `  --prompts-dir <dir>    the generator, the briefs, the rater and the pair judge (default ${DEFAULT_IDEA_PROMPTS_DIR})`,
  '',
  '  A stage skips what is already on disk and tries again only what failed.',
];

const options = {
  label: { type: 'string' },
  design: { type: 'string' },
  only: { type: 'string' },
  problems: { type: 'string' },
  batches: { type: 'string' },
  closest: { type: 'string' },
  sample: { type: 'string' },
  rules: { type: 'string' },
  'two-models': { type: 'boolean', default: false },
  from: { type: 'string' },
  to: { type: 'string' },
  'per-problem': { type: 'string' },
  'max-cost': { type: 'string' },
  'dry-run': { type: 'boolean', default: false },
  yes: { type: 'boolean', default: false },
  fake: { type: 'boolean', default: false },
  roster: { type: 'string', default: 'agents.yaml' },
  db: { type: 'string' },
  'problems-dir': { type: 'string', default: DEFAULT_IDEA_PROBLEMS_DIR },
  'prompts-dir': { type: 'string', default: DEFAULT_IDEA_PROMPTS_DIR },
  out: { type: 'string' },
  help: { type: 'boolean', default: false },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof options; strict: true }>>['values'];

const list = (raw: string | undefined): string[] =>
  raw === undefined
    ? []
    : raw
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0);

const resolve = (roster: Roster, alias: string): Result<ResolvedModel, string> => {
  const resolved = baselineStandIn(roster, alias);
  if (!resolved.ok) return resolved;
  return resolved.value === null ? err(`unknown model alias "${alias}"`) : ok(resolved.value);
};

/** What stands behind every alias of a design, for the manifest and the report's header. */
const describeModels = (
  roster: Roster,
  design: IdeasDesignRecord,
): Result<Record<string, string>, string> => {
  const models: Record<string, string> = {};
  for (const [i, alias] of design.team.entries()) {
    const resolved = resolve(roster, alias);
    if (!resolved.ok) return err(`${design.file}: team: ${resolved.error}`);
    if (resolved.value.provider !== 'ollama' || resolved.value.think === true) {
      return err(
        `${design.file}: team: \`${alias}\` must be a local model that does not think (ADR-0022)`,
      );
    }
    models[alias] =
      `team member ${String(i + 1)}: ${resolved.value.provider}/${resolved.value.model}, not thinking`;
  }
  for (const { alias, briefed } of design.yardsticks) {
    const resolved = resolve(roster, alias);
    if (!resolved.ok) return err(`${design.file}: yardsticks: ${resolved.error}`);
    models[alias] =
      `yardstick: ${resolved.value.provider}/${resolved.value.model}${resolved.value.think === true ? ', thinking' : ''}; ${briefed ? 'everything a member makes' : 'the plain answers and the list'}`;
  }
  const rater = resolve(roster, design.rater.alias);
  if (!rater.ok) return err(`${design.file}: rater: ${rater.error}`);
  models['rater'] =
    `\`${design.rater.alias}\` (${rater.value.provider}/${rater.value.model}), ${String(design.rater.thinkingRoomTokens)} output tokens of room for its thinking`;
  models['embedder'] = `\`${design.embedder}\` on the Ollama server`;
  return ok(models);
};

interface Records {
  distances: DistancesRecord[];
  plans: RatingPlan[];
}

const readPerProblem = async (
  store: IdeasStore,
  problemIds: readonly string[],
): Promise<Records> => {
  const records: Records = { distances: [], plans: [] };
  for (const problemId of problemIds) {
    const distances = await store.readDistances(problemId);
    if (distances !== undefined) records.distances.push(distances);
    const plan = await store.readRatingPlan(problemId);
    if (plan !== undefined) records.plans.push(plan);
  }
  return records;
};

/** Renders the report of what is on disk: report.md, report.json, and blind/ once there is a verdict. */
export const writeIdeasReport = async (
  dir: string,
  store: IdeasStore,
  manifest: IdeasManifest,
  problems: readonly IdeaProblem[],
): Promise<void> => {
  const draws = await store.listDraws();
  const { distances, plans } = await readPerProblem(
    store,
    problems.map((p) => p.id),
  );
  const judgePlans: JudgePlan[] = [];
  for (const problem of problems) {
    const plan = await store.readJudgePlan(problem.id);
    if (plan !== undefined) judgePlans.push(plan);
  }
  const judgedBatches = await store.listJudgedBatches();
  const summary = summariseIdeas({
    manifest,
    problems,
    draws,
    distances,
    plans,
    ratingBatches: await store.listRatingBatches(),
    pairBatches: await store.listPairBatches(),
    fitted: await store.readThreshold(),
    judgePlans,
    judgedBatches,
  });
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'report.md'), renderIdeasReport(summary), 'utf8');
  await writeFile(join(dir, 'report.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  const blind = blindFiles(summary, problems, draws);
  if (blind !== null) {
    await mkdir(join(dir, 'blind'), { recursive: true });
    for (const file of blind.problems) {
      await writeFile(join(dir, 'blind', file.name), file.text, 'utf8');
    }
    await writeFile(join(dir, 'blind', 'key.md'), blind.key, 'utf8');
  }
  // Doubtful pairs for a person to mark, once the judge has judged some (ADR-0024).
  const doubtful = doubtfulFiles(
    summary,
    problems,
    draws,
    judgePlans.flatMap((plan) => {
      const verdicts = verdictsOf(plan, judgedBatches);
      const second = new Map(
        verdicts.repeated.map((again) => [pairKey(again.pair.a, again.pair.b), again.second]),
      );
      return verdicts.judged.map(({ pair, same }) => {
        const again = second.get(pairKey(pair.a, pair.b));
        return {
          problemId: plan.problemId,
          ...pair,
          same,
          ...(again === undefined ? {} : { second: again }),
        };
      });
    }),
  );
  if (doubtful !== null) {
    await mkdir(join(dir, 'doubtful'), { recursive: true });
    await writeFile(join(dir, 'doubtful', 'pairs.md'), doubtful.pairs, 'utf8');
    await writeFile(join(dir, 'doubtful', 'key.md'), doubtful.key, 'utf8');
  }
};

export const ideasMain = async (
  argv: readonly string[],
  io: EvalIo,
  env: Env = {},
  clock: Clock = systemClock,
  /** Test seam: the fetch the Ollama server is asked with. */
  seams: { fetch?: Fetch } = {},
): Promise<number> => {
  const usage = (message?: string): number => {
    if (message !== undefined) io.write(message);
    IDEAS_USAGE.forEach((line) => {
      io.write(line);
    });
    return message === undefined ? 0 : 2;
  };
  const refuse = (...lines: string[]): number => {
    lines.forEach((line) => {
      io.write(line);
    });
    return 2;
  };
  const [stageArg, ...rest] = argv;
  let values: Values;
  try {
    values = parseArgs({
      args: stageArg !== undefined && stageArg.startsWith('-') ? [...argv] : rest,
      options,
      strict: true,
    }).values;
  } catch (cause) {
    return usage(cause instanceof Error ? cause.message : 'bad arguments');
  }
  if (values.help) return usage();
  const stage: Stage | undefined = STAGES.find((s) => s === stageArg);
  if (stage === undefined) return usage(`say what to do: ${STAGES.join(', ')}`);
  if (values.label === undefined || values.label === '') return usage('--label is required');
  const label = values.label;

  const cap = money(values['max-cost'], '--max-cost', DEFAULT_PASS_CAP_USD);
  if (!cap.ok) return refuse(cap.error);
  const batches = integer(values.batches, '--batches', 0);
  if (!batches.ok) return refuse(batches.error);
  if (values.batches !== undefined && batches.value < 1) {
    return refuse('--batches must be at least 1');
  }
  const closest = integer(values.closest, '--closest', 0);
  if (!closest.ok) return refuse(closest.error);
  if (values.closest !== undefined && (stage !== 'pairs' || closest.value < 1)) {
    return refuse('--closest goes with pairs, and must be at least 1');
  }
  // A further sample of pairs (pairs stage): its name, how many a problem, and its band.
  const perProblem = integer(values['per-problem'], '--per-problem', 0);
  if (!perProblem.ok) return refuse(perProblem.error);
  const edge = (raw: string | undefined, name: string): Result<number | undefined, string> => {
    if (raw === undefined) return ok(undefined);
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0
      ? ok(value)
      : err(`${name} must be a distance, got "${raw}"`);
  };
  const from = edge(values.from, '--from');
  const to = edge(values.to, '--to');
  if (!from.ok) return refuse(from.error);
  if (!to.ok) return refuse(to.error);
  const banded =
    values['two-models'] ||
    values.from !== undefined ||
    values.to !== undefined ||
    values['per-problem'] !== undefined;
  if ((values.sample !== undefined || banded) && stage !== 'pairs') {
    return refuse('--sample, --two-models, --from, --to and --per-problem go with pairs');
  }
  if (banded && (values.sample === undefined || values.sample === '')) {
    return refuse('a band of pairs is a further sample: give it a name with --sample');
  }
  if (values.sample !== undefined && perProblem.value < 1) {
    return refuse('--sample needs --per-problem, the pairs to take from each problem');
  }
  const further =
    values.sample === undefined
      ? null
      : {
          name: values.sample,
          perProblem: perProblem.value,
          band: {
            ...(values['two-models'] ? { twoModels: true } : {}),
            ...(from.value === undefined ? {} : { from: from.value }),
            ...(to.value === undefined ? {} : { to: to.value }),
          },
        };

  const roster = await loadRosterFile(values.roster);
  if (!roster.ok) return refuse(roster.error);
  const loaded = await loadIdeaProblems(values['problems-dir']);
  if (!loaded.ok) return refuse(loaded.error);

  // The folder: an earlier stage's, found by the label, or a new one dated today.
  const outRoot =
    values.out ?? (values.fake ? join(DEFAULT_RESULTS_DIR, 'fake') : DEFAULT_RESULTS_DIR);
  const existing = await findMeasurementDir(outRoot, label);
  const date = new Date(clock.nowMs()).toISOString().slice(0, 10);
  const dir = existing ?? join(outRoot, `${date}-${label}`);
  const store = fileIdeasStore(dir);
  const stored = await store.readManifest();
  if (stage !== 'generate' && stored === undefined) {
    return refuse(`no measurement labelled "${label}" under ${outRoot}: run generate first`);
  }

  // The manifest: what the measurement is, fixed by the first `generate`.
  let manifest: IdeasManifest;
  if (stored !== undefined) {
    if (stored.fake !== values.fake) {
      return refuse(
        `the measurement "${label}" was ${stored.fake ? 'made with --fake' : 'made with real models'}; this invocation ${values.fake ? 'has --fake' : 'has not'}`,
      );
    }
    if (values.design !== undefined) {
      const again = await loadIdeasDesign(values.design);
      if (!again.ok || again.value.sha256 !== stored.design.sha256) {
        return refuse(
          `the measurement "${label}" was made from ${stored.design.file} as it then was (${stored.design.sha256.slice(0, 8)}); that cannot be changed (leave --design out, or use another label)`,
        );
      }
    }
    manifest = {
      ...stored,
      caps: {
        generateUsd: stage === 'generate' ? cap.value : stored.caps.generateUsd,
        pairsUsd: stage === 'pairs' ? cap.value : stored.caps.pairsUsd,
        rateUsd: stage === 'rate' ? cap.value : stored.caps.rateUsd,
        judgeUsd: stage === 'judge' ? cap.value : stored.caps.judgeUsd,
      },
    };
  } else {
    if (values.design === undefined) return usage('a new measurement needs --design');
    const design = await loadIdeasDesign(values.design);
    if (!design.ok) return refuse(...design.error);
    const models = describeModels(roster.value, design.value);
    if (!models.ok) return refuse(models.error);
    const prompts = await loadIdeaPrompts(design.value.briefs, values['prompts-dir']);
    if (!prompts.ok) return refuse(prompts.error);
    const of = loaded.value.filter((p) => design.value.sets.includes(p.set));
    if (of.length === 0) {
      return refuse(
        `${design.value.file}: no problem is of the sets ${design.value.sets.join(', ')}`,
      );
    }
    manifest = {
      label,
      createdAt: new Date(clock.nowMs()).toISOString(),
      commit: await gitCommit(),
      design: design.value,
      problemIds: of.map((p) => p.id),
      prompts: ideaPromptRefs(prompts.value),
      models: models.value,
      ollama: [],
      shipped: {},
      probes: {},
      sameIdea: null,
      caps: { generateUsd: cap.value, pairsUsd: null, rateUsd: null, judgeUsd: null },
      fake: values.fake,
    };
  }
  const { design } = manifest;

  // The measurement is of the problems it was made with; an invocation may work on some.
  const all = loaded.value.filter((p) => manifest.problemIds.includes(p.id));
  const gone = manifest.problemIds.filter((id) => !all.some((p) => p.id === id));
  if (gone.length > 0) {
    return refuse(
      `the measurement "${label}" covers problems that are no longer there: ${gone.join(', ')}`,
    );
  }
  const wanted = values.problems === undefined ? null : list(values.problems);
  const unknown = (wanted ?? []).filter((id) => !all.some((p) => p.id === id));
  if (unknown.length > 0) {
    return refuse(
      `not problems of this measurement: ${unknown.join(', ')}; it has ${all.map((p) => p.id).join(', ')}`,
    );
  }
  const problems = heldOutFirst(all.filter((p) => wanted === null || wanted.includes(p.id)));
  if (problems.length === 0) return refuse('no problems to work on');

  if (stage === 'report') {
    await writeIdeasReport(dir, store, manifest, all);
    io.write(`Wrote ${join(dir, 'report.md')}`);
    return 0;
  }

  // A measurement is of one set of prompts: once a file differs it goes no further.
  const prompts = await loadIdeaPrompts(design.briefs, values['prompts-dir']);
  if (!prompts.ok) return refuse(prompts.error);
  const changed = changedIdeaPrompts(manifest.prompts, ideaPromptRefs(prompts.value));
  if (changed.length > 0) {
    return refuse(
      `Refusing: the measurement "${label}" was made with other prompts.`,
      ...changed.map((line) => `  ${line}`),
    );
  }

  const only = values.only === undefined ? null : list(values.only);
  if (only !== null && stage !== 'generate') return refuse('--only goes with generate');
  const strangers = (only ?? []).filter((alias) => !aliasesOf(design).includes(alias));
  if (strangers.length > 0) {
    return refuse(
      `--only names ${strangers.join(', ')}, not among the models of this measurement (${aliasesOf(design).join(', ')})`,
    );
  }
  let working = aliasesOf(design).filter((alias) => only === null || only.includes(alias));

  // The rules by which pairs are judged the same idea (ADR-0024): fixed when the first pair
  // is judged, and read from their own file until then.
  let rules: SameIdeaRecord | null = manifest.sameIdea;
  if (values.rules !== undefined) {
    if (stage !== 'judge') return refuse('--rules goes with judge');
    const given = await loadSameIdeaRules(values.rules);
    if (!given.ok) return refuse(...given.error);
    if (rules !== null && rules.sha256 !== given.value.sha256) {
      return refuse(
        `the pairs of "${label}" are judged by the rules of ${rules.file} as it then was (${rules.sha256.slice(0, 8)}); that cannot be changed (leave --rules out)`,
      );
    }
    rules = given.value;
  }
  if (stage === 'judge' && rules === null) {
    return refuse('judging the pairs needs its rules: give the file with --rules');
  }

  const resolvedOf = new Map<string, ResolvedModel>();
  for (const alias of [
    ...aliasesOf(design),
    design.rater.alias,
    ...(stage === 'judge' && rules !== null ? [rules.judge] : []),
  ]) {
    const resolved = resolve(roster.value, alias);
    if (!resolved.ok) return refuse(resolved.error);
    resolvedOf.set(alias, resolved.value);
  }
  const providerOf = (alias: string): ResolvedModel['provider'] | undefined =>
    resolvedOf.get(alias)?.provider;
  const paid =
    !values.fake &&
    (stage === 'generate'
      ? working.some((alias) => {
          const provider = providerOf(alias);
          return provider !== undefined && isPaidProvider(provider);
        })
      : stage === 'embed'
        ? false
        : isPaidProvider(
            providerOf(stage === 'judge' && rules !== null ? rules.judge : design.rater.alias) ??
              'ollama',
          ));

  const opened = openDatabase(values.db ?? env['DATABASE_URL'] ?? DEFAULT_DATABASE_URL);
  try {
    const logger = createCliLogger(io.write.bind(io), false);
    const ids = createUuidV7Generator(clock);
    const calls = new ModelCallStore(opened.db, { ids, logger });
    const ledger = new SqliteSpendLedger(opened.db);
    const now = (): number => clock.nowMs();
    const sink = calls.sink;
    const ollamaBaseUrl = env['OLLAMA_BASE_URL'] ?? DEFAULT_OLLAMA_BASE_URL;
    const factoryOptions = {
      anthropicApiKey: env['ANTHROPIC_API_KEY'],
      ollamaBaseUrl,
      priceTable: PRICE_TABLE,
      sink,
      now,
      charsPerToken: (resolved: ResolvedModel, providerDefault: number) =>
        calls.charsPerToken(resolved, providerDefault),
    };
    // The yardsticks and the rater may think for most of a large allowance; a local model
    // is called over a fetch with no limit of its own, at the design's one temperature.
    const apiFactory = createModelFactory({
      ...factoryOptions,
      timeouts: { anthropicMs: API_TIMEOUT_MS },
    });
    const localFactory = createModelFactory({
      ...factoryOptions,
      timeouts: { ollamaMs: LOCAL_TIMEOUT_MS },
      ollamaFetch: seams.fetch ?? patientFetch,
      retry: { attempts: 1 },
      ...(design.temperature === null ? {} : { ollamaTemperature: design.temperature }),
    });
    const built = new Map<string, Result<Model, string>>();
    const fakeIdeas = traceModel(createFakeIdeaModel(SCENARIO_PRICING), sink, now);
    const fakeRater = traceModel(createFakeRater(SCENARIO_PRICING), sink, now);
    const modelFor = (alias: string): Result<Model, string> => {
      const known = built.get(alias);
      if (known !== undefined) return known;
      const resolved = resolvedOf.get(alias);
      let model: Result<Model, string>;
      if (resolved === undefined) model = err(`unknown model alias "${alias}"`);
      else if (values.fake) {
        model = ok(
          alias === design.rater.alias ||
            (!aliasesOf(design).includes(alias) && alias === rules?.judge)
            ? fakeRater
            : fakeIdeas,
        );
      } else {
        const made = (resolved.provider === 'ollama' ? localFactory : apiFactory).modelFor(
          resolved,
        );
        model = made.ok ? made : err(describeFactoryError(made.error));
      }
      built.set(alias, model);
      return model;
    };

    // The month: the banner, the refusal, the confirmation, and the guard the stage re-reads.
    const settings = monthlyBudgetFromEnv(env);
    if (!settings.ok) return refuse(settings.error);
    const period = calendarMonth(clock.nowMs(), settings.value.timeZone);
    if (!period.ok) {
      return refuse(`BUDGET_TIMEZONE "${period.error.timeZone}" is not a known time zone`);
    }
    const monthSpentUsd = await ledger.spentUsd(period.value);
    const month: MonthGuard | null = paid
      ? { spentUsd: () => ledger.spentUsd(period.value), limitUsd: settings.value.limitUsd }
      : null;
    const allDraws = await store.listDraws();
    const stageSpentUsd =
      stage === 'generate'
        ? spentOn(allDraws)
        : stage === 'pairs'
          ? spentOn(await store.listPairBatches())
          : stage === 'rate'
            ? spentOn(await store.listRatingBatches())
            : stage === 'judge'
              ? spentOn(await store.listJudgedBatches())
              : 0;
    const stageLeftUsd = Math.max(0, cap.value - stageSpentUsd);

    io.write(`== Idea pools "${label}": ${stage} ==`);
    io.write(`  folder        ${dir}${existing === undefined ? ' (new)' : ''}`);
    io.write(`  design        ${design.file} (${design.sha256.slice(0, 8)})`);
    for (const [name, what] of Object.entries(manifest.models)) {
      io.write(`    ${name}: ${what.replace(/`/g, '')}`);
    }
    io.write(
      `  problems      ${String(problems.length)} of ${String(manifest.problemIds.length)}: ${problems.map((p) => p.id).join(', ')}`,
    );
    if (stage !== 'embed') {
      io.write(
        `  stage cap     $${cap.value.toFixed(4)}, of which $${stageSpentUsd.toFixed(4)} spent by earlier invocations`,
      );
      io.write(
        `  this month    $${monthSpentUsd.toFixed(4)} of $${settings.value.limitUsd.toFixed(2)}`,
      );
    }
    if (values.fake) io.write('  --fake: scripted models stand in for these; nothing is billed.');

    /** Refuses a paid stage the month cannot absorb, and asks before it starts. */
    const goAhead = async (): Promise<number | null> => {
      if (!paid) return null;
      if (monthSpentUsd + stageLeftUsd > settings.value.limitUsd) {
        const fits = Math.max(0, settings.value.limitUsd - monthSpentUsd + stageSpentUsd);
        return refuse(
          `Refusing: this month has $${Math.max(0, settings.value.limitUsd - monthSpentUsd).toFixed(4)} left of $${settings.value.limitUsd.toFixed(2)}, less than the $${stageLeftUsd.toFixed(4)} the stage cap still allows; pass --max-cost ${fits.toFixed(2)} or lower.`,
        );
      }
      if (!values.yes) {
        if (io.confirm === undefined) {
          return refuse('Refusing to start a paid stage without confirmation: pass --yes.');
        }
        if (!(await io.confirm('Proceed? [y/N] '))) return refuse('Aborted.');
      }
      return null;
    };
    /** What a call of this size could cost at most on a model: nothing for a free one. */
    const worstCase = (model: Model, input: Parameters<typeof estimateInput>[0], tokens: number) =>
      fitCall({
        pricing: model.pricing,
        inputTokens: estimateInput(input, model.charsPerToken).tokens,
        maxOutputTokens: tokens,
        remainingUsd: Number.POSITIVE_INFINITY,
      }).worstCaseUsd;

    const sessionId = ids.next();
    const reachesOllama = !values.fake || seams.fetch !== undefined;
    const ollamaFetch = seams.fetch === undefined ? {} : { fetch: seams.fetch };

    if (stage === 'generate') {
      // The local models: what the server runs and has pulled, before anything is asked of
      // it. A model it does not list is left out; nothing is ever pulled.
      const local = working.flatMap((alias) => {
        const resolved = resolvedOf.get(alias);
        return resolved?.provider === 'ollama' ? [{ alias, model: resolved.model }] : [];
      });
      if (local.length > 0 && reachesOllama) {
        const listed = await listOllamaModels({ baseUrl: ollamaBaseUrl, ...ollamaFetch });
        if (!listed.ok) return refuse(describeOllamaPreflightError(listed.error));
        const sighting = ollamaSighting(listed.value, local, new Date(clock.nowMs()).toISOString());
        io.write(
          `  ollama        ${sighting.version}; ${local.map(({ alias }) => `${alias} ${sighting.models[alias]?.digest.slice(0, 12) ?? 'NOT LISTED'}`).join(', ')}`,
        );
        const absent = new Set(sighting.missing.map((m) => m.alias));
        for (const alias of absent) {
          io.write(
            `  left out      ${alias}: the server does not list its model, and nothing is pulled`,
          );
        }
        working = working.filter((alias) => !absent.has(alias));
        const shipped = { ...manifest.shipped };
        for (const { alias, model } of local) {
          if (absent.has(alias)) continue;
          const facts = await describeOllamaModel({
            baseUrl: ollamaBaseUrl,
            model,
            ...ollamaFetch,
          });
          if (facts.ok) shipped[alias] = facts.value;
        }
        manifest = { ...manifest, shipped, ollama: recordSighting(manifest.ollama, sighting) };
      }
      const todo: string[] = [];
      let worstUsd = 0;
      for (const alias of working) {
        const mine = allDraws.filter((d) => d.alias === alias);
        const slots = slotsOf(design, alias);
        let open = 0;
        let cost = 0;
        const model = values['dry-run'] || paid ? modelFor(alias) : null;
        for (const problem of problems) {
          const grouped = drawsBySlot(mine.filter((d) => d.problemId === problem.id));
          for (const slot of slots) {
            const state = slotState(
              [...grouped.values()].flat().filter((d) => d.slot === slot.name),
              design.maxDraws,
            );
            if (state.state !== 'open') continue;
            open += 1;
            const request = ideasPrompt(problem, slot, prompts.value);
            if (model?.ok === true && request.ok) {
              cost += worstCase(
                model.value,
                { ...request.value, schema: ideasCallSchema(slot.count) },
                answerTokens(design, slot.count) +
                  (thinksOnAnthropic(roster.value, alias) ? design.thinkingRoomTokens : 0),
              );
            }
          }
        }
        worstUsd += cost;
        todo.push(
          `${alias} ${String(open)} of ${String(slots.length * problems.length)} answers${cost > 0 ? ` (at worst $${cost.toFixed(4)} at one draw each)` : ''}`,
        );
      }
      io.write(`  to make       ${todo.join('; ')}`);
      if (worstUsd > 0) {
        io.write(
          `  at worst      $${worstUsd.toFixed(4)} with every call at its whole allowance and one draw a slot; the cap of $${cap.value.toFixed(4)} is what holds`,
        );
      }
      if (values['dry-run']) {
        io.write('Dry run: nothing made, nothing spent.');
        return 0;
      }
      const stop = await goAhead();
      if (stop !== null) return stop;
      await store.writeManifest(manifest);

      io.write(`Session ${sessionId}`);
      const tally = await runIdeasGenerate(
        { sessionId, problems, design, aliases: working, capUsd: cap.value },
        {
          store,
          prompts: prompts.value,
          model: modelFor,
          thinks: (alias) => thinksOnAnthropic(roster.value, alias),
          month,
          commit: await gitCommit(),
          now,
          log: (line) => {
            io.write(line);
          },
          // A local model is loaded by one short call with thinking off, which also says
          // whether it thinks anyway: a model that does is left out (ADR-0022). Before
          // that, the server is made to let go of every other model it holds.
          prepare: async (alias) => {
            const resolved = resolvedOf.get(alias);
            if (resolved?.provider !== 'ollama' || !reachesOllama) return null;
            // The models of a team run one at a time: whatever else the server holds in
            // memory is let go before this one is loaded. Ollama keeps a model for minutes
            // after its last call, and its MLX runner fails for want of memory beside them.
            const loaded = await listLoadedOllamaModels({ baseUrl: ollamaBaseUrl, ...ollamaFetch });
            for (const name of loaded.ok ? loaded.value : []) {
              if (name === resolved.model) continue;
              const unloaded = await unloadOllamaModel({
                baseUrl: ollamaBaseUrl,
                model: name,
                ...ollamaFetch,
              });
              io.write(
                `   ${alias}: ${name} ${unloaded.ok ? 'unloaded first' : `could not be unloaded (${describeOllamaPreflightError(unloaded.error)})`}`,
              );
            }
            const probe = await probeOllamaThinking({
              baseUrl: ollamaBaseUrl,
              model: resolved.model,
              ...(design.temperature === null ? {} : { temperature: design.temperature }),
              fetch: seams.fetch ?? patientFetch,
              timeoutMs: LOCAL_TIMEOUT_MS,
              now,
            });
            if (!probe.ok) return describeOllamaPreflightError(probe.error);
            manifest = {
              ...manifest,
              probes: {
                ...manifest.probes,
                [alias]: {
                  at: new Date(clock.nowMs()).toISOString(),
                  thinkingChars: probe.value.thinkingChars,
                  tokensPerSecond: probe.value.tokensPerSecond,
                },
              },
            };
            await store.writeManifest(manifest);
            io.write(
              `   ${alias}: loaded in ${(probe.value.latencyMs / 1000).toFixed(0)} s; ${probe.value.tokensPerSecond === null ? '' : `${probe.value.tokensPerSecond.toFixed(1)} tokens a second; `}${probe.value.thinkingChars === 0 ? 'no thinking with thinking off' : `${String(probe.value.thinkingChars)} characters of thinking with thinking off`}`,
            );
            return probe.value.thinkingChars > 0
              ? 'it thinks when told not to, and the local models do not think'
              : null;
          },
        },
      );
      await writeIdeasReport(dir, store, manifest, all);
      io.write('');
      io.write(describeTally('Generate', tally, 'answers'));
      io.write(`Wrote ${join(dir, 'report.md')}`);
      return 0;
    }

    if (stage === 'embed') {
      let embedder: Embedder;
      if (!reachesOllama) embedder = createFakeEmbedder();
      else {
        const listed = await listOllamaModels({ baseUrl: ollamaBaseUrl, ...ollamaFetch });
        if (!listed.ok) return refuse(describeOllamaPreflightError(listed.error));
        const found = listed.value.models.find(
          (m) => m.name === design.embedder || m.name === `${design.embedder}:latest`,
        );
        if (found === undefined) {
          return refuse(
            `the Ollama server does not list the embedding model "${design.embedder}", and nothing is pulled`,
          );
        }
        io.write(
          `  ollama        ${listed.value.version}; ${found.name} ${found.digest.slice(0, 12)}`,
        );
        embedder = {
          model: design.embedder,
          digest: found.digest,
          embed: async (texts) => {
            const embedded = await embedWithOllama({
              baseUrl: ollamaBaseUrl,
              model: design.embedder,
              texts,
              tags: { role: 'eval-embed', runId: `eval:${sessionId}`, round: 0 },
              sink,
              now,
              ...ollamaFetch,
            });
            return embedded.ok
              ? ok(embedded.value.vectors)
              : err(describeOllamaEmbedError(embedded.error, design.embedder));
          },
        };
      }
      if (values['dry-run']) {
        io.write('Dry run: nothing embedded.');
        return 0;
      }
      const tally = await runIdeasEmbed(
        { problemIds: problems.map((p) => p.id), design },
        {
          store,
          embedder,
          now,
          log: (line) => {
            io.write(line);
          },
        },
      );
      await writeIdeasReport(dir, store, manifest, all);
      io.write('');
      io.write(
        `Embed: ${String(tally.done.length)} problems embedded, ${String(tally.onDisk.length)} already on disk, ${String(tally.empty.length)} with no ideas yet${tally.unsettled.length > 0 ? `; ${String(tally.unsettled.length)} still have answers to draw and are due again` : ''}${tally.failed === null ? '' : `; stopped: ${tally.failed}`}`,
      );
      return tally.failed === null ? 0 : 2;
    }

    if (stage === 'judge' && rules !== null) {
      const judge = modelFor(rules.judge);
      if (!judge.ok) return refuse(judge.error);
      const repeatsPerProblem = Math.ceil(rules.repeat / manifest.problemIds.length);
      // What would go to the judge: before the ideas are rated, every pair under the edge;
      // once they are, the pairs between two good ideas.
      const totals = { underEdge: 0, bothGood: 0, rated: true, ideas: 0, good: 0, missing: 0 };
      let anyReady = false;
      const kinds: string[] = [];
      for (const problem of problems) {
        const candidates = await countCandidates(store, design, rules, problem.id, allDraws);
        if (candidates === null) {
          totals.missing += 1;
          continue;
        }
        const sum = (counts: Record<string, number>): number =>
          Object.values(counts).reduce((a, b) => a + b, 0);
        totals.underEdge += sum(candidates.underEdge);
        totals.ideas += candidates.ideas;
        totals.good += candidates.good;
        if (candidates.bothGood === null) totals.rated = false;
        else {
          totals.bothGood += sum(candidates.bothGood);
          anyReady = true;
        }
        kinds.push(
          `    ${problem.id}: ${String(sum(candidates.underEdge))} pairs under the edge (${PAIR_KINDS.map((kind) => `${kind} ${String(candidates.underEdge[kind])}`).join(', ')})${candidates.bothGood === null ? `; ${String(candidates.rated)} of ${String(candidates.ideas)} ideas rated` : `; ${String(sum(candidates.bothGood))} between two good ideas (${PAIR_KINDS.map((kind) => `${kind} ${String(candidates.bothGood?.[kind] ?? 0)}`).join(', ')}), ${String(candidates.good)} of ${String(candidates.ideas)} ideas good`}`,
        );
      }
      const perBatch = worstCase(
        judge.value,
        { system: prompts.value.sameIdea.text, prompt: 'x'.repeat(rules.batchSize * 700) },
        rules.maxOutputTokens + rules.thinkingRoomTokens,
      );
      io.write(
        `  rules         ${rules.file} (${rules.sha256.slice(0, 8)}): judge ${rules.judge}; edge ${typeof rules.edge === 'number' ? String(rules.edge) : PAIR_KINDS.map((kind) => `${kind} ${String(edgeFor(rules, kind))}`).join(', ')}; ${String(rules.batchSize)} pairs to a call; ${String(repeatsPerProblem)} pairs a problem judged twice`,
      );
      kinds.forEach((line) => {
        io.write(line);
      });
      io.write(
        `  to judge      ${totals.rated ? `${String(totals.bothGood)} pairs between two good ideas` : `not every idea is rated yet: ${String(totals.underEdge)} pairs lie under the edge, good or not`}${totals.missing > 0 ? `; ${String(totals.missing)} problems have no distances yet` : ''}; a call reserves about ${perBatch.toFixed(4)} at its whole allowance`,
      );
      if (values['dry-run']) {
        io.write('Dry run: nothing judged, nothing spent.');
        return 0;
      }
      const stop = await goAhead();
      if (stop !== null) return stop;
      // The rules are fixed from the first invocation that has a problem to plan: until a
      // problem is embedded and rated nothing is made under them, and they can still change.
      if (anyReady) manifest = { ...manifest, sameIdea: rules };
      await store.writeManifest(manifest);
      io.write(`Session ${sessionId}`);
      const tally = await runIdeasJudge(
        {
          sessionId,
          problems,
          design,
          rules,
          repeatsPerProblem,
          capUsd: cap.value,
          ...(values.batches === undefined ? {} : { maxBatches: batches.value }),
        },
        {
          store,
          judgeModel: judge.value,
          system: prompts.value.sameIdea.text,
          month,
          now,
          log: (line) => {
            io.write(line);
          },
        },
      );
      await writeIdeasReport(dir, store, manifest, all);
      io.write('');
      io.write(describeTally('Judge', tally, 'batches'));
      io.write(`Pairs judged now: ${String(tally.pairs)}`);
      for (const { problemId, why } of tally.notReady)
        io.write(`Left alone: ${problemId} (${why})`);
      if (tally.stale.length > 0) {
        io.write(
          `Left alone, their plan of pairs being of other ideas, ratings or rules: ${tally.stale.join(', ')}`,
        );
      }
      io.write(`Wrote ${join(dir, 'report.md')}`);
      return 0;
    }

    const rater = modelFor(design.rater.alias);
    if (!rater.ok) return refuse(rater.error);

    if (stage === 'pairs') {
      const development = problems.filter((p) => p.set === 'development');
      if (development.length === 0) {
        return refuse('pairs are judged on the development problems, and this invocation has none');
      }
      const due: string[] = [];
      for (const problem of development) {
        if ((await store.readPairBatch(problem.id, further?.name ?? ''))?.outcome !== 'judged') {
          due.push(problem.id);
        }
      }
      const perCall = worstCase(
        rater.value,
        { system: prompts.value.sameIdea.text, prompt: 'x'.repeat(design.pairs.perProblem * 700) },
        design.pairs.maxOutputTokens + design.rater.thinkingRoomTokens,
      );
      io.write(
        `  to judge      ${String(due.length)} of ${String(development.length)} problems, ${String(design.pairs.perProblem)} pairs each, spread over the ${String(values.closest === undefined ? design.pairs.closest : closest.value)} closest of a problem; a call reserves about $${perCall.toFixed(4)} at its whole allowance`,
      );
      if (values['dry-run']) {
        io.write('Dry run: nothing judged, nothing spent.');
        return 0;
      }
      const stop = await goAhead();
      if (stop !== null) return stop;
      await store.writeManifest(manifest);
      io.write(`Session ${sessionId}`);
      const { tally, threshold } = await runIdeasPairs(
        {
          sessionId,
          problems: development,
          design,
          capUsd: cap.value,
          ...(values.closest === undefined ? {} : { closest: closest.value }),
          ...(further === null ? {} : { sample: further }),
        },
        {
          store,
          judgeModel: rater.value,
          system: prompts.value.sameIdea.text,
          month,
          now,
          log: (line) => {
            io.write(line);
          },
        },
      );
      await writeIdeasReport(dir, store, manifest, all);
      io.write('');
      io.write(describeTally('Pairs', tally, 'batches'));
      io.write(
        threshold.threshold === null
          ? `Threshold: none can be set from ${String(threshold.pairs)} pairs (${String(threshold.same)} the same, ${String(threshold.different)} different)`
          : `Threshold: ${threshold.threshold.toFixed(4)} from ${String(threshold.pairs)} pairs (${String(threshold.same)} the same, ${String(threshold.different)} different), balanced agreement ${((threshold.balancedAccuracy ?? 0) * 100).toFixed(0)} %`,
      );
      io.write(`Wrote ${join(dir, 'report.md')}`);
      return 0;
    }

    // Rate: every idea once, the held-out problems before the development ones.
    let planned = 0;
    let onDisk = 0;
    for (const problem of problems) {
      const plan = await store.readRatingPlan(problem.id);
      if (plan === undefined) continue;
      planned += plan.batches.length;
      for (const { batch } of plan.batches) {
        if ((await store.readRatingBatch(problem.id, batch))?.outcome === 'rated') onDisk += 1;
      }
    }
    const perBatch = worstCase(
      rater.value,
      { system: prompts.value.rater.text, prompt: 'x'.repeat(design.rater.batchSize * 330 + 600) },
      design.rater.maxOutputTokens + design.rater.thinkingRoomTokens,
    );
    io.write(
      `  to rate       ${planned === 0 ? 'no batch planned yet: the plan is made from the ideas on disk' : `${String(planned - onDisk)} of ${String(planned)} planned batches`}; a batch reserves about $${perBatch.toFixed(4)} at its whole allowance`,
    );
    if (values['dry-run']) {
      io.write('Dry run: nothing rated, nothing spent.');
      return 0;
    }
    const stop = await goAhead();
    if (stop !== null) return stop;
    await store.writeManifest(manifest);
    io.write(`Session ${sessionId}`);
    const tally = await runIdeasRate(
      {
        sessionId,
        problems,
        design,
        capUsd: cap.value,
        ...(values.batches === undefined ? {} : { maxBatches: batches.value }),
      },
      {
        store,
        raterModel: rater.value,
        system: prompts.value.rater.text,
        month,
        now,
        log: (line) => {
          io.write(line);
        },
      },
    );
    await writeIdeasReport(dir, store, manifest, all);
    io.write('');
    io.write(describeTally('Rate', tally, 'batches'));
    if (tally.unsettled.length > 0) {
      io.write(`Left alone, with answers still to draw: ${tally.unsettled.join(', ')}`);
    }
    if (tally.stale.length > 0) {
      io.write(`Left alone, their rating plan being of other ideas: ${tally.stale.join(', ')}`);
    }
    io.write(`Wrote ${join(dir, 'report.md')}`);
    return 0;
  } finally {
    opened.close();
  }
};
