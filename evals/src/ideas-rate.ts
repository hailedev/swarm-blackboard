import { isoFromMs, type Model, type ModelCallTags } from '@team/core';
import { z } from 'zod';

import type { IdeasDesign } from './ideas-design';
import { askComplete, everyNumberOnce } from './ideas-judge-call';
import { ideasHash, problemAnswers, type IdeaItem } from './ideas-pools';
import type { IdeaProblem } from './ideas-problems';
import {
  spentOn,
  textKey,
  type IdeasStore,
  type RatingBatchRecord,
  type RatingItem,
  type RatingPlan,
} from './ideas-store';
import { mulberry32 } from './judge';
import type { StageTally } from './measure';
import { PassBudget, type MonthGuard } from './pass';

// The rating stage of a measurement of idea pools (ADR-0022). One model rates every idea of
// a problem once, from 0 to 3, on whether it fits the problem, is worth doing and could be
// done. The ideas of a problem are shuffled by a fixed seed and cut into batches of about
// the same size, so every batch mixes every arm; the rater is shown no model, no brief and
// no pool. A text that occurs more than once in a problem is rated once, and every idea
// with that text takes the rating.
//
// Which idea is in which batch is fixed once, in a plan on disk: a rating on disk is of the
// plan's batch, so the plan is never made again for other ideas. The stage therefore
// refuses a problem that still has an answer to draw.

const REFUSALS: readonly string[] = ['billing', 'auth'];

const hashOf = (text: string): number => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

/**
 * The batches of one problem: each distinct text once, shuffled by the seed, in
 * ceil(texts / batchSize) batches whose sizes differ by one at most.
 */
export const makeRatingPlan = (
  problemId: string,
  items: readonly IdeaItem[],
  seed: number,
  batchSize: number,
  at: string,
): RatingPlan => {
  const byText = new Map<string, string[]>();
  for (const item of items) {
    const key = textKey(item.idea);
    byText.set(key, [...(byText.get(key) ?? []), item.id]);
  }
  const rng = mulberry32((seed ^ hashOf(problemId)) >>> 0);
  const texts = [...byText.values()]
    .map((ideaIds) => ({ ideaIds, order: rng() }))
    .sort((a, b) => a.order - b.order)
    .map(({ ideaIds }) => ideaIds);
  const count = Math.max(1, Math.ceil(texts.length / batchSize));
  const batches: RatingPlan['batches'] = [];
  let start = 0;
  for (let batch = 1; batch <= count && start < texts.length; batch += 1) {
    const size = Math.ceil((texts.length - start) / (count - batch + 1));
    batches.push({
      batch,
      items: texts
        .slice(start, start + size)
        .map((ideaIds, i): RatingItem => ({ n: i + 1, ideaIds })),
    });
    start += size;
  }
  return { problemId, at, seed, batchSize, ideasSha256: ideasHash(items), batches };
};

export const RatingsReplySchema = z.object({
  ratings: z.array(z.object({ n: z.int(), rating: z.int().min(0).max(3) })),
});

/** The rater's prompt: the problem, then the ideas by number. Nothing says who made which. */
export const ratingPrompt = (
  problem: Pick<IdeaProblem, 'statement'>,
  ideas: readonly { n: number; text: string }[],
): string =>
  [
    '# Problem',
    problem.statement,
    '# Ideas',
    ideas.map((idea) => `${String(idea.n)}. ${idea.text}`).join('\n'),
    `Rate all ${String(ideas.length)} ideas.`,
  ].join('\n\n');

export interface RateOptions {
  sessionId: string;
  /** In the order they are worked through. */
  problems: readonly IdeaProblem[];
  design: IdeasDesign;
  capUsd: number;
  /** At most this many batches in this invocation; all that are due when absent. */
  maxBatches?: number;
}

export interface RateDeps {
  store: IdeasStore;
  raterModel: Model;
  system: string;
  month: MonthGuard | null;
  now(): number;
  log(line: string): void;
}

export interface RateTally extends StageTally {
  /** Problems left alone because an answer of theirs is still to be drawn. */
  unsettled: string[];
  /** Problems whose plan on disk is of other ideas than they now have. */
  stale: string[];
}

