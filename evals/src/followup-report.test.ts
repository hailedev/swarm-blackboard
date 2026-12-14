import { zeroUsage } from '@team/core';
import { describe, expect, it } from 'vitest';

import {
  followupSpotChecks,
  renderFollowupReport,
  summariseFollowup,
  type FollowupInput,
  type FollowupSummary,
} from './followup-report';
import type { LoadedMeasurement } from './measure-sources';
import {
  armRef,
  type Arm,
  type DesignRecord,
  type DraftRecord,
  type Manifest,
  type MeasuredAnswer,
  type ScoreRecord,
} from './measure-store';
import type { Problem } from './problems';
import { weightedPercent } from './scoring';

// The report of a measurement made from a design file (ADR-0020), on records written by
// hand so that every figure can be checked: an earlier measurement with a refine arm and a
// call, and a follow-up that scores the first rewrites, sets a call of its own against the
// earlier one, and has a second judge score three of the earlier arms.

const both = (id: string): Problem => ({
  id,
  title: id,
  domain: 'test',
  constraints: [],
  successCriteria: [],
  rubric: [
    { id: 'coverage', weight: 3, criterion: 'Covers it', scale: '0 to 3' },
    { id: 'correctness', weight: 2, criterion: 'Nothing wrong', scale: '0 to 3' },
  ],
  statement: `Statement of ${id}.`,
});
/** A problem whose rubric has no `correctness`: it is in no figure on that criterion. */
const P3: Problem = {
  ...both('p3'),
  rubric: [{ id: 'coverage', weight: 3, criterion: 'Covers it', scale: '0 to 3' }],
};
const problems = [both('p1'), both('p2'), P3];
const problemOf = new Map(problems.map((p) => [p.id, p]));

const BIG: Arm = { kind: 'call', alias: 'big' };
const TOP: Arm = { kind: 'call', alias: 'top' };
const REFINE: Arm = { kind: 'refine', writer: 'w', critic: 'w' };
const DRAFT: Arm = { kind: 'draft', alias: 'w' };
const REWRITE: Arm = { kind: 'rewrite1', writer: 'w', critic: 'w' };

const AT = '2026-12-13T00:00:00.000Z';
const usage = (costUsd: number) => ({ ...zeroUsage(), outputTokens: 1_000, costUsd });
const callDetail = {
  kind: 'call' as const,
  modelId: 'model',
  maxOutputTokens: 2_700,
  usage: usage(0.001),
  latencyMs: 6_000,
  attempts: 1,
  truncated: false,
  thinkingRoomTokens: 0,
  overlongAttempts: 0,
};

const call = (problemId: string, arm: Arm): MeasuredAnswer => ({
  problemId,
  arm,
  run: 1,
  at: AT,
  commit: 'abc1234',
  spentUsd: 0.02,
  tries: 1,
  outcome: 'answered',
  text: `${armRef(arm)} on ${problemId}.`,
  words: 900,
  wordBudget: 900,
  detail: callDetail,
});

const draft = (problemId: string, run: number): DraftRecord => ({
  problemId,
  alias: 'w',
  run,
  index: 1,
  at: AT,
  commit: 'abc1234',
  spentUsd: 0.001,
  tries: 1,
  outcome: 'answered',
  elapsedMs: 0,
  text: `Draft of run ${String(run)} on ${problemId}.`,
  words: 600,
  wordBudget: 900,
  detail: callDetail,
});

const step = (words: number) => ({
  modelId: 'model',
  usage: usage(0.002),
  latencyMs: 12_000,
  attempts: 1,
  truncated: false,
  words,
  costUsd: 0.002,
});
const critiqued = {
  modelId: 'model',
  usage: usage(0.001),
  latencyMs: 6_000,
  attempts: 1,
  costUsd: 0.001,
  findings: [
    { where: 'the plan', problem: 'no owner', severity: 'major' as const, fix: 'name one' },
  ],
  dropped: 0,
  salvaged: false,
  failed: false,
};

/** A refine answer that kept `revisions` rewrites: with one, its first rewrite is its answer. */
const refine = (problemId: string, run: number, revisions: 1 | 2): MeasuredAnswer => {
  const first = `First rewrite of run ${String(run)} on ${problemId}.`;
  const final = revisions === 2 ? `Second rewrite of run ${String(run)} on ${problemId}.` : first;
  return {
    problemId,
    arm: REFINE,
    run,
    at: AT,
    commit: 'abc1234',
    spentUsd: 0.006,
    tries: 1,
    outcome: 'answered',
    text: final,
    words: 800,
    wordBudget: 900,
    detail: {
      kind: 'refine',
      drafts: [
        { index: 1, outcome: 'answered', words: 600, costUsd: 0.001, latencyMs: 6_000, calls: 1 },
      ],
      rounds: [
        { critique: critiqued, revision: { ...step(700), text: first, kept: true } },
        revisions === 2
          ? { critique: critiqued, revision: { ...step(800), text: final, kept: true } }
          : { critique: { ...critiqued, findings: [] }, revision: null },
      ],
      revisions,
      stopped: revisions === 2 ? 'rounds' : 'clean',
      calls: revisions === 2 ? 5 : 4,
      costUsd: revisions === 2 ? 0.007 : 0.005,
      elapsedMs: revisions === 2 ? 42_000 : 30_000,
      prompts: {
        critic: { version: 1, sha256: 'b'.repeat(64) },
        reviser: { version: 2, sha256: 'c'.repeat(64) },
      },
    },
  };
};

