import { fileURLToPath } from 'node:url';

import {
  createFakeModel,
  err,
  lengthInstruction,
  ok,
  zeroUsage,
  type FakeModel,
  type FakeResponse,
  type ModelPricing,
  type Result,
} from '@team/core';
import { SCENARIO_PRICING } from '@team/core/testing';
import { describe, expect, it } from 'vitest';

import { BASELINE_SYSTEM, baselinePrompt } from './baseline';
import {
  MAX_DRAWS_PER_RUN,
  memoryMeasureStore,
  type Arm,
  type DraftRecord,
  type Finding,
  type MeasureStore,
} from './measure-store';
import type { Problem } from './problems';
import {
  askForCritique,
  createDraftPool,
  CRITIQUE_MAX_OUTPUT_TOKENS,
  draftAnswer,
  draftArms,
  findingsToFix,
  MAX_FINDINGS,
  renderCritiquePrompt,
  renderMergeAgainBody,
  renderMergeBody,
  renderReviseBody,
  runRefine,
  runSample,
  runThinkingCall,
  salvageFindings,
  scoredAs,
  startingDraft,
  THINKING_ROOM_TOKENS,
  trimFindings,
  type StageBudget,
  type StrategyContext,
  type StrategyOutcome,
} from './strategies';
import { loadStrategyPrompts, type StrategyPrompts } from './strategy-prompts';

const problem: Problem = {
  id: 'demo',
  title: 'Demo',
  domain: 'test',
  constraints: ['Two engineers for six weeks.'],
  successCriteria: ['Names the first step.'],
  rubric: [{ id: 'a', weight: 1, criterion: 'RUBRIC-ONLY wording', scale: 'RUBRIC-ONLY scale' }],
  statement: 'Decide how to do the thing.',
};

const prompts: StrategyPrompts = {
  merger: {
    version: 1,
    sha256: 'a'.repeat(64),
    text: 'MERGER SYSTEM',
    afterDrafts: 'AFTER DRAFTS',
    askedAgain: 'ASKED AGAIN\n{{sentences}}\nPREVIOUS:\n{{previous}}\nEND',
  },
  critic: { version: 2, sha256: 'b'.repeat(64), text: 'CRITIC SYSTEM' },
  reviser: { version: 3, sha256: 'c'.repeat(64), text: 'REVISER SYSTEM' },
};

const ALLOWANCE = 2_700;
const WORDS = 900;
const NOW = Date.parse('2026-12-13T00:00:00Z');

type Role = 'eval-draft' | 'eval-merge' | 'eval-critique' | 'eval-revise' | 'eval-think';

/** A model that answers each kind of call from a list of its own, in order. */
const scripted = (
  id: string,
  pricing: ModelPricing | null,
  replies: Partial<Record<Role, FakeResponse[]>>,
): FakeModel =>
  createFakeModel({
    id,
    pricing,
    script: (request) => replies[request.tags.role as Role]?.shift(),
  });

/** An answer of `count` words that starts with `tag`, billed at $0.0035 when priced. */
const answer = (tag: string, count = 600, outputTokens = 600): FakeResponse => ({
  object: {
    paragraphs: [`${tag} ${Array.from({ length: count - 1 }, () => 'word').join(' ')}`],
  },
  usage: { inputTokens: 500, outputTokens },
  latencyMs: 2_000,
});
const ANSWER_COST = 0.0035;

const finding = (severity: Finding['severity'], n: number): Finding => ({
  where: `place ${String(n)}`,
  problem: `problem ${String(n)}`,
  severity,
  fix: `fix ${String(n)}`,
});

const critique = (findings: readonly Finding[]): FakeResponse => ({
  object: { findings },
  usage: { inputTokens: 800, outputTokens: 200 },
  latencyMs: 1_000,
});
const CRITIQUE_COST = 0.0018;

const rolesOf = (model: FakeModel): string[] => model.calls.map((call) => call.request.tags.role);

const harness = (
  models: Record<string, FakeModel>,
  over: { stageCapUsd?: number; answerCapUsd?: number; store?: MeasureStore } = {},
) => {
  const store = over.store ?? memoryMeasureStore();
  const lines: string[] = [];
  const refusals: string[] = [];
  let stageSpentUsd = 0;
  const stageCapUsd = over.stageCapUsd ?? 1;
  const budget: StageBudget = {
    get remainingUsd() {
      return Math.max(0, stageCapUsd - stageSpentUsd);
    },
    charge: (usd) => {
      stageSpentUsd += usd;
    },
  };
  const lookup = (alias: string): Result<FakeModel, string> => {
    const model = models[alias];
    return model === undefined ? err(`unknown model alias "${alias}"`) : ok(model);
  };
  const tags = (role: string) => ({ role, runId: 'eval:s1', round: 0 });
  const pool = createDraftPool({
    store,
    callModel: lookup,
    budget,
    runCapUsd: 0.03,
    paidStop: () => Promise.resolve(null),
    onRefusal: (kind) => refusals.push(kind),
    commit: 'abc1234',
    now: () => NOW,
    tags: tags('eval-draft'),
    log: (line) => lines.push(line),
  });
  const context = (run = 1): StrategyContext => {
    let own = 0;
    return {
      problem,
      run,
      allowance: ALLOWANCE,
      wordBudget: WORDS,
      answerCapUsd: over.answerCapUsd ?? 0.03,
      budget: {
        get remainingUsd() {
          return budget.remainingUsd;
        },
        charge: (usd) => {
          own += usd;
          budget.charge(usd);
        },
      },
      ownSpentUsd: () => own,
      prompts,
      pool,
      stepModel: lookup,
      tags,
    };
  };
  return { store, lines, refusals, pool, context, stageSpentUsd: () => stageSpentUsd };
};

const SAMPLE: Extract<Arm, { kind: 'sample' }> = { kind: 'sample', alias: 'w', merger: 'w' };
const REFINE: Extract<Arm, { kind: 'refine' }> = { kind: 'refine', writer: 'w', critic: 'w' };

const detailOf = <K extends 'call' | 'sample' | 'refine'>(outcome: StrategyOutcome, kind: K) => {
  if (outcome.outcome !== 'answered' && outcome.outcome !== 'void') {
    throw new Error(`no detail: ${outcome.outcome} (${outcome.why})`);
  }
  if (outcome.detail.kind !== kind) throw new Error(`a ${outcome.detail.kind} detail`);
  return outcome.detail as Extract<typeof outcome.detail, { kind: K }>;
};

