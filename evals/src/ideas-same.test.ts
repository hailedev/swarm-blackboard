import { describe, expect, it } from 'vitest';

import {
  SMALL_DESIGN,
  wordedDistance,
  writeAnswers,
  writeWordedAnswers,
  topicOf,
} from './ideas-fixtures';
import { problemAnswers, type IdeaItem, type ProblemAnswers } from './ideas-pools';
import {
  edgeFor,
  fitCountLine,
  fitLines,
  goodHash,
  loadSameIdeaRules,
  makeJudgePlan,
  pairKey,
  pairKind,
  pairKindOfIds,
  pairsToJudge,
  parseSameIdeaRules,
  poolPairs,
  ratioOf,
  verdictsOf,
  type JudgedBatchRecord,
  type JudgePair,
  type JudgePlan,
} from './ideas-same';
import { memoryIdeasStore, textKey } from './ideas-store';

// Whether two ideas are the same idea, by a judge's word (ADR-0024): which pairs it is shown,
// in which batches, what its judgments come to, and the line of distance fitted to them for
// the counts that cannot be judged pair by pair.

const RULES_FILE = 'evals/measurements/idea-pools-same-idea.yaml';

const answersOf = async (worded: boolean): Promise<ProblemAnswers> => {
  const store = memoryIdeasStore();
  if (worded) await writeWordedAnswers(store);
  else await writeAnswers(store);
  const draws = (await store.listDraws()).filter((d) => d.problemId === 'bread');
  return problemAnswers(SMALL_DESIGN, draws);
};

const distanceIn = (answers: ProblemAnswers) => {
  const byId = new Map(answers.items.map((item) => [item.id, item]));
  const item = (id: string): IdeaItem => {
    const found = byId.get(id);
    if (found === undefined) throw new Error(`no idea ${id}`);
    return found;
  };
  return (a: string, b: string): number => wordedDistance(item(a), item(b));
};

const named = (pairs: readonly Pick<JudgePair, 'a' | 'b'>[]): string[] =>
  pairs.map((pair) => pairKey(pair.a, pair.b)).sort();

describe('the kind of a pair', () => {
  it('is one answer, one model or two models, from the ideas or from their ids', () => {
    const at = (alias: string, slot: string) => ({ alias, slot });
    expect(pairKind(at('a', 'list'), at('a', 'list'))).toBe('same-answer');
    expect(pairKind(at('a', 'list'), at('a', 'plain-1'))).toBe('same-model');
    expect(pairKind(at('a', 'list'), at('b', 'list'))).toBe('two-models');
    expect(pairKindOfIds('a/list/1', 'a/list/4')).toBe('same-answer');
    expect(pairKindOfIds('a/plain-1/1', 'a/plain-2/1')).toBe('same-model');
    expect(pairKindOfIds('a/plain-1/1', 'b/plain-1/1')).toBe('two-models');
  });

  it('names a pair the same whichever way round it is given', () => {
    expect(pairKey('b/list/1', 'a/list/2')).toBe(pairKey('a/list/2', 'b/list/1'));
    expect(pairKey('a/list/1', 'a/list/2')).not.toBe(pairKey('a/list/1', 'a/list/3'));
  });
});

