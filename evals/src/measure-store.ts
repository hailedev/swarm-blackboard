import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  err,
  ok,
  RunEndReasonSchema,
  RunStatusSchema,
  SynthesisStageSchema,
  UsageSchema,
  WriteUpRetryReasonSchema,
  type Result,
} from '@team/core';
import { z } from 'zod';

import { PromptRefSchema, StrategyPromptRefsSchema } from './strategy-prompts';

// What a measurement (`pnpm eval:measure`, measure.ts) keeps on disk: one record for every
// answer it asked for and one for every score an answer was given, each in a file of its
// own, so a stage that is interrupted, or stopped by its cap, picks up where it left off.
// Every attempt leaves a record. `answered`, `void` and `scored` are outcomes and are kept;
// `failed` means nothing came of the attempt for a reason outside the arm (the local model
// was unreachable, the provider was overloaded) and is tried again by the next invocation,
// with what it cost carried forward.
//
//   <dir>/manifest.json
//   <dir>/answers/<problem>/call-sonnet.json
//   <dir>/answers/<problem>/swarm-cheap--r2.json
//   <dir>/scores/<problem>/swarm-cheap--r2--s1.json
//   <dir>/drafts/<problem>/haiku--r2--d1.json      (the draft pool of ADR-0017, ADR-0018)

// ── Arms ─────────────────────────────────────────────────────────────────────────────────

/**
 * One way of answering a problem. A single call of a model alias, or a swarm profile; and
 * the trial strategies of ADR-0017: three drafts of a model merged into one answer
 * (`sample`), or a draft that is critiqued and rewritten (`refine`). `draft` is the arm
 * nobody asks for: the starting draft of each run of the sample and refine arms on a
 * model, which is what one call of that model gave in the very run they built on.
 */
export const ArmSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('call'), alias: z.string().min(1) }),
  z.object({ kind: z.literal('swarm'), profile: z.string().min(1) }),
  /** `merger` is `alias` unless another model was named. */
  z.object({ kind: z.literal('sample'), alias: z.string().min(1), merger: z.string().min(1) }),
  /** `critic` is `writer` unless another model was named. */
  z.object({ kind: z.literal('refine'), writer: z.string().min(1), critic: z.string().min(1) }),
  z.object({ kind: z.literal('draft'), alias: z.string().min(1) }),
]);
export type Arm = z.infer<typeof ArmSchema>;

/** `call:sonnet`, `swarm:cheap`, `sample:local-fast+haiku`: how an arm is named. */
export const armRef = (arm: Arm): string => {
  switch (arm.kind) {
    case 'call':
      return `call:${arm.alias}`;
    case 'swarm':
      return `swarm:${arm.profile}`;
    case 'sample':
      return arm.merger === arm.alias ? `sample:${arm.alias}` : `sample:${arm.alias}+${arm.merger}`;
    case 'refine':
      return arm.critic === arm.writer
        ? `refine:${arm.writer}`
        : `refine:${arm.writer}+${arm.critic}`;
    case 'draft':
      return `draft:${arm.alias}`;
  }
};

/** The same, fit for a file name. */
export const armSlug = (arm: Arm): string =>
  armRef(arm)
    .replace(':', '-')
    .replace(/[^a-z0-9.-]/gi, '_');

export const sameArm = (a: Arm, b: Arm): boolean => armRef(a) === armRef(b);

/** The arms a command line may name; `draft:` is derived, never asked for. */
export const parseArm = (text: string): Result<Arm, string> => {
  const not = err(
    `"${text}" is not call:<alias> or swarm:<profile>, nor sample:<alias>[+<merger>] or refine:<writer>[+<critic>]`,
  );
  const [kind, name, ...rest] = text.split(':');
  if (rest.length > 0 || name === undefined || name === '') return not;
  if (kind === 'call') return ok({ kind, alias: name });
  if (kind === 'swarm') return ok({ kind, profile: name });
  if (kind !== 'sample' && kind !== 'refine') return not;
  const [first, second, ...more] = name.split('+');
  if (more.length > 0 || first === undefined || first === '' || second === '') return not;
  return ok(
    kind === 'sample'
      ? { kind, alias: first, merger: second ?? first }
      : { kind, writer: first, critic: second ?? first },
  );
};

