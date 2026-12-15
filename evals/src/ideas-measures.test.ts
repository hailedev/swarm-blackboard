import { describe, expect, it } from 'vitest';

import type { IdeasDesign } from './ideas-design';
import {
  armFigures,
  bestKind,
  bestMember,
  compare,
  completeLinkage,
  meanSeries,
  measurePool,
  minus,
  summarise,
  twoByTwo,
  type PoolMeasures,
} from './ideas-measures';
import {
  armOf,
  latinRow,
  poolSpecs,
  problemAnswers,
  resolvePool,
  slotState,
  type PoolSpec,
} from './ideas-pools';
import type { DrawRecord, Idea } from './ideas-store';

// The pools that are compared and what is measured of them (ADR-0022): pure functions, on
// hand-made ideas with known answers.

type Shape = Pick<
  IdeasDesign,
  'team' | 'yardsticks' | 'briefs' | 'ideasPerAnswer' | 'plainAnswers' | 'maxDraws'
>;

const DESIGN: Shape = {
  team: ['qwen', 'gemma', 'mistral', 'granite'],
  yardsticks: [
    { alias: 'haiku', briefed: true },
    { alias: 'sonnet', briefed: false },
  ],
  briefs: ['pragmatist', 'contrarian', 'outsider', 'long-view'],
  ideasPerAnswer: 8,
  plainAnswers: 4,
  maxDraws: 3,
};

const draw = (
  alias: string,
  slot: string,
  index: number,
  outcome: DrawRecord['outcome'],
  ideas: Idea[] = [],
): DrawRecord => {
  const base = {
    problemId: 'p',
    alias,
    slot,
    index,
    asked: ideas.length || 2,
    at: '2026-12-15T00:00:00.000Z',
    commit: null,
    modelId: alias,
    maxOutputTokens: 400,
    thinkingRoomTokens: 0,
    usage: {
      inputTokens: 1,
      outputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      costUsd: 0,
    },
    latencyMs: 1,
    elapsedMs: 1,
    spentUsd: 0,
    tries: 1,
  };
  if (outcome === 'answered') return { ...base, outcome, ideas, extra: 0, cutOff: false };
  if (outcome === 'void') return { ...base, outcome, why: 'too few', ideas };
  return { ...base, outcome, why: 'network' };
};

const idea = (title: string): Idea => ({ title, description: `Do ${title}.` });

