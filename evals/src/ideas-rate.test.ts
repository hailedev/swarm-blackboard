import { createFakeModel, type FakeModel, type FakeResponse, type ModelRequest } from '@team/core';
import { SCENARIO_PRICING } from '@team/core/testing';
import { describe, expect, it } from 'vitest';

import {
  SMALL_DESIGN,
  SMALL_PROBLEMS,
  SMALL_PROMPTS,
  topicOf,
  writeAnswers,
} from './ideas-fixtures';
import { askComplete, everyNumberOnce } from './ideas-judge-call';
import { problemAnswers } from './ideas-pools';
import {
  makeRatingPlan,
  ratingPrompt,
  ratingsOf,
  RatingsReplySchema,
  runIdeasRate,
} from './ideas-rate';
import { memoryIdeasStore, type IdeasStore } from './ideas-store';
import { PassBudget } from './pass';

// The rating stage of a measurement of idea pools (ADR-0022), on a scripted rater: batches
// that mix the arms and show none, a text rated once, and a reply that must answer for
// every idea.

const ideasIn = (request: ModelRequest<unknown>): { n: number; text: string }[] =>
  [...request.prompt.matchAll(/^(\d+)\. (.+)$/gm)].map((m) => ({
    n: Number(m[1]),
    text: m[2] ?? '',
  }));

/** Rates a `g` topic 3 and a `b` topic 0, unless `script` says otherwise for a call. */
const rater = (
  script: (request: ModelRequest<unknown>, call: number) => FakeResponse | undefined = () =>
    undefined,
  priced = false,
): FakeModel =>
  createFakeModel({
    id: 'scripted-rater',
    pricing: priced ? SCENARIO_PRICING : null,
    script: (request, call) =>
      script(request, call) ?? {
        object: {
          ratings: ideasIn(request).map(({ n, text }) => ({
            n,
            rating: topicOf(text).startsWith('g') ? 3 : 0,
          })),
        },
        usage: { inputTokens: 500, outputTokens: 300, reasoningTokens: 200 },
      },
  });

const filled = async (): Promise<IdeasStore> => {
  const store = memoryIdeasStore();
  await writeAnswers(store);
  return store;
};

const rate = async (
  model: FakeModel,
  store: IdeasStore,
  overrides: {
    capUsd?: number;
    maxBatches?: number;
    month?: { spentUsd(): Promise<number>; limitUsd: number };
  } = {},
) => {
  const lines: string[] = [];
  const tally = await runIdeasRate(
    {
      sessionId: 's1',
      problems: [...SMALL_PROBLEMS].reverse(),
      design: SMALL_DESIGN,
      capUsd: overrides.capUsd ?? 1,
      ...(overrides.maxBatches === undefined ? {} : { maxBatches: overrides.maxBatches }),
    },
    {
      store,
      raterModel: model,
      system: SMALL_PROMPTS.rater.text,
      month: overrides.month ?? null,
      now: () => 5_000,
      log: (line) => lines.push(line),
    },
  );
  return { tally, lines };
};

const itemsOf = async (store: IdeasStore, problemId: string) =>
  problemAnswers(
    SMALL_DESIGN,
    (await store.listDraws()).filter((d) => d.problemId === problemId),
  ).items;

describe('makeRatingPlan', () => {
  it('rates each text once, in batches of about the same size that mix every arm', async () => {
    const items = await itemsOf(await filled(), 'bread');
    // Thirty-six ideas over eleven topics: eleven texts.
    expect(items).toHaveLength(36);
    const plan = makeRatingPlan('bread', items, 7, 5, 'now');
    expect(plan.batches.map((b) => b.items.length)).toEqual([4, 4, 3]);
    expect(plan.batches.map((b) => b.batch)).toEqual([1, 2, 3]);
    for (const batch of plan.batches) {
      expect(batch.items.map((item) => item.n)).toEqual(batch.items.map((_, i) => i + 1));
    }
    const all = plan.batches.flatMap((b) => b.items);
    expect(all).toHaveLength(11);
    // Every idea is in exactly one item, and an item holds every idea with its text.
    expect(all.flatMap((item) => item.ideaIds).sort()).toEqual(items.map((item) => item.id).sort());
    const byId = new Map(items.map((item) => [item.id, item]));
    for (const item of all) {
      expect(new Set(item.ideaIds.map((id) => topicOf(byId.get(id)?.text ?? ''))).size).toBe(1);
    }
    const g1 = all.find((item) => topicOf(byId.get(item.ideaIds[0] ?? '')?.text ?? '') === 'g1');
    // g1 is written twelve times over the three models: one rating serves them all.
    expect(g1?.ideaIds).toHaveLength(12);
    // A batch is not one model's answers: it holds ideas of more than one.
    for (const batch of plan.batches) {
      const owners = new Set(
        batch.items.flatMap((item) => item.ideaIds.map((id) => id.split('/')[0])),
      );
      expect(owners.size).toBeGreaterThan(1);
    }
  });

  it('is the same for the same seed, and another order for another', async () => {
    const items = await itemsOf(await filled(), 'bread');
    const order = (seed: number, problemId = 'bread') =>
      makeRatingPlan(problemId, items, seed, 5, 'now').batches.flatMap((b) =>
        b.items.map((i) => i.ideaIds[0]),
      );
    expect(order(7)).toEqual(order(7));
    expect(order(8)).not.toEqual(order(7));
    expect(order(7, 'choir')).not.toEqual(order(7));
  });

  it('shows the rater the problem and numbered ideas, and nothing of who made them', async () => {
    const items = await itemsOf(await filled(), 'bread');
    const prompt = ratingPrompt(
      { statement: 'What could the bakery do?' },
      items.slice(0, 2).map((item, i) => ({ n: i + 1, text: item.text })),
    );
    expect(prompt).toBe(
      '# Problem\n\nWhat could the bakery do?\n\n# Ideas\n\n1. Topic g1. Everything about g1.\n2. Topic g2. Everything about g2.\n\nRate all 2 ideas.',
    );
  });
});