// ── Answers ──────────────────────────────────────────────────────────────────────────────

/** Which answer: a call arm has one per problem (run 1), a swarm arm one per run. */
export interface AnswerKey {
  problemId: string;
  arm: Arm;
  run: number;
}

export const answerSlug = (key: AnswerKey): string =>
  key.arm.kind === 'call' ? armSlug(key.arm) : `${armSlug(key.arm)}--r${String(key.run)}`;

export const answerId = (key: AnswerKey): string => `${key.problemId}/${answerSlug(key)}`;

const CallDetailSchema = z.object({
  kind: z.literal('call'),
  modelId: z.string().min(1),
  maxOutputTokens: z.int().positive(),
  usage: UsageSchema,
  latencyMs: z.int().nonnegative(),
  /** 2 when the first answer came back under half its word budget and the call was made again. */
  attempts: z.int().min(1),
  /** The answer used its whole allowance, so its end is probably missing. */
  truncated: z.boolean(),
  /**
   * Room on top of `maxOutputTokens` for a model that thinks (ADR-0017); 0 for one that
   * does not, and for every record made before there was such an arm.
   */
  thinkingRoomTokens: z.int().nonnegative().default(0),
});

const SwarmDetailSchema = z.object({
  kind: z.literal('swarm'),
  runId: z.string().min(1),
  rounds: z.int().nonnegative(),
  status: RunStatusSchema,
  reason: RunEndReasonSchema,
  entries: z.int().nonnegative(),
  elapsedMs: z.number().nonnegative(),
  usage: UsageSchema,
  confidence: z.number().nullable(),
  /** `final` when the answer is the run's write-up, `draft` when the write-up failed. */
  stage: SynthesisStageSchema.nullable(),
  writeUp: z
    .object({
      maxOutputTokens: z.int().positive(),
      wordBudget: z.int().positive(),
      written: z.boolean(),
      costUsd: z.number().nonnegative(),
      attempts: z.int().min(1),
      short: z.boolean(),
      retriedFor: z.array(WriteUpRetryReasonSchema),
      /** Sentences of the answer that mention the board, the agents or its writer's confidence. */
      leaks: z.array(z.string()),
    })
    .nullable(),
  /** Why the answer is not the write-up, in the controller's words; null when it is. */
  writeUpFailure: z.string().nullable(),
  critiques: z.object({ raised: z.int().nonnegative(), resolved: z.int().nonnegative() }),
  calls: z.object({ made: z.int().nonnegative(), rejected: z.int().nonnegative() }),
});

// ── The trial strategies (ADR-0017) ──────────────────────────────────────────────────────

/** The drafts a sample arm merges: a run's first three that are not void. */
export const DRAFTS_PER_RUN = 3;
/**
 * The draws a run of the pool may take to get them (ADR-0018): a draft that is void after
 * its retry is drawn again, until the run has its three or this many have been drawn.
 */
export const MAX_DRAWS_PER_RUN = 8;

export const SEVERITIES = ['blocking', 'major', 'minor'] as const;

/** One thing a critic found wrong. The key order is the order the model writes them in. */
export const FindingSchema = z.object({
  where: z.string().min(1),
  problem: z.string().min(1),
  severity: z.enum(SEVERITIES),
  fix: z.string(),
});
export type Finding = z.infer<typeof FindingSchema>;

/** A draw of the pool as an answer that looked at it accounts for it, void or not. */
const DraftUseSchema = z.object({
  index: z.int().min(1).max(MAX_DRAWS_PER_RUN),
  outcome: z.enum(['answered', 'void']),
  words: z.int().nonnegative(),
  /** What the draft cost when it was made; the stage paid it once, whoever used it. */
  costUsd: z.number().nonnegative(),
  latencyMs: z.int().nonnegative(),
  calls: z.int().min(1),
});
export type DraftUse = z.infer<typeof DraftUseSchema>;