describe('the pools', () => {
  const specs = poolSpecs(DESIGN);
  const of = (kind: PoolSpec['kind']): PoolSpec[] => specs.filter((spec) => spec.kind === kind);

  it('are a model’s own three kinds, and four pools for each team arm', () => {
    expect(of('alone-plain').map((spec) => spec.owner)).toEqual([
      'haiku',
      'sonnet',
      'qwen',
      'gemma',
      'mistral',
      'granite',
    ]);
    // A yardstick that makes no briefed answers has no briefed pool.
    expect(of('alone-briefs').map((spec) => spec.owner)).toEqual([
      'haiku',
      'qwen',
      'gemma',
      'mistral',
      'granite',
    ]);
    expect(of('alone-list')).toHaveLength(6);
    expect(of('team-plain')).toHaveLength(4);
    expect(of('team-briefs')).toHaveLength(4);
    expect(of('alone-plain')[2]?.parts).toEqual([
      { alias: 'qwen', slot: 'plain-1' },
      { alias: 'qwen', slot: 'plain-2' },
      { alias: 'qwen', slot: 'plain-3' },
      { alias: 'qwen', slot: 'plain-4' },
    ]);
    expect(of('alone-list')[2]?.parts).toEqual([{ alias: 'qwen', slot: 'list' }]);
    expect(new Set(specs.map((spec) => spec.id)).size).toBe(specs.length);
    expect([...new Set(specs.map(armOf))]).toHaveLength(6 + 5 + 6 + 2);
  });

  it('put every model under every brief once across the team’s pools: a Latin square', () => {
    const pools = of('team-briefs');
    for (const pool of pools) {
      // One answer from each member, and four different briefs.
      expect(pool.parts.map((part) => part.alias)).toEqual(DESIGN.team);
      expect(new Set(pool.parts.map((part) => part.slot)).size).toBe(4);
    }
    for (const alias of DESIGN.team) {
      const met = pools.flatMap((pool) =>
        pool.parts.filter((part) => part.alias === alias).map((part) => part.slot),
      );
      expect(new Set(met)).toEqual(new Set(DESIGN.briefs.map((brief) => `brief-${brief}`)));
    }
    expect(latinRow(DESIGN.team, DESIGN.briefs, 1)).toEqual([
      { alias: 'qwen', brief: 'contrarian' },
      { alias: 'gemma', brief: 'outsider' },
      { alias: 'mistral', brief: 'long-view' },
      { alias: 'granite', brief: 'pragmatist' },
    ]);
  });

  it('use every answer of a member exactly once in each team arm, and never a yardstick’s', () => {
    for (const kind of ['team-plain', 'team-briefs'] as const) {
      const used = of(kind).flatMap((pool) =>
        pool.parts.map((part) => `${part.alias}/${part.slot}`),
      );
      const own = of(kind === 'team-plain' ? 'alone-plain' : 'alone-briefs')
        .filter((spec) => DESIGN.team.includes(spec.owner))
        .flatMap((pool) => pool.parts.map((part) => `${part.alias}/${part.slot}`));
      expect(used).toHaveLength(16);
      expect(new Set(used)).toEqual(new Set(own));
    }
  });

  it('take a slot’s first answer, and call it void only when every draw was', () => {
    const a = [idea('a'), idea('b')];
    expect(slotState([], 3)).toEqual({ state: 'open', draws: 0, voids: 0 });
    expect(slotState([draw('m', 's', 1, 'void')], 3).state).toBe('open');
    expect(slotState([draw('m', 's', 1, 'failed')], 3)).toEqual({
      state: 'open',
      draws: 0,
      voids: 0,
    });
    const answered = slotState([draw('m', 's', 2, 'answered', a), draw('m', 's', 1, 'void')], 3);
    expect(answered).toMatchObject({ state: 'answered', draws: 2, voids: 1 });
    expect(
      slotState(
        [1, 2, 3].map((index) => draw('m', 's', index, 'void')),
        3,
      ),
    ).toEqual({ state: 'void', draws: 3, voids: 3 });
  });

  it('are void on a problem when an answer they need is missing', () => {
    const small: Shape = {
      ...DESIGN,
      team: ['a', 'b'],
      yardsticks: [],
      briefs: ['x', 'y'],
      plainAnswers: 2,
      ideasPerAnswer: 2,
    };
    const draws = [
      draw('a', 'plain-1', 1, 'answered', [idea('one'), idea('two')]),
      draw('a', 'plain-2', 1, 'answered', [idea('three'), idea('four')]),
      draw('b', 'plain-1', 1, 'answered', [idea('five'), idea('six')]),
      ...[1, 2, 3].map((index) => draw('b', 'plain-2', index, 'void')),
    ];
    const answers = problemAnswers(small, draws);
    expect(answers.items.map((item) => item.id)).toEqual([
      'a/plain-1/1',
      'a/plain-1/2',
      'a/plain-2/1',
      'a/plain-2/2',
      'b/plain-1/1',
      'b/plain-1/2',
    ]);
    expect(answers.items[0]?.text).toBe('one. Do one.');
    expect(answers.voidSlots).toEqual([{ alias: 'b', slot: 'plain-2' }]);
    expect(answers.openSlots).toHaveLength(6);
    const pools = poolSpecs(small).map((spec) => resolvePool(spec, answers));
    const pool = (id: string) => pools.find((p) => p.spec.id === id);
    expect(pool('alone-plain:a')?.items?.map((item) => item.idea.title)).toEqual([
      'one',
      'two',
      'three',
      'four',
    ]);
    expect(pool('alone-plain:b')?.items).toBeNull();
    expect(pool('alone-plain:b')?.missing).toEqual([{ alias: 'b', slot: 'plain-2' }]);
    expect(pool('team-plain:team#1')?.items?.map((item) => item.idea.title)).toEqual([
      'one',
      'two',
      'five',
      'six',
    ]);
    expect(pool('team-plain:team#2')?.items).toBeNull();
  });
});

