import {
  createFakeModel,
  type FakeModel,
  type FakeResponse,
  type ModelPricing,
  type ModelRequest,
} from '@team/core';

import type { IdeasDesignRecord } from './ideas-design';
import { runIdeasJudge, type JudgeTally } from './ideas-judge';
import { ideasHash, problemAnswers, type IdeaItem } from './ideas-pools';
import type { IdeaProblem } from './ideas-problems';
import type { IdeaPrompts } from './ideas-prompts';
import { makeRatingPlan } from './ideas-rate';
import type { SameIdeaRecord } from './ideas-same';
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

/**
 * Answers for the judging of pairs (ADR-0024), given in words of their own by `wordedIdea`,
 * so that two ideas of one topic are two texts a judge can be asked about. Worked out by
 * hand in ideas-summary.test.ts.
 */
export const WORDED_TOPICS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> =
  {
    y: {
      'plain-1': ['g1', 'g2'],
      'plain-2': ['g3', 'g4'],
      'brief-pragmatist': ['g1', 'g5'],
      'brief-contrarian': ['g1', 'g6'],
      list: ['g1', 'g2', 'g3', 'g4'],
    },
    a: {
      'plain-1': ['g1', 'g2'],
      'plain-2': ['g1', 'g3'],
      'brief-pragmatist': ['g1', 'g4'],
      'brief-contrarian': ['g2', 'g5'],
      list: ['g1', 'g2', 'g3', 'b1'],
    },
    b: {
      'plain-1': ['g2', 'g6'],
      'plain-2': ['g2', 'b2'],
      'brief-pragmatist': ['g4', 'g7'],
      'brief-contrarian': ['g1', 'g8'],
      list: ['g6', 'g6', 'g8', 'g9'],
    },
  };

/** An idea of a topic in words no other idea has: who wrote it, in which answer, at which place. */
export const wordedIdea = (topic: string, alias: string, slot: string, n: number): Idea => ({
  title: `Topic ${topic}`,
  description: `Everything about ${topic}, as ${alias} put it in ${slot} at ${String(n)}.`,
});

/** Who wrote a worded idea, from its text. */
export const writerOf = (text: string): string => /as (\w+) put it/.exec(text)?.[1] ?? '';

/**
 * How far apart two worded ideas are: of two topics 1; of one topic 0.05 in one answer, 0.1
 * in two answers of one model, and between two models 0.2, but 0.25 for the topic `g2`.
 */
export const wordedDistance = (a: IdeaItem, b: IdeaItem): number => {
  const topic = topicOf(a.text);
  if (topic !== topicOf(b.text)) return 1;
  if (a.alias !== b.alias) return topic === 'g2' ? 0.25 : 0.2;
  return a.slot === b.slot ? 0.05 : 0.1;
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

/** Writes every answer of `WORDED_TOPICS` for each problem, each idea in words of its own. */
export const writeWordedAnswers = async (
  store: IdeasStore,
  problems: readonly IdeaProblem[] = SMALL_PROBLEMS,
  skip: (problemId: string, alias: string, slot: string) => boolean = () => false,
): Promise<void> => {
  for (const problem of problems) {
    for (const [alias, slots] of Object.entries(WORDED_TOPICS)) {
      for (const [slot, topics] of Object.entries(slots)) {
        if (skip(problem.id, alias, slot)) continue;
        await store.writeDraw(
          answeredDraw(
            problem.id,
            alias,
            slot,
            topics.map((topic, i) => wordedIdea(topic, alias, slot, i + 1)),
          ),
        );
      }
    }
  }
};

/**
 * Writes the distances of a problem's ideas as they stand: 0 between two of one topic and 1
 * between two of two, or what `between` says.
 */
export const writeDistances = async (
  store: IdeasStore,
  problemId: string,
  between: (a: IdeaItem, b: IdeaItem) => number = (a, b) =>
    topicOf(a.text) === topicOf(b.text) ? 0 : 1,
): Promise<void> => {
  const draws = (await store.listDraws()).filter((d) => d.problemId === problemId);
  const { items } = problemAnswers(SMALL_DESIGN, draws);
  const at = (i: number): IdeaItem => {
    const item = items[i];
    if (item === undefined) throw new Error(`no idea at ${String(i)}`);
    return item;
  };
  await store.writeDistances({
    problemId,
    at: '2026-12-15T00:00:00.000Z',
    embedder: { model: 'embedder', digest: null },
    dimensions: 3,
    ideaIds: items.map((item) => item.id),
    ideasSha256: ideasHash(items),
    encoded: encodeDistances(items.length, (i, j) => between(at(i), at(j))),
  });
};

/**
 * Writes the rating plan of a problem and every batch of it rated: 3 for a `g` topic and 0
 * for a `b`, or what `rating` says of a topic.
 */
export const writeRatings = async (
  store: IdeasStore,
  problemId: string,
  rating: (topic: string) => number = (topic) => (topic.startsWith('g') ? 3 : 0),
): Promise<void> => {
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
        rating: rating(topicOf(itemOf.get(item.ideaIds[0] ?? '')?.text ?? '')),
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
  sameIdea: null,
  caps: { generateUsd: 3, pairsUsd: null, rateUsd: 6, judgeUsd: null },
  fake: false,
  ...overrides,
});

