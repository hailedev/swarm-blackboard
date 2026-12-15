import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { UsageSchema } from '@team/core';
import { z } from 'zod';

import { IdeasDesignRecordSchema } from './ideas-design';
import { IdeaPromptRefsSchema } from './ideas-prompts';
import {
  JudgedBatchRecordSchema,
  JudgePlanSchema,
  SameIdeaRecordSchema,
  type JudgedBatchRecord,
  type JudgePlan,
} from './ideas-same-schema';
import { OllamaSightingSchema } from './measure-store';

// The records of a measurement of idea pools (ADR-0022), one JSON file each under
// evals/results/<date>-<label>/, and the store that reads and writes them:
//
//   manifest.json                              what the measurement is, fixed when first generated
//   draws/<problem>/<alias>--<slot>--d<k>.json one call for one answer: answered, void or failed
//   distances/<problem>.json                   the distance between every two ideas of a problem
//   pairs/<problem>.json                       the pairs a rehearsal had judged same or different
//   threshold.json                             the distance those judgments put the line at
//   ratings/<problem>/plan.json                which idea is in which batch, fixed once made
//   ratings/<problem>/batch-<kk>.json          one rater call: a rating for every idea of the batch
//   judged/<problem>/plan.json                 which pair of good ideas is in which batch (ADR-0024)
//   judged/<problem>/batch-<kk>.json           one judge call: the same idea or not, for every pair
//
// A stage reads what is on disk, skips what is done and tries again what failed. What a
// stage has spent is the sum over its records, so its cap holds across invocations.

// ── Ideas and draws ──────────────────────────────────────────────────────────────────────

export const IdeaSchema = z.object({
  title: z.string().min(1),
  description: z.string().min(1),
});
export type Idea = z.infer<typeof IdeaSchema>;

/**
 * An idea as a model reads it and as it is embedded: its title, then its description, on one
 * line whatever line breaks the model put in them.
 */
export const ideaText = (idea: Idea): string =>
  `${idea.title.trim().replace(/[.\s]+$/, '')}. ${idea.description.trim()}`.replace(/\s+/g, ' ');

/** Two ideas with this key are one text: rated once, and never a pair worth judging. */
export const textKey = (idea: Idea): string => ideaText(idea).toLowerCase().replace(/\s+/g, ' ');

export interface SlotKey {
  problemId: string;
  alias: string;
  slot: string;
}

export interface DrawKey extends SlotKey {
  /** 1 to the design's `maxDraws`. */
  index: number;
}

const safe = (name: string): string => name.replace(/[^a-z0-9.-]/gi, '_');

export const drawSlug = (key: Omit<DrawKey, 'problemId'>): string =>
  `${safe(key.alias)}--${safe(key.slot)}--d${String(key.index)}`;

export const drawId = (key: DrawKey): string =>
  `${key.problemId}/${key.alias} ${key.slot} draw ${String(key.index)}`;

/** The id of an idea within its problem: who made it, in which answer, and where in it. */
export const ideaId = (alias: string, slot: string, n: number): string =>
  `${alias}/${slot}/${String(n)}`;

const DrawBase = z.object({
  problemId: z.string().min(1),
  alias: z.string().min(1),
  slot: z.string().min(1),
  index: z.int().min(1),
  /** How many ideas the call was asked for. */
  asked: z.int().min(1),
  at: z.string().min(1),
  commit: z.string().nullable(),
  modelId: z.string().min(1),
  /** The answer's own allowance, and the room on top for a model that thinks. */
  maxOutputTokens: z.int().positive(),
  thinkingRoomTokens: z.int().nonnegative(),
  usage: UsageSchema,
  latencyMs: z.int().nonnegative(),
  /** By the clock, from before the call to after it: a local model's loading included. */
  elapsedMs: z.int().nonnegative(),
  /** What this draw cost, every try of it. */
  spentUsd: z.number().nonnegative(),
  tries: z.int().min(1),
});

export const DrawRecordSchema = z.discriminatedUnion('outcome', [
  DrawBase.extend({
    outcome: z.literal('answered'),
    /** Exactly `asked` ideas: the first of what came back. */
    ideas: z.array(IdeaSchema).min(1),
    /** Ideas past the number asked for, which were not kept. */
    extra: z.int().nonnegative(),
    /**
     * The reply ran on until it was cut off at its allowance, and the ideas it had finished
     * were enough: the first of them are the answer (ADR-0023).
     */
    cutOff: z.boolean().default(false),
  }),
  DrawBase.extend({
    /** Not an answer, and the model's doing: too few ideas, a reply that failed the schema or was cut off. */
    outcome: z.literal('void'),
    why: z.string().min(1),
    /** What did come back, for the record. */
    ideas: z.array(IdeaSchema),
  }),
  DrawBase.extend({
    /** Nothing came of it for a reason outside the model; the next invocation tries again. */
    outcome: z.literal('failed'),
    why: z.string().min(1),
  }),
]);
export type DrawRecord = z.infer<typeof DrawRecordSchema>;
export type AnsweredDraw = Extract<DrawRecord, { outcome: 'answered' }>;