/** One answer-shaped call of a strategy with its retry: a merge or a rewrite. */
const AnswerStepSchema = z.object({
  modelId: z.string().min(1),
  /** Of the reply that was kept. */
  usage: UsageSchema,
  latencyMs: z.int().nonnegative(),
  attempts: z.int().min(1),
  truncated: z.boolean(),
  words: z.int().nonnegative(),
  /** Every attempt together. */
  costUsd: z.number().nonnegative(),
});
export type AnswerStep = z.infer<typeof AnswerStepSchema>;

const CritiqueSchema = z.object({
  modelId: z.string().min(1),
  usage: UsageSchema,
  latencyMs: z.int().nonnegative(),
  attempts: z.int().min(1),
  costUsd: z.number().nonnegative(),
  /** What it handed on: the most severe first, eight at most. */
  findings: z.array(FindingSchema),
  /** Findings over the eight, left out. */
  dropped: z.int().nonnegative(),
  /** The reply was cut off at its allowance and its finished findings were kept. */
  salvaged: z.boolean(),
  /** Nothing of it could be read, twice: the refinement stopped with the answer it had. */
  failed: z.boolean(),
});
export type Critique = z.infer<typeof CritiqueSchema>;

/**
 * The second request for a merge whose first answer named its drafts (ADR-0018), as the
 * swarm's write-up is asked again for a leak (ADR-0016): the request quotes the sentences
 * and gives the first answer to build on.
 */
const MergeAgainSchema = z.object({
  /** The sentences of the first merge that named its drafts: why it was asked again. */
  sentences: z.array(z.string()).min(1),
  /** The second request's one call; null when the answer's cap did not cover it. */
  step: AnswerStepSchema.nullable(),
  /** Whether the second reply is the answer. When it is not, the first stands. */
  kept: z.boolean(),
  /** The reply that is not the answer, kept for the record; null when no second came. */
  discarded: z.string().nullable(),
});

const SampleDetailSchema = z.object({
  kind: z.literal('sample'),
  /** Every draw of the run the answer looked at, in order; the ones not void were merged. */
  drafts: z.array(DraftUseSchema),
  /** How many drafts went into the merge: 3, 2, or 0 when there was none. */
  merged: z.int().nonnegative(),
  /** The merge as first asked for, with the retry of its length guard. */
  merge: AnswerStepSchema.nullable(),
  /** Null when the first merge named no draft, and in every record made before ADR-0018. */
  again: MergeAgainSchema.nullable().default(null),
  /** The sentences of the answer that name its drafts: it is scored all the same, and flagged. */
  naming: z.array(z.string()).default([]),
  /** Calls, cost and time of the whole answer, its drafts included. */
  calls: z.int().nonnegative(),
  costUsd: z.number().nonnegative(),
  elapsedMs: z.number().nonnegative(),
  /** The merger's prompt. */
  prompt: PromptRefSchema,
});

const RefineDetailSchema = z.object({
  kind: z.literal('refine'),
  /** The draws looked at for a start, in order: the last one is the starting draft. */
  drafts: z.array(DraftUseSchema),
  rounds: z.array(
    z.object({
      critique: CritiqueSchema,
      /**
       * The rewrite that followed, with its text; null when the round ended on the
       * critique. `kept` is false for a rewrite that is void or was cut off at its
       * allowance: it did not become the answer, and the version before it stands
       * (ADR-0018). Every rewrite made before that rule was kept.
       */
      revision: AnswerStepSchema.extend({
        text: z.string(),
        kept: z.boolean().default(true),
      }).nullable(),
    }),
  ),
  /** Rewrites that became the answer. 0: the answer is its starting draft, word for word. */
  revisions: z.int().nonnegative(),
  /**
   * Why it ended: a critique with nothing blocking or major (`clean`), both rounds used,
   * the answer's cap, a critique that could not be read, a rewrite that is void or was cut
   * off (the version before it is the answer), or no draft to start from. `void` is only
   * in records made before ADR-0018, when a void rewrite made the answer void.
   */
  stopped: z.enum([
    'clean',
    'rounds',
    'cap',
    'critique_failed',
    'rewrite_void',
    'rewrite_cut_off',
    'void',
    'no_draft',
  ]),
  calls: z.int().nonnegative(),
  costUsd: z.number().nonnegative(),
  elapsedMs: z.number().nonnegative(),
  prompts: z.object({ critic: PromptRefSchema, reviser: PromptRefSchema }),
});