describe('the draft pool', () => {
  it('makes a draft exactly as the call arm asks for its answer, and makes it once', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, { 'eval-draft': [answer('D1')] });
    const h = harness({ w });
    const first = await h.pool.draft(problem, 'w', 1, 1, ALLOWANCE);
    expect(w.calls).toHaveLength(1);
    expect(w.calls[0]?.request).toMatchObject({
      system: BASELINE_SYSTEM,
      prompt: baselinePrompt(problem, WORDS),
      maxOutputTokens: ALLOWANCE,
      tags: { role: 'eval-draft' },
    });
    expect(first).toMatchObject({
      kind: 'draft',
      record: {
        problemId: 'demo',
        alias: 'w',
        run: 1,
        index: 1,
        outcome: 'answered',
        words: 600,
        wordBudget: WORDS,
        commit: 'abc1234',
        tries: 1,
        detail: { kind: 'call', modelId: 'w-model', attempts: 1, thinkingRoomTokens: 0 },
      },
    });
    expect(first.kind === 'draft' && first.record.spentUsd).toBeCloseTo(ANSWER_COST, 10);
    expect(h.stageSpentUsd()).toBeCloseTo(ANSWER_COST, 10);

    // Asked for again, by this arm or another: read back, nothing called, nothing charged.
    const again = await h.pool.draft(problem, 'w', 1, 1, ALLOWANCE);
    expect(again).toEqual(first);
    expect(w.calls).toHaveLength(1);
    expect(h.stageSpentUsd()).toBeCloseTo(ANSWER_COST, 10);
    expect(await h.store.listDrafts()).toHaveLength(1);
  });

  it('keeps a draft that is void under the call arm’s rule, and does not make it again', async () => {
    const w = scripted('w-model', null, { 'eval-draft': [answer('D1', 100), answer('D1b', 200)] });
    const h = harness({ w });
    const made = await h.pool.draft(problem, 'w', 1, 1, ALLOWANCE);
    expect(made).toMatchObject({
      kind: 'draft',
      record: {
        outcome: 'void',
        words: 200,
        why: '200 words of about 900 asked for, after a second attempt',
        detail: { attempts: 2 },
      },
    });
    await h.pool.draft(problem, 'w', 1, 1, ALLOWANCE);
    expect(w.calls).toHaveLength(2);
  });

  it('tries a failed draft again next time, carrying the count', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [
        { error: { kind: 'overloaded', message: 'try later', attempts: 3 } },
        answer('D1'),
      ],
    });
    const h = harness({ w });
    expect(await h.pool.draft(problem, 'w', 1, 1, ALLOWANCE)).toEqual({
      kind: 'failed',
      why: 'overloaded: try later',
    });
    expect(
      await h.store.readDraft({ problemId: 'demo', alias: 'w', run: 1, index: 1 }),
    ).toMatchObject({ outcome: 'failed', tries: 1, spentUsd: 0 });
    expect(await h.pool.draft(problem, 'w', 1, 1, ALLOWANCE)).toMatchObject({
      kind: 'draft',
      record: { outcome: 'answered', tries: 2 },
    });
  });

  it('stops paid drafts when the account is refused, and says so', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [{ error: { kind: 'billing', message: 'no credit' } }],
    });
    const h = harness({ w });
    expect(await h.pool.draft(problem, 'w', 1, 1, ALLOWANCE)).toMatchObject({ kind: 'failed' });
    expect(h.refusals).toEqual(['billing']);
  });

  it('makes no paid draft the stage cap does not cover whole, and any free one', async () => {
    const paid = scripted('paid', SCENARIO_PRICING, { 'eval-draft': [answer('D1')] });
    const free = scripted('free', null, { 'eval-draft': [answer('D1')] });
    const h = harness({ paid, free }, { stageCapUsd: 0.01 });
    expect(await h.pool.draft(problem, 'paid', 1, 1, ALLOWANCE)).toEqual({
      kind: 'not_run',
      why: 'the stage cap has $0.0100 left',
    });
    expect(paid.calls).toHaveLength(0);
    expect(await h.pool.draft(problem, 'free', 1, 1, ALLOWANCE)).toMatchObject({ kind: 'draft' });
  });

  it('says so when the alias is not a model it knows', async () => {
    const h = harness({});
    expect(await h.pool.draft(problem, 'nope', 1, 1, ALLOWANCE)).toEqual({
      kind: 'failed',
      why: 'unknown model alias "nope"',
    });
  });
});

describe('the starting draft of a run', () => {
  const record = (index: number, outcome: DraftRecord['outcome']): DraftRecord => {
    const base = {
      problemId: 'demo',
      alias: 'w',
      run: 2,
      index,
      at: '2026-12-13T00:00:00.000Z',
      commit: 'abc1234',
      spentUsd: 0.001 * index,
      tries: 1,
    };
    if (outcome === 'failed') return { ...base, outcome, why: 'overloaded' };
    const made = {
      ...base,
      elapsedMs: 0,
      text: `Draft ${String(index)}.`,
      words: outcome === 'void' ? 2 : 600,
      wordBudget: WORDS,
      detail: {
        kind: 'call' as const,
        modelId: 'w-model',
        maxOutputTokens: ALLOWANCE,
        usage: zeroUsage(),
        latencyMs: 2_000,
        attempts: 1,
        truncated: false,
        thinkingRoomTokens: 0,
        overlongAttempts: 0,
      },
    };
    return outcome === 'void' ? { ...made, outcome, why: 'short' } : { ...made, outcome };
  };
  const DRAFT: Extract<Arm, { kind: 'draft' }> = { kind: 'draft', alias: 'w' };
  const key = { problemId: 'demo', arm: DRAFT, run: 2 };

  it('is the first draft that is not void', () => {
    expect(startingDraft([record(1, 'answered'), record(2, 'answered')])?.index).toBe(1);
    expect(startingDraft([record(1, 'void'), record(2, 'answered')])?.index).toBe(2);
    expect(
      startingDraft([record(3, 'answered'), record(1, 'void'), record(2, 'void')])?.index,
    ).toBe(3);
  });

  const voids = (count: number): DraftRecord[] =>
    Array.from({ length: count }, (_, i) => record(i + 1, 'void'));

  it('is a later draw when the ones before it are void', () => {
    expect(startingDraft([...voids(4), record(5, 'answered'), record(6, 'answered')])?.index).toBe(
      5,
    );
    expect(startingDraft([...voids(7), record(8, 'answered')])?.index).toBe(8);
  });

  it('is not known while an earlier draw is missing or failed, and is none when all eight are void', () => {
    expect(startingDraft([])).toBeUndefined();
    expect(startingDraft([undefined, record(2, 'answered')])).toBeUndefined();
    expect(startingDraft([record(1, 'void'), record(2, 'failed')])).toBeUndefined();
    expect(startingDraft(voids(3))).toBeUndefined();
    expect(startingDraft(voids(7))).toBeUndefined();
    expect(startingDraft(voids(MAX_DRAWS_PER_RUN))).toBeNull();
  });

  it('stands as the answer of the derived arm draft:<alias>', () => {
    expect(draftAnswer(key, [record(1, 'void'), record(2, 'answered')])).toMatchObject({
      problemId: 'demo',
      arm: DRAFT,
      run: 2,
      outcome: 'answered',
      text: 'Draft 2.',
      words: 600,
      wordBudget: WORDS,
      spentUsd: 0.002,
      detail: { kind: 'call', modelId: 'w-model' },
    });
    expect(draftAnswer(key, [record(1, 'void')])).toBeUndefined();
    expect(draftAnswer(key, voids(3))).toBeUndefined();
    expect(draftAnswer(key, voids(MAX_DRAWS_PER_RUN))).toMatchObject({
      outcome: 'void',
      why: 'all 8 draws of the run are void',
      text: null,
    });
  });

  it('has one derived arm for each model that drafts', () => {
    const arms: Arm[] = [
      { kind: 'call', alias: 'think' },
      SAMPLE,
      REFINE,
      { kind: 'sample', alias: 'local', merger: 'w' },
      { kind: 'refine', writer: 'local', critic: 'w' },
      { kind: 'swarm', profile: 'cheap' },
    ];
    expect(draftArms(arms)).toEqual([
      { kind: 'draft', alias: 'w' },
      { kind: 'draft', alias: 'local' },
    ]);
    expect(draftArms([{ kind: 'call', alias: 'w' }])).toEqual([]);
  });
});

