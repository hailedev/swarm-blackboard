import type { FakeModel } from '@team/core';
import { SCENARIO_PRICING } from '@team/core/testing';
import { describe, expect, it } from 'vitest';

import {
  JUDGED_DESIGN,
  pairsShown,
  SMALL_PROBLEMS,
  SMALL_PROMPTS,
  SMALL_RULES,
  topicJudge,
  topicOf,
  wordedDistance,
  writeDistances,
  writeRatings,
  writeWordedAnswers,
} from './ideas-fixtures';
import { countCandidates, runIdeasJudge } from './ideas-judge';
import { pairKey, verdictsOf, type SameIdeaRecord } from './ideas-same';
import { memoryIdeasStore, type IdeasStore } from './ideas-store';

// The stage that has a judge say whether two good ideas are the same idea (ADR-0024), on a
// scripted judge and the worded answers of ideas-fixtures.ts. On each problem six pairs
// share a pool and lie under the edge, all between good ideas:
//
//   a  plain-1 g1 – plain-2 g1          one model, two answers
//   b  plain-1 g2 – plain-2 g2          one model, two answers
//   b  list g6 – list g6                one answer
//   y  pragmatist g1 – contrarian g1    one model, two answers
//   a plain-1 g2 – b plain-1 g2         two models (the plain team's first pool)
//   a pragmatist g1 – b contrarian g1   two models (a team pool)
//
// The scripted judge calls two ideas of one topic the same, except two models' ideas of g2.

const ready = async (
  options: { rated?: boolean; embedded?: boolean; rating?: (topic: string) => number } = {},
): Promise<IdeasStore> => {
  const store = memoryIdeasStore();
  await writeWordedAnswers(store);
  for (const problem of SMALL_PROBLEMS) {
    if (options.embedded !== false) await writeDistances(store, problem.id, wordedDistance);
    if (options.rated !== false) await writeRatings(store, problem.id, options.rating);
  }
  return store;
};

const judge = async (
  model: FakeModel,
  store: IdeasStore,
  overrides: {
    capUsd?: number;
    maxBatches?: number;
    rules?: SameIdeaRecord;
    repeatsPerProblem?: number;
    month?: { spentUsd(): Promise<number>; limitUsd: number };
  } = {},
) => {
  const lines: string[] = [];
  const tally = await runIdeasJudge(
    {
      sessionId: 's1',
      problems: SMALL_PROBLEMS,
      design: JUDGED_DESIGN,
      rules: overrides.rules ?? SMALL_RULES,
      repeatsPerProblem: overrides.repeatsPerProblem ?? 2,
      capUsd: overrides.capUsd ?? 1,
      ...(overrides.maxBatches === undefined ? {} : { maxBatches: overrides.maxBatches }),
    },
    {
      store,
      judgeModel: model,
      system: SMALL_PROMPTS.sameIdea.text,
      month: overrides.month ?? null,
      now: () => 5_000,
      log: (line) => lines.push(line),
    },
  );
  return { tally, lines };
};

const SIX = [
  pairKey('a/plain-1/1', 'a/plain-2/1'),
  pairKey('b/plain-1/1', 'b/plain-2/1'),
  pairKey('b/list/1', 'b/list/2'),
  pairKey('y/brief-pragmatist/1', 'y/brief-contrarian/1'),
  pairKey('a/plain-1/2', 'b/plain-1/1'),
  pairKey('a/brief-pragmatist/1', 'b/brief-contrarian/1'),
].sort();

