import { zeroUsage } from '@team/core';
import { describe, expect, it } from 'vitest';

import type {
  Arm,
  DraftRecord,
  DraftUse,
  Finding,
  Manifest,
  MeasuredAnswer,
  ScoreRecord,
} from './measure-store';
import type { Problem } from './problems';
import { weightedPercent } from './scoring';
import {
  pointsPercent,
  renderStrategiesReport,
  strategySpotChecks,
  summariseStrategies,
  verdictOf,
  withDerived,
  type StrategiesInput,
} from './strategies-report';

const SAMPLE: Arm = { kind: 'sample', alias: 'w', merger: 'w' };
const REFINE: Arm = { kind: 'refine', writer: 'w', critic: 'c' };
const DRAFT: Arm = { kind: 'draft', alias: 'w' };
const CALL_W: Arm = { kind: 'call', alias: 'w' };
const CALL_C: Arm = { kind: 'call', alias: 'c' };
const SWARM: Arm = { kind: 'swarm', profile: 'cheap' };

// One problem of the development set and two that are not; `beta` has no `correctness`.
const rubric = (second: string): Problem['rubric'] => [
  { id: 'coverage', weight: 3, criterion: 'Covers', scale: '0 to 3' },
  { id: second, weight: second === 'correctness' ? 2 : 1, criterion: second, scale: '0 to 3' },
];
const problems: Problem[] = [
  ['api-rate-limiting', 'correctness'],
  ['beta', 'clarity'],
  ['gamma', 'correctness'],
].map(([id, second]) => ({
  id: id ?? '',
  title: id ?? '',
  domain: 'test',
  constraints: [],
  successCriteria: [],
  rubric: rubric(second ?? ''),
  statement: `Statement of ${id ?? ''}.`,
}));
const PROBLEM_IDS = problems.map((p) => p.id);

const manifest = (overrides: Partial<Manifest> = {}): Manifest => ({
  label: 'strategies',
  createdAt: '2026-12-13T00:00:00.000Z',
  commit: 'abc1234',
  profile: 'cheap',
  arms: [SAMPLE, REFINE],
  runs: 2,
  scoresPerAnswer: 2,
  problemIds: PROBLEM_IDS,
  wordBudget: 900,
  runCapUsd: 0.03,
  comparisons: [],
  beside: 'closing',
  prompts: {
    merger: { version: 1, sha256: 'a'.repeat(64) },
    critic: { version: 2, sha256: 'b'.repeat(64) },
    reviser: { version: 1, sha256: 'c'.repeat(64) },
  },
  references: { 'sample:w': ['w'], 'refine:w+c': ['w', 'c'] },
  design: null,
  ollama: [],
  models: {
    'sample:w': 'three calls of `w`, merged',
    'refine:w+c': 'one call of `w`, critiqued by `c`',
  },
  caps: { generateUsd: 1.5, scoreUsd: 5.25 },
  fake: false,
  ...overrides,
});

const base = (problemId: string, arm: Arm, run: number) => ({
  problemId,
  arm,
  run,
  at: '2026-12-13T00:00:00.000Z',
  commit: 'abc1234',
  tries: 1,
});

const callDetail = (attempts = 1) => ({
  kind: 'call' as const,
  modelId: 'w-model',
  maxOutputTokens: 2_700,
  usage: zeroUsage(),
  latencyMs: 30_000,
  attempts,
  truncated: false,
  thinkingRoomTokens: 0,
  overlongAttempts: 0,
});

const draft = (
  problemId: string,
  run: number,
  index: number,
  outcome: DraftRecord['outcome'] = 'answered',
): DraftRecord => {
  const common = {
    problemId,
    alias: 'w',
    run,
    index,
    at: '2026-12-13T00:00:00.000Z',
    commit: 'abc1234',
    tries: 1,
  };
  if (outcome === 'failed') return { ...common, outcome, spentUsd: 0.0005, why: 'overloaded' };
  const made = {
    ...common,
    spentUsd: 0.001,
    elapsedMs: 0,
    text: `Draft ${String(index)} of run ${String(run)} on ${problemId}.`,
    words: outcome === 'void' ? 200 : 600,
    wordBudget: 900,
    detail: callDetail(outcome === 'void' ? 2 : 1),
  };
  return outcome === 'void' ? { ...made, outcome, why: 'short' } : { ...made, outcome };
};

const use = (index: number, outcome: DraftUse['outcome'] = 'answered'): DraftUse => ({
  index,
  outcome,
  words: outcome === 'void' ? 200 : 600,
  costUsd: 0.001,
  latencyMs: 30_000,
  calls: 1,
});

const step = (truncated = false) => ({
  modelId: 'w-model',
  usage: zeroUsage(),
  latencyMs: 30_000,
  attempts: 1,
  truncated,
  words: 700,
  costUsd: 0.001,
});

const PROMPT = { version: 1, sha256: 'a'.repeat(64) };