describe('call:<alias> on a model that thinks', () => {
  it('is the call arm’s request with room for the thinking on top, and reports the thinking', async () => {
    const think = scripted('think-model', SCENARIO_PRICING, {
      'eval-think': [
        {
          object: { paragraphs: [`T ${Array.from({ length: 599 }, () => 'word').join(' ')}`] },
          usage: { inputTokens: 500, outputTokens: 3_000, reasoningTokens: 1_800 },
          latencyMs: 30_000,
        },
      ],
    });
    // 10,700 output tokens at the scripted $5 per million are over the usual $0.03.
    const h = harness({ think }, { answerCapUsd: 0.06 });
    const outcome = await runThinkingCall(think, h.context());
    expect(think.calls[0]?.request).toMatchObject({
      system: BASELINE_SYSTEM,
      prompt: baselinePrompt(problem, WORDS),
      maxOutputTokens: ALLOWANCE + THINKING_ROOM_TOKENS,
      tags: { role: 'eval-think' },
    });
    expect(outcome.outcome).toBe('answered');
    expect(detailOf(outcome, 'call')).toMatchObject({
      modelId: 'think-model',
      maxOutputTokens: ALLOWANCE,
      thinkingRoomTokens: 8_000,
      attempts: 1,
      truncated: false,
      latencyMs: 30_000,
      usage: { outputTokens: 3_000, reasoningTokens: 1_800 },
    });
    expect(h.stageSpentUsd()).toBeCloseTo(0.0005 + 0.015, 10);
  });

  it('is void when it stops on its allowance twice', async () => {
    const stopped = answer('T', 700, ALLOWANCE + THINKING_ROOM_TOKENS);
    const think = scripted('think-model', null, { 'eval-think': [stopped, stopped] });
    const outcome = await runThinkingCall(think, harness({ think }).context());
    expect(outcome).toMatchObject({
      outcome: 'void',
      why: 'it stopped on its allowance of 10700 output tokens, on the second attempt too',
      text: null,
    });
    expect(detailOf(outcome, 'call')).toMatchObject({ attempts: 2, thinkingRoomTokens: 8_000 });
  });

  it('is not run when the stage cap does not cover it, and fails with the provider', async () => {
    const think = scripted('think-model', SCENARIO_PRICING, {
      'eval-think': [{ error: { kind: 'auth', message: 'bad key' } }],
    });
    const poor = harness({ think }, { stageCapUsd: 0.01, answerCapUsd: 0.06 });
    expect(await runThinkingCall(think, poor.context())).toMatchObject({ outcome: 'not_run' });
    expect(think.calls).toHaveLength(0);
    const rich = harness({ think }, { answerCapUsd: 0.06 });
    expect(await runThinkingCall(think, rich.context())).toEqual({
      outcome: 'failed',
      why: 'auth: bad key',
      refusal: 'auth',
    });
  });
});