describe('runIdeasJudge', () => {
  it('has every pair of good ideas that share a pool under the edge judged once, and some once more', async () => {
    const store = await ready();
    const model = topicJudge();
    const { tally, lines } = await judge(model, store);
    // Six pairs in two batches, and two of them again in a third, on each of two problems.
    expect(tally).toMatchObject({
      items: 6,
      done: 6,
      onDisk: 0,
      failed: 0,
      notRun: 0,
      pairs: 16,
      notReady: [],
      stale: [],
      stopped: null,
    });
    expect(model.calls).toHaveLength(6);
    expect(lines[0]).toContain('bread batch 1 of 3: 3 pairs judged');
    expect(lines[2]).toContain('bread batch 3 of 3 (second judgment): 2 pairs judged');

    const plan = await store.readJudgePlan('bread');
    expect(plan?.batches.map((b) => [b.batch, b.repeat, b.pairs.length])).toEqual([
      [1, false, 3],
      [2, false, 3],
      [3, true, 2],
    ]);
    const first = (plan?.batches ?? []).filter((b) => !b.repeat).flatMap((b) => b.pairs);
    expect(first.map((p) => pairKey(p.a, p.b)).sort()).toEqual(SIX);
    expect(first.map((p) => p.kind).sort()).toEqual([
      'same-answer',
      'same-model',
      'same-model',
      'same-model',
      'two-models',
      'two-models',
    ]);
    expect(plan?.rulesSha256).toBe(SMALL_RULES.sha256);

    const verdicts = verdictsOf(plan, await store.listJudgedBatches());
    expect(verdicts.pending).toBe(0);
    expect(verdicts.judged).toHaveLength(6);
    // Two models' ideas of g2 are the one pair it found different.
    expect(verdicts.judged.filter((v) => !v.same).map((v) => pairKey(v.pair.a, v.pair.b))).toEqual([
      pairKey('a/plain-1/2', 'b/plain-1/1'),
    ]);
    expect(verdicts.repeated).toHaveLength(2);
    expect(verdicts.repeated.every((r) => r.first === r.second)).toBe(true);
  });

  it('shows the judge the problem and the two texts of each pair, in the order the plan drew', async () => {
    const store = await ready();
    const model = topicJudge();
    await judge(model, store, { maxBatches: 1 });
    const request = model.calls[0]?.request;
    expect(request?.system).toBe('# The same idea?');
    expect(request?.tags).toMatchObject({ role: 'eval-idea-judge', runId: 'eval:s1' });
    // The reply's allowance, and the room for a judge that thinks on top of it.
    expect(request?.maxOutputTokens).toBe(600 + 1_000);
    expect(request?.prompt.startsWith('# Problem\n\nWhat could the bakery do?\n\n# Pairs')).toBe(
      true,
    );
    expect(request?.prompt.endsWith('Judge all 3 pairs.')).toBe(true);
    // No id of an idea reaches the judge.
    expect(request?.prompt).not.toMatch(/[aby]\/(plain|brief|list)/);
    const plan = await store.readJudgePlan('bread');
    const shown = pairsShown({ prompt: request?.prompt ?? '' });
    const planned = plan?.batches[0]?.pairs ?? [];
    expect(shown.map((p) => p.n)).toEqual(planned.map((p) => p.n));
    for (const pair of planned) {
      const [aAlias, aSlot] = pair.a.split('/');
      const first = shown.find((p) => p.n === pair.n)?.[pair.flipped ? 'second' : 'first'];
      expect(first).toContain(`as ${aAlias ?? ''} put it in ${aSlot ?? ''} at`);
    }
  });

  it('asks nothing about an idea that is not good', async () => {
    // With g1 rated 1, its three pairs are not worth a judgment.
    const store = await ready({ rating: (topic) => (topic === 'g1' ? 1 : 3) });
    const model = topicJudge();
    const { tally } = await judge(model, store, { repeatsPerProblem: 0 });
    expect(tally).toMatchObject({ items: 2, done: 2, pairs: 6 });
    const plan = await store.readJudgePlan('choir');
    expect(plan?.batches).toHaveLength(1);
    expect(plan?.batches[0]?.pairs.map((p) => pairKey(p.a, p.b)).sort()).toEqual(
      [
        pairKey('b/plain-1/1', 'b/plain-2/1'),
        pairKey('b/list/1', 'b/list/2'),
        pairKey('a/plain-1/2', 'b/plain-1/1'),
      ].sort(),
    );
    for (const made of model.calls) {
      for (const pair of pairsShown(made.request)) expect(topicOf(pair.first)).not.toBe('g1');
    }
  });

  it('leaves a problem alone until its answers are drawn, embedded and rated', async () => {
    const model = topicJudge();
    const unrated = await judge(model, await ready({ rated: false }));
    expect(unrated.tally.notReady).toEqual([
      { problemId: 'bread', why: '36 ideas not rated yet: run rate first' },
      { problemId: 'choir', why: '36 ideas not rated yet: run rate first' },
    ]);
    const unembedded = await judge(model, await ready({ embedded: false }));
    expect(unembedded.tally.notReady.map((n) => n.why)).toEqual([
      'its ideas have no distances yet: run embed first',
      'its ideas have no distances yet: run embed first',
    ]);
    const store = memoryIdeasStore();
    await writeWordedAnswers(
      store,
      SMALL_PROBLEMS.slice(0, 1),
      (_problem, alias, slot) => alias === 'b' && slot === 'list',
    );
    const undrawn = await judge(model, store);
    expect(undrawn.tally.notReady).toEqual([
      { problemId: 'bread', why: '1 answers still to draw' },
      { problemId: 'choir', why: 'no ideas yet' },
    ]);
    expect(undrawn.lines[0]).toBe('   bread: left alone (1 answers still to draw)');
    expect(model.calls).toHaveLength(0);
    expect(await store.readJudgePlan('bread')).toBeUndefined();
  });

  it('can be resumed: a judged batch is not asked again, and the plan is kept', async () => {
    const store = await ready();
    const model = topicJudge();
    const first = await judge(model, store, { maxBatches: 2 });
    expect(first.tally).toMatchObject({ items: 6, done: 2, notRun: 4, onDisk: 0 });
    const plan = await store.readJudgePlan('bread');
    const second = await judge(model, store);
    expect(second.tally).toMatchObject({ items: 6, done: 4, onDisk: 2, notRun: 0 });
    expect(await store.readJudgePlan('bread')).toEqual(plan);
    expect((await judge(model, store)).tally).toMatchObject({ done: 0, onDisk: 6, pairs: 0 });
    expect(model.calls).toHaveLength(6);
  });

  it('leaves alone a problem whose plan is of other rules or other ratings than it now has', async () => {
    const store = await ready();
    const model = topicJudge();
    await judge(model, store, { maxBatches: 1 });
    // Every problem that is ready gets its plan at the first invocation. Other rules after
    // that are not the rules any of the plans was made under.
    const changed = await judge(model, store, {
      rules: { ...SMALL_RULES, edge: 0.2, sha256: '2'.repeat(64) },
    });
    expect(changed.tally.stale).toEqual(['bread', 'choir']);
    expect(changed.tally.done).toBe(0);
    expect(changed.lines[0]).toBe(
      '   bread: left alone (its plan of pairs is of other ideas, ratings or rules than it now has)',
    );
    // An idea of bread is rated again, and is no longer good: its plan is of other ratings.
    // The choir's plan stands, and its three batches are judged.
    await writeRatings(store, 'bread', (topic) => (topic === 'g6' ? 0 : 3));
    const rerated = await judge(model, store);
    expect(rerated.tally.stale).toEqual(['bread']);
    expect(rerated.tally).toMatchObject({ done: 3, onDisk: 0 });
    expect(model.calls).toHaveLength(4);
  });

  it('records a batch asked twice, and one that failed for the next invocation', async () => {
    const store = await ready();
    let down = true;
    // The first reply of all leaves every pair out; every call about the choir fails while `down`.
    const scripted = topicJudge({
      script: (request, call) =>
        call === 0
          ? { object: { judgements: [] }, usage: { inputTokens: 400, outputTokens: 10 } }
          : down && request.prompt.includes('concert')
            ? { error: { kind: 'network', message: 'reset', attempts: 1 } }
            : undefined,
    });
    const first = await judge(scripted, store);
    expect(first.tally).toMatchObject({ done: 3, failed: 3 });
    expect(await store.readJudgedBatch('bread', 1)).toMatchObject({
      outcome: 'judged',
      attempts: 2,
    });
    expect(first.lines[0]).toContain('(asked twice)');
    expect(await store.readJudgedBatch('choir', 1)).toMatchObject({
      outcome: 'failed',
      why: 'network: reset',
      tries: 1,
    });
    expect(first.lines.some((line) => line.includes('choir batch 1 of 3: FAILED'))).toBe(true);
    down = false;
    const second = await judge(scripted, store);
    expect(second.tally).toMatchObject({ onDisk: 3, done: 3, failed: 0 });
    expect(await store.readJudgedBatch('choir', 1)).toMatchObject({ outcome: 'judged', tries: 2 });
  });

  it('stops at the stage cap, counted over invocations, and at the month’s limit', async () => {
    const store = await ready();
    const model = topicJudge({ pricing: SCENARIO_PRICING });
    // A call costs $0.0009 and reserves a little over $0.008 at its whole allowance.
    const first = await judge(model, store, { capUsd: 0.0088 });
    expect(first.tally.done).toBe(1);
    expect(first.tally.spentUsd).toBeCloseTo(0.0009, 6);
    expect(first.tally.stopped).toContain('stage cap');
    expect(first.tally.notRun).toBe(5);
    const second = await judge(model, store, { capUsd: 0.0088 });
    expect(second.tally).toMatchObject({ onDisk: 1, done: 0 });
    expect(second.tally.stageSpentUsd).toBeCloseTo(0.0009, 6);
    const spent = await judge(model, store, {
      month: { spentUsd: () => Promise.resolve(27.5), limitUsd: 27 },
    });
    expect(spent.tally.stopped).toBe('monthly_budget: $27.5000 of $27.00 spent');
    expect(model.calls).toHaveLength(1);
  });

  it('stops at once when the provider refuses the key or the bill', async () => {
    const store = await ready();
    const refused = topicJudge({
      script: () => ({
        error: { kind: 'billing', message: 'credit balance too low', attempts: 1 },
      }),
    });
    const { tally } = await judge(refused, store);
    expect(tally).toMatchObject({ failed: 1, notRun: 5, stopped: 'billing' });
  });
});