/** A merged answer; `named` when its first merge named its drafts and was asked for once more. */
const sampled = (
  problemId: string,
  run: number,
  drafts: DraftUse[] = [use(1), use(2), use(3)],
  over: { truncated?: boolean; named?: { kept: boolean; still: string[] } } = {},
): MeasuredAnswer => {
  const calls = drafts.length + (over.named === undefined ? 1 : 2);
  return {
    ...base(problemId, SAMPLE, run),
    outcome: 'answered',
    spentUsd: 0.001,
    text: `The merged answer on ${problemId}, run ${String(run)}.`,
    words: 700,
    wordBudget: 900,
    detail: {
      kind: 'sample',
      drafts,
      merged: drafts.filter((d) => d.outcome === 'answered').length,
      merge: step(over.truncated),
      again:
        over.named === undefined
          ? null
          : {
              sentences: ['Draft 2 is right.'],
              step: step(),
              kept: over.named.kept,
              discarded: 'The merge that was not kept.',
            },
      naming: over.named?.still ?? [],
      calls,
      costUsd: 0.001 * calls,
      elapsedMs: 30_000 * calls,
      prompt: PROMPT,
    },
  };
};

const found = (severity: Finding['severity'], n: number): Finding => ({
  where: `place ${String(n)}`,
  problem: `problem ${String(n)}`,
  severity,
  fix: `fix ${String(n)}`,
});

const critique = (severities: Finding['severity'][]) => ({
  modelId: 'c-model',
  usage: zeroUsage(),
  latencyMs: 10_000,
  attempts: 1,
  costUsd: 0.0005,
  findings: severities.map((s, i) => found(s, i + 1)),
  dropped: 0,
  salvaged: false,
  failed: false,
});

/**
 * A refine answer from its critiques: a critique with a blocking or major finding is
 * followed by a rewrite. Stopped on `rewrite_cut_off`, its last rewrite used its whole
 * allowance and was not kept.
 */
const refined = (
  problemId: string,
  run: number,
  critiques: Finding['severity'][][],
  stopped: 'clean' | 'rounds' | 'rewrite_cut_off',
  over: { drafts?: DraftUse[]; costUsd?: number } = {},
): MeasuredAnswer => {
  const rounds = critiques.map((severities, i) => {
    const cutOff = stopped === 'rewrite_cut_off' && i === critiques.length - 1;
    return {
      critique: critique(severities),
      revision: severities.some((s) => s !== 'minor')
        ? {
            ...step(cutOff),
            words: cutOff ? 1_900 : 650,
            text: `Rewritten on ${problemId}.`,
            kept: !cutOff,
          }
        : null,
    };
  });
  const made = rounds.filter((r) => r.revision !== null).length;
  const revisions = rounds.filter((r) => r.revision?.kept === true).length;
  return {
    ...base(problemId, REFINE, run),
    outcome: 'answered',
    spentUsd: 0.002,
    text:
      revisions === 0
        ? `Draft 1 of run ${String(run)} on ${problemId}.`
        : `Rewritten on ${problemId}.`,
    words: revisions === 0 ? 600 : 650,
    wordBudget: 900,
    detail: {
      kind: 'refine',
      drafts: over.drafts ?? [use(1)],
      rounds,
      revisions,
      stopped,
      calls: 1 + rounds.length + made,
      costUsd: over.costUsd ?? 0.003,
      elapsedMs: 60_000,
      prompts: { critic: PROMPT, reviser: PROMPT },
    },
  };
};

/** Both scores of an answer, each as [coverage, the problem's second criterion], 0 to 3. */
const scored = (
  problemId: string,
  arm: Arm,
  run: number,
  ...given: [number, number][]
): ScoreRecord[] => {
  const problem = problems.find((p) => p.id === problemId);
  if (problem === undefined) throw new Error(problemId);
  const second = problem.rubric[1]?.id ?? '';
  return given.map(([coverage, other], i): ScoreRecord => {
    const scores = {
      coverage: { reason: `Coverage ${String(i + 1)}.`, score: coverage },
      [second]: { reason: `Second ${String(i + 1)}.`, score: other },
    };
    return {
      problemId,
      arm,
      run,
      score: i + 1,
      at: '2026-12-13T02:00:00.000Z',
      judgeModelId: 'claude-sonnet-5-5',
      judge: null,
      spentUsd: 0.014,
      tries: 1,
      outcome: 'scored',
      percent: weightedPercent(problem.rubric, scores),
      scores,
      note: `Note ${String(i + 1)}.`,
      usage: zeroUsage(),
    };
  });
};

// The fixture. With the weights 3 and 2 (3 and 1 on beta), the pairs come to:
//   api, gamma: (3,3) 100  (2,3) 80  (1,3) 60  (3,0) 60  (2,0) 40
//   beta:       (3,3) 100  (2,3) 75  (3,0) 75  (2,0) 50
//
//                      draft:w         sample:w        refine:w+c
//   api    run 1       80, 80          100, 100        unchanged (takes 80, 80)
//          run 2       60, 80 (d2)     80, 80          100, 100
//   beta   run 1       75, 75          75, 100         100, 100
//          run 2       50, 50          void            unchanged (takes 50, 50)
//   gamma  run 1       60, 60          40, 40          100, 100
//          run 2       draft 1 failed  failed          not made
//
// Run 2 on api drew four times: its first draw is void. The sample answer on api run 1
// named its drafts and its second answer was kept; the one on gamma still names them. The
// refine answer on beta run 2 is unchanged because its one rewrite was cut off.
const drafts = (): DraftRecord[] => [
  draft('api-rate-limiting', 1, 1),
  draft('api-rate-limiting', 2, 1, 'void'),
  draft('api-rate-limiting', 2, 2),
  draft('api-rate-limiting', 2, 3),
  draft('api-rate-limiting', 2, 4),
  draft('beta', 1, 1),
  draft('beta', 2, 1),
  draft('gamma', 1, 1),
  draft('gamma', 2, 1, 'failed'),
];

