import { answerKeys } from './measure';
import {
  cell,
  DEVELOPMENT_SET,
  mean,
  median,
  num,
  sampleSd,
  signed,
  summarise,
  table,
  usd,
  type ArmSummary,
  type Flagged,
  type MeasureSummary,
} from './measure-report';
import {
  answerId,
  armRef,
  armSlug,
  DRAFTS_PER_RUN,
  MAX_DRAWS_PER_RUN,
  maxDrawsFor,
  runsFor,
  sameArm,
  SEVERITIES,
  type AnswerKey,
  type AnswerStep,
  type Arm,
  type DraftRecord,
  type Manifest,
  type MeasuredAnswer,
  type ScoredRecord,
  type ScoreRecord,
} from './measure-store';
import { MAX_SCORE, rubricMaximum, type Problem, type RubricCriterion } from './problems';
import { draftAnswers, draftArms, scoredAs, startingDraft } from './strategies';

// The report of a measurement of the trial strategies (ADR-0017): its own arms, the
// starting drafts they built on, and the arms of an earlier measurement of the same
// problems read from that measurement's records. Like measure-report.ts it is pure
// arithmetic over records, then markdown, and can be rendered at any time.
//
// Every number is built as there: an answer's score is the mean of its scores, an arm's
// score on a problem the mean over its answers, an arm's mean the mean over problems.
// Three things are particular to this report:
//
//   `draft:<alias>`   the starting draft of each run: one call of the model, scored as an
//                     arm of its own, so a strategy is read against the very call it built on;
//   same-run Δ        run r of an arm minus run r of its draft arm, averaged within a
//                     problem, then over problems: the main comparison;
//   taken scores      a refine answer no rewrite changed is its starting draft word for
//                     word, and takes that draft's scores instead of being judged again.

/** The rubric criterion set beside all the others in the report (Hai, 2026-12-13). */
export const CORRECTNESS = 'correctness';

export interface MeasurementRecords {
  manifest: Manifest;
  answers: readonly MeasuredAnswer[];
  scores: readonly ScoreRecord[];
}

export interface StrategiesInput extends MeasurementRecords {
  drafts: readonly DraftRecord[];
  /** For the rubric's weights and, in the spot checks, the statement. */
  problems: readonly Problem[];
  /** The earlier measurement shown beside this one; null when it stands alone. */
  beside: MeasurementRecords | null;
}

// ── What an arm's row holds ──────────────────────────────────────────────────────────────

export interface PerAnswer {
  /** Answers counted: every one that was made, void ones included. */
  answers: number;
  costUsd: number | null;
  calls: number | null;
  minutes: number | null;
}

export interface CriteriaSplit {
  /** Problems whose rubric has the criterion and on which the arm has a scored answer. */
  problems: number;
  /** Mean share of the points available on `correctness`, in percent. */
  correctness: number | null;
  /** The same on every other criterion together, weighted as the rubric weights them. */
  others: number | null;
}

export interface ArmRow {
  arm: Arm;
  /** Whose records the arm is read from: the earlier measurement's, the draft pool, or its own answers. */
  from: 'beside' | 'draft' | 'own';
  summary: ArmSummary;
  perAnswer: PerAnswer;
  criteria: CriteriaSplit;
}

// ── Comparisons ──────────────────────────────────────────────────────────────────────────

export type VersusGroup = 'same_run' | 'same_measurement' | 'beside_call' | 'beside_swarm';
export type Verdict = 'ahead' | 'behind' | 'inside' | 'unknown';

export interface VersusRow {
  problemId: string;
  /** The runs counted, and the side's score on the problem as the comparison counts it. */
  armRuns: number[];
  arm: number | null;
  againstRuns: number[];
  against: number | null;
  /** arm − against. */
  delta: number | null;
}

export interface Versus {
  arm: Arm;
  against: Arm;
  group: VersusGroup;
  /** `run`: run r of the arm against run r of the other, its own starting draft. `problem`: mean against mean. */
  pairing: 'run' | 'problem';
  rows: VersusRow[];
  /** Problems where both have a score. */
  n: number;
  meanDelta: number | null;
  sdDelta: number | null;
  /** The standard error of the mean difference: sd / √n. */
  seDelta: number | null;
  ahead: number;
  behind: number;
  level: number;
  verdict: Verdict;
}

/** Whether a mean difference is outside two of its standard errors, and which way. */
export const verdictOf = (meanDelta: number | null, seDelta: number | null): Verdict => {
  if (meanDelta === null || seDelta === null) return 'unknown';
  if (Math.abs(meanDelta) <= 2 * seDelta) return 'inside';
  return meanDelta > 0 ? 'ahead' : 'behind';
};

export const VERDICT_WORDS: Record<Verdict, string> = {
  inside: 'inside two standard errors: not established',
  ahead: 'ahead by more than two standard errors',
  behind: 'behind by more than two standard errors',
  unknown: 'too few problems to say',
};

// ── Stage 1, strategy by strategy ────────────────────────────────────────────────────────

export interface PoolCounts {
  alias: string;
  /** Runs the pool serves: problems × runs. */
  runs: number;
  /** Draws made, each a call with its one retry: those not void, those void, and both. */
  drawn: number;
  answered: number;
  void: number;
  failed: number;
  /** Draws that took their second attempt. */
  retried: number;
  costUsd: number;
  words: { min: number; median: number; max: number } | null;
  /**
   * The draws that are not void a run wants: three where a sample arm merges them, one
   * where the pool only gives a starting draft (ADR-0020).
   */
  wanted: number;
  /** Runs that drew more than that, because a draw was void. */
  drewAgain: number;
  /** Runs left with fewer than that many draws that are not void. */
  short: number;
  /** Which draw each run starts from; `none` when every one of its eight is void. */
  start: { first: number; later: number; none: number; unknown: number };
}

export interface SampleCounts {
  arm: Arm;
  answers: number;
  /** Draws the answers looked at, and the void ones among them. */
  draws: number;
  draftsVoid: number;
  mergedThree: number;
  mergedTwo: number;
  /** No merge: fewer than two drafts were left, or the cap did not cover it. */
  notMerged: number;
  mergeRetried: number;
  mergeTruncated: number;
  /** Merges asked for once more because the first named its drafts, and how that ended. */
  askedAgain: number;
  secondKept: number;
  /** Answers that name their drafts all the same: scored, and listed with the sentences. */
  naming: Flagged[];
}

export interface RoundCounts {
  round: number;
  critiques: number;
  blocking: number;
  major: number;
  minor: number;
  /** Findings over eight that were left out. */
  dropped: number;
  salvaged: number;
  unreadable: number;
  /** Rewrites that followed a critique of this round. */
  rewrites: number;
}

export interface RefineCounts {
  arm: Arm;
  answers: number;
  rounds: RoundCounts[];
  /** How the refinement ended, by reason. */
  stopped: Record<string, number>;
  /** Stopped early: a critique had nothing blocking or major. After the first, and after the second. */
  cleanAtFirst: number;
  cleanAtSecond: number;
  /** Answers that are their starting draft, word for word: no rewrite was made. */
  unchanged: number;
  /** Answers whose starting draft was not the run's first. */
  startedLater: number;
  rewrites: {
    made: number;
    /** Rewrites that became the answer they were asked for. */
    kept: number;
    /** Rewrites that did not: void, or cut off at their allowance. The version before stands. */
    void: number;
    cutOff: number;
    /** A rewrite's words as a percentage of the words of what it rewrote; null with no rewrite. */
    share: { min: number; median: number; max: number } | null;
  };
  /** Answers whose refinement ended on a rewrite that was not kept. */
  notKept: Flagged[];
}

/** An arm's void answers on one problem. */
export interface VoidCell {
  arm: Arm;
  problemId: string;
  void: number;
  of: number;
}

export interface ThinkingCounts {
  arm: Arm;
  answers: number;
  thinkingTokens: { min: number; median: number; max: number; mean: number } | null;
  /** Mean output tokens billed, thinking included, and the room they had. */
  outputTokens: number | null;
  allowance: number | null;
  secondAttempts: number;
}

