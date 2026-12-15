import { isoFromMs, type Model, type ModelCallTags } from '@team/core';
import { z } from 'zod';

import type { IdeasDesign } from './ideas-design';
import { askComplete, everyNumberOnce } from './ideas-judge-call';
import { ideasHash, problemAnswers, type IdeaItem } from './ideas-pools';
import type { IdeaProblem } from './ideas-problems';
import {
  decodeDistances,
  spentOn,
  textKey,
  type IdeasStore,
  type Pair,
  type ThresholdRecord,
} from './ideas-store';
import { mulberry32 } from './judge';
import type { StageTally } from './measure';
import { PassBudget, type MonthGuard } from './pass';

// Setting the distance under which two ideas are the same idea (ADR-0022). On the
// development problems a model judges a sample of pairs `same` or `different`; the
// threshold is the distance that best separates the two. It is then written into the
// measurement's design file and left alone.
//
// The sample is taken where the line can be: a problem's closest pairs, spread evenly by
// rank from the very closest outwards. Two ideas of one answer are never a pair (a model
// was asked to make them different), nor are two with the same text.

const REFUSALS: readonly string[] = ['billing', 'auth'];

export interface CandidatePair {
  a: number;
  b: number;
  distance: number;
  /** Its place among the problem's eligible pairs, the closest first, from 1. */
  rank: number;
}

/** Which pairs a sample is taken from, when not simply the closest. */
export interface PairBand {
  /** Only pairs of ideas by two different models. */
  twoModels?: boolean;
  /** Only pairs this far apart or farther. */
  from?: number;
  /** Only pairs closer than this. */
  to?: number;
}

/**
 * `perProblem` pairs of one problem, spread evenly by rank over its `closest` closest
 * eligible pairs; with a band, over the pairs of that band. Fewer when the problem has fewer.
 */
export const samplePairs = (
  items: readonly Pick<IdeaItem, 'alias' | 'slot' | 'idea'>[],
  distance: (i: number, j: number) => number,
  perProblem: number,
  closest: number,
  band: PairBand = {},
): CandidatePair[] => {
  const keys = items.map((item) => textKey(item.idea));
  const eligible: Omit<CandidatePair, 'rank'>[] = [];
  for (let a = 0; a < items.length; a += 1) {
    for (let b = a + 1; b < items.length; b += 1) {
      const first = items[a];
      const second = items[b];
      if (first === undefined || second === undefined) continue;
      if (first.alias === second.alias && first.slot === second.slot) continue;
      if (keys[a] === keys[b]) continue;
      if (band.twoModels === true && first.alias === second.alias) continue;
      const d = distance(a, b);
      if (band.from !== undefined && d < band.from) continue;
      if (band.to !== undefined && d >= band.to) continue;
      eligible.push({ a, b, distance: d });
    }
  }
  eligible.sort((x, y) => x.distance - y.distance || x.a - y.a || x.b - y.b);
  const within = eligible.slice(0, closest);
  const take = Math.min(perProblem, within.length);
  const picked = new Set<number>();
  for (let k = 0; k < take; k += 1) {
    picked.add(take === 1 ? 0 : Math.round((k * (within.length - 1)) / (take - 1)));
  }
  return [...picked]
    .sort((x, y) => x - y)
    .flatMap((at) => {
      const pair = within[at];
      return pair === undefined ? [] : [{ ...pair, rank: at + 1 }];
    });
};

export const PairsReplySchema = z.object({
  judgements: z.array(z.object({ n: z.int(), same: z.boolean() })),
});

/** The judge's prompt: the problem, then each pair as "A" and "B". */
export const pairsPrompt = (
  problem: Pick<IdeaProblem, 'statement'>,
  pairs: readonly { n: number; first: string; second: string }[],
): string =>
  [
    '# Problem',
    problem.statement,
    '# Pairs',
    ...pairs.map((pair) => `Pair ${String(pair.n)}\nA: ${pair.first}\nB: ${pair.second}`),
    `Judge all ${String(pairs.length)} pairs.`,
  ].join('\n\n');

/**
 * The distance that best separates the pairs judged `same` from those judged `different`:
 * the one at which the mean of the share of `same` pairs at or under it and the share of
 * `different` pairs over it is highest: the middle of the gap between the two judged distances
 * it falls in. Where two gaps do as well as each other, the lower.
 */