describe('sample:<alias>', () => {
  const drafts = (): FakeResponse[] => [answer('D1'), answer('D2'), answer('D3')];

  it('merges three drafts in one call that sees the problem and the drafts', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': drafts(),
      'eval-merge': [answer('MERGED', 700)],
    });
    const h = harness({ w });
    const outcome = await runSample(SAMPLE, h.context());
    expect(rolesOf(w)).toEqual(['eval-draft', 'eval-draft', 'eval-draft', 'eval-merge']);
    const merge = w.calls[3]?.request;
    expect(merge).toMatchObject({ system: 'MERGER SYSTEM', maxOutputTokens: ALLOWANCE });
    expect(merge?.prompt.startsWith('# Problem\n\nDecide how to do the thing.')).toBe(true);
    expect(merge?.prompt).toContain('# Draft 1 of 3\n\nD1 word');
    expect(merge?.prompt).toContain('# Draft 2 of 3\n\nD2 word');
    expect(merge?.prompt).toContain('# Draft 3 of 3\n\nD3 word');
    // The rule once more after the drafts, then the sentence every arm's prompt ends with.
    expect(merge?.prompt.endsWith(`word\n\nAFTER DRAFTS\n\n${lengthInstruction(WORDS)}`)).toBe(
      true,
    );
    expect(merge?.prompt).not.toContain('RUBRIC-ONLY');

    expect(outcome.outcome === 'answered' && outcome.text.startsWith('MERGED word')).toBe(true);
    const detail = detailOf(outcome, 'sample');
    expect(detail).toMatchObject({
      drafts: [
        { index: 1, outcome: 'answered', words: 600, calls: 1, latencyMs: 2_000 },
        { index: 2, outcome: 'answered' },
        { index: 3, outcome: 'answered' },
      ],
      merged: 3,
      merge: { modelId: 'w-model', attempts: 1, words: 700, truncated: false },
      again: null,
      naming: [],
      calls: 4,
      elapsedMs: 8_000,
      prompt: { version: 1, sha256: 'a'.repeat(64) },
    });
    // The answer's cost is its drafts and its merge; the stage paid each once.
    expect(detail.costUsd).toBeCloseTo(4 * ANSWER_COST, 10);
    expect(h.stageSpentUsd()).toBeCloseTo(4 * ANSWER_COST, 10);
  });

  /** A draw that is void: short, and short again on its retry. */
  const short = (tag: string): FakeResponse[] => [answer(tag, 50), answer(`${tag}b`, 60)];

  it('draws again when a draft is void, and merges the first three that are not', async () => {
    const w = scripted('w-model', null, {
      'eval-draft': [answer('D1'), ...short('D2'), answer('D3'), answer('D4'), answer('D5')],
      'eval-merge': [answer('MERGED')],
    });
    const h = harness({ w });
    const outcome = await runSample(SAMPLE, h.context());
    const prompt = w.calls[5]?.request.prompt ?? '';
    expect(prompt).toContain('# Draft 1 of 3\n\nD1 word');
    expect(prompt).toContain('# Draft 2 of 3\n\nD3 word');
    expect(prompt).toContain('# Draft 3 of 3\n\nD4 word');
    expect(prompt).not.toContain('D2');
    expect(detailOf(outcome, 'sample')).toMatchObject({
      drafts: [
        { index: 1, outcome: 'answered' },
        { index: 2, outcome: 'void', calls: 2 },
        { index: 3, outcome: 'answered' },
        { index: 4, outcome: 'answered' },
      ],
      merged: 3,
      calls: 6,
    });
    expect(outcome.outcome).toBe('answered');
    // Every draw stays on record, the void one too, and no fifth was made.
    expect((await h.store.listDrafts()).map((d) => d.outcome)).toEqual([
      'answered',
      'void',
      'answered',
      'answered',
    ]);
    // A refine arm on the same run starts from the first, and makes no call for it.
    const refined = scripted('w-model', null, { 'eval-critique': [critique([])] });
    const later = harness({ w: refined }, { store: h.store });
    const start = await runRefine(REFINE, later.context());
    expect(start.outcome === 'answered' && start.text.startsWith('D1 word')).toBe(true);
    expect(rolesOf(refined)).toEqual(['eval-critique']);
  });

  it('merges two when eight draws give no third, numbered as the merger sees them', async () => {
    const w = scripted('w-model', null, {
      'eval-draft': [
        ...short('D1'),
        answer('D2'),
        ...short('D3'),
        ...short('D4'),
        answer('D5'),
        ...short('D6'),
        ...short('D7'),
        ...short('D8'),
        answer('D9'),
      ],
      'eval-merge': [answer('MERGED')],
    });
    const h = harness({ w });
    const outcome = await runSample(SAMPLE, h.context());
    const prompt = w.calls[14]?.request.prompt ?? '';
    expect(prompt).toContain('# Draft 1 of 2\n\nD2 word');
    expect(prompt).toContain('# Draft 2 of 2\n\nD5 word');
    expect(detailOf(outcome, 'sample')).toMatchObject({ merged: 2, calls: 15 });
    expect(detailOf(outcome, 'sample').drafts).toHaveLength(MAX_DRAWS_PER_RUN);
    expect(outcome.outcome).toBe('answered');
    // Eight draws and no ninth.
    expect(await h.store.listDrafts()).toHaveLength(MAX_DRAWS_PER_RUN);
    expect(rolesOf(w).filter((role) => role === 'eval-draft')).toHaveLength(14);
  });

  it('is void, with no merge call, when eight draws leave fewer than two', async () => {
    const w = scripted('w-model', null, {
      'eval-draft': [
        ...short('D1'),
        answer('D2'),
        ...['D3', 'D4', 'D5', 'D6', 'D7', 'D8'].flatMap(short),
        answer('D9'),
      ],
      'eval-merge': [answer('MERGED')],
    });
    const outcome = await runSample(SAMPLE, harness({ w }).context());
    expect(outcome).toMatchObject({
      outcome: 'void',
      why: '1 of 8 draws are not void: nothing to merge',
      text: null,
    });
    expect(rolesOf(w)).not.toContain('eval-merge');
    expect(detailOf(outcome, 'sample')).toMatchObject({ merged: 0, merge: null, calls: 15 });
  });

  it('draws no further once its draws have used up the answer’s cap', async () => {
    // Each void draw is two calls, $0.0070: after two of them a cap of $0.01 is spent.
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [...short('D1'), ...short('D2'), answer('D3'), answer('D4'), answer('D5')],
    });
    const h = harness({ w }, { answerCapUsd: 0.01 });
    const outcome = await runSample(SAMPLE, h.context());
    expect(outcome).toMatchObject({
      outcome: 'void',
      why: '0 of 2 draws are not void: nothing to merge',
    });
    expect(w.calls).toHaveLength(4);
    expect(detailOf(outcome, 'sample').costUsd).toBeCloseTo(4 * ANSWER_COST, 10);
  });

  it('lets another model merge, and starts every arm on a model from the same drafts', async () => {
    const local = scripted('local-model', null, {
      'eval-draft': drafts(),
      'eval-merge': [answer('BY-LOCAL')],
    });
    const strong = scripted('strong-model', SCENARIO_PRICING, {
      'eval-merge': [answer('BY-STRONG')],
      'eval-critique': [critique([])],
    });
    const h = harness({ local, strong });
    const hybrid = await runSample(
      { kind: 'sample', alias: 'local', merger: 'strong' },
      h.context(),
    );
    expect(hybrid.outcome === 'answered' && hybrid.text.startsWith('BY-STRONG')).toBe(true);
    expect(detailOf(hybrid, 'sample').merge?.modelId).toBe('strong-model');
    expect(detailOf(hybrid, 'sample').costUsd).toBeCloseTo(ANSWER_COST, 10);

    // A second sample arm and a refine arm on the same model and run: no draft is made again.
    const plain = await runSample({ kind: 'sample', alias: 'local', merger: 'local' }, h.context());
    expect(plain.outcome === 'answered' && plain.text.startsWith('BY-LOCAL')).toBe(true);
    const refined = await runRefine(
      { kind: 'refine', writer: 'local', critic: 'strong' },
      h.context(),
    );
    expect(refined.outcome === 'answered' && refined.text.startsWith('D1 word')).toBe(true);
    expect(rolesOf(local)).toEqual(['eval-draft', 'eval-draft', 'eval-draft', 'eval-merge']);
    expect(await h.store.listDrafts()).toHaveLength(3);
    // The same three drafts went into both merges, in the same words.
    expect(local.calls[3]?.request.prompt).toBe(strong.calls[0]?.request.prompt);
  });

  it('holds the answer to its cap, drafts included: no merge it cannot pay for', async () => {
    // Three drafts at $0.0085 leave $0.0045 of $0.03: not a merge at its whole allowance.
    const dear = (tag: string): FakeResponse => answer(tag, 600, 1_600);
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [dear('D1'), dear('D2'), dear('D3')],
      'eval-merge': [answer('MERGED')],
    });
    const outcome = await runSample(SAMPLE, harness({ w }).context());
    expect(outcome).toMatchObject({
      outcome: 'void',
      why: "the answer's cap of $0.0300 does not cover the merge after its drafts",
    });
    expect(rolesOf(w)).not.toContain('eval-merge');
    expect(detailOf(outcome, 'sample').costUsd).toBeCloseTo(3 * 0.0085, 10);
  });

  it('is not run, and can be finished later, when the stage cap stops it at the merge', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': drafts(),
      'eval-merge': [answer('MERGED')],
    });
    // Covers three drafts at their whole allowance, one after another, and then no merge.
    const h = harness({ w }, { stageCapUsd: 0.0245 });
    expect(await runSample(SAMPLE, h.context())).toEqual({
      outcome: 'not_run',
      why: 'the stage cap has $0.0140 left',
    });
    expect(rolesOf(w)).toEqual(['eval-draft', 'eval-draft', 'eval-draft']);
    const later = harness({ w }, { store: h.store });
    expect(await runSample(SAMPLE, later.context())).toMatchObject({ outcome: 'answered' });
    expect(rolesOf(w)).toEqual(['eval-draft', 'eval-draft', 'eval-draft', 'eval-merge']);
  });

  describe('when the merge names its drafts', () => {
    /** A merge of `count` words whose first sentences name the drafts. */
    const naming = (sentences: string, count = 700): FakeResponse => ({
      object: {
        paragraphs: [sentences, Array.from({ length: count }, () => 'word').join(' ')],
      },
      usage: { inputTokens: 500, outputTokens: 600 },
      latencyMs: 2_000,
    });
    const run = async (merges: FakeResponse[], over: { answerCapUsd?: number } = {}) => {
      const w = scripted('w-model', SCENARIO_PRICING, {
        'eval-draft': drafts(),
        'eval-merge': merges,
      });
      const h = harness({ w }, { answerCapUsd: 0.1, ...over });
      const outcome = await runSample(SAMPLE, h.context());
      return { w, h, outcome };
    };

    it('asks once more, quoting the sentences and giving the first answer to build on', async () => {
      const { w, h, outcome } = await run([
        naming('Draft 2 is right about the order. Start with the pilot.'),
        answer('CLEAN', 750),
      ]);
      expect(rolesOf(w).slice(3)).toEqual(['eval-merge', 'eval-merge']);
      const first = w.calls[3]?.request;
      const second = w.calls[4]?.request;
      expect(second).toMatchObject({ system: 'MERGER SYSTEM', maxOutputTokens: ALLOWANCE });
      // The same prompt, then what was wrong and the answer, then the same last sentence.
      const body = first?.prompt.slice(0, -lengthInstruction(WORDS).length) ?? '';
      expect(second?.prompt.startsWith(body)).toBe(true);
      expect(second?.prompt).toContain(
        'AFTER DRAFTS\n\nASKED AGAIN\n- "Draft 2 is right about the order."\nPREVIOUS:\nDraft 2 is right about the order. Start with the pilot.\n\nword word',
      );
      expect(second?.prompt.endsWith(`word\nEND\n\n${lengthInstruction(WORDS)}`)).toBe(true);

      expect(outcome.outcome === 'answered' && outcome.text.startsWith('CLEAN word')).toBe(true);
      const detail = detailOf(outcome, 'sample');
      expect(detail).toMatchObject({
        merged: 3,
        merge: { attempts: 1 },
        again: {
          sentences: ['Draft 2 is right about the order.'],
          step: { modelId: 'w-model', attempts: 1, words: 750 },
          kept: true,
        },
        naming: [],
        calls: 5,
        elapsedMs: 10_000,
      });
      expect(detail.again?.discarded?.startsWith('Draft 2 is right')).toBe(true);
      expect(detail.costUsd).toBeCloseTo(5 * ANSWER_COST, 10);
      expect(h.stageSpentUsd()).toBeCloseTo(5 * ANSWER_COST, 10);
    });

    it('keeps the answer with fewer such sentences, and flags what it still says', async () => {
      const { outcome } = await run([
        naming('Draft 1 is too slow. Both drafts miss the audit.'),
        naming('Neither draft covers the audit.'),
      ]);
      expect(outcome.outcome === 'answered' && outcome.text.startsWith('Neither draft')).toBe(true);
      expect(detailOf(outcome, 'sample')).toMatchObject({
        again: { sentences: ['Draft 1 is too slow.', 'Both drafts miss the audit.'], kept: true },
        naming: ['Neither draft covers the audit.'],
      });
    });

    it('lets the first stand, flagged, when the second is no better or no answer', async () => {
      // As many such sentences and no longer: the first stands.
      const same = await run([naming('Draft 2 is right.', 700), naming('Draft 3 is right.', 700)]);
      expect(same.outcome.outcome === 'answered' && same.outcome.text).toMatch(/^Draft 2 is right/);
      expect(detailOf(same.outcome, 'sample')).toMatchObject({
        again: { kept: false, step: { attempts: 1 } },
        naming: ['Draft 2 is right.'],
        calls: 5,
      });
      expect(detailOf(same.outcome, 'sample').again?.discarded).toMatch(/^Draft 3 is right/);

      // As many and longer: the second.
      const longer = await run([
        naming('Draft 2 is right.', 700),
        naming('Draft 3 is right.', 800),
      ]);
      expect(detailOf(longer.outcome, 'sample')).toMatchObject({
        again: { kept: true },
        naming: ['Draft 3 is right.'],
      });

      // Short: not an answer. It is asked for once, not twice.
      const brief = await run([
        naming('Draft 2 is right.'),
        answer('BRIEF', 100),
        answer('NEVER', 700),
      ]);
      expect(rolesOf(brief.w).slice(3)).toEqual(['eval-merge', 'eval-merge']);
      expect(brief.outcome.outcome === 'answered' && brief.outcome.text).toMatch(/^Draft 2/);
      const detail = detailOf(brief.outcome, 'sample');
      expect(detail).toMatchObject({
        again: { kept: false, step: { words: 100 } },
        naming: ['Draft 2 is right.'],
      });
      // What the second cost is the answer's all the same.
      expect(detail.costUsd).toBeCloseTo(5 * ANSWER_COST, 10);
    });

    it('lets the first stand when the answer’s cap does not cover a second request', async () => {
      // Three drafts and the merge leave $0.016 of $0.03: not a call at its whole allowance.
      const { w, outcome } = await run([naming('Draft 2 is right.'), answer('NEVER')], {
        answerCapUsd: 0.03,
      });
      expect(rolesOf(w).slice(3)).toEqual(['eval-merge']);
      expect(detailOf(outcome, 'sample')).toMatchObject({
        again: { sentences: ['Draft 2 is right.'], step: null, kept: false, discarded: null },
        naming: ['Draft 2 is right.'],
        calls: 4,
      });
    });

    it('fails, to be tried again, when the provider fails the second request', async () => {
      const { outcome } = await run([
        naming('Draft 2 is right.'),
        { error: { kind: 'network', message: 'unreachable', attempts: 3 } },
      ]);
      expect(outcome).toEqual({
        outcome: 'failed',
        why: 'merge, asked again: network: unreachable',
        refusal: null,
      });
    });

    it('does not ask again for a word the problem itself uses, or for an honest one', async () => {
      const honest = await run([
        naming('The headers follow the IETF draft. Draft a policy first.'),
      ]);
      expect(rolesOf(honest.w).slice(3)).toEqual(['eval-merge']);
      expect(detailOf(honest.outcome, 'sample')).toMatchObject({ again: null, naming: [] });
    });
  });

  it('fails when a draft or the merge fails, and names a refusal', async () => {
    const down: FakeResponse = { error: { kind: 'network', message: 'unreachable', attempts: 3 } };
    const w = scripted('w-model', null, { 'eval-draft': [answer('D1'), down] });
    expect(await runSample(SAMPLE, harness({ w }).context())).toEqual({
      outcome: 'failed',
      why: 'draft 2: network: unreachable',
      refusal: null,
    });
    const m = scripted('m-model', SCENARIO_PRICING, {
      'eval-draft': drafts(),
      'eval-merge': [{ error: { kind: 'billing', message: 'no credit' } }],
    });
    expect(
      await runSample({ ...SAMPLE, alias: 'm', merger: 'm' }, harness({ m }).context()),
    ).toEqual({ outcome: 'failed', why: 'merge: billing: no credit', refusal: 'billing' });
  });
});