/** One score: `coverage` and, where the rubric has it, `correctness`, each 0 to 3. */
const score = (
  problemId: string,
  arm: Arm,
  run: number,
  index: number,
  coverage: number,
  correctness: number,
  judge: string | null = null,
): ScoreRecord => {
  const rubric = problemOf.get(problemId)?.rubric ?? [];
  const given = Object.fromEntries(
    rubric.map((c) => [
      c.id,
      { reason: `${c.id} reason.`, score: c.id === 'coverage' ? coverage : correctness },
    ]),
  );
  return {
    problemId,
    arm,
    run,
    score: index,
    at: AT,
    judgeModelId: 'claude-sonnet-5-5',
    judge,
    spentUsd: judge === null ? 0.014 : 0.04,
    tries: 1,
    outcome: 'scored',
    percent: weightedPercent(rubric, given),
    scores: given,
    note: 'A note.',
    usage: usage(judge === null ? 0.014 : 0.04),
  };
};
/** The first judge's two scores of one answer, the same both times. */
const twice = (problemId: string, arm: Arm, run: number, coverage: number, correctness: number) => [
  score(problemId, arm, run, 1, coverage, correctness),
  score(problemId, arm, run, 2, coverage, correctness),
];

const baseManifest = (overrides: Partial<Manifest>): Manifest => ({
  label: 'before',
  createdAt: AT,
  commit: 'abc1234',
  profile: 'cheap',
  arms: [BIG, REFINE],
  runs: 2,
  scoresPerAnswer: 2,
  problemIds: problems.map((p) => p.id),
  wordBudget: 900,
  runCapUsd: 0.03,
  comparisons: [],
  beside: null,
  prompts: null,
  references: {},
  design: null,
  ollama: [],
  models: {},
  caps: { generateUsd: 1.5, scoreUsd: 5.25 },
  fake: false,
  ...overrides,
});

// The earlier measurement. Scores, as coverage/correctness, so percent is (3c + 2k) / 15:
//   draft:w    p1 2/1 = 53.3   p2 2/2 = 66.7   p3 2 = 66.7       both runs alike
//   refine:w   p1 3/3 = 100    p2 3/2 = 86.7   p3 3 = 100       both runs alike
//   call:big   p1 3/3 = 100    p2 2/3 = 80     p3 3 = 100
// Run 2 on p1 kept one rewrite only: its first rewrite is its final answer.
const before: LoadedMeasurement = {
  manifest: baseManifest({}),
  drafts: problems.flatMap((p) => [draft(p.id, 1), draft(p.id, 2)]),
  answers: [
    ...problems.map((p) => call(p.id, BIG)),
    ...problems.flatMap((p) => [refine(p.id, 1, 2), refine(p.id, 2, p.id === 'p1' ? 1 : 2)]),
  ],
  scores: [
    ...[1, 2].flatMap((run) => [
      ...twice('p1', DRAFT, run, 2, 1),
      ...twice('p2', DRAFT, run, 2, 2),
      ...twice('p3', DRAFT, run, 2, 0),
      ...twice('p1', REFINE, run, 3, 3),
      ...twice('p2', REFINE, run, 3, 2),
      ...twice('p3', REFINE, run, 3, 0),
    ]),
    ...twice('p1', BIG, 1, 3, 3),
    ...twice('p2', BIG, 1, 2, 3),
    ...twice('p3', BIG, 1, 3, 0),
  ],
};

const record: DesignRecord = {
  file: 'evals/measurements/now.yaml',
  sha256: 'd'.repeat(64),
  beside: ['before'],
  runsBy: {},
  maxDrawsBy: {},
  answerCaps: { 'call:top': 0.23 },
  firstRewrites: [REFINE],
  secondJudge: {
    alias: 'careful',
    scores: 1,
    thinkingRoomTokens: 8_000,
    arms: [DRAFT, REFINE, BIG],
    capUsd: 4,
  },
  versus: [
    { group: 'rounds', arm: REWRITE, against: DRAFT, pairing: 'run' },
    { group: 'rounds', arm: REFINE, against: REWRITE, pairing: 'run' },
    { group: 'top', arm: TOP, against: BIG, pairing: 'problem' },
    { group: 'judges', arm: REFINE, against: DRAFT, pairing: 'run' },
    { group: 'judges', arm: BIG, against: DRAFT, pairing: 'problem' },
    { group: 'later', arm: TOP, against: { kind: 'call', alias: 'never' }, pairing: 'problem' },
  ],
};