export const fitThreshold = (
  judged: readonly { distance: number; same: boolean }[],
  at: string,
): ThresholdRecord => {
  const same = judged.filter((pair) => pair.same).length;
  const different = judged.length - same;
  const distances = [...new Set(judged.map((pair) => pair.distance))].sort((x, y) => x - y);
  const lowest = distances[0];
  const highest = distances[distances.length - 1];
  const sampled =
    lowest === undefined || highest === undefined ? null : { from: lowest, to: highest };
  const none: ThresholdRecord = {
    at,
    pairs: judged.length,
    same,
    different,
    threshold: null,
    sameWithin: null,
    differentBeyond: null,
    balancedAccuracy: null,
    range: null,
    sampled,
  };
  if (same === 0 || different === 0) return none;
  // A cut in each gap between two neighbouring distances: at or under it is called the same
  // idea. Where two cuts separate as well as each other, the lower one stands.
  let best: { from: number; to: number; within: number; beyond: number; score: number } | null =
    null;
  for (let i = 0; i + 1 < distances.length; i += 1) {
    const from = distances[i] ?? 0;
    const within = judged.filter((p) => p.same && p.distance <= from).length / same;
    const beyond = judged.filter((p) => !p.same && p.distance > from).length / different;
    const score = (within + beyond) / 2;
    if (best === null || score > best.score + 1e-12) {
      best = { from, to: distances[i + 1] ?? from, within, beyond, score };
    }
  }
  if (best === null) return none;
  return {
    ...none,
    threshold: (best.from + best.to) / 2,
    sameWithin: best.within,
    differentBeyond: best.beyond,
    balancedAccuracy: best.score,
    range: { from: best.from, to: best.to },
  };
};

export interface PairsOptions {
  sessionId: string;
  /** The problems pairs are sampled from: the development set. */
  problems: readonly IdeaProblem[];
  design: IdeasDesign;
  capUsd: number;
  /**
   * How many of a problem's closest pairs the sample is spread over, when not the design's:
   * where the line falls is only known once the distances are, so a rehearsal may widen it.
   */
  closest?: number;
  /**
   * A further sample beside the first, under a name of its own: pairs of a band of distances,
   * or of two models only. Used to check that no pair just over an edge is the same idea.
   */
  sample?: { name: string; perProblem: number; band: PairBand };
}

export interface PairsDeps {
  store: IdeasStore;
  judgeModel: Model;
  system: string;
  month: MonthGuard | null;
  now(): number;
  log(line: string): void;
}

/** Every pair judged so far, with what the judge called it. */
export const judgedPairs = async (
  store: Pick<IdeasStore, 'listPairBatches'>,
): Promise<{ problemId: string; pair: Pair; same: boolean }[]> =>
  (await store.listPairBatches()).flatMap((batch) =>
    batch.outcome !== 'judged'
      ? []
      : batch.pairs.flatMap((pair) => {
          const judgement = batch.judgements.find((j) => j.n === pair.n);
          return judgement === undefined
            ? []
            : [{ problemId: batch.problemId, pair, same: judgement.same }];
        }),
  );

/**
 * One batch of pairs per problem, judged; then the threshold fitted to everything judged
 * so far and written. A problem whose batch is on disk is not judged again.
 */