describe('findings', () => {
  it('are trimmed to the eight most severe, in the order they were given', () => {
    const given = [
      finding('minor', 1),
      finding('major', 2),
      finding('blocking', 3),
      finding('minor', 4),
      finding('major', 5),
      finding('minor', 6),
      finding('blocking', 7),
      finding('minor', 8),
      finding('major', 9),
      finding('minor', 10),
    ];
    const trimmed = trimFindings(given);
    expect(trimmed.dropped).toBe(2);
    expect(trimmed.findings).toHaveLength(MAX_FINDINGS);
    expect(trimmed.findings.map((f) => f.where)).toEqual([
      'place 3',
      'place 7',
      'place 2',
      'place 5',
      'place 9',
      'place 1',
      'place 4',
      'place 6',
    ]);
    expect(trimFindings(given.slice(0, 3))).toMatchObject({ dropped: 0 });
    expect(trimFindings([])).toEqual({ findings: [], dropped: 0 });
  });

  it('owe the writer a rewrite only when blocking or major', () => {
    const fix = findingsToFix([finding('minor', 1), finding('major', 2), finding('blocking', 3)]);
    expect(fix.map((f) => f.severity)).toEqual(['major', 'blocking']);
    expect(findingsToFix([finding('minor', 1)])).toEqual([]);
  });

  it('are salvaged from a reply that was cut off: every finished one, not the last', () => {
    const whole = JSON.stringify({ findings: [finding('major', 1), finding('minor', 2)] });
    expect(salvageFindings(whole)).toHaveLength(2);
    const cut = `${whole.slice(0, whole.lastIndexOf('{'))}{"where": "the budget \\"total\\" in {step 3}", "problem": "it does not`;
    expect(salvageFindings(cut)).toEqual([finding('major', 1)]);
    expect(salvageFindings('{"findings": [')).toEqual([]);
    expect(salvageFindings('The answer is fine.')).toEqual([]);
    // Braces and quotes inside a string do not end an object.
    const tricky = `{"findings":[{"where":"in \\"{2}\\"","problem":"a } here","severity":"blocking","fix":"x"},{"where":"cut`;
    expect(salvageFindings(tricky)).toEqual([
      { where: 'in "{2}"', problem: 'a } here', severity: 'blocking', fix: 'x' },
    ]);
  });
});