describe('completeLinkage', () => {
  // Points on a line: the distance between two is how far apart they are.
  const line = (points: number[]) => (i: number, j: number) =>
    Math.abs((points[i] ?? 0) - (points[j] ?? 0));

  it('groups ideas that are all within the threshold of each other', () => {
    expect(completeLinkage(5, line([0, 0.1, 5, 5.1, 9]), 0.5)).toEqual([[0, 1], [2, 3], [4]]);
    expect(completeLinkage(0, () => 0, 1)).toEqual([]);
    expect(completeLinkage(3, () => 9, 1)).toEqual([[0], [1], [2]]);
    expect(completeLinkage(3, () => 0, 1)).toEqual([[0, 1, 2]]);
  });

  it('never chains: a row of near neighbours is not one group', () => {
    // Each is 0.4 from the next, the ends 1.2 apart: single linkage would make one group.
    const groups = completeLinkage(4, line([0, 0.4, 0.8, 1.2]), 0.5);
    expect(groups).toEqual([
      [0, 1],
      [2, 3],
    ]);
    const distance = line([0, 0.4, 0.8, 1.2]);
    for (const group of groups) {
      for (const i of group) for (const j of group) expect(distance(i, j)).toBeLessThanOrEqual(0.5);
    }
  });

  it('joins the closest first, and counts a distance at the threshold as within it', () => {
    // 1 is nearer 2 than 0, and 0 and 2 are too far apart for all three.
    expect(completeLinkage(3, line([0, 0.5, 0.8]), 0.5)).toEqual([[0], [1, 2]]);
    expect(completeLinkage(2, line([0, 0.5]), 0.5)).toEqual([[0, 1]]);
    expect(completeLinkage(2, line([0, 0.5001]), 0.5)).toEqual([[0], [1]]);
  });
});