// ── Distances ────────────────────────────────────────────────────────────────────────────

export const DistancesRecordSchema = z.object({
  problemId: z.string().min(1),
  at: z.string().min(1),
  embedder: z.object({ model: z.string().min(1), digest: z.string().nullable() }),
  dimensions: z.int().nonnegative(),
  /** The ideas the distances are between, in the order of the triangle. */
  ideaIds: z.array(z.string().min(1)),
  /** The hash of those ideas' ids and texts: other ideas need other distances. */
  ideasSha256: z.string().regex(/^[0-9a-f]{64}$/),
  /**
   * The cosine distance of every pair i < j, row by row, each as an unsigned 16-bit number
   * (distance / 2 x 65535, little-endian), in base64: a step of 0.00003.
   */
  encoded: z.string(),
});
export type DistancesRecord = z.infer<typeof DistancesRecordSchema>;

const MAX_U16 = 65_535;

/** Where the pair (i, j), i < j, sits in the row-by-row upper triangle of n items. */
const triangleIndex = (i: number, j: number, n: number): number =>
  i * n - (i * (i + 1)) / 2 + (j - i - 1);

/** The upper triangle of a distance matrix over `n` items, as the record keeps it. */
export const encodeDistances = (n: number, distance: (i: number, j: number) => number): string => {
  const bytes = Buffer.alloc(n < 2 ? 0 : ((n * (n - 1)) / 2) * 2);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const clamped = Math.min(2, Math.max(0, distance(i, j)));
      bytes.writeUInt16LE(Math.round((clamped / 2) * MAX_U16), triangleIndex(i, j, n) * 2);
    }
  }
  return bytes.toString('base64');
};

/** The distance between two ideas of a record, by their position; 0 for an idea and itself. */
export const decodeDistances = (
  record: Pick<DistancesRecord, 'encoded' | 'ideaIds'>,
): ((i: number, j: number) => number) => {
  const n = record.ideaIds.length;
  const bytes = Buffer.from(record.encoded, 'base64');
  return (i, j) => {
    if (i === j) return 0;
    const [low, high] = i < j ? [i, j] : [j, i];
    const at = triangleIndex(low, high, n) * 2;
    return at + 1 < bytes.length ? (bytes.readUInt16LE(at) / MAX_U16) * 2 : Number.NaN;
  };
};

// ── Pairs and the threshold ──────────────────────────────────────────────────────────────

export const PairSchema = z.object({
  /** Its number in the batch the judge saw. */
  n: z.int().min(1),
  a: z.string().min(1),
  b: z.string().min(1),
  distance: z.number().nonnegative(),
  /** Its place among the problem's pairs, the closest first, from 1. */
  rank: z.int().min(1),
});
export type Pair = z.infer<typeof PairSchema>;

const PairBatchBase = z.object({
  problemId: z.string().min(1),
  at: z.string().min(1),
  judgeModelId: z.string().min(1),
  pairs: z.array(PairSchema).min(1),
  /** How many of the problem's closest pairs the sample was spread over. */
  closest: z.int().min(1),
  /** The name of a further sample of the problem's pairs; empty for the first. */
  sample: z.string().default(''),
  /** What a further sample was limited to; null for the first, which is of the closest pairs. */
  band: z
    .object({
      twoModels: z.boolean(),
      from: z.number().nullable(),
      to: z.number().nullable(),
    })
    .nullable()
    .default(null),
  usage: UsageSchema,
  spentUsd: z.number().nonnegative(),
  tries: z.int().min(1),
  /** Calls made for the judgments kept: 2 when the first reply left a pair out. */
  attempts: z.int().min(1),
});

export const PairBatchRecordSchema = z.discriminatedUnion('outcome', [
  PairBatchBase.extend({
    outcome: z.literal('judged'),
    judgements: z.array(z.object({ n: z.int().min(1), same: z.boolean() })),
  }),
  PairBatchBase.extend({ outcome: z.literal('failed'), why: z.string().min(1) }),
]);
export type PairBatchRecord = z.infer<typeof PairBatchRecordSchema>;