describe('a critique', () => {
  const ask = (model: FakeModel, capUsd = 0.03) =>
    askForCritique(
      { model, system: 'CRITIC SYSTEM', problem, answer: 'The answer under review.', capUsd },
      { role: 'eval-critique', runId: 'eval:s1', round: 0 },
    );

  it('sees the problem and the answer, never the rubric', async () => {
    const c = scripted('c-model', SCENARIO_PRICING, { 'eval-critique': [critique([])] });
    const outcome = await ask(c);
    expect(c.calls[0]?.request).toMatchObject({
      system: 'CRITIC SYSTEM',
      prompt: renderCritiquePrompt(problem, 'The answer under review.'),
      maxOutputTokens: CRITIQUE_MAX_OUTPUT_TOKENS,
    });
    expect(c.calls[0]?.request.prompt).not.toContain('RUBRIC-ONLY');
    expect(outcome).toMatchObject({
      outcome: 'reviewed',
      critique: {
        modelId: 'c-model',
        findings: [],
        dropped: 0,
        salvaged: false,
        failed: false,
        attempts: 1,
        latencyMs: 1_000,
      },
    });
    expect(outcome.outcome === 'reviewed' && outcome.critique.costUsd).toBeCloseTo(
      CRITIQUE_COST,
      10,
    );
  });

  it('is trimmed, not rejected, when it lists more than eight findings', async () => {
    const many = Array.from({ length: 11 }, (_, i) => finding(i < 9 ? 'minor' : 'blocking', i + 1));
    const c = scripted('c-model', null, { 'eval-critique': [critique(many)] });
    const outcome = await ask(c);
    expect(outcome).toMatchObject({ outcome: 'reviewed', critique: { dropped: 3, attempts: 1 } });
    expect(
      outcome.outcome === 'reviewed' && outcome.critique.findings.map((f) => f.where).slice(0, 3),
    ).toEqual(['place 10', 'place 11', 'place 1']);
  });

  it('keeps the findings it finished when it is cut off at its allowance', async () => {
    const cutOff: FakeResponse = {
      object: { findings: [finding('major', 1), { where: 'place 2', problem: 'never fin' }] },
      usage: { inputTokens: 800, outputTokens: CRITIQUE_MAX_OUTPUT_TOKENS },
    };
    const c = scripted('c-model', null, { 'eval-critique': [cutOff] });
    expect(await ask(c)).toMatchObject({
      outcome: 'reviewed',
      critique: { findings: [finding('major', 1)], salvaged: true, failed: false, attempts: 1 },
    });
  });

  it('is asked once more when nothing of it can be read, and then given up', async () => {
    const broken: FakeResponse = {
      object: { verdict: 'fine' },
      usage: { inputTokens: 800, outputTokens: 50 },
    };
    const recovered = scripted('c-model', SCENARIO_PRICING, {
      'eval-critique': [broken, critique([finding('major', 1)])],
    });
    const second = await ask(recovered);
    expect(second).toMatchObject({
      outcome: 'reviewed',
      critique: { attempts: 2, failed: false, findings: [finding('major', 1)] },
    });
    expect(second.outcome === 'reviewed' && second.critique.costUsd).toBeCloseTo(
      0.00105 + CRITIQUE_COST,
      10,
    );
    const lost = scripted('c-model', null, { 'eval-critique': [broken, broken] });
    expect(await ask(lost)).toMatchObject({
      outcome: 'reviewed',
      critique: { attempts: 2, failed: true, findings: [] },
    });
  });

  it('is not made when its cap does not cover it, and fails with the provider', async () => {
    const c = scripted('c-model', SCENARIO_PRICING, {
      'eval-critique': [{ error: { kind: 'overloaded', message: 'try later', attempts: 3 } }],
    });
    expect(await ask(c, 0.005)).toEqual({ outcome: 'not_run' });
    expect(c.calls).toHaveLength(0);
    expect(await ask(c)).toEqual({
      outcome: 'failed',
      why: 'overloaded: try later',
      errorKind: 'overloaded',
      costUsd: 0,
    });
  });
});