// The follow-up: `call:top` at 100 on every problem, and the first rewrites, scored here:
//   rewrite1:w   p1 run 1 3/1 = 73.3, run 2 takes its final answer's 100
//                p2 2/2 = 66.7 both runs      p3 3 = 100 both runs
// The second judge gives every answer one less on coverage than the first judge did.
const own = (overrides: Partial<LoadedMeasurement> = {}): LoadedMeasurement => ({
  manifest: baseManifest({
    label: 'now',
    arms: [TOP],
    design: record,
    caps: { generateUsd: 1.5, scoreUsd: 5.25 },
  }),
  drafts: [],
  answers: problems.map((p) => call(p.id, TOP)),
  scores: [
    ...problems.flatMap((p) => twice(p.id, TOP, 1, 3, 3)),
    ...twice('p1', REWRITE, 1, 3, 1),
    ...[1, 2].flatMap((run) => [
      ...twice('p2', REWRITE, run, 2, 2),
      ...twice('p3', REWRITE, run, 3, 0),
    ]),
  ],
  ...overrides,
});
const careful: ScoreRecord[] = [
  ...[1, 2].flatMap((run) => [
    score('p1', DRAFT, run, 1, 1, 1, 'careful'),
    score('p2', DRAFT, run, 1, 1, 2, 'careful'),
    score('p3', DRAFT, run, 1, 1, 0, 'careful'),
    score('p1', REFINE, run, 1, 2, 3, 'careful'),
    score('p2', REFINE, run, 1, 2, 2, 'careful'),
    score('p3', REFINE, run, 1, 2, 0, 'careful'),
  ]),
  score('p1', BIG, 1, 1, 2, 3, 'careful'),
  score('p2', BIG, 1, 1, 1, 3, 'careful'),
  score('p3', BIG, 1, 1, 2, 0, 'careful'),
];

const input = (overrides: Partial<FollowupInput> = {}): FollowupInput => ({
  own: own(),
  beside: [before],
  secondScores: careful,
  problems,
  ...overrides,
});

const rowOf = (summary: FollowupSummary, name: string) => {
  const row = summary.rows.find((r) => armRef(r.arm) === name);
  if (row === undefined) throw new Error(`no row ${name}`);
  return row;
};
const versusOf = (summary: FollowupSummary, arm: string, against: string) => {
  const found = summary.versus.find((v) => armRef(v.arm) === arm && armRef(v.against) === against);
  if (found === undefined) throw new Error(`no comparison ${arm} against ${against}`);
  return found;
};

describe('the arms of a follow-up and of the measurement beside it', () => {
  const summary = summariseFollowup(input());

  it('stand in one table: the earlier arms with their drafts, then the first rewrites, then its own', () => {
    expect(
      summary.rows.map((r) => `${armRef(r.arm)} ${r.label} ${r.origin}${r.own ? ' own' : ''}`),
    ).toEqual([
      'draft:w before draft',
      'call:big before made',
      'refine:w before made',
      'rewrite1:w before rewrite1',
      'call:top now made own',
    ]);
    expect(rowOf(summary, 'call:big').summary.overProblems.mean).toBeCloseTo(93.33, 2);
    expect(rowOf(summary, 'refine:w').summary.overProblems.mean).toBeCloseTo(95.56, 2);
    expect(rowOf(summary, 'draft:w').summary.overProblems.mean).toBeCloseTo(62.22, 2);
    expect(rowOf(summary, 'call:top').summary.overProblems.mean).toBe(100);
    expect(rowOf(summary, 'call:top').summary.counts.words).toMatchObject({ median: 900 });
  });

  it('give the first rewrite its own scores, and the final answer’s where the two are one text', () => {
    const rewrite = rowOf(summary, 'rewrite1:w');
    expect(rewrite.runs).toBe(2);
    const p1 = rewrite.summary.cells.find((c) => c.problemId === 'p1');
    // Run 1 was scored here (73.3); run 2 is its final answer word for word (100).
    expect(p1?.answers.map((a) => [a.run, Math.round(a.mean * 10) / 10])).toEqual([
      [1, 73.3],
      [2, 100],
    ]);
    expect(rewrite.summary.overProblems.mean).toBeCloseTo((86.67 + 66.67 + 100) / 3, 1);
    // What it had cost by then: the draft, one critique, one rewrite.
    expect(rewrite.perAnswer).toMatchObject({ answers: 6, calls: 3 });
    expect(rewrite.perAnswer.costUsd).toBeCloseTo(0.004, 6);
    expect(rewrite.perAnswer.minutes).toBeCloseTo(24 / 60, 6);
    // The whole refinement, for the final answer.
    expect(rowOf(summary, 'refine:w').perAnswer.calls).toBeCloseTo((5 * 5 + 4) / 6, 6);
  });

  it('count the first judge’s calls: nothing of the earlier measurement, and no text twice', () => {
    // Three answers of its own and five first rewrites that are texts of their own, twice each.
    expect(summary.first).toMatchObject({
      expected: 16,
      scored: 16,
      failed: 0,
      missing: 0,
      taken: 1,
    });
    expect(summary.first.spentUsd).toBeCloseTo(16 * 0.014, 9);
    // Fifteen answers of the three arms, once each.
    expect(summary.second).toMatchObject({ expected: 15, scored: 15, missing: 0, taken: 0 });
    expect(summary.second?.spentUsd).toBeCloseTo(15 * 0.04, 9);
  });

  it('make the comparisons the design lists, and say which cannot be made yet', () => {
    expect(
      summary.versus.map((v) => `${v.group}: ${armRef(v.arm)} > ${armRef(v.against)}`),
    ).toEqual([
      'rounds: rewrite1:w > draft:w',
      'rounds: refine:w > rewrite1:w',
      'top: call:top > call:big',
      'judges: refine:w > draft:w',
      'judges: call:big > draft:w',
    ]);
    expect(summary.pending.map((v) => armRef(v.against))).toEqual(['call:never']);
    // Paired by run: p1 is (73.3 − 53.3 and 100 − 53.3) / 2, p2 is 0, p3 is 33.3.
    const round1 = versusOf(summary, 'rewrite1:w', 'draft:w');
    expect(round1.rows.map((r) => Math.round((r.delta ?? 0) * 10) / 10)).toEqual([33.3, 0, 33.3]);
    expect(round1.meanDelta).toBeCloseTo(22.22, 2);
    expect(round1.pairing).toBe('run');
    // The second round: p1 is (26.7 and 0) / 2, p2 is 20, p3 is 0.
    const round2 = versusOf(summary, 'refine:w', 'rewrite1:w');
    expect(round2.rows.map((r) => Math.round((r.delta ?? 0) * 10) / 10)).toEqual([13.3, 20, 0]);
    expect(round2.meanDelta).toBeCloseTo(11.11, 2);
    // Across measurements: 0, 20, 0, which is one standard error from zero.
    const top = versusOf(summary, 'call:top', 'call:big');
    expect(top).toMatchObject({ n: 3, ahead: 1, level: 2, verdict: 'inside' });
    expect(top.meanDelta).toBeCloseTo(6.67, 2);
    expect(top.seDelta).toBeCloseTo(6.67, 2);
  });

  it('say where the rubric has run out among the leading arms', () => {
    // Within five points of the best mean: the new call at 100 and the refine arm at 95.6.
    expect(summary.leaders.map(armRef)).toEqual(['call:top', 'refine:w']);
    expect(summary.ceiling).toEqual([
      { problemId: 'p1', scores: [100, 100], at100: 2 },
      { problemId: 'p2', scores: [100, expect.closeTo(86.67, 2) as number], at100: 1 },
      { problemId: 'p3', scores: [100, 100], at100: 2 },
    ]);
  });
});