export const runIdeasRate = async (options: RateOptions, deps: RateDeps): Promise<RateTally> => {
  const { design } = options;
  const before = spentOn(await deps.store.listRatingBatches());
  const budget = new PassBudget(options.capUsd);
  budget.charge(before);
  const tally: RateTally = {
    items: 0,
    onDisk: 0,
    done: 0,
    failed: 0,
    notRun: 0,
    spentUsd: 0,
    stageSpentUsd: before,
    capUsd: options.capUsd,
    stopped: null,
    unsettled: [],
    stale: [],
  };
  const tags: ModelCallTags = {
    role: 'eval-idea-rate',
    runId: `eval:${options.sessionId}`,
    round: 0,
  };
  const draws = await deps.store.listDraws();
  let made = 0;
  for (const problem of options.problems) {
    const answers = problemAnswers(
      design,
      draws.filter((d) => d.problemId === problem.id),
    );
    if (answers.openSlots.length > 0 || answers.items.length === 0) {
      tally.unsettled.push(problem.id);
      deps.log(
        `   ${problem.id}: left alone (${answers.items.length === 0 ? 'no ideas yet' : `${String(answers.openSlots.length)} answers still to draw`})`,
      );
      continue;
    }
    let plan = await deps.store.readRatingPlan(problem.id);
    if (plan === undefined) {
      plan = makeRatingPlan(
        problem.id,
        answers.items,
        design.seed,
        design.rater.batchSize,
        isoFromMs(deps.now()),
      );
      await deps.store.writeRatingPlan(plan);
    } else if (plan.ideasSha256 !== ideasHash(answers.items)) {
      tally.stale.push(problem.id);
      deps.log(`   ${problem.id}: left alone (its rating plan is of other ideas than it now has)`);
      continue;
    }
    const itemOf = new Map(answers.items.map((item) => [item.id, item]));
    for (const { batch, items } of plan.batches) {
      tally.items += 1;
      const prior = await deps.store.readRatingBatch(problem.id, batch);
      if (prior?.outcome === 'rated') {
        tally.onDisk += 1;
        continue;
      }
      const name = `${problem.id} batch ${String(batch)} of ${String(plan.batches.length)}`;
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
      const shown = items.flatMap((item) => {
        const first = item.ideaIds[0] === undefined ? undefined : itemOf.get(item.ideaIds[0]);
        return first === undefined ? [] : [{ n: item.n, text: first.text }];
      });
      const outcome = await askComplete({
        model: deps.raterModel,
        system: deps.system,
        prompt: ratingPrompt(problem, shown),
        schema: RatingsReplySchema,
        maxOutputTokens: design.rater.maxOutputTokens,
        thinkingRoomTokens: design.rater.thinkingRoomTokens,
        budget,
        tags,
        check: (reply) => everyNumberOnce(reply.ratings, shown.length, 'rating'),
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
        raterModelId: deps.raterModel.id,
        usage: outcome.usage,
        latencyMs: outcome.kind === 'answered' ? outcome.latencyMs : 0,
        spentUsd: (prior?.spentUsd ?? 0) + outcome.costUsd,
        tries: (prior?.tries ?? 0) + 1,
        attempts: Math.max(1, outcome.attempts),
      };
      let record: RatingBatchRecord;
      if (outcome.kind === 'failed') {
        if (outcome.errorKind !== null && REFUSALS.includes(outcome.errorKind)) {
          tally.stopped = outcome.errorKind;
        }
        tally.failed += 1;
        record = { ...base, outcome: 'failed', why: outcome.why };
        deps.log(`   ${name}: FAILED (${outcome.why}); $${outcome.costUsd.toFixed(4)}`);
      } else {
        tally.done += 1;
        record = {
          ...base,
          outcome: 'rated',
          ratings: outcome.value.map(({ n, rating }) => ({ n, rating })),
        };
        deps.log(
          `   ${name}: ${String(shown.length)} ideas rated${outcome.attempts > 1 ? ' (asked twice)' : ''}, ${String(outcome.usage.reasoningTokens)} thinking tokens; $${outcome.costUsd.toFixed(4)}, $${budget.remainingUsd.toFixed(4)} left`,
        );
      }
      await deps.store.writeRatingBatch(record);
    }
  }
  tally.spentUsd = budget.spentUsd - before;
  tally.stageSpentUsd = budget.spentUsd;
  return tally;
};

/**
 * The rating of every idea of a problem that has one: an idea takes the rating its text
 * was given in the batch the plan put it in.
 */
export const ratingsOf = (
  plan: RatingPlan | undefined,
  batches: readonly RatingBatchRecord[],
): Map<string, number> => {
  const ratings = new Map<string, number>();
  if (plan === undefined) return ratings;
  for (const { batch, items } of plan.batches) {
    const record = batches.find((b) => b.problemId === plan.problemId && b.batch === batch);
    if (record?.outcome !== 'rated') continue;
    for (const item of items) {
      const rating = record.ratings.find((r) => r.n === item.n)?.rating;
      if (rating === undefined) continue;
      for (const id of item.ideaIds) ratings.set(id, rating);
    }
  }
  return ratings;
};
