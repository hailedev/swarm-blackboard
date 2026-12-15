import { describe, expect, it } from 'vitest';

import {
  JUDGED_DESIGN,
  SMALL_PROBLEMS,
  SMALL_RULES,
  smallManifest,
  topicJudge,
  topicOf,
  wordedDistance,
  writeDistances,
  writeJudgements,
  writeRatings,
  writeWordedAnswers,
} from './ideas-fixtures';
import type { IdeaItem } from './ideas-pools';
import { doubtfulFiles, renderIdeasReport, type JudgedPair } from './ideas-report';
import { verdictsOf, type JudgePlan } from './ideas-same';
import { memoryIdeasStore, type IdeasStore } from './ideas-store';
import { summariseIdeas, type IdeasSummary, type SummaryInput } from './ideas-summary';

// What the report says when two good ideas are the same idea by a judge's word (ADR-0024), on
// the worded answers of ideas-fixtures.ts. The judge calls two ideas of one topic the same,
// except two models' ideas of g2; an idea is good unless its topic starts with `b`.
//
//   a  plain  g1 g2 | g1 g3      3 distinct good     b  plain  g2 g6 | g2 b2      2
//      briefs g1 g4 | g2 g5      4                      briefs g4 g7 | g1 g8      4
//      list   g1 g2 g3 b1        3                      list   g6 g6 g8 g9        3
//
//   plain team   g1 g2 + g2 g6: 4, the two g2 being different by the judge's word;
//                g1 g3 + g2 b2: 3                                         mean 3.5
//   team         a pragmatist + b contrarian: g1 g4 g1 g8, 3;
//                a contrarian + b pragmatist: g2 g5 g4 g7, 4              mean 3.5
//
// Two models' ideas of one topic are 0.2 apart, of g2 0.25: of the four such pairs judged
// over the two problems two are the same, so their line of distance is midway, at 0.225.

const judged = async (
  options: {
    between?: (a: IdeaItem, b: IdeaItem) => number;
    judge?: Parameters<typeof writeJudgements>[1];
    judgements?: boolean;
  } = {},
): Promise<IdeasStore> => {
  const store = memoryIdeasStore();
  await writeWordedAnswers(store);
  for (const problem of SMALL_PROBLEMS) {
    await writeDistances(store, problem.id, options.between ?? wordedDistance);
    await writeRatings(store, problem.id);
  }
  if (options.judgements !== false) await writeJudgements(store, options.judge);
  return store;
};

const plansOf = async (store: IdeasStore): Promise<JudgePlan[]> => {
  const plans: JudgePlan[] = [];
  for (const problem of SMALL_PROBLEMS) {
    const plan = await store.readJudgePlan(problem.id);
    if (plan !== undefined) plans.push(plan);
  }
  return plans;
};

const inputOf = async (store: IdeasStore): Promise<SummaryInput> => {
  const distances = [];
  const plans = [];
  for (const problem of SMALL_PROBLEMS) {
    const d = await store.readDistances(problem.id);
    if (d !== undefined) distances.push(d);
    const plan = await store.readRatingPlan(problem.id);
    if (plan !== undefined) plans.push(plan);
  }
  return {
    manifest: smallManifest({ design: JUDGED_DESIGN, sameIdea: SMALL_RULES }),
    problems: SMALL_PROBLEMS,
    draws: await store.listDraws(),
    distances,
    plans,
    ratingBatches: await store.listRatingBatches(),
    pairBatches: [],
    fitted: undefined,
    judgePlans: await plansOf(store),
    judgedBatches: await store.listJudgedBatches(),
  };
};

const summaryOf = async (store: IdeasStore): Promise<IdeasSummary> =>
  summariseIdeas(await inputOf(store));

const headline = (summary: IdeasSummary, arm: string): (number | null)[] => {
  const row = summary.arms.find((r) => r.arm === arm);
  if (row === undefined) throw new Error(`no arm ${arm}`);
  return row.perProblem.map((figures) => figures.distinctGood);
};