const answers = (): MeasuredAnswer[] => [
  sampled('api-rate-limiting', 1, undefined, { named: { kept: true, still: [] } }),
  sampled('api-rate-limiting', 2, [use(1, 'void'), use(2), use(3), use(4)], { truncated: true }),
  sampled('beta', 1),
  {
    ...base('beta', SAMPLE, 2),
    outcome: 'void',
    spentUsd: 0,
    why: '1 of 8 draws are not void: nothing to merge',
    text: null,
    words: 0,
    wordBudget: 900,
    detail: {
      kind: 'sample',
      drafts: [use(1), ...[2, 3, 4, 5, 6, 7, 8].map((index) => use(index, 'void'))],
      merged: 0,
      merge: null,
      again: null,
      naming: [],
      calls: 8,
      costUsd: 0.008,
      elapsedMs: 240_000,
      prompt: PROMPT,
    },
  },
  sampled('gamma', 1, undefined, {
    named: { kept: false, still: ['Draft 2 is right.', 'Both drafts agree | on the order.'] },
  }),
  { ...base('gamma', SAMPLE, 2), outcome: 'failed', spentUsd: 0, why: 'draft 1: overloaded' },
  refined('api-rate-limiting', 1, [['minor']], 'clean'),
  refined('api-rate-limiting', 2, [['blocking', 'minor'], []], 'clean', {
    drafts: [use(1, 'void'), use(2)],
  }),
  refined('beta', 1, [['major', 'major'], ['blocking']], 'rounds', { costUsd: 0.031 }),
  refined('beta', 2, [['major']], 'rewrite_cut_off'),
  refined('gamma', 1, [['major'], ['minor']], 'clean'),
];

const scores = (): ScoreRecord[] => [
  ...scored('api-rate-limiting', DRAFT, 1, [2, 3], [2, 3]),
  ...scored('api-rate-limiting', DRAFT, 2, [1, 3], [2, 3]),
  ...scored('beta', DRAFT, 1, [2, 3], [2, 3]),
  ...scored('beta', DRAFT, 2, [2, 0], [2, 0]),
  ...scored('gamma', DRAFT, 1, [3, 0], [3, 0]),
  ...scored('api-rate-limiting', SAMPLE, 1, [3, 3], [3, 3]),
  ...scored('api-rate-limiting', SAMPLE, 2, [2, 3], [2, 3]),
  ...scored('beta', SAMPLE, 1, [2, 3], [3, 3]),
  ...scored('gamma', SAMPLE, 1, [2, 0], [2, 0]),
  ...scored('api-rate-limiting', REFINE, 2, [3, 3], [3, 3]),
  ...scored('beta', REFINE, 1, [3, 3], [3, 3]),
  ...scored('gamma', REFINE, 1, [3, 3], [3, 3]),
];

// The earlier measurement: one call of each model and one run of the swarm `w` writes for.
//   call:w   api 60, 60   beta 75, 75    gamma void
//   call:c   api 100      beta 100       gamma 80
//   swarm    api 80       beta 50        gamma 60
const besideManifest = manifest({
  label: 'closing',
  arms: [CALL_W, CALL_C, SWARM],
  runs: 1,
  runCapUsd: 0.05,
  comparisons: [{ swarm: SWARM, call: CALL_W }],
  beside: null,
  prompts: null,
  references: {},
  models: {},
});

const called = (problemId: string, arm: Arm): MeasuredAnswer => ({
  ...base(problemId, arm, 1),
  outcome: 'answered',
  spentUsd: 0.001,
  text: `The call's answer on ${problemId}.`,
  words: 800,
  wordBudget: 900,
  detail: callDetail(),
});

const swarmed = (problemId: string): MeasuredAnswer => ({
  ...base(problemId, SWARM, 1),
  outcome: 'answered',
  spentUsd: 0.018,
  text: `The swarm's answer on ${problemId}.`,
  words: 700,
  wordBudget: 900,
  detail: {
    kind: 'swarm',
    runId: 'run',
    rounds: 12,
    status: 'completed',
    reason: 'budget_rounds',
    entries: 60,
    elapsedMs: 300_000,
    usage: zeroUsage(),
    confidence: 0.6,
    stage: 'final',
    writeUp: null,
    writeUpFailure: null,
    critiques: { raised: 20, resolved: 8 },
    calls: { made: 24, rejected: 0 },
  },
});