const DetailSchema = z.discriminatedUnion('kind', [
  CallDetailSchema,
  SwarmDetailSchema,
  SampleDetailSchema,
  RefineDetailSchema,
]);

const AnswerBase = {
  problemId: z.string().min(1),
  arm: ArmSchema,
  run: z.int().min(1),
  at: z.string().min(1),
  /** The commit the answer was made on. */
  commit: z.string().nullable(),
  /** Everything paid for this answer: earlier failed attempts and discarded retries included. */
  spentUsd: z.number().nonnegative(),
  /** How many invocations have tried for it. */
  tries: z.int().min(1),
};

export const MeasuredAnswerSchema = z.discriminatedUnion('outcome', [
  z.object({
    ...AnswerBase,
    outcome: z.literal('answered'),
    text: z.string().min(1),
    words: z.int().positive(),
    /** The words it was asked for. */
    wordBudget: z.int().positive(),
    detail: DetailSchema,
  }),
  // Not an answer to score: none came, or it is under half its word budget after its retry.
  z.object({
    ...AnswerBase,
    outcome: z.literal('void'),
    why: z.string().min(1),
    text: z.string().nullable(),
    words: z.int().nonnegative(),
    wordBudget: z.int().positive().nullable(),
    detail: DetailSchema,
  }),
  // Nothing came of the attempt, for a reason outside the arm: tried again next time.
  z.object({ ...AnswerBase, outcome: z.literal('failed'), why: z.string().min(1) }),
]);
export type MeasuredAnswer = z.infer<typeof MeasuredAnswerSchema>;
export type AnsweredAnswer = Extract<MeasuredAnswer, { outcome: 'answered' }>;
export type AnswerDetail = AnsweredAnswer['detail'];

// ── Drafts ───────────────────────────────────────────────────────────────────────────────

/** Which draw of the pool: `index` 1 to `MAX_DRAWS_PER_RUN` of a run, for each model that drafts. */
export interface DraftKey {
  problemId: string;
  alias: string;
  run: number;
  index: number;
}

export const draftSlug = (key: DraftKey): string =>
  `${key.alias.replace(/[^a-z0-9.-]/gi, '_')}--r${String(key.run)}--d${String(key.index)}`;

const DraftBase = {
  problemId: z.string().min(1),
  alias: z.string().min(1),
  run: z.int().min(1),
  index: z.int().min(1).max(MAX_DRAWS_PER_RUN),
  at: z.string().min(1),
  commit: z.string().nullable(),
  /** Everything paid for this draft: earlier failed attempts and its retry included. */
  spentUsd: z.number().nonnegative(),
  tries: z.int().min(1),
};

const DraftMade = {
  text: z.string().min(1),
  words: z.int().positive(),
  wordBudget: z.int().positive(),
  detail: CallDetailSchema,
};

/**
 * One draw: exactly what `call:<alias>` makes, by the same function. Void under the call
 * arm's own rule (under half its word budget after its retry), and then kept on record
 * while the run draws another; failed for a reason outside the model, and then tried
 * again by the next invocation.
 */
export const DraftRecordSchema = z.discriminatedUnion('outcome', [
  z.object({ ...DraftBase, ...DraftMade, outcome: z.literal('answered') }),
  z.object({ ...DraftBase, ...DraftMade, outcome: z.literal('void'), why: z.string().min(1) }),
  z.object({ ...DraftBase, outcome: z.literal('failed'), why: z.string().min(1) }),
]);
export type DraftRecord = z.infer<typeof DraftRecordSchema>;
export type UsableDraft = Exclude<DraftRecord, { outcome: 'failed' }>;

// ── Scores ───────────────────────────────────────────────────────────────────────────────

/** Which score: an answer is scored `score` = 1, 2, … times, each by a call of its own. */
export interface ScoreKey extends AnswerKey {
  score: number;
}

export const scoreSlug = (key: ScoreKey): string => `${answerSlug(key)}--s${String(key.score)}`;