describe('the two judges', () => {
  const summary = summariseFollowup(input());
  const judges = summary.judges;
  if (judges === null) throw new Error('no second judge');

  it('give each arm a mean of its own under each, and never a shared one', () => {
    expect(judges.alias).toBe('careful');
    expect(judges.arms.map((a) => armRef(a.arm))).toEqual(['draft:w', 'refine:w', 'call:big']);
    const means = judges.arms.map((a) => [
      Math.round((a.first.overProblems.mean ?? 0) * 100) / 100,
      Math.round((a.second.overProblems.mean ?? 0) * 100) / 100,
    ]);
    expect(means).toEqual([
      [62.22, 37.78],
      [95.56, 71.11],
      [93.33, 68.89],
    ]);
    // The headline rows are the first judge's: the second judge's scores are in none of them.
    expect(rowOf(summary, 'draft:w').summary.overProblems.mean).toBeCloseTo(62.22, 2);
    expect(rowOf(summary, 'draft:w').summary.judge.answers).toBe(6);
  });

  it('are set side by side on correctness alone, over the problems that have it', () => {
    expect(judges.arms.map((a) => [a.firstCorrectness, a.secondCorrectness])).toEqual([
      [expect.closeTo(50, 6), expect.closeTo(50, 6)],
      [expect.closeTo(83.33, 2), expect.closeTo(83.33, 2)],
      [expect.closeTo(100, 6), expect.closeTo(100, 6)],
    ]);
    const pair = judges.pairs.find((p) => armRef(p.spec.arm) === 'refine:w');
    if (pair === undefined) throw new Error('no pair');
    // On every criterion: three problems. On correctness: p3 has none, so two.
    expect(pair.first).toMatchObject({ n: 3, pairing: 'run' });
    expect(pair.first.meanDelta).toBeCloseTo(33.33, 2);
    expect(pair.second.meanDelta).toBeCloseTo(33.33, 2);
    expect(pair.firstCorrectness).toMatchObject({ n: 2 });
    expect(pair.firstCorrectness.rows.map((r) => r.problemId)).toEqual(['p1', 'p2', 'p3']);
    expect(pair.firstCorrectness.rows.map((r) => r.delta)).toEqual([
      expect.closeTo(66.67, 2),
      0,
      null,
    ]);
    expect(pair.secondCorrectness.meanDelta).toBeCloseTo(33.33, 2);
    // Only the comparisons between two of the second judge's arms are made under it.
    expect(judges.pairs.map((p) => `${armRef(p.spec.arm)} > ${armRef(p.spec.against)}`)).toEqual([
      'refine:w > draft:w',
      'call:big > draft:w',
    ]);
  });

  it('are compared answer by answer', () => {
    // One less on coverage: 20 points on the two problems with both criteria, 33.3 on p3.
    expect(judges.answers).toHaveLength(15);
    expect(judges.gap).toMatchObject({ answers: 15 });
    expect(judges.gap.meanDelta).toBeCloseTo(-(10 * 20 + 5 * 33.333) / 15, 2);
    expect(judges.gap.meanAbsolute).toBeCloseTo(24.44, 2);
    expect(judges.gap.largest).toBeCloseTo(33.33, 2);
    expect(judges.gap.correlation).toBeGreaterThan(0.9);
    // The first judge agreed with itself on every one of these answers.
    expect(judges.firstAgainstItself).toBe(0);
    expect(judges.arms[0]?.gap).toMatchObject({ answers: 6 });
  });

  it('say how much the second judge thought, since the model decides whether to', () => {
    // None of these scripted calls thought: each is the first judge's call made again.
    expect(judges.thinking).toEqual({
      calls: 15,
      thought: 0,
      tokens: { min: 0, median: 0, max: 0, mean: 0 },
      roomTokens: 8_000,
    });
    const some = careful.map((s, i) =>
      i < 5 && s.outcome === 'scored' ? { ...s, usage: { ...s.usage, reasoningTokens: 3_000 } } : s,
    );
    const data = input({ secondScores: some });
    const thought = summariseFollowup(data);
    expect(thought.judges?.thinking).toEqual({
      calls: 15,
      thought: 5,
      tokens: { min: 0, median: 0, max: 3_000, mean: 1_000 },
      roomTokens: 8_000,
    });
    expect(renderFollowupReport(data, thought)).toContain(
      '**How much the second judge thought:** 5 of its 15 calls thought at all; thinking tokens a call, min / median / max 0 / 0 / 3000, mean 1000, of 8000 it had room for.',
    );
  });

  it('are not there until the second judge has scored', () => {
    const waiting = summariseFollowup(input({ secondScores: [] }));
    expect(waiting.judges).toBeNull();
    expect(waiting.second).toMatchObject({ expected: 15, scored: 0, missing: 15 });
    const none = summariseFollowup(
      input({
        own: own({
          manifest: baseManifest({
            label: 'now',
            arms: [TOP],
            design: { ...record, secondJudge: null },
          }),
        }),
        secondScores: [],
      }),
    );
    expect(none.judges).toBeNull();
    expect(none.second).toBeNull();
  });
});