export interface StrategySummary {
  /** Over this measurement's arms and, before them, the draft arms derived from its pool. */
  own: MeasureSummary;
  beside: MeasureSummary | null;
  /** The headline, in order: the earlier measurement's arms, the draft arms, this one's. */
  rows: ArmRow[];
  versus: Versus[];
  pools: PoolCounts[];
  samples: SampleCounts[];
  refines: RefineCounts[];
  thinking: ThinkingCounts[];
  /** This measurement's own arms only. */
  answers: { expected: number; answered: number; void: number; failed: number; missing: number };
  /** Judge calls: an answer that takes its draft's scores is not one. */
  scores: { expected: number; scored: number; failed: number; missing: number; taken: number };
  spent: { answersUsd: number; draftsUsd: number; scoreUsd: number };
  /** Void answers by arm and problem: only the cells that have one. */
  voids: VoidCell[];
  /** Answers over the cap on one answer, its drafts counted. */
  overCap: Flagged[];
  truncated: string[];
  /** Where the two measurements were not made alike, one line each. */
  differences: string[];
}

// ── Records, indexed ─────────────────────────────────────────────────────────────────────

export interface Indexed {
  manifest: Manifest;
  answerOf: Map<string, MeasuredAnswer>;
  scoresOf: Map<string, ScoredRecord[]>;
}

export const indexed = (
  manifest: Manifest,
  answers: readonly MeasuredAnswer[],
  scores: readonly ScoreRecord[],
): Indexed => {
  const scoresOf = new Map<string, ScoredRecord[]>();
  for (const score of scores) {
    if (score.outcome !== 'scored') continue;
    const id = answerId(score);
    scoresOf.set(id, [...(scoresOf.get(id) ?? []), score]);
  }
  for (const list of scoresOf.values()) list.sort((a, b) => a.score - b.score);
  return { manifest, answerOf: new Map(answers.map((a) => [answerId(a), a])), scoresOf };
};

/**
 * This measurement with what is derived from it: the draft arms before its own, their
 * answers from the pool, and for each refine answer no rewrite changed a copy of its
 * starting draft's scores under its own name (at no cost: nothing was judged again).
 */
export const withDerived = (
  input: Pick<StrategiesInput, 'manifest' | 'answers' | 'scores' | 'drafts'>,
): MeasurementRecords => {
  const derived = draftArms(input.manifest.arms);
  const taken = input.answers.flatMap((answer): ScoreRecord[] => {
    const from = scoredAs(answer);
    if (from === null) return [];
    return input.scores
      .filter((score) => score.outcome === 'scored' && answerId(score) === answerId(from))
      .map((score) => ({ ...score, arm: answer.arm, spentUsd: 0 }));
  });
  return {
    manifest: {
      ...input.manifest,
      arms: [...derived, ...input.manifest.arms].filter(
        (arm, i, all) => all.findIndex((a) => sameArm(a, arm)) === i,
      ),
    },
    answers: [
      ...draftAnswers(input.drafts, (alias) => maxDrawsFor(input.manifest, alias)),
      ...input.answers,
    ],
    scores: [...input.scores, ...taken],
  };
};

// ── Arithmetic ───────────────────────────────────────────────────────────────────────────

/** The merge call whose reply is the answer: the second request's when that one was kept. */
const keptMerge = (
  detail: Extract<MeasuredAnswer, { outcome: 'answered' }>['detail'] & { kind: 'sample' },
): AnswerStep | null => (detail.again?.kept === true ? detail.again.step : detail.merge);

const perAnswerOf = (records: Indexed, arm: Arm): PerAnswer => {
  const took = answerKeys(records.manifest.problemIds, [arm], (a) =>
    runsFor(records.manifest, a),
  ).flatMap((key) => {
    const answer = records.answerOf.get(answerId(key));
    if (answer === undefined || answer.outcome === 'failed') return [];
    const detail = answer.detail;
    switch (detail.kind) {
      case 'call':
        return [{ costUsd: answer.spentUsd, calls: detail.attempts, ms: detail.latencyMs }];
      case 'swarm':
        return [{ costUsd: answer.spentUsd, calls: detail.calls.made, ms: detail.elapsedMs }];
      case 'sample':
      case 'refine':
        return [{ costUsd: detail.costUsd, calls: detail.calls, ms: detail.elapsedMs }];
    }
  });
  const minutes = mean(took.map((t) => t.ms));
  return {
    answers: took.length,
    costUsd: mean(took.map((t) => t.costUsd)),
    calls: mean(took.map((t) => t.calls)),
    minutes: minutes === null ? null : minutes / 60_000,
  };
};

/** The share of the points available on these criteria that a score gave, in percent. */
export const pointsPercent = (
  criteria: readonly RubricCriterion[],
  given: ScoredRecord['scores'],
): number | null => {
  const available = rubricMaximum(criteria);
  if (available === 0) return null;
  const got = criteria.reduce(
    (sum, c) => sum + c.weight * Math.min(MAX_SCORE, Math.max(0, given[c.id]?.score ?? 0)),
    0,
  );
  return (got / available) * 100;
};

export const criteriaOf = (
  records: Indexed,
  arm: Arm,
  problemOf: ReadonlyMap<string, Problem>,
): CriteriaSplit => {
  const perProblem = records.manifest.problemIds.flatMap((problemId) => {
    const rubric = problemOf.get(problemId)?.rubric ?? [];
    const only = rubric.filter((c) => c.id === CORRECTNESS);
    // A problem without the criterion says nothing about it, and is left out of both
    // columns so they are read on the same problems.
    if (only.length === 0) return [];
    const rest = rubric.filter((c) => c.id !== CORRECTNESS);
    const perAnswer = answerKeys([problemId], [arm], (a) => runsFor(records.manifest, a)).flatMap(
      (key) => {
        if (records.answerOf.get(answerId(key))?.outcome !== 'answered') return [];
        const given = records.scoresOf.get(answerId(key)) ?? [];
        const correctness = mean(given.flatMap((s) => pointsPercent(only, s.scores) ?? []));
        const others = mean(given.flatMap((s) => pointsPercent(rest, s.scores) ?? []));
        return correctness === null || others === null ? [] : [{ correctness, others }];
      },
    );
    const correctness = mean(perAnswer.map((a) => a.correctness));
    const others = mean(perAnswer.map((a) => a.others));
    return correctness === null || others === null ? [] : [{ correctness, others }];
  });
  return {
    problems: perProblem.length,
    correctness: mean(perProblem.map((p) => p.correctness)),
    others: mean(perProblem.map((p) => p.others)),
  };
};

/** A comparison without the heading it is filed under: what any report can make of two arms. */
export type ArmComparison = Omit<Versus, 'group'>;

const versus = (
  arm: ArmSummary,
  against: ArmSummary,
  group: VersusGroup,
  pairing: Versus['pairing'],
  problemIds: readonly string[],
): Versus => {
  const { arm: first, against: second, ...rest } = compareArms(arm, against, pairing, problemIds);
  return { arm: first, against: second, group, ...rest };
};

/**
 * The first arm minus the second, problem by problem, with the mean difference and its
 * standard error over problems. By run, run r of the one is set against run r of the other.
 */
export const compareArms = (
  arm: ArmSummary,
  against: ArmSummary,
  pairing: Versus['pairing'],
  problemIds: readonly string[],
): ArmComparison => {
  const rows = problemIds.map((problemId): VersusRow => {
    const mine = arm.cells.find((c) => c.problemId === problemId)?.answers ?? [];
    const theirs = against.cells.find((c) => c.problemId === problemId)?.answers ?? [];
    // By run, only the runs both have are counted: run r against the draft it started from.
    const counted =
      pairing === 'run'
        ? {
            mine: mine.filter((a) => theirs.some((b) => b.run === a.run)),
            theirs: theirs.filter((b) => mine.some((a) => a.run === b.run)),
          }
        : { mine, theirs };
    const armScore = mean(counted.mine.map((a) => a.mean));
    const againstScore = mean(counted.theirs.map((a) => a.mean));
    return {
      problemId,
      armRuns: counted.mine.map((a) => a.mean),
      arm: armScore,
      againstRuns: counted.theirs.map((a) => a.mean),
      against: againstScore,
      delta: armScore === null || againstScore === null ? null : armScore - againstScore,
    };
  });
  const deltas = rows.flatMap((row) => (row.delta === null ? [] : [row.delta]));
  const sd = sampleSd(deltas);
  const meanDelta = mean(deltas);
  const seDelta = sd === null ? null : sd / Math.sqrt(deltas.length);
  return {
    arm: arm.arm,
    against: against.arm,
    pairing,
    rows,
    n: deltas.length,
    meanDelta,
    sdDelta: sd,
    seDelta,
    ahead: deltas.filter((d) => d > 0).length,
    behind: deltas.filter((d) => d < 0).length,
    level: deltas.filter((d) => d === 0).length,
    verdict: verdictOf(meanDelta, seDelta),
  };
};