const ScoreBase = {
  problemId: z.string().min(1),
  arm: ArmSchema,
  run: z.int().min(1),
  score: z.int().min(1),
  at: z.string().min(1),
  judgeModelId: z.string().min(1),
  spentUsd: z.number().nonnegative(),
  tries: z.int().min(1),
};

export const ScoreRecordSchema = z.discriminatedUnion('outcome', [
  z.object({
    ...ScoreBase,
    outcome: z.literal('scored'),
    /** The weighted rubric percentage, as a pass computes it. */
    percent: z.number().min(0).max(100),
    /** Per rubric criterion, the judge's reason and its 0 to 3. */
    scores: z.record(z.string(), z.object({ reason: z.string(), score: z.int().min(0).max(3) })),
    note: z.string(),
    usage: UsageSchema,
  }),
  z.object({ ...ScoreBase, outcome: z.literal('failed'), why: z.string().min(1) }),
]);
export type ScoreRecord = z.infer<typeof ScoreRecordSchema>;
export type ScoredRecord = Extract<ScoreRecord, { outcome: 'scored' }>;

// ── Manifest ─────────────────────────────────────────────────────────────────────────────

/** What the measurement is: fixed when it is first generated, read by every later stage. */
export const ManifestSchema = z.object({
  label: z.string().min(1),
  createdAt: z.string().min(1),
  commit: z.string().nullable(),
  /** The profile whose judge scores the answers and whose baseline model sizes them. */
  profile: z.string().min(1),
  /** In the order they are worked through. */
  arms: z.array(ArmSchema).min(1),
  /** Runs of each swarm, sample and refine arm per problem; a call arm has one answer. */
  runs: z.int().min(1),
  /** How many times each answer is scored. */
  scoresPerAnswer: z.int().min(1),
  /** Every problem of the measurement, in file order. */
  problemIds: z.array(z.string().min(1)).min(1),
  /** The words every answer is asked for. */
  wordBudget: z.int().positive(),
  /** The cap on each swarm run, and the cap the answer's length is sized under. */
  runCapUsd: z.number().nonnegative(),
  /** Each swarm arm beside the call arm it is compared with: its Synthesizer's own model. */
  comparisons: z.array(z.object({ swarm: ArmSchema, call: ArmSchema })),
  /**
   * The label of an earlier measurement of the same problems whose arms the report shows
   * beside this one's, read from its records and never written to (ADR-0017); null for a
   * measurement that stands alone.
   */
  beside: z.string().min(1).nullable().default(null),
  /** The prompts of the sample and refine arms as first used; null when it has no such arm. */
  prompts: StrategyPromptRefsSchema.nullable().default(null),
  /**
   * For each arm of a trial strategy, by its name, the model aliases whose single call it
   * is set against: the model that writes its final answer first, then any other model
   * it uses. A call that thinks names the same model not thinking. Empty for other arms.
   */
  references: z.record(z.string(), z.array(z.string().min(1))).default({}),
  /** What stands behind each arm, the judge and the sizing model, for the report's header. */
  models: z.record(z.string(), z.string()),
  /** The stage caps as last given: dollars over the whole stage, across invocations. */
  caps: z.object({ generateUsd: z.number().nullable(), scoreUsd: z.number().nullable() }),
  fake: z.boolean(),
});
export type Manifest = z.infer<typeof ManifestSchema>;

// ── The store ────────────────────────────────────────────────────────────────────────────

export interface MeasureStore {
  readManifest(): Promise<Manifest | undefined>;
  writeManifest(manifest: Manifest): Promise<void>;
  readAnswer(key: AnswerKey): Promise<MeasuredAnswer | undefined>;
  writeAnswer(record: MeasuredAnswer): Promise<void>;
  listAnswers(): Promise<MeasuredAnswer[]>;
  readScore(key: ScoreKey): Promise<ScoreRecord | undefined>;
  writeScore(record: ScoreRecord): Promise<void>;
  listScores(): Promise<ScoreRecord[]>;
  readDraft(key: DraftKey): Promise<DraftRecord | undefined>;
  writeDraft(record: DraftRecord): Promise<void>;
  listDrafts(): Promise<DraftRecord[]>;
}