describe('the rules of the judging', () => {
  const text = [
    'judge: opus',
    'edge: 0.28',
    'batchSize: 40',
    'repeat: 200',
    'maxOutputTokens: 600',
    'thinkingRoomTokens: 4000',
  ].join('\n');

  it('are read from a file and kept with its hash', () => {
    const parsed = parseSameIdeaRules(text, 'rules.yaml');
    expect(parsed).toMatchObject({
      ok: true,
      value: { judge: 'opus', edge: 0.28, batchSize: 40, repeat: 200, file: 'rules.yaml' },
    });
    if (!parsed.ok) return;
    expect(parsed.value.sha256).toMatch(/^[0-9a-f]{64}$/);
    // Another text is another hash: a changed file is not the rules a plan was made under.
    const other = parseSameIdeaRules(text.replace('0.28', '0.25'), 'rules.yaml');
    expect(other.ok && other.value.sha256).not.toBe(parsed.value.sha256);
  });

  it('take one edge for every pair, or an edge for each kind of pair', () => {
    expect(edgeFor({ edge: 0.28 }, 'same-answer')).toBe(0.28);
    const each = parseSameIdeaRules(
      text.replace('edge: 0.28', 'edge: { same-answer: 0.14, same-model: 0.2, two-models: 0.28 }'),
      'rules.yaml',
    );
    expect(each.ok).toBe(true);
    if (!each.ok) return;
    expect(edgeFor(each.value, 'same-answer')).toBe(0.14);
    expect(edgeFor(each.value, 'same-model')).toBe(0.2);
    expect(edgeFor(each.value, 'two-models')).toBe(0.28);
  });

  it('are refused when the file says something else', () => {
    const refusals = (changed: string): string[] => {
      const parsed = parseSameIdeaRules(changed, 'rules.yaml');
      return parsed.ok ? [] : parsed.error;
    };
    expect(refusals('judge: [opus')[0]).toMatch(/^rules\.yaml: not YAML/);
    expect(refusals(text.replace('judge: opus\n', ''))).toEqual([
      expect.stringMatching(/^rules\.yaml: judge: /),
    ]);
    expect(refusals(text.replace('edge: 0.28', 'edge: 0'))[0]).toMatch(/^rules\.yaml: edge: /);
    expect(
      refusals(text.replace('edge: 0.28', 'edge: { same-model: 0.2, two-models: 0.28 }'))[0],
    ).toMatch(/^rules\.yaml: edge/);
    expect(refusals(`${text}\nsame: always`)[0]).toMatch(/Unrecognized key/);
    expect(refusals(text.replace('batchSize: 40', 'batchSize: 0'))[0]).toMatch(/batchSize/);
  });

  it('of the ten-problem measurement are what Hai decided on 2026-12-15', async () => {
    const rules = await loadSameIdeaRules(RULES_FILE);
    expect(rules).toMatchObject({
      ok: true,
      value: {
        judge: 'opus',
        edge: 0.28,
        batchSize: 40,
        repeat: 200,
        maxOutputTokens: 600,
        thinkingRoomTokens: 4_000,
        file: RULES_FILE,
      },
    });
    expect(await loadSameIdeaRules('evals/measurements/no-such-rules.yaml')).toEqual({
      ok: false,
      error: ['cannot read the rules file evals/measurements/no-such-rules.yaml'],
    });
  });
});

describe('the pairs that share a pool', () => {
  it('are each given once, whatever number of pools they share', async () => {
    const pairs = poolPairs(SMALL_DESIGN, await answersOf(true));
    // Three models with three pools of four (6 pairs each), and four team pools that each
    // add the 4 pairs between one member's answer and the other's.
    expect(pairs).toHaveLength(3 * 18 + 4 * 4);
    expect(new Set(named(pairs.map((p) => ({ a: p.a.id, b: p.b.id })))).size).toBe(70);
    const count = (kind: string): number => pairs.filter((p) => p.kind === kind).length;
    expect(count('same-answer')).toBe(3 * (4 + 6));
    expect(count('same-model')).toBe(3 * 8);
    expect(count('two-models')).toBe(16);
  });

  it('are never two ideas that no pool holds together', async () => {
    const pairs = poolPairs(SMALL_DESIGN, await answersOf(true));
    const has = (a: string, b: string): boolean =>
      pairs.some((p) => pairKey(p.a.id, p.b.id) === pairKey(a, b));
    // Together in a member's plain pool, in the plain team's first pool, in a team pool.
    expect(has('a/plain-1/1', 'a/plain-2/2')).toBe(true);
    expect(has('a/plain-1/2', 'b/plain-1/1')).toBe(true);
    expect(has('a/brief-pragmatist/1', 'b/brief-contrarian/1')).toBe(true);
    // A plain answer and the list; the plain team pairs answer 1 with 1, not with 2; the
    // team gives each member another brief; a yardstick is in no team.
    expect(has('a/plain-1/1', 'a/list/1')).toBe(false);
    expect(has('a/plain-1/1', 'b/plain-2/1')).toBe(false);
    expect(has('a/brief-pragmatist/1', 'b/brief-pragmatist/1')).toBe(false);
    expect(has('y/plain-1/1', 'a/plain-1/1')).toBe(false);
  });

  it('leave out two ideas of one text: they are one idea without asking', async () => {
    const pairs = poolPairs(SMALL_DESIGN, await answersOf(false));
    expect(pairs.length).toBeGreaterThan(0);
    expect(pairs.some((p) => textKey(p.a.idea) === textKey(p.b.idea))).toBe(false);
    // `a` wrote g1 and g2 in both plain answers: of the six pairs of its plain pool, two are
    // one text twice.
    const plain = pairs.filter(
      (p) =>
        p.a.alias === 'a' &&
        p.b.alias === 'a' &&
        p.a.slot.startsWith('plain') &&
        p.b.slot.startsWith('plain'),
    );
    expect(plain).toHaveLength(4);
  });
});

