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
} from './measure-report';
import { firstRewriteArms, locateArm, type LoadedMeasurement } from './measure-sources';
import {
  answerId,
  armRef,
  armSlug,
  refineArmOf,
  sameArm,
  type AnswerKey,
  type Arm,
  maxDrawsFor,
  type DesignRecord,
  type Manifest,
  type MeasuredAnswer,
  type OllamaSighting,
  type ScoredRecord,
  type ScoreRecord,
  type VersusSpec,
} from './measure-store';
import type { Problem } from './problems';
import { CRITIQUE_MAX_OUTPUT_TOKENS, firstRewriteAnswer, scoredAs } from './strategies';
import {
  compareArms,
  CORRECTNESS,
  criteriaOf,
  indexed,
  pointsPercent,
  poolCountsOf,
  renderStageOne,
  summariseStrategies,
  VERDICT_WORDS,
  withDerived,
  type ArmComparison,
  type CriteriaSplit,
  type Indexed,
  type PerAnswer,
  type PoolCounts,
  type StrategySummary,
  type VersusRow,
} from './strategies-report';

// The report of a measurement made from a design file (measure-design.ts, ADR-0020). Like
// the two reports before it, it is arithmetic over records and then markdown, and can be
// rendered at any time. What is particular to it:
//
//   several measurements   its own arms stand in one table with every arm of the
//                          measurements it is shown beside, read from their records;
//   `rewrite1:<writer>`    the first rewrite of each run of a refine arm, of this
//                          measurement or of one beside it, scored here as an arm;
//   a second judge         some arms scored again by another judge, whose scores are kept
//                          apart: every figure of this report is the first judge's unless
//                          the section says otherwise, and the two never share a mean;
//   a screen               `draft:<alias>` arms asked for by name: one answer per problem,
//                          the first draw that is not void, to find a model worth measuring;
//   the comparisons        those the design lists, and no others.
//
// A number is built as everywhere: an answer's score is the mean of its scores, an arm's
// score on a problem the mean over its answers, an arm's mean the mean over problems.

export interface FollowupInput {
  own: LoadedMeasurement;
  /** The measurements shown beside it, oldest first. */
  beside: readonly LoadedMeasurement[];
  /** What the design's second judge has given; empty when it has none or has not run. */
  secondScores: readonly ScoreRecord[];
  problems: readonly Problem[];
}

/** What an arm's answers are: made by a stage, a run's starting draft, its first rewrite, or a screen. */
export type ArmOrigin = 'made' | 'draft' | 'rewrite1' | 'screen';

export interface FollowupRow {
  arm: Arm;
  /** The measurement whose records hold the text. */
  label: string;
  /** Whether that is this measurement. */
  own: boolean;
  origin: ArmOrigin;
  runs: number;
  summary: ArmSummary;
  perAnswer: PerAnswer;
  criteria: CriteriaSplit;
}

export interface FollowupVersus extends ArmComparison {
  group: string;
}

/** One comparison under both judges, on every criterion and on `correctness` alone. */
export interface JudgedPair {
  spec: VersusSpec;
  first: ArmComparison;
  second: ArmComparison;
  firstCorrectness: ArmComparison;
  secondCorrectness: ArmComparison;
}

/** How far the second judge's score of an answer is from the first judge's, over some answers. */
export interface JudgeGap {
  /** Answers both judges scored. */
  answers: number;
  /** Second minus first, in points. */
  meanDelta: number | null;
  meanAbsolute: number | null;
  sd: number | null;
  largest: number | null;
  /** Pearson's r of the two judges' scores over the answers. */
  correlation: number | null;
}

export interface JudgedArm {
  arm: Arm;
  label: string;
  first: ArmSummary;
  second: ArmSummary;
  /** The share of the points on `correctness`, over the problems that have it. */
  firstCorrectness: number | null;
  secondCorrectness: number | null;
  gap: JudgeGap;
}

export interface JudgedAnswer {
  id: string;
  first: number;
  second: number;
}

export interface TwoJudges {
  alias: string;
  /** The second judge's calls: how many there were, how many thought at all, and how much. */
  thinking: {
    calls: number;
    thought: number;
    /** Thinking tokens per call, over every call. */
    tokens: { min: number; median: number; max: number; mean: number } | null;
    roomTokens: number;
  };
  arms: JudgedArm[];
  pairs: JudgedPair[];
  gap: JudgeGap;
  /** The first judge's two scores of one answer, on the same answers: |score 1 − score 2|. */
  firstAgainstItself: number | null;
  answers: JudgedAnswer[];
}

export interface ScreenRow {
  arm: Arm;
  alias: string;
  pool: PoolCounts;
  /** Problems with an answer, of the problems. */
  answered: number;
  /** Minutes of every draw made for the model, void ones included, per answer. */
  minutesPerAnswer: number | null;
  /** Median seconds of one draw. */
  secondsPerDraw: number | null;
  longestDrawSeconds: number | null;
  /** The draws a problem may take for its one answer. */
  maxDraws: number;
  /** Draws that failed, each with its reason: tried again by the next invocation. */
  failures: Flagged[];
}

export interface StepThinking {
  arm: Arm;
  /** `call`: the answers of a call arm that thinks. The others: the steps of a refine arm. */
  step: 'call' | 'draft' | 'critique' | 'rewrite';
  /** Replies on record: the kept one of each answer or draft, every critique, every rewrite. */
  calls: number;
  thinkingTokens: { min: number; median: number; max: number; mean: number } | null;
  meanOutputTokens: number | null;
  /** Calls that did not think at all. */
  withoutThinking: number;
  /** The step's own allowance, without the room for thinking. */
  ownAllowance: number | null;
  /**
   * Replies whose own text (output less thinking) was longer than that allowance. The room
   * is for thinking (ADR-0021): such a reply counts as cut off at its allowance. A call or
   * a draft was then asked for once more (the count is of attempts, discarded ones
   * included); a rewrite was not kept; a critique is counted and nothing more.
   */
  pastOwnAllowance: number;
}

export interface CeilingRow {
  problemId: string;
  /** The leading arms' scores on the problem, in the order of `leaders`. */
  scores: (number | null)[];
  at100: number;
}

export interface ScoreCounts {
  expected: number;
  scored: number;
  failed: number;
  missing: number;
  /** Answers that are another answer word for word and take its scores. */
  taken: number;
  spentUsd: number;
}

export interface FollowupSummary {
  /** The account of this measurement's own stage 1, as the strategies report gives it. */
  stageOne: StrategySummary;
  /** Every arm: the measurements beside, oldest first, then this one's. */
  rows: FollowupRow[];
  versus: FollowupVersus[];
  /** Comparisons the design lists that have no scores on one side yet. */
  pending: VersusSpec[];
  judges: TwoJudges | null;
  screen: ScreenRow[];
  thinking: StepThinking[];
  leaders: Arm[];
  ceiling: CeilingRow[];
  first: ScoreCounts;
  second: ScoreCounts | null;
}

// ── Building the arms ────────────────────────────────────────────────────────────────────

interface Entry {
  arm: Arm;
  label: string;
  own: boolean;
  origin: ArmOrigin;
  runs: number;
  answers: MeasuredAnswer[];
}

const design = (manifest: Manifest): DesignRecord =>
  manifest.design ?? {
    file: '',
    sha256: '',
    beside: [],
    runsBy: {},
    maxDrawsBy: {},
    answerCaps: {},
    firstRewrites: [],
    secondJudge: null,
    versus: [],
  };

const runsIn = (manifest: Manifest, arm: Arm): number =>
  arm.kind === 'call' ? 1 : (manifest.design?.runsBy[armRef(arm)] ?? manifest.runs);

/**
 * Every arm of the measurements, each with its answers: the arms beside, oldest first, with
 * their starting drafts; then this measurement's, each refine arm after its starting draft
 * and its first rewrite; a first rewrite whose text is another measurement's comes first.
 */