const beside = () => ({
  manifest: besideManifest,
  answers: [
    called('api-rate-limiting', CALL_W),
    called('beta', CALL_W),
    {
      ...base('gamma', CALL_W, 1),
      outcome: 'void' as const,
      spentUsd: 0.002,
      why: 'short',
      text: 'Short.',
      words: 1,
      wordBudget: 900,
      detail: callDetail(2),
    },
    ...PROBLEM_IDS.map((id) => called(id, CALL_C)),
    ...PROBLEM_IDS.map(swarmed),
  ],
  scores: [
    ...scored('api-rate-limiting', CALL_W, 1, [1, 3], [1, 3]),
    ...scored('beta', CALL_W, 1, [2, 3], [2, 3]),
    ...scored('api-rate-limiting', CALL_C, 1, [3, 3], [3, 3]),
    ...scored('beta', CALL_C, 1, [3, 3], [3, 3]),
    ...scored('gamma', CALL_C, 1, [2, 3], [2, 3]),
    ...scored('api-rate-limiting', SWARM, 1, [2, 3], [2, 3]),
    ...scored('beta', SWARM, 1, [2, 0], [2, 0]),
    ...scored('gamma', SWARM, 1, [3, 0], [3, 0]),
  ],
});

const input = (overrides: Partial<StrategiesInput> = {}): StrategiesInput => ({
  manifest: manifest(),
  answers: answers(),
  scores: scores(),
  drafts: drafts(),
  problems,
  beside: beside(),
  ...overrides,
});

const name = (arm: Arm): string =>
  arm.kind === 'call' || arm.kind === 'draft'
    ? `${arm.kind}:${arm.alias}`
    : arm.kind === 'swarm'
      ? 'swarm'
      : arm.kind;

describe('the arithmetic', () => {
  it('calls a difference established only outside two standard errors', () => {
    expect(verdictOf(5, 2)).toBe('ahead');
    expect(verdictOf(-5, 2)).toBe('behind');
    expect(verdictOf(4, 2)).toBe('inside');
    expect(verdictOf(-3.9, 2)).toBe('inside');
    expect(verdictOf(0, 0)).toBe('inside');
    expect(verdictOf(1, 0)).toBe('ahead');
    expect(verdictOf(null, 2)).toBe('unknown');
    expect(verdictOf(3, null)).toBe('unknown');
  });

  it('takes the share of the points available on a set of criteria', () => {
    const [coverage, correctness] = problems[0]?.rubric ?? [];
    if (coverage === undefined || correctness === undefined) throw new Error('rubric');
    const given = { coverage: { reason: '', score: 2 }, correctness: { reason: '', score: 3 } };
    expect(pointsPercent([correctness], given)).toBe(100);
    expect(pointsPercent([coverage], given)).toBeCloseTo(66.6667, 4);
    expect(pointsPercent([coverage, correctness], given)).toBe(80);
    expect(pointsPercent([], given)).toBeNull();
  });
});

describe('withDerived', () => {
  const whole = withDerived(input());

  it('puts the draft arm before the others, with its answers from the pool', () => {
    expect(whole.manifest.arms).toEqual([DRAFT, SAMPLE, REFINE]);
    const derived = whole.answers.filter((a) => a.arm.kind === 'draft');
    expect(derived.map((a) => [a.problemId, a.run, a.outcome])).toEqual([
      ['api-rate-limiting', 1, 'answered'],
      ['api-rate-limiting', 2, 'answered'],
      ['beta', 1, 'answered'],
      ['beta', 2, 'answered'],
      ['gamma', 1, 'answered'],
    ]);
    // Run 2 on api starts from its second draft: the first is void.
    expect(derived[1]).toMatchObject({ text: 'Draft 2 of run 2 on api-rate-limiting.' });
  });

  it('gives an unchanged refine answer its draft’s scores, at no cost', () => {
    const taken = whole.scores.filter(
      (s) => s.arm.kind === 'refine' && s.problemId === 'api-rate-limiting' && s.run === 1,
    );
    expect(taken.map((s) => [s.score, s.outcome === 'scored' && s.percent, s.spentUsd])).toEqual([
      [1, 80, 0],
      [2, 80, 0],
    ]);
    expect(whole.scores).toHaveLength(scores().length + 4);
  });
});