describe('the pairs a judge is shown', () => {
  it('are those under the edge, and between two good ideas when ratings are given', async () => {
    const answers = await answersOf(true);
    const pairs = poolPairs(SMALL_DESIGN, answers);
    const distance = distanceIn(answers);
    const under = pairsToJudge({ pairs, distance, rules: { edge: 0.28 } });
    expect(named(under)).toEqual(
      named([
        { a: 'a/plain-1/1', b: 'a/plain-2/1' },
        { a: 'b/plain-1/1', b: 'b/plain-2/1' },
        { a: 'b/list/1', b: 'b/list/2' },
        { a: 'y/brief-pragmatist/1', b: 'y/brief-contrarian/1' },
        { a: 'a/plain-1/2', b: 'b/plain-1/1' },
        { a: 'a/brief-pragmatist/1', b: 'b/brief-contrarian/1' },
      ]),
    );
    expect(under.map((p) => p.kind).sort()).toEqual([
      'same-answer',
      'same-model',
      'same-model',
      'same-model',
      'two-models',
      'two-models',
    ]);
    expect(under.find((p) => p.kind === 'same-answer')?.distance).toBe(0.05);

    // With the topic g1 rated under good, its pairs are not worth a judgment.
    const byId = new Map(answers.items.map((item) => [item.id, item]));
    const good = pairsToJudge({
      pairs,
      distance,
      rules: { edge: 0.28 },
      good: { rating: (id) => (topicOf(byId.get(id)?.text ?? '') === 'g1' ? 1 : 3), from: 2 },
    });
    expect(named(good)).toEqual(
      named([
        { a: 'b/plain-1/1', b: 'b/plain-2/1' },
        { a: 'b/list/1', b: 'b/list/2' },
        { a: 'a/plain-1/2', b: 'b/plain-1/1' },
      ]),
    );
    // An idea with no rating is not known to be good.
    expect(
      pairsToJudge({
        pairs,
        distance,
        rules: { edge: 0.28 },
        good: { rating: () => undefined, from: 2 },
      }),
    ).toEqual([]);
  });

  it('stop at the edge of their kind: a pair at the edge is different without asking', async () => {
    const answers = await answersOf(true);
    const pairs = poolPairs(SMALL_DESIGN, answers);
    const distance = distanceIn(answers);
    // Two models' ideas of g2 are 0.25 apart.
    expect(pairsToJudge({ pairs, distance, rules: { edge: 0.25 } })).toHaveLength(5);
    const each = pairsToJudge({
      pairs,
      distance,
      rules: { edge: { 'same-answer': 0.01, 'same-model': 0.28, 'two-models': 0.22 } },
    });
    expect(each.map((p) => p.kind).sort()).toEqual([
      'same-model',
      'same-model',
      'same-model',
      'two-models',
    ]);
  });
});

const tenPairs: JudgePair[] = Array.from({ length: 10 }, (_, i) => ({
  a: `a/plain-1/${String(i + 1)}`,
  b: `b/plain-1/${String(i + 1)}`,
  distance: 0.1 + i / 100,
  kind: 'two-models',
}));

const HASHES = {
  ideasSha256: 'a'.repeat(64),
  goodSha256: 'b'.repeat(64),
  rulesSha256: 'c'.repeat(64),
};

const planOf = (overrides: Partial<Parameters<typeof makeJudgePlan>[0]> = {}): JudgePlan =>
  makeJudgePlan({
    problemId: 'bread',
    pairs: tenPairs,
    seed: 7,
    batchSize: 4,
    repeats: 3,
    hashes: HASHES,
    at: 'now',
    ...overrides,
  });