describe('the summary by the judge’s word', () => {
  it('counts the distinct good ideas of every pool from what the judge said', async () => {
    const summary = await summaryOf(await judged());
    expect(summary.measured).toBe(true);
    expect(summary.scored).toBe(true);
    const means = Object.fromEntries(
      summary.arms.map((row) => [row.arm, row.all.distinctGood.mean]),
    );
    expect(means).toEqual({
      'alone-plain:a': 3,
      'alone-briefs:a': 4,
      'alone-list:a': 3,
      'alone-plain:b': 2,
      'alone-briefs:b': 4,
      'alone-list:b': 3,
      'alone-plain:y': 4,
      'alone-briefs:y': 3,
      'alone-list:y': 4,
      'team-plain:team': 3.5,
      'team-briefs:team': 3.5,
    });
    // A tie between members goes to the one named first; the team is behind its best pool.
    expect(summary.verdict.best).toMatchObject({ alias: 'a', kind: 'alone-briefs', mean: 4 });
    expect(summary.verdict.team?.all).toMatchObject({ n: 2, mean: -0.5 });
  });

  it('goes by distance, a line for each kind of pair, for what is not limited to good ideas', async () => {
    const summary = await summaryOf(await judged());
    const lines = summary.same?.lines ?? [];
    expect(lines.map((line) => [line.kind, line.judged, line.same])).toEqual([
      ['same-answer', 2, 2],
      ['same-model', 6, 6],
      ['two-models', 4, 2],
    ]);
    // Every pair of one model judged was the same: those lines are the edge.
    expect(lines[0]?.line).toBe(0.28);
    expect(lines[1]?.line).toBe(0.28);
    expect(lines[2]?.line).toBeCloseTo(0.225, 3);
    const distinct = (arm: string): number | null =>
      summary.arms.find((row) => row.arm === arm)?.all.distinct.mean ?? null;
    // `a` says g1 in both plain answers: one idea of three by distance too.
    expect(distinct('alone-plain:a')).toBe(3);
    // The two g2 of the plain team's first pool are over their line: four ideas in each pool.
    expect(distinct('team-plain:team')).toBe(4);
    // The two g1 of a team pool are under it.
    expect(distinct('team-briefs:team')).toBe(3.5);
    // What only the team had compares pools, so it goes by those lines: `b` brought g8 and g7.
    expect(summary.onlyTeam.map((row) => row.ideas.map((idea) => idea.title).sort())).toEqual([
      ['Topic g7', 'Topic g8'],
      ['Topic g7', 'Topic g8'],
    ]);
    expect(summary.onlyTeam[0]?.ideas.every((idea) => idea.newToMember)).toBe(true);
  });

  it('accounts for the judging: pairs planned, judged and the same, and the judge against itself', async () => {
    const store = await judged();
    const summary = await summaryOf(store);
    expect(summary.same).toMatchObject({
      rules: { judge: 'judge', edge: 0.28 },
      problems: [
        {
          problemId: 'bread',
          planned: 6,
          judged: 6,
          same: 5,
          pending: 0,
          batches: { planned: 3, judged: 3, failed: 0 },
        },
        { problemId: 'choir', planned: 6, judged: 6, same: 5, pending: 0 },
      ],
      agreement: { pairs: 4, agreed: 4, sameThenDifferent: 0, differentThenSame: 0 },
      complete: true,
      spentUsd: 0,
    });

    // A judge that calls everything the same the second time it sees it: every pair twice.
    const fickle = await judged({
      judge: {
        repeatsPerProblem: 6,
        judge: topicJudge({
          same: (first, second, seen) =>
            seen > 1 ||
            (topicOf(first) === topicOf(second) &&
              !(topicOf(first) === 'g2' && first.includes('as a ') !== second.includes('as a '))),
        }),
      },
    });
    const twice = await summaryOf(fickle);
    expect(twice.same?.agreement).toEqual({
      pairs: 12,
      agreed: 10,
      sameBoth: 10,
      sameThenDifferent: 0,
      differentThenSame: 2,
      differentBoth: 0,
    });
    // The first judgment is the one that counts: the headline is what it was.
    expect(headline(twice, 'team-plain:team')).toEqual([3.5, 3.5]);
  });

  it('gives no headline to a pool with a pair still to judge, and says the judging is not complete', async () => {
    const store = await judged({ judgements: false });
    // Nothing judged, no plan: pools with no two good ideas under the edge can be counted.
    const before = await summaryOf(store);
    expect(before.same).toMatchObject({ complete: false });
    expect(before.same?.problems[0]).toMatchObject({ planned: null, judged: 0 });
    expect(headline(before, 'alone-briefs:a')).toEqual([4, 4]);
    expect(headline(before, 'alone-plain:a')).toEqual([null, null]);
    // With no pair judged there is no line, and nothing is said by distance.
    expect(before.arms.find((row) => row.arm === 'alone-briefs:a')?.all.distinct.n).toBe(0);
    expect(before.same?.lines.every((line) => line.line === null)).toBe(true);

    // Bread is judged, the choir is not.
    await writeJudgements(store, { problems: SMALL_PROBLEMS.slice(0, 1) });
    const half = await summaryOf(store);
    expect(half.same?.complete).toBe(false);
    expect(headline(half, 'alone-plain:a')).toEqual([3, null]);
    expect(headline(half, 'team-briefs:team')).toEqual([3.5, null]);
    // A comparison leaves out the problem where either side has no figure.
    expect(half.verdict.team?.all).toMatchObject({ n: 1, leftOut: 1 });
    const report = renderIdeasReport(half);
    expect(report).toContain('**the judging is not complete**');
    expect(report).toContain('| choir | not planned yet | 0 | 0 | 0 | 0 of 0 |');
  });

  it('repeats the comparison with the edge lower, where the farthest pairs judged are different', async () => {
    // Two models' ideas of g1 at 0.25: under the edge of 0.28, over four fifths of it.
    const far = (a: IdeaItem, b: IdeaItem): number =>
      topicOf(a.text) === 'g1' && topicOf(b.text) === 'g1' && a.alias !== b.alias
        ? 0.25
        : wordedDistance(a, b);
    const summary = await summaryOf(await judged({ between: far }));
    expect(headline(summary, 'team-briefs:team')).toEqual([3.5, 3.5]);
    expect(summary.sensitivity.map((row) => [row.what, Number(row.threshold.toFixed(3))])).toEqual([
      ['edge', 0.224],
      ['edge', 0.252],
    ]);
    // At four fifths the two g1 of the team's pool are different whatever the judge said, and
    // the team is level with its best member; at nine tenths nothing changes.
    expect(summary.sensitivity.map((row) => row.team?.mean)).toEqual([0, -0.5]);
    expect(summary.sensitivity[0]?.best).toMatchObject({ alias: 'a', kind: 'alone-briefs' });
  });
});