describe('the report', () => {
  it('says what it is made of, and gives every section', () => {
    const data = input();
    const summary = summariseFollowup(data);
    const text = renderFollowupReport(data, summary);
    expect(text).toContain('# Measurement: now');
    expect(text).toContain('- Design: `evals/measurements/now.yaml` (dddddddd)');
    expect(text).toContain(
      '- Beside it: `before` (`call:big`, `refine:w`), read from that measurement’s records; nothing of it was generated again, scored again by the first judge, or written to',
    );
    expect(text).toContain(
      '- Second judge: `careful`, 1 score(s) for each answer of `draft:w`, `refine:w`, `call:big`',
    );
    expect(text).toContain('except `call:top` at $0.2300');
    expect(text).toContain(
      'first judge $0.2240 of a $5.2500 cap; second judge $0.6000 of a $4.0000 cap',
    );
    expect(text).toContain(
      'First judge: 16 of 16 scores given (2 for each answer that is judged); 0 failed, 0 not yet given; 1 answer(s) are another answer word for word and take its scores.',
    );
    expect(text).toContain(
      'Second judge `careful`: 15 of 15 scores given (1 for each answer that is judged)',
    );
    // The headline: every arm, with its median words and what an answer cost.
    expect(text).toContain(
      '| `rewrite1:w` · text of before, first rewrites | **84.4** | 16.8 | 66.7 to 100.0 | 3 | 3 of 6 | 700 | $0.0040 | 3.0 | 0.4 |',
    );
    expect(text).toContain(
      '| `call:top` | **100.0** | 0.0 | 100.0 to 100.0 | 3 | 3 of 3 | 900 | $0.0200 | 1.0 | 0.1 |',
    );
    // The verdicts, by the question they belong to.
    expect(text).toContain(
      '| top | `call:top` | `call:big` · before | by problem, not paired | 3 | **+6.7** | 6.7 | 1.0 | inside two standard errors: not established |',
    );
    expect(text).toContain('Not yet scored on both sides: `call:top` against `call:never`.');
    expect(text).toContain('## What cannot be told apart');
    expect(text).toContain('  - `call:top` and `call:big`: Δ +6.7, standard error 6.7, 3 problems');
    // The ceiling.
    expect(text).toContain(
      '**The rubric has run out on 2 of 3 problems** (p1, p3): two or more of the leading arms score 100 % there, so a difference between them can only come from the other 1.',
    );
    expect(text).toContain('| p2 | **100.0** | 86.7 | 1 |');
    // The two judges.
    expect(text).toContain('## The two judges');
    expect(text).toContain(
      '| `refine:w` · before | **95.6** | **71.1** | 83.3 | 83.3 | 6 | -24.4 | 24.4 | 33.3 |',
    );
    expect(text).toContain(
      'Answer by answer, over 15 answers: `careful` minus the first judge is -24.4 points on average',
    );
    expect(text).toContain(
      'Every one of these comparisons has the same verdict under both judges.',
    );
    // Round by round.
    expect(text).toContain('## Round by round');
    expect(text).toContain(
      '| `draft:w` · before, starting drafts | starting draft | **62.2** | — | — | $0.0010 | 1.0 | 0.1 | 600 |',
    );
    expect(text).toContain(
      '| `refine:w` · before | final answer | **95.6** | +11.1 ± 5.9 (n 3) | not established |',
    );
    expect(text).toContain('### `refine:w` against `rewrite1:w`');
    expect(text).toContain('## Limits');
    expect(text).toContain('`rewrite1:w`: the first rewrite was scored here');
    // 5 comparisons, and the 2 between the second judge's arms three more times each.
    expect(text).toContain('- 11 comparisons are made here');
    // No screen and no thinking refine arm of its own: no such tables.
    expect(text).not.toContain('**The screen.**');
    expect(text).not.toContain('## The local screen');
  });

  it('stops after the counts while the first judge has not scored', () => {
    const data = input({ own: own({ scores: [] }), secondScores: [] });
    const text = renderFollowupReport(data, summariseFollowup(data));
    // Five first rewrites and three answers of its own, twice: the sixth takes another's scores.
    expect(text).toContain('First judge: 0 of 16 scores given');
    expect(text).toContain('No answer has been scored yet');
    expect(text).not.toContain('## Every arm');
  });

  it('says so when the judges disagree on a verdict', () => {
    // The second judge sees no difference between the refine arm and its draft.
    const flat = careful.map((s) =>
      armRef(s.arm) === 'refine:w'
        ? score(
            s.problemId,
            s.arm,
            s.run,
            1,
            1,
            s.problemId === 'p1' ? 1 : s.problemId === 'p2' ? 2 : 0,
            'careful',
          )
        : s,
    );
    const data = input({ secondScores: flat });
    const summary = summariseFollowup(data);
    const pair = summary.judges?.pairs.find((p) => armRef(p.spec.arm) === 'refine:w');
    expect(pair?.second.meanDelta).toBe(0);
    expect(renderFollowupReport(data, summary)).toContain(
      'The verdict differs between the judges for: `refine:w` against `draft:w` (ahead under the first, not established under `careful`)',
    );
  });

  it('names what the Ollama server ran, and what changed while it was measured', () => {
    const sighting = {
      at: '2026-12-13T10:00:00.000Z',
      version: '0.40.16',
      models: {
        local: {
          model: 'qwen3.6:35b-a3b-q8_0',
          digest: '0218f872e86b0000',
          sizeBytes: 38_700_000_000,
          parameterSize: '36.0B',
          quantization: 'Q8_0',
          format: 'gguf',
        },
      },
      missing: [{ alias: 'llama3.3-70b', model: 'llama3.3:70b' }],
    };
    const seen = (ollama: Manifest['ollama']): string => {
      const data = input({
        own: own({ manifest: baseManifest({ label: 'now', arms: [TOP], design: record, ollama }) }),
      });
      return renderFollowupReport(data, summariseFollowup(data));
    };
    const once = seen([sighting]);
    expect(once).toContain('- Ollama: version 0.40.16, seen 2026-12-13T10:00:00.000Z');
    expect(once).toContain(
      '  - `local`: `qwen3.6:35b-a3b-q8_0`, digest `0218f872e86b`, Q8_0, 38.7 GB',
    );
    expect(once).toContain('`llama3.3-70b` (`llama3.3:70b`); nothing was pulled');
    expect(once).not.toContain('changed while the measurement was made');
    const twice = seen([
      sighting,
      { ...sighting, version: '0.41.0', at: '2026-12-14T10:00:00.000Z' },
    ]);
    expect(twice).toContain(
      '**the server’s version or a model’s digest changed while the measurement was made**',
    );
    // Two entries with one version and the same digests are no change, whatever the times.
    const same = seen([sighting, { ...sighting, at: '2026-12-14T10:00:00.000Z' }]);
    expect(same).not.toContain('changed while the measurement was made');
    const rebuilt = seen([
      sighting,
      { ...sighting, models: { local: { ...sighting.models.local, digest: 'ffff00000000' } } },
    ]);
    expect(rebuilt).toContain('changed while the measurement was made');
    expect(seen([])).not.toContain('- Ollama:');
  });
});