const entriesOf = (input: FollowupInput): { entries: Entry[]; firstScores: ScoreRecord[] } => {
  const books = [...input.beside, input.own].map((loaded) => ({
    loaded,
    whole: withDerived(loaded),
    own: loaded === input.own,
  }));
  const made = books.map((book) =>
    book.whole.manifest.arms.map((arm): Entry => ({
      arm,
      label: book.loaded.manifest.label,
      own: book.own,
      origin:
        arm.kind !== 'draft'
          ? 'made'
          : book.loaded.manifest.arms.some((a) => sameArm(a, arm))
            ? 'screen'
            : 'draft',
      runs: runsIn(book.loaded.manifest, arm),
      answers: book.whole.answers.filter((a) => sameArm(a.arm, arm)),
    })),
  );
  const besideEntries = made.slice(0, -1).flat();
  const ownEntries = made[made.length - 1] ?? [];

  const rewrites: Entry[] = [];
  const taken: ScoreRecord[] = [];
  for (const arm of firstRewriteArms(design(input.own.manifest))) {
    if (arm.kind !== 'rewrite1') continue;
    const located = locateArm(input.own, input.beside, arm);
    const book = books.find((b) => b.loaded === located?.measurement);
    if (located === undefined || book === undefined) continue;
    const refined = book.whole.answers.filter((a) => sameArm(a.arm, refineArmOf(arm)));
    const answers = refined.flatMap((answer): MeasuredAnswer[] => {
      const first = firstRewriteAnswer(
        { problemId: answer.problemId, arm, run: answer.run },
        answer,
      );
      return first === undefined ? [] : [first];
    });
    // A first rewrite that is its draft, or the final answer, word for word takes the
    // scores that text was given where it was first scored: nothing is judged twice.
    for (const answer of answers) {
      const from = scoredAs(answer);
      if (from === null) continue;
      for (const score of book.whole.scores) {
        if (score.outcome !== 'scored' || answerId(score) !== answerId(from)) continue;
        taken.push({ ...score, arm, spentUsd: 0 });
      }
    }
    rewrites.push({
      arm,
      label: book.loaded.manifest.label,
      own: located.own,
      origin: 'rewrite1',
      runs: located.runs,
      answers,
    });
  }
  const ordered: Entry[] = [...rewrites.filter((r) => !r.own)];
  for (const entry of ownEntries) {
    for (const rewrite of rewrites) {
      if (rewrite.own && rewrite.arm.kind === 'rewrite1') {
        if (sameArm(entry.arm, refineArmOf(rewrite.arm))) ordered.push(rewrite);
      }
    }
    ordered.push(entry);
  }
  return {
    entries: [...besideEntries, ...ordered],
    firstScores: [...books.flatMap((book) => book.whole.scores), ...taken],
  };
};

/**
 * The same without the screen arms whose model the server did not list: such an arm was
 * left out, has no answer and gets no row; the header names it.
 */
const present = (
  input: FollowupInput,
  built: { entries: Entry[]; firstScores: ScoreRecord[] },
): { entries: Entry[]; firstScores: ScoreRecord[] } => {
  const sightings = input.own.manifest.ollama;
  const absent = new Set((sightings[sightings.length - 1]?.missing ?? []).map((m) => m.alias));
  return {
    ...built,
    entries: built.entries.filter(
      (e) =>
        !(e.own && e.arm.kind === 'draft' && absent.has(e.arm.alias) && e.answers.length === 0),
    ),
  };
};

interface Universe {
  manifest: Manifest;
  records: Indexed;
  summaries: Map<string, ArmSummary>;
}

/** The arms summarised as one measurement would be: each with its own number of runs. */
const universe = (
  base: Manifest,
  entries: readonly Entry[],
  scores: readonly ScoreRecord[],
): Universe => {
  const manifest: Manifest = {
    ...base,
    arms: entries.map((e) => e.arm),
    comparisons: [],
    design: {
      ...design(base),
      runsBy: Object.fromEntries(entries.map((e) => [armRef(e.arm), e.runs])),
    },
  };
  const answers = entries.flatMap((e) => e.answers);
  const names = new Set(entries.map((e) => armRef(e.arm)));
  const theirs = scores.filter((s) => names.has(armRef(s.arm)));
  const summary = summarise(manifest, answers, theirs);
  return {
    manifest,
    records: indexed(manifest, answers, theirs),
    summaries: new Map(summary.arms.map((a) => [armRef(a.arm), a])),
  };
};

/** The same scores with the share of the points on `correctness` in place of the whole rubric's. */
const onCorrectness = (
  scores: readonly ScoreRecord[],
  problemOf: ReadonlyMap<string, Problem>,
): ScoreRecord[] =>
  scores.flatMap((score): ScoreRecord[] => {
    if (score.outcome !== 'scored') return [];
    const only = (problemOf.get(score.problemId)?.rubric ?? []).filter((c) => c.id === CORRECTNESS);
    const percent = pointsPercent(only, score.scores);
    return percent === null ? [] : [{ ...score, percent }];
  });

// ── Arithmetic ───────────────────────────────────────────────────────────────────────────

const stats = (values: readonly number[]): StepThinking['thinkingTokens'] =>
  values.length === 0
    ? null
    : {
        min: Math.min(...values),
        median: median(values) ?? 0,
        max: Math.max(...values),
        mean: mean(values) ?? 0,
      };

/** What an answer cost to make, in dollars, calls and time, as if its arm had run alone. */
const perAnswerOf = (entry: Entry): PerAnswer => {
  const took = entry.answers.flatMap((answer) => {
    if (answer.outcome === 'failed') return [];
    const detail = answer.detail;
    if (detail.kind === 'call') {
      return [{ costUsd: answer.spentUsd, calls: detail.attempts, ms: detail.latencyMs }];
    }
    if (detail.kind === 'swarm') {
      return [{ costUsd: answer.spentUsd, calls: detail.calls.made, ms: detail.elapsedMs }];
    }
    if (detail.kind === 'sample' || entry.origin !== 'rewrite1') {
      return [{ costUsd: detail.costUsd, calls: detail.calls, ms: detail.elapsedMs }];
    }
    // The first rewrite: the draws looked at, the first critique and the rewrite after it.
    const round = detail.rounds[0];
    const steps = [
      ...detail.drafts.map((d) => ({ costUsd: d.costUsd, calls: d.calls, ms: d.latencyMs })),
      ...(round === undefined
        ? []
        : [
            {
              costUsd: round.critique.costUsd,
              calls: round.critique.attempts,
              ms: round.critique.latencyMs,
            },
            ...(round.revision === null
              ? []
              : [
                  {
                    costUsd: round.revision.costUsd,
                    calls: round.revision.attempts,
                    ms: round.revision.latencyMs,
                  },
                ]),
          ]),
    ];
    return [
      {
        costUsd: steps.reduce((sum, s) => sum + s.costUsd, 0),
        calls: steps.reduce((sum, s) => sum + s.calls, 0),
        ms: steps.reduce((sum, s) => sum + s.ms, 0),
      },
    ];
  });
  const ms = mean(took.map((t) => t.ms));
  return {
    answers: took.length,
    costUsd: mean(took.map((t) => t.costUsd)),
    calls: mean(took.map((t) => t.calls)),
    minutes: ms === null ? null : ms / 60_000,
  };
};

const correlationOf = (pairs: readonly JudgedAnswer[]): number | null => {
  if (pairs.length < 3) return null;
  const meanFirst = mean(pairs.map((p) => p.first)) ?? 0;
  const meanSecond = mean(pairs.map((p) => p.second)) ?? 0;
  let both = 0;
  let first = 0;
  let second = 0;
  for (const pair of pairs) {
    both += (pair.first - meanFirst) * (pair.second - meanSecond);
    first += (pair.first - meanFirst) ** 2;
    second += (pair.second - meanSecond) ** 2;
  }
  return first === 0 || second === 0 ? null : both / Math.sqrt(first * second);
};

const gapOf = (pairs: readonly JudgedAnswer[]): JudgeGap => {
  const deltas = pairs.map((p) => p.second - p.first);
  return {
    answers: pairs.length,
    meanDelta: mean(deltas),
    meanAbsolute: mean(deltas.map(Math.abs)),
    sd: sampleSd(deltas),
    largest: deltas.length === 0 ? null : Math.max(...deltas.map(Math.abs)),
    correlation: correlationOf(pairs),
  };
};

/** Judge calls a list of arms asks for, and what has come of them. */
const countScores = (
  entries: readonly Entry[],
  scores: readonly ScoreRecord[],
  each: number,
): ScoreCounts => {
  const wanted = new Set<string>();
  let taken = 0;
  for (const entry of entries) {
    for (const answer of entry.answers) {
      if (answer.outcome !== 'answered') continue;
      if (scoredAs(answer) !== null) taken += 1;
      else wanted.add(answerId(answer));
    }
  }
  const given = scores.filter((s) => wanted.has(answerId(s)) && s.score <= each);
  const scored = given.filter((s) => s.outcome === 'scored').length;
  const failed = given.filter((s) => s.outcome === 'failed').length;
  const expected = wanted.size * each;
  return {
    expected,
    scored,
    failed,
    missing: expected - scored - failed,
    taken,
    spentUsd: scores.reduce((sum, s) => sum + s.spentUsd, 0),
  };
};