export const ThresholdRecordSchema = z.object({
  at: z.string().min(1),
  /** Pairs judged, and how the judge called them. */
  pairs: z.int().nonnegative(),
  same: z.int().nonnegative(),
  different: z.int().nonnegative(),
  /** The distance that best separates the two; null when the judge called every pair alike. */
  threshold: z.number().nullable(),
  /** At that distance: the share of `same` pairs at or under it and of `different` pairs over it, and their mean. */
  sameWithin: z.number().nullable(),
  differentBeyond: z.number().nullable(),
  balancedAccuracy: z.number().nullable(),
  /** The range of distances that separate as well; the threshold is its middle. */
  range: z.object({ from: z.number(), to: z.number() }).nullable(),
  /** The distances of the pairs judged, lowest and highest. */
  sampled: z.object({ from: z.number(), to: z.number() }).nullable(),
});
export type ThresholdRecord = z.infer<typeof ThresholdRecordSchema>;

// ── Ratings ──────────────────────────────────────────────────────────────────────────────

export const RatingItemSchema = z.object({
  /** Its number in the batch the rater saw. */
  n: z.int().min(1),
  /** Every idea of the problem with this text: they share the rating. */
  ideaIds: z.array(z.string().min(1)).min(1),
});
export type RatingItem = z.infer<typeof RatingItemSchema>;

export const RatingPlanSchema = z.object({
  problemId: z.string().min(1),
  at: z.string().min(1),
  seed: z.int().nonnegative(),
  batchSize: z.int().min(1),
  /** The hash of the ideas the plan was made for: it is not made again for others. */
  ideasSha256: z.string().regex(/^[0-9a-f]{64}$/),
  batches: z.array(z.object({ batch: z.int().min(1), items: z.array(RatingItemSchema).min(1) })),
});
export type RatingPlan = z.infer<typeof RatingPlanSchema>;

const RatingBatchBase = z.object({
  problemId: z.string().min(1),
  batch: z.int().min(1),
  at: z.string().min(1),
  raterModelId: z.string().min(1),
  usage: UsageSchema,
  latencyMs: z.int().nonnegative(),
  spentUsd: z.number().nonnegative(),
  tries: z.int().min(1),
  /** Calls made for the ratings kept: 2 when the first reply left an idea out. */
  attempts: z.int().min(1),
});

export const RatingBatchRecordSchema = z.discriminatedUnion('outcome', [
  RatingBatchBase.extend({
    outcome: z.literal('rated'),
    ratings: z.array(z.object({ n: z.int().min(1), rating: z.int().min(0).max(3) })),
  }),
  RatingBatchBase.extend({ outcome: z.literal('failed'), why: z.string().min(1) }),
]);
export type RatingBatchRecord = z.infer<typeof RatingBatchRecordSchema>;

// ── The manifest ─────────────────────────────────────────────────────────────────────────

export const IdeasManifestSchema = z.object({
  label: z.string().min(1),
  createdAt: z.string().min(1),
  commit: z.string().nullable(),
  design: IdeasDesignRecordSchema,
  /** Every problem of the measurement, in file order. */
  problemIds: z.array(z.string().min(1)).min(1),
  prompts: IdeaPromptRefsSchema,
  /** What stands behind each alias, the rater and the embedder, for the report's header. */
  models: z.record(z.string(), z.string()),
  /** One entry each time the Ollama server's version or a digest differs from the entry before. */
  ollama: z.array(OllamaSightingSchema).default([]),
  /** By alias: the sampling parameters and capabilities each local model ships with. */
  shipped: z
    .record(
      z.string(),
      z.object({ parameters: z.string().nullable(), capabilities: z.array(z.string()) }),
    )
    .default({}),
  /** By alias: what one short call with thinking off showed, the last time it was asked. */
  probes: z
    .record(
      z.string(),
      z.object({
        at: z.string().min(1),
        thinkingChars: z.int().nonnegative(),
        tokensPerSecond: z.number().nullable(),
      }),
    )
    .default({}),
  /**
   * The rules by which pairs of good ideas are judged the same idea or not (ADR-0024), fixed
   * when the first pair is judged; null before that, and for a measurement that goes by one
   * line of distance.
   */
  sameIdea: SameIdeaRecordSchema.nullable().default(null),
  /** The stage caps as last given: dollars over the whole stage, across invocations. */
  caps: z.object({
    generateUsd: z.number().nullable(),
    pairsUsd: z.number().nullable(),
    rateUsd: z.number().nullable(),
    judgeUsd: z.number().nullable().default(null),
  }),
  fake: z.boolean(),
});
export type IdeasManifest = z.infer<typeof IdeasManifestSchema>;

