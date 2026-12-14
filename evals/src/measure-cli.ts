import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import {
  AGENT_ROLES,
  calendarMonth,
  defaultRunConfig,
  describeRosterError,
  err,
  isPaidProvider,
  ok,
  resolveEvalModels,
  resolveProfile,
  wordBudgetFor,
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
  loadPromptFiles,
  loadRosterFile,
  loadWriteUpPrompt,
  ModelCallStore,
  monthlyBudgetFromEnv,
  openDatabase,
  SqliteBoardStore,
  SqliteSpendLedger,
  systemClock,
  type Env,
} from '@team/host';
import {
  createModelFactory,
  createProfileModels,
  describeFactoryError,
  describeOllamaPreflightError,
  describeProfileModelsError,
  listOllamaModels,
  OLLAMA_THINK_TOKENS,
  patientFetch,
  PRICE_TABLE,
  traceModel,
  type Fetch,
} from '@team/providers';

import {
  baselineStandIn,
  DEFAULT_DATABASE_URL,
  DEFAULT_FAKE_RUN_CAP_USD,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_PASS_CAP_USD,
  DEFAULT_PROBLEMS_DIR,
  DEFAULT_RESULTS_DIR,
  DEFAULT_RUN_CAP_USD,
  gitCommit,
  integer,
  loadProblems,
  money,
  type EvalIo,
} from './cli';
import { createFakeBaseline, createFakeJudge, createFakeStep } from './fake';
import {
  renderFollowupReport,
  followupSpotChecks,
  summariseFollowup,
  type FollowupInput,
} from './followup-report';
import {
  answerKeys,
  armsToScore,
  describeArms,
  describeTally,
  generateSpentUsd,
  runGenerate,
  runScore,
  sizeAnswers,
  sizeProblems,
  targetKeys,
  type ScoreTarget,
  type StrategyDeps,
  type SwarmArm,
} from './measure';
import { loadDesign } from './measure-design';
import { renderMeasureReport, spotChecks, summarise } from './measure-report';
import {
  designProblems,
  firstRewriteArms,
  scoreTargetOf,
  type LoadedMeasurement,
  type Measurement,
} from './measure-sources';
import {
  armRef,
  besideLabels,
  fileMeasureStore,
  MAX_DRAWS_PER_RUN,
  maxDrawsFor,
  parseAnyArm,
  parseArm,
  runsFor,
  sameArm,
  type Arm,
  type DesignRecord,
  type Manifest,
  type MeasureStore,
  type OllamaSighting,
} from './measure-store';
import type { MonthGuard } from './pass';
import type { Problem } from './problems';
import { readAnyAnswer, scoredAs, THINKING_ROOM_TOKENS } from './strategies';
import {
  changedPrompts,
  DEFAULT_STRATEGY_PROMPTS_DIR,
  loadStrategyPrompts,
  promptRefs,
  type StrategyPrompts,
} from './strategy-prompts';
import {
  renderStrategiesReport,
  strategySpotChecks,
  summariseStrategies,
  type MeasurementRecords,
} from './strategies-report';
import { createScriptedSwarm, createSwarmRunner } from './swarm-runner';

// pnpm eval:measure <generate|score|report> — several arms on every problem, each answer
// scored alone (measure.ts). Three subcommands on one results folder, found by its label:
// `generate` makes the answers, `score` scores them, `report` renders what is on disk.
// The first two are resumable and each has a dollar cap over the whole stage. The wiring
// mirrors `pnpm eval`: the same roster, store, ledger and traced models.

export const DEFAULT_RUNS = 3;
export const DEFAULT_SCORES = 2;
const JUDGE_MAX_OUTPUT_TOKENS = 4_096;
// The calls of a trial strategy that are not drafts (thinking, merge, critique, rewrite)
// read more or write more than a single call does: 60 seconds is short for a reply of
// 10,700 tokens. Drafts keep the defaults, so they are made exactly as a call arm's are.
const STEP_TIMEOUTS = { anthropicMs: 180_000, ollamaMs: 300_000 };
// A screen arm's call (ADR-0020) may be a 42 GB model writing at a few tokens a second, or
// one that thinks first: it is given this long, over a fetch that has no five-minute limit
// of its own, and a call that times out is not made again by itself.
const SCREEN_TIMEOUT_MS = 20 * 60_000;
// The second judge of a design may think for most of its allowance (12,096 output tokens
// with its room). Node's fetch drops a reply whose headers take over 300 seconds, so the
// call's own timeout sits just under that and is the error that is reported.
const SECOND_JUDGE_TIMEOUT_MS = 290_000;

export const MEASURE_USAGE = [
  'Usage: pnpm eval:measure generate --label <name> --arms <arm>[,…] [--profile <name>] [--runs N]',
  '                                  [--beside <label>] [--max-cost <usd>] [--run-cap <usd>]',
  '                                  [--problems a,b] [--yes]',
  '       pnpm eval:measure generate --label <name> --design <file> [--runs N] [--only <arm>,…] …',
  '       pnpm eval:measure score    --label <name> [--scores N] [--max-cost <usd>] [--problems a,b] [--yes]',
  '       pnpm eval:measure score    --label <name> --judge <alias> [--max-cost <usd>] [--only <arm>,…] [--yes]',
  '       pnpm eval:measure report   --label <name>',
  '',
  '  generate   make the answers: every arm on every problem; a swarm, sample or refine arm',
  '             --runs times',
  '  score      score every answer alone against the rubric, --scores times',
  '  report     render report.md, report.json and spot-check/ from what is on disk',
  '',
  '  --label <name>     names the results folder: <out>/<date>-<label>; a later stage finds it',
  '                     by the label, whatever the date',
  '  --arms <arm>,…     call:<alias> is one call of that model with the baseline prompt (given',
  '                     room to think when the alias is an Anthropic model that thinks);',
  '                     swarm:<profile> is that swarm profile;',
  '                     sample:<alias>[+<merger>] is three such calls merged into one answer;',
  '                     refine:<writer>[+<critic>] is one such call, critiqued and rewritten,',
  '                     twice at most. Worked through in this order. Fixed when the',
  '                     measurement is first generated',
  '  --design <file>    a new measurement from a design file instead of --arms, --beside and',
  '                     --profile: its arms (draft:<alias> is a screen arm, the first draw that is',
  '                     not void), arms with a cap of their own, the refine arms whose first',
  '                     rewrite is scored, a second judge and its arms, and the comparisons of',
  '                     the report (measure-design.ts)',
  '  --only <arm>,…     only these arms in this invocation; the measurement is of them all',
  '  --judge <alias>    score with the second judge of the design: only the arms it names, its',
  '                     scores in a folder of their own, under a cap of its own',
  '  --beside <label>   show the arms of that earlier measurement of the same problems in this',
  "                     one's report, from its records; it is never written to. Fixed with the arms",
  "  --profile <name>   the profile whose judge scores and whose baseline model sizes every arm's",
  '                     answer (default: defaultProfile). Fixed with the arms',
  `  --runs N           runs of each swarm, sample or refine arm per problem (default ${String(DEFAULT_RUNS)})`,
  `  --scores N         scores per answer (default ${String(DEFAULT_SCORES)})`,
  `  --max-cost <usd>   cap on the whole stage, across every invocation of it (default ${String(DEFAULT_PASS_CAP_USD)})`,
  `  --run-cap <usd>    cap on each swarm run and on each sample or refine answer (the sum of its`,
  '                     calls, drafts included), and the cap the answer length is sized under',
  `                     (default ${String(DEFAULT_RUN_CAP_USD)}; ${String(DEFAULT_FAKE_RUN_CAP_USD)} with --fake)`,
  '  --problems a,b     only these problems in this invocation; the measurement is of them all',
  '  --dry-run          say what the stage would do and stop, spending nothing',
  '  --yes              skip the confirmation a paid stage asks for',
  '  --fake             scripted models; nothing is billed (results under <out>/fake)',
  '  --roster <file>, --db <url>, --problems-dir <dir>, --out <dir>   as for pnpm eval',
  `  --prompts-dir <dir>   the merger, critic and reviser prompts (default ${DEFAULT_STRATEGY_PROMPTS_DIR})`,
  '',
  '  A stage skips what is already on disk and tries again only what failed.',
];