describe('countCandidates', () => {
  it('counts the pairs under the edge by kind, and those between two good ideas once all are rated', async () => {
    const draws = async (store: IdeasStore) => store.listDraws();
    const unrated = await ready({ rated: false });
    expect(
      await countCandidates(unrated, JUDGED_DESIGN, SMALL_RULES, 'bread', await draws(unrated)),
    ).toEqual({
      underEdge: { 'same-answer': 1, 'same-model': 3, 'two-models': 2 },
      bothGood: null,
      ideas: 36,
      rated: 0,
      good: 0,
    });
    const rated = await ready({ rating: (topic) => (topic === 'g1' ? 1 : 3) });
    expect(
      await countCandidates(rated, JUDGED_DESIGN, SMALL_RULES, 'bread', await draws(rated)),
    ).toMatchObject({
      underEdge: { 'same-answer': 1, 'same-model': 3, 'two-models': 2 },
      bothGood: { 'same-answer': 1, 'same-model': 1, 'two-models': 1 },
      rated: 36,
      // Nine of the thirty-six are g1.
      good: 27,
    });
    // A lower edge for two ideas of one model, as rules may give one for each kind of pair.
    expect(
      (
        await countCandidates(
          rated,
          JUDGED_DESIGN,
          { edge: { 'same-answer': 0.28, 'same-model': 0.08, 'two-models': 0.28 } },
          'bread',
          await draws(rated),
        )
      )?.underEdge,
    ).toEqual({ 'same-answer': 1, 'same-model': 0, 'two-models': 2 });
    const unembedded = await ready({ embedded: false });
    expect(
      await countCandidates(
        unembedded,
        JUDGED_DESIGN,
        SMALL_RULES,
        'bread',
        await draws(unembedded),
      ),
    ).toBeNull();
  });
});