describe('the plan of a problem', () => {
  it('holds every pair once, in batches of about one size, then some of them once more', () => {
    const plan = planOf();
    const first = plan.batches.filter((b) => !b.repeat);
    const second = plan.batches.filter((b) => b.repeat);
    expect(plan.batches.map((b) => b.batch)).toEqual([1, 2, 3, 4]);
    expect(first.map((b) => b.pairs.length)).toEqual([4, 3, 3]);
    expect(named(first.flatMap((b) => b.pairs))).toEqual(named(tenPairs));
    // A pair is numbered by its place in its batch: the judge sees nothing else of it.
    for (const batch of plan.batches) {
      expect(batch.pairs.map((p) => p.n)).toEqual(batch.pairs.map((_, i) => i + 1));
    }
    expect(second).toHaveLength(1);
    expect(second[0]?.pairs).toHaveLength(3);
    const all = new Set(named(tenPairs));
    expect(second[0]?.pairs.every((p) => all.has(pairKey(p.a, p.b)))).toBe(true);
    expect(new Set(named(second[0]?.pairs ?? [])).size).toBe(3);
    expect(plan).toMatchObject({ problemId: 'bread', seed: 7, at: 'now', ...HASHES });
  });

  it('is drawn from the seed: the same again with the same seed, another with another', () => {
    const order = (plan: JudgePlan): string[] =>
      plan.batches.flatMap((b) =>
        b.pairs.map((p) => `${pairKey(p.a, p.b)}${p.flipped ? '~' : ''}`),
      );
    expect(order(planOf())).toEqual(order(planOf()));
    expect(order(planOf({ seed: 8 }))).not.toEqual(order(planOf()));
    expect(order(planOf({ problemId: 'choir' }))).not.toEqual(order(planOf()));
    // The two ideas of a pair are shown in an order that is drawn too.
    const flipped = planOf().batches.flatMap((b) => b.pairs.map((p) => p.flipped));
    expect(flipped.some((f) => f)).toBe(true);
    expect(flipped.some((f) => !f)).toBe(true);
  });

  it('repeats no more pairs than there are, and has no batch with nothing to judge', () => {
    const plan = planOf({ repeats: 50 });
    expect(plan.batches.filter((b) => b.repeat).map((b) => b.pairs.length)).toEqual([4, 3, 3]);
    expect(planOf({ repeats: 0 }).batches.every((b) => !b.repeat)).toBe(true);
    expect(planOf({ pairs: [] }).batches).toEqual([]);
    expect(planOf({ pairs: tenPairs.slice(0, 1), repeats: 1 }).batches).toMatchObject([
      { batch: 1, repeat: false, pairs: [{ n: 1 }] },
      { batch: 2, repeat: true, pairs: [{ n: 1 }] },
    ]);
  });
});

const judgedBatch = (
  plan: JudgePlan,
  batch: number,
  same: (pair: JudgePair) => boolean,
): JudgedBatchRecord => ({
  problemId: plan.problemId,
  batch,
  at: 'now',
  judgeModelId: 'judge',
  usage: {
    inputTokens: 1,
    outputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    costUsd: 0.01,
  },
  latencyMs: 1,
  spentUsd: 0.01,
  tries: 1,
  attempts: 1,
  outcome: 'judged',
  judgements: (plan.batches.find((b) => b.batch === batch)?.pairs ?? []).map((pair) => ({
    n: pair.n,
    same: same(pair),
  })),
});

describe('what the judge said', () => {
  const plan = planOf();
  const close = (pair: JudgePair): boolean => pair.distance < 0.14;

  it('is the first judgment of each pair; pairs not yet judged are pending', () => {
    expect(verdictsOf(undefined, [])).toMatchObject({ judged: [], repeated: [], pending: 0 });
    expect(verdictsOf(plan, []).pending).toBe(10);
    const some = verdictsOf(plan, [judgedBatch(plan, 1, close)]);
    expect(some.judged).toHaveLength(4);
    expect(some.pending).toBe(6);
    const all = verdictsOf(
      plan,
      [1, 2, 3].map((batch) => judgedBatch(plan, batch, close)),
    );
    expect(all.pending).toBe(0);
    expect(
      all.judged
        .filter((v) => v.same)
        .map((v) => v.pair.a)
        .sort(),
    ).toEqual(['a/plain-1/1', 'a/plain-1/2', 'a/plain-1/3', 'a/plain-1/4']);
    expect(all.first.get(pairKey('b/plain-1/1', 'a/plain-1/1'))).toBe(true);
    expect(all.first.get(pairKey('a/plain-1/9', 'b/plain-1/9'))).toBe(false);
    // The second judgments are not there yet: nothing is known of the judge against itself.
    expect(all.repeated).toEqual([]);
  });

  it('keeps a second judgment beside the first, and never in place of it', () => {
    const batches = [
      ...[1, 2, 3].map((batch) => judgedBatch(plan, batch, close)),
      // The second time it calls everything the same.
      judgedBatch(plan, 4, () => true),
    ];
    const verdicts = verdictsOf(plan, batches);
    expect(verdicts.repeated).toHaveLength(3);
    for (const { pair, first, second } of verdicts.repeated) {
      expect(first).toBe(close(pair));
      expect(second).toBe(true);
      expect(verdicts.first.get(pairKey(pair.a, pair.b))).toBe(close(pair));
    }
    expect(verdicts.judged).toHaveLength(10);
  });

  it('counts nothing of a failed batch, nor of another problem, nor a second judgment with no first', () => {
    const failed: JudgedBatchRecord = {
      ...judgedBatch(plan, 2, close),
      outcome: 'failed',
      why: 'provider',
    };
    const elsewhere = { ...judgedBatch(plan, 3, close), problemId: 'choir' };
    const verdicts = verdictsOf(plan, [
      judgedBatch(plan, 1, close),
      failed,
      elsewhere,
      judgedBatch(plan, 4, () => true),
    ]);
    expect(verdicts.judged).toHaveLength(4);
    expect(verdicts.pending).toBe(6);
    const firsts = new Set(named(plan.batches[0]?.pairs ?? []));
    expect(verdicts.repeated.every((r) => firsts.has(pairKey(r.pair.a, r.pair.b)))).toBe(true);
    // A reply that left a pair out leaves that pair pending.
    const short = judgedBatch(plan, 1, close);
    if (short.outcome === 'judged') short.judgements = short.judgements.slice(1);
    expect(verdictsOf(plan, [short]).pending).toBe(7);
  });
});

