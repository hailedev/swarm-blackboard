import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createFakeModel, type FakeModel, type FakeResponse, type ModelRequest } from '@team/core';
import { afterEach, describe, expect, it } from 'vitest';

import { cosineDistances, runIdeasEmbed, type Embedder } from './ideas-embed';
import { createFakeEmbedder } from './ideas-fake';
import {
  answeredDraw,
  SMALL_DESIGN,
  SMALL_PROBLEMS,
  SMALL_PROMPTS,
  smallManifest,
  topicIdea,
  topicOf,
  writeAnswers,
  writeDistances,
  writeRatings,
} from './ideas-fixtures';
import { fitThreshold, judgedPairs, pairsPrompt, runIdeasPairs, samplePairs } from './ideas-pairs';
import { problemAnswers } from './ideas-pools';
import {
  decodeDistances,
  encodeDistances,
  fileIdeasStore,
  ideaText,
  memoryIdeasStore,
  textKey,
  type IdeasStore,
} from './ideas-store';

// Distances between ideas, and the threshold under which two are the same idea (ADR-0022):
// the embedding stage, the store's record of distances, the sample of pairs a judge is
// shown, and the fit of the threshold to its judgments.

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** An embedder that puts each topic on an axis of its own: one topic, distance 0; two, distance 1. */
const topicEmbedder = (calls: string[][] = []): Embedder => ({
  model: 'embedder',
  digest: 'digest-1',
  embed: (texts) => {
    calls.push([...texts]);
    return Promise.resolve({
      ok: true,
      value: texts.map((text) => {
        const topic = topicOf(text);
        const axis = Number(topic.slice(1)) + (topic.startsWith('b') ? 10 : 0);
        return Array.from({ length: 16 }, (_, i) => (i === axis ? 2 : 0));
      }),
    });
  },
});

describe('distances', () => {
  it('are the cosine distance: 0 for one direction, 1 at a right angle, 2 for opposite', () => {
    const distance = cosineDistances([
      [1, 0],
      [5, 0],
      [0, 3],
      [-2, 0],
      [0, 0],
    ]);
    expect(distance(0, 1)).toBeCloseTo(0);
    expect(distance(0, 2)).toBeCloseTo(1);
    expect(distance(0, 3)).toBeCloseTo(2);
    expect(distance(2, 0)).toBeCloseTo(1);
    // A vector of nothing is at a right angle to everything.
    expect(distance(0, 4)).toBeCloseTo(1);
  });

  it('are kept as the upper triangle, to within a step of 0.00003', () => {
    const points = [0, 0.11111, 0.7, 1.23456, 2];
    const distance = (i: number, j: number) => Math.abs((points[i] ?? 0) - (points[j] ?? 0));
    const encoded = encodeDistances(5, distance);
    // Ten pairs, two bytes each.
    expect(Buffer.from(encoded, 'base64')).toHaveLength(20);
    const decoded = decodeDistances({ encoded, ideaIds: ['a', 'b', 'c', 'd', 'e'] });
    for (let i = 0; i < 5; i += 1) {
      for (let j = 0; j < 5; j += 1) expect(decoded(i, j)).toBeCloseTo(distance(i, j), 4);
    }
    expect(decoded(3, 1)).toBe(decoded(1, 3));
    expect(encodeDistances(1, distance)).toBe('');
    expect(decodeDistances({ encoded: '', ideaIds: ['a'] })(0, 0)).toBe(0);
  });

  it('read an idea as its title and description on one line', () => {
    const idea = { title: ' Sell it as crumbs. ', description: 'Dry it,\ngrind it.\n\nSell it.' };
    expect(ideaText(idea)).toBe('Sell it as crumbs. Dry it, grind it. Sell it.');
    expect(textKey(idea)).toBe('sell it as crumbs. dry it, grind it. sell it.');
    expect(
      textKey({ title: 'SELL IT AS CRUMBS', description: 'Dry it,  grind it. Sell it.' }),
    ).toBe(textKey(idea));
  });
});