// ── The store ────────────────────────────────────────────────────────────────────────────

export interface IdeasStore {
  readManifest(): Promise<IdeasManifest | undefined>;
  writeManifest(manifest: IdeasManifest): Promise<void>;
  readDraw(key: DrawKey): Promise<DrawRecord | undefined>;
  writeDraw(record: DrawRecord): Promise<void>;
  listDraws(): Promise<DrawRecord[]>;
  readDistances(problemId: string): Promise<DistancesRecord | undefined>;
  writeDistances(record: DistancesRecord): Promise<void>;
  readPairBatch(problemId: string, sample?: string): Promise<PairBatchRecord | undefined>;
  writePairBatch(record: PairBatchRecord): Promise<void>;
  listPairBatches(): Promise<PairBatchRecord[]>;
  readThreshold(): Promise<ThresholdRecord | undefined>;
  writeThreshold(record: ThresholdRecord): Promise<void>;
  readRatingPlan(problemId: string): Promise<RatingPlan | undefined>;
  writeRatingPlan(plan: RatingPlan): Promise<void>;
  readRatingBatch(problemId: string, batch: number): Promise<RatingBatchRecord | undefined>;
  writeRatingBatch(record: RatingBatchRecord): Promise<void>;
  listRatingBatches(): Promise<RatingBatchRecord[]>;
  readJudgePlan(problemId: string): Promise<JudgePlan | undefined>;
  writeJudgePlan(plan: JudgePlan): Promise<void>;
  readJudgedBatch(problemId: string, batch: number): Promise<JudgedBatchRecord | undefined>;
  writeJudgedBatch(record: JudgedBatchRecord): Promise<void>;
  listJudgedBatches(): Promise<JudgedBatchRecord[]>;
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

const read = async <T>(path: string, schema: z.ZodType<T>): Promise<T | undefined> => {
  const parsed = schema.safeParse(await readJson(path));
  return parsed.success ? parsed.data : undefined;
};

const names = async (dir: string, pattern: RegExp): Promise<string[]> => {
  try {
    return (await readdir(dir)).filter((name) => pattern.test(name)).sort();
  } catch {
    return [];
  }
};

/** Every matching file under `<root>/<folder>/`, parsed; unreadable files are left out. */
const readNested = async <T>(root: string, pattern: RegExp, schema: z.ZodType<T>): Promise<T[]> => {
  const records: T[] = [];
  for (const folder of await names(root, /^[^.]/)) {
    for (const name of await names(join(root, folder), pattern)) {
      const record = await read(join(root, folder, name), schema);
      if (record !== undefined) records.push(record);
    }
  }
  return records;
};

const batchName = (batch: number): string => `batch-${String(batch).padStart(2, '0')}.json`;

/** The file of a problem's sample of pairs: the first sample has the problem's name alone. */
const pairFile = (problemId: string, sample: string): string =>
  `${problemId}${sample === '' ? '' : `--${safe(sample)}`}.json`;

/** The measurement's folder on disk. */
export const fileIdeasStore = (dir: string): IdeasStore => {
  const draws = join(dir, 'draws');
  const distances = join(dir, 'distances');
  const pairs = join(dir, 'pairs');
  const ratings = join(dir, 'ratings');
  const judged = join(dir, 'judged');
  return {
    readManifest: () => read(join(dir, 'manifest.json'), IdeasManifestSchema),
    writeManifest: (manifest) => writeJson(dir, 'manifest.json', manifest),
    readDraw: (key) => read(join(draws, key.problemId, `${drawSlug(key)}.json`), DrawRecordSchema),
    writeDraw: (record) =>
      writeJson(join(draws, record.problemId), `${drawSlug(record)}.json`, record),
    listDraws: () => readNested(draws, /\.json$/, DrawRecordSchema),
    readDistances: (problemId) => read(join(distances, `${problemId}.json`), DistancesRecordSchema),
    writeDistances: (record) => writeJson(distances, `${record.problemId}.json`, record),
    readPairBatch: (problemId, sample = '') =>
      read(join(pairs, pairFile(problemId, sample)), PairBatchRecordSchema),
    writePairBatch: (record) => writeJson(pairs, pairFile(record.problemId, record.sample), record),
    async listPairBatches() {
      const records: PairBatchRecord[] = [];
      for (const name of await names(pairs, /\.json$/)) {
        const record = await read(join(pairs, name), PairBatchRecordSchema);
        if (record !== undefined) records.push(record);
      }
      return records;
    },
    readThreshold: () => read(join(dir, 'threshold.json'), ThresholdRecordSchema),
    writeThreshold: (record) => writeJson(dir, 'threshold.json', record),
    readRatingPlan: (problemId) => read(join(ratings, problemId, 'plan.json'), RatingPlanSchema),
    writeRatingPlan: (plan) => writeJson(join(ratings, plan.problemId), 'plan.json', plan),
    readRatingBatch: (problemId, batch) =>
      read(join(ratings, problemId, batchName(batch)), RatingBatchRecordSchema),
    writeRatingBatch: (record) =>
      writeJson(join(ratings, record.problemId), batchName(record.batch), record),
    listRatingBatches: () => readNested(ratings, /^batch-\d+\.json$/, RatingBatchRecordSchema),
    readJudgePlan: (problemId) => read(join(judged, problemId, 'plan.json'), JudgePlanSchema),
    writeJudgePlan: (plan) => writeJson(join(judged, plan.problemId), 'plan.json', plan),
    readJudgedBatch: (problemId, batch) =>
      read(join(judged, problemId, batchName(batch)), JudgedBatchRecordSchema),
    writeJudgedBatch: (record) =>
      writeJson(join(judged, record.problemId), batchName(record.batch), record),
    listJudgedBatches: () => readNested(judged, /^batch-\d+\.json$/, JudgedBatchRecordSchema),
  };
};

/** The same store in memory, for tests. */
export const memoryIdeasStore = (): IdeasStore => {
  let manifest: IdeasManifest | undefined;
  let threshold: ThresholdRecord | undefined;
  const draws = new Map<string, DrawRecord>();
  const distances = new Map<string, DistancesRecord>();
  const pairs = new Map<string, PairBatchRecord>();
  const plans = new Map<string, RatingPlan>();
  const batches = new Map<string, RatingBatchRecord>();
  const judgePlans = new Map<string, JudgePlan>();
  const judgedBatches = new Map<string, JudgedBatchRecord>();
  const sorted = <T>(map: Map<string, T>): T[] =>
    [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value);
  const drawKey = (key: DrawKey): string => `${key.problemId}/${drawSlug(key)}`;
  const batchKey = (problemId: string, batch: number): string => `${problemId}/${batchName(batch)}`;
  return {
    readManifest: () => Promise.resolve(manifest),
    writeManifest: (next) => {
      manifest = next;
      return Promise.resolve();
    },
    readDraw: (key) => Promise.resolve(draws.get(drawKey(key))),
    writeDraw: (record) => {
      draws.set(drawKey(record), record);
      return Promise.resolve();
    },
    listDraws: () => Promise.resolve(sorted(draws)),
    readDistances: (problemId) => Promise.resolve(distances.get(problemId)),
    writeDistances: (record) => {
      distances.set(record.problemId, record);
      return Promise.resolve();
    },
    readPairBatch: (problemId, sample = '') =>
      Promise.resolve(pairs.get(pairFile(problemId, sample))),
    writePairBatch: (record) => {
      pairs.set(pairFile(record.problemId, record.sample), record);
      return Promise.resolve();
    },
    listPairBatches: () => Promise.resolve(sorted(pairs)),
    readThreshold: () => Promise.resolve(threshold),
    writeThreshold: (record) => {
      threshold = record;
      return Promise.resolve();
    },
    readRatingPlan: (problemId) => Promise.resolve(plans.get(problemId)),
    writeRatingPlan: (plan) => {
      plans.set(plan.problemId, plan);
      return Promise.resolve();
    },
    readRatingBatch: (problemId, batch) => Promise.resolve(batches.get(batchKey(problemId, batch))),
    writeRatingBatch: (record) => {
      batches.set(batchKey(record.problemId, record.batch), record);
      return Promise.resolve();
    },
    listRatingBatches: () => Promise.resolve(sorted(batches)),
    readJudgePlan: (problemId) => Promise.resolve(judgePlans.get(problemId)),
    writeJudgePlan: (plan) => {
      judgePlans.set(plan.problemId, plan);
      return Promise.resolve();
    },
    readJudgedBatch: (problemId, batch) =>
      Promise.resolve(judgedBatches.get(batchKey(problemId, batch))),
    writeJudgedBatch: (record) => {
      judgedBatches.set(batchKey(record.problemId, record.batch), record);
      return Promise.resolve();
    },
    listJudgedBatches: () => Promise.resolve(sorted(judgedBatches)),
  };
};

/** What a stage has spent so far, from its records. */
export const spentOn = (records: readonly { spentUsd: number }[]): number =>
  records.reduce((sum, record) => sum + record.spentUsd, 0);
