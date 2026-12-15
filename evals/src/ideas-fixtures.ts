import type { IdeasDesignRecord } from './ideas-design';
import { ideasHash, problemAnswers } from './ideas-pools';
import type { IdeaProblem } from './ideas-problems';
import type { IdeaPrompts } from './ideas-prompts';
import { makeRatingPlan } from './ideas-rate';
import {
  encodeDistances,
  type DrawRecord,
  type Idea,
  type IdeasManifest,
  type IdeasStore,
} from './ideas-store';

// A small measurement of idea pools with answers that can be counted by hand, for the tests
// of the stages after generation (ADR-0022). Two members, two briefs, two ideas an answer,
// so a pool holds four. An idea is a topic: two ideas are the same idea when their topics
// are, a topic that starts with `g` is good and one that starts with `b` is not.

export const SMALL_DESIGN: IdeasDesignRecord = {
  sets: ['development', 'held-out'],
  team: ['a', 'b'],
  yardsticks: [{ alias: 'y', briefed: true }],
  briefs: ['pragmatist', 'contrarian'],
  ideasPerAnswer: 2,
  plainAnswers: 2,
  tokensPerIdea: 200,
  maxDraws: 3,
  thinkingRoomTokens: 8_000,
  temperature: 1,
  embedder: 'embedder',
  rater: { alias: 'rater', batchSize: 5, maxOutputTokens: 600, thinkingRoomTokens: 1_000 },
  pairs: { perProblem: 6, closest: 1_000, maxOutputTokens: 600 },
  sameIdeaDistance: 0.5,
  goodRating: 2,
  seed: 7,
  file: 'small.yaml',
  sha256: '0'.repeat(64),
};

export const SMALL_PROBLEMS: IdeaProblem[] = [
  {
    id: 'bread',
    title: 'Bread',
    field: 'product',
    set: 'development',
    statement: 'What could the bakery do?',
  },
  {
    id: 'choir',
    title: 'Choir',
    field: 'arts',
    set: 'held-out',
    statement: 'What could the concert be?',
  },
];

const prompt = (text: string) => ({ version: 1, sha256: 'a'.repeat(64), text });
export const SMALL_PROMPTS: IdeaPrompts = {
  generator: prompt('# Giving ideas'),
  briefs: { pragmatist: prompt('Be practical.'), contrarian: prompt('Be contrary.') },
  rater: prompt('# Rating ideas'),
  sameIdea: prompt('# The same idea?'),
};

/**
 * Every answer, by model and slot, as topics. Worked out by hand in ideas-summary.test.ts:
 * `a` repeats itself in its plain answers, the two members share only `g1`, and the team's
 * pools hold four distinct good ideas each.
 */
export const TOPICS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  y: {
    'plain-1': ['g1', 'g2'],
    'plain-2': ['g3', 'g4'],
    'brief-pragmatist': ['g1', 'g1'],
    'brief-contrarian': ['g1', 'g1'],
    list: ['g1', 'g2', 'g3', 'g4'],
  },
  a: {
    'plain-1': ['g1', 'g2'],
    'plain-2': ['g1', 'g2'],
    'brief-pragmatist': ['g1', 'g3'],
    'brief-contrarian': ['g1', 'g4'],
    list: ['g1', 'g2', 'g7', 'b1'],
  },
  b: {
    'plain-1': ['g5', 'g6'],
    'plain-2': ['g5', 'b2'],
    'brief-pragmatist': ['g7', 'g5'],
    'brief-contrarian': ['g8', 'g5'],
    list: ['g5', 'g6', 'g1', 'b3'],
  },
};

export const topicIdea = (topic: string): Idea => ({
  title: `Topic ${topic}`,
  description: `Everything about ${topic}.`,
});

/** The topic of a fixture idea, from its title or its text. */
export const topicOf = (text: string): string => /Topic (\w+)/.exec(text)?.[1] ?? '';

export const USAGE = {
  inputTokens: 100,
  outputTokens: 50,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  reasoningTokens: 0,
  costUsd: 0,
};

export const answeredDraw = (
  problemId: string,
  alias: string,
  slot: string,
  ideas: Idea[],
  overrides: Partial<Pick<DrawRecord, 'index' | 'elapsedMs' | 'latencyMs' | 'spentUsd'>> = {},
): DrawRecord => ({
  problemId,
  alias,
  slot,
  index: 1,
  asked: ideas.length,
  at: '2026-12-15T00:00:00.000Z',
  commit: 'abc1234',
  modelId: `model-${alias}`,
  maxOutputTokens: ideas.length * 200,
  thinkingRoomTokens: 0,
  usage: USAGE,
  latencyMs: 2_000,
  elapsedMs: 3_000,
  spentUsd: 0,
  tries: 1,
  outcome: 'answered',
  ideas,
  extra: 0,
  cutOff: false,
  ...overrides,
});