describe('runIdeasEmbed', () => {
  const embed = (store: IdeasStore, embedder: Embedder, lines: string[] = []) =>
    runIdeasEmbed(
      { problemIds: ['bread', 'choir', 'nothing'], design: SMALL_DESIGN },
      { store, embedder, now: () => 1_000, log: (line) => lines.push(line) },
    );

  it('embeds every idea of a problem and keeps the distance between every two', async () => {
    const store = memoryIdeasStore();
    await writeAnswers(store);
    const calls: string[][] = [];
    const tally = await embed(store, topicEmbedder(calls));
    expect(tally).toEqual({
      done: ['bread', 'choir'],
      onDisk: [],
      empty: ['nothing'],
      unsettled: [],
      failed: null,
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toHaveLength(36);
    expect(calls[0]?.[0]).toBe('Topic g1. Everything about g1.');
    const record = await store.readDistances('bread');
    expect(record).toMatchObject({
      embedder: { model: 'embedder', digest: 'digest-1' },
      dimensions: 16,
    });
    const items = problemAnswers(
      SMALL_DESIGN,
      (await store.listDraws()).filter((d) => d.problemId === 'bread'),
    ).items;
    expect(record?.ideaIds).toEqual(items.map((item) => item.id));
    const distance = decodeDistances(record ?? { encoded: '', ideaIds: [] });
    items.forEach((a, i) => {
      items.forEach((b, j) => {
        expect(distance(i, j)).toBeCloseTo(topicOf(a.text) === topicOf(b.text) ? 0 : 1, 4);
      });
    });
  });

  it('leaves alone a problem whose ideas have not changed, and embeds again one whose have', async () => {
    const store = memoryIdeasStore();
    await writeAnswers(
      store,
      SMALL_PROBLEMS,
      (problemId, alias, slot) => problemId === 'choir' && alias === 'b' && slot === 'list',
    );
    const calls: string[][] = [];
    const first = await embed(store, topicEmbedder(calls));
    // A problem with an answer still to draw is embedded as it stands, and is due again.
    expect(first).toMatchObject({ done: ['bread', 'choir'], unsettled: ['choir'] });
    await store.writeDraw(
      answeredDraw('choir', 'b', 'list', ['g5', 'g6', 'g1', 'b3'].map(topicIdea)),
    );
    const second = await embed(store, topicEmbedder(calls));
    expect(second).toMatchObject({ done: ['choir'], onDisk: ['bread'], unsettled: [] });
    expect(calls.map((texts) => texts.length)).toEqual([36, 32, 36]);
    // Another embedding model is another set of distances.
    const third = await embed(store, { ...topicEmbedder(calls), model: 'other' });
    expect(third.done).toEqual(['bread', 'choir']);
  });

  it('ends on a failure of the embedder, and says why', async () => {
    const store = memoryIdeasStore();
    await writeAnswers(store);
    const lines: string[] = [];
    const tally = await embed(
      store,
      {
        model: 'e',
        digest: null,
        embed: () => Promise.resolve({ ok: false, error: 'the model is not there' }),
      },
      lines,
    );
    expect(tally).toMatchObject({ done: [], failed: 'the model is not there' });
    expect(lines).toEqual(['   bread: FAILED (the model is not there)']);
    const short = await embed(store, {
      model: 'e',
      digest: null,
      embed: () => Promise.resolve({ ok: true, value: [[1]] }),
    });
    expect(short.failed).toBe('1 vectors for 36 ideas');
  });

  it('puts texts that share words close together under the scripted embedder', async () => {
    const embedded = await createFakeEmbedder().embed([
      'Start a lending shelf. Set up a lending shelf from the store room.',
      'Start a lending shelf. Set up a lending shelf from the store room. It follows the brief.',
      'Hold a concert in the market hall with the brass band.',
    ]);
    if (!embedded.ok) throw new Error(embedded.error);
    const distance = cosineDistances(embedded.value);
    expect(distance(0, 1)).toBeLessThan(0.2);
    expect(distance(0, 2)).toBeGreaterThan(0.5);
  });
});

describe('the store on disk', () => {
  it('keeps every kind of record, and lists what a stage has spent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'swarm-ideas-'));
    tempDirs.push(dir);
    const store = fileIdeasStore(dir);
    expect(await store.readManifest()).toBeUndefined();
    await store.writeManifest(smallManifest());
    await writeAnswers(store);
    await writeDistances(store, 'bread');
    await writeRatings(store, 'bread');
    await store.writeThreshold(
      fitThreshold(
        [
          { distance: 0.1, same: true },
          { distance: 0.9, same: false },
        ],
        'now',
      ),
    );
    await store.writePairBatch({
      problemId: 'bread',
      at: 'now',
      judgeModelId: 'm',
      pairs: [{ n: 1, a: 'a/list/1', b: 'b/list/3', distance: 0, rank: 1 }],
      closest: 1_000,
      sample: '',
      band: null,
      usage: {
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        costUsd: 0.02,
      },
      spentUsd: 0.02,
      tries: 1,
      attempts: 1,
      outcome: 'judged',
      judgements: [{ n: 1, same: true }],
    });

    const again = fileIdeasStore(dir);
    expect(await again.readManifest()).toEqual(smallManifest());
    expect(await again.listDraws()).toHaveLength(30);
    expect(
      await again.readDraw({ problemId: 'choir', alias: 'a', slot: 'list', index: 1 }),
    ).toMatchObject({
      outcome: 'answered',
      asked: 4,
    });
    expect(
      await again.readDraw({ problemId: 'choir', alias: 'a', slot: 'list', index: 2 }),
    ).toBeUndefined();
    expect((await again.readDistances('bread'))?.ideaIds).toHaveLength(36);
    expect(await again.readDistances('choir')).toBeUndefined();
    expect((await again.readRatingPlan('bread'))?.batches).toHaveLength(3);
    expect(await again.listRatingBatches()).toHaveLength(3);
    expect(await again.readRatingBatch('bread', 2)).toMatchObject({ outcome: 'rated', batch: 2 });
    expect(await again.readThreshold()).toMatchObject({ threshold: 0.5 });
    expect(await again.listPairBatches()).toHaveLength(1);
    expect(await judgedPairs(again)).toEqual([
      {
        problemId: 'bread',
        pair: { n: 1, a: 'a/list/1', b: 'b/list/3', distance: 0, rank: 1 },
        same: true,
      },
    ]);
  });
});

describe('samplePairs', () => {
  const item = (alias: string, slot: string, topic: string) => ({
    alias,
    slot,
    idea: topicIdea(topic),
  });

  it('takes pairs spread evenly by rank over the closest, the closest first', () => {
    // Five ideas of five answers on a line: ten pairs, all eligible.
    const points = [0, 1, 3, 7, 15];
    const items = points.map((_, i) => item(`m${String(i)}`, 'list', `g${String(i)}`));
    const distance = (i: number, j: number) => Math.abs((points[i] ?? 0) - (points[j] ?? 0));
    const all = samplePairs(items, distance, 10, 100);
    expect(all.map((pair) => pair.distance)).toEqual([1, 2, 3, 4, 6, 7, 8, 12, 14, 15]);
    expect(all.map((pair) => pair.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // Four of the ten, from the closest to the farthest.
    expect(samplePairs(items, distance, 4, 100).map((pair) => pair.rank)).toEqual([1, 4, 7, 10]);
    // Only the six closest are looked at.
    expect(samplePairs(items, distance, 3, 6).map((pair) => pair.distance)).toEqual([1, 4, 7]);
    expect(samplePairs(items, distance, 1, 100).map((pair) => pair.rank)).toEqual([1]);
  });

  it('takes a further sample from a band of distances, of two models only when told to', () => {
    const points = [0, 1, 3, 7, 15];
    const items = points.map((_, i) =>
      item(i < 2 ? 'm0' : `m${String(i)}`, `s${String(i)}`, `g${String(i)}`),
    );
    const distance = (i: number, j: number) => Math.abs((points[i] ?? 0) - (points[j] ?? 0));
    // Distances from 3 up to, not including, 12: 3, 4, 6, 7, 8.
    expect(
      samplePairs(items, distance, 10, 100, { from: 3, to: 12 }).map((pair) => pair.distance),
    ).toEqual([3, 4, 6, 7, 8]);
    // Spread evenly over that band, from its closest to its farthest.
    expect(
      samplePairs(items, distance, 3, 100, { from: 3, to: 12 }).map((pair) => pair.distance),
    ).toEqual([3, 6, 8]);
    // The first two ideas are one model's: their pair, at distance 1, is left out.
    expect(
      samplePairs(items, distance, 10, 100, { twoModels: true, to: 3 }).map(
        (pair) => pair.distance,
      ),
    ).toEqual([2]);
    expect(samplePairs(items, distance, 10, 100, { to: 3 }).map((pair) => pair.distance)).toEqual([
      1, 2,
    ]);
  });

  it('never pairs two ideas of one answer, nor two with the same text', () => {
    const items = [
      item('a', 'plain-1', 'g1'),
      item('a', 'plain-1', 'g2'),
      item('a', 'plain-2', 'g1'),
      item('b', 'plain-1', 'g3'),
    ];
    const pairs = samplePairs(items, () => 0.5, 10, 100);
    // Of six pairs, the two of one answer and the two with one text are left out.
    expect(pairs.map((pair) => [pair.a, pair.b])).toEqual([
      [0, 3],
      [1, 2],
      [1, 3],
      [2, 3],
    ]);
    expect(samplePairs([], () => 0, 5, 100)).toEqual([]);
  });
});

describe('fitThreshold', () => {
  const judged = (pairs: [number, boolean][]) =>
    pairs.map(([distance, same]) => ({ distance, same }));

  it('puts the line in the gap that separates same from different', () => {
    const fit = fitThreshold(
      judged([
        [0.1, true],
        [0.2, true],
        [0.3, true],
        [0.5, false],
        [0.6, false],
      ]),
      'now',
    );
    expect(fit).toMatchObject({
      pairs: 5,
      same: 3,
      different: 2,
      sameWithin: 1,
      differentBeyond: 1,
      balancedAccuracy: 1,
      range: { from: 0.3, to: 0.5 },
      sampled: { from: 0.1, to: 0.6 },
    });
    expect(fit.threshold).toBeCloseTo(0.4);
  });

  it('takes the best balance where the two overlap', () => {
    // A different pair at 0.25 sits among the same ones, and a same pair at 0.55 among the different.
    const fit = fitThreshold(
      judged([
        [0.1, true],
        [0.2, true],
        [0.25, false],
        [0.3, true],
        [0.35, true],
        [0.5, false],
        [0.55, true],
        [0.6, false],
        [0.7, false],
      ]),
      'now',
    );
    // A line after 0.35: four of five same pairs within, three of four different beyond.
    expect(fit.threshold).toBeCloseTo(0.425);
    expect(fit.sameWithin).toBe(0.8);
    expect(fit.differentBeyond).toBe(0.75);
    expect(fit.balancedAccuracy).toBeCloseTo(0.775);
  });

  it('takes the lower of two lines that separate as well as each other', () => {
    const fit = fitThreshold(
      judged([
        [0.1, true],
        [0.2, true],
        [0.25, false],
        [0.3, true],
        [0.5, false],
        [0.55, true],
        [0.6, false],
        [0.7, false],
      ]),
      'now',
    );
    // After 0.2: half the same pairs within, every different pair beyond. After 0.3: three
    // quarters of each. Both come to 0.75.
    expect(fit.balancedAccuracy).toBe(0.75);
    expect(fit.threshold).toBeCloseTo(0.225);
    expect(fit.range).toEqual({ from: 0.2, to: 0.25 });
  });

  it('sets no threshold when the judge called every pair alike, or judged none', () => {
    expect(
      fitThreshold(
        judged([
          [0.1, true],
          [0.2, true],
        ]),
        'now',
      ),
    ).toMatchObject({
      threshold: null,
      balancedAccuracy: null,
      same: 2,
      different: 0,
    });
    expect(fitThreshold([], 'now')).toMatchObject({ pairs: 0, threshold: null, sampled: null });
  });
});

describe('runIdeasPairs', () => {
  const pairsIn = (request: ModelRequest<unknown>) =>
    [...request.prompt.matchAll(/^Pair (\d+)\nA: (.+)\nB: (.+)$/gm)].map((m) => ({
      n: Number(m[1]),
      same: topicOf(m[2] ?? '') === topicOf(m[3] ?? ''),
    }));
  const judge = (
    script: (request: ModelRequest<unknown>, call: number) => FakeResponse | undefined = () =>
      undefined,
  ): FakeModel =>
    createFakeModel({
      id: 'scripted-judge',
      script: (request, call) =>
        script(request, call) ?? {
          object: { judgements: pairsIn(request) },
          usage: { inputTokens: 400, outputTokens: 200, reasoningTokens: 100 },
        },
    });
  const run = async (store: IdeasStore, model: FakeModel, lines: string[] = []) =>
    runIdeasPairs(
      { sessionId: 's1', problems: SMALL_PROBLEMS.slice(0, 1), design: SMALL_DESIGN, capUsd: 1 },
      {
        store,
        judgeModel: model,
        system: SMALL_PROMPTS.sameIdea.text,
        month: null,
        now: () => 1_000,
        log: (line) => lines.push(line),
      },
    );

  it('shows the judge the problem and each pair as A and B', () => {
    expect(
      pairsPrompt({ statement: 'What could the bakery do?' }, [
        { n: 1, first: 'Topic g1. Everything about g1.', second: 'Topic g2. Everything about g2.' },
      ]),
    ).toBe(
      '# Problem\n\nWhat could the bakery do?\n\n# Pairs\n\nPair 1\nA: Topic g1. Everything about g1.\nB: Topic g2. Everything about g2.\n\nJudge all 1 pairs.',
    );
  });

  it('will not judge pairs of ideas that have no distances yet', async () => {
    const store = memoryIdeasStore();
    await writeAnswers(store);
    const lines: string[] = [];
    const model = judge();
    const { tally, threshold } = await run(store, model, lines);
    expect(tally).toMatchObject({ items: 1, notRun: 1, done: 0 });
    expect(lines[0]).toContain('run embed first');
    expect(model.calls).toHaveLength(0);
    expect(threshold.threshold).toBeNull();
  });

  it('judges a sample of a problem’s pairs once, and fits the threshold to the judgments', async () => {
    const store = memoryIdeasStore();
    await writeAnswers(store);
    await writeDistances(store, 'bread');
    const model = judge();
    const { tally, threshold } = await run(store, model);
    expect(tally).toMatchObject({ items: 1, done: 1, failed: 0 });
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0]?.request.tags.role).toBe('eval-idea-pairs');
    // The judge's allowance, and the rater's room for thinking on top of it.
    expect(model.calls[0]?.request.maxOutputTokens).toBe(1_600);
    const batch = await store.readPairBatch('bread');
    expect(batch).toMatchObject({ outcome: 'judged', attempts: 1, tries: 1, closest: 1_000 });
    // Two ideas with one text are never a pair, so every pair here is of two topics.
    expect(batch?.pairs).toHaveLength(6);
    expect(batch?.pairs.every((pair) => pair.distance > 0.99)).toBe(true);
    expect(batch?.outcome === 'judged' && batch.judgements.every((j) => !j.same)).toBe(true);
    // Every pair different: no line can be drawn from this sample.
    expect(threshold).toMatchObject({ pairs: 6, same: 0, different: 6, threshold: null });
    expect(await store.readThreshold()).toEqual(threshold);
    // A second invocation judges nothing again.
    const again = await run(store, model);
    expect(again.tally).toMatchObject({ onDisk: 1, done: 0 });
    expect(model.calls).toHaveLength(1);
  });

  it('spreads the sample over another number of closest pairs when told to, and records it', async () => {
    const store = memoryIdeasStore();
    await writeAnswers(store);
    await writeDistances(store, 'bread');
    await runIdeasPairs(
      {
        sessionId: 's1',
        problems: SMALL_PROBLEMS.slice(0, 1),
        design: SMALL_DESIGN,
        capUsd: 1,
        closest: 3,
      },
      {
        store,
        judgeModel: judge(),
        system: SMALL_PROMPTS.sameIdea.text,
        month: null,
        now: () => 1_000,
        log: () => undefined,
      },
    );
    const batch = await store.readPairBatch('bread');
    expect(batch?.closest).toBe(3);
    expect(batch?.pairs.map((pair) => pair.rank).sort()).toEqual([1, 2, 3]);
  });

  it('keeps a further sample beside the first, under its own name', async () => {
    const store = memoryIdeasStore();
    await writeAnswers(store);
    await writeDistances(store, 'bread');
    const model = judge();
    await run(store, model);
    await runIdeasPairs(
      {
        sessionId: 's1',
        problems: SMALL_PROBLEMS.slice(0, 1),
        design: SMALL_DESIGN,
        capUsd: 1,
        sample: { name: 'edge-1', perProblem: 4, band: { twoModels: true, from: 0.5, to: 1.5 } },
      },
      {
        store,
        judgeModel: model,
        system: SMALL_PROMPTS.sameIdea.text,
        month: null,
        now: () => 1_000,
        log: () => undefined,
      },
    );
    expect(model.calls).toHaveLength(2);
    const first = await store.readPairBatch('bread');
    const further = await store.readPairBatch('bread', 'edge-1');
    expect(first).toMatchObject({ sample: '', band: null });
    expect(further).toMatchObject({
      sample: 'edge-1',
      band: { twoModels: true, from: 0.5, to: 1.5 },
    });
    expect(further?.pairs).toHaveLength(4);
    // Every pair of the further sample is of two models.
    expect(further?.pairs.every((pair) => pair.a.split('/')[0] !== pair.b.split('/')[0])).toBe(
      true,
    );
    expect(await store.listPairBatches()).toHaveLength(2);
    // The threshold is fitted to everything judged, both samples.
    expect((await store.readThreshold())?.pairs).toBe(10);
  });

  it('keeps a failed batch for the next invocation', async () => {
    const store = memoryIdeasStore();
    await writeAnswers(store);
    await writeDistances(store, 'bread');
    const model = judge((_request, call) =>
      call < 2
        ? { object: { judgements: [] }, usage: { inputTokens: 400, outputTokens: 5 } }
        : undefined,
    );
    const first = await run(store, model);
    expect(first.tally).toMatchObject({ failed: 1, done: 0 });
    expect(await store.readPairBatch('bread')).toMatchObject({ outcome: 'failed', attempts: 2 });
    const second = await run(store, model);
    expect(second.tally).toMatchObject({ done: 1, failed: 0 });
    expect(await store.readPairBatch('bread')).toMatchObject({ outcome: 'judged', tries: 2 });
  });
});
