import { isoFromMs, type Model, type ModelCallTags } from '@team/core';

import type { IdeasDesign } from './ideas-design';
import { askComplete, everyNumberOnce } from './ideas-judge-call';
import { pairsPrompt, PairsReplySchema } from './ideas-pairs';
import { ideasHash, problemAnswers, type IdeaItem } from './ideas-pools';
import type { IdeaProblem } from './ideas-problems';
import { ratingsOf } from './ideas-rate';
import {
  goodHash,
  makeJudgePlan,
  PAIR_KINDS,
  pairsToJudge,
  poolPairs,
  type JudgedBatchRecord,
  type JudgePair,
  type JudgePlan,
  type PairKind,
  type SameIdeaRecord,
} from './ideas-same';
import { decodeDistances, spentOn, type DrawRecord, type IdeasStore } from './ideas-store';
import type { StageTally } from './measure';
import { PassBudget, type MonthGuard } from './pass';

// The stage that judges whether two good ideas are the same idea (ADR-0024). After every
// idea of a problem is rated, the judge is shown every pair of ideas that share a pool, are
// both rated good and lie under the edge of distance, once, in batches whose order is drawn
// from the seed; then some of them a second time, in other batches, to see how far it
// agrees with itself. Which pair is in which batch is fixed in a plan on disk.
//
// Resumable, and under one dollar cap over all its invocations, counted from its records; a
// call is made only at its whole allowance (CLAUDE.md rule 4).

const REFUSALS: readonly string[] = ['billing', 'auth'];

/** What a problem needs before its pairs can be planned, or why it is not ready. */
export type Readiness =
  | { ready: true; items: IdeaItem[]; ratings: Map<string, number>; pairs: JudgePair[] }
  | { ready: false; why: 'unsettled' | 'no distances' | 'not rated' };

export interface Candidates {
  /** Pairs that share a pool and lie under the edge, by kind: every idea, good or not. */
  underEdge: Record<PairKind, number>;
  /** Of those, the pairs with both ideas rated good; null while an idea is unrated. */
  bothGood: Record<PairKind, number> | null;
  ideas: number;
  rated: number;
  good: number;
}

const byKind = (pairs: readonly JudgePair[]): Record<PairKind, number> =>
  Object.fromEntries(
    PAIR_KINDS.map((kind) => [kind, pairs.filter((pair) => pair.kind === kind).length]),
  ) as Record<PairKind, number>;

/**
 * How many pairs of a problem would go to the judge under these rules: before rating, the
 * pairs under the edge of every idea; once every idea is rated, those between two good ones.
 * Null while the problem has no distances of its ideas as they stand.
 */
export const countCandidates = async (
  store: Pick<IdeasStore, 'readDistances' | 'readRatingPlan' | 'listRatingBatches'>,
  design: IdeasDesign,
  rules: Pick<SameIdeaRecord, 'edge'>,
  problemId: string,
  draws: readonly DrawRecord[],
): Promise<Candidates | null> => {
  const answers = problemAnswers(
    design,
    draws.filter((d) => d.problemId === problemId),
  );
  const distances = await store.readDistances(problemId);
  if (distances === undefined || distances.ideasSha256 !== ideasHash(answers.items)) return null;
  const at = new Map(distances.ideaIds.map((id, i) => [id, i]));
  const decoded = decodeDistances(distances);
  const distance = (a: string, b: string): number => decoded(at.get(a) ?? 0, at.get(b) ?? 0);
  const pairs = poolPairs(design, answers);
  const ratings = ratingsOf(await store.readRatingPlan(problemId), await store.listRatingBatches());
  const rated = answers.items.filter((item) => ratings.has(item.id)).length;
  return {
    underEdge: byKind(pairsToJudge({ pairs, distance, rules })),
    bothGood:
      rated < answers.items.length
        ? null
        : byKind(
            pairsToJudge({
              pairs,
              distance,
              rules,
              good: { rating: (id) => ratings.get(id), from: design.goodRating },
            }),
          ),
    ideas: answers.items.length,
    rated,
    good: answers.items.filter((item) => (ratings.get(item.id) ?? -1) >= design.goodRating).length,
  };
};

