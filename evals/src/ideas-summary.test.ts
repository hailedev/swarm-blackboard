import { describe, expect, it } from 'vitest';

import {
  SMALL_DESIGN,
  SMALL_PROBLEMS,
  smallManifest,
  topicIdea,
  voidDraw,
  writeAnswers,
  writeDistances,
  writeRatings,
} from './ideas-fixtures';
import { blindFiles, renderIdeasReport } from './ideas-report';
import { memoryIdeasStore, type IdeasStore } from './ideas-store';
import { bestKindOf, summariseIdeas, type IdeasSummary, type SummaryInput } from './ideas-summary';

// What the report of a measurement of idea pools says (ADR-0022), on the hand-made answers
// of ideas-fixtures.ts, where every figure can be counted:
//
//   a  plain  g1 g2 | g1 g2          2 distinct good      b  plain  g5 g6 | g5 b2      2
//      briefs g1 g3 | g1 g4          3                       briefs g7 g5 | g8 g5      3
//      list   g1 g2 g7 b1            3                       list   g5 g6 g1 b3        3
//
//   plain team   g1 g2 g5 g6 (4), g1 g2 g5 b2 (3)                   mean 3.5
//   team         a pragmatist + b contrarian: g1 g3 g8 g5 (4);
//                a contrarian + b pragmatist: g1 g4 g7 g5 (4)       mean 4

const inputOf = async (
  store: IdeasStore,
  overrides: Partial<SummaryInput> = {},
): Promise<SummaryInput> => {
  const distances = [];
  const plans = [];
  for (const problem of SMALL_PROBLEMS) {
    const d = await store.readDistances(problem.id);
    if (d !== undefined) distances.push(d);
    const plan = await store.readRatingPlan(problem.id);
    if (plan !== undefined) plans.push(plan);
  }
  return {
    manifest: smallManifest(),
    problems: SMALL_PROBLEMS,
    draws: await store.listDraws(),
    distances,
    plans,
    ratingBatches: await store.listRatingBatches(),
    pairBatches: await store.listPairBatches(),
    fitted: await store.readThreshold(),
    ...overrides,
  };
};

const measured = async (
  skip: (problemId: string, alias: string, slot: string) => boolean = () => false,
): Promise<IdeasStore> => {
  const store = memoryIdeasStore();
  await writeAnswers(store, SMALL_PROBLEMS, skip);
  for (const problem of SMALL_PROBLEMS) {
    await writeDistances(store, problem.id);
    await writeRatings(store, problem.id);
  }
  return store;
};

const figures = (summary: IdeasSummary, arm: string) => {
  const row = summary.arms.find((r) => r.arm === arm);
  if (row === undefined) throw new Error(`no arm ${arm}`);
  return row;
};