/** The arms within this many points of the best mean are the leaders the ceiling is read on. */
const LEADERS_WITHIN_POINTS = 5;
/** And no more than this many of them: the table has a column for each. */
const MOST_LEADERS = 8;

// ── The summary ──────────────────────────────────────────────────────────────────────────

export const summariseFollowup = (input: FollowupInput): FollowupSummary => {
  const { manifest } = input.own;
  const spec = design(manifest);
  const problemOf = new Map(input.problems.map((p) => [p.id, p]));
  const stageOne = summariseStrategies({ ...input.own, problems: input.problems, beside: null });
  const { entries, firstScores } = present(input, entriesOf(input));
  const all = universe(manifest, entries, firstScores);

  const rows = entries.flatMap((entry): FollowupRow[] => {
    const summary = all.summaries.get(armRef(entry.arm));
    if (summary === undefined) return [];
    return [
      {
        arm: entry.arm,
        label: entry.label,
        own: entry.own,
        origin: entry.origin,
        runs: entry.runs,
        summary,
        perAnswer: perAnswerOf(entry),
        criteria: criteriaOf(all.records, entry.arm, problemOf),
      },
    ];
  });

  // The comparisons the design lists, under the first judge.
  const versus: FollowupVersus[] = [];
  const pending: VersusSpec[] = [];
  const compare = (within: Universe, item: VersusSpec): ArmComparison | null => {
    const arm = within.summaries.get(armRef(item.arm));
    const against = within.summaries.get(armRef(item.against));
    if (arm === undefined || against === undefined) return null;
    return compareArms(arm, against, item.pairing, manifest.problemIds);
  };
  for (const item of spec.versus) {
    const made = compare(all, item);
    if (made === null || made.n === 0) pending.push(item);
    else versus.push({ ...made, group: item.group });
  }

  // The second judge: its arms under each judge, on every criterion and on correctness.
  let judges: TwoJudges | null = null;
  let second: ScoreCounts | null = null;
  if (spec.secondJudge !== null) {
    const panel = spec.secondJudge.arms.flatMap((arm) => {
      const entry = entries.find((e) => sameArm(e.arm, arm));
      return entry === undefined ? [] : [entry];
    });
    second = countScores(panel, input.secondScores, spec.secondJudge.scores);
    const takenSecond = panel.flatMap((entry) =>
      entry.answers.flatMap((answer): ScoreRecord[] => {
        const from = scoredAs(answer);
        if (from === null) return [];
        return input.secondScores
          .filter((s) => s.outcome === 'scored' && answerId(s) === answerId(from))
          .map((s) => ({ ...s, arm: answer.arm, spentUsd: 0 }));
      }),
    );
    const secondScores = [...input.secondScores, ...takenSecond];
    if (secondScores.some((s) => s.outcome === 'scored')) {
      const first = universe(manifest, panel, firstScores);
      const other = universe(manifest, panel, secondScores);
      const firstCorrect = universe(manifest, panel, onCorrectness(firstScores, problemOf));
      const otherCorrect = universe(manifest, panel, onCorrectness(secondScores, problemOf));
      const pairOf = (entry: Entry): JudgedAnswer[] =>
        entry.answers.flatMap((answer): JudgedAnswer[] => {
          const id = answerId(answer);
          const a = mean((first.records.scoresOf.get(id) ?? []).map((s) => s.percent));
          const b = mean((other.records.scoresOf.get(id) ?? []).map((s) => s.percent));
          return a === null || b === null ? [] : [{ id, first: a, second: b }];
        });
      const answers = panel.flatMap(pairOf);
      const spreads = panel.flatMap((entry) =>
        entry.answers.flatMap((answer) => {
          const given = first.records.scoresOf.get(answerId(answer)) ?? [];
          const [one, two] = given;
          return one === undefined || two === undefined
            ? []
            : [Math.abs(one.percent - two.percent)];
        }),
      );
      const empty: ArmComparison = {
        arm: { kind: 'call', alias: '' },
        against: { kind: 'call', alias: '' },
        pairing: 'problem',
        rows: [],
        n: 0,
        meanDelta: null,
        sdDelta: null,
        seDelta: null,
        ahead: 0,
        behind: 0,
        level: 0,
        verdict: 'unknown',
      };
      const inPanel = (arm: Arm): boolean => panel.some((e) => sameArm(e.arm, arm));
      const judged = input.secondScores.flatMap((s) => (s.outcome === 'scored' ? [s.usage] : []));
      judges = {
        alias: spec.secondJudge.alias,
        thinking: {
          calls: judged.length,
          thought: judged.filter((u) => u.reasoningTokens > 0).length,
          tokens: stats(judged.map((u) => u.reasoningTokens)),
          roomTokens: spec.secondJudge.thinkingRoomTokens,
        },
        arms: panel.flatMap((entry): JudgedArm[] => {
          const a = first.summaries.get(armRef(entry.arm));
          const b = other.summaries.get(armRef(entry.arm));
          if (a === undefined || b === undefined) return [];
          return [
            {
              arm: entry.arm,
              label: entry.label,
              first: a,
              second: b,
              firstCorrectness:
                firstCorrect.summaries.get(armRef(entry.arm))?.overProblems.mean ?? null,
              secondCorrectness:
                otherCorrect.summaries.get(armRef(entry.arm))?.overProblems.mean ?? null,
              gap: gapOf(pairOf(entry)),
            },
          ];
        }),
        pairs: spec.versus
          .filter((item) => inPanel(item.arm) && inPanel(item.against))
          .map((item) => ({
            spec: item,
            first: compare(first, item) ?? empty,
            second: compare(other, item) ?? empty,
            firstCorrectness: compare(firstCorrect, item) ?? empty,
            secondCorrectness: compare(otherCorrect, item) ?? empty,
          })),
        gap: gapOf(answers),
        firstAgainstItself: mean(spreads),
        answers,
      };
    }
  }

  // The screen: what the pool drew for each model asked for by name, and how long it took.
  const screen = entries.flatMap((entry): ScreenRow[] => {
    if (!entry.own || entry.origin !== 'screen' || entry.arm.kind !== 'draft') return [];
    const alias = entry.arm.alias;
    const draws = input.own.drafts.flatMap((d) =>
      d.alias === alias && d.outcome !== 'failed' ? [d] : [],
    );
    const answered = entry.answers.filter((a) => a.outcome === 'answered').length;
    const times = draws.map((d) => (d.elapsedMs > 0 ? d.elapsedMs : d.detail.latencyMs));
    const total = times.reduce((sum, ms) => sum + ms, 0);
    const medianMs = median(times);
    return [
      {
        arm: entry.arm,
        alias,
        pool: poolCountsOf(
          manifest.problemIds,
          entry.runs,
          input.own.drafts,
          alias,
          1,
          maxDrawsFor(manifest, alias),
        ),
        maxDraws: maxDrawsFor(manifest, alias),
        answered,
        minutesPerAnswer: answered === 0 ? null : total / answered / 60_000,
        secondsPerDraw: medianMs === null ? null : medianMs / 1_000,
        longestDrawSeconds: times.length === 0 ? null : Math.max(...times) / 1_000,
        failures: input.own.drafts.flatMap((d): Flagged[] =>
          d.alias === alias && d.outcome === 'failed'
            ? [
                {
                  id: `${d.problemId}/${alias} run ${String(d.run)} draw ${String(d.index)}`,
                  note: `${d.why}${d.tries > 1 ? ` (tried ${String(d.tries)} times)` : ''}`,
                },
              ]
            : [],
        ),
      },
    ];
  });

  // Thinking, call by call: the call arms that think, and each step of a refine arm that does.
  type Tokens = { outputTokens: number; reasoningTokens: number };
  const thinkingRow = (
    arm: Arm,
    name: StepThinking['step'],
    usages: readonly Tokens[],
    ownAllowance: number | null,
    /** Attempts counted as cut off for their text, where the records count them; else read off the replies. */
    cutOff: number | null,
  ): StepThinking => ({
    arm,
    step: name,
    calls: usages.length,
    thinkingTokens: stats(usages.map((u) => u.reasoningTokens)),
    meanOutputTokens: mean(usages.map((u) => u.outputTokens)),
    withoutThinking: usages.filter((u) => u.reasoningTokens === 0).length,
    ownAllowance,
    pastOwnAllowance:
      cutOff ??
      (ownAllowance === null
        ? 0
        : usages.filter((u) => u.outputTokens - u.reasoningTokens > ownAllowance).length),
  });
  const thinking = manifest.arms.flatMap((arm): StepThinking[] => {
    if (arm.kind === 'call') {
      const details = input.own.answers.flatMap((a) =>
        sameArm(a.arm, arm) && a.outcome !== 'failed' && a.detail.kind === 'call' ? [a.detail] : [],
      );
      const thought = details.filter((d) => d.thinkingRoomTokens > 0);
      if (thought.length === 0) return [];
      return [
        thinkingRow(
          arm,
          'call',
          thought.map((d) => d.usage),
          thought[0]?.maxOutputTokens ?? null,
          thought.reduce((sum, d) => sum + d.overlongAttempts, 0),
        ),
      ];
    }
    if (arm.kind !== 'refine') return [];
    const details = input.own.answers.flatMap((a) =>
      sameArm(a.arm, arm) && a.outcome !== 'failed' && a.detail.kind === 'refine' ? [a.detail] : [],
    );
    const drafts = input.own.drafts.flatMap((d) =>
      d.alias === arm.writer && d.outcome !== 'failed' && d.detail.thinkingRoomTokens > 0
        ? [d.detail]
        : [],
    );
    const critiques = details.flatMap((d) => d.rounds.map((r) => r.critique.usage));
    const rewrites = details.flatMap((d) =>
      d.rounds.flatMap((r) => (r.revision === null ? [] : [r.revision.usage])),
    );
    const answerAllowance = drafts[0]?.maxOutputTokens ?? null;
    const steps = [
      thinkingRow(
        arm,
        'draft',
        drafts.map((d) => d.usage),
        answerAllowance,
        drafts.reduce((sum, d) => sum + d.overlongAttempts, 0),
      ),
      thinkingRow(arm, 'critique', critiques, CRITIQUE_MAX_OUTPUT_TOKENS, null),
      thinkingRow(arm, 'rewrite', rewrites, answerAllowance, null),
    ];
    return steps.some((step) => (step.thinkingTokens?.max ?? 0) > 0) ? steps : [];
  });

  // Where the rubric has run out: the arms within a few points of the best, problem by problem.
  const scored = rows.filter((r) => r.summary.overProblems.mean !== null);
  const best = Math.max(0, ...scored.map((r) => r.summary.overProblems.mean ?? 0));
  const leaders = scored
    .filter((r) => (r.summary.overProblems.mean ?? 0) >= best - LEADERS_WITHIN_POINTS)
    .sort((a, b) => (b.summary.overProblems.mean ?? 0) - (a.summary.overProblems.mean ?? 0))
    .slice(0, MOST_LEADERS);
  const ceiling = manifest.problemIds.map((problemId): CeilingRow => {
    const scores = leaders.map(
      (r) => r.summary.cells.find((c) => c.problemId === problemId)?.mean ?? null,
    );
    return { problemId, scores, at100: scores.filter((s) => s === 100).length };
  });

  const firstJudged = entries.filter((e) => e.own || e.origin === 'rewrite1');
  return {
    stageOne,
    rows,
    versus,
    pending,
    judges,
    screen,
    thinking,
    leaders: leaders.map((r) => r.arm),
    ceiling,
    first: countScores(
      firstJudged.filter((e) => e.own || e.origin === 'rewrite1'),
      input.own.scores,
      manifest.scoresPerAnswer,
    ),
    second,
  };
};