describe('summariseStrategies', () => {
  const summary = summariseStrategies(input());
  const row = (arm: Arm) => summary.rows.find((r) => name(r.arm) === name(arm));
  const versus = (arm: Arm, against: Arm) =>
    summary.versus.find((v) => name(v.arm) === name(arm) && name(v.against) === name(against));

  it('lists the earlier arms, then the draft arm, then its own', () => {
    expect(summary.rows.map((r) => [name(r.arm), r.from])).toEqual([
      ['call:w', 'beside'],
      ['call:c', 'beside'],
      ['swarm', 'beside'],
      ['draft:w', 'draft'],
      ['sample', 'own'],
      ['refine', 'own'],
    ]);
    expect(row(DRAFT)?.summary.cells.map((c) => c.mean)).toEqual([75, 62.5, 60]);
    expect(row(SAMPLE)?.summary.cells.map((c) => c.mean)).toEqual([90, 87.5, 40]);
    // The unchanged answers count with their draft's scores: (80 + 100) / 2 and (100 + 50) / 2.
    expect(row(REFINE)?.summary.cells.map((c) => c.mean)).toEqual([90, 75, 100]);
    expect(row(REFINE)?.summary.overProblems.mean).toBeCloseTo(265 / 3, 10);
    expect(row(CALL_W)?.summary.cells.map((c) => c.mean)).toEqual([60, 75, null]);
  });

  it('counts what one answer took, drafts included', () => {
    // Calls, each $0.001 and half a minute: 5 (three draws, the merge, the merge again),
    // 5 (four draws and the merge), 4, 8 (the void one: eight draws) and 5.
    expect(row(SAMPLE)?.perAnswer.answers).toBe(5);
    expect(row(SAMPLE)?.perAnswer.costUsd).toBeCloseTo(0.0054, 10);
    expect(row(SAMPLE)?.perAnswer.calls).toBeCloseTo(5.4, 10);
    expect(row(SAMPLE)?.perAnswer.minutes).toBeCloseTo(2.7, 10);
    // Refine: calls are 2, 4, 5, 3 (the rewrite that was not kept is still a call) and 4.
    expect(row(REFINE)?.perAnswer.calls).toBeCloseTo(18 / 5, 10);
    expect(row(REFINE)?.perAnswer.costUsd).toBeCloseTo((4 * 0.003 + 0.031) / 5, 10);
    // A draft is one call, a swarm run its couple of dozen.
    expect(row(DRAFT)?.perAnswer).toMatchObject({ answers: 5, calls: 1, minutes: 0.5 });
    expect(row(DRAFT)?.perAnswer.costUsd).toBeCloseTo(0.001, 10);
    expect(row(SWARM)?.perAnswer).toMatchObject({ answers: 3, calls: 24, minutes: 5 });
    // The void call is counted with its two attempts.
    expect(row(CALL_W)?.perAnswer.calls).toBeCloseTo(4 / 3, 10);
  });

  it('sets correctness beside the other criteria, on the problems that have it', () => {
    // Draft: api (100, mean of 66.7 and 50) and gamma (0, 100).
    expect(row(DRAFT)?.criteria.problems).toBe(2);
    expect(row(DRAFT)?.criteria.correctness).toBe(50);
    expect(row(DRAFT)?.criteria.others).toBeCloseTo((58.3333 + 100) / 2, 3);
    expect(row(SAMPLE)?.criteria.correctness).toBe(50);
    expect(row(SAMPLE)?.criteria.others).toBeCloseTo(75, 10);
    expect(row(REFINE)?.criteria.correctness).toBe(100);
    expect(row(REFINE)?.criteria.others).toBeCloseTo((83.3333 + 100) / 2, 3);
    // The earlier call is void on gamma: one problem is left.
    expect(row(CALL_W)?.criteria).toMatchObject({ problems: 1, correctness: 100 });
    expect(row(CALL_W)?.criteria.others).toBeCloseTo(33.3333, 4);
  });

  it('compares each arm with the draft of the same run, run by run', () => {
    const sample = versus(SAMPLE, DRAFT);
    expect(sample).toMatchObject({ group: 'same_run', pairing: 'run', n: 3 });
    expect(sample?.rows).toEqual([
      {
        problemId: 'api-rate-limiting',
        armRuns: [100, 80],
        arm: 90,
        againstRuns: [80, 70],
        against: 75,
        delta: 15,
      },
      // Run 2 of the sample arm is void: only run 1 is paired, and the draft's run 2 stays out.
      {
        problemId: 'beta',
        armRuns: [87.5],
        arm: 87.5,
        againstRuns: [75],
        against: 75,
        delta: 12.5,
      },
      { problemId: 'gamma', armRuns: [40], arm: 40, againstRuns: [60], against: 60, delta: -20 },
    ]);
    expect(sample?.meanDelta).toBeCloseTo(2.5, 10);
    expect(sample?.sdDelta).toBeCloseTo(19.5256, 4);
    expect(sample?.seDelta).toBeCloseTo(11.2731, 4);
    expect(sample).toMatchObject({ ahead: 2, behind: 1, level: 0, verdict: 'inside' });

    // Refine: an unchanged answer differs from its draft by exactly zero.
    const refine = versus(REFINE, DRAFT);
    expect(refine?.rows.map((r) => r.delta)).toEqual([15, 12.5, 40]);
    expect(refine?.rows[1]).toMatchObject({ armRuns: [100, 50], againstRuns: [75, 50] });
    expect(refine?.meanDelta).toBeCloseTo(22.5, 10);
    expect(refine?.seDelta).toBeCloseTo(8.7797, 4);
    expect(refine?.verdict).toBe('ahead');
  });

  it('compares each arm with the earlier call of every model it uses, and with the swarm', () => {
    expect(summary.versus.map((v) => `${name(v.arm)}/${name(v.against)}/${v.group}`)).toEqual([
      'sample/draft:w/same_run',
      'refine/draft:w/same_run',
      'sample/call:w/beside_call',
      'refine/call:w/beside_call',
      'refine/call:c/beside_call',
      'draft:w/call:w/beside_call',
      'sample/swarm/beside_swarm',
      'refine/swarm/beside_swarm',
      'draft:w/swarm/beside_swarm',
    ]);
    // The earlier call is void on gamma: two problems, 30 and 12.5.
    const sample = versus(SAMPLE, CALL_W);
    expect(sample).toMatchObject({ pairing: 'problem', n: 2, verdict: 'ahead' });
    expect(sample?.meanDelta).toBeCloseTo(21.25, 10);
    expect(sample?.seDelta).toBeCloseTo(8.75, 10);
    expect(sample?.rows[2]).toMatchObject({ arm: 40, against: null, delta: null });
    // Against its critic's call: −10, −25 and +20.
    const critic = versus(REFINE, CALL_C);
    expect(critic?.meanDelta).toBeCloseTo(-5, 10);
    expect(critic?.seDelta).toBeCloseTo(13.2288, 4);
    expect(critic).toMatchObject({ n: 3, ahead: 1, behind: 2, verdict: 'inside' });
    // Against the swarm its writer writes for: 10, 25 and 40.
    const swarm = versus(REFINE, SWARM);
    expect(swarm?.meanDelta).toBeCloseTo(25, 10);
    expect(swarm?.seDelta).toBeCloseTo(8.6603, 4);
    expect(swarm?.verdict).toBe('ahead');
    // The pool against the earlier call of the same model: 15 and −12.5.
    expect(versus(DRAFT, CALL_W)?.meanDelta).toBeCloseTo(1.25, 10);
    expect(versus(DRAFT, SWARM)).toMatchObject({ n: 3, ahead: 1, behind: 1, level: 1 });
  });

  it('accounts for the pool and for what each strategy did', () => {
    expect(summary.pools).toEqual([
      {
        alias: 'w',
        runs: 6,
        // A sample arm merges this model's drafts: a run wants three.
        wanted: 3,
        // Eight draws, one of them void; the failed one is no draw yet.
        drawn: 8,
        answered: 7,
        void: 1,
        failed: 1,
        retried: 1,
        costUsd: expect.closeTo(0.0085, 10) as number,
        words: { min: 600, median: 600, max: 600 },
        // Run 2 on api drew four times; it alone has its three.
        drewAgain: 1,
        short: 5,
        start: { first: 4, later: 1, none: 0, unknown: 1 },
      },
    ]);
    expect(summary.samples).toEqual([
      {
        arm: SAMPLE,
        answers: 5,
        draws: 21,
        draftsVoid: 8,
        mergedThree: 4,
        mergedTwo: 0,
        notMerged: 1,
        mergeRetried: 0,
        mergeTruncated: 1,
        askedAgain: 2,
        secondKept: 1,
        naming: [
          {
            id: 'gamma/sample-w--r1',
            note: '“Draft 2 is right.” “Both drafts agree | on the order.”',
          },
        ],
      },
    ]);
    expect(summary.refines).toEqual([
      {
        arm: REFINE,
        answers: 5,
        rounds: [
          {
            round: 1,
            critiques: 5,
            blocking: 1,
            major: 4,
            minor: 2,
            dropped: 0,
            salvaged: 0,
            unreadable: 0,
            rewrites: 4,
          },
          {
            round: 2,
            critiques: 3,
            blocking: 1,
            major: 0,
            minor: 1,
            dropped: 0,
            salvaged: 0,
            unreadable: 0,
            rewrites: 1,
          },
        ],
        stopped: { clean: 3, rounds: 1, rewrite_cut_off: 1 },
        cleanAtFirst: 1,
        cleanAtSecond: 2,
        // Two answers are their draft: one had no rewrite, the other's was not kept.
        unchanged: 2,
        startedLater: 1,
        // Five rewrites: three of a 600-word draft and one of a 650-word rewrite, each 650
        // words, and the one that was cut off, 1,900 words of a 600-word draft.
        rewrites: {
          made: 5,
          kept: 4,
          void: 0,
          cutOff: 1,
          share: {
            min: 100,
            median: expect.closeTo(108.3333, 3) as number,
            max: expect.closeTo(316.6667, 3) as number,
          },
        },
        notKept: [
          {
            id: 'beta/refine-w_c--r2',
            note: 'rewrite 1 was cut off at its allowance (1900 words): the starting draft stands',
          },
        ],
      },
    ]);
    expect(summary.thinking).toEqual([]);
  });

  it('counts its own answers and the judge calls, not the scores an answer took over', () => {
    expect(summary.answers).toEqual({ expected: 12, answered: 9, void: 1, failed: 1, missing: 1 });
    // Five drafts, four merged answers and three rewritten ones are judged, twice each.
    expect(summary.scores).toEqual({ expected: 24, scored: 24, failed: 0, missing: 0, taken: 2 });
    expect(summary.spent.answersUsd).toBeCloseTo(4 * 0.001 + 5 * 0.002, 10);
    expect(summary.spent.draftsUsd).toBeCloseTo(0.0085, 10);
    expect(summary.spent.scoreUsd).toBeCloseTo(24 * 0.014, 10);
  });

  it('flags what a reader has to know', () => {
    expect(summary.overCap).toEqual([
      { id: 'beta/refine-w_c--r1', note: '$0.0310 of a $0.0300 cap' },
    ]);
    expect(summary.truncated).toEqual(['api-rate-limiting/sample-w--r2']);
    expect(summary.differences).toEqual(['cap on one answer: $0.0300 here, $0.0500 in `closing`']);
    expect(summary.own.voids.map((v) => v.id)).toEqual(['beta/sample-w--r2']);
    expect(summary.voids).toEqual([{ arm: SAMPLE, problemId: 'beta', void: 1, of: 2 }]);
    expect(summary.own.failures.map((f) => f.id)).toEqual(['gamma/sample-w--r2']);
  });

  it('stands alone when there is no earlier measurement', () => {
    const alone = summariseStrategies(
      input({ manifest: manifest({ beside: null }), beside: null }),
    );
    expect(alone.rows.map((r) => r.from)).toEqual(['draft', 'own', 'own']);
    expect(alone.versus.map((v) => v.group)).toEqual(['same_run', 'same_run']);
    expect(alone.differences).toEqual([]);
  });
});