describe('the report by the judge’s word', () => {
  it('says what the judge said, marks what goes by distance, and shows the words of an idea', async () => {
    const report = renderIdeasReport(await summaryOf(await judged()));
    expect(report).toContain('## The same idea: what the judge said');
    expect(report).not.toContain('## The same idea: the threshold');
    expect(report).toContain(
      'is judged once by `judge` (small-same-idea.yaml, 11111111); over the edge a pair is different',
    );
    expect(report).toContain('12 pairs are judged, 10 of them the same idea (83 %)');
    expect(report).toContain('| bread | 6 | 6 | 5 | 0 | 3 of 3 |');
    expect(report).toContain(
      '4 pairs were judged a second time, in other batches: the two judgments agree on 4 (100 %).',
    );
    expect(report).toContain('| two ideas of different models | 0.28 | 4 | 2 (50 %) | 0.2250 |');
    expect(report).toContain(
      '| Pool | Pools a problem | Problems | Distinct good ideas | Distinct ideas (by distance) | Mean distance | Mean rating | Words an idea | Good ideas no other member has (by distance) |',
    );
    // Every worded idea is thirteen words, title and description.
    expect(report).toMatch(
      /\| team \| 2 \| 2 \| \*\*3\.5 ± 0\.0\*\* \| 3\.5 ± 0\.0 \|.*\| 13 \| – \|/,
    );
    expect(report).toContain('**The team does not beat its best member: it is behind it.**');
    expect(report).toContain('## The good ideas only the team had (by distance)');
    expect(report).toContain('## If the edge were lower');
    expect(report).toContain(
      'The counts marked "by distance" are a proxy fitted to those judgments.',
    );
    // The rating table gives the mean rating and the words of an idea beside each other.
    expect(report).toMatch(/Mean rating \| Words an idea/);
  });
});