describe('measurePool', () => {
  const points = [0, 0.1, 5, 5.1, 9, 20];
  const distance = (i: number, j: number) => Math.abs((points[i] ?? 0) - (points[j] ?? 0));

  it('counts distinct ideas, the good ones among them, and gives the means', () => {
    const ratings = [3, 0, 1, 1, 2, 0];
    const measures = measurePool({
      n: 6,
      distance,
      rating: (i) => ratings[i] ?? null,
      threshold: 0.5,
      goodRating: 2,
    });
    expect(measures.groups).toEqual([[0, 1], [2, 3], [4], [5]]);
    expect(measures.distinct).toBe(4);
    // The pair at 0 holds a good idea, the pair at 5 does not, 9 is good, 20 is not.
    expect(measures.distinctGood).toBe(2);
    expect(measures.good).toBe(2);
    expect(measures.meanRating).toBeCloseTo(7 / 6);
    expect(measures.ownGood).toBeNull();
    expect(measures.meanDistance).toBeCloseTo(
      [0.1, 5, 5.1, 9, 20, 4.9, 5, 8.9, 19.9, 0.1, 4, 15, 3.9, 14.9, 11].reduce((a, b) => a + b) /
        15,
    );
  });

  it('counts a good idea twice in a pool as one good idea', () => {
    const measures = measurePool({
      n: 2,
      distance,
      rating: () => 3,
      threshold: 0.5,
      goodRating: 2,
    });
    expect([measures.distinct, measures.distinctGood, measures.good]).toEqual([1, 1, 2]);
  });

  it('counts as its own the good ideas nothing of another model is near', () => {
    const ratings = [3, 3, 2, 2, 2, 0];
    const nearest = [9, 9, 0.2, 9, 0.6, 9];
    const measures = measurePool({
      n: 6,
      distance,
      rating: (i) => ratings[i] ?? null,
      threshold: 0.5,
      goodRating: 2,
      nearestOther: (i) => nearest[i] ?? 0,
    });
    expect(measures.distinctGood).toBe(3);
    // The pair at 0 is nobody else's; the pair at 5 has an idea another model is near;
    // the idea at 9 is 0.6 from the nearest, which is over the threshold.
    expect(measures.ownGood).toBe(2);
  });

  it('counts distinct good ideas by the judge’s word where it has one, whatever the distance', () => {
    // Five ideas; 0, 1, 2 and 4 are good. The judge: 0 and 1 are the same idea though far
    // apart; 1 and 2 are different though close; 0 and 2 different; 4 like none of them.
    const points = [0, 3, 3.1, 3.2, 9];
    const distance = (i: number, j: number) => Math.abs((points[i] ?? 0) - (points[j] ?? 0));
    const ratings = [3, 2, 2, 0, 2];
    const same = new Set(['0|1']);
    const measures = measurePool({
      n: 5,
      distance,
      rating: (i) => ratings[i] ?? null,
      goodRating: 2,
      threshold: 0.5,
      judged: (i, j) => same.has(`${String(Math.min(i, j))}|${String(Math.max(i, j))}`),
      words: (i) => 10 * (i + 1),
    });
    // By the judge: {0, 1}, {2}, {4}. By distance 1, 2 and 3 are one group.
    expect(measures.distinctGood).toBe(3);
    expect(measures.goodGroups).toEqual([[0, 1], [2], [4]]);
    expect(measures.distinct).toBe(3);
    expect(measures.good).toBe(4);
    expect(measures.words).toBe(30);
  });

  it('joins judged ideas only while every two of a group are the same idea', () => {
    // 0 is the same as 1, and 1 the same as 2, but 0 and 2 are different: no group of three.
    const points = [0, 1, 1.5];
    const distance = (i: number, j: number) => Math.abs((points[i] ?? 0) - (points[j] ?? 0));
    const same = new Set(['0|1', '1|2']);
    const measures = measurePool({
      n: 3,
      distance,
      rating: () => 3,
      goodRating: 2,
      judged: (i, j) => same.has(`${String(Math.min(i, j))}|${String(Math.max(i, j))}`),
    });
    // The closest same pair, 1 and 2, is joined first; 0 stays alone.
    expect(measures.goodGroups).toEqual([[0], [1, 2]]);
    expect(measures.distinctGood).toBe(2);
    // With no line of distance there is nothing to say of the ideas that are not good.
    expect(measures.distinct).toBeNull();
  });

  it('has no headline while a pair of good ideas is not judged', () => {
    const measures = measurePool({
      n: 3,
      distance: () => 0.1,
      rating: (i) => (i === 2 ? 0 : 3),
      goodRating: 2,
      threshold: 0.5,
      judged: () => null,
    });
    expect(measures.distinctGood).toBeNull();
    expect(measures.distinct).toBe(1);
    // One good idea, or none, needs no judging.
    const lone = measurePool({
      n: 2,
      distance: () => 0.1,
      rating: (i) => (i === 0 ? 3 : 0),
      goodRating: 2,
      judged: () => null,
    });
    expect(lone.distinctGood).toBe(1);
    const none = measurePool({
      n: 2,
      distance: () => 0.1,
      rating: () => 0,
      goodRating: 2,
      judged: () => null,
    });
    expect(none.distinctGood).toBe(0);
  });

  it('goes by a line for each kind of pair when given how far apart two ideas are relative to theirs', () => {
    // Ideas 0 and 1 are one model's, 2 another's. One model's pairs are the same idea within
    // 0.2, two models' within 0.4: all three pairs are 0.3 apart.
    const own = (i: number, j: number) => i < 2 && j < 2;
    const measures = measurePool({
      n: 3,
      distance: () => 0.3,
      rating: () => 3,
      goodRating: 2,
      ratio: (i, j) => 0.3 / (own(i, j) ? 0.2 : 0.4),
      // The nearest idea of another model, relative to the line for two models.
      nearestOther: (i) => (i === 2 ? 0.75 : 1.5),
    });
    // 0 and 1 are not the same; each is the same as 2, but not all three together.
    expect(measures.distinct).toBe(2);
    expect(measures.distinctGood).toBe(2);
    // The group that holds 2 has an idea of another model within its line; the other has not.
    expect(measures.ownGood).toBe(1);
  });

  it('says nothing of ratings while an idea has none', () => {
    const measures = measurePool({
      n: 3,
      distance,
      rating: (i) => (i === 1 ? null : 2),
      threshold: 0.5,
      goodRating: 2,
      nearestOther: () => 9,
    });
    expect(measures.distinct).toBe(2);
    expect([measures.distinctGood, measures.good, measures.meanRating, measures.ownGood]).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});

describe('comparing arms', () => {
  const pool = (distinctGood: number | null): PoolMeasures => ({
    ideas: 32,
    distinct: 20,
    meanDistance: 0.4,
    distinctGood,
    good: distinctGood,
    meanRating: distinctGood === null ? null : 1.5,
    ownGood: null,
    words: 30,
    groups: [],
    goodGroups: [],
  });

  it('gives a team arm the mean of its pools, or nothing when one is void', () => {
    expect(armFigures([pool(10), pool(12), pool(14), pool(16)]).distinctGood).toBe(13);
    expect(armFigures([pool(10), null]).distinctGood).toBeNull();
    expect(armFigures([pool(10), null]).distinct).toBeNull();
    expect(armFigures([pool(null)]).distinct).toBe(20);
    expect(armFigures([]).distinct).toBeNull();
    expect(armFigures([pool(10)]).ownGood).toBeNull();
  });

  it('summarises a series over the problems that have a value', () => {
    expect(summarise([2, 4, null, 6])).toEqual({ n: 3, mean: 4, sd: 2 });
    expect(summarise([5])).toEqual({ n: 1, mean: 5, sd: null });
    expect(summarise([null])).toEqual({ n: 0, mean: null, sd: null });
  });

  it('calls a difference ahead or behind only past two standard errors', () => {
    // Differences 2, 3, 4, 3: mean 3, standard error about 0.41.
    const ahead = compare([12, 13, 14, 13], [10, 10, 10, 10]);
    expect(ahead).toMatchObject({ n: 4, leftOut: 0, mean: 3, verdict: 'ahead' });
    expect(ahead.se).toBeCloseTo(Math.sqrt(2 / 3) / 2);
    expect(compare([10, 10, 10, 10], [12, 13, 14, 13]).verdict).toBe('behind');
    // Differences 5, -4, 6, -3: mean 1, standard error about 2.6.
    expect(compare([15, 6, 16, 7], [10, 10, 10, 10])).toMatchObject({
      mean: 1,
      verdict: 'not established',
    });
    // Exactly two standard errors is not past them: differences 1, 3, mean 2, error 1.
    expect(compare([1, 3], [0, 0])).toMatchObject({
      mean: 2,
      se: 1,
      ratio: 2,
      verdict: 'not established',
    });
  });

  it('leaves out a problem either side has no value for, and says how many', () => {
    expect(compare([12, null, 14, 13], [10, 10, null, 10])).toMatchObject({ n: 2, leftOut: 2 });
    expect(compare([null], [1])).toMatchObject({ n: 0, mean: null, verdict: 'no data' });
    expect(compare([3], [1])).toMatchObject({
      n: 1,
      mean: 2,
      se: null,
      verdict: 'not established',
    });
    // The same difference on every problem has no error: it stands, unless it is nothing.
    expect(compare([3, 3], [1, 1])).toMatchObject({ mean: 2, se: 0, verdict: 'ahead' });
    expect(compare([1, 1], [1, 1])).toMatchObject({ mean: 0, verdict: 'not established' });
  });

  it('picks the best member as the one whose best kind of pool is highest', () => {
    const members = [
      {
        alias: 'qwen',
        kinds: [
          { kind: 'alone-plain', values: [10, 12] },
          { kind: 'alone-briefs', values: [14, 16] },
          { kind: 'alone-list', values: [9, 9] },
        ],
      },
      {
        alias: 'gemma',
        kinds: [
          { kind: 'alone-plain', values: [11, 11] },
          { kind: 'alone-briefs', values: [12, 12] },
          { kind: 'alone-list', values: [18, 16] },
        ],
      },
      { alias: 'mistral', kinds: [{ kind: 'alone-plain', values: [null, null] }] },
    ];
    expect(bestKind(members[0]?.kinds ?? [])).toEqual({ kind: 'alone-briefs', mean: 15, n: 2 });
    expect(bestMember(members)).toEqual({ alias: 'gemma', kind: 'alone-list', mean: 17, n: 2 });
    // A tie goes to the kind, and to the member, named first.
    expect(
      bestMember([
        {
          alias: 'a',
          kinds: [
            { kind: 'x', values: [5] },
            { kind: 'y', values: [5] },
          ],
        },
        { alias: 'b', kinds: [{ kind: 'x', values: [5] }] },
      ]),
    ).toEqual({ alias: 'a', kind: 'x', mean: 5, n: 1 });
    expect(bestMember([{ alias: 'a', kinds: [{ kind: 'x', values: [null] }] }])).toBeNull();
  });

  it('takes series apart problem by problem', () => {
    expect(
      meanSeries([
        [1, null, 3],
        [3, null, null],
      ]),
    ).toEqual([2, null, 3]);
    expect(minus([5, 2, null], [1, null, 1])).toEqual([4, null, null]);
  });

  it('reads the two-by-two: what four models add, what four briefs add, and what they add together', () => {
    const grid = twoByTwo({
      oneModelOnePrompt: [10, 10, 10, 10],
      oneModelFourBriefs: [12, 13, 12, 13],
      fourModelsOnePrompt: [13, 14, 14, 13],
      fourModelsFourBriefs: [19, 20, 21, 20],
    });
    expect(grid.models.onePrompt.mean).toBeCloseTo(3.5);
    expect(grid.models.fourBriefs.mean).toBeCloseTo(7.5);
    expect(grid.models.main.mean).toBeCloseTo(5.5);
    expect(grid.briefs.oneModel.mean).toBeCloseTo(2.5);
    expect(grid.briefs.fourModels.mean).toBeCloseTo(6.5);
    expect(grid.briefs.main.mean).toBeCloseTo(4.5);
    // Four models add 7.5 under briefs and 3.5 under one prompt: 4 more.
    expect(grid.interaction.mean).toBeCloseTo(4);
    expect(grid.interaction.verdict).toBe('ahead');
    expect(grid.models.main.n).toBe(4);
  });
});