describe('renderStrategiesReport', () => {
  it('is the account of stage 1 while nothing is scored', () => {
    const data = input({ scores: [] });
    const text = renderStrategiesReport(data, summariseStrategies(data));
    expect(text).toContain('# Measurement: strategies');
    expect(text).toContain('- Derived, not asked for: `draft:w`');
    expect(text).toContain(
      '- Beside it: the arms of `closing` (`call:w`, `call:c`, `swarm:cheap`)',
    );
    expect(text).toContain('**Not alike:** cap on one answer: $0.0300 here, $0.0500 in `closing`');
    expect(text).toContain(
      '- Prompts: `merger.md` version 1 (aaaaaaaa), `critic.md` version 2 (bbbbbbbb), `reviser.md` version 1 (cccccccc)',
    );
    expect(text).toContain(
      '- Spent: answers $0.0225 of a $1.5000 cap ($0.0085 of it on drafts, each paid for once)',
    );
    expect(text).toContain('9 of 12 answers made; 1 void, 1 failed, 1 not yet made.');
    expect(text).toContain('| `sample:w` | 6 | 4 | 1 | 1 | 0 | $0.0040 | 700 / 700 / 700 |');
    // The pool: draws, void among them, and the runs that drew again.
    expect(text).toContain(
      '| `w` | 6 | 8 | 7 | 1 | 13 | 1 | 1 | $0.0085 | 600 / 600 / 600 | 1 | 5 | 4 | 1 | 0 | 1 |',
    );
    expect(text).toContain('| `sample:w` | 5 | 21 | 8 | 4 | 0 | 1 | 0 | 1 | 2 | 1 | 1 |');
    expect(text).toContain('**Merged answers that name their drafts**');
    expect(text).toContain(
      '- `gamma/sample-w--r1`: “Draft 2 is right.” “Both drafts agree \\| on the order.”',
    );
    expect(text).toContain(
      '| `refine:w+c` | 5 | 1 | 2 | 1 | rewrite_cut_off × 1 | 2 | 1 | 5 | 4 | 0 | 1 | 100 / 108 / 317 |',
    );
    expect(text).toContain('**Refinements that ended on a rewrite that was not kept**');
    expect(text).toContain(
      '- `beta/refine-w_c--r2`: rewrite 1 was cut off at its allowance (1900 words): the starting draft stands',
    );
    expect(text).toContain('**Void answers by arm and problem**');
    expect(text).toContain('| Arm | beta | Void in all | Answers expected |');
    expect(text).toContain('| `sample:w` | 1 of 2 | 1 | 6 |');
    expect(text).toContain('| `refine:w+c` | 1 | 5 | 1 | 4 | 2 | 1.4 | 0 | 0 | 0 | 4 |');
    expect(text).toContain('| `refine:w+c` | 2 | 3 | 1 | 0 | 1 | 0.7 | 0 | 0 | 0 | 1 |');
    expect(text).toContain('- `beta/refine-w_c--r1`: $0.0310 of a $0.0300 cap');
    expect(text).toContain('`api-rate-limiting/sample-w--r2`');
    expect(text).toContain('0 of 24 scores given');
    expect(text).toContain('No answer has been scored yet');
    expect(text).not.toContain('## Per arm');
  });

  it('shows every arm, every comparison and its verdict once the scores are in', () => {
    const data = input();
    const text = renderStrategiesReport(data, summariseStrategies(data));
    expect(text).toContain(
      '24 of 24 scores given (2 for each answer that is judged, the starting drafts included); 0 failed, 0 not yet given. 2 refine answer(s) are their starting draft word for word',
    );
    // The headline: mean, spread, the two sets, the ceiling, cost, calls and minutes.
    expect(text).toContain(
      '| `call:w` · closing | **67.5** | 10.6 | 60.0 to 75.0 | 2 | 60.0 (n 1) | 75.0 (n 1) | 0 of 2 | $0.0013 | 1.3 | 0.5 |',
    );
    expect(text).toContain(
      '| `draft:w` · starting drafts | **65.8** | 8.0 | 60.0 to 75.0 | 3 | 75.0 (n 1) | 61.3 (n 2) | 0 of 5 | $0.0010 | 1.0 | 0.5 |',
    );
    expect(text).toContain(
      '| `refine:w+c` | **88.3** | 12.6 | 75.0 to 100.0 | 3 | 90.0 (n 1) | 87.5 (n 2) | 3 of 5 | $0.0086 | 3.6 | 1.0 |',
    );
    // Correctness beside the rest.
    expect(text).toContain('| `draft:w` · starting drafts | 50.0 | 79.2 | -29.2 | 2 |');
    expect(text).toContain('| `refine:w+c` | 100.0 | 91.7 | +8.3 | 2 |');
    expect(text).toContain('| `call:w` · closing | 100.0 | 33.3 | +66.7 | 1 |');
    // The verdicts.
    expect(text).toContain(
      '| `sample:w` | `draft:w` | same run, paired | 3 | **+2.5** | 11.3 | 0.2 | inside two standard errors: not established |',
    );
    expect(text).toContain(
      '| `refine:w+c` | `draft:w` | same run, paired | 3 | **+22.5** | 8.8 | 2.6 | ahead by more than two standard errors |',
    );
    expect(text).toContain(
      '| `refine:w+c` | `swarm:cheap` · closing | by problem, not paired | 3 | **+25.0** | 8.7 | 2.9 | ahead by more than two standard errors |',
    );
    // Problem by problem.
    expect(text).toContain('### `sample:w` against `draft:w`');
    expect(text).toContain(
      '| api-rate-limiting (dev) | 75.0 (80.0, 70.0) | 90.0 (100.0, 80.0) | +15.0 |',
    );
    expect(text).toContain('| beta | 75.0 | 87.5 | +12.5 |');
    expect(text).toContain(
      'Over 3 problems: mean Δ **+2.5** points (SD 19.5, standard error 11.3); ahead on 2, behind on 1, level on 0. **Inside two standard errors: not established.**',
    );
    expect(text).toContain('### `refine:w+c` against `call:c`');
    expect(text).toContain('| gamma | — | 40.0 | — |');
    for (const heading of [
      '## Verdicts',
      '## The same run: each arm against the draft it started from',
      '## Against the single call of the earlier measurement',
      '## Against the swarm of the earlier measurement',
      '## Run to run',
      '## The judge against itself',
      '## Every arm, per problem',
      '## Limits',
    ]) {
      expect(text, heading).toContain(heading);
    }
    expect(text).not.toContain('## The same measurement');
    expect(text).toContain('| `refine:w+c` | 90.0 | 75.0 | 100.0 | **88.3** |');
    expect(text).toContain('- 9 comparisons are made here.');
  });
});