describe('the doubtful pairs', () => {
  const judgedPairs = async (store: IdeasStore) => {
    const batches = await store.listJudgedBatches();
    return (await plansOf(store)).flatMap((plan) =>
      verdictsOf(plan, batches).judged.map(({ pair, same }) => ({
        problemId: plan.problemId,
        ...pair,
        same,
      })),
    );
  };

  it('are judged pairs from the upper half under the edge, laid out without the judge’s word', async () => {
    const store = await judged();
    const summary = await summaryOf(store);
    const draws = await store.listDraws();
    const files = doubtfulFiles(summary, SMALL_PROBLEMS, draws, await judgedPairs(store));
    if (files === null) throw new Error('no doubtful files');
    // From 0.14 up to the edge there are the two pairs of two models on each problem; the
    // pairs of one model, at 0.05 and 0.1, are not in doubt.
    expect(files.pairs.match(/^## Pair \d+$/gm)).toEqual([
      '## Pair 1',
      '## Pair 2',
      '## Pair 3',
      '## Pair 4',
    ]);
    expect(files.pairs).toContain('4 pairs of ideas whose distance does not say');
    expect(files.pairs.match(/^Same or different: $/gm)).toHaveLength(4);
    expect(files.pairs).toMatch(/^\*Bread\.\* What could the bakery do\?$/m);
    for (const line of files.pairs.match(/^- [AB]: .+$/gm) ?? []) {
      expect(['g1', 'g2']).toContain(topicOf(line));
    }
    // Nothing of what the judge said, of the distance or of who wrote which.
    expect(files.pairs).not.toMatch(/distance \d|two ideas of|\*\*(same|different)\*\*;/);
    const key = files.key.split('\n').filter((line) => line.startsWith('- Pair'));
    expect(key).toHaveLength(4);
    expect(key.filter((line) => line.includes('**same**; distance 0.200'))).toHaveLength(2);
    expect(key.filter((line) => line.includes('**different**; distance 0.250'))).toHaveLength(2);
    expect(key.every((line) => line.endsWith('two ideas of different models'))).toBe(true);
    // Drawn by the seed: the same files again.
    expect(doubtfulFiles(summary, SMALL_PROBLEMS, draws, await judgedPairs(store))).toEqual(files);
    // No more than asked for.
    const two = doubtfulFiles(summary, SMALL_PROBLEMS, draws, await judgedPairs(store), 2);
    expect(two?.pairs.match(/^## Pair \d+$/gm)).toHaveLength(2);
  });

  it('are first the pairs the judge did not judge the same way twice', async () => {
    const store = await judged();
    const summary = await summaryOf(store);
    const draws = await store.listDraws();
    const pairs = await judgedPairs(store);
    // A pair of one model at 0.1, far under the band, that the judge was of two minds about;
    // and a pair it judged the same way twice, which is no more in doubt for that.
    const torn = pairs.map((pair): JudgedPair =>
      pair.problemId === 'bread' && pair.a === 'a/plain-1/1' && pair.b === 'a/plain-2/1'
        ? { ...pair, second: !pair.same }
        : pair.kind === 'same-answer'
          ? { ...pair, second: pair.same }
          : pair,
    );
    expect(torn.filter((pair) => pair.second !== undefined)).toHaveLength(3);
    const files = doubtfulFiles(summary, SMALL_PROBLEMS, draws, torn);
    expect(files?.pairs.match(/^## Pair \d+$/gm)).toHaveLength(5);
    expect(files?.pairs).toContain('as a put it in plain-2 at 1.');
    expect(files?.pairs).not.toContain('put it in list');
    expect(files?.key).toContain(
      '1 of the 5 are pairs the judge judged twice and not the same way',
    );
    expect(files?.key).toMatch(
      /\(bread\): \*\*same\*\*, then different the second time; distance 0\.100, two ideas of one model in two answers/,
    );
    // With room for one pair only, it is that one.
    const one = doubtfulFiles(summary, SMALL_PROBLEMS, draws, torn, 1);
    expect(one?.key).toContain('then different the second time');
    expect(one?.pairs.match(/^## Pair \d+$/gm)).toHaveLength(1);
  });

  it('are not laid out before a pair is judged, nor for a measurement that goes by one line', async () => {
    const store = await judged({ judgements: false });
    const summary = await summaryOf(store);
    expect(doubtfulFiles(summary, SMALL_PROBLEMS, await store.listDraws(), [])).toBeNull();
    const byLine = summariseIdeas({
      ...(await inputOf(store)),
      manifest: smallManifest(),
    });
    expect(byLine.same).toBeNull();
    expect(doubtfulFiles(byLine, SMALL_PROBLEMS, await store.listDraws(), [])).toBeNull();
  });
});