// ── Markdown ─────────────────────────────────────────────────────────────────────────────

const ref = (arm: Arm): string => `\`${armRef(arm)}\``;

const dev = (problemId: string): string =>
  `${problemId}${DEVELOPMENT_SET.includes(problemId) ? ' (dev)' : ''}`;

const side = (score: number | null, runs: readonly number[]): string =>
  score === null
    ? '—'
    : runs.length < 2
      ? num(score)
      : `${num(score)} (${runs.map((r) => num(r)).join(', ')})`;

/** An arm as a table names it: where its text is from, and what kind of arm it is. */
const named = (row: Pick<FollowupRow, 'arm' | 'label' | 'own' | 'origin'>): string => {
  const notes = [
    ...(row.own ? [] : [row.origin === 'rewrite1' ? `text of ${row.label}` : row.label]),
    ...(row.origin === 'draft' ? ['starting drafts'] : []),
    ...(row.origin === 'rewrite1' ? ['first rewrites'] : []),
    ...(row.origin === 'screen' ? ['screen'] : []),
  ];
  return notes.length === 0 ? ref(row.arm) : `${ref(row.arm)} · ${notes.join(', ')}`;
};

const inErrors = (c: Pick<ArmComparison, 'meanDelta' | 'seDelta'>): string =>
  c.meanDelta === null || c.seDelta === null || c.seDelta === 0
    ? '—'
    : num(c.meanDelta / c.seDelta);

const how = (pairing: ArmComparison['pairing']): string =>
  pairing === 'run' ? 'same run, paired' : 'by problem, not paired';

const brief = (c: ArmComparison): string =>
  c.n === 0 ? '—' : `${signed(c.meanDelta)} ± ${num(c.seDelta)} (n ${String(c.n)})`;

const SHORT_VERDICT: Record<ArmComparison['verdict'], string> = {
  ahead: 'ahead',
  behind: 'behind',
  inside: 'not established',
  unknown: 'too few',
};

/** Whether the record holds a change of server: another version, or another digest behind a tag. */
const serverChanged = (sightings: readonly OllamaSighting[]): boolean =>
  sightings.some((later, i) =>
    sightings.slice(0, i).some(
      (earlier) =>
        earlier.version !== later.version ||
        Object.entries(earlier.models).some(([alias, model]) => {
          const now = later.models[alias];
          return now !== undefined && now.digest !== model.digest;
        }),
    ),
  );

const sightingLines = (sightings: readonly OllamaSighting[]): string[] => {
  const last = sightings[sightings.length - 1];
  if (last === undefined) return [];
  const changed = serverChanged(sightings);
  const lines = [
    `- Ollama: version ${last.version}, seen ${last.at}${changed ? `; **the server’s version or a model’s digest changed while the measurement was made** (${sightings.map((s) => `${s.version} at ${s.at}`).join(', ')})` : ''}`,
  ];
  for (const [alias, model] of Object.entries(last.models)) {
    lines.push(
      `  - \`${alias}\`: \`${model.model}\`, digest \`${model.digest.slice(0, 12)}\`${model.quantization === null ? '' : `, ${model.quantization}`}${model.sizeBytes === null ? '' : `, ${num(model.sizeBytes / 1e9)} GB`}`,
    );
  }
  for (const gone of last.missing) {
    lines.push(
      `  - **Not listed by the server, so its arm was left out:** \`${gone.alias}\` (\`${gone.model}\`); nothing was pulled`,
    );
  }
  return lines;
};