/** A draw that came back with too few ideas. */
export const voidDraw = (
  problemId: string,
  alias: string,
  slot: string,
  index: number,
  ideas: Idea[] = [],
): DrawRecord => ({
  problemId,
  alias,
  slot,
  index,
  asked: 2,
  at: '2026-12-15T00:00:00.000Z',
  commit: 'abc1234',
  modelId: `model-${alias}`,
  maxOutputTokens: 400,
  thinkingRoomTokens: 0,
  usage: USAGE,
  latencyMs: 2_000,
  elapsedMs: 3_000,
  spentUsd: 0,
  tries: 1,
  outcome: 'void',
  why: `${String(ideas.length)} ideas of the 2 asked for`,
  ideas,
});

/** Writes every answer of `TOPICS` for each problem, leaving out the slots `skip` names. */
export const writeAnswers = async (
  store: IdeasStore,
  problems: readonly IdeaProblem[] = SMALL_PROBLEMS,
  skip: (problemId: string, alias: string, slot: string) => boolean = () => false,
): Promise<void> => {
  for (const problem of problems) {
    for (const [alias, slots] of Object.entries(TOPICS)) {
      for (const [slot, topics] of Object.entries(slots)) {
        if (skip(problem.id, alias, slot)) continue;
        await store.writeDraw(answeredDraw(problem.id, alias, slot, topics.map(topicIdea)));
      }
    }
  }
};

/** Writes the distances of a problem's ideas as they stand: 0 between two of one topic, else 1. */
export const writeDistances = async (store: IdeasStore, problemId: string): Promise<void> => {
  const draws = (await store.listDraws()).filter((d) => d.problemId === problemId);
  const { items } = problemAnswers(SMALL_DESIGN, draws);
  const topics = items.map((item) => topicOf(item.text));
  await store.writeDistances({
    problemId,
    at: '2026-12-15T00:00:00.000Z',
    embedder: { model: 'embedder', digest: null },
    dimensions: 3,
    ideaIds: items.map((item) => item.id),
    ideasSha256: ideasHash(items),
    encoded: encodeDistances(items.length, (i, j) => (topics[i] === topics[j] ? 0 : 1)),
  });
};

/** Writes the rating plan of a problem and every batch of it rated: 3 for a `g` topic, 0 for a `b`. */
export const writeRatings = async (store: IdeasStore, problemId: string): Promise<void> => {
  const draws = (await store.listDraws()).filter((d) => d.problemId === problemId);
  const { items } = problemAnswers(SMALL_DESIGN, draws);
  const plan = makeRatingPlan(
    problemId,
    items,
    SMALL_DESIGN.seed,
    SMALL_DESIGN.rater.batchSize,
    '2026-12-15T00:00:00.000Z',
  );
  await store.writeRatingPlan(plan);
  const itemOf = new Map(items.map((item) => [item.id, item]));
  for (const { batch, items: rated } of plan.batches) {
    await store.writeRatingBatch({
      problemId,
      batch,
      at: '2026-12-15T00:00:00.000Z',
      raterModelId: 'rater-model',
      usage: { ...USAGE, reasoningTokens: 40 * batch },
      latencyMs: 1_000,
      spentUsd: 0.01,
      tries: 1,
      attempts: 1,
      outcome: 'rated',
      ratings: rated.map((item) => ({
        n: item.n,
        rating: topicOf(itemOf.get(item.ideaIds[0] ?? '')?.text ?? '').startsWith('g') ? 3 : 0,
      })),
    });
  }
};

export const smallManifest = (overrides: Partial<IdeasManifest> = {}): IdeasManifest => ({
  label: 'small',
  createdAt: '2026-12-15T00:00:00.000Z',
  commit: 'abc1234',
  design: SMALL_DESIGN,
  problemIds: SMALL_PROBLEMS.map((p) => p.id),
  prompts: {
    generator: { version: 1, sha256: 'a'.repeat(64) },
    briefs: {
      pragmatist: { version: 1, sha256: 'a'.repeat(64) },
      contrarian: { version: 1, sha256: 'a'.repeat(64) },
    },
    rater: { version: 1, sha256: 'a'.repeat(64) },
    sameIdea: { version: 1, sha256: 'a'.repeat(64) },
  },
  models: { a: 'team member 1', b: 'team member 2', y: 'yardstick' },
  ollama: [],
  shipped: {},
  probes: {},
  caps: { generateUsd: 3, pairsUsd: null, rateUsd: 6 },
  fake: false,
  ...overrides,
});