describe('the line of distance for a kind of pair', () => {
  const judged = [
    { distance: 0.1, same: true },
    { distance: 0.15, same: true },
    { distance: 0.2, same: false },
    { distance: 0.22, same: true },
    { distance: 0.26, same: false },
  ];

  it('calls as many judged pairs the same as the judge did', () => {
    const line = fitCountLine('two-models', judged, 0.28);
    // Three were the same: the line lies between the third and the fourth by distance.
    expect(line.line).toBeCloseTo(0.21, 10);
    expect(judged.filter((pair) => pair.distance <= (line.line ?? 0))).toHaveLength(3);
    expect(line).toMatchObject({ kind: 'two-models', judged: 5, same: 3 });
    expect(line.sameWithin).toBeCloseTo(2 / 3, 10);
    expect(line.differentBeyond).toBe(0.5);
  });

  it('is the edge when every judged pair is the same, and is not there when none is', () => {
    const all = fitCountLine(
      'same-answer',
      [judged[0], judged[1]].flatMap((p) => p ?? []),
      0.28,
    );
    expect(all).toMatchObject({ line: 0.28, sameWithin: 1, differentBeyond: null });
    const none = fitCountLine(
      'same-model',
      judged.filter((pair) => !pair.same),
      0.28,
    );
    expect(none).toMatchObject({ judged: 2, same: 0, line: null, sameWithin: null });
    expect(fitCountLine('same-model', [], 0.28)).toMatchObject({ judged: 0, same: 0, line: null });
  });

  it('is fitted for each kind from the pairs of that kind alone', () => {
    const lines = fitLines(
      [
        ...judged.map((p) => ({
          pair: { distance: p.distance, kind: 'two-models' as const },
          same: p.same,
        })),
        { pair: { distance: 0.12, kind: 'same-model' as const }, same: false },
        { pair: { distance: 0.04, kind: 'same-model' as const }, same: true },
      ],
      { edge: { 'same-answer': 0.2, 'same-model': 0.2, 'two-models': 0.28 } },
    );
    expect(lines.map((l) => l.kind)).toEqual(['same-answer', 'same-model', 'two-models']);
    expect(lines.map((l) => l.judged)).toEqual([0, 2, 5]);
    expect(lines[0]?.line).toBeNull();
    expect(lines[1]?.line).toBeCloseTo(0.08, 10);
    expect(lines[2]?.line).toBeCloseTo(0.21, 10);

    // Relative to its line a pair is the same idea at 1 or under; with no line for its kind,
    // only at no distance at all.
    expect(ratioOf(lines, 'two-models', 0.105)).toBeCloseTo(0.5, 10);
    expect(ratioOf(lines, 'same-model', 0.12)).toBeCloseTo(1.5, 10);
    expect(ratioOf(lines, 'same-answer', 0)).toBe(0);
    expect(ratioOf(lines, 'same-answer', 0.01)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('the hash of which ideas are good', () => {
  it('is the same for the same ideas in any order, and another when one more is good', () => {
    expect(goodHash(['a/list/1', 'b/list/2'])).toBe(goodHash(['b/list/2', 'a/list/1']));
    expect(goodHash(['a/list/1', 'b/list/2'])).not.toBe(goodHash(['a/list/1']));
    expect(goodHash([])).toMatch(/^[0-9a-f]{64}$/);
  });
});