/** The model whose drafts an arm starts from; null for an arm that has none. */
const draftingModel = (arm: Arm): string | null =>
  arm.kind === 'sample' ? arm.alias : arm.kind === 'refine' ? arm.writer : null;

const wordsOf = (values: readonly number[]): PoolCounts['words'] =>
  values.length === 0
    ? null
    : { min: Math.min(...values), median: median(values) ?? 0, max: Math.max(...values) };

/** What the pool drew for one model: `runs` runs on each problem. */
export const poolCountsOf = (
  problemIds: readonly string[],
  runs: number,
  drafts: readonly DraftRecord[],
  alias: string,
  wanted: number = DRAFTS_PER_RUN,
  maxDraws: number = MAX_DRAWS_PER_RUN,
): PoolCounts => {
  const pooled = drafts.filter((d) => d.alias === alias);
  const usable = pooled.flatMap((d) => (d.outcome === 'failed' ? [] : [d]));
  const start = { first: 0, later: 0, none: 0, unknown: 0 };
  let drewAgain = 0;
  let short = 0;
  for (const problemId of problemIds) {
    for (let run = 1; run <= runs; run += 1) {
      const ofRun = pooled.filter((d) => d.problemId === problemId && d.run === run);
      if (ofRun.length > wanted) drewAgain += 1;
      if (ofRun.filter((d) => d.outcome === 'answered').length < wanted) short += 1;
      const found = startingDraft(ofRun, maxDraws);
      if (found === undefined) start.unknown += 1;
      else if (found === null) start.none += 1;
      else if (found.index === 1) start.first += 1;
      else start.later += 1;
    }
  }
  return {
    alias,
    runs: problemIds.length * runs,
    wanted,
    drawn: usable.length,
    drewAgain,
    short,
    answered: pooled.filter((d) => d.outcome === 'answered').length,
    void: pooled.filter((d) => d.outcome === 'void').length,
    failed: pooled.filter((d) => d.outcome === 'failed').length,
    retried: usable.filter((d) => d.detail.attempts > 1).length,
    costUsd: pooled.reduce((sum, d) => sum + d.spentUsd, 0),
    words: wordsOf(usable.flatMap((d) => (d.outcome === 'answered' ? [d.words] : []))),
    start,
  };
};

// ── The summary ──────────────────────────────────────────────────────────────────────────

