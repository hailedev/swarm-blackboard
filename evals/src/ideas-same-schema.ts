import { UsageSchema } from '@team/core';
import { z } from 'zod';

// The shapes of what the judging of pairs keeps on disk (ADR-0024): its rules, the plan of a
// problem's batches, and a judged batch. They are apart from ideas-same.ts, which holds what
// is done with them, so that the store can read them without importing the rest.

export const PAIR_KINDS = ['same-answer', 'same-model', 'two-models'] as const;
/** Two ideas of one answer; of one model in two answers; of two models. */
export type PairKind = (typeof PAIR_KINDS)[number];

// ── The rules of the judging ─────────────────────────────────────────────────────────────
//
//   judge: opus                 # a roster alias
//   edge: 0.28                  # over it a pair is different; or one edge for each kind:
//   # edge: { same-answer: 0.22, same-model: 0.22, two-models: 0.28 }
//   batchSize: 40               # pairs to a call
//   repeat: 200                 # pairs judged a second time, in other batches
//   maxOutputTokens: 600
//   thinkingRoomTokens: 4000

const Distance = z.number().positive().max(2);

export const SameIdeaRulesSchema = z.strictObject({
  judge: z.string().min(1),
  edge: z.union([
    Distance,
    z.strictObject({ 'same-answer': Distance, 'same-model': Distance, 'two-models': Distance }),
  ]),
  batchSize: z.int().min(1),
  /** Pairs of the whole measurement judged a second time. */
  repeat: z.int().nonnegative(),
  maxOutputTokens: z.int().min(256),
  thinkingRoomTokens: z.int().nonnegative(),
});
export type SameIdeaRules = z.infer<typeof SameIdeaRulesSchema>;

/** The rules as the manifest keeps them: where they were read from, and the hash of that file. */
export const SameIdeaRecordSchema = SameIdeaRulesSchema.extend({
  file: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type SameIdeaRecord = z.infer<typeof SameIdeaRecordSchema>;

export const JudgePairSchema = z.object({
  a: z.string().min(1),
  b: z.string().min(1),
  distance: z.number().nonnegative(),
  kind: z.enum(PAIR_KINDS),
});
export type JudgePair = z.infer<typeof JudgePairSchema>;

const PlannedPairSchema = JudgePairSchema.extend({
  /** Its number in the batch the judge sees. */
  n: z.int().min(1),
  /** Whether the judge sees `b` first: the two ideas are shown in an order drawn from the seed. */
  flipped: z.boolean(),
});

export const JudgePlanSchema = z.object({
  problemId: z.string().min(1),
  at: z.string().min(1),
  seed: z.int().nonnegative(),
  /** What the plan was made for: other ideas, other ratings or other rules need another plan. */
  ideasSha256: z.string().regex(/^[0-9a-f]{64}$/),
  goodSha256: z.string().regex(/^[0-9a-f]{64}$/),
  rulesSha256: z.string().regex(/^[0-9a-f]{64}$/),
  batches: z.array(
    z.object({
      batch: z.int().min(1),
      /** A batch of pairs judged before, in other company: for the judge's agreement with itself. */
      repeat: z.boolean(),
      pairs: z.array(PlannedPairSchema).min(1),
    }),
  ),
});
export type JudgePlan = z.infer<typeof JudgePlanSchema>;

const JudgedBatchBase = z.object({
  problemId: z.string().min(1),
  batch: z.int().min(1),
  at: z.string().min(1),
  judgeModelId: z.string().min(1),
  usage: UsageSchema,
  latencyMs: z.int().nonnegative(),
  spentUsd: z.number().nonnegative(),
  tries: z.int().min(1),
  /** Calls made for the judgments kept: 2 when the first reply left a pair out. */
  attempts: z.int().min(1),
});

export const JudgedBatchRecordSchema = z.discriminatedUnion('outcome', [
  JudgedBatchBase.extend({
    outcome: z.literal('judged'),
    judgements: z.array(z.object({ n: z.int().min(1), same: z.boolean() })),
  }),
  JudgedBatchBase.extend({ outcome: z.literal('failed'), why: z.string().min(1) }),
]);
export type JudgedBatchRecord = z.infer<typeof JudgedBatchRecordSchema>;