describe('strategySpotChecks', () => {
  it('writes out three problems for the best new arm on each model', () => {
    const data = input();
    const checks = strategySpotChecks(data, summariseStrategies(data));
    // Both arms end on `w`; refine has the higher mean. Its deltas are 15, 12.5 and 40.
    expect(checks.map((c) => [c.name, c.why])).toEqual([
      ['refine-w_c--gamma', 'its widest lead'],
      ['refine-w_c--beta', 'its widest deficit'],
    ]);
    const lead = checks[0]?.markdown ?? '';
    expect(lead).toContain('# refine:w+c on gamma: its widest lead');
    expect(lead).toContain('`refine:w+c` 100.0 against `draft:w` 60.0 (Δ +40.0)');
    expect(lead).toContain('Statement of gamma.');
    expect(lead).toContain('## `draft:w`, run 1: the draft');
    expect(lead).toContain('Draft 1 of run 1 on gamma.');
    expect(lead).toContain('**Score 1: 60.0 %.** Note 1.');
    expect(lead).toContain('- correctness: 0 of 3. Second 1.');
    expect(lead).toContain('## `refine:w+c`, run 1');
    expect(lead).toContain('Started from draw 1 of its run; 1 rewrite(s) kept; ended: clean.');
    expect(lead).toContain('**Critique 1**: 1 finding(s), then a rewrite of 650 words.');
    expect(lead).toContain('- **major**, place 1: problem 1 *Fix:* fix 1');
    expect(lead).toContain('Rewritten on gamma.');
    // On beta the median run is the unchanged one: it is shown with its draft's scores.
    const deficit = checks[1]?.markdown ?? '';
    expect(deficit).toContain('Shown: run 2 of the arm, its median run.');
    expect(deficit).toContain('ended: rewrite_cut_off.');
    expect(deficit).toContain(
      '**Critique 1**: 1 finding(s), then a rewrite of 1900 words that was not kept (void or cut off): the version before it stands.',
    );
    expect(deficit).toContain('No rewrite became the answer');
    expect(deficit).toContain('**Score 1: 50.0 %.** Note 1.');
  });

  it('has nothing to show before anything is scored', () => {
    const data = input({ scores: [], beside: { ...beside(), scores: [] } });
    expect(strategySpotChecks(data, summariseStrategies(data))).toEqual([]);
  });
});