export const summariseStrategies = (input: StrategiesInput): StrategySummary => {
  const { manifest } = input;
  const derived = draftArms(manifest.arms);
  const whole = withDerived(input);
  const own = summarise(whole.manifest, whole.answers, whole.scores);
  const ownRecords = indexed(whole.manifest, whole.answers, whole.scores);
  const beside =
    input.beside === null
      ? null
      : summarise(input.beside.manifest, input.beside.answers, input.beside.scores);
  const besideRecords =
    input.beside === null
      ? null
      : indexed(input.beside.manifest, input.beside.answers, input.beside.scores);
  const problemOf = new Map(input.problems.map((p) => [p.id, p]));

  const row = (summary: ArmSummary, records: Indexed, from: ArmRow['from']): ArmRow => ({
    arm: summary.arm,
    from,
    summary,
    perAnswer: perAnswerOf(records, summary.arm),
    criteria: criteriaOf(records, summary.arm, problemOf),
  });
  const rows: ArmRow[] = [
    ...(beside === null || besideRecords === null
      ? []
      : beside.arms.map((a) => row(a, besideRecords, 'beside'))),
    ...own.arms.map((a) => row(a, ownRecords, a.arm.kind === 'draft' ? 'draft' : 'own')),
  ];

  // The comparisons. `references` names, for each arm, the models whose single call it is
  // set against: the model that writes its final answer first.
  const ownArm = (arm: Arm): ArmSummary | undefined => own.arms.find((a) => sameArm(a.arm, arm));
  const besideArm = (arm: Arm): ArmSummary | undefined =>
    beside?.arms.find((a) => sameArm(a.arm, arm));
  const besideSwarmsOn = (alias: string | undefined): Arm[] =>
    (input.beside?.manifest.comparisons ?? []).flatMap((pair) =>
      pair.call.kind === 'call' && pair.call.alias === alias ? [pair.swarm] : [],
    );
  const list: Versus[] = [];
  const add = (
    arm: ArmSummary | undefined,
    against: ArmSummary | undefined,
    group: VersusGroup,
    pairing: Versus['pairing'],
  ): void => {
    if (arm !== undefined && against !== undefined) {
      list.push(versus(arm, against, group, pairing, manifest.problemIds));
    }
  };
  for (const arm of manifest.arms) {
    const references = manifest.references[armRef(arm)] ?? [];
    const mine = ownArm(arm);
    for (const alias of references) {
      const draft = derived.find((d) => d.kind === 'draft' && d.alias === alias);
      if (draft !== undefined) {
        const sameRun = draftingModel(arm) === alias;
        add(
          mine,
          ownArm(draft),
          sameRun ? 'same_run' : 'same_measurement',
          sameRun ? 'run' : 'problem',
        );
      }
      add(mine, besideArm({ kind: 'call', alias }), 'beside_call', 'problem');
    }
    for (const swarm of besideSwarmsOn(references[0])) {
      add(mine, besideArm(swarm), 'beside_swarm', 'problem');
    }
  }
  // The pool against the earlier measurement: the same model's single call, made again.
  for (const draft of derived) {
    if (draft.kind !== 'draft') continue;
    add(ownArm(draft), besideArm({ kind: 'call', alias: draft.alias }), 'beside_call', 'problem');
    for (const swarm of besideSwarmsOn(draft.alias)) {
      add(ownArm(draft), besideArm(swarm), 'beside_swarm', 'problem');
    }
  }
  const order: VersusGroup[] = ['same_run', 'same_measurement', 'beside_call', 'beside_swarm'];
  const versusList = order.flatMap((group) => list.filter((v) => v.group === group));

  // Stage 1, strategy by strategy.
  const pools = derived.flatMap((arm): PoolCounts[] =>
    arm.kind === 'draft'
      ? [
          poolCountsOf(
            manifest.problemIds,
            runsFor(manifest, arm),
            input.drafts,
            arm.alias,
            manifest.arms.some((a) => a.kind === 'sample' && a.alias === arm.alias)
              ? DRAFTS_PER_RUN
              : 1,
          ),
        ]
      : [],
  );

  const made = (arm: Arm): Exclude<MeasuredAnswer, { outcome: 'failed' }>[] =>
    input.answers.flatMap((a) => (sameArm(a.arm, arm) && a.outcome !== 'failed' ? [a] : []));

  const samples = manifest.arms.flatMap((arm): SampleCounts[] => {
    if (arm.kind !== 'sample') return [];
    const answers = made(arm);
    const details = answers.flatMap((a) => (a.detail.kind === 'sample' ? [a.detail] : []));
    return [
      {
        arm,
        answers: details.length,
        draws: details.reduce((sum, d) => sum + d.drafts.length, 0),
        askedAgain: details.filter((d) => d.again !== null).length,
        secondKept: details.filter((d) => d.again?.kept === true).length,
        naming: answers.flatMap((a): Flagged[] =>
          a.outcome === 'answered' && a.detail.kind === 'sample' && a.detail.naming.length > 0
            ? [{ id: answerId(a), note: a.detail.naming.map((n) => `“${n}”`).join(' ') }]
            : [],
        ),
        draftsVoid: details.reduce(
          (sum, d) => sum + d.drafts.filter((use) => use.outcome === 'void').length,
          0,
        ),
        mergedThree: details.filter((d) => d.merged === DRAFTS_PER_RUN).length,
        mergedTwo: details.filter((d) => d.merged === DRAFTS_PER_RUN - 1).length,
        notMerged: details.filter((d) => d.merge === null).length,
        mergeRetried: details.filter((d) => (d.merge?.attempts ?? 1) > 1).length,
        mergeTruncated: details.filter((d) => keptMerge(d)?.truncated === true).length,
      },
    ];
  });

  const refines = manifest.arms.flatMap((arm): RefineCounts[] => {
    if (arm.kind !== 'refine') return [];
    const refined = made(arm);
    const details = refined.flatMap((a) => (a.detail.kind === 'refine' ? [a.detail] : []));
    const depth = Math.max(0, ...details.map((d) => d.rounds.length));
    const rounds = Array.from({ length: depth }, (_, i): RoundCounts => {
      const these = details.flatMap((d) => {
        const round = d.rounds[i];
        return round === undefined ? [] : [round];
      });
      const count = (severity: (typeof SEVERITIES)[number]): number =>
        these.reduce(
          (sum, r) => sum + r.critique.findings.filter((f) => f.severity === severity).length,
          0,
        );
      return {
        round: i + 1,
        critiques: these.length,
        blocking: count('blocking'),
        major: count('major'),
        minor: count('minor'),
        dropped: these.reduce((sum, r) => sum + r.critique.dropped, 0),
        salvaged: these.filter((r) => r.critique.salvaged).length,
        unreadable: these.filter((r) => r.critique.failed).length,
        rewrites: these.filter((r) => r.revision !== null).length,
      };
    });
    const stopped: Record<string, number> = {};
    for (const detail of details) stopped[detail.stopped] = (stopped[detail.stopped] ?? 0) + 1;
    const clean = details.filter((d) => d.stopped === 'clean');
    // Each rewrite beside what it rewrote: the starting draft, then the rewrite before it.
    const rewrites = details.flatMap((d) => {
      let before = d.drafts[d.drafts.length - 1]?.words ?? 0;
      return d.rounds.flatMap((r) => {
        if (r.revision === null) return [];
        const made = {
          share: before === 0 ? null : (r.revision.words / before) * 100,
          kept: r.revision.kept,
          // A void rewrite may have been cut off too; it is counted once, as void.
          cutOff: !r.revision.kept && r.revision.truncated && d.stopped !== 'rewrite_void',
        };
        before = r.revision.words;
        return [made];
      });
    });
    const shares = rewrites.flatMap((r) => (r.share === null ? [] : [r.share]));
    return [
      {
        arm,
        answers: details.length,
        rounds,
        stopped,
        cleanAtFirst: clean.filter((d) => d.rounds.length === 1).length,
        cleanAtSecond: clean.filter((d) => d.rounds.length === 2).length,
        unchanged: details.filter((d) => d.revisions === 0 && d.stopped !== 'no_draft').length,
        startedLater: details.filter((d) => d.drafts.length > 1 && d.stopped !== 'no_draft').length,
        rewrites: {
          made: rewrites.length,
          kept: rewrites.filter((r) => r.kept).length,
          void: rewrites.filter((r) => !r.kept && !r.cutOff).length,
          cutOff: rewrites.filter((r) => r.cutOff).length,
          share:
            shares.length === 0
              ? null
              : { min: Math.min(...shares), median: median(shares) ?? 0, max: Math.max(...shares) },
        },
        notKept: refined.flatMap((a): Flagged[] => {
          if (a.outcome !== 'answered' || a.detail.kind !== 'refine') return [];
          const last = a.detail.rounds.findLast((r) => r.revision !== null);
          if (last?.revision == null || last.revision.kept) return [];
          const round = a.detail.rounds.indexOf(last) + 1;
          return [
            {
              id: answerId(a),
              note: `rewrite ${String(round)} ${a.detail.stopped === 'rewrite_void' ? 'is void' : 'was cut off at its allowance'} (${String(last.revision.words)} words): ${a.detail.revisions === 0 ? 'the starting draft stands' : `rewrite ${String(a.detail.revisions)} stands`}`,
            },
          ];
        }),
      },
    ];
  });

  const voids = manifest.arms.flatMap((arm) =>
    manifest.problemIds.flatMap((problemId): VoidCell[] => {
      const here = made(arm).filter((a) => a.problemId === problemId);
      const count = here.filter((a) => a.outcome === 'void').length;
      return count === 0 ? [] : [{ arm, problemId, void: count, of: here.length }];
    }),
  );

  const thinking = manifest.arms.flatMap((arm): ThinkingCounts[] => {
    if (arm.kind !== 'call') return [];
    const details = made(arm).flatMap((a) =>
      a.detail.kind === 'call' && a.detail.thinkingRoomTokens > 0 ? [a.detail] : [],
    );
    if (details.length === 0) return [];
    const tokens = details.map((d) => d.usage.reasoningTokens);
    const first = details[0];
    return [
      {
        arm,
        answers: details.length,
        thinkingTokens: {
          min: Math.min(...tokens),
          median: median(tokens) ?? 0,
          max: Math.max(...tokens),
          mean: mean(tokens) ?? 0,
        },
        outputTokens: mean(details.map((d) => d.usage.outputTokens)),
        allowance: first === undefined ? null : first.maxOutputTokens + first.thinkingRoomTokens,
        secondAttempts: details.filter((d) => d.attempts > 1).length,
      },
    ];
  });

  // The counts of this measurement's own arms, and of the judge calls it asks for.
  const asked = own.arms.filter((a) => a.arm.kind !== 'draft');
  const total = (pick: (a: ArmSummary) => number): number =>
    asked.reduce((sum, a) => sum + pick(a), 0);
  const judged = answerKeys(whole.manifest.problemIds, whole.manifest.arms, (a) =>
    runsFor(manifest, a),
  ).flatMap((key) => {
    const answer = ownRecords.answerOf.get(answerId(key));
    return answer?.outcome === 'answered' && scoredAs(answer) === null ? [answerId(key)] : [];
  });
  const wanted = new Set(judged);
  const given = input.scores.filter(
    (s) => wanted.has(answerId(s)) && s.score <= manifest.scoresPerAnswer,
  );
  const expectedScores = judged.length * manifest.scoresPerAnswer;
  const scored = given.filter((s) => s.outcome === 'scored').length;
  const failedScores = given.filter((s) => s.outcome === 'failed').length;

  const overCap = input.answers.flatMap((a): Flagged[] => {
    if (a.outcome === 'failed') return [];
    const cost =
      a.detail.kind === 'sample' || a.detail.kind === 'refine' ? a.detail.costUsd : a.spentUsd;
    // An arm may have a cap of its own on one answer (ADR-0020).
    const cap = manifest.design?.answerCaps[armRef(a.arm)] ?? manifest.runCapUsd;
    return cost > cap + 1e-9
      ? [{ id: answerId(a), note: `${usd(cost)} of a ${usd(cap)} cap` }]
      : [];
  });
  const truncated = input.answers.flatMap((a) => {
    if (a.outcome !== 'answered') return [];
    const detail = a.detail;
    const cut =
      detail.kind === 'call'
        ? detail.truncated
        : detail.kind === 'sample'
          ? keptMerge(detail)?.truncated === true
          : detail.kind === 'refine'
            ? detail.rounds.findLast((r) => r.revision?.kept === true)?.revision?.truncated === true
            : false;
    return cut ? [answerId(a)] : [];
  });

  const differences: string[] = [];
  if (input.beside !== null) {
    const other = input.beside.manifest;
    const judges = (scores: readonly ScoreRecord[]): string =>
      [...new Set(scores.map((s) => s.judgeModelId))].sort().join(', ');
    const note = (what: string, here: string, there: string): void => {
      if (here !== there) differences.push(`${what}: ${here} here, ${there} in \`${other.label}\``);
    };
    note('words asked for', String(manifest.wordBudget), String(other.wordBudget));
    note('scores per answer', String(manifest.scoresPerAnswer), String(other.scoresPerAnswer));
    note('cap on one answer', usd(manifest.runCapUsd), usd(other.runCapUsd));
    note('judging profile', manifest.profile, other.profile);
    if (input.scores.length > 0 && input.beside.scores.length > 0) {
      note('judge model', judges(input.scores), judges(input.beside.scores));
    }
  }

  return {
    own,
    beside,
    rows,
    versus: versusList,
    pools,
    samples,
    refines,
    thinking,
    answers: {
      expected: total((a) => a.counts.expected),
      answered: total((a) => a.counts.answered),
      void: total((a) => a.counts.void),
      failed: total((a) => a.counts.failed),
      missing: total((a) => a.counts.missing),
    },
    scores: {
      expected: expectedScores,
      scored,
      failed: failedScores,
      missing: expectedScores - scored - failedScores,
      taken: input.answers.filter((a) => scoredAs(a) !== null).length,
    },
    spent: {
      answersUsd: input.answers.reduce((sum, a) => sum + a.spentUsd, 0),
      draftsUsd: input.drafts.reduce((sum, d) => sum + d.spentUsd, 0),
      scoreUsd: input.scores.reduce((sum, s) => sum + s.spentUsd, 0),
    },
    voids,
    overCap,
    truncated,
    differences,
  };
};