const options = {
  label: { type: 'string' },
  arms: { type: 'string' },
  profile: { type: 'string' },
  beside: { type: 'string' },
  design: { type: 'string' },
  only: { type: 'string' },
  judge: { type: 'string' },
  runs: { type: 'string' },
  scores: { type: 'string' },
  'max-cost': { type: 'string' },
  'run-cap': { type: 'string' },
  problems: { type: 'string' },
  'dry-run': { type: 'boolean', default: false },
  yes: { type: 'boolean', default: false },
  fake: { type: 'boolean', default: false },
  roster: { type: 'string', default: 'agents.yaml' },
  db: { type: 'string' },
  'problems-dir': { type: 'string', default: DEFAULT_PROBLEMS_DIR },
  'prompts-dir': { type: 'string', default: DEFAULT_STRATEGY_PROMPTS_DIR },
  out: { type: 'string' },
  help: { type: 'boolean', default: false },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof options; strict: true }>>['values'];

const STAGES = ['generate', 'score', 'report'] as const;

const list = (raw: string | undefined): string[] =>
  raw === undefined
    ? []
    : raw
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0);

/** The folder of the measurement with this label under `root`, whatever its date. */
export const findMeasurementDir = async (
  root: string,
  label: string,
): Promise<string | undefined> => {
  let names: string[];
  try {
    names = (await readdir(root)).sort();
  } catch {
    return undefined;
  }
  const name = names.find((n) => /^\d{4}-\d{2}-\d{2}-/.test(n) && n.slice(11) === label);
  return name === undefined ? undefined : join(root, name);
};

/**
 * Each swarm arm beside the call arm on its Synthesizer's own model alias, when the
 * measurement has one: the model that writes the swarm's answer, asked once on its own.
 */
export const comparisonsOf = (
  roster: Roster,
  arms: readonly Arm[],
): Result<{ swarm: Arm; call: Arm }[], string> => {
  const pairs: { swarm: Arm; call: Arm }[] = [];
  for (const arm of arms) {
    if (arm.kind !== 'swarm') continue;
    const profile = resolveProfile(roster, arm.profile);
    if (!profile.ok) return err(describeRosterError(profile.error));
    const alias = profile.value.roles.synthesizer.alias;
    const call = arms.find((a) => a.kind === 'call' && a.alias === alias);
    if (call !== undefined) pairs.push({ swarm: arm, call });
  }
  return ok(pairs);
};

const describeModel = (model: ResolvedModel): string =>
  `\`${model.alias}\` (${model.provider}/${model.model})`;

/** The model aliases an arm calls, drafts first; none for a swarm, whose profile names them. */
const aliasesOf = (arm: Arm): string[] => {
  switch (arm.kind) {
    case 'call':
    case 'draft':
      return [arm.alias];
    case 'sample':
      return [arm.alias, arm.merger];
    case 'refine':
      return [arm.writer, arm.critic];
    case 'swarm':
    case 'rewrite1':
      return [];
  }
};

const isStrategy = (arm: Arm): boolean => arm.kind === 'sample' || arm.kind === 'refine';

/**
 * Whether a call arm on this alias is the thinking arm of ADR-0017: an Anthropic model
 * whose alias says `think: true`. Its call is given room for the thinking on top of the
 * answer's allowance, since thinking is billed as output and counts against it (ADR-0013).
 */
export const thinksOnAnthropic = (roster: Roster, alias: string): boolean => {
  const model = roster.models[alias];
  return model?.provider === 'anthropic' && model.think === true;
};

/**
 * For each arm of a trial strategy, the model aliases whose single call it is set against
 * in the report: the model that writes its final answer first, then the other model it
 * uses, if any. A call that thinks is set against the alias of the same model not thinking.
 */
export const referencesOf = (roster: Roster, arms: readonly Arm[]): Record<string, string[]> => {
  const references: Record<string, string[]> = {};
  for (const arm of arms) {
    if (arm.kind === 'sample') references[armRef(arm)] = [...new Set([arm.merger, arm.alias])];
    if (arm.kind === 'refine') references[armRef(arm)] = [...new Set([arm.writer, arm.critic])];
    if (arm.kind === 'call' && thinksOnAnthropic(roster, arm.alias)) {
      const model = roster.models[arm.alias];
      const plain = Object.entries(roster.models).find(
        ([, other]) =>
          other.provider === model?.provider && other.model === model.model && other.think !== true,
      );
      if (plain !== undefined) references[armRef(arm)] = [plain[0]];
    }
  }
  return references;
};