describe('summariseIdeas', () => {
  it('counts the distinct good ideas of every pool', async () => {
    const summary = summariseIdeas(await inputOf(await measured()));
    expect(summary.measured).toBe(true);
    expect(summary.scored).toBe(true);
    const headline = (arm: string) => figures(summary, arm).perProblem.map((f) => f.distinctGood);
    expect(headline('alone-plain:a')).toEqual([2, 2]);
    expect(headline('alone-briefs:a')).toEqual([3, 3]);
    expect(headline('alone-list:a')).toEqual([3, 3]);
    expect(headline('alone-plain:b')).toEqual([2, 2]);
    expect(headline('alone-briefs:b')).toEqual([3, 3]);
    expect(headline('alone-list:b')).toEqual([3, 3]);
    expect(headline('alone-plain:y')).toEqual([4, 4]);
    expect(headline('alone-briefs:y')).toEqual([1, 1]);
    // A team arm is the mean of its pools: four and three, and four and four.
    expect(headline('team-plain:team')).toEqual([3.5, 3.5]);
    expect(headline('team-briefs:team')).toEqual([4, 4]);
    expect(figures(summary, 'team-briefs:team').pools).toBe(2);
    expect(figures(summary, 'alone-plain:a').pools).toBe(1);
  });

  it('gives beside it the distinct ideas, the distances, the ratings and what no other member has', async () => {
    const summary = summariseIdeas(await inputOf(await measured()));
    const plain = figures(summary, 'alone-plain:a').perProblem[0];
    // g1 g2 g1 g2: two ideas, four of the six pairs a distance of 1 apart.
    expect(plain).toMatchObject({ distinct: 2, meanRating: 3 });
    expect(plain?.meanDistance).toBeCloseTo(4 / 6, 3);
    // b wrote g1 too, in its list: only g2 is a's own.
    expect(plain?.ownGood).toBe(1);
    expect(figures(summary, 'alone-briefs:a').perProblem[0]?.ownGood).toBe(2);
    // g7 is in a's list, so of b's briefed pool only g5 and g8 are its own.
    expect(figures(summary, 'alone-briefs:b').perProblem[0]?.ownGood).toBe(2);
    expect(figures(summary, 'alone-list:a').perProblem[0]).toMatchObject({
      distinct: 4,
      distinctGood: 3,
      meanRating: 2.25,
      ownGood: 1,
    });
    // A yardstick's own are counted against every member; a team pool has no such figure.
    expect(figures(summary, 'alone-plain:y').perProblem[0]?.ownGood).toBe(0);
    expect(figures(summary, 'team-briefs:team').perProblem[0]?.ownGood).toBeNull();
    expect(figures(summary, 'alone-plain:a').all.distinctGood).toEqual({ n: 2, mean: 2, sd: 0 });
    expect(figures(summary, 'alone-plain:a').heldOut.distinctGood).toEqual({
      n: 1,
      mean: 2,
      sd: null,
    });
  });

  it('picks the best member by its best kind, and gives the verdict against that pool', async () => {
    const summary = summariseIdeas(await inputOf(await measured()));
    // a and b both reach 3 with their briefed answers and with their list: the kind and
    // the member named first stand.
    expect(summary.verdict.best).toEqual({ alias: 'a', kind: 'alone-briefs', mean: 3, n: 2 });
    expect(summary.verdict.team).toMatchObject({
      first: 'team-briefs:team',
      second: 'alone-briefs:a',
      all: { n: 2, leftOut: 0, mean: 1, se: 0, verdict: 'ahead' },
      // One held-out problem is no basis for a standard error.
      heldOut: { n: 1, mean: 1, se: null, verdict: 'not established' },
    });
    expect(summary.verdict.plainTeam?.all).toMatchObject({ mean: 0.5, verdict: 'ahead' });
    // Both team arms against every member's every kind, and the yardstick's.
    expect(summary.versus).toHaveLength(2 * 9);
    const against = (first: string, second: string) =>
      summary.versus.find((row) => row.first === first && row.second === second)?.all.mean;
    expect(against('team-briefs:team', 'alone-plain:b')).toBe(2);
    expect(against('team-briefs:team', 'alone-plain:y')).toBe(0);
    expect(against('team-plain:team', 'alone-briefs:y')).toBe(2.5);
    expect(bestKindOf(summary, 'y')).toBe('alone-plain');
  });

  it('reads the two-by-two from the same answers grouped two ways', async () => {
    const grid = summariseIdeas(await inputOf(await measured())).twoByTwo?.all;
    expect(grid?.cells).toEqual({
      oneModelOnePrompt: [2, 2],
      oneModelFourBriefs: [3, 3],
      fourModelsOnePrompt: [3.5, 3.5],
      fourModelsFourBriefs: [4, 4],
    });
    expect(grid?.models.onePrompt.mean).toBe(1.5);
    expect(grid?.models.fourBriefs.mean).toBe(1);
    expect(grid?.briefs.oneModel.mean).toBe(1);
    expect(grid?.briefs.fourModels.mean).toBe(0.5);
    expect(grid?.interaction.mean).toBe(-0.5);
  });

  it('lists the good ideas only the team had, and which of them are new to the best member', async () => {
    const summary = summariseIdeas(await inputOf(await measured()));
    expect(summary.onlyTeam.map((p) => p.problemId)).toEqual(['bread', 'choir']);
    const ideas = summary.onlyTeam[0]?.ideas ?? [];
    // a's briefed pool holds g1, g3 and g4: the team also has g5, g7 and g8, all b's.
    expect(ideas.map((idea) => idea.title).sort()).toEqual(['Topic g5', 'Topic g7', 'Topic g8']);
    expect(ideas.every((idea) => idea.alias === 'b' && idea.rating === 3)).toBe(true);
    // a wrote g7 itself, in its list: it is not new to it.
    expect(Object.fromEntries(ideas.map((idea) => [idea.title, idea.newToMember]))).toEqual({
      'Topic g5': true,
      'Topic g7': false,
      'Topic g8': true,
    });
  });

  it('leaves out of a comparison a problem where a pool is void, and counts it', async () => {
    const store = memoryIdeasStore();
    await writeAnswers(
      store,
      SMALL_PROBLEMS,
      (p, alias, slot) => p === 'bread' && alias === 'a' && slot === 'brief-contrarian',
    );
    for (const index of [1, 2, 3]) {
      await store.writeDraw(voidDraw('bread', 'a', 'brief-contrarian', index, [topicIdea('g4')]));
    }
    for (const problem of SMALL_PROBLEMS) {
      await writeDistances(store, problem.id);
      await writeRatings(store, problem.id);
    }
    const summary = summariseIdeas(await inputOf(store));
    expect(summary.problems[0]?.voidSlots).toEqual([{ alias: 'a', slot: 'brief-contrarian' }]);
    // On bread a's briefed pool is void, and so is the team's pool that needs that answer:
    // the team arm has no figure there.
    expect(figures(summary, 'alone-briefs:a').perProblem.map((f) => f.distinctGood)).toEqual([
      null,
      3,
    ]);
    expect(figures(summary, 'team-briefs:team').perProblem.map((f) => f.distinctGood)).toEqual([
      null,
      4,
    ]);
    expect(figures(summary, 'team-plain:team').perProblem.map((f) => f.distinctGood)).toEqual([
      3.5, 3.5,
    ]);
    expect(summary.verdict.team?.all).toMatchObject({
      n: 1,
      leftOut: 1,
      verdict: 'not established',
    });
    expect(summary.check.find((row) => row.alias === 'a')).toMatchObject({
      pass: false,
      voidSlots: 1,
      voidDraws: 3,
    });
    expect(summary.check.find((row) => row.alias === 'a')?.faults[0]).toBe(
      '1 slots void after 3 draws',
    );
    expect(summary.check.find((row) => row.alias === 'b')?.pass).toBe(true);
  });

  it('accounts for what was made and what was rated', async () => {
    const summary = summariseIdeas(await inputOf(await measured()));
    expect(summary.generation.rows.map((row) => row.alias)).toEqual(['y', 'a', 'b']);
    expect(summary.generation.rows[1]).toMatchObject({
      alias: 'a',
      local: true,
      slots: 10,
      answered: 10,
      voidSlots: 0,
      openSlots: 0,
      draws: 10,
      voidDraws: 0,
      wordsPerIdea: { median: 5, max: 5 },
      tokensPerSecond: 25,
      minutes: 0.5,
    });
    // The two members' draws, by the clock: a minute between them.
    expect(summary.generation.localHours).toBeCloseTo(1 / 60);
    expect(summary.check.map((row) => [row.alias, row.pass, row.lists])).toEqual([
      ['a', true, { owed: 2, whole: 2 }],
      ['b', true, { owed: 2, whole: 2 }],
    ]);
    expect(summary.rating).toMatchObject({
      ideas: 72,
      rated: 72,
      batches: { planned: 6, rated: 6, failed: 0 },
      thinking: { min: 40, median: 80, max: 120 },
      costPerBatchUsd: 0.01,
    });
    expect(summary.rating.spentUsd).toBeCloseTo(0.06);
    const list = summary.rating.byArm.find((row) => row.alias === 'a' && row.kind === 'list');
    expect(list).toMatchObject({ ideas: 8, shares: [0.25, 0, 0, 0.75], mean: 2.25 });
    expect(summary.problems.map((p) => [p.id, p.ideas, p.embedded, p.rated])).toEqual([
      ['bread', 36, true, true],
      ['choir', 36, true, true],
    ]);
  });

  it('measures what needs no rating before anything is rated, and gives no verdict', async () => {
    const store = memoryIdeasStore();
    await writeAnswers(store);
    await writeDistances(store, 'bread');
    const summary = summariseIdeas(await inputOf(store));
    expect(summary.measured).toBe(true);
    expect(summary.scored).toBe(false);
    expect(summary.verdict).toEqual({ best: null, team: null, plainTeam: null });
    expect(figures(summary, 'alone-plain:a').perProblem[0]).toMatchObject({
      distinct: 2,
      distinctGood: null,
    });
    // choir has no distances yet: nothing is said of its pools.
    expect(figures(summary, 'alone-plain:a').perProblem[1]?.distinct).toBeNull();
    expect(summary.twoByTwo).toBeNull();
    expect(summary.onlyTeam).toEqual([]);
    expect(renderIdeasReport(summary)).toContain('## Every pool (not rated yet)');
    expect(renderIdeasReport(summary)).not.toContain('## The verdict');
  });

  it('uses a threshold fitted in the folder only while the design has none, and says which', async () => {
    const store = await measured();
    const fitted = {
      at: 'now',
      pairs: 4,
      same: 2,
      different: 2,
      threshold: 0.4,
      sameWithin: 1,
      differentBeyond: 1,
      balancedAccuracy: 1,
      range: { from: 0.3, to: 0.5 },
      sampled: { from: 0.1, to: 0.9 },
    };
    const fixed = summariseIdeas(await inputOf(store, { fitted }));
    expect(fixed.threshold).toMatchObject({ value: 0.5, source: 'design' });
    const rehearsal = summariseIdeas(
      await inputOf(store, {
        fitted,
        manifest: smallManifest({ design: { ...SMALL_DESIGN, sameIdeaDistance: null } }),
      }),
    );
    expect(rehearsal.threshold).toMatchObject({ value: 0.4, source: 'fitted here' });
    const none = summariseIdeas(
      await inputOf(store, {
        manifest: smallManifest({ design: { ...SMALL_DESIGN, sameIdeaDistance: null } }),
      }),
    );
    expect(none.threshold).toMatchObject({ value: null, source: 'none' });
    expect(none.measured).toBe(false);
    expect(renderIdeasReport(none)).toContain('Nothing can be said of pools yet');
  });

  it('splits the judged pairs by distance and by whether one model wrote both ideas', async () => {
    const store = await measured();
    await store.writePairBatch({
      problemId: 'bread',
      at: 'now',
      judgeModelId: 'judge',
      // The first two letters of an idea's id are who made it.
      pairs: [
        { n: 1, a: 'a/list/1', b: 'a/plain-1/1', distance: 0.1, rank: 1 },
        { n: 2, a: 'a/list/2', b: 'b/plain-1/1', distance: 0.2, rank: 2 },
        { n: 3, a: 'b/list/2', b: 'b/plain-1/2', distance: 0.2, rank: 3 },
        { n: 4, a: 'a/list/3', b: 'y/plain-1/2', distance: 0.24, rank: 4 },
        { n: 5, a: 'a/list/4', b: 'b/plain-2/2', distance: 0.3, rank: 5 },
      ],
      closest: 6_000,
      sample: '',
      band: null,
      usage: {
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        costUsd: 0.03,
      },
      spentUsd: 0.03,
      tries: 1,
      attempts: 1,
      outcome: 'judged',
      judgements: [
        { n: 1, same: true },
        { n: 2, same: true },
        { n: 3, same: false },
        { n: 4, same: true },
        { n: 5, same: false },
      ],
    });
    const fitted = {
      at: 'now',
      pairs: 5,
      same: 3,
      different: 2,
      threshold: 0.2,
      sameWithin: 1,
      differentBeyond: 0.5,
      balancedAccuracy: 0.75,
      range: { from: 0.2, to: 0.24 },
      sampled: { from: 0.1, to: 0.3 },
    };
    const summary = summariseIdeas(await inputOf(store, { fitted }));
    // A band under four fifths of the line, a band around it, and everything beyond.
    expect(summary.threshold.byModels.map((band) => [band.from, band.to])).toEqual([
      [0, 0.16000000000000003],
      [0.16000000000000003, 0.25],
      [0.25, null],
    ]);
    expect(summary.threshold.byModels.map((band) => [band.oneModel, band.twoModels])).toEqual([
      [
        { judged: 1, same: 1 },
        { judged: 0, same: 0 },
      ],
      [
        { judged: 1, same: 0 },
        { judged: 2, same: 2 },
      ],
      [
        { judged: 0, same: 0 },
        { judged: 1, same: 0 },
      ],
    ]);
    expect(summary.threshold.pairs).toEqual([
      {
        problemId: 'bread',
        sample: '',
        band: null,
        judged: 5,
        same: 3,
        failed: false,
        closest: 6_000,
      },
    ]);
    const report = renderIdeasReport(summary);
    expect(report).toContain(
      '| Distance | Two ideas of one model | Two ideas of different models |',
    );
    expect(report).toContain('| 0.160 to 0.250 | 0 of 1 | 2 of 2 |');
    expect(report).toContain('| 0.250 and over | – | 0 of 1 |');
    // With no line fitted there are no bands to speak of.
    expect(summariseIdeas(await inputOf(store)).threshold.byModels).toEqual([]);
  });

  it('repeats the verdict at a threshold lower and higher, apart from the verdict', async () => {
    const summary = summariseIdeas(await inputOf(await measured()));
    expect(summary.sensitivity.map((row) => row.threshold)).toEqual([0.425, 0.575]);
    // Topics are 0 or 1 apart: nothing moves between 0.425 and 0.575.
    for (const row of summary.sensitivity) {
      expect(row.best).toEqual(summary.verdict.best);
      expect(row.team?.mean).toBe(1);
    }
  });

  it('calls a check not complete, and not failed, while a member has slots it was never asked for', async () => {
    const store = memoryIdeasStore();
    // b has made its answers on one problem only; a on both.
    await writeAnswers(store, SMALL_PROBLEMS, (p, alias) => p === 'choir' && alias === 'b');
    const summary = summariseIdeas(await inputOf(store));
    expect(summary.check.map((row) => [row.alias, row.pass, row.faults, row.openSlots])).toEqual([
      ['a', true, [], 0],
      ['b', false, [], 5],
    ]);
    const report = renderIdeasReport(summary);
    expect(report).toContain('| `b` | not complete | 0 of 10 | 5 |');
    expect(report).toContain('| `a` | passes | 0 of 10 | 0 |');
  });

  it('fails the check of a member that thought with thinking off, or voided too many draws', async () => {
    const store = await measured();
    // Three void draws beside b's ten answers: 3 of 13 draws, more than one in ten.
    for (const slot of ['plain-1', 'plain-2', 'list']) {
      await store.writeDraw(voidDraw('bread', 'b', slot, 2));
    }
    const summary = summariseIdeas(
      await inputOf(store, {
        manifest: smallManifest({
          probes: {
            a: { at: 'now', thinkingChars: 120, tokensPerSecond: 18 },
            b: { at: 'now', thinkingChars: 0, tokensPerSecond: 22 },
          },
        }),
      }),
    );
    expect(summary.check.map((row) => [row.alias, row.pass, row.faults])).toEqual([
      ['a', false, ['it thought (120 characters) when told not to']],
      ['b', false, ['3 of 13 draws void, more than one in ten']],
    ]);
  });
});