// ── Markdown ─────────────────────────────────────────────────────────────────────────────

const ref = (arm: Arm): string => `\`${armRef(arm)}\``;

const dev = (problemId: string): string =>
  `${problemId}${DEVELOPMENT_SET.includes(problemId) ? ' (dev)' : ''}`;

/** A side of a comparison on one problem: its score, and the runs behind it when several. */
const side = (score: number | null, runs: readonly number[]): string =>
  score === null
    ? '—'
    : runs.length < 2
      ? num(score)
      : `${num(score)} (${runs.map((r) => num(r)).join(', ')})`;

const GROUP_TITLES: Record<VersusGroup, string> = {
  same_run: 'The same run: each arm against the draft it started from',
  same_measurement: 'The same measurement: against the other model’s drafts',
  beside_call: 'Against the single call of the earlier measurement',
  beside_swarm: 'Against the swarm of the earlier measurement',
};

const groupNote = (group: VersusGroup, label: string | null): string => {
  const other = label === null ? 'the earlier measurement' : `\`${label}\``;
  switch (group) {
    case 'same_run':
      return 'The main comparison. Run r of the arm is set against `draft:<alias>` run r: the very call it started from, made minutes earlier by the same model with the call arm’s own prompt. Δ is the mean of those differences within a problem; the mean and its standard error are over problems. Run-to-run luck of the draft is in both sides, so it cancels.';
    case 'same_measurement':
      return 'Not paired: the arm did not start from these drafts. An arm whose answer another model writes or reviews is set against that model’s own single call in this measurement, and the thinking call against the same model not thinking. Δ is the arm’s mean on a problem minus the draft arm’s.';
    case 'beside_call':
      return `Each new arm against one call, made in ${other}, of the model that writes its final answer, and the arms that use two models against both. Not paired, and the call was made once per problem, so its own call-to-call luck is all in Δ. The last tables set this measurement’s drafts against that call: the same model asked the same thing again, which shows how far a single call moves on its own.`;
    case 'beside_swarm':
      return `Each new arm against the swarm of ${other} whose answer the same model writes: what a handful of calls buys beside what the swarm’s couple of dozen bought. Not paired.`;
  }
};

const from = (row: ArmRow, label: string | null): string =>
  row.from === 'beside'
    ? `${ref(row.arm)} · ${label ?? 'earlier'}`
    : row.from === 'draft'
      ? `${ref(row.arm)} · starting drafts`
      : ref(row.arm);