describe('what the account of stage 1 adds for a design', () => {
  it('holds an answer to its arm’s own cap before it calls it over its cap', () => {
    const costing = (spentUsd: number): FollowupSummary => {
      const data = input({
        own: own({ answers: problems.map((p) => ({ ...call(p.id, TOP), spentUsd })) }),
      });
      return summariseFollowup(data);
    };
    // Over the run cap of three cents, under the arm's own 23.
    expect(costing(0.05).stageOne.overCap).toEqual([]);
    expect(costing(0.25).stageOne.overCap).toEqual(
      problems.map((p) => ({ id: `${p.id}/call-top`, note: '$0.2500 of a $0.2300 cap' })),
    );
  });

  it('gives the thinking of a call arm that thinks, and the attempts cut off for their text', () => {
    // Three answers that thought for 3,000 tokens; one of them was asked for once more
    // because its first reply's own text was past the answer's allowance (ADR-0021).
    const data = input({
      own: own({
        answers: problems.map((p, i) => ({
          ...call(p.id, TOP),
          detail: {
            ...callDetail,
            thinkingRoomTokens: 8_000,
            usage: { ...usage(0.05), outputTokens: 5_000, reasoningTokens: 3_000 },
            attempts: i === 0 ? 2 : 1,
            overlongAttempts: i === 0 ? 1 : 0,
          },
        })),
      }),
    });
    const summary = summariseFollowup(data);
    expect(summary.thinking).toEqual([
      {
        arm: TOP,
        step: 'call',
        calls: 3,
        thinkingTokens: { min: 3_000, median: 3_000, max: 3_000, mean: 3_000 },
        meanOutputTokens: 5_000,
        withoutThinking: 0,
        ownAllowance: 2_700,
        pastOwnAllowance: 1,
      },
    ]);
    const text = renderFollowupReport(data, summary);
    expect(text).toContain(
      '| `call:top` | call | 3 | 3000 / 3000 / 3000 | 3000 | 5000 | 0 | 2700 | 1 |',
    );
    expect(text).toContain('The room is for thinking: a reply whose own text');
  });

  it('gives the thinking of each step of a refine arm that thinks, and the calls that wrote into the room', () => {
    // The earlier records as a measurement of its own, with a writer that thinks: every
    // draft thought for 3,000 tokens and every critique for 2,000; no rewrite thought, and
    // the second rewrites wrote 3,300 tokens of text where their own allowance is 2,700.
    const thinks = (reasoningTokens: number, outputTokens: number) => ({
      ...usage(0.002),
      reasoningTokens,
      outputTokens,
    });
    const data: FollowupInput = {
      own: {
        manifest: baseManifest({
          label: 'alone',
          arms: [REFINE],
          design: { ...record, beside: [], secondJudge: null, versus: [] },
        }),
        drafts: before.drafts.map((d) =>
          d.outcome === 'failed'
            ? d
            : {
                ...d,
                detail: { ...d.detail, thinkingRoomTokens: 8_000, usage: thinks(3_000, 4_000) },
              },
        ),
        answers: before.answers.flatMap((a): MeasuredAnswer[] => {
          if (a.outcome !== 'answered' || a.detail.kind !== 'refine') return [];
          return [
            {
              ...a,
              detail: {
                ...a.detail,
                rounds: a.detail.rounds.map((round, i) => ({
                  critique: { ...round.critique, usage: thinks(2_000, 2_500) },
                  revision:
                    round.revision === null
                      ? null
                      : { ...round.revision, usage: thinks(0, i === 0 ? 2_000 : 3_300) },
                })),
              },
            },
          ];
        }),
        scores: [],
      },
      beside: [],
      secondScores: [],
      problems,
    };
    const summary = summariseFollowup(data);
    expect(summary.thinking).toEqual([
      {
        arm: REFINE,
        step: 'draft',
        calls: 6,
        thinkingTokens: { min: 3_000, median: 3_000, max: 3_000, mean: 3_000 },
        meanOutputTokens: 4_000,
        withoutThinking: 0,
        ownAllowance: 2_700,
        pastOwnAllowance: 0,
      },
      {
        arm: REFINE,
        step: 'critique',
        calls: 12,
        thinkingTokens: { min: 2_000, median: 2_000, max: 2_000, mean: 2_000 },
        meanOutputTokens: 2_500,
        withoutThinking: 0,
        ownAllowance: 2_000,
        pastOwnAllowance: 0,
      },
      {
        arm: REFINE,
        step: 'rewrite',
        // Six first rewrites and five second ones: run 2 on p1 kept one only.
        calls: 11,
        thinkingTokens: { min: 0, median: 0, max: 0, mean: 0 },
        meanOutputTokens: expect.closeTo((6 * 2_000 + 5 * 3_300) / 11, 6) as number,
        withoutThinking: 11,
        ownAllowance: 2_700,
        pastOwnAllowance: 5,
      },
    ]);
    const text = renderFollowupReport(data, summary);
    expect(text).toContain('| `refine:w` | rewrite | 11 | 0 / 0 / 0 | 0 | 2591 | 11 | 2700 | 5 |');
    expect(text).toContain(
      '| `refine:w` | critique | 12 | 2000 / 2000 / 2000 | 2000 | 2500 | 0 | 2000 | 0 |',
    );
  });
});