describe('refine:<writer>', () => {
  it('stops at the draft when the first critique has nothing blocking or major', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [answer('D1')],
      'eval-critique': [critique([finding('minor', 1)])],
    });
    const h = harness({ w });
    const outcome = await runRefine(REFINE, h.context());
    expect(rolesOf(w)).toEqual(['eval-draft', 'eval-critique']);
    expect(outcome.outcome === 'answered' && outcome.text.startsWith('D1 word')).toBe(true);
    const detail = detailOf(outcome, 'refine');
    expect(detail).toMatchObject({
      drafts: [{ index: 1, outcome: 'answered' }],
      rounds: [{ critique: { findings: [finding('minor', 1)] }, revision: null }],
      revisions: 0,
      stopped: 'clean',
      calls: 2,
      elapsedMs: 3_000,
      prompts: { critic: { version: 2 }, reviser: { version: 3 } },
    });
    expect(detail.costUsd).toBeCloseTo(ANSWER_COST + CRITIQUE_COST, 10);
    // Unchanged, it is its starting draft: it takes that draft's scores.
    expect(
      scoredAs({
        problemId: 'demo',
        arm: REFINE,
        run: 1,
        at: 'now',
        commit: null,
        spentUsd: 0,
        tries: 1,
        outcome: 'answered',
        text: 'D1',
        words: 600,
        wordBudget: WORDS,
        detail,
      }),
    ).toEqual({ problemId: 'demo', arm: { kind: 'draft', alias: 'w' }, run: 1 });
  });

  it('rewrites for the blocking and major findings, and stops when the next critique is clean', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [answer('D1')],
      'eval-critique': [
        critique([finding('blocking', 1), finding('minor', 2), finding('major', 3)]),
        critique([]),
      ],
      'eval-revise': [answer('R1', 650)],
    });
    const h = harness({ w });
    const outcome = await runRefine(REFINE, h.context());
    expect(rolesOf(w)).toEqual(['eval-draft', 'eval-critique', 'eval-revise', 'eval-critique']);

    const revise = w.calls[2]?.request;
    expect(revise).toMatchObject({ system: 'REVISER SYSTEM', maxOutputTokens: ALLOWANCE });
    expect(revise?.prompt).toContain('# Your answer\n\nD1 word');
    expect(revise?.prompt).toContain('1. Severity: blocking\n   Where: place 1');
    expect(revise?.prompt).toContain('2. Severity: major\n   Where: place 3');
    // A minor finding is recorded and not sent.
    expect(revise?.prompt).not.toContain('place 2');
    expect(revise?.prompt.endsWith(`\n\n${lengthInstruction(WORDS)}`)).toBe(true);

    // The second critique reads the rewritten answer, with no memory of the first.
    const second = w.calls[3]?.request.prompt ?? '';
    expect(second).toContain('# Answer under review\n\nR1 word');
    expect(second).not.toContain('D1 word');
    expect(second).not.toContain('place 1');
    expect(second).not.toContain('RUBRIC-ONLY');

    expect(outcome.outcome === 'answered' && outcome.text.startsWith('R1 word')).toBe(true);
    const detail = detailOf(outcome, 'refine');
    expect(detail).toMatchObject({
      rounds: [
        {
          critique: {
            findings: [{ severity: 'blocking' }, { severity: 'major' }, { severity: 'minor' }],
          },
          revision: { words: 650, attempts: 1, kept: true },
        },
        { critique: { findings: [] }, revision: null },
      ],
      revisions: 1,
      stopped: 'clean',
      calls: 4,
    });
    expect(detail.rounds[0]?.revision?.text.startsWith('R1 word')).toBe(true);
    expect(detail.costUsd).toBeCloseTo(2 * ANSWER_COST + 2 * CRITIQUE_COST, 10);
    expect(h.stageSpentUsd()).toBeCloseTo(detail.costUsd, 10);
    expect(
      scoredAs({
        problemId: 'demo',
        arm: REFINE,
        run: 1,
        at: 'now',
        commit: null,
        spentUsd: 0,
        tries: 1,
        outcome: 'answered',
        text: 'R1',
        words: 650,
        wordBudget: WORDS,
        detail,
      }),
    ).toBeNull();
  });

  it('rewrites twice at most: five calls, and no third critique', async () => {
    const w = scripted('w-model', null, {
      'eval-draft': [answer('D1')],
      'eval-critique': [
        critique([finding('major', 1)]),
        critique([finding('blocking', 2)]),
        critique([finding('blocking', 3)]),
      ],
      'eval-revise': [answer('R1'), answer('R2')],
    });
    const outcome = await runRefine(REFINE, harness({ w }).context());
    expect(rolesOf(w)).toEqual([
      'eval-draft',
      'eval-critique',
      'eval-revise',
      'eval-critique',
      'eval-revise',
    ]);
    expect(w.calls[4]?.request.prompt).toContain('# Your answer\n\nR1 word');
    expect(outcome.outcome === 'answered' && outcome.text.startsWith('R2 word')).toBe(true);
    expect(detailOf(outcome, 'refine')).toMatchObject({
      revisions: 2,
      stopped: 'rounds',
      calls: 5,
    });
  });

  it('lets another model be the critic: it reviews, the writer rewrites', async () => {
    const local = scripted('local-model', null, {
      'eval-draft': [answer('D1')],
      'eval-revise': [answer('R1')],
    });
    const strong = scripted('strong-model', SCENARIO_PRICING, {
      'eval-critique': [critique([finding('major', 1)]), critique([])],
    });
    const h = harness({ local, strong });
    const outcome = await runRefine(
      { kind: 'refine', writer: 'local', critic: 'strong' },
      h.context(),
    );
    expect(rolesOf(local)).toEqual(['eval-draft', 'eval-revise']);
    expect(rolesOf(strong)).toEqual(['eval-critique', 'eval-critique']);
    const detail = detailOf(outcome, 'refine');
    expect(detail.rounds[0]?.critique.modelId).toBe('strong-model');
    expect(detail.rounds[0]?.revision?.modelId).toBe('local-model');
    expect(detail.costUsd).toBeCloseTo(2 * CRITIQUE_COST, 10);
  });

  it('starts from the first draft of the run that is not void, and says which', async () => {
    const w = scripted('w-model', null, {
      'eval-draft': [answer('D1', 50), answer('D1b', 60), answer('D2')],
      'eval-critique': [critique([])],
    });
    const h = harness({ w });
    const outcome = await runRefine(REFINE, h.context());
    expect(w.calls[3]?.request.prompt).toContain('# Answer under review\n\nD2 word');
    expect(outcome.outcome === 'answered' && outcome.text.startsWith('D2 word')).toBe(true);
    expect(detailOf(outcome, 'refine')).toMatchObject({
      drafts: [
        { index: 1, outcome: 'void', calls: 2 },
        { index: 2, outcome: 'answered', calls: 1 },
      ],
      calls: 4,
    });
    // No further draw of the run was needed, and none was made.
    expect(await h.store.listDrafts()).toHaveLength(2);
  });

  it('draws up to eight times for a start, and is void when all eight are', async () => {
    const short = (tag: string): FakeResponse[] => [answer(tag, 50), answer(tag, 50)];
    const tags = ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8'];
    const late = scripted('w-model', null, {
      'eval-draft': [...tags.slice(0, 5).flatMap(short), answer('D6')],
      'eval-critique': [critique([])],
    });
    const started = await runRefine(REFINE, harness({ w: late }).context());
    expect(started.outcome === 'answered' && started.text.startsWith('D6 word')).toBe(true);
    expect(detailOf(started, 'refine').drafts.map((d) => d.index)).toEqual([1, 2, 3, 4, 5, 6]);

    const none = scripted('w-model', null, {
      'eval-draft': [...tags.flatMap(short), answer('D9')],
    });
    const nothing = await runRefine(REFINE, harness({ w: none }).context());
    expect(nothing).toMatchObject({
      outcome: 'void',
      why: 'all 8 draws of the run are void: nothing to start from',
      text: null,
    });
    expect(detailOf(nothing, 'refine')).toMatchObject({
      stopped: 'no_draft',
      rounds: [],
      calls: 16,
    });
  });

  it('lets the draft stand when its rewrite is void, and takes the draft’s scores', async () => {
    const w = scripted('w-model', null, {
      'eval-draft': [answer('D1')],
      'eval-critique': [critique([finding('major', 1)]), critique([])],
      'eval-revise': [answer('R1', 100), answer('R1b', 120), answer('NEVER')],
    });
    const outcome = await runRefine(REFINE, harness({ w }).context());
    // The refinement ends there: no second critique.
    expect(rolesOf(w)).toEqual(['eval-draft', 'eval-critique', 'eval-revise', 'eval-revise']);
    expect(outcome.outcome === 'answered' && outcome.text.startsWith('D1 word')).toBe(true);
    const detail = detailOf(outcome, 'refine');
    expect(detail).toMatchObject({
      stopped: 'rewrite_void',
      revisions: 0,
      rounds: [{ revision: { kept: false, words: 120, attempts: 2 } }],
      calls: 4,
    });
    expect(detail.rounds[0]?.revision?.text.startsWith('R1b word')).toBe(true);
    expect(
      scoredAs({
        problemId: 'demo',
        arm: REFINE,
        run: 1,
        at: 'now',
        commit: null,
        spentUsd: 0,
        tries: 1,
        outcome: 'answered',
        text: 'D1',
        words: 600,
        wordBudget: WORDS,
        detail,
      }),
    ).toEqual({ problemId: 'demo', arm: { kind: 'draft', alias: 'w' }, run: 1 });
  });

  it('lets the version before stand when a rewrite is cut off at its allowance', async () => {
    const w = scripted('w-model', null, {
      'eval-draft': [answer('D1')],
      'eval-critique': [
        critique([finding('major', 1)]),
        critique([finding('blocking', 2)]),
        critique([]),
      ],
      // The second rewrite uses its whole allowance: its end is probably missing.
      'eval-revise': [answer('R1', 650), answer('R2', 1_900, ALLOWANCE)],
    });
    const outcome = await runRefine(REFINE, harness({ w }).context());
    expect(outcome.outcome === 'answered' && outcome.text.startsWith('R1 word')).toBe(true);
    expect(detailOf(outcome, 'refine')).toMatchObject({
      stopped: 'rewrite_cut_off',
      revisions: 1,
      rounds: [
        { revision: { kept: true, words: 650, truncated: false } },
        { revision: { kept: false, words: 1_900, truncated: true, attempts: 1 } },
      ],
      calls: 5,
    });

    // Cut off at the first rewrite: the draft stands.
    const first = scripted('w-model', null, {
      'eval-draft': [answer('D1')],
      'eval-critique': [critique([finding('major', 1)])],
      'eval-revise': [answer('R1', 1_900, ALLOWANCE)],
    });
    const kept = await runRefine(REFINE, harness({ w: first }).context());
    expect(kept.outcome === 'answered' && kept.text.startsWith('D1 word')).toBe(true);
    expect(detailOf(kept, 'refine')).toMatchObject({ stopped: 'rewrite_cut_off', revisions: 0 });
  });

  it('keeps the answer it has when a critique cannot be read twice', async () => {
    const broken: FakeResponse = { object: {}, usage: { inputTokens: 800, outputTokens: 50 } };
    const w = scripted('w-model', null, {
      'eval-draft': [answer('D1')],
      'eval-critique': [broken, broken],
    });
    const outcome = await runRefine(REFINE, harness({ w }).context());
    expect(outcome.outcome === 'answered' && outcome.text.startsWith('D1 word')).toBe(true);
    expect(detailOf(outcome, 'refine')).toMatchObject({
      stopped: 'critique_failed',
      revisions: 0,
      rounds: [{ critique: { failed: true, attempts: 2 }, revision: null }],
      calls: 3,
    });
  });

  it('keeps the answer it has when its cap does not cover the next step', async () => {
    // The draft and the critique leave $0.0127 of $0.018: not a rewrite at its whole
    // allowance, so the draft stands.
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [answer('D1')],
      'eval-critique': [critique([finding('blocking', 1)])],
      'eval-revise': [answer('R1')],
    });
    const outcome = await runRefine(REFINE, harness({ w }, { answerCapUsd: 0.018 }).context());
    expect(rolesOf(w)).toEqual(['eval-draft', 'eval-critique']);
    expect(outcome.outcome === 'answered' && outcome.text.startsWith('D1 word')).toBe(true);
    expect(detailOf(outcome, 'refine')).toMatchObject({ stopped: 'cap', revisions: 0 });
  });

  it('fails, to be tried again from its drafts, when the stage cap stops it part-way', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [answer('D1')],
      'eval-critique': [
        critique([finding('blocking', 1)]),
        critique([finding('blocking', 1)]),
        critique([]),
      ],
      'eval-revise': [answer('R1')],
    });
    // Enough for the draft and the critique at their whole allowances, not for the rewrite.
    const h = harness({ w }, { stageCapUsd: 0.019 });
    expect(await runRefine(REFINE, h.context())).toEqual({
      outcome: 'failed',
      why: 'the stage cap has $0.0137 left',
      refusal: null,
    });
    expect(rolesOf(w)).toEqual(['eval-draft', 'eval-critique']);
    // With more to spend, the next invocation starts again from the draft that was kept.
    const later = harness({ w }, { store: h.store });
    const finished = await runRefine(REFINE, later.context());
    expect(rolesOf(w).slice(2)).toEqual(['eval-critique', 'eval-revise', 'eval-critique']);
    expect(finished.outcome === 'answered' && finished.text.startsWith('R1 word')).toBe(true);
  });

  it('fails when the provider fails a critique or a rewrite', async () => {
    const down: FakeResponse = { error: { kind: 'network', message: 'unreachable', attempts: 3 } };
    const c = scripted('w-model', null, { 'eval-draft': [answer('D1')], 'eval-critique': [down] });
    expect(await runRefine(REFINE, harness({ w: c }).context())).toEqual({
      outcome: 'failed',
      why: 'critique 1: network: unreachable',
      refusal: null,
    });
    const r = scripted('w-model', null, {
      'eval-draft': [answer('D1')],
      'eval-critique': [critique([finding('major', 1)])],
      'eval-revise': [down],
    });
    expect(await runRefine(REFINE, harness({ w: r }).context())).toEqual({
      outcome: 'failed',
      why: 'revision 1: network: unreachable',
      refusal: null,
    });
  });
});