export const renderStrategiesReport = (
  input: Pick<StrategiesInput, 'manifest' | 'beside'>,
  summary: StrategySummary,
): string => {
  const { manifest } = input;
  const lines: string[] = [];
  const derived = summary.rows.filter((r) => r.from === 'draft');
  const flagged = (title: string, items: readonly Flagged[]): void => {
    if (items.length === 0) return;
    lines.push(`**${title}**`, '');
    for (const item of items) lines.push(`- \`${item.id}\`: ${cell(item.note)}`);
    lines.push('');
  };

  lines.push(`# Measurement: ${manifest.label}`, '');
  lines.push(
    `- Arms: ${manifest.arms.map(ref).join(', ')}; ${String(manifest.runs)} runs per problem for a sample, refine or swarm arm, one call for a call arm`,
  );
  for (const [name, what] of Object.entries(manifest.models)) lines.push(`  - ${name}: ${what}`);
  if (derived.length > 0) {
    lines.push(
      `- Derived, not asked for: ${derived.map((r) => ref(r.arm)).join(', ')}, the starting draft of each run, scored like any answer`,
    );
  }
  if (input.beside !== null) {
    lines.push(
      `- Beside it: the arms of \`${input.beside.manifest.label}\` (${input.beside.manifest.arms.map(ref).join(', ')}), read from that measurement’s records; nothing of it was generated or scored again`,
    );
    for (const difference of summary.differences) lines.push(`  - **Not alike:** ${difference}`);
  }
  lines.push(
    `- Problems: ${String(manifest.problemIds.length)}; every answer asked for about ${String(manifest.wordBudget)} words with the same sentence; each answer capped at ${usd(manifest.runCapUsd)}, its drafts counted`,
  );
  lines.push(
    `- Scoring: each answer alone against the rubric, ${String(manifest.scoresPerAnswer)} times, blind to the arm; nothing is judged pairwise`,
  );
  if (manifest.prompts !== null) {
    lines.push(
      `- Prompts: ${Object.entries(manifest.prompts)
        .map(([name, p]) => `\`${name}.md\` version ${String(p.version)} (${p.sha256.slice(0, 8)})`)
        .join(', ')}`,
    );
  }
  lines.push(
    `- Commit: ${summary.own.commits.length === 0 ? (manifest.commit ?? 'unknown') : summary.own.commits.map((c) => `\`${c}\``).join(', ')}${summary.own.commits.length > 1 ? ' (**the answers were made on more than one commit**)' : ''}`,
  );
  const generateUsd = summary.spent.answersUsd + summary.spent.draftsUsd;
  lines.push(
    `- Spent: answers ${usd(generateUsd)}${manifest.caps.generateUsd === null ? '' : ` of a ${usd(manifest.caps.generateUsd)} cap`} (${usd(summary.spent.draftsUsd)} of it on drafts, each paid for once); scores ${usd(summary.spent.scoreUsd)}${manifest.caps.scoreUsd === null ? '' : ` of a ${usd(manifest.caps.scoreUsd)} cap`}`,
  );
  if (manifest.fake) {
    lines.push('- **Scripted models (`--fake`): nothing here measures anything.**');
  }
  lines.push('');

  lines.push(...renderStageOne(manifest, summary));

  // Stage 2.
  lines.push('## Stage 2: the scores', '');
  lines.push(
    `${String(summary.scores.scored)} of ${String(summary.scores.expected)} scores given (${String(manifest.scoresPerAnswer)} for each answer that is judged, the starting drafts included); ${String(summary.scores.failed)} failed, ${String(summary.scores.missing)} not yet given. ${String(summary.scores.taken)} refine answer(s) are their starting draft word for word: they take that draft’s scores and were not judged again.`,
    '',
  );
  flagged('Failed scores', summary.own.scoreFailures);
  if (summary.scores.scored === 0) {
    lines.push(
      'No answer has been scored yet: the sections below appear once stage 2 has run.',
      '',
    );
    return lines.join('\n');
  }
  lines.push(...renderScored(input, summary));
  return lines.join('\n');
};

/**
 * The account of stage 1: answers made, the draft pool, what each sample and refine arm did,
 * thinking tokens, void and failed answers. Shared with the report of a measurement made
 * from a design file (followup-report.ts).
 */
export const renderStageOne = (manifest: Manifest, summary: StrategySummary): string[] => {
  const lines: string[] = [];
  const ownRows = summary.rows.filter((r) => r.from === 'own');
  const flagged = (title: string, items: readonly Flagged[]): void => {
    if (items.length === 0) return;
    lines.push(`**${title}**`, '');
    for (const item of items) lines.push(`- \`${item.id}\`: ${cell(item.note)}`);
    lines.push('');
  };
  lines.push('## Stage 1: the answers', '');
  lines.push(
    `${String(summary.answers.answered)} of ${String(summary.answers.expected)} answers made; ${String(summary.answers.void)} void, ${String(summary.answers.failed)} failed, ${String(summary.answers.missing)} not yet made. Void: no answer, or under half its word budget after its one retry; not scored, and left out of every mean. Failed: nothing came of the attempt for a reason outside the arm; tried again by the next invocation.`,
    '',
  );
  lines.push(
    ...table(
      [
        'Arm',
        'Expected',
        'Answered',
        'Void',
        'Failed',
        'Not yet made',
        'Cost of its own calls',
        'Words min / median / max',
      ],
      ownRows.map((r) => [
        ref(r.arm),
        String(r.summary.counts.expected),
        String(r.summary.counts.answered),
        String(r.summary.counts.void),
        String(r.summary.counts.failed),
        String(r.summary.counts.missing),
        usd(r.summary.counts.spentUsd),
        r.summary.counts.words === null
          ? '—'
          : `${String(r.summary.counts.words.min)} / ${num(r.summary.counts.words.median, 0)} / ${String(r.summary.counts.words.max)}`,
      ]),
    ),
    '',
  );
  if (summary.pools.length > 0) {
    lines.push(
      `**The draft pool.** Each draw is one call exactly as \`call:<alias>\` makes it, with that arm’s one retry. A draw that is void is kept on record and the run draws again, until it has ${String(DRAFTS_PER_RUN)} that are not void or ${String(MAX_DRAWS_PER_RUN)} were drawn. Every arm that starts from a model’s drafts starts from the same ones: a sample arm merges the run’s first ${String(DRAFTS_PER_RUN)} that are not void, a refine arm rewrites the first, and that one is scored as \`draft:<alias>\`.`,
      '',
    );
    lines.push(
      ...table(
        [
          'Model',
          'Runs',
          'Drafts drawn',
          'Not void',
          'Void',
          'Void, % of drawn',
          'Failed',
          'Took a second attempt',
          'Cost',
          'Words min / median / max',
          'Runs that drew more than three',
          'Runs left with fewer than three',
          'Runs starting from draw 1',
          'from a later draw',
          'with no draft',
          'not yet known',
        ],
        summary.pools.map((p) => [
          `\`${p.alias}\``,
          String(p.runs),
          String(p.drawn),
          String(p.answered),
          String(p.void),
          p.drawn === 0 ? '—' : num((p.void / p.drawn) * 100, 0),
          String(p.failed),
          String(p.retried),
          usd(p.costUsd),
          p.words === null
            ? '—'
            : `${String(p.words.min)} / ${num(p.words.median, 0)} / ${String(p.words.max)}`,
          p.wanted === DRAFTS_PER_RUN ? String(p.drewAgain) : '—',
          p.wanted === DRAFTS_PER_RUN ? String(p.short) : '—',
          String(p.start.first),
          String(p.start.later),
          String(p.start.none),
          String(p.start.unknown),
        ]),
      ),
      '',
    );
  }
  if (summary.samples.length > 0) {
    lines.push(
      ...table(
        [
          'Sample arm',
          'Answers',
          'Draws they looked at',
          'Void among them',
          'Merged three',
          'Merged two',
          'No merge',
          'Merge asked again for length',
          'Merge cut off',
          'Asked again for naming its drafts',
          'Second answer kept',
          'Still names them (flagged)',
        ],
        summary.samples.map((s) => [
          ref(s.arm),
          String(s.answers),
          String(s.draws),
          String(s.draftsVoid),
          String(s.mergedThree),
          String(s.mergedTwo),
          String(s.notMerged),
          String(s.mergeRetried),
          String(s.mergeTruncated),
          String(s.askedAgain),
          String(s.secondKept),
          String(s.naming.length),
        ]),
      ),
      '',
    );
    lines.push(
      'A merge whose answer names the drafts it was made from (“Draft 2”, “neither draft”, “the drafts disagree”: the label and a few narrow phrases, never the word alone) is asked for once more, with the sentences quoted and the first answer to build on, as the swarm’s write-up is for a leak. Of the two the one with fewer such sentences is kept, then the longer; no answer is edited. One that still names them is scored like any other and listed here.',
      '',
    );
    flagged(
      'Merged answers that name their drafts',
      summary.samples.flatMap((s) => s.naming),
    );
  }
  if (summary.refines.length > 0) {
    lines.push(
      ...table(
        [
          'Refine arm',
          'Answers',
          'Stopped early after critique 1',
          'after critique 2',
          'Rewrote twice',
          'Other endings',
          'Unchanged (the draft stands)',
          'Started from a later draw',
          'Rewrites made',
          'kept',
          'not kept: void',
          'not kept: cut off',
          'Rewrite length, % of what it rewrote: min / median / max',
        ],
        summary.refines.map((r) => [
          ref(r.arm),
          String(r.answers),
          String(r.cleanAtFirst),
          String(r.cleanAtSecond),
          String(r.stopped['rounds'] ?? 0),
          Object.entries(r.stopped)
            .filter(([reason]) => reason !== 'clean' && reason !== 'rounds')
            .map(([reason, count]) => `${reason} × ${String(count)}`)
            .join(', ') || '—',
          String(r.unchanged),
          String(r.startedLater),
          String(r.rewrites.made),
          String(r.rewrites.kept),
          String(r.rewrites.void),
          String(r.rewrites.cutOff),
          r.rewrites.share === null
            ? '—'
            : `${num(r.rewrites.share.min, 0)} / ${num(r.rewrites.share.median, 0)} / ${num(r.rewrites.share.max, 0)}`,
        ]),
      ),
      '',
    );
    lines.push(
      'A rewrite that is void (under half its word budget after its retry) or was cut off at its allowance does not become the answer: the version before it stands and the refinement ends there. How long a rewrite is beside what it rewrote is otherwise the writer’s own, and is shown, not checked.',
      '',
    );
    flagged(
      'Refinements that ended on a rewrite that was not kept',
      summary.refines.flatMap((r) => r.notKept),
    );
    lines.push(
      'Findings per critique, by severity. A critique with nothing blocking or major ends the refinement; minor findings are recorded and not sent to the writer.',
      '',
    );
    lines.push(
      ...table(
        [
          'Refine arm',
          'Round',
          'Critiques',
          'Blocking',
          'Major',
          'Minor',
          'Findings per critique',
          'Dropped over eight',
          'Cut off, salvaged',
          'Unreadable',
          'Rewrites that followed',
        ],
        summary.refines.flatMap((r) =>
          r.rounds.map((round) => [
            ref(r.arm),
            String(round.round),
            String(round.critiques),
            String(round.blocking),
            String(round.major),
            String(round.minor),
            round.critiques === 0
              ? '—'
              : num((round.blocking + round.major + round.minor) / round.critiques),
            String(round.dropped),
            String(round.salvaged),
            String(round.unreadable),
            String(round.rewrites),
          ]),
        ),
      ),
      '',
    );
  }
  if (summary.thinking.length > 0) {
    lines.push(
      ...table(
        [
          'Thinking arm',
          'Answers',
          'Thinking tokens per answer: min / median / max',
          'mean',
          'Mean output tokens billed',
          'Allowance',
          'Second attempts',
        ],
        summary.thinking.map((t) => [
          ref(t.arm),
          String(t.answers),
          t.thinkingTokens === null
            ? '—'
            : `${String(t.thinkingTokens.min)} / ${num(t.thinkingTokens.median, 0)} / ${String(t.thinkingTokens.max)}`,
          num(t.thinkingTokens?.mean ?? null, 0),
          num(t.outputTokens, 0),
          t.allowance === null ? '—' : String(t.allowance),
          String(t.secondAttempts),
        ]),
      ),
      '',
    );
  }
  if (summary.voids.length > 0) {
    lines.push('**Void answers by arm and problem**', '');
    const voidArms = manifest.arms.filter((arm) => summary.voids.some((v) => sameArm(v.arm, arm)));
    const voidProblems = manifest.problemIds.filter((id) =>
      summary.voids.some((v) => v.problemId === id),
    );
    lines.push(
      ...table(
        ['Arm', ...voidProblems.map(dev), 'Void in all', 'Answers expected'],
        voidArms.map((arm) => {
          const row = ownRows.find((r) => sameArm(r.arm, arm));
          return [
            ref(arm),
            ...voidProblems.map((problemId) => {
              const found = summary.voids.find(
                (v) => sameArm(v.arm, arm) && v.problemId === problemId,
              );
              return found === undefined ? '' : `${String(found.void)} of ${String(found.of)}`;
            }),
            String(row?.summary.counts.void ?? 0),
            String(row?.summary.counts.expected ?? 0),
          ];
        }),
      ),
      '',
    );
  }
  flagged('Void answers', summary.own.voids);
  flagged('Failed answers', summary.own.failures);
  flagged('Answers over the cap on one answer', summary.overCap);
  if (summary.truncated.length > 0) {
    lines.push(
      `**Answers whose last call used its whole allowance (end probably missing):** ${summary.truncated.map((id) => `\`${id}\``).join(', ')}`,
      '',
    );
  }
  flagged('Answers asked for another length', summary.own.offBudget);
  flagged('Answers that took more than one invocation', summary.own.retried);
  return lines;
};

/** Everything after the counts of stage 2: the tables that need scores. */
const renderScored = (
  input: Pick<StrategiesInput, 'manifest' | 'beside'>,
  summary: StrategySummary,
): string[] => {
  const { manifest } = input;
  const label = input.beside?.manifest.label ?? null;
  const lines: string[] = [];

  lines.push('## Per arm', '');
  lines.push(
    `Rubric score in percent. An answer’s score is the mean of its scores; an arm’s score on a problem is the mean over its answers; the mean and the spread are over problems. Cost, calls and minutes are per answer made, and for a sample or refine arm count the drafts it used, as if it had run alone; minutes are the calls’ own latencies added up.${label === null ? '' : ` Arms marked \`${label}\` are that measurement’s, from its own records.`}`,
    '',
  );
  lines.push(
    ...table(
      [
        'Arm',
        'Mean',
        'SD over problems',
        'Lowest to highest problem',
        'Problems',
        'Development set',
        'Held out',
        'Answers at 100 %',
        'Cost per answer',
        'Calls',
        'Minutes',
      ],
      summary.rows.map((r) => {
        const a = r.summary;
        return [
          from(r, label),
          `**${num(a.overProblems.mean)}**`,
          num(a.overProblems.sd),
          a.overProblems.mean === null
            ? '—'
            : `${num(a.overProblems.min)} to ${num(a.overProblems.max)}`,
          String(a.overProblems.n),
          a.development.mean === null
            ? '—'
            : `${num(a.development.mean)} (n ${String(a.development.n)})`,
          a.heldOut.mean === null ? '—' : `${num(a.heldOut.mean)} (n ${String(a.heldOut.n)})`,
          `${String(a.ceiling.answersAt100)} of ${String(a.ceiling.answersScored)}`,
          r.perAnswer.costUsd === null ? '—' : usd(r.perAnswer.costUsd),
          num(r.perAnswer.calls),
          num(r.perAnswer.minutes),
        ];
      }),
    ),
    '',
  );

  lines.push('## Correctness beside the other criteria', '');
  lines.push(
    `The \`${CORRECTNESS}\` criterion of the rubric (no wrong or baseless claim, figures that hold) beside all the other criteria together, each as a percentage of the points available on it; the other criteria are weighted as the rubric weights them. Both columns are over the problems whose rubric has a \`${CORRECTNESS}\` criterion and on which the arm has a scored answer, so the two are read on the same answers; a problem without the criterion is in neither.`,
    '',
  );
  lines.push(
    ...table(
      ['Arm', 'Correctness', 'Other criteria', 'Correctness − others', 'Problems'],
      summary.rows.map((r) => [
        from(r, label),
        num(r.criteria.correctness),
        num(r.criteria.others),
        signed(
          r.criteria.correctness === null || r.criteria.others === null
            ? null
            : r.criteria.correctness - r.criteria.others,
        ),
        String(r.criteria.problems),
      ]),
    ),
    '',
  );

  if (summary.versus.length > 0) {
    lines.push('## Verdicts', '');
    lines.push(
      'Every comparison of this report in one table. Δ is the first arm minus the second, in points; a difference within two standard errors of zero is not established by this measurement, whichever way it points.',
      '',
    );
    lines.push(
      ...table(
        [
          'Arm',
          'Against',
          'How',
          'Problems',
          'Mean Δ',
          'Standard error',
          'Δ in standard errors',
          'Verdict',
        ],
        summary.versus.map((v) => [
          ref(v.arm),
          `${ref(v.against)}${v.group === 'beside_call' || v.group === 'beside_swarm' ? ` · ${label ?? 'earlier'}` : ''}`,
          v.pairing === 'run' ? 'same run, paired' : 'by problem, not paired',
          String(v.n),
          `**${signed(v.meanDelta)}**`,
          num(v.seDelta),
          v.meanDelta === null || v.seDelta === null || v.seDelta === 0
            ? '—'
            : num(v.meanDelta / v.seDelta),
          VERDICT_WORDS[v.verdict],
        ]),
      ),
      '',
    );
    for (const group of ['same_run', 'same_measurement', 'beside_call', 'beside_swarm'] as const) {
      const these = summary.versus.filter((v) => v.group === group);
      if (these.length === 0) continue;
      lines.push(`## ${GROUP_TITLES[group]}`, '', groupNote(group, label), '');
      for (const v of these) {
        lines.push(`### ${ref(v.arm)} against ${ref(v.against)}`, '');
        lines.push(
          ...table(
            ['Problem', ref(v.against), ref(v.arm), 'Δ'],
            v.rows.map((r) => [
              dev(r.problemId),
              side(r.against, r.againstRuns),
              side(r.arm, r.armRuns),
              signed(r.delta),
            ]),
          ),
          '',
        );
        lines.push(
          `Over ${String(v.n)} problems: mean Δ **${signed(v.meanDelta)}** points (SD ${num(v.sdDelta)}, standard error ${num(v.seDelta)}); ahead on ${String(v.ahead)}, behind on ${String(v.behind)}, level on ${String(v.level)}. **${VERDICT_WORDS[v.verdict].replace(/^./, (c) => c.toUpperCase())}.**`,
          '',
        );
      }
    }
  }

  const repeated = summary.rows.filter((r) => r.summary.runToRun !== null);
  if (repeated.length > 0) {
    lines.push('## Run to run', '');
    lines.push(
      'How far the same arm moves between runs on the same problem. Pooled SD: the root of the mean within-problem variance of a run’s score. Range: highest run minus lowest. For a draft arm this is how far one call of the model moves from one call to the next.',
      '',
    );
    lines.push(
      ...table(
        ['Arm', 'Problems with two or more runs', 'Pooled SD', 'Mean range', 'Largest range'],
        repeated.map((r) => [
          from(r, label),
          String(r.summary.runToRun?.problems ?? 0),
          num(r.summary.runToRun?.pooledSd ?? null),
          num(r.summary.runToRun?.meanRange ?? null),
          r.summary.runToRun?.largest == null
            ? '—'
            : `${num(r.summary.runToRun.largest.range)} (${r.summary.runToRun.largest.problemId})`,
        ]),
      ),
      '',
    );
  }

  lines.push('## The judge against itself', '');
  lines.push(
    'The same answer scored twice by the same judge with the same prompt: the absolute difference between the two scores, in points. A refine answer that took its draft’s scores repeats that draft’s difference.',
    '',
  );
  lines.push(
    ...table(
      ['Arm', 'Answers scored twice', 'Mean difference', 'Largest'],
      summary.rows.map((r) => [
        from(r, label),
        String(r.summary.judge.answers),
        num(r.summary.judge.meanSpread),
        num(r.summary.judge.largest),
      ]),
    ),
    '',
  );

  lines.push('## Every arm, per problem', '');
  lines.push(
    'An arm’s score on each problem: its one answer’s score, or the mean of its runs.',
    '',
  );
  lines.push(
    ...table(
      ['Arm', ...manifest.problemIds.map(dev), 'Mean'],
      summary.rows.map((r) => [
        from(r, label),
        ...manifest.problemIds.map((problemId) =>
          num(r.summary.cells.find((c) => c.problemId === problemId)?.mean ?? null),
        ),
        `**${num(r.summary.overProblems.mean)}**`,
      ]),
    ),
    '',
  );

  lines.push('## Limits', '');
  lines.push(
    `- ${String(manifest.problemIds.length)} problems, and ${String(manifest.runs)} runs of each sample and refine arm on each. A difference smaller than about two standard errors of the mean difference is not established. With ten problems the usual 95 % bar is nearer 2.3 standard errors, with eight 2.4, so a difference just over two says little more than one just under.`,
    `- ${String(summary.versus.length)} comparisons are made here. At two standard errors about one in twenty crosses the line by chance alone, so one or two verdicts of “ahead” or “behind” in a table this long are what luck gives.`,
    '- The same-run comparison removes the draft’s luck from the difference. The comparisons with the earlier measurement do not: its call arms have one answer per problem, and the draft arms here show how far such a single call moves when it is made again.',
    '- One judge model, scoring alone against a rubric. Its two scores of one answer differ by the figure above; a single answer’s score is no finer than that.',
    '- Scores at 100 % cannot show a better answer: an arm with many answers at the ceiling is under-measured by this rubric.',
    '- A draft arm’s answer is its run’s first draw of at least half the words asked for: a draw that is void is drawn again. That is what a caller who asks again until the answer is long enough gets, not what one call gives; the pool table says how many draws were void.',
    '- The three prompts were tuned on the development set for their mechanics only (length, no mention of the drafts or the review, findings that name a place), never against the judge.',
    '- A merge that names its drafts is found by a list of English phrases. It misses one worded another way, and it can take an honest sentence for one; the sentences it flagged are listed above for that reason.',
    '',
  );
  return lines;
};