describe('the screen in the report', () => {
  const LOCAL: Arm = { kind: 'draft', alias: 'local' };
  /** A draw of the screen's model: a second, void, draw on p1 before its answer; p3 failed. */
  const drawn = (
    problemId: string,
    index: number,
    outcome: 'answered' | 'void',
    elapsedMs: number,
  ): DraftRecord => {
    const base = draft(problemId, 1);
    if (base.outcome !== 'answered') throw new Error('the fixture draft is an answer');
    const made = {
      ...base,
      alias: 'local',
      index,
      elapsedMs,
      spentUsd: 0,
      words: outcome === 'void' ? 200 : 800,
    };
    return outcome === 'void' ? { ...made, outcome: 'void', why: 'short' } : made;
  };
  const data = input({
    own: own({
      manifest: baseManifest({
        label: 'now',
        arms: [TOP, LOCAL],
        design: {
          ...record,
          runsBy: { 'draft:local': 1 },
          secondJudge: null,
          versus: [{ group: 'screen', arm: LOCAL, against: DRAFT, pairing: 'problem' }],
        },
      }),
      drafts: [
        drawn('p1', 1, 'void', 120_000),
        drawn('p1', 2, 'answered', 60_000),
        drawn('p2', 1, 'answered', 90_000),
        {
          problemId: 'p3',
          alias: 'local',
          run: 1,
          index: 1,
          at: AT,
          commit: 'abc1234',
          spentUsd: 0,
          tries: 2,
          outcome: 'failed',
          why: 'network: ECONNREFUSED',
        },
      ],
      scores: [
        ...problems.flatMap((p) => twice(p.id, TOP, 1, 3, 3)),
        ...twice('p1', LOCAL, 1, 1, 1),
        ...twice('p2', LOCAL, 1, 2, 2),
      ],
    }),
    secondScores: [],
  });
  const summary = summariseFollowup(data);

  it('counts every draw in a model’s minutes, and lists the draws that failed', () => {
    expect(summary.screen).toHaveLength(1);
    expect(summary.screen[0]).toMatchObject({
      alias: 'local',
      answered: 2,
      // Three draws took four and a half minutes for two answers.
      minutesPerAnswer: 2.25,
      secondsPerDraw: 90,
      longestDrawSeconds: 120,
      failures: [{ id: 'p3/local run 1 draw 1', note: 'network: ECONNREFUSED (tried 2 times)' }],
    });
    expect(summary.screen[0]?.pool).toMatchObject({
      runs: 3,
      wanted: 1,
      drawn: 3,
      answered: 2,
      void: 1,
      failed: 1,
      start: { first: 1, later: 1, none: 0, unknown: 1 },
    });
    const text = renderFollowupReport(data, summary);
    expect(text).toContain(
      '| `draft:local` | 2 of 3 | 3 | 1 | 1 | 0 | 1 | 1 | 800 / 800 / 800 | 2.3 | 90 | 120 |',
    );
    expect(text).toContain('**Draws of the screen that failed**');
    expect(text).toContain('- `p3/local run 1 draw 1`: network: ECONNREFUSED (tried 2 times)');
  });

  it('sets a screen arm beside the arms the design names, without ranking it', () => {
    const row = rowOf(summary, 'draft:local');
    expect(row).toMatchObject({ origin: 'screen', own: true, runs: 1 });
    // p1 (3 + 2) / 15 = 33.3, p2 66.7; the draft arm beside has 53.3 and 66.7 there.
    expect(row.summary.overProblems.n).toBe(2);
    expect(row.summary.overProblems.mean).toBeCloseTo(50, 6);
    const text = renderFollowupReport(data, summary);
    expect(text).toContain('## The local screen');
    expect(text).toContain('It does not rank models whose means are close');
    expect(text).toContain(
      '| `draft:local` | **50.0** | 23.6 | 2 | 3 | 1 | 800 | 2.3 | 50.0 | 50.0 | -10.0 ± 10.0 (n 2), not established |',
    );
    expect(text).toContain(
      '- `draft:w` · before, starting drafts: mean 62.2, correctness 50.0, other criteria 66.7, median 600 words; 2 run(s) per problem.',
    );
  });
});