export const renderFollowupReport = (input: FollowupInput, summary: FollowupSummary): string => {
  const { manifest } = input.own;
  const spec = design(manifest);
  const lines: string[] = [];
  const rowOf = (arm: Arm): FollowupRow | undefined =>
    summary.rows.find((r) => sameArm(r.arm, arm));
  const name = (arm: Arm): string => {
    const row = rowOf(arm);
    return row === undefined ? ref(arm) : named(row);
  };

  lines.push(`# Measurement: ${manifest.label}`, '');
  lines.push(`- Design: \`${spec.file}\` (${spec.sha256.slice(0, 8)})`);
  lines.push(
    `- Arms generated: ${manifest.arms.map(ref).join(', ')}; ${String(manifest.runs)} runs per problem for a sample or refine arm, one answer for a call arm and for a screen arm`,
  );
  for (const [what, model] of Object.entries(manifest.models)) lines.push(`  - ${what}: ${model}`);
  const derived = summary.rows.filter(
    (r) => r.origin === 'rewrite1' || (r.own && r.origin === 'draft'),
  );
  if (derived.length > 0) {
    lines.push(
      `- Derived, not generated: ${derived.map(named).join(', ')}. A starting draft is the draw its run’s refinement began from; a first rewrite is the answer as it stood after one round of critique and rewrite`,
    );
  }
  for (const other of input.beside) {
    lines.push(
      `- Beside it: \`${other.manifest.label}\` (${other.manifest.arms.map(ref).join(', ')}), read from that measurement’s records; nothing of it was generated again, scored again by the first judge, or written to`,
    );
  }
  if (spec.secondJudge !== null) {
    lines.push(
      `- Second judge: \`${spec.secondJudge.alias}\`, ${String(spec.secondJudge.scores)} score(s) for each answer of ${spec.secondJudge.arms.map(ref).join(', ')}, with the first judge’s prompt and schema. Its scores are kept apart: every figure below is the first judge’s unless its section says otherwise, and the two never share a mean`,
    );
  }
  const caps = Object.entries(spec.answerCaps);
  lines.push(
    `- Problems: ${String(manifest.problemIds.length)}; every answer asked for about ${String(manifest.wordBudget)} words with the same sentence; each answer capped at ${usd(manifest.runCapUsd)}, its drafts counted${caps.length === 0 ? '' : `, except ${caps.map(([arm, cap]) => `\`${arm}\` at ${usd(cap)}`).join(', ')}`}`,
  );
  lines.push(
    `- Scoring: each answer alone against the rubric, ${String(manifest.scoresPerAnswer)} times by the first judge, blind to the arm; nothing is judged pairwise`,
  );
  lines.push(...sightingLines(manifest.ollama));
  if (manifest.prompts !== null) {
    lines.push(
      `- Prompts: ${Object.entries(manifest.prompts)
        .map(([what, p]) => `\`${what}.md\` version ${String(p.version)} (${p.sha256.slice(0, 8)})`)
        .join(', ')}`,
    );
  }
  const commits = summary.stageOne.own.commits;
  lines.push(
    `- Commit: ${commits.length === 0 ? (manifest.commit ?? 'unknown') : commits.map((c) => `\`${c}\``).join(', ')}${commits.length > 1 ? ' (**the answers were made on more than one commit**)' : ''}`,
  );
  const generateUsd = summary.stageOne.spent.answersUsd + summary.stageOne.spent.draftsUsd;
  const capped = (cap: number | null): string => (cap === null ? '' : ` of a ${usd(cap)} cap`);
  lines.push(
    `- Spent: answers ${usd(generateUsd)}${capped(manifest.caps.generateUsd)}; first judge ${usd(summary.first.spentUsd)}${capped(manifest.caps.scoreUsd)}${summary.second === null ? '' : `; second judge ${usd(summary.second.spentUsd)}${capped(spec.secondJudge?.capUsd ?? null)}`}`,
  );
  if (manifest.fake) {
    lines.push('- **Scripted models (`--fake`): nothing here measures anything.**');
  }
  lines.push('');

  // Stage 1.
  lines.push(...renderStageOne(manifest, summary.stageOne));
  if (summary.screen.length > 0) {
    lines.push(
      `**The screen.** One answer per problem for each model: the first draw that is not void, each draw the call arm’s call with its one retry, ${[...new Set(summary.screen.map((s) => String(s.maxDraws)))].join(' or ')} draws at most. A draw is void when it is under half the words asked for after its retry, or when a model that thinks spent its whole allowance thinking and wrote no paragraph. Minutes per answer count every draw made for the model, the void ones and a model’s loading included, by the clock.`,
      '',
    );
    lines.push(
      ...table(
        [
          'Screen arm',
          'Problems answered',
          'Draws',
          'Void',
          'Failed',
          'Took a second attempt',
          'Answers from a later draw',
          'Problems with no answer',
          'Words min / median / max',
          'Minutes per answer',
          'Seconds per draw, median',
          'Longest draw, seconds',
        ],
        summary.screen.map((s) => [
          ref(s.arm),
          `${String(s.answered)} of ${String(manifest.problemIds.length)}`,
          String(s.pool.drawn),
          String(s.pool.void),
          String(s.pool.failed),
          String(s.pool.retried),
          String(s.pool.start.later),
          String(s.pool.start.none + s.pool.start.unknown),
          s.pool.words === null
            ? '—'
            : `${String(s.pool.words.min)} / ${num(s.pool.words.median, 0)} / ${String(s.pool.words.max)}`,
          num(s.minutesPerAnswer),
          num(s.secondsPerDraw, 0),
          num(s.longestDrawSeconds, 0),
        ]),
      ),
      '',
    );
    const failures = summary.screen.flatMap((s) => s.failures);
    if (failures.length > 0) {
      lines.push('**Draws of the screen that failed**', '');
      for (const item of failures) lines.push(`- \`${item.id}\`: ${cell(item.note)}`);
      lines.push('');
    }
  }
  if (summary.thinking.length > 0) {
    lines.push(
      'Thinking, call by call, for the arms whose model thinks. Thinking is billed as output, so each call has room for it on top of its own allowance. The model decides how much to think, and may not think at all. The room is for thinking: a reply whose own text, its output less its thinking, is longer than the call’s own allowance counts as cut off at that allowance. A call or a draft is then asked for once more and is void if it does it again; a rewrite is not kept, and the version before it stands. A critique is not an answer: its replies past the allowance are counted, and nothing more. The last column counts such replies, discarded attempts included.',
      '',
    );
    lines.push(
      ...table(
        [
          'Arm',
          'Step',
          'Replies on record',
          'Thinking tokens: min / median / max',
          'mean',
          'Mean output tokens billed',
          'Replies that did not think',
          'Own allowance',
          'Replies whose text alone ran past it',
        ],
        summary.thinking.map((t) => [
          ref(t.arm),
          t.step,
          String(t.calls),
          t.thinkingTokens === null
            ? '—'
            : `${String(t.thinkingTokens.min)} / ${num(t.thinkingTokens.median, 0)} / ${String(t.thinkingTokens.max)}`,
          num(t.thinkingTokens?.mean ?? null, 0),
          num(t.meanOutputTokens, 0),
          String(t.withoutThinking),
          t.ownAllowance === null ? '—' : String(t.ownAllowance),
          String(t.pastOwnAllowance),
        ]),
      ),
      '',
    );
  }

  // Stage 2.
  lines.push('## Stage 2: the scores', '');
  const counted = (counts: ScoreCounts, each: number, who: string): string =>
    `${who}: ${String(counts.scored)} of ${String(counts.expected)} scores given (${String(each)} for each answer that is judged); ${String(counts.failed)} failed, ${String(counts.missing)} not yet given; ${String(counts.taken)} answer(s) are another answer word for word and take its scores.`;
  lines.push(counted(summary.first, manifest.scoresPerAnswer, 'First judge'), '');
  if (summary.second !== null && spec.secondJudge !== null) {
    lines.push(
      counted(
        summary.second,
        spec.secondJudge.scores,
        `Second judge \`${spec.secondJudge.alias}\``,
      ),
      '',
    );
  }
  if (summary.first.scored === 0) {
    lines.push(
      'No answer has been scored yet: the sections below appear once stage 2 has run.',
      '',
    );
    return lines.join('\n');
  }

  // The headline.
  lines.push('## Every arm', '');
  lines.push(
    'Rubric score in percent under the first judge. An answer’s score is the mean of its scores; an arm’s score on a problem is the mean over its answers; the mean and the spread are over problems. Cost, calls and minutes are per answer made, and count the drafts an answer used, as if its arm had run alone; minutes are the calls’ own latencies added up. For a starting draft and a screen arm they are those of the draw that is the answer; the screen table above has the time with every draw counted. An arm marked with a measurement’s name is that measurement’s, from its own records.',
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
        'Answers at 100 %',
        'Median words',
        'Cost per answer',
        'Calls',
        'Minutes',
      ],
      summary.rows.map((r) => {
        const a = r.summary;
        const words = r.summary.counts.words;
        return [
          named(r),
          `**${num(a.overProblems.mean)}**`,
          num(a.overProblems.sd),
          a.overProblems.mean === null
            ? '—'
            : `${num(a.overProblems.min)} to ${num(a.overProblems.max)}`,
          String(a.overProblems.n),
          `${String(a.ceiling.answersAt100)} of ${String(a.ceiling.answersScored)}`,
          words === null ? '—' : num(words.median, 0),
          r.perAnswer.costUsd === null ? '—' : usd(r.perAnswer.costUsd),
          num(r.perAnswer.calls),
          num(r.perAnswer.minutes),
        ];
      }),
    ),
    '',
  );

  // Verdicts.
  const groups = [...new Set(spec.versus.map((v) => v.group))];
  if (summary.versus.length > 0) {
    lines.push('## Verdicts', '');
    lines.push(
      'Every comparison the design lists, under the first judge. Δ is the first arm minus the second, in points; a difference within two standard errors of zero is not established by this measurement, whichever way it points.',
      '',
    );
    lines.push(
      ...table(
        [
          'Question',
          'Arm',
          'Against',
          'How',
          'Problems',
          'Mean Δ',
          'Standard error',
          'Δ in standard errors',
          'Verdict',
        ],
        groups.flatMap((group) =>
          summary.versus
            .filter((v) => v.group === group)
            .map((v) => [
              cell(group),
              name(v.arm),
              name(v.against),
              how(v.pairing),
              String(v.n),
              `**${signed(v.meanDelta)}**`,
              num(v.seDelta),
              inErrors(v),
              VERDICT_WORDS[v.verdict],
            ]),
        ),
      ),
      '',
    );
    if (summary.pending.length > 0) {
      lines.push(
        `Not yet scored on both sides: ${summary.pending.map((v) => `${ref(v.arm)} against ${ref(v.against)}`).join('; ')}.`,
        '',
      );
    }

    lines.push('## What cannot be told apart', '');
    const inside = summary.versus.filter((v) => v.verdict === 'inside' || v.verdict === 'unknown');
    if (inside.length === 0) {
      lines.push('Every comparison above is outside two standard errors.', '');
    } else {
      lines.push(
        `Of the ${String(summary.versus.length)} comparisons, ${String(inside.length)} are inside two standard errors. This measurement does not tell these arms apart, whichever has the higher mean:`,
        '',
      );
      for (const group of groups) {
        const these = inside.filter((v) => v.group === group);
        if (these.length === 0) continue;
        lines.push(`- **${cell(group)}**`);
        for (const v of these) {
          lines.push(
            `  - ${ref(v.arm)} and ${ref(v.against)}: Δ ${signed(v.meanDelta)}, standard error ${num(v.seDelta)}, ${String(v.n)} problems`,
          );
        }
      }
      lines.push('');
    }
  }

  // The ceiling.
  if (summary.leaders.length > 0) {
    lines.push('## Where the rubric has run out', '');
    const leaders = summary.leaders.flatMap((arm) => {
      const row = rowOf(arm);
      return row === undefined ? [] : [row];
    });
    const full = summary.ceiling.filter((c) => c.at100 >= 2);
    lines.push(
      `The leading arms, those within ${String(LEADERS_WITHIN_POINTS)} points of the best mean (${String(MOST_LEADERS)} at most), problem by problem. A score of 100 % is the most the rubric can give: where several of these arms have it, the rubric cannot show which answer is better.`,
      '',
    );
    lines.push(
      ...table(
        ['Problem', ...leaders.map((r) => ref(r.arm)), 'Leading arms at 100 %'],
        summary.ceiling.map((c) => [
          dev(c.problemId),
          ...c.scores.map((s) => (s === 100 ? '**100.0**' : num(s))),
          String(c.at100),
        ]),
      ),
      '',
    );
    lines.push(
      full.length === 0
        ? 'On no problem do two of the leading arms both score 100 %.'
        : `**The rubric has run out on ${String(full.length)} of ${String(summary.ceiling.length)} problems** (${full.map((c) => c.problemId).join(', ')}): two or more of the leading arms score 100 % there, so a difference between them can only come from the other ${String(summary.ceiling.length - full.length)}.`,
      '',
    );
    lines.push(
      ...table(
        ['Leading arm', 'Mean', 'Answers at 100 %', 'Problems at 100 %'],
        leaders.map((r) => [
          named(r),
          num(r.summary.overProblems.mean),
          `${String(r.summary.ceiling.answersAt100)} of ${String(r.summary.ceiling.answersScored)}`,
          String(r.summary.cells.filter((c) => c.mean === 100).length),
        ]),
      ),
      '',
    );
  }

  // The two judges.
  if (summary.judges !== null) {
    const j = summary.judges;
    lines.push('## The two judges', '');
    lines.push(
      `The first judge scored every answer twice; \`${j.alias}\` scored the answers of these arms once, with the same prompt and schema and room to think. A row gives an arm under each judge; no figure mixes the two. Correctness is the share of the points on the rubric’s \`${CORRECTNESS}\` criterion, over the problems whose rubric has it.`,
      '',
    );
    lines.push(
      ...table(
        [
          'Arm',
          'Mean, first judge',
          `Mean, ${j.alias}`,
          'Correctness, first judge',
          `Correctness, ${j.alias}`,
          'Answers both scored',
          `${j.alias} − first, mean`,
          'mean absolute',
          'largest',
        ],
        j.arms.map((a) => [
          `${ref(a.arm)} · ${a.label}`,
          `**${num(a.first.overProblems.mean)}**`,
          `**${num(a.second.overProblems.mean)}**`,
          num(a.firstCorrectness),
          num(a.secondCorrectness),
          String(a.gap.answers),
          signed(a.gap.meanDelta),
          num(a.gap.meanAbsolute),
          num(a.gap.largest),
        ]),
      ),
      '',
    );
    lines.push(
      j.thinking.roomTokens === 0
        ? `\`${j.alias}\` was given no room to think.`
        : `**How much the second judge thought:** ${String(j.thinking.thought)} of its ${String(j.thinking.calls)} calls thought at all; thinking tokens a call, min / median / max ${j.thinking.tokens === null ? '—' : `${String(j.thinking.tokens.min)} / ${num(j.thinking.tokens.median, 0)} / ${String(j.thinking.tokens.max)}`}, mean ${num(j.thinking.tokens?.mean ?? null, 0)}, of ${String(j.thinking.roomTokens)} it had room for. The model decides how much to think.`,
      '',
    );
    lines.push(
      `Answer by answer, over ${String(j.gap.answers)} answers: \`${j.alias}\` minus the first judge is ${signed(j.gap.meanDelta)} points on average (SD ${num(j.gap.sd)}); the two differ by ${num(j.gap.meanAbsolute)} points on average and by ${num(j.gap.largest)} at most; their scores correlate at r = ${num(j.gap.correlation, 2)}. For scale, the first judge’s own two scores of one of these answers differ by ${num(j.firstAgainstItself)} points on average.`,
      '',
    );
    lines.push(
      'The comparisons between these arms, under each judge. Δ is the first arm minus the second, then its standard error and the problems it is over.',
      '',
    );
    lines.push(
      ...table(
        [
          'Arm',
          'Against',
          'How',
          'First judge: Δ',
          'verdict',
          `${j.alias}: Δ`,
          'verdict',
          'First judge, correctness: Δ',
          'verdict',
          `${j.alias}, correctness: Δ`,
          'verdict',
        ],
        j.pairs.map((p) => [
          ref(p.spec.arm),
          ref(p.spec.against),
          how(p.spec.pairing),
          brief(p.first),
          SHORT_VERDICT[p.first.verdict],
          brief(p.second),
          SHORT_VERDICT[p.second.verdict],
          brief(p.firstCorrectness),
          SHORT_VERDICT[p.firstCorrectness.verdict],
          brief(p.secondCorrectness),
          SHORT_VERDICT[p.secondCorrectness.verdict],
        ]),
      ),
      '',
    );
    const moved = j.pairs.filter((p) => p.first.verdict !== p.second.verdict);
    lines.push(
      moved.length === 0
        ? 'Every one of these comparisons has the same verdict under both judges.'
        : `The verdict differs between the judges for: ${moved.map((p) => `${ref(p.spec.arm)} against ${ref(p.spec.against)} (${SHORT_VERDICT[p.first.verdict]} under the first, ${SHORT_VERDICT[p.second.verdict]} under \`${j.alias}\`)`).join('; ')}.`,
      '',
    );
  }

  // A refinement round by round: what each round adds, and what it costs.
  const staged = spec.firstRewrites.flatMap((arm) => {
    if (arm.kind !== 'refine') return [];
    const draft = rowOf({ kind: 'draft', alias: arm.writer });
    const first = rowOf({ kind: 'rewrite1', writer: arm.writer, critic: arm.critic });
    const last = rowOf(arm);
    return draft === undefined || first === undefined || last === undefined
      ? []
      : [{ draft, first, last }];
  });
  if (staged.length > 0) {
    lines.push('## Round by round', '');
    lines.push(
      'A refine arm’s answer as it stood at each stage of the same runs: the starting draft, the first rewrite, and the final answer, which is the second rewrite where a second round was made. Δ is against the stage before it, paired by run. Cost, calls and minutes are what an answer had taken by that stage.',
      '',
    );
    const step = (row: FollowupRow, before: FollowupRow | null, stage: string): string[] => {
      const v =
        before === null
          ? undefined
          : summary.versus.find(
              (x) =>
                sameArm(x.arm, row.arm) && sameArm(x.against, before.arm) && x.pairing === 'run',
            );
      return [
        named(row),
        stage,
        `**${num(row.summary.overProblems.mean)}**`,
        v === undefined ? '—' : brief(v),
        v === undefined ? '—' : SHORT_VERDICT[v.verdict],
        row.perAnswer.costUsd === null ? '—' : usd(row.perAnswer.costUsd),
        num(row.perAnswer.calls),
        num(row.perAnswer.minutes),
        row.summary.counts.words === null ? '—' : num(row.summary.counts.words.median, 0),
      ];
    };
    lines.push(
      ...table(
        [
          'Arm',
          'Stage',
          'Mean',
          'Δ against the stage before',
          'Verdict',
          'Cost per answer so far',
          'Calls so far',
          'Minutes so far',
          'Median words',
        ],
        staged.flatMap(({ draft, first, last }) => [
          step(draft, null, 'starting draft'),
          step(first, draft, 'after one round'),
          step(last, first, 'final answer'),
        ]),
      ),
      '',
    );
  }

  // The screen, scored.
  const screened = summary.screen.flatMap((s) => {
    const row = rowOf(s.arm);
    return row === undefined ? [] : [{ screen: s, row }];
  });
  if (screened.length > 0) {
    lines.push('## The local screen', '');
    lines.push(
      'A screen: one answer per problem for each model, to find one worth measuring properly. It does not rank models whose means are close: with one answer on each of ten problems the standard error of a model’s mean is a few points, and a difference between two screen arms inside two of them is no ranking.',
      '',
    );
    const against = [
      ...new Set(
        summary.versus
          .filter((v) => screened.some((s) => sameArm(s.row.arm, v.arm)))
          .map((v) => armRef(v.against)),
      ),
    ];
    lines.push(
      ...table(
        [
          'Screen arm',
          'Mean',
          'SD over problems',
          'Problems',
          'Draws',
          'Void',
          'Median words',
          'Minutes per answer',
          'Correctness',
          'Other criteria',
          ...against.map((a) => `Δ against \`${a}\``),
        ],
        screened.map(({ screen, row }) => [
          ref(row.arm),
          `**${num(row.summary.overProblems.mean)}**`,
          num(row.summary.overProblems.sd),
          String(row.summary.overProblems.n),
          String(screen.pool.drawn),
          String(screen.pool.void),
          row.summary.counts.words === null ? '—' : num(row.summary.counts.words.median, 0),
          num(screen.minutesPerAnswer),
          num(row.criteria.correctness),
          num(row.criteria.others),
          ...against.map((a) => {
            const v = summary.versus.find(
              (x) => sameArm(x.arm, row.arm) && armRef(x.against) === a,
            );
            return v === undefined ? '—' : `${brief(v)}, ${SHORT_VERDICT[v.verdict]}`;
          }),
        ]),
      ),
      '',
    );
    for (const a of against) {
      const reference = summary.rows.find((r) => armRef(r.arm) === a);
      if (reference === undefined) continue;
      lines.push(
        `- ${named(reference)}: mean ${num(reference.summary.overProblems.mean)}, correctness ${num(reference.criteria.correctness)}, other criteria ${num(reference.criteria.others)}, median ${reference.summary.counts.words === null ? '—' : num(reference.summary.counts.words.median, 0)} words; ${String(reference.runs)} run(s) per problem.`,
      );
    }
    lines.push('');
  }

  // The comparisons, problem by problem.
  for (const group of groups) {
    const these = summary.versus.filter((v) => v.group === group);
    if (these.length === 0) continue;
    lines.push(`## ${cell(group)}`, '');
    for (const v of these) {
      lines.push(`### ${ref(v.arm)} against ${ref(v.against)}`, '');
      lines.push(
        ...table(
          ['Problem', name(v.against), name(v.arm), 'Δ'],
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
        `${how(v.pairing).replace(/^./, (c) => c.toUpperCase())}. Over ${String(v.n)} problems: mean Δ **${signed(v.meanDelta)}** points (SD ${num(v.sdDelta)}, standard error ${num(v.seDelta)}); ahead on ${String(v.ahead)}, behind on ${String(v.behind)}, level on ${String(v.level)}. **${VERDICT_WORDS[v.verdict].replace(/^./, (c) => c.toUpperCase())}.**`,
        '',
      );
    }
  }

  lines.push('## Correctness beside the other criteria', '');
  lines.push(
    `The \`${CORRECTNESS}\` criterion of the rubric beside all the other criteria together, each as a percentage of the points available on it, under the first judge; both columns are over the problems whose rubric has the criterion and on which the arm has a scored answer.`,
    '',
  );
  lines.push(
    ...table(
      ['Arm', 'Correctness', 'Other criteria', 'Correctness − others', 'Problems'],
      summary.rows.map((r) => [
        named(r),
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

  const repeated = summary.rows.filter((r) => r.summary.runToRun !== null && r.runs > 1);
  if (repeated.length > 0) {
    lines.push('## Run to run', '');
    lines.push(
      'How far the same arm moves between runs on the same problem. Pooled SD: the root of the mean within-problem variance of a run’s score. Range: highest run minus lowest.',
      '',
    );
    lines.push(
      ...table(
        ['Arm', 'Problems with two or more runs', 'Pooled SD', 'Mean range', 'Largest range'],
        repeated.map((r) => [
          named(r),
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

  lines.push('## The first judge against itself', '');
  lines.push(
    'The same answer scored twice by the first judge with the same prompt: the absolute difference between the two scores, in points.',
    '',
  );
  lines.push(
    ...table(
      ['Arm', 'Answers scored twice', 'Mean difference', 'Largest'],
      summary.rows.map((r) => [
        named(r),
        String(r.summary.judge.answers),
        num(r.summary.judge.meanSpread),
        num(r.summary.judge.largest),
      ]),
    ),
    '',
  );

  lines.push('## Every arm, per problem', '');
  lines.push(
    'An arm’s score on each problem under the first judge: its one answer’s score, or the mean of its runs.',
    '',
  );
  lines.push(
    ...table(
      ['Arm', ...manifest.problemIds.map(dev), 'Mean'],
      summary.rows.map((r) => [
        named(r),
        ...manifest.problemIds.map((problemId) =>
          num(r.summary.cells.find((c) => c.problemId === problemId)?.mean ?? null),
        ),
        `**${num(r.summary.overProblems.mean)}**`,
      ]),
    ),
    '',
  );

  const compared =
    summary.versus.length + (summary.judges === null ? 0 : summary.judges.pairs.length * 3);
  const rewrittenElsewhere = summary.rows.filter((r) => r.origin === 'rewrite1' && !r.own);
  lines.push('## Limits', '');
  lines.push(
    `- ${String(manifest.problemIds.length)} problems. A difference smaller than about two standard errors of the mean difference is not established. With ten problems the usual 95 % bar is nearer 2.3 standard errors, so a difference just over two says little more than one just under.`,
    `- ${String(compared)} comparisons are made here, those under the second judge and on correctness alone included. At two standard errors about one in twenty crosses the line by chance alone: about ${String(Math.round(compared / 20))} verdicts of “ahead” or “behind” are what luck gives.`,
    '- A comparison paired by run removes the starting draft’s luck from the difference. A comparison with an arm of another measurement does not: that arm was made on another day, and a call arm there has one answer per problem.',
    '- The arms of the measurements beside were scored by the first judge in their own sessions, weeks or hours earlier, by the same model with the same prompt. The judge has been steady on a fixed text so far, but a drift between sessions would sit in every comparison across measurements.',
    ...(rewrittenElsewhere.length === 0
      ? []
      : [
          `- ${rewrittenElsewhere.map((r) => ref(r.arm)).join(', ')}: the first rewrite was scored here, the starting draft and the final answer of the same run in the earlier measurement. The comparisons between the three are paired by run, but not by judging session.`,
        ]),
    '- Scores at 100 % cannot show a better answer: where the leading arms sit at the ceiling the rubric under-measures them, and the section above says on which problems.',
    '- A starting draft and a screen arm’s answer are the first draw of at least half the words asked for: a draw that is void is drawn again. That is what a caller who asks again until the answer is long enough gets, not what one call gives; the pool and screen tables say how many draws were void.',
    ...(summary.screen.length === 0
      ? []
      : [
          `- The screen's models ran on the Ollama server and builds named in the header. The local arms of the measurements beside it were made earlier, with no record of the server's version or of the digest behind a tag: a difference between a screen arm and one of those may hold a change of server or build as well as a change of model.`,
        ]),
    '- The screen has one answer per problem. It can show that a model is far from another; it cannot rank two that are close, and a model that looks best here has still to be measured with more than one run.',
    '- The second judge scored each answer once, so its own run-to-run difference is not measured; the first judge’s is, and is given beside the difference between the two.',
    '- The prompts of the refine arm were tuned in an earlier measurement for their mechanics only, on a model that did not think; nothing was tuned here.',
    '',
  );
  return lines.join('\n');
};

// ── Spot checks ──────────────────────────────────────────────────────────────────────────

export interface FollowupSpotCheck {
  /** The file's name under spot-check/, without its extension. */
  name: string;
  arm: Arm;
  problemId: string;
  why: string;
  markdown: string;
}

const picksOf = (comparison: ArmComparison): { row: VersusRow; why: string }[] => {
  const rows = comparison.rows.filter((r) => r.delta !== null);
  const by = (pick: (a: VersusRow, b: VersusRow) => boolean): VersusRow | undefined =>
    rows.reduce<VersusRow | undefined>(
      (held, r) => (held === undefined || pick(r, held) ? r : held),
      undefined,
    );
  const picks = [
    { row: by((a, b) => (a.delta ?? 0) > (b.delta ?? 0)), why: 'its widest lead' },
    { row: by((a, b) => (a.delta ?? 0) < (b.delta ?? 0)), why: 'its widest deficit' },
    { row: by((a, b) => Math.abs(a.delta ?? 0) < Math.abs(b.delta ?? 0)), why: 'the closest' },
  ];
  const seen = new Set<string>();
  return picks.flatMap((pick) => {
    if (pick.row === undefined || seen.has(pick.row.problemId)) return [];
    seen.add(pick.row.problemId);
    return [{ row: pick.row, why: pick.why }];
  });
};

/**
 * Files for a human to read. For each refine arm of this measurement, three problems (its
 * widest lead over its starting draft, its smallest, the closest), each with the draft, the
 * findings, the first rewrite, the final answer and every score with the judge's reasons.
 * For the best screen model, three problems beside the first arm the design sets it against.
 */
export const followupSpotChecks = (
  input: FollowupInput,
  summary: FollowupSummary,
): FollowupSpotCheck[] => {
  const { manifest } = input.own;
  const { entries, firstScores } = present(input, entriesOf(input));
  const all = universe(manifest, entries, firstScores);
  const problemOf = new Map(input.problems.map((p) => [p.id, p]));
  const checks: FollowupSpotCheck[] = [];
  const scoresOf = (key: AnswerKey): ScoredRecord[] =>
    all.records.scoresOf.get(answerId(key)) ?? [];
  const showScores = (lines: string[], key: AnswerKey): void => {
    for (const score of scoresOf(key)) {
      lines.push(`**Score ${String(score.score)}: ${num(score.percent)} %.** ${score.note}`, '');
      for (const [criterion, given] of Object.entries(score.scores)) {
        lines.push(`- ${criterion}: ${String(given.score)} of 3. ${given.reason}`);
      }
      lines.push('');
    }
  };
  const medianRun = (arm: Arm, problemId: string): number | undefined => {
    const runs = [
      ...(all.summaries.get(armRef(arm))?.cells.find((c) => c.problemId === problemId)?.answers ??
        []),
    ].sort((a, b) => a.mean - b.mean);
    return runs[Math.floor((runs.length - 1) / 2)]?.run;
  };
  const header = (title: string, problemId: string): string[] => {
    const problem = problemOf.get(problemId);
    return [title, '', ...(problem === undefined ? [] : ['## Problem', '', problem.statement, ''])];
  };

  // The refine arms: draft, first rewrite, final answer.
  for (const arm of manifest.arms) {
    if (arm.kind !== 'refine') continue;
    const draft: Arm = { kind: 'draft', alias: arm.writer };
    const comparison = summary.versus.find(
      (v) => sameArm(v.arm, arm) && sameArm(v.against, draft) && v.pairing === 'run',
    );
    if (comparison === undefined) continue;
    for (const pick of picksOf(comparison)) {
      const problemId = pick.row.problemId;
      const run = medianRun(arm, problemId);
      if (run === undefined) continue;
      const answer = all.records.answerOf.get(answerId({ problemId, arm, run }));
      if (answer?.outcome !== 'answered' || answer.detail.kind !== 'refine') continue;
      const detail = answer.detail;
      const start = all.records.answerOf.get(answerId({ problemId, arm: draft, run }));
      const lines = header(
        `# ${armRef(arm)} on ${problemId}: ${pick.why} over its starting draft`,
        problemId,
      );
      lines.splice(
        2,
        0,
        `${ref(arm)} ${num(pick.row.arm)} against ${ref(draft)} ${num(pick.row.against)} (Δ ${signed(pick.row.delta)}); measurement \`${manifest.label}\`. Shown: run ${String(run)}, its median run on this problem. ${String(detail.revisions)} rewrite(s) kept; ended: ${detail.stopped}.`,
        '',
      );
      if (start?.outcome === 'answered') {
        lines.push(`## The starting draft, ${ref(draft)}`, '', `${String(start.words)} words.`, '');
        showScores(lines, { problemId, arm: draft, run });
        lines.push('### The text', '', start.text, '');
      }
      for (const [i, round] of detail.rounds.entries()) {
        lines.push(
          `## Critique ${String(i + 1)}`,
          '',
          round.critique.failed
            ? 'It could not be read.'
            : `${String(round.critique.findings.length)} finding(s); ${String(round.critique.usage.reasoningTokens)} thinking tokens.`,
          '',
        );
        for (const finding of round.critique.findings) {
          lines.push(
            `- **${finding.severity}**, ${cell(finding.where)}: ${cell(finding.problem)} *Fix:* ${cell(finding.fix)}`,
          );
        }
        if (round.critique.findings.length > 0) lines.push('');
        if (round.revision === null) continue;
        const last = i === detail.rounds.length - 1;
        const title = i === 0 ? 'The first rewrite' : `Rewrite ${String(i + 1)}`;
        lines.push(
          `## ${title}${round.revision.kept ? (last ? ': the final answer' : '') : ': not kept (void or cut off), the version before it stands'}`,
          '',
          `${String(round.revision.words)} words; ${String(round.revision.usage.reasoningTokens)} thinking tokens.`,
          '',
        );
        if (round.revision.kept) {
          showScores(
            lines,
            i === 0 && !last
              ? {
                  problemId,
                  arm: { kind: 'rewrite1', writer: arm.writer, critic: arm.critic },
                  run,
                }
              : { problemId, arm, run },
          );
        }
        lines.push('### The text', '', round.revision.text, '');
      }
      checks.push({
        name: `${armSlug(arm)}--${problemId}`,
        arm,
        problemId,
        why: pick.why,
        markdown: lines.join('\n'),
      });
    }
  }

  // The best screen model beside the first arm the design sets it against.
  const best = summary.screen
    .flatMap((s) => {
      const row = summary.rows.find((r) => sameArm(r.arm, s.arm));
      return row === undefined || row.summary.overProblems.mean === null ? [] : [row];
    })
    .sort((a, b) => (b.summary.overProblems.mean ?? 0) - (a.summary.overProblems.mean ?? 0))[0];
  const comparison =
    best === undefined ? undefined : summary.versus.find((v) => sameArm(v.arm, best.arm));
  if (best !== undefined && comparison !== undefined) {
    for (const pick of picksOf(comparison)) {
      const problemId = pick.row.problemId;
      const lines = header(
        `# ${armRef(best.arm)} on ${problemId}: ${pick.why} against ${armRef(comparison.against)}`,
        problemId,
      );
      lines.splice(
        2,
        0,
        `The best model of the screen by its mean (${num(best.summary.overProblems.mean)}), ${ref(best.arm)}, ${num(pick.row.arm)} against ${ref(comparison.against)} ${num(pick.row.against)} (Δ ${signed(pick.row.delta)}); measurement \`${manifest.label}\`.`,
        '',
      );
      for (const arm of [comparison.against, best.arm]) {
        const run = medianRun(arm, problemId);
        if (run === undefined) continue;
        const answer = all.records.answerOf.get(answerId({ problemId, arm, run }));
        if (answer?.outcome !== 'answered') continue;
        lines.push(`## ${ref(arm)}, run ${String(run)}`, '', `${String(answer.words)} words.`, '');
        showScores(lines, { problemId, arm, run });
        lines.push('### The text', '', answer.text, '');
      }
      checks.push({
        name: `${armSlug(best.arm)}--${problemId}`,
        arm: best.arm,
        problemId,
        why: pick.why,
        markdown: lines.join('\n'),
      });
    }
  }
  return checks;
};