// ── Spot checks ──────────────────────────────────────────────────────────────────────────

export interface StrategySpotCheck {
  /** The file's name under spot-check/, without its extension. */
  name: string;
  arm: Arm;
  problemId: string;
  why: string;
  markdown: string;
}

/**
 * For the best new arm on each model (the one with the highest mean among the arms that
 * model writes the final answer of), three problems in full for a human to read: where it
 * leads its reference by most, where it trails by most, and where they are closest. Each
 * holds the answer it is set against, the arm's own, every score they were given with the
 * judge's reasons, and what the strategy did on the way: the drafts merged, or the findings.
 */
export const strategySpotChecks = (
  input: StrategiesInput,
  summary: StrategySummary,
): StrategySpotCheck[] => {
  const { manifest } = input;
  const whole = withDerived(input);
  const records = indexed(whole.manifest, whole.answers, whole.scores);
  const besideRecords =
    input.beside === null
      ? null
      : indexed(input.beside.manifest, input.beside.answers, input.beside.scores);

  // The best new arm for each model that writes a final answer.
  const best = new Map<string, ArmRow>();
  for (const row of summary.rows) {
    if (row.from !== 'own' || row.summary.overProblems.mean === null) continue;
    const model = (manifest.references[armRef(row.arm)] ?? [])[0];
    if (model === undefined) continue;
    const held = best.get(model);
    if (
      held === undefined ||
      (held.summary.overProblems.mean ?? 0) < row.summary.overProblems.mean
    ) {
      best.set(model, row);
    }
  }

  const checks: StrategySpotCheck[] = [];
  for (const row of best.values()) {
    // Its reference: the draft it started from when it has one, else the first it is set against.
    const comparison = summary.versus.find((v) => sameArm(v.arm, row.arm));
    if (comparison === undefined) continue;
    const rows = comparison.rows.filter((r) => r.delta !== null);
    const by = (pick: (a: VersusRow, b: VersusRow) => boolean): VersusRow | undefined =>
      rows.reduce<VersusRow | undefined>(
        (held, r) => (held === undefined || pick(r, held) ? r : held),
        undefined,
      );
    const picks: { row: VersusRow | undefined; why: string }[] = [
      { row: by((a, b) => (a.delta ?? 0) > (b.delta ?? 0)), why: 'its widest lead' },
      { row: by((a, b) => (a.delta ?? 0) < (b.delta ?? 0)), why: 'its widest deficit' },
      { row: by((a, b) => Math.abs(a.delta ?? 0) < Math.abs(b.delta ?? 0)), why: 'the closest' },
    ];
    const seen = new Set<string>();
    for (const pick of picks) {
      if (pick.row === undefined || seen.has(pick.row.problemId)) continue;
      const problemId = pick.row.problemId;
      seen.add(problemId);
      const problem = input.problems.find((p) => p.id === problemId);
      // The arm's median run stands for it: neither its best nor its worst.
      const scoredRuns = [
        ...(row.summary.cells.find((c) => c.problemId === problemId)?.answers ?? []),
      ].sort((a, b) => a.mean - b.mean);
      const shownRun = scoredRuns[Math.floor((scoredRuns.length - 1) / 2)];
      if (shownRun === undefined) continue;
      const armKey: AnswerKey = { problemId, arm: row.arm, run: shownRun.run };
      const againstIsOwn =
        comparison.group === 'same_run' || comparison.group === 'same_measurement';
      const againstRecords = againstIsOwn ? records : besideRecords;
      const againstKey: AnswerKey = {
        problemId,
        arm: comparison.against,
        run: comparison.against.kind === 'call' ? 1 : shownRun.run,
      };
      const lines: string[] = [
        `# ${armRef(row.arm)} on ${problemId}: ${pick.why}`,
        '',
        `${ref(row.arm)} ${num(pick.row.arm)} against ${ref(comparison.against)} ${num(pick.row.against)} (Δ ${signed(pick.row.delta)}); measurement \`${manifest.label}\`. Shown: run ${String(shownRun.run)} of the arm${scoredRuns.length > 1 ? ', its median run' : ''}.`,
        '',
        ...(problem === undefined ? [] : ['## Problem', '', problem.statement, '']),
      ];
      const show = (title: string, source: Indexed | null, key: AnswerKey): void => {
        const answer = source?.answerOf.get(answerId(key));
        if (answer?.outcome !== 'answered') return;
        lines.push(`## ${title}`, '', `${String(answer.words)} words.`, '');
        const detail = answer.detail;
        if (detail.kind === 'sample') {
          lines.push(
            `Merged from ${String(detail.merged)} of its run’s draws: ${detail.drafts.map((d) => `draw ${String(d.index)} ${d.outcome === 'void' ? 'void' : `${String(d.words)} words`}`).join(', ')}.`,
            '',
          );
          if (detail.again !== null) {
            lines.push(
              `The first merge named its drafts and was asked for once more; ${detail.again.kept ? 'the second answer is the one below' : 'the first stands'}. What the first said: ${detail.again.sentences.map((sentence) => `“${cell(sentence)}”`).join(' ')}`,
              '',
            );
          }
          if (detail.naming.length > 0) {
            lines.push(
              `**It still names its drafts:** ${detail.naming.map((sentence) => `“${cell(sentence)}”`).join(' ')}`,
              '',
            );
          }
        }
        if (detail.kind === 'refine') {
          lines.push(
            `Started from draw ${String(detail.drafts[detail.drafts.length - 1]?.index ?? 1)} of its run; ${String(detail.revisions)} rewrite(s) kept; ended: ${detail.stopped}.`,
            '',
          );
          for (const [i, round] of detail.rounds.entries()) {
            lines.push(
              `**Critique ${String(i + 1)}**${round.critique.failed ? ' could not be read.' : `: ${String(round.critique.findings.length)} finding(s)${round.revision === null ? '' : `, then a rewrite of ${String(round.revision.words)} words${round.revision.kept ? '' : ' that was not kept (void or cut off): the version before it stands'}`}.`}`,
              '',
            );
            for (const finding of round.critique.findings) {
              lines.push(
                `- **${finding.severity}**, ${cell(finding.where)}: ${cell(finding.problem)} *Fix:* ${cell(finding.fix)}`,
              );
            }
            if (round.critique.findings.length > 0) lines.push('');
          }
        }
        if (detail.kind === 'call' && detail.thinkingRoomTokens > 0) {
          lines.push(`${String(detail.usage.reasoningTokens)} thinking tokens.`, '');
        }
        const takenFrom = scoredAs(answer);
        if (takenFrom !== null) {
          lines.push(
            'No rewrite became the answer: it is its starting draft word for word, and the scores below are that draft’s.',
            '',
          );
        }
        for (const score of source?.scoresOf.get(answerId(key)) ?? []) {
          lines.push(
            `**Score ${String(score.score)}: ${num(score.percent)} %.** ${score.note}`,
            '',
          );
          for (const [criterion, given] of Object.entries(score.scores)) {
            lines.push(`- ${criterion}: ${String(given.score)} of 3. ${given.reason}`);
          }
          lines.push('');
        }
        lines.push('### The answer', '', answer.text, '');
      };
      show(
        `${ref(comparison.against)}${comparison.against.kind === 'draft' ? `, run ${String(againstKey.run)}: the draft` : ''}`,
        againstRecords,
        againstKey,
      );
      show(`${ref(row.arm)}, run ${String(shownRun.run)}`, records, armKey);
      checks.push({
        name: `${armSlug(row.arm)}--${problemId}`,
        arm: row.arm,
        problemId,
        why: pick.why,
        markdown: lines.join('\n'),
      });
    }
  }
  return checks;
};