// ── The judging of pairs (ADR-0024) ──────────────────────────────────────────────────────

export const SMALL_RULES: SameIdeaRecord = {
  judge: 'judge',
  edge: 0.28,
  batchSize: 4,
  repeat: 4,
  maxOutputTokens: 600,
  thinkingRoomTokens: 1_000,
  file: 'small-same-idea.yaml',
  sha256: '1'.repeat(64),
};

/** The design of a measurement that goes by the judge's word: no one line of distance. */
export const JUDGED_DESIGN: IdeasDesignRecord = { ...SMALL_DESIGN, sameIdeaDistance: null };

/** The pairs of a judge's prompt, as the two texts of each. */
export const pairsShown = (
  request: Pick<ModelRequest<unknown>, 'prompt'>,
): { n: number; first: string; second: string }[] =>
  [...request.prompt.matchAll(/^Pair (\d+)\nA: (.+)\nB: (.+)$/gm)].map((match) => ({
    n: Number(match[1]),
    first: match[2] ?? '',
    second: match[3] ?? '',
  }));

/**
 * What the scripted judge says of two worded ideas: the same idea when their topics are,
 * except that it finds two models' ideas of the topic `g2` different.
 */
export const sameByTopic = (first: string, second: string): boolean =>
  topicOf(first) === topicOf(second) &&
  !(topicOf(first) === 'g2' && writerOf(first) !== writerOf(second));

export const topicJudge = (
  options: {
    same?: (first: string, second: string, seen: number) => boolean;
    pricing?: ModelPricing | null;
    /** What to answer a call with in place of the judgments, when it gives anything. */
    script?: (request: ModelRequest<unknown>, call: number) => FakeResponse | undefined;
  } = {},
): FakeModel => {
  const same = options.same ?? sameByTopic;
  // How often a pair of a problem has been shown, whichever of the two came first.
  const shown = new Map<string, number>();
  return createFakeModel({
    id: 'scripted-judge',
    pricing: options.pricing ?? null,
    script: (request, call) =>
      options.script?.(request, call) ?? {
        object: {
          judgements: pairsShown(request).map(({ n, first, second }) => {
            const key = [request.prompt.split('# Pairs')[0], ...[first, second].sort()].join('|');
            const seen = (shown.get(key) ?? 0) + 1;
            shown.set(key, seen);
            return { n, same: same(first, second, seen) };
          }),
        },
        usage: { inputTokens: 400, outputTokens: 100, reasoningTokens: 0 },
      },
  });
};

/** Has the scripted judge judge every pair that is due, through the stage itself. */
export const writeJudgements = async (
  store: IdeasStore,
  options: {
    rules?: SameIdeaRecord;
    repeatsPerProblem?: number;
    judge?: FakeModel;
    problems?: readonly IdeaProblem[];
  } = {},
): Promise<JudgeTally> =>
  runIdeasJudge(
    {
      sessionId: 'fixture',
      problems: options.problems ?? SMALL_PROBLEMS,
      design: JUDGED_DESIGN,
      rules: options.rules ?? SMALL_RULES,
      repeatsPerProblem: options.repeatsPerProblem ?? 2,
      capUsd: 1,
    },
    {
      store,
      judgeModel: options.judge ?? topicJudge(),
      system: SMALL_PROMPTS.sameIdea.text,
      month: null,
      now: () => Date.parse('2026-12-15T00:00:00.000Z'),
      log: () => undefined,
    },
  );