describe('what the models are sent', () => {
  it('for a merge: the problem, the drafts, numbered, then the rule once more', () => {
    expect(renderMergeBody(problem, ['First draft.', 'Second draft.'], prompts.merger.afterDrafts))
      .toMatchInlineSnapshot(`
        "# Problem

        Decide how to do the thing.

        ## Constraints
        - Two engineers for six weeks.

        ## Success criteria
        - Names the first step.

        # Draft 1 of 2

        First draft.

        # Draft 2 of 2

        Second draft.

        AFTER DRAFTS"
      `);
  });

  it('for a merge asked again: the same, then the sentences quoted and the first answer', () => {
    expect(
      renderMergeAgainBody(
        problem,
        ['First draft.', 'Second draft.'],
        prompts.merger,
        'Draft 2 is right. It costs $500 in all.\n\nStart with the pilot, as both drafts say.',
        ['Draft 2 is right.', 'Start with the pilot, as both drafts say.'],
      ),
    ).toMatchInlineSnapshot(`
      "# Problem

      Decide how to do the thing.

      ## Constraints
      - Two engineers for six weeks.

      ## Success criteria
      - Names the first step.

      # Draft 1 of 2

      First draft.

      # Draft 2 of 2

      Second draft.

      AFTER DRAFTS

      ASKED AGAIN
      - "Draft 2 is right."
      - "Start with the pilot, as both drafts say."
      PREVIOUS:
      Draft 2 is right. It costs $500 in all.

      Start with the pilot, as both drafts say.
      END"
    `);
  });

  it('for a merge, from the prompt file itself: both passages, and no slot left open', async () => {
    const loaded = await loadStrategyPrompts(fileURLToPath(new URL('../prompts', import.meta.url)));
    if (!loaded.ok) throw new Error(loaded.error);
    const first = renderMergeBody(problem, ['First draft.'], loaded.value.merger.afterDrafts);
    expect(first.endsWith(loaded.value.merger.afterDrafts)).toBe(true);
    expect(first).toContain('First draft.\n\n# Now write the answer\n\n');
    // A first answer with dollar signs and a slot's own name in it comes through untouched.
    const previous = 'It costs $500, or $1 a pass: $& and $$ and {{sentences}} stay as written.';
    const again = renderMergeAgainBody(problem, ['First draft.'], loaded.value.merger, previous, [
      'Draft 2 is right.',
    ]);
    expect(again.startsWith(`${first}\n\n# Your previous answer referred to the drafts\n\n`)).toBe(
      true,
    );
    expect(again).toContain('These sentences break that:\n\n- "Draft 2 is right."\n\n');
    expect(again).toContain(`Previous answer:\n\n${previous}\n\nWrite the whole answer again`);
    expect(again.split('{{')).toHaveLength(2);
  });

  it('for a critique: the problem, then the answer', () => {
    expect(renderCritiquePrompt(problem, 'The answer.')).toMatchInlineSnapshot(`
      "# Problem

      Decide how to do the thing.

      ## Constraints
      - Two engineers for six weeks.

      ## Success criteria
      - Names the first step.

      # Answer under review

      The answer."
    `);
  });

  it('for a rewrite: the problem, the answer, then the findings to fix', () => {
    expect(renderReviseBody(problem, 'The answer.', [finding('blocking', 1), finding('major', 2)]))
      .toMatchInlineSnapshot(`
      "# Problem

      Decide how to do the thing.

      ## Constraints
      - Two engineers for six weeks.

      ## Success criteria
      - Names the first step.

      # Your answer

      The answer.

      # What the reviewer found

      1. Severity: blocking
         Where: place 1
         What is wrong: problem 1
         What a fix needs: fix 1

      2. Severity: major
         Where: place 2
         What is wrong: problem 2
         What a fix needs: fix 2"
    `);
  });
});