describe('the files for a human to read', () => {
  it('are there for a refine arm of its own: draft, findings, first rewrite, final answer', () => {
    // The same records as one measurement of its own: the refine arm is then its own arm.
    const alone: FollowupInput = {
      own: {
        ...before,
        manifest: baseManifest({
          label: 'alone',
          design: {
            ...record,
            beside: [],
            secondJudge: null,
            versus: [{ group: 'main', arm: REFINE, against: DRAFT, pairing: 'run' }],
          },
        }),
        scores: [...before.scores, ...own().scores.filter((s) => armRef(s.arm) === 'rewrite1:w')],
      },
      beside: [],
      secondScores: [],
      problems,
    };
    const summary = summariseFollowup(alone);
    expect(summary.rows.map((r) => `${armRef(r.arm)} ${r.origin}`)).toEqual([
      'draft:w draft',
      'call:big made',
      'rewrite1:w rewrite1',
      'refine:w made',
    ]);
    const checks = followupSpotChecks(alone, summary);
    // p1 +46.7 is the widest lead, p2 +20 the smallest and the closest.
    expect(checks.map((c) => `${c.name}: ${c.why}`)).toEqual([
      'refine-w--p1: its widest lead',
      'refine-w--p2: its widest deficit',
    ]);
    const p2 = checks[1]?.markdown ?? '';
    expect(p2).toContain('# refine:w on p2: its widest deficit over its starting draft');
    expect(p2).toContain('Statement of p2.');
    expect(p2).toContain('## The starting draft, `draft:w`');
    expect(p2).toContain('Draft of run 1 on p2.');
    expect(p2).toContain('## Critique 1');
    expect(p2).toContain('- **major**, the plan: no owner *Fix:* name one');
    expect(p2).toContain('## The first rewrite');
    expect(p2).toContain('First rewrite of run 1 on p2.');
    expect(p2).toContain('## Rewrite 2: the final answer');
    expect(p2).toContain('Second rewrite of run 1 on p2.');
    // Each text with the scores it was given: 66.7 for the draft and the first rewrite, 86.7 at the end.
    expect(p2.match(/\*\*Score 1: 66\.7 %\.\*\*/g)).toHaveLength(2);
    expect(p2).toContain('**Score 1: 86.7 %.** A note.');
    expect(p2).toContain('- correctness: 2 of 3. correctness reason.');
  });

  it('are none for a measurement with no refine arm and no screen of its own', () => {
    const data = input();
    expect(followupSpotChecks(data, summariseFollowup(data))).toEqual([]);
  });
});