describe('everyNumberOnce', () => {
  it('hands back the answers in order when every number is there once', () => {
    expect(everyNumberOnce([{ n: 2 }, { n: 1 }, { n: 3 }], 3, 'rating')).toEqual({
      ok: true,
      value: [{ n: 1 }, { n: 2 }, { n: 3 }],
    });
  });

  it('says what is missing, given twice or not in the list', () => {
    const missing = everyNumberOnce([{ n: 1 }], 3, 'rating');
    expect(!missing.ok && missing.error).toBe(
      'the reply does not cover the 3 asked: no rating for 2, 3',
    );
    const twice = everyNumberOnce([{ n: 1 }, { n: 1 }, { n: 2 }], 2, 'rating');
    expect(!twice.ok && twice.error).toContain('1 given twice');
    const stranger = everyNumberOnce([{ n: 1 }, { n: 2 }, { n: 9 }], 2, 'rating');
    expect(!stranger.ok && stranger.error).toContain('1 for a number not in the list');
  });
});

describe('askComplete', () => {
  const call = (model: FakeModel, budget = new PassBudget(1)) =>
    askComplete({
      model,
      system: 's',
      prompt: '1. Topic g1.\n2. Topic b1.',
      schema: RatingsReplySchema,
      maxOutputTokens: 600,
      thinkingRoomTokens: 1_000,
      budget,
      tags: { role: 'eval-idea-rate', runId: 'eval:s1', round: 0 },
      check: (reply) => everyNumberOnce(reply.ratings, 2, 'rating'),
    });

  it('asks once when the reply is complete, with the room for thinking on top', async () => {
    const model = rater();
    const outcome = await call(model);
    expect(outcome).toMatchObject({ kind: 'answered', attempts: 1 });
    expect(model.calls[0]?.request.maxOutputTokens).toBe(1_600);
  });

  it('asks once more for a reply that leaves an idea out, and adds up what both cost', async () => {
    const model = rater(
      (_request, i) =>
        i === 0
          ? {
              object: { ratings: [{ n: 1, rating: 3 }] },
              usage: { inputTokens: 500, outputTokens: 100 },
            }
          : undefined,
      true,
    );
    const budget = new PassBudget(1);
    const outcome = await call(model, budget);
    expect(outcome).toMatchObject({ kind: 'answered', attempts: 2 });
    expect(outcome.kind === 'answered' && outcome.usage.outputTokens).toBe(400);
    expect(budget.spentUsd).toBeCloseTo(outcome.kind === 'answered' ? outcome.costUsd : -1);
    expect(model.calls[1]?.request.prompt).toBe(model.calls[0]?.request.prompt);
  });

  it('fails after a second reply that is no better, and after a provider failure at once', async () => {
    const never = rater(() => ({
      object: { ratings: [] },
      usage: { inputTokens: 500, outputTokens: 10 },
    }));
    const twice = await call(never);
    expect(twice).toMatchObject({ kind: 'failed', attempts: 2, errorKind: null });
    expect(twice.kind === 'failed' && twice.why).toContain('on the second request too');
    expect(never.calls).toHaveLength(2);
    const down = rater(() => ({ error: { kind: 'overloaded', message: 'busy', attempts: 3 } }));
    expect(await call(down)).toMatchObject({
      kind: 'failed',
      attempts: 1,
      errorKind: 'overloaded',
    });
    expect(down.calls).toHaveLength(1);
    const cut = rater(() => ({
      object: { ratings: 'x' },
      usage: { inputTokens: 500, outputTokens: 1_600 },
    }));
    const stopped = await call(cut);
    expect(stopped.kind === 'failed' && stopped.why).toContain(
      'used its whole allowance of 1600 output tokens',
    );
  });

  it('makes no call that what is left does not cover whole', async () => {
    const model = rater(() => undefined, true);
    // 1,600 output tokens at $5 a million is $0.008, and the prompt on top.
    expect(await call(model, new PassBudget(0.008))).toMatchObject({ kind: 'not_run' });
    expect(model.calls).toHaveLength(0);
    expect(await call(model, new PassBudget(0.009))).toMatchObject({ kind: 'answered' });
  });
});