export const runIdeasPairs = async (
  options: PairsOptions,
  deps: PairsDeps,
): Promise<{ tally: StageTally; threshold: ThresholdRecord }> => {
  const { design } = options;
  const before = spentOn(await deps.store.listPairBatches());
  const budget = new PassBudget(options.capUsd);
  budget.charge(before);
  const tally: StageTally = {
    items: 0,
    onDisk: 0,
    done: 0,
    failed: 0,
    notRun: 0,
    spentUsd: 0,
    stageSpentUsd: before,
    capUsd: options.capUsd,
    stopped: null,
  };
  const tags: ModelCallTags = {
    role: 'eval-idea-pairs',
    runId: `eval:${options.sessionId}`,
    round: 0,
  };
  const draws = await deps.store.listDraws();
  const closest = options.closest ?? design.pairs.closest;
  const sampleName = options.sample?.name ?? '';
  for (const problem of options.problems) {
    tally.items += 1;
    const prior = await deps.store.readPairBatch(problem.id, sampleName);
    if (prior?.outcome === 'judged') {
      tally.onDisk += 1;
      continue;
    }
    if (tally.stopped !== null) {
      tally.notRun += 1;
      continue;
    }
    const answers = problemAnswers(
      design,
      draws.filter((d) => d.problemId === problem.id),
    );
    const distances = await deps.store.readDistances(problem.id);
    if (distances === undefined || distances.ideasSha256 !== ideasHash(answers.items)) {
      tally.notRun += 1;
      deps.log(`   ${problem.id}: not run (its ideas have no distances yet: run embed first)`);
      continue;
    }
    if (deps.month !== null) {
      const spentUsd = await deps.month.spentUsd();
      if (spentUsd >= deps.month.limitUsd) {
        tally.stopped = `monthly_budget: $${spentUsd.toFixed(4)} of $${deps.month.limitUsd.toFixed(2)} spent`;
        tally.notRun += 1;
        deps.log(`   ${problem.id}: not run (${tally.stopped})`);
        continue;
      }
    }
    const sample = samplePairs(
      answers.items,
      decodeDistances(distances),
      options.sample?.perProblem ?? design.pairs.perProblem,
      closest,
      options.sample?.band ?? {},
    );
    if (sample.length === 0) {
      tally.notRun += 1;
      deps.log(`   ${problem.id}: not run (no pair to judge)`);
      continue;
    }
    // The judge sees the pairs in an order, and each pair's two ideas on sides, drawn from
    // the seed: not from the closest to the farthest.
    const rng = mulberry32(design.seed + problem.id.length * 7_919 + answers.items.length);
    const shuffled = sample
      .map((pair) => ({ pair, order: rng(), flip: rng() < 0.5 }))
      .sort((x, y) => x.order - y.order);
    const shown = shuffled.flatMap(({ pair, flip }, i) => {
      const first = answers.items[flip ? pair.b : pair.a];
      const second = answers.items[flip ? pair.a : pair.b];
      return first === undefined || second === undefined
        ? []
        : [{ n: i + 1, first, second, distance: pair.distance, rank: pair.rank }];
    });
    const pairs: Pair[] = shown.map((p) => ({
      n: p.n,
      a: p.first.id,
      b: p.second.id,
      distance: p.distance,
      rank: p.rank,
    }));
    const outcome = await askComplete({
      model: deps.judgeModel,
      system: deps.system,
      prompt: pairsPrompt(
        problem,
        shown.map((p) => ({ n: p.n, first: p.first.text, second: p.second.text })),
      ),
      schema: PairsReplySchema,
      maxOutputTokens: design.pairs.maxOutputTokens,
      thinkingRoomTokens: design.rater.thinkingRoomTokens,
      budget,
      tags,
      check: (reply) => everyNumberOnce(reply.judgements, pairs.length, 'judgment'),
    });
    if (outcome.kind === 'not_run') {
      tally.stopped = `stage cap: ${outcome.why}`;
      tally.notRun += 1;
      deps.log(`   ${problem.id}: not run (${tally.stopped})`);
      continue;
    }
    const base = {
      problemId: problem.id,
      at: isoFromMs(deps.now()),
      judgeModelId: deps.judgeModel.id,
      pairs,
      closest,
      sample: sampleName,
      band:
        options.sample === undefined
          ? null
          : {
              twoModels: options.sample.band.twoModels === true,
              from: options.sample.band.from ?? null,
              to: options.sample.band.to ?? null,
            },
      usage: outcome.usage,
      spentUsd: (prior?.spentUsd ?? 0) + outcome.costUsd,
      tries: (prior?.tries ?? 0) + 1,
      attempts: Math.max(1, outcome.attempts),
    };
    if (outcome.kind === 'failed') {
      if (outcome.errorKind !== null && REFUSALS.includes(outcome.errorKind)) {
        tally.stopped = outcome.errorKind;
      }
      tally.failed += 1;
      await deps.store.writePairBatch({ ...base, outcome: 'failed', why: outcome.why });
      deps.log(`   ${problem.id}: FAILED (${outcome.why}); $${outcome.costUsd.toFixed(4)}`);
      continue;
    }
    tally.done += 1;
    await deps.store.writePairBatch({
      ...base,
      outcome: 'judged',
      judgements: outcome.value.map(({ n, same }) => ({ n, same })),
    });
    deps.log(
      `   ${problem.id}: ${String(pairs.length)} pairs judged, ${String(outcome.value.filter((j) => j.same).length)} the same; ${String(outcome.usage.reasoningTokens)} thinking tokens; $${outcome.costUsd.toFixed(4)}, $${budget.remainingUsd.toFixed(4)} left`,
    );
  }

  const judged = await judgedPairs(deps.store);
  const threshold = fitThreshold(
    judged.map(({ pair, same }) => ({ distance: pair.distance, same })),
    isoFromMs(deps.now()),
  );
  await deps.store.writeThreshold(threshold);
  tally.spentUsd = budget.spentUsd - before;
  tally.stageSpentUsd = budget.spentUsd;
  return { tally, threshold };
};