export interface JudgeOptions {
  sessionId: string;
  /** In the order they are worked through. */
  problems: readonly IdeaProblem[];
  design: IdeasDesign;
  rules: SameIdeaRecord;
  /** Pairs of each problem judged a second time: the rules' `repeat`, shared out over the problems. */
  repeatsPerProblem: number;
  capUsd: number;
  /** At most this many batches in this invocation; all that are due when absent. */
  maxBatches?: number;
}

export interface JudgeDeps {
  store: IdeasStore;
  judgeModel: Model;
  system: string;
  month: MonthGuard | null;
  now(): number;
  log(line: string): void;
}

export interface JudgeTally extends StageTally {
  /** Problems left alone, and why: an answer still to draw, no distances, ideas not all rated. */
  notReady: { problemId: string; why: string }[];
  /** Problems whose plan on disk is of other ideas, ratings or rules than they now have. */
  stale: string[];
  /** Pairs judged by this invocation, repeats included. */
  pairs: number;
}

export const runIdeasJudge = async (
  options: JudgeOptions,
  deps: JudgeDeps,
): Promise<JudgeTally> => {
  const { design, rules } = options;
  const before = spentOn(await deps.store.listJudgedBatches());
  const budget = new PassBudget(options.capUsd);
  budget.charge(before);
  const tally: JudgeTally = {
    items: 0,
    onDisk: 0,
    done: 0,
    failed: 0,
    notRun: 0,
    spentUsd: 0,
    stageSpentUsd: before,
    capUsd: options.capUsd,
    stopped: null,
    notReady: [],
    stale: [],
    pairs: 0,
  };
  const tags: ModelCallTags = {
    role: 'eval-idea-judge',
    runId: `eval:${options.sessionId}`,
    round: 0,
  };
  const draws = await deps.store.listDraws();
  const ratingBatches = await deps.store.listRatingBatches();
  let made = 0;
  for (const problem of options.problems) {
    const answers = problemAnswers(
      design,
      draws.filter((d) => d.problemId === problem.id),
    );
    const leave = (why: string): void => {
      tally.notReady.push({ problemId: problem.id, why });
      deps.log(`   ${problem.id}: left alone (${why})`);
    };
    if (answers.openSlots.length > 0 || answers.items.length === 0) {
      leave(
        answers.items.length === 0
          ? 'no ideas yet'
          : `${String(answers.openSlots.length)} answers still to draw`,
      );
      continue;
    }
    const distances = await deps.store.readDistances(problem.id);
    if (distances === undefined || distances.ideasSha256 !== ideasHash(answers.items)) {
      leave('its ideas have no distances yet: run embed first');
      continue;
    }
    const ratings = ratingsOf(await deps.store.readRatingPlan(problem.id), ratingBatches);
    const unrated = answers.items.filter((item) => !ratings.has(item.id)).length;
    if (unrated > 0) {
      leave(`${String(unrated)} ideas not rated yet: run rate first`);
      continue;
    }
    const hashes = {
      ideasSha256: ideasHash(answers.items),
      goodSha256: goodHash(
        answers.items
          .filter((item) => (ratings.get(item.id) ?? -1) >= design.goodRating)
          .map((item) => item.id),
      ),
      rulesSha256: rules.sha256,
    };
    let plan: JudgePlan | undefined = await deps.store.readJudgePlan(problem.id);
    if (plan === undefined) {
      const at = new Map(distances.ideaIds.map((id, i) => [id, i]));
      const decoded = decodeDistances(distances);
      plan = makeJudgePlan({
        problemId: problem.id,
        pairs: pairsToJudge({
          pairs: poolPairs(design, answers),
          distance: (a, b) => decoded(at.get(a) ?? 0, at.get(b) ?? 0),
          rules,
          good: { rating: (id) => ratings.get(id), from: design.goodRating },
        }),
        seed: design.seed,
        batchSize: rules.batchSize,
        repeats: options.repeatsPerProblem,
        hashes,
        at: isoFromMs(deps.now()),
      });
      await deps.store.writeJudgePlan(plan);
    } else if (
      plan.ideasSha256 !== hashes.ideasSha256 ||
      plan.goodSha256 !== hashes.goodSha256 ||
      plan.rulesSha256 !== hashes.rulesSha256
    ) {
      tally.stale.push(problem.id);
      deps.log(
        `   ${problem.id}: left alone (its plan of pairs is of other ideas, ratings or rules than it now has)`,
      );
      continue;
    }
    const textOf = new Map(answers.items.map((item) => [item.id, item.text]));
    for (const { batch, repeat, pairs } of plan.batches) {
      tally.items += 1;
      const prior = await deps.store.readJudgedBatch(problem.id, batch);
      if (prior?.outcome === 'judged') {
        tally.onDisk += 1;
        continue;
      }
      const name = `${problem.id} batch ${String(batch)} of ${String(plan.batches.length)}${repeat ? ' (second judgment)' : ''}`;
      if (
        tally.stopped !== null ||
        (options.maxBatches !== undefined && made >= options.maxBatches)
      ) {
        tally.notRun += 1;
        continue;
      }
      if (deps.month !== null) {
        const spentUsd = await deps.month.spentUsd();
        if (spentUsd >= deps.month.limitUsd) {
          tally.stopped = `monthly_budget: $${spentUsd.toFixed(4)} of $${deps.month.limitUsd.toFixed(2)} spent`;
          tally.notRun += 1;
          deps.log(`   ${name}: not run (${tally.stopped})`);
          continue;
        }
      }
      const outcome = await askComplete({
        model: deps.judgeModel,
        system: deps.system,
        prompt: pairsPrompt(
          problem,
          pairs.map((pair) => ({
            n: pair.n,
            first: textOf.get(pair.flipped ? pair.b : pair.a) ?? '',
            second: textOf.get(pair.flipped ? pair.a : pair.b) ?? '',
          })),
        ),
        schema: PairsReplySchema,
        maxOutputTokens: rules.maxOutputTokens,
        thinkingRoomTokens: rules.thinkingRoomTokens,
        budget,
        tags,
        check: (reply) => everyNumberOnce(reply.judgements, pairs.length, 'judgment'),
      });
      if (outcome.kind === 'not_run') {
        // The batches are much of a size: once one does not fit what is left, none will.
        tally.stopped = `stage cap: ${outcome.why}`;
        tally.notRun += 1;
        deps.log(`   ${name}: not run (${tally.stopped})`);
        continue;
      }
      made += 1;
      const base = {
        problemId: problem.id,
        batch,
        at: isoFromMs(deps.now()),
        judgeModelId: deps.judgeModel.id,
        usage: outcome.usage,
        latencyMs: outcome.kind === 'answered' ? outcome.latencyMs : 0,
        spentUsd: (prior?.spentUsd ?? 0) + outcome.costUsd,
        tries: (prior?.tries ?? 0) + 1,
        attempts: Math.max(1, outcome.attempts),
      };
      let record: JudgedBatchRecord;
      if (outcome.kind === 'failed') {
        if (outcome.errorKind !== null && REFUSALS.includes(outcome.errorKind)) {
          tally.stopped = outcome.errorKind;
        }
        tally.failed += 1;
        record = { ...base, outcome: 'failed', why: outcome.why };
        deps.log(`   ${name}: FAILED (${outcome.why}); $${outcome.costUsd.toFixed(4)}`);
      } else {
        tally.done += 1;
        tally.pairs += pairs.length;
        record = {
          ...base,
          outcome: 'judged',
          judgements: outcome.value.map(({ n, same }) => ({ n, same })),
        };
        deps.log(
          `   ${name}: ${String(pairs.length)} pairs judged, ${String(outcome.value.filter((j) => j.same).length)} the same${outcome.attempts > 1 ? ' (asked twice)' : ''}; $${outcome.costUsd.toFixed(4)}, $${budget.remainingUsd.toFixed(4)} left`,
        );
      }
      await deps.store.writeJudgedBatch(record);
    }
  }
  tally.spentUsd = budget.spentUsd - before;
  tally.stageSpentUsd = budget.spentUsd;
  return tally;
};