describe('runIdeasRate', () => {
  it('rates every idea once, in the order it is given the problems, and can be resumed', async () => {
    const store = await filled();
    const model = rater();
    const first = await rate(model, store, { maxBatches: 2 });
    expect(first.tally).toMatchObject({ items: 6, done: 2, notRun: 4, onDisk: 0 });
    // The held-out problem was given first.
    expect(first.lines[0]).toContain('choir batch 1 of 3');
    const second = await rate(model, store);
    expect(second.tally).toMatchObject({ items: 6, done: 4, onDisk: 2, notRun: 0, failed: 0 });
    expect(model.calls).toHaveLength(6);
    expect(model.calls[0]?.request.tags.role).toBe('eval-idea-rate');
    expect(model.calls[0]?.request.system).toBe('# Rating ideas');
    // Nothing of who made an idea reaches the rater.
    for (const made of model.calls)
      expect(made.request.prompt).not.toMatch(/plain-|brief-|list|\/[aby]\//);

    const batches = await store.listRatingBatches();
    const ratings = ratingsOf(await store.readRatingPlan('bread'), batches);
    const items = await itemsOf(store, 'bread');
    expect(ratings.size).toBe(36);
    for (const item of items) {
      expect(ratings.get(item.id)).toBe(topicOf(item.text).startsWith('g') ? 3 : 0);
    }
    // A third invocation finds everything on disk.
    expect((await rate(model, store)).tally).toMatchObject({ done: 0, onDisk: 6 });
    expect(model.calls).toHaveLength(6);
  });

  it('records a batch that had to be asked twice, and one that failed for the next invocation', async () => {
    const store = await filled();
    let broken = true;
    const model = rater((request, call) => {
      if (call === 0)
        return { object: { ratings: [] }, usage: { inputTokens: 500, outputTokens: 10 } };
      return broken && request.prompt.includes('bakery')
        ? { error: { kind: 'network', message: 'reset', attempts: 1 } }
        : undefined;
    });
    const first = await rate(model, store);
    expect(first.tally).toMatchObject({ done: 3, failed: 3 });
    expect(await store.readRatingBatch('choir', 1)).toMatchObject({
      outcome: 'rated',
      attempts: 2,
    });
    expect(await store.readRatingBatch('bread', 1)).toMatchObject({
      outcome: 'failed',
      why: 'network: reset',
      tries: 1,
    });
    expect(
      ratingsOf(await store.readRatingPlan('bread'), await store.listRatingBatches()).size,
    ).toBe(0);
    broken = false;
    const second = await rate(model, store);
    expect(second.tally).toMatchObject({ onDisk: 3, done: 3, failed: 0 });
    expect(await store.readRatingBatch('bread', 1)).toMatchObject({ outcome: 'rated', tries: 2 });
  });

  it('stops at the stage cap, counted over invocations, and at the month’s limit', async () => {
    const store = await filled();
    const model = rater(() => undefined, true);
    // A batch costs $0.002 and reserves about $0.0082 at its whole allowance.
    const first = await rate(model, store, { capUsd: 0.011 });
    expect(first.tally.done).toBe(2);
    expect(first.tally.stopped).toContain('stage cap');
    expect(first.tally.notRun).toBe(4);
    const second = await rate(model, store, { capUsd: 0.011 });
    expect(second.tally).toMatchObject({ onDisk: 2, done: 0 });
    expect(second.tally.stageSpentUsd).toBeCloseTo(first.tally.spentUsd);
    const spent = await rate(model, store, {
      month: { spentUsd: () => Promise.resolve(20.5), limitUsd: 20 },
    });
    expect(spent.tally.stopped).toBe('monthly_budget: $20.5000 of $20.00 spent');
    expect(model.calls).toHaveLength(2);
  });

  it('leaves alone a problem with an answer still to draw, and one whose plan is of other ideas', async () => {
    const store = memoryIdeasStore();
    await writeAnswers(
      store,
      SMALL_PROBLEMS,
      (problemId, alias, slot) => problemId === 'choir' && alias === 'b' && slot === 'list',
    );
    const model = rater();
    const first = await rate(model, store);
    expect(first.tally.unsettled).toEqual(['choir']);
    expect(first.tally).toMatchObject({ items: 3, done: 3 });
    // The missing answer arrives: choir can be planned; bread's plan is unchanged.
    await writeAnswers(store, SMALL_PROBLEMS.slice(1));
    const second = await rate(model, store);
    expect(second.tally).toMatchObject({ unsettled: [], stale: [], done: 3, onDisk: 3 });
    // An answer of bread is drawn again after its plan was made: the plan is not remade.
    const plan = await store.readRatingPlan('bread');
    await store.writeRatingPlan({
      ...(plan ?? makeRatingPlan('bread', [], 7, 5, 'now')),
      ideasSha256: 'f'.repeat(64),
    });
    const third = await rate(model, store);
    expect(third.tally.stale).toEqual(['bread']);
    expect(third.lines.some((line) => line.includes('its rating plan is of other ideas'))).toBe(
      true,
    );
  });
});