describe('the report and the blind files', () => {
  it('says the verdict in a sentence, and what is inside two standard errors', async () => {
    const store = await measured();
    const report = renderIdeasReport(summariseIdeas(await inputOf(store)));
    expect(report).toContain('# Pools of ideas: `small`');
    expect(report).toContain(
      'The best member is `a`, and its best kind of pool is its briefed answers together: 3.0 distinct good ideas on average over 2 problems.',
    );
    expect(report).toContain('**The team beats its best member.**');
    expect(report).toContain(
      '| team | `a` alone, briefed | 2 | **+1.00** | 0.00 | – | ahead by more than 2 standard errors |',
    );
    expect(report).toContain('### The 1 held-out problems apart');
    expect(report).toContain('## One model or four, one prompt or four briefs');
    expect(report).toContain('| One model | 2.0 | 3.0 |');
    expect(report).toContain('| Four models | 3.5 | 4.0 |');
    // The team and the yardstick's plain pool both hold four: nothing between them.
    expect(report).toContain('- team and `y` alone, plain: Δ +0.00');
    expect(report).toContain(
      '- **Topic g7** (rated 3; `b`, brief-pragmatist). Everything about g7.',
    );
    expect(report).toContain(
      '- **Topic g5** (rated 3; `b`, brief-contrarian; new). Everything about g5.',
    );
    expect(report).toContain('## If the threshold were elsewhere');
    expect(report).toContain('fixed in the design file');
    expect(report.endsWith('\n')).toBe(true);
  });

  it('says plainly when the team does not beat its best member', async () => {
    const summary = summariseIdeas(await inputOf(await measured()));
    const flat = {
      n: 10,
      leftOut: 0,
      mean: 0.4,
      se: 0.9,
      ratio: 0.44,
      verdict: 'not established' as const,
    };
    const team = summary.verdict.team;
    if (team === null) throw new Error('no verdict');
    expect(
      renderIdeasReport({
        ...summary,
        verdict: { ...summary.verdict, team: { ...team, all: flat } },
      }),
    ).toContain(
      "**The team does not beat its best member: the difference is inside two standard errors.** Its pools hold +0.40 distinct good ideas against that member's best pool (standard error 0.90, 10 problems), which is not established either way.",
    );
    expect(
      renderIdeasReport({
        ...summary,
        verdict: {
          ...summary.verdict,
          team: { ...team, all: { ...flat, mean: -3, ratio: -3.3, verdict: 'behind' } },
        },
      }),
    ).toContain('**The team does not beat its best member: it is behind it.**');
  });

  it('lays out three unlabelled sets a problem, and keeps who is who in another file', async () => {
    const store = await measured();
    const summary = summariseIdeas(await inputOf(store));
    const blind = blindFiles(summary, SMALL_PROBLEMS, await store.listDraws());
    if (blind === null) throw new Error('no blind files');
    expect(blind.problems.map((file) => file.name)).toEqual(['bread.md', 'choir.md']);
    const bread = blind.problems[0]?.text ?? '';
    expect(bread).toContain('# Bread');
    expect(bread).toContain('What could the bakery do?');
    expect(bread.match(/^## Set [ABC]$/gm)).toEqual(['## Set A', '## Set B', '## Set C']);
    // Three sets of four ideas, and nothing that says whose they are.
    expect(bread.match(/^\d+\. \*\*Topic /gm)).toHaveLength(12);
    expect(bread).not.toMatch(/alone|team|brief-|plain-|model-|`[aby]`/);
    const key = blind.key.split('\n').filter((line) => line.startsWith('- bread'));
    expect(key).toHaveLength(3);
    const who = key.map((line) => line.replace(/^- bread, set [ABC]: /, ''));
    expect(who).toContain('the best member, `a` alone, briefed');
    expect(who).toContain('`y` alone, plain');
    expect(who.some((name) => /^the team \(pool [12]\)$/.test(name))).toBe(true);
    // The same seed lays them out the same way again.
    expect(blindFiles(summary, SMALL_PROBLEMS, await store.listDraws())).toEqual(blind);
    // Before there is a best member there is nothing to lay out.
    const unrated = memoryIdeasStore();
    await writeAnswers(unrated);
    expect(
      blindFiles(summariseIdeas(await inputOf(unrated)), SMALL_PROBLEMS, await unrated.listDraws()),
    ).toBeNull();
  });
});