/** What stands behind every arm, the judge and the sizing model, for the report's header. */
const describeModels = (
  roster: Roster,
  arms: readonly Arm[],
  profileName: string,
  /** The draws a screen arm may take on a problem, when its design says; the pool's own limit otherwise. */
  screenDraws: Readonly<Record<string, number>> = {},
): Result<Record<string, string>, string> => {
  const models: Record<string, string> = {};
  for (const arm of arms) {
    if (arm.kind !== 'swarm') {
      const resolved: ResolvedModel[] = [];
      for (const alias of aliasesOf(arm)) {
        const model = baselineStandIn(roster, alias);
        if (!model.ok) return err(model.error.replace('--baseline names', '--arms names'));
        if (model.value !== null) resolved.push(model.value);
      }
      const [first, second] = resolved;
      if (first === undefined) continue;
      const other =
        second === undefined || second.alias === first.alias
          ? 'the same model'
          : describeModel(second);
      const room = `with ${String(THINKING_ROOM_TOKENS)} output tokens of room for it on top of its own allowance`;
      if (arm.kind === 'sample') {
        models[armRef(arm)] =
          `three calls of ${describeModel(first)}, each as \`call:${first.alias}\` makes it, merged into one answer by ${other}`;
      } else if (arm.kind === 'refine') {
        models[armRef(arm)] =
          `one call of ${describeModel(first)} as \`call:${first.alias}\` makes it, critiqued by ${other} and rewritten by its writer, twice at most${resolved.some((m) => thinksOnAnthropic(roster, m.alias)) ? `; every call of a model that thinks is made thinking, ${room}` : ''}`;
      } else if (arm.kind === 'draft') {
        models[armRef(arm)] =
          `a screen arm: the first draw of ${describeModel(first)} that is not void, each draw one call as \`call:${first.alias}\` makes it${first.think === true ? ', thinking' : ''}, ${String(screenDraws[armRef(arm)] ?? MAX_DRAWS_PER_RUN)} draws at most; one answer per problem`;
      } else {
        models[armRef(arm)] =
          `one call of ${describeModel(first)}${thinksOnAnthropic(roster, first.alias) ? `, thinking, with ${String(THINKING_ROOM_TOKENS)} output tokens of room for it on top of the answer's` : ''}`;
      }
      continue;
    }
    const profile = resolveProfile(roster, arm.profile);
    if (!profile.ok) return err(describeRosterError(profile.error));
    const roles = AGENT_ROLES.map((role) => `${role} \`${profile.value.roles[role].alias}\``);
    models[armRef(arm)] =
      `the \`${arm.profile}\` swarm: ${roles.join(', ')}, fallback ${profile.value.fallback === null ? 'none' : `\`${profile.value.fallback.alias}\``}`;
  }
  const evalModels = resolveEvalModels(roster, profileName);
  if (!evalModels.ok) return err(describeRosterError(evalModels.error));
  models['judge'] = describeModel(evalModels.value.judge);
  models['answer length sized on'] = describeModel(evalModels.value.baseline);
  return ok(models);
};

/** The measurement `label` under `root`, with its records; never written to. */
const readMeasurement = async (
  root: string,
  label: string,
): Promise<(LoadedMeasurement & { store: MeasureStore }) | undefined> => {
  const dir = await findMeasurementDir(root, label);
  if (dir === undefined) return undefined;
  const store = fileMeasureStore(dir);
  const manifest = await store.readManifest();
  if (manifest === undefined) return undefined;
  return {
    manifest,
    store,
    answers: await store.listAnswers(),
    scores: await store.listScores(),
    drafts: await store.listDrafts(),
  };
};

/** The measurements a design is shown beside, oldest first, or why one cannot be. */
const readBeside = async (
  root: string,
  manifest: Pick<Manifest, 'label' | 'problemIds'>,
  labels: readonly string[],
): Promise<Result<(LoadedMeasurement & { store: MeasureStore })[], string>> => {
  const found: (LoadedMeasurement & { store: MeasureStore })[] = [];
  for (const label of labels) {
    const other = await readMeasurement(root, label);
    if (other === undefined) {
      return err(
        `no measurement labelled "${label}" under ${root}: "${manifest.label}" is shown beside it`,
      );
    }
    const problem = besideProblem(manifest, other.manifest);
    if (problem !== null) return err(problem);
    found.push(other);
  }
  return ok(found);
};

/** Why another measurement cannot be shown beside this one, or null: it must be of the same problems. */
const besideProblem = (
  manifest: Pick<Manifest, 'label' | 'problemIds'>,
  other: Manifest,
): string | null =>
  [...manifest.problemIds].sort().join(',') === [...other.problemIds].sort().join(',')
    ? null
    : `the measurement "${other.label}" is of other problems (${other.problemIds.join(', ')}) than "${manifest.label}" (${manifest.problemIds.join(', ')}): they cannot be shown side by side`;

/** report.md, report.json and spot-check/ from what the store holds. */
const writeReport = async (
  dir: string,
  store: MeasureStore,
  manifest: Manifest,
  problems: readonly Problem[],
  outRoot: string,
): Promise<Result<string, string>> => {
  const answers = await store.listAnswers();
  const scores = await store.listScores();
  // A measurement made from a design file (ADR-0020) has the report that answers its
  // questions (followup-report.ts).
  if (manifest.design !== null) {
    const beside = await readBeside(outRoot, manifest, manifest.design.beside);
    if (!beside.ok) return beside;
    const second = manifest.design.secondJudge;
    const input: FollowupInput = {
      own: { manifest, answers, scores, drafts: await store.listDrafts() },
      beside: beside.value,
      secondScores: second === null ? [] : await store.scoresOf(second.alias).listScores(),
      problems,
    };
    const summary = summariseFollowup(input);
    const text = renderFollowupReport(input, summary);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'report.md'), text, 'utf8');
    await writeFile(
      join(dir, 'report.json'),
      `${JSON.stringify({ manifest, summary }, null, 2)}\n`,
      'utf8',
    );
    const checks = followupSpotChecks(input, summary);
    if (checks.length > 0) await mkdir(join(dir, 'spot-check'), { recursive: true });
    for (const check of checks) {
      await writeFile(join(dir, 'spot-check', `${check.name}.md`), check.markdown, 'utf8');
    }
    return ok(text);
  }
  // A measurement of the trial strategies, or one shown beside another, has a report of
  // its own (strategies-report.ts); every other measurement is reported as it always was.
  if (
    manifest.beside !== null ||
    manifest.arms.some(isStrategy) ||
    Object.keys(manifest.references).length > 0
  ) {
    let beside: MeasurementRecords | null = null;
    if (manifest.beside !== null) {
      const other = await readMeasurement(outRoot, manifest.beside);
      if (other === undefined) {
        return err(
          `no measurement labelled "${manifest.beside}" under ${outRoot}: "${manifest.label}" is shown beside it`,
        );
      }
      const problem = besideProblem(manifest, other.manifest);
      if (problem !== null) return err(problem);
      beside = other;
    }
    const input = {
      manifest,
      answers,
      scores,
      drafts: await store.listDrafts(),
      problems,
      beside,
    };
    const strategySummary = summariseStrategies(input);
    const text = renderStrategiesReport(input, strategySummary);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'report.md'), text, 'utf8');
    await writeFile(
      join(dir, 'report.json'),
      `${JSON.stringify({ manifest, summary: strategySummary }, null, 2)}\n`,
      'utf8',
    );
    const strategyChecks = strategySpotChecks(input, strategySummary);
    if (strategyChecks.length > 0) await mkdir(join(dir, 'spot-check'), { recursive: true });
    for (const check of strategyChecks) {
      await writeFile(join(dir, 'spot-check', `${check.name}.md`), check.markdown, 'utf8');
    }
    return ok(text);
  }
  const summary = summarise(manifest, answers, scores);
  const markdown = renderMeasureReport(manifest, summary);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'report.md'), markdown, 'utf8');
  await writeFile(
    join(dir, 'report.json'),
    `${JSON.stringify({ manifest, summary }, null, 2)}\n`,
    'utf8',
  );
  const checks = spotChecks(manifest, summary, problems, answers, scores);
  if (checks.length > 0) await mkdir(join(dir, 'spot-check'), { recursive: true });
  for (const check of checks) {
    await writeFile(join(dir, 'spot-check', `${check.problemId}.md`), check.markdown, 'utf8');
  }
  return ok(markdown);
};

/**
 * What the Ollama server said of the models the local arms call (ADR-0020): its version,
 * the digest behind each alias's tag, and the aliases whose tag it does not list.
 */
export const ollamaSighting = (
  listing: {
    version: string;
    models: readonly {
      name: string;
      digest: string;
      sizeBytes: number | null;
      parameterSize: string | null;
      quantization: string | null;
      format: string | null;
    }[];
  },
  wanted: readonly { alias: string; model: string }[],
  at: string,
): OllamaSighting => {
  const models: OllamaSighting['models'] = {};
  const missing: OllamaSighting['missing'] = [];
  for (const { alias, model } of wanted) {
    const found = listing.models.find((m) => m.name === model);
    if (found === undefined) missing.push({ alias, model });
    else {
      models[alias] = {
        model,
        digest: found.digest,
        sizeBytes: found.sizeBytes,
        parameterSize: found.parameterSize,
        quantization: found.quantization,
        format: found.format,
      };
    }
  }
  return { at, version: listing.version, models, missing };
};

/** A sighting with what the one before it said of other aliases, so the last one is the whole picture. */
const mergedSighting = (
  before: OllamaSighting | undefined,
  now: OllamaSighting,
): OllamaSighting => {
  if (before === undefined) return now;
  const seen = new Set([...Object.keys(now.models), ...now.missing.map((m) => m.alias)]);
  return {
    ...now,
    models: {
      ...Object.fromEntries(Object.entries(before.models).filter(([alias]) => !seen.has(alias))),
      ...now.models,
    },
    missing: [...before.missing.filter((m) => !seen.has(m.alias)), ...now.missing],
  };
};

/**
 * Whether the server changed between two sightings: another version, or another digest
 * behind a tag both saw, or a model one listed and the other did not. A sighting that
 * only knows of more models than the one before is not a change.
 */
export const sightingChanged = (before: OllamaSighting, now: OllamaSighting): boolean => {
  if (before.version !== now.version) return true;
  for (const [alias, model] of Object.entries(before.models)) {
    const later = now.models[alias];
    if (later !== undefined && later.digest !== model.digest) return true;
    if (now.missing.some((m) => m.alias === alias)) return true;
  }
  return before.missing.some((m) => now.models[m.alias] !== undefined);
};

/**
 * The manifest's record after one more look at the server: a new entry when the server
 * changed since the last, so the record is one entry per change; otherwise the last entry,
 * grown by whatever models this look was the first to ask about.
 */
export const recordSighting = (
  sightings: readonly OllamaSighting[],
  seen: OllamaSighting,
): OllamaSighting[] => {
  const last = sightings[sightings.length - 1];
  if (last === undefined) return [seen];
  const merged = mergedSighting(last, seen);
  return sightingChanged(last, seen)
    ? [...sightings, merged]
    : [...sightings.slice(0, -1), { ...merged, at: last.at }];
};

/** The part of the report that accounts for stage 1: what a `generate` prints when it ends. */
const stageOne = (markdown: string): string[] => {
  const lines = markdown.split('\n');
  const from = lines.indexOf('## Stage 1: the answers');
  const to = lines.indexOf('## Stage 2: the scores');
  return from === -1 ? [] : lines.slice(from, to === -1 ? undefined : to);
};

export const measureMain = async (
  argv: readonly string[],
  io: EvalIo,
  env: Env = {},
  clock: Clock = systemClock,
  /** Test seam: the fetch the Ollama server is asked with for what it has pulled. */
  seams: { fetch?: Fetch } = {},
): Promise<number> => {
  const usage = (message?: string): number => {
    if (message !== undefined) io.write(message);
    MEASURE_USAGE.forEach((line) => {
      io.write(line);
    });
    return message === undefined ? 0 : 2;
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
  const stage = STAGES.find((s) => s === stageArg);
  if (stage === undefined) return usage('say what to do: generate, score or report');
  if (values.label === undefined || values.label === '') return usage('--label is required');
  const label = values.label;

  const cap = money(values['max-cost'], '--max-cost', DEFAULT_PASS_CAP_USD);
  const runCap = money(
    values['run-cap'],
    '--run-cap',
    values.fake ? DEFAULT_FAKE_RUN_CAP_USD : DEFAULT_RUN_CAP_USD,
  );
  const runs = integer(values.runs, '--runs', DEFAULT_RUNS);
  const scores = integer(values.scores, '--scores', DEFAULT_SCORES);
  for (const parsed of [cap, runCap, runs, scores]) {
    if (!parsed.ok) {
      io.write(parsed.error);
      return 2;
    }
  }
  if (!cap.ok || !runCap.ok || !runs.ok || !scores.ok) return 2;
  if (runs.value < 1 || scores.value < 1) {
    io.write('--runs and --scores must be at least 1');
    return 2;
  }

  const roster = await loadRosterFile(values.roster);
  if (!roster.ok) {
    io.write(roster.error);
    return 2;
  }
  const loaded = await loadProblems(values['problems-dir']);
  if (!loaded.ok) {
    io.write(loaded.error);
    return 2;
  }
  const wanted = values.problems === undefined ? null : list(values.problems);
  if (wanted !== null) {
    const missing = wanted.filter((id) => !loaded.value.some((p) => p.id === id));
    if (missing.length > 0) {
      io.write(
        `unknown problem id(s): ${missing.join(', ')}; known: ${loaded.value.map((p) => p.id).join(', ')}`,
      );
      return 2;
    }
  }

  // The folder: an earlier stage's, found by the label, or a new one dated today.
  const outRoot =
    values.out ?? (values.fake ? join(DEFAULT_RESULTS_DIR, 'fake') : DEFAULT_RESULTS_DIR);
  const existing = await findMeasurementDir(outRoot, label);
  const date = new Date(clock.nowMs()).toISOString().slice(0, 10);
  const dir = existing ?? join(outRoot, `${date}-${label}`);
  const store = fileMeasureStore(dir);
  const stored = await store.readManifest();
  if (stage !== 'generate' && stored === undefined) {
    io.write(`no measurement labelled "${label}" under ${outRoot}: run generate first`);
    return 2;
  }

  // The manifest: what the measurement is, fixed by the first `generate`.
  const answerTokens = defaultRunConfig().writeUp.maxOutputTokens;
  let manifest: Manifest;
  if (stored !== undefined) {
    if (stored.fake !== values.fake) {
      io.write(
        `the measurement "${label}" was ${stored.fake ? 'made with --fake' : 'made with real models'}; this invocation ${values.fake ? 'has --fake' : 'has not'}`,
      );
      return 2;
    }
    const given = list(values.arms).map((item) => {
      const arm = parseArm(item);
      return arm.ok ? armRef(arm.value) : item;
    });
    if (given.length > 0 && given.join(',') !== stored.arms.map(armRef).join(',')) {
      io.write(
        `the measurement "${label}" has the arms ${describeArms(stored.arms)}; they cannot be changed (leave --arms out, or use another label)`,
      );
      return 2;
    }
    if (values.runs !== undefined && runs.value !== stored.runs) {
      io.write(
        `the measurement "${label}" has ${String(stored.runs)} runs per swarm arm; that cannot be changed`,
      );
      return 2;
    }
    if (values.profile !== undefined && values.profile !== stored.profile) {
      io.write(
        `the measurement "${label}" is judged and sized by the profile "${stored.profile}"; that cannot be changed`,
      );
      return 2;
    }
    if (values.beside !== undefined && values.beside !== stored.beside) {
      io.write(
        `the measurement "${label}" is ${stored.beside === null ? 'shown beside no other' : `shown beside "${stored.beside}"`}; that cannot be changed`,
      );
      return 2;
    }
    if (values.design !== undefined) {
      const again = await loadDesign(values.design, stored.runs);
      if (!again.ok || again.value.record.sha256 !== stored.design?.sha256) {
        io.write(
          `the measurement "${label}" ${stored.design === null ? 'was not made from a design file' : `was made from ${stored.design.file} as it then was (${stored.design.sha256.slice(0, 8)})`}; that cannot be changed (leave --design out, or use another label)`,
        );
        return 2;
      }
    }
    const judging = stage === 'score' && values.judge !== undefined;
    const design: DesignRecord | null =
      stored.design === null || stored.design.secondJudge === null || !judging
        ? stored.design
        : {
            ...stored.design,
            secondJudge: { ...stored.design.secondJudge, capUsd: cap.value },
          };
    manifest = {
      ...stored,
      design,
      scoresPerAnswer:
        stage === 'score' && !judging && values.scores !== undefined
          ? scores.value
          : stored.scoresPerAnswer,
      caps: {
        generateUsd: stage === 'generate' ? cap.value : stored.caps.generateUsd,
        scoreUsd: stage === 'score' && !judging ? cap.value : stored.caps.scoreUsd,
      },
    };
  } else if (values.design !== undefined) {
    // A new measurement from a design file (ADR-0020).
    for (const flag of ['arms', 'beside', 'profile'] as const) {
      if (values[flag] !== undefined) {
        io.write(`--design says what --${flag} would: give one or the other`);
        return 2;
      }
    }
    const loadedDesign = await loadDesign(
      values.design,
      values.runs === undefined ? undefined : runs.value,
    );
    if (!loadedDesign.ok) {
      loadedDesign.error.forEach((line) => {
        io.write(line);
      });
      return 2;
    }
    const design = loadedDesign.value;
    const profile = resolveProfile(roster.value, design.profile);
    if (!profile.ok) {
      io.write(describeRosterError(profile.error));
      return 2;
    }
    const models = describeModels(
      roster.value,
      design.arms,
      profile.value.name,
      design.record.maxDrawsBy,
    );
    if (!models.ok) {
      io.write(models.error);
      return 2;
    }
    const comparisons = comparisonsOf(roster.value, design.arms);
    if (!comparisons.ok) {
      io.write(comparisons.error);
      return 2;
    }
    const second = design.record.secondJudge;
    if (second !== null) {
      const judge = baselineStandIn(roster.value, second.alias);
      if (!judge.ok || judge.value === null) {
        io.write(`${design.record.file}: secondJudge: unknown model alias "${second.alias}"`);
        return 2;
      }
      models.value[`second judge`] =
        `${describeModel(judge.value)}${second.thinkingRoomTokens > 0 ? `, with ${String(second.thinkingRoomTokens)} output tokens of room for its thinking on top of the judge's allowance` : ''}`;
    }
    const problemIds = loaded.value.map((p) => p.id);
    const beside = await readBeside(outRoot, { label, problemIds }, design.record.beside);
    if (!beside.ok) {
      io.write(`${design.record.file}: beside: ${beside.error}`);
      return 2;
    }
    const wrong = designProblems({ arms: design.arms }, design.record, beside.value);
    if (wrong.length > 0) {
      wrong.forEach((line) => {
        io.write(`${design.record.file}: ${line}`);
      });
      return 2;
    }
    let prompts: Manifest['prompts'] = null;
    if (design.arms.some(isStrategy)) {
      const loadedPrompts = await loadStrategyPrompts(values['prompts-dir']);
      if (!loadedPrompts.ok) {
        io.write(loadedPrompts.error);
        return 2;
      }
      prompts = promptRefs(loadedPrompts.value);
    }
    manifest = {
      label,
      createdAt: new Date(clock.nowMs()).toISOString(),
      commit: await gitCommit(),
      profile: profile.value.name,
      arms: design.arms,
      runs: design.runs,
      scoresPerAnswer: scores.value,
      problemIds,
      wordBudget: wordBudgetFor(answerTokens),
      runCapUsd:
        values['run-cap'] === undefined ? (design.runCapUsd ?? runCap.value) : runCap.value,
      comparisons: comparisons.value,
      beside: null,
      prompts,
      references: {},
      design: design.record,
      ollama: [],
      models: models.value,
      caps: { generateUsd: cap.value, scoreUsd: null },
      fake: values.fake,
    };
  } else {
    const arms: Arm[] = [];
    for (const item of list(values.arms)) {
      const arm = parseArm(item);
      if (!arm.ok) {
        io.write(`--arms: ${arm.error}`);
        return 2;
      }
      if (arms.some((a) => sameArm(a, arm.value))) {
        io.write(`--arms names ${item} twice`);
        return 2;
      }
      arms.push(arm.value);
    }
    if (arms.length === 0) return usage('a new measurement needs --arms');
    const profile = resolveProfile(roster.value, values.profile);
    if (!profile.ok) {
      io.write(describeRosterError(profile.error));
      return 2;
    }
    const models = describeModels(roster.value, arms, profile.value.name);
    if (!models.ok) {
      io.write(models.error);
      return 2;
    }
    const comparisons = comparisonsOf(roster.value, arms);
    if (!comparisons.ok) {
      io.write(comparisons.error);
      return 2;
    }
    let prompts: Manifest['prompts'] = null;
    if (arms.some(isStrategy)) {
      const loadedPrompts = await loadStrategyPrompts(values['prompts-dir']);
      if (!loadedPrompts.ok) {
        io.write(loadedPrompts.error);
        return 2;
      }
      prompts = promptRefs(loadedPrompts.value);
    }
    if (values.beside !== undefined) {
      const other = await readMeasurement(outRoot, values.beside);
      if (other === undefined) {
        io.write(`--beside: no measurement labelled "${values.beside}" under ${outRoot}`);
        return 2;
      }
      const problem = besideProblem(
        { ...other.manifest, label, problemIds: loaded.value.map((p) => p.id) },
        other.manifest,
      );
      if (problem !== null) {
        io.write(`--beside: ${problem}`);
        return 2;
      }
    }
    manifest = {
      label,
      createdAt: new Date(clock.nowMs()).toISOString(),
      commit: await gitCommit(),
      profile: profile.value.name,
      arms,
      runs: runs.value,
      scoresPerAnswer: scores.value,
      problemIds: loaded.value.map((p) => p.id),
      wordBudget: wordBudgetFor(answerTokens),
      runCapUsd: runCap.value,
      comparisons: comparisons.value,
      beside: values.beside ?? null,
      prompts,
      references: referencesOf(roster.value, arms),
      design: null,
      ollama: [],
      models: models.value,
      caps: { generateUsd: cap.value, scoreUsd: null },
      fake: values.fake,
    };
  }
  if (values['run-cap'] !== undefined && runCap.value !== manifest.runCapUsd) {
    io.write(
      `the measurement "${label}" has a run cap of $${manifest.runCapUsd.toFixed(4)}; that cannot be changed`,
    );
    return 2;
  }
  // The measurement is of the problems it was made with; an invocation may work on some.
  const all = loaded.value.filter((p) => manifest.problemIds.includes(p.id));
  const gone = manifest.problemIds.filter((id) => !all.some((p) => p.id === id));
  if (gone.length > 0) {
    io.write(
      `the measurement "${label}" covers problems that are no longer there: ${gone.join(', ')}`,
    );
    return 2;
  }
  const problems = all.filter((p) => wanted === null || wanted.includes(p.id));
  if (problems.length === 0) {
    io.write('no problems to work on');
    return 2;
  }

  // An invocation may work on some of the arms, as on some of the problems.
  let only: Arm[] | null = null;
  if (values.only !== undefined) {
    only = [];
    for (const item of list(values.only)) {
      const arm = parseAnyArm(item);
      if (!arm.ok) {
        io.write(`--only: ${arm.error}`);
        return 2;
      }
      only.push(arm.value);
    }
  }
  const onlyArms = only;
  const wantedArm = (arm: Arm): boolean =>
    onlyArms === null || onlyArms.some((o) => sameArm(o, arm));
  /** The arms `--only` names that are not among those the stage works on, as one line. */
  const strangers = (among: readonly Arm[]): string | null => {
    const unknown = (onlyArms ?? []).filter((o) => !among.some((a) => sameArm(a, o)));
    return unknown.length === 0
      ? null
      : `--only names ${describeArms(unknown)}, not among the arms this stage works on (${describeArms(among)})`;
  };
  // The second judge of a design (ADR-0020): only at `score --judge <its alias>`.
  const second =
    stage === 'score' && values.judge !== undefined ? (manifest.design?.secondJudge ?? null) : null;
  if (values.judge !== undefined && (second === null || second.alias !== values.judge)) {
    io.write(
      stage !== 'score'
        ? '--judge goes with score'
        : `the measurement "${label}" has ${manifest.design?.secondJudge == null ? 'no second judge' : `the second judge "${manifest.design.secondJudge.alias}"`}, not "${values.judge}"`,
    );
    return 2;
  }

  if (stage === 'report') {
    const written = await writeReport(dir, store, manifest, all, outRoot);
    if (!written.ok) {
      io.write(written.error);
      return 2;
    }
    io.write(`Wrote ${join(dir, 'report.md')}`);
    return 0;
  }

  const evalModels = resolveEvalModels(roster.value, manifest.profile);
  if (!evalModels.ok) {
    io.write(describeRosterError(evalModels.error));
    return 2;
  }
  // Which arms can spend API money, from the roster alone: nothing is built or called yet.
  const callAliases = new Map<string, ResolvedModel>();
  const swarmProfiles = new Map<string, ReturnType<typeof resolveProfile> & { ok: true }>();
  for (const arm of manifest.arms) {
    if (arm.kind !== 'swarm') {
      for (const alias of aliasesOf(arm)) {
        const resolved = baselineStandIn(roster.value, alias);
        if (!resolved.ok || resolved.value === null) {
          io.write(resolved.ok ? `unknown model alias "${alias}"` : resolved.error);
          return 2;
        }
        callAliases.set(alias, resolved.value);
      }
    } else {
      const profile = resolveProfile(roster.value, arm.profile);
      if (!profile.ok) {
        io.write(describeRosterError(profile.error));
        return 2;
      }
      swarmProfiles.set(arm.profile, profile);
    }
  }
  let secondJudgeModel: ResolvedModel | null = null;
  if (second !== null) {
    const resolved = baselineStandIn(roster.value, second.alias);
    if (!resolved.ok || resolved.value === null) {
      io.write(`unknown model alias "${second.alias}" for the second judge`);
      return 2;
    }
    secondJudgeModel = resolved.value;
  }
  const paid =
    !values.fake &&
    (stage === 'score'
      ? isPaidProvider((secondJudgeModel ?? evalModels.value.judge).provider)
      : [...callAliases.values()].some((m) => isPaidProvider(m.provider)) ||
        [...swarmProfiles.values()].some((p) => p.value.paid));

  const opened = openDatabase(values.db ?? env['DATABASE_URL'] ?? DEFAULT_DATABASE_URL);
  try {
    const logger = createCliLogger(io.write.bind(io), false);
    const ids = createUuidV7Generator(clock);
    const boardStore = new SqliteBoardStore(opened.db);
    const calls = new ModelCallStore(opened.db, { ids, logger });
    const ledger = new SqliteSpendLedger(opened.db);
    const now = (): number => clock.nowMs();
    const sink = calls.sink;
    const factoryOptions = {
      anthropicApiKey: env['ANTHROPIC_API_KEY'],
      ollamaBaseUrl: env['OLLAMA_BASE_URL'] ?? DEFAULT_OLLAMA_BASE_URL,
      priceTable: PRICE_TABLE,
      sink,
      now,
      charsPerToken: (resolved: ResolvedModel, providerDefault: number) =>
        calls.charsPerToken(resolved, providerDefault),
    };
    const factory = createModelFactory(factoryOptions);
    const stepFactory = createModelFactory({ ...factoryOptions, timeouts: STEP_TIMEOUTS });
    const modelFor = (resolved: ResolvedModel): Result<Model, string> => {
      const model = factory.modelFor(resolved);
      return model.ok ? model : err(describeFactoryError(model.error));
    };

    // The month: the banner, the refusal, the confirmation, and the guard the stage re-reads.
    const settings = monthlyBudgetFromEnv(env);
    if (!settings.ok) {
      io.write(settings.error);
      return 2;
    }
    const period = calendarMonth(clock.nowMs(), settings.value.timeZone);
    if (!period.ok) {
      io.write(`BUDGET_TIMEZONE "${period.error.timeZone}" is not a known time zone`);
      return 2;
    }
    const monthSpentUsd = await ledger.spentUsd(period.value);
    const month: MonthGuard | null = paid
      ? { spentUsd: () => ledger.spentUsd(period.value), limitUsd: settings.value.limitUsd }
      : null;
    const scoreStore = second === null ? store : store.scoresOf(second.alias);
    const stageSpentUsd =
      stage === 'generate'
        ? await generateSpentUsd(store)
        : (await scoreStore.listScores()).reduce((sum, s) => sum + s.spentUsd, 0);
    const stageLeftUsd = Math.max(0, cap.value - stageSpentUsd);

    io.write(`== Measurement "${label}": ${stage} ==`);
    io.write(`  folder        ${dir}${existing === undefined ? ' (new)' : ''}`);
    io.write(`  arms          ${describeArms(manifest.arms)}`);
    for (const [name, what] of Object.entries(manifest.models)) {
      io.write(`    ${name}: ${what.replace(/`/g, '')}`);
    }
    io.write(
      `  problems      ${String(problems.length)} of ${String(manifest.problemIds.length)}; ${String(manifest.runs)} runs per swarm, sample or refine arm, ${String(manifest.scoresPerAnswer)} scores per answer`,
    );
    if (besideLabels(manifest).length > 0) {
      io.write(`  beside        ${besideLabels(manifest).join(', ')} (read only)`);
    }
    if (manifest.design !== null) {
      io.write(`  design        ${manifest.design.file} (${manifest.design.sha256.slice(0, 8)})`);
    }
    io.write(
      `  stage cap     $${cap.value.toFixed(4)}, of which $${stageSpentUsd.toFixed(4)} spent by earlier invocations`,
    );
    io.write(
      `  this month    $${monthSpentUsd.toFixed(4)} of $${settings.value.limitUsd.toFixed(2)}`,
    );
    if (values.fake) io.write('  --fake: scripted models stand in for these; nothing is billed.');

    const sessionId = ids.next();
    const problemIds = problems.map((p) => p.id);

    if (stage === 'generate') {
      // The prompts of the trial strategies, read only by a measurement that has such an arm.
      let strategyPrompts: StrategyPrompts | null = null;
      if (
        manifest.arms.some(isStrategy) ||
        manifest.arms.some((a) => a.kind === 'call' && thinksOnAnthropic(roster.value, a.alias))
      ) {
        const loadedPrompts = await loadStrategyPrompts(values['prompts-dir']);
        if (!loadedPrompts.ok) {
          io.write(loadedPrompts.error);
          return 2;
        }
        strategyPrompts = loadedPrompts.value;
        // A measurement is of one set of prompts: once a file differs from the one its first
        // answers were asked with, it goes no further (a new text is a new measurement).
        const changed =
          manifest.prompts === null
            ? []
            : changedPrompts(manifest.prompts, promptRefs(strategyPrompts));
        if (changed.length > 0) {
          io.write(`Refusing: the measurement "${label}" was made with other prompts.`);
          changed.forEach((line) => {
            io.write(`  ${line}`);
          });
          return 2;
        }
      }
      let sizingModel: Model;
      if (values.fake) {
        sizingModel = traceModel(createFakeBaseline(SCENARIO_PRICING), sink, now);
      } else {
        const sizing = modelFor(evalModels.value.baseline);
        if (!sizing.ok) {
          io.write(sizing.error);
          return 2;
        }
        sizingModel = sizing.value;
      }
      // Every problem of the measurement is sized, not only this invocation's: a problem
      // that would be asked for another length is found before anything is spent.
      const sizes = sizeAnswers(all, sizingModel, manifest.runCapUsd, answerTokens);
      const wrong = sizeProblems(sizes, manifest.wordBudget);
      io.write(
        `  answer length about ${String(manifest.wordBudget)} words: an allowance of ${String(Math.min(...sizes.map((s) => s.maxOutputTokens ?? 0)))} to ${String(Math.max(...sizes.map((s) => s.maxOutputTokens ?? 0)))} output tokens under the $${manifest.runCapUsd.toFixed(4)} run cap`,
      );
      if (wrong.length > 0) {
        io.write('Refusing: not every problem would be asked for the same length.');
        wrong.forEach((line) => {
          io.write(`  ${line}`);
        });
        return 2;
      }
      const unknownArms = strangers(manifest.arms);
      if (unknownArms !== null) {
        io.write(unknownArms);
        return 2;
      }
      let working = manifest.arms.filter(wantedArm);
      // The local arms: what the Ollama server runs and has pulled, before anything is asked
      // of it (ADR-0020). An arm whose model it does not list is left out; nothing is pulled.
      const localAliases = [...new Set(working.flatMap(aliasesOf))].flatMap((alias) => {
        const resolved = callAliases.get(alias);
        return resolved?.provider === 'ollama' ? [{ alias, model: resolved.model }] : [];
      });
      if (localAliases.length > 0 && (!values.fake || seams.fetch !== undefined)) {
        const listed = await listOllamaModels({
          baseUrl: env['OLLAMA_BASE_URL'] ?? DEFAULT_OLLAMA_BASE_URL,
          ...(seams.fetch === undefined ? {} : { fetch: seams.fetch }),
        });
        if (!listed.ok) {
          io.write(describeOllamaPreflightError(listed.error));
          return 2;
        }
        const sighting = ollamaSighting(
          listed.value,
          localAliases,
          new Date(clock.nowMs()).toISOString(),
        );
        io.write(
          `  ollama        ${sighting.version}; ${localAliases.map(({ alias }) => `${alias} ${sighting.models[alias]?.digest.slice(0, 12) ?? 'NOT LISTED'}`).join(', ')}`,
        );
        const absent = new Set(
          localAliases.flatMap(({ alias }) =>
            sighting.models[alias] === undefined ? [alias] : [],
          ),
        );
        for (const arm of working) {
          if (aliasesOf(arm).some((alias) => absent.has(alias))) {
            io.write(
              `  left out      ${armRef(arm)}: the server does not list its model, and nothing is pulled`,
            );
          }
        }
        working = working.filter((arm) => !aliasesOf(arm).some((alias) => absent.has(alias)));
        manifest = { ...manifest, ollama: recordSighting(manifest.ollama, sighting) };
      }
      const todo: string[] = [];
      for (const arm of working) {
        const keys = answerKeys(problemIds, [arm], (a) => runsFor(manifest, a));
        let onDisk = 0;
        for (const key of keys) {
          const record = await readAnyAnswer(
            store,
            key,
            key.arm.kind === 'draft' ? maxDrawsFor(manifest, key.arm.alias) : undefined,
          );
          if (record !== undefined && record.outcome !== 'failed') onDisk += 1;
        }
        todo.push(`${armRef(arm)} ${String(keys.length - onDisk)} of ${String(keys.length)}`);
      }
      io.write(`  to make       ${todo.join('; ')}`);
      if (values['dry-run']) {
        io.write('Dry run: nothing made, nothing spent.');
        return 0;
      }
      if (paid) {
        if (monthSpentUsd + stageLeftUsd > settings.value.limitUsd) {
          const fits = Math.max(0, settings.value.limitUsd - monthSpentUsd + stageSpentUsd);
          io.write(
            `Refusing: this month has $${Math.max(0, settings.value.limitUsd - monthSpentUsd).toFixed(4)} left of $${settings.value.limitUsd.toFixed(2)}, less than the $${stageLeftUsd.toFixed(4)} the stage cap still allows; pass --max-cost ${fits.toFixed(2)} or lower.`,
          );
          return 2;
        }
        if (!values.yes) {
          if (io.confirm === undefined) {
            io.write('Refusing to start a paid stage without confirmation: pass --yes.');
            return 2;
          }
          if (!(await io.confirm('Proceed? [y/N] '))) {
            io.write('Aborted.');
            return 2;
          }
        }
      }
      await store.writeManifest(manifest);

      const prompts = await loadPromptFiles(roster.value, values.roster);
      if (!prompts.ok) {
        io.write(prompts.error);
        return 2;
      }
      const writeUpPrompt = await loadWriteUpPrompt(roster.value, values.roster);
      if (!writeUpPrompt.ok) {
        io.write(writeUpPrompt.error);
        return 2;
      }
      // The trial strategies: their prompts, as the measurement first used them, and the
      // models behind the calls that are not drafts.
      let strategies: StrategyDeps | undefined;
      if (strategyPrompts !== null) {
        const stepModels = new Map<string, Result<Model, string>>();
        strategies = {
          prompts: strategyPrompts,
          stepModel: (alias) => {
            const known = stepModels.get(alias);
            if (known !== undefined) return known;
            const resolved = callAliases.get(alias);
            let built: Result<Model, string>;
            if (resolved === undefined) built = err(`unknown model alias "${alias}"`);
            else if (values.fake) {
              built = ok(traceModel(createFakeStep(SCENARIO_PRICING), sink, now));
            } else {
              const model = stepFactory.modelFor(resolved);
              built = model.ok ? model : err(describeFactoryError(model.error));
            }
            stepModels.set(alias, built);
            return built;
          },
          thinks: (alias) => thinksOnAnthropic(roster.value, alias),
        };
      }
      // A screen arm's model: a long timeout, a fetch without a limit of its own, no retry.
      const screenAliases = new Set(
        manifest.arms.flatMap((arm) => (arm.kind === 'draft' ? [arm.alias] : [])),
      );
      const screenFactory = createModelFactory({
        ...factoryOptions,
        timeouts: { ollamaMs: SCREEN_TIMEOUT_MS },
        ollamaFetch: patientFetch,
        retry: { attempts: 1 },
      });
      const callModels = new Map<string, Result<Model, string>>();
      const callModel = (alias: string): Result<Model, string> => {
        const known = callModels.get(alias);
        if (known !== undefined) return known;
        const resolved = callAliases.get(alias);
        const built: Result<Model, string> =
          resolved === undefined
            ? err(`unknown model alias "${alias}"`)
            : values.fake
              ? ok(traceModel(createFakeBaseline(SCENARIO_PRICING), sink, now))
              : screenAliases.has(alias)
                ? ((made) => (made.ok ? made : err(describeFactoryError(made.error))))(
                    screenFactory.modelFor(resolved),
                  )
                : modelFor(resolved);
        callModels.set(alias, built);
        return built;
      };
      // A profile's models are built when its first run is due, and once: the pre-flight
      // loads its local model, and a failure to reach it is not asked for again per run.
      const swarms = new Map<string, Promise<Result<SwarmArm, string>>>();
      const swarm = (name: string): Promise<Result<SwarmArm, string>> => {
        const known = swarms.get(name);
        if (known !== undefined) return known;
        const build = async (): Promise<Result<SwarmArm, string>> => {
          const profile = swarmProfiles.get(name);
          if (profile === undefined) return err(`unknown profile "${name}"`);
          const shared = {
            store: boardStore,
            clock,
            ids,
            logger,
            profile: profile.value,
            prompts: prompts.value,
            writeUpPrompt: writeUpPrompt.value,
            calls,
          };
          if (values.fake) {
            const scripted = createScriptedSwarm(sink, now);
            return ok({
              paid: true,
              run: createSwarmRunner({
                ...shared,
                periodBudget: undefined,
                models: scripted.models,
                onController: scripted.onController,
              }),
            });
          }
          const built = await createProfileModels(profile.value, {
            anthropicApiKey: env['ANTHROPIC_API_KEY'],
            ollamaBaseUrl: env['OLLAMA_BASE_URL'] ?? DEFAULT_OLLAMA_BASE_URL,
            priceTable: PRICE_TABLE,
            sink,
            now,
            charsPerToken: (resolved: ResolvedModel, providerDefault: number) =>
              calls.charsPerToken(resolved, providerDefault),
            onProgress: (line) => {
              io.write(line);
            },
          });
          if (!built.ok) return err(describeProfileModelsError(built.error));
          return ok({
            paid: profile.value.paid,
            run: createSwarmRunner({
              ...shared,
              periodBudget: profile.value.paid ? { ...settings.value, ledger } : undefined,
              models: { roles: built.value.roles, fallback: built.value.fallback },
            }),
          });
        };
        const pending = build();
        swarms.set(name, pending);
        return pending;
      };

      io.write(`Session ${sessionId}`);
      const tally = await runGenerate(
        {
          sessionId,
          problems,
          arms: working,
          runs: manifest.runs,
          capUsd: cap.value,
          runCapUsd: manifest.runCapUsd,
          wordBudget: manifest.wordBudget,
          maxOutputTokens: answerTokens,
          ...(manifest.design === null
            ? {}
            : {
                runsBy: manifest.design.runsBy,
                answerCaps: manifest.design.answerCaps,
                maxDrawsBy: manifest.design.maxDrawsBy,
              }),
        },
        {
          store,
          sizingModel,
          callModel,
          swarm,
          month,
          commit: await gitCommit(),
          now,
          log: (line) => {
            io.write(line);
          },
          ...(strategies === undefined ? {} : { strategies }),
          uncountedOutputTokens: (alias) => {
            const resolved = callAliases.get(alias);
            return resolved?.provider === 'ollama' && resolved.think === true
              ? OLLAMA_THINK_TOKENS
              : 0;
          },
        },
      );
      if (!tally.ok) {
        io.write('Refusing: not every problem would be asked for the same length.');
        tally.error.forEach((line) => {
          io.write(`  ${line}`);
        });
        return 2;
      }
      const written = await writeReport(dir, store, manifest, all, outRoot);
      io.write('');
      io.write(describeTally('Stage 1', tally.value, 'answers'));
      io.write('');
      if (!written.ok) {
        io.write(`No report: ${written.error}`);
        return 2;
      }
      stageOne(written.value).forEach((line) => {
        io.write(line);
      });
      io.write(`Wrote ${join(dir, 'report.md')}`);
      return 0;
    }

    // Stage 2. The first judge scores this measurement's arms and their starting drafts,
    // and with a design the first rewrites it names; a second judge scores only the arms
    // the design gives it. Either reads an answer from wherever it was made (ADR-0020).
    let judgeModel: Model;
    if (values.fake) {
      judgeModel = traceModel(
        createFakeJudge(
          SCENARIO_PRICING,
          second === null ? null : { id: 'fake-judge-2', salt: 'second:' },
        ),
        sink,
        now,
      );
    } else if (secondJudgeModel !== null) {
      // A judge that thinks may write several times what the first judge does, and slowly:
      // it has nearly the five minutes Node's fetch allows a reply that is not streamed.
      const judge = createModelFactory({
        ...factoryOptions,
        timeouts: { anthropicMs: SECOND_JUDGE_TIMEOUT_MS },
      }).modelFor(secondJudgeModel);
      if (!judge.ok) {
        io.write(describeFactoryError(judge.error));
        return 2;
      }
      judgeModel = judge.value;
    } else {
      const judge = modelFor(evalModels.value.judge);
      if (!judge.ok) {
        io.write(judge.error);
        return 2;
      }
      judgeModel = judge.value;
    }
    const ownMeasurement: Measurement = { manifest, store };
    let besideMeasurements: Measurement[] = [];
    if (manifest.design !== null) {
      const beside = await readBeside(outRoot, manifest, manifest.design.beside);
      if (!beside.ok) {
        io.write(beside.error);
        return 2;
      }
      besideMeasurements = beside.value;
    }
    const toScore =
      second !== null
        ? second.arms
        : [
            ...armsToScore(manifest.arms),
            ...(manifest.design === null ? [] : firstRewriteArms(manifest.design)),
          ];
    const unknownTargets = strangers(toScore);
    if (unknownTargets !== null) {
      io.write(unknownTargets);
      return 2;
    }
    const targets: ScoreTarget[] = [];
    for (const arm of toScore.filter(wantedArm)) {
      const target = scoreTargetOf(ownMeasurement, besideMeasurements, arm);
      if (target === undefined) {
        io.write(`no measurement here or beside has the arm ${armRef(arm)}`);
        return 2;
      }
      targets.push(target);
    }
    const scoresEach = second?.scores ?? manifest.scoresPerAnswer;
    io.write(
      `  ${second === null ? 'judge       ' : 'second judge'}  ${second === null ? evalModels.value.judge.alias : second.alias}; ${String(scoresEach)} score(s) for each answer of ${describeArms(targets.map((t) => t.arm))}`,
    );
    let toGive = 0;
    let onDisk = 0;
    for (const { key, target } of targetKeys(problemIds, targets, scoresEach)) {
      const answer = await target.read(key);
      // As the stage does: only an answer is scored, and one that takes another's scores is not.
      if (answer?.outcome !== 'answered' || scoredAs(answer) !== null) continue;
      if ((await scoreStore.readScore(key))?.outcome === 'scored') onDisk += 1;
      else toGive += 1;
    }
    io.write(`  to give       ${String(toGive)} scores; ${String(onDisk)} already on disk`);
    if (values['dry-run']) {
      io.write('Dry run: nothing scored, nothing spent.');
      return 0;
    }
    if (paid) {
      if (monthSpentUsd + stageLeftUsd > settings.value.limitUsd) {
        const fits = Math.max(0, settings.value.limitUsd - monthSpentUsd + stageSpentUsd);
        io.write(
          `Refusing: this month has $${Math.max(0, settings.value.limitUsd - monthSpentUsd).toFixed(4)} left of $${settings.value.limitUsd.toFixed(2)}, less than the $${stageLeftUsd.toFixed(4)} the stage cap still allows; pass --max-cost ${fits.toFixed(2)} or lower.`,
        );
        return 2;
      }
      if (!values.yes) {
        if (io.confirm === undefined) {
          io.write('Refusing to start a paid stage without confirmation: pass --yes.');
          return 2;
        }
        if (!(await io.confirm('Proceed? [y/N] '))) {
          io.write('Aborted.');
          return 2;
        }
      }
    }
    await store.writeManifest(manifest);
    io.write(`Session ${sessionId}`);
    const tally = await runScore(
      {
        sessionId,
        problems,
        arms: manifest.arms,
        runs: manifest.runs,
        scores: scoresEach,
        capUsd: cap.value,
        judgeMaxOutputTokens: JUDGE_MAX_OUTPUT_TOKENS + (second?.thinkingRoomTokens ?? 0),
        targets,
        ...(second === null ? {} : { judge: second.alias }),
      },
      {
        store,
        scores: scoreStore,
        judgeModel,
        month,
        now,
        log: (line) => {
          io.write(line);
        },
      },
    );
    const written = await writeReport(dir, store, manifest, all, outRoot);
    io.write('');
    io.write(
      describeTally(
        second === null ? 'Stage 2' : `Stage 2, second judge ${second.alias}`,
        tally,
        'scores',
      ),
    );
    if (!written.ok) {
      io.write(`No report: ${written.error}`);
      return 2;
    }
    io.write(`Wrote ${join(dir, 'report.md')}`);
    return 0;
  } finally {
    opened.close();
  }
};