const readJson = async (path: string): Promise<unknown> => {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // A file cut off mid-write is as good as absent: the item is done again.
    return undefined;
  }
};

const writeJson = async (dir: string, name: string, value: unknown): Promise<void> => {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, name), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
};

/** Every `.json` under `<root>/<problem>/`, parsed; unreadable files are left out. */
const readAll = async <T>(root: string, schema: z.ZodType<T>): Promise<T[]> => {
  let problems: string[];
  try {
    problems = (await readdir(root)).sort();
  } catch {
    return [];
  }
  const records: T[] = [];
  for (const problem of problems) {
    let names: string[];
    try {
      names = (await readdir(join(root, problem))).filter((n) => n.endsWith('.json')).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      const parsed = schema.safeParse(await readJson(join(root, problem, name)));
      if (parsed.success) records.push(parsed.data);
    }
  }
  return records;
};

/** The measurement's folder on disk. */
export const fileMeasureStore = (dir: string): MeasureStore => {
  const answers = join(dir, 'answers');
  const scores = join(dir, 'scores');
  const drafts = join(dir, 'drafts');
  return {
    async readManifest() {
      const parsed = ManifestSchema.safeParse(await readJson(join(dir, 'manifest.json')));
      return parsed.success ? parsed.data : undefined;
    },
    writeManifest: (manifest) => writeJson(dir, 'manifest.json', manifest),
    async readAnswer(key) {
      const parsed = MeasuredAnswerSchema.safeParse(
        await readJson(join(answers, key.problemId, `${answerSlug(key)}.json`)),
      );
      return parsed.success ? parsed.data : undefined;
    },
    writeAnswer: (record) =>
      writeJson(join(answers, record.problemId), `${answerSlug(record)}.json`, record),
    listAnswers: () => readAll(answers, MeasuredAnswerSchema),
    async readScore(key) {
      const parsed = ScoreRecordSchema.safeParse(
        await readJson(join(scores, key.problemId, `${scoreSlug(key)}.json`)),
      );
      return parsed.success ? parsed.data : undefined;
    },
    writeScore: (record) =>
      writeJson(join(scores, record.problemId), `${scoreSlug(record)}.json`, record),
    listScores: () => readAll(scores, ScoreRecordSchema),
    async readDraft(key) {
      const parsed = DraftRecordSchema.safeParse(
        await readJson(join(drafts, key.problemId, `${draftSlug(key)}.json`)),
      );
      return parsed.success ? parsed.data : undefined;
    },
    writeDraft: (record) =>
      writeJson(join(drafts, record.problemId), `${draftSlug(record)}.json`, record),
    listDrafts: () => readAll(drafts, DraftRecordSchema),
  };
};

/** The same store in memory, for tests. */
export const memoryMeasureStore = (): MeasureStore => {
  let manifest: Manifest | undefined;
  const answers = new Map<string, MeasuredAnswer>();
  const scores = new Map<string, ScoreRecord>();
  const drafts = new Map<string, DraftRecord>();
  const draftKey = (key: DraftKey): string => `${key.problemId}/${draftSlug(key)}`;
  const scoreId = (key: ScoreKey): string => `${key.problemId}/${scoreSlug(key)}`;
  const sorted = <T>(map: Map<string, T>): T[] =>
    [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value);
  return {
    readManifest: () => Promise.resolve(manifest),
    writeManifest: (next) => {
      manifest = next;
      return Promise.resolve();
    },
    readAnswer: (key) => Promise.resolve(answers.get(answerId(key))),
    writeAnswer: (record) => {
      answers.set(answerId(record), record);
      return Promise.resolve();
    },
    listAnswers: () => Promise.resolve(sorted(answers)),
    readScore: (key) => Promise.resolve(scores.get(scoreId(key))),
    writeScore: (record) => {
      scores.set(scoreId(record), record);
      return Promise.resolve();
    },
    listScores: () => Promise.resolve(sorted(scores)),
    readDraft: (key) => Promise.resolve(drafts.get(draftKey(key))),
    writeDraft: (record) => {
      drafts.set(draftKey(record), record);
      return Promise.resolve();
    },
    listDrafts: () => Promise.resolve(sorted(drafts)),
  };
};
