import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createFakeModel, err, ok, type FakeModel } from '@team/core';
import { SCENARIO_PRICING } from '@team/core/testing';
import { loadRosterFile } from '@team/host';
import { afterEach, describe, expect, it } from 'vitest';

import type { EvalIo } from './cli';
import {
  createFakeBaseline,
  createFakeJudge,
  FAKE_BASELINE_USAGE,
  FAKE_CRITIQUE_USAGE,
  FAKE_THINKING_USAGE,
} from './fake';
import {
  answerKeys,
  armsToScore,
  generateSpentUsd,
  runGenerate,
  runScore,
  type GenerateDeps,
  type GenerateOptions,
} from './measure';
import { measureMain, referencesOf, thinksOnAnthropic } from './measure-cli';
import {
  answerId,
  answerSlug,
  armRef,
  armSlug,
  draftSlug,
  fileMeasureStore,
  memoryMeasureStore,
  parseArm,
  scoreSlug,
  type Arm,
  type DraftRecord,
} from './measure-store';
import type { Problem } from './problems';
import type { StrategyPrompts } from './strategy-prompts';

// The trial strategies of ADR-0017 as arms of a measurement: their names, the two stages
// with scripted models, and the command end to end with `--fake`. The strategies themselves
// are tested in strategies.test.ts, their report in strategies-report.test.ts.

const problem = (id: string): Problem => ({
  id,
  title: `Problem ${id}`,
  domain: 'test',
  constraints: ['keep it short'],
  successCriteria: ['answers the question'],
  rubric: [
    { id: 'coverage', weight: 3, criterion: 'Covers the question', scale: '0 = no; 3 = fully' },
    { id: 'clarity', weight: 1, criterion: 'Is clear', scale: '0 = no; 3 = fully' },
  ],
  statement: `Statement of ${id}.`,
});

const THINK: Arm = { kind: 'call', alias: 'w-think' };
const SAMPLE: Arm = { kind: 'sample', alias: 'w', merger: 'w' };
const REFINE: Arm = { kind: 'refine', writer: 'w', critic: 'w' };
const FREE_SAMPLE: Arm = { kind: 'sample', alias: 'free', merger: 'free' };
const DRAFT: Arm = { kind: 'draft', alias: 'w' };

const cost = (usage: { inputTokens: number; outputTokens: number }): number =>
  (usage.inputTokens * 1 + usage.outputTokens * 5) / 1e6;
const DRAFT_COST = cost(FAKE_BASELINE_USAGE);
const CRITIQUE_COST = cost(FAKE_CRITIQUE_USAGE);
const THINK_COST = cost(FAKE_THINKING_USAGE);

const prompts: StrategyPrompts = {
  merger: {
    version: 1,
    sha256: 'a'.repeat(64),
    text: 'MERGER SYSTEM',
    afterDrafts: 'AFTER DRAFTS',
    askedAgain: 'ASKED AGAIN {{sentences}} PREVIOUS {{previous}}',
  },
  critic: { version: 1, sha256: 'b'.repeat(64), text: 'CRITIC SYSTEM' },
  reviser: { version: 1, sha256: 'c'.repeat(64), text: 'REVISER SYSTEM' },
};

const words = (tag: string): string =>
  `${tag} ${Array.from({ length: 599 }, () => 'word').join(' ')}`;

/**
 * The model behind the calls that are not drafts. Its critic finds nothing wrong with any
 * answer to problem `one`, and one major thing with any other until it has been rewritten.
 */
const stepModel = (pricing: typeof SCENARIO_PRICING | null): FakeModel =>
  createFakeModel({
    id: 'fake-step',
    pricing,
    script: (request) => {
      const role = request.tags.role;
      if (role === 'eval-critique') {
        const clean =
          request.prompt.includes('Statement of one.') || request.prompt.includes('REWRITTEN');
        return {
          object: {
            findings: clean
              ? []
              : [{ where: 'Step 2', problem: 'No figure.', severity: 'major', fix: 'Name it.' }],
          },
          usage: FAKE_CRITIQUE_USAGE,
        };
      }
      if (role === 'eval-think') {
        return { object: { paragraphs: [words('THOUGHT')] }, usage: FAKE_THINKING_USAGE };
      }
      return {
        object: { paragraphs: [words(role === 'eval-revise' ? 'REWRITTEN' : 'MERGED')] },
        usage: FAKE_BASELINE_USAGE,
      };
    },
  });

const setup = () => {
  const store = memoryMeasureStore();
  const lines: string[] = [];
  const drafting = createFakeBaseline(SCENARIO_PRICING);
  const freeDrafting = createFakeBaseline(null);
  const step = stepModel(SCENARIO_PRICING);
  const freeStep = stepModel(null);
  const deps: GenerateDeps = {
    store,
    sizingModel: drafting,
    callModel: (alias) =>
      alias === 'w' ? ok(drafting) : alias === 'free' ? ok(freeDrafting) : err(`unknown ${alias}`),
    swarm: () => Promise.resolve(err('no swarm here')),
    month: null,
    commit: 'abc1234',
    now: () => Date.parse('2026-12-13T00:00:00Z'),
    log: (line) => lines.push(line),
    strategies: {
      prompts,
      stepModel: (alias): ReturnType<GenerateDeps['callModel']> =>
        alias === 'w' || alias === 'w-think'
          ? ok(step)
          : alias === 'free'
            ? ok(freeStep)
            : err(`unknown ${alias}`),
      thinks: (alias) => alias === 'w-think',
    },
  };
  const options = (overrides: Partial<GenerateOptions> = {}): GenerateOptions => ({
    sessionId: 's1',
    problems: [problem('one'), problem('two')],
    arms: [SAMPLE, REFINE],
    runs: 2,
    capUsd: 1,
    runCapUsd: 0.08,
    wordBudget: 900,
    maxOutputTokens: 2_700,
    ...overrides,
  });
  return { store, lines, drafting, freeDrafting, step, freeStep, deps, options };
};

const generated = async (s: ReturnType<typeof setup>, overrides: Partial<GenerateOptions> = {}) => {
  const result = await runGenerate(s.options(overrides), s.deps);
  if (!result.ok) throw new Error(result.error.join('; '));
  return result.value;
};

const roles = (model: FakeModel): string[] => model.calls.map((call) => call.request.tags.role);

describe('the strategy arms by name', () => {
  const parsed = (text: string): Arm => {
    const arm = parseArm(text);
    if (!arm.ok) throw new Error(arm.error);
    return arm.value;
  };

  it('parses a sample and a refine arm, with or without a second model', () => {
    expect(parsed('sample:haiku')).toEqual({ kind: 'sample', alias: 'haiku', merger: 'haiku' });
    expect(parsed('sample:local-fast+haiku')).toEqual({
      kind: 'sample',
      alias: 'local-fast',
      merger: 'haiku',
    });
    expect(parsed('refine:local-fast')).toEqual({
      kind: 'refine',
      writer: 'local-fast',
      critic: 'local-fast',
    });
    expect(parsed('refine:local-fast+haiku')).toEqual({
      kind: 'refine',
      writer: 'local-fast',
      critic: 'haiku',
    });
    // Naming the same model twice is the plain arm.
    expect(armRef(parsed('sample:haiku+haiku'))).toBe('sample:haiku');
    for (const text of ['sample:haiku', 'sample:local-fast+haiku', 'refine:a', 'refine:a+b']) {
      expect(armRef(parsed(text))).toBe(text);
    }
  });

  it('refuses what is not an arm, a draft arm included: that one is derived', () => {
    for (const bad of [
      'draft:haiku',
      'sample:',
      'sample:+b',
      'sample:a+',
      'sample:a+b+c',
      'merge:a',
    ]) {
      const arm = parseArm(bad);
      expect(arm.ok, bad).toBe(false);
      expect(!arm.ok && arm.error).toContain('is not call:<alias> or swarm:<profile>');
      expect(!arm.ok && arm.error).toContain('sample:<alias>[+<merger>]');
    }
  });

  it('names their files', () => {
    const hybrid = parsed('sample:local-fast+haiku');
    expect(armSlug(hybrid)).toBe('sample-local-fast_haiku');
    expect(armSlug(parsed('call:local-fast'))).toBe('call-local-fast');
    expect(armSlug(parsed('swarm:cheap'))).toBe('swarm-cheap');
    expect(answerSlug({ problemId: 'one', arm: hybrid, run: 2 })).toBe(
      'sample-local-fast_haiku--r2',
    );
    expect(scoreSlug({ problemId: 'one', arm: DRAFT, run: 1, score: 2 })).toBe('draft-w--r1--s2');
    expect(draftSlug({ problemId: 'one', alias: 'local-fast', run: 2, index: 3 })).toBe(
      'local-fast--r2--d3',
    );
  });

  it('runs a strategy arm several times per problem, and scores the drafts first', () => {
    expect(answerKeys(['one', 'two'], [THINK, SAMPLE], 2).map(answerId)).toEqual([
      'one/call-w-think',
      'two/call-w-think',
      'one/sample-w--r1',
      'two/sample-w--r1',
      'one/sample-w--r2',
      'two/sample-w--r2',
    ]);
    expect(armsToScore([THINK, SAMPLE, REFINE, FREE_SAMPLE]).map(armRef)).toEqual([
      'draft:w',
      'draft:free',
      'call:w-think',
      'sample:w',
      'refine:w',
      'sample:free',
    ]);
    expect(armsToScore([THINK])).toEqual([THINK]);
  });
});

describe('stage 1 with strategy arms', () => {
  it('makes each run’s drafts once, whichever arm asks first, and every answer from them', async () => {
    const s = setup();
    const tally = await generated(s);
    expect(tally).toMatchObject({ items: 8, done: 8, failed: 0, notRun: 0, onDisk: 0 });
    // Two problems, two runs, three drafts: twelve calls of the drafting model, however
    // many arms start from them. Refine reads the first of each run and asks for no more.
    expect(roles(s.drafting)).toEqual(Array.from({ length: 12 }, () => 'eval-draft'));
    expect(await s.store.listDrafts()).toHaveLength(12);

    const sample = await s.store.readAnswer({ problemId: 'two', arm: SAMPLE, run: 2 });
    expect(sample).toMatchObject({
      outcome: 'answered',
      wordBudget: 900,
      words: 600,
      commit: 'abc1234',
      detail: { kind: 'sample', merged: 3, calls: 4, prompt: { version: 1 } },
    });
    expect(sample?.outcome === 'answered' && sample.text.startsWith('MERGED')).toBe(true);
    // The answer's own spend is its merge; what it cost in all counts its drafts.
    expect(sample?.spentUsd).toBeCloseTo(DRAFT_COST, 10);
    expect(
      sample?.outcome === 'answered' && sample.detail.kind === 'sample' && sample.detail.costUsd,
    ).toBeCloseTo(4 * DRAFT_COST, 10);

    // On `one` the critic finds nothing: the answer is its draft. On `two` it is rewritten once.
    const unchanged = await s.store.readAnswer({ problemId: 'one', arm: REFINE, run: 1 });
    expect(unchanged).toMatchObject({
      outcome: 'answered',
      detail: { kind: 'refine', revisions: 0, stopped: 'clean', calls: 2 },
    });
    expect(unchanged?.spentUsd).toBeCloseTo(CRITIQUE_COST, 10);
    const draft = await s.store.readDraft({ problemId: 'one', alias: 'w', run: 1, index: 1 });
    expect(unchanged?.outcome === 'answered' && unchanged.text).toBe(
      draft?.outcome === 'answered' ? draft.text : null,
    );
    const rewritten = await s.store.readAnswer({ problemId: 'two', arm: REFINE, run: 1 });
    expect(rewritten).toMatchObject({
      outcome: 'answered',
      detail: { kind: 'refine', revisions: 1, stopped: 'clean', calls: 4 },
    });
    expect(rewritten?.outcome === 'answered' && rewritten.text.startsWith('REWRITTEN')).toBe(true);
    expect(rewritten?.spentUsd).toBeCloseTo(2 * CRITIQUE_COST + DRAFT_COST, 10);

    // The stage paid for every draft once: twelve drafts, four merges, six critiques, two rewrites.
    const total = 12 * DRAFT_COST + 4 * DRAFT_COST + 6 * CRITIQUE_COST + 2 * DRAFT_COST;
    expect(tally.spentUsd).toBeCloseTo(total, 10);
    expect(await generateSpentUsd(s.store)).toBeCloseTo(total, 10);
    const log = s.lines.join('\n');
    expect(log).toContain('one/w run 1 draft 1: ');
    expect(log).toContain(
      'two/sample-w--r2: 600 words of about 900, 3 drafts merged of 3 drawn, 4 calls and $0.0126 with its drafts',
    );
    expect(log).toContain(
      'started from draw 1, 1 rewrite(s) kept after 1 then 0 finding(s), stopped: clean',
    );

    // A second invocation has nothing to make, calls nothing and spends nothing.
    const again = await generated(s);
    expect(again).toMatchObject({ onDisk: 8, done: 0, spentUsd: 0 });
    expect(again.stageSpentUsd).toBeCloseTo(total, 10);
    expect(s.drafting.calls).toHaveLength(12);
  });

  it('gives a call of a model that thinks room for it, at the same word budget', async () => {
    const s = setup();
    const tally = await generated(s, { arms: [THINK] });
    expect(tally).toMatchObject({ done: 2, failed: 0 });
    expect(s.step.calls[0]?.request).toMatchObject({
      maxOutputTokens: 2_700 + 8_000,
      tags: { role: 'eval-think', runId: 'eval:s1', round: 0 },
    });
    expect(s.step.calls[0]?.request.prompt).toContain('you have about 900 words');
    // Not a draft and not the plain call: the drafting model was never asked.
    expect(s.drafting.calls).toEqual([]);
    const answer = await s.store.readAnswer({ problemId: 'one', arm: THINK, run: 1 });
    expect(answer).toMatchObject({
      outcome: 'answered',
      wordBudget: 900,
      detail: {
        kind: 'call',
        maxOutputTokens: 2_700,
        thinkingRoomTokens: 8_000,
        usage: { reasoningTokens: 1_000, outputTokens: 1_450 },
      },
    });
    expect(answer?.spentUsd).toBeCloseTo(THINK_COST, 10);
    expect(s.lines.join('\n')).toContain('1000 thinking tokens');
  });

  it('keeps one cap over the stage, the drafts counted, however many invocations it takes', async () => {
    const s = setup();
    // Room for the first answer and some drafts of the second, not for all four.
    const first = await generated(s, { arms: [SAMPLE], capUsd: 0.03 });
    expect(first.done).toBeGreaterThanOrEqual(1);
    expect(first.notRun).toBeGreaterThanOrEqual(1);
    expect(first.done + first.notRun).toBe(4);
    expect(s.lines.join('\n')).toContain('not run (the stage cap has $');
    const drafts = (await s.store.listDrafts()).length;
    expect(first.stageSpentUsd).toBeCloseTo((drafts + first.done) * DRAFT_COST, 10);
    // Under the same cap the next invocation starts from what the first spent, drafts and all.
    const calls = s.drafting.calls.length + s.step.calls.length;
    const second = await generated(s, { arms: [SAMPLE], capUsd: 0.03 });
    expect(second).toMatchObject({ onDisk: first.done, done: 0, spentUsd: 0 });
    expect(second.stageSpentUsd).toBeCloseTo(first.stageSpentUsd, 10);
    expect(s.drafting.calls.length + s.step.calls.length).toBe(calls);
    // A larger cap finishes it from the drafts that are already there.
    const third = await generated(s, { arms: [SAMPLE], capUsd: 1 });
    expect(third.onDisk + third.done).toBe(4);
    expect(s.drafting.calls).toHaveLength(12);
  });

  it('makes no paid strategy call once the month is spent, and goes on with a free arm', async () => {
    const s = setup();
    s.deps.month = { spentUsd: () => Promise.resolve(10.01), limitUsd: 10 };
    const tally = await generated(s, { arms: [SAMPLE, THINK, FREE_SAMPLE], runs: 1 });
    expect(tally).toMatchObject({ done: 2, notRun: 4, failed: 0 });
    expect(tally.stopped).toBe('monthly_budget: $10.0100 of $10.00 spent');
    expect(s.drafting.calls).toEqual([]);
    expect(s.step.calls).toEqual([]);
    expect(roles(s.freeDrafting)).toHaveLength(6);
    expect(roles(s.freeStep)).toEqual(['eval-merge', 'eval-merge']);
  });

  it('stops paid work when the provider refuses a draft', async () => {
    const s = setup();
    const refused = createFakeModel({
      pricing: SCENARIO_PRICING,
      script: () => ({ error: { kind: 'billing', message: 'credit balance too low' } }),
    });
    s.deps.callModel = (alias) => (alias === 'w' ? ok(refused) : ok(s.freeDrafting));
    const tally = await generated(s, { arms: [SAMPLE, FREE_SAMPLE], runs: 1 });
    expect(tally.stopped).toBe('billing');
    expect(tally).toMatchObject({ failed: 1, notRun: 1, done: 2 });
    expect(refused.calls).toHaveLength(1);
    const failed = await s.store.readAnswer({ problemId: 'one', arm: SAMPLE, run: 1 });
    expect(failed).toMatchObject({
      outcome: 'failed',
      why: 'draft 1: billing: credit balance too low',
    });
  });

  it('fails a strategy arm it was given no prompts for, to be tried again', async () => {
    const s = setup();
    const bare: GenerateDeps = { ...s.deps };
    delete bare.strategies;
    const result = await runGenerate(s.options({ arms: [SAMPLE], runs: 1 }), bare);
    expect(result.ok && result.value).toMatchObject({ failed: 2, done: 0 });
    expect(await s.store.readAnswer({ problemId: 'one', arm: SAMPLE, run: 1 })).toMatchObject({
      outcome: 'failed',
      why: 'this invocation was given no strategy prompts',
    });
  });
});

describe('stage 2 with strategy arms', () => {
  it('scores the starting drafts, and not again a refine answer that is its draft', async () => {
    const s = setup();
    await generated(s);
    const judge = createFakeJudge(SCENARIO_PRICING);
    const lines: string[] = [];
    const tally = await runScore(
      {
        sessionId: 's2',
        problems: [problem('one'), problem('two')],
        arms: [SAMPLE, REFINE],
        runs: 2,
        scores: 2,
        capUsd: 1,
        judgeMaxOutputTokens: 1_024,
      },
      {
        store: s.store,
        judgeModel: judge,
        month: null,
        now: () => Date.parse('2026-12-13T01:00:00Z'),
        log: (line) => lines.push(line),
      },
    );
    // Four drafts, four merged answers and the two rewritten ones on `two`, twice each. The
    // two refine answers on `one` are their drafts and take those drafts' scores.
    expect(tally).toMatchObject({ items: 20, done: 20, failed: 0, notRun: 0 });
    expect(lines.slice(0, 5).map((line) => line.trim().split(':')[0])).toEqual([
      'one/draft-w--r1 score 1',
      'one/draft-w--r2 score 1',
      'one/sample-w--r1 score 1',
      'one/sample-w--r2 score 1',
      'two/draft-w--r1 score 1',
    ]);
    expect(await s.store.readScore({ problemId: 'one', arm: REFINE, run: 1, score: 1 })).toBe(
      undefined,
    );
    expect(
      await s.store.readScore({ problemId: 'two', arm: REFINE, run: 1, score: 2 }),
    ).toMatchObject({ outcome: 'scored' });
    // The judge was shown the starting draft itself, word for word.
    const draft = await s.store.readDraft({ problemId: 'one', alias: 'w', run: 1, index: 1 });
    expect(judge.calls[0]?.request.prompt).toContain(
      draft?.outcome === 'answered' ? draft.text : '',
    );
    expect(
      await s.store.readScore({ problemId: 'one', arm: DRAFT, run: 1, score: 1 }),
    ).toMatchObject({ outcome: 'scored', arm: DRAFT });
    // And once: a second invocation has nothing to do.
    const again = await runScore(
      {
        sessionId: 's3',
        problems: [problem('one'), problem('two')],
        arms: [SAMPLE, REFINE],
        runs: 2,
        scores: 2,
        capUsd: 1,
        judgeMaxOutputTokens: 1_024,
      },
      { store: s.store, judgeModel: judge, month: null, now: () => 0, log: () => undefined },
    );
    expect(again).toMatchObject({ items: 20, onDisk: 20, done: 0, spentUsd: 0 });
  });
});

// ── The command ──────────────────────────────────────────────────────────────────────────

const ROSTER = fileURLToPath(new URL('../../agents.yaml', import.meta.url));
const PROBLEMS = fileURLToPath(new URL('../problems', import.meta.url));
const PROMPTS = fileURLToPath(new URL('../prompts', import.meta.url));
const CLOSING = fileURLToPath(new URL('../results/2026-11-17-closing', import.meta.url));

const capture = () => {
  const lines: string[] = [];
  const io: EvalIo = { write: (line) => lines.push(line) };
  return { lines, io, text: () => lines.join('\n') };
};

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'swarm-strategies-'));
  tempDirs.push(dir);
  return dir;
};

const args = (stage: string, out: string, label: string, ...rest: string[]): string[] => [
  stage,
  '--fake',
  '--roster',
  ROSTER,
  '--problems-dir',
  PROBLEMS,
  '--prompts-dir',
  PROMPTS,
  '--db',
  ':memory:',
  '--out',
  out,
  '--label',
  label,
  ...rest,
];
const TWO = ['--problems', 'api-rate-limiting,oidc-migration'];
const run = async (argv: string[]): Promise<{ code: number; text: string }> => {
  const { io, text } = capture();
  const code = await measureMain(argv, io, {}, { nowMs: () => Date.parse('2026-12-13T09:00:00Z') });
  return { code, text: text() };
};

describe('pnpm eval:measure --fake with strategy arms', () => {
  it('measures them beside an earlier measurement, which it only reads', async () => {
    const out = await tempDir();
    const reference = await run(
      args(
        'generate',
        out,
        'ref',
        '--arms',
        'call:haiku,swarm:cheap,call:local-fast',
        '--profile',
        'cheap',
        '--runs',
        '2',
        ...TWO,
      ),
    );
    expect(reference.code, reference.text).toBe(0);
    expect((await run(args('score', out, 'ref', ...TWO))).code).toBe(0);
    const refDir = join(out, '2026-12-13-ref');
    const before = await readFile(join(refDir, 'report.md'), 'utf8');
    const refFiles = (await readdir(join(refDir, 'scores', 'oidc-migration'))).sort();

    const generate = await run(
      args(
        'generate',
        out,
        'trial',
        '--beside',
        'ref',
        '--arms',
        'call:haiku-think,sample:haiku,refine:local-fast+haiku',
        '--profile',
        'cheap',
        '--runs',
        '2',
        '--max-cost',
        '3',
        ...TWO,
      ),
    );
    expect(generate.code, generate.text).toBe(0);
    expect(generate.text).toContain('beside        ref (read only)');
    expect(generate.text).toContain(
      'to make       call:haiku-think 2 of 2; sample:haiku 4 of 4; refine:local-fast+haiku 4 of 4',
    );
    expect(generate.text).toContain(
      'Stage 1: 10 answers made, 0 already on disk, 0 failed, 0 not run',
    );
    expect(generate.text).toContain('**The draft pool.**');
    const dir = join(out, '2026-12-13-trial');
    const store = fileMeasureStore(dir);
    const manifest = await store.readManifest();
    expect(manifest).toMatchObject({
      label: 'trial',
      beside: 'ref',
      runs: 2,
      comparisons: [],
      references: {
        'call:haiku-think': ['haiku'],
        'sample:haiku': ['haiku'],
        'refine:local-fast+haiku': ['local-fast', 'haiku'],
      },
    });
    expect(manifest?.prompts?.critic.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest?.models['sample:haiku']).toContain('three calls of `haiku`');
    expect(manifest?.models['call:haiku-think']).toContain('thinking, with 8000 output tokens');
    // Three drafts a run for the sample arm; refine took the first of each of its runs.
    expect((await readdir(join(dir, 'drafts', 'oidc-migration'))).sort()).toEqual([
      'haiku--r1--d1.json',
      'haiku--r1--d2.json',
      'haiku--r1--d3.json',
      'haiku--r2--d1.json',
      'haiku--r2--d2.json',
      'haiku--r2--d3.json',
      'local-fast--r1--d1.json',
      'local-fast--r2--d1.json',
    ]);
    expect((await readdir(join(dir, 'answers', 'oidc-migration'))).sort()).toEqual([
      'call-haiku-think.json',
      'refine-local-fast_haiku--r1.json',
      'refine-local-fast_haiku--r2.json',
      'sample-haiku--r1.json',
      'sample-haiku--r2.json',
    ]);

    const score = await run(args('score', out, 'trial', '--max-cost', '3', ...TWO));
    expect(score.code, score.text).toBe(0);
    expect(score.text).toMatch(/Stage 2: \d+ scores made, 0 already on disk, 0 failed, 0 not run/);
    const scoreFiles = await readdir(join(dir, 'scores', 'oidc-migration'));
    expect(scoreFiles).toContain('draft-haiku--r1--s1.json');
    expect(scoreFiles).toContain('draft-local-fast--r2--s2.json');
    expect(scoreFiles).toContain('sample-haiku--r2--s2.json');

    expect((await run(args('report', out, 'trial'))).code).toBe(0);
    const markdown = await readFile(join(dir, 'report.md'), 'utf8');
    for (const part of [
      '# Measurement: trial',
      '- Derived, not asked for: `draft:haiku`, `draft:local-fast`',
      '- Beside it: the arms of `ref` (`call:haiku`, `swarm:cheap`, `call:local-fast`)',
      '## Stage 1: the answers',
      'Drafts drawn',
      'Asked again for naming its drafts',
      'not kept: cut off',
      '## Stage 2: the scores',
      '## Per arm',
      '| `call:haiku` · ref |',
      '| `draft:local-fast` · starting drafts |',
      '## Correctness beside the other criteria',
      '## Verdicts',
      '### `sample:haiku` against `draft:haiku`',
      '### `refine:local-fast+haiku` against `draft:local-fast`',
      '### `refine:local-fast+haiku` against `draft:haiku`',
      '### `call:haiku-think` against `call:haiku`',
      '### `sample:haiku` against `swarm:cheap`',
      '## Limits',
      'Scripted models (`--fake`)',
    ]) {
      expect(markdown, part).toContain(part);
    }
    const json = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as {
      summary: { rows: unknown[]; answers: { answered: number } };
    };
    expect(json.summary.rows).toHaveLength(3 + 2 + 3);
    expect(json.summary.answers.answered).toBe(10);
    for (const name of await readdir(join(dir, 'spot-check'))) {
      expect(name).toMatch(
        /^(call-haiku-think|sample-haiku|refine-local-fast_haiku)--[a-z-]+\.md$/,
      );
    }
    // The earlier measurement is as it was: not a file more, not a byte changed.
    expect(await readFile(join(refDir, 'report.md'), 'utf8')).toBe(before);
    expect((await readdir(join(refDir, 'scores', 'oidc-migration'))).sort()).toEqual(refFiles);
    expect(await readdir(refDir)).not.toContain('drafts');
  });

  it('holds a measurement to the prompts and the neighbour it was made with', async () => {
    const out = await tempDir();
    const promptsDir = join(await tempDir(), 'prompts');
    await cp(PROMPTS, promptsDir, { recursive: true });
    const withPrompts = (argv: string[]): string[] =>
      argv.map((arg, i) => (argv[i - 1] === '--prompts-dir' ? promptsDir : arg));
    const made = await run(
      withPrompts(args('generate', out, 'trial', '--arms', 'refine:haiku', '--runs', '1', ...TWO)),
    );
    expect(made.code, made.text).toBe(0);
    // A change of text, with or without its version bumped, is another measurement's business.
    const critic = join(promptsDir, 'critic.md');
    await writeFile(critic, `${await readFile(critic, 'utf8')}\nBe harsher.\n`, 'utf8');
    const changed = await run(withPrompts(args('generate', out, 'trial', ...TWO)));
    expect(changed.code).toBe(2);
    expect(changed.text).toContain(
      'Refusing: the measurement "trial" was made with other prompts.',
    );
    expect(changed.text).toMatch(
      /critic\.md is version 1 \([0-9a-f]{8}\), the measurement was made with version 1/,
    );
    // Scoring and reporting what is there do not need the prompts.
    expect((await run(withPrompts(args('report', out, 'trial')))).code).toBe(0);

    const beside = await run(args('generate', out, 'trial', '--beside', 'other', ...TWO));
    expect(beside.code).toBe(2);
    expect(beside.text).toContain('is shown beside no other; that cannot be changed');
  });

  it('refuses a neighbour that is not there, and arms it cannot make', async () => {
    const out = await tempDir();
    const cases: [string[], string][] = [
      [['--arms', 'sample:haiku', '--beside', 'nope'], '--beside: no measurement labelled "nope"'],
      [['--arms', 'draft:haiku'], 'is not call:<alias> or swarm:<profile>'],
      [['--arms', 'sample:haiku+gpt'], 'unknown model alias "gpt"'],
      [['--arms', 'refine:gpt'], 'unknown model alias "gpt"'],
      [['--arms', 'sample:haiku,sample:haiku+haiku'], 'names sample:haiku+haiku twice'],
    ];
    for (const [rest, message] of cases) {
      const result = await run(args('generate', out, 'trial', ...rest));
      expect(result.code, rest.join(' ')).toBe(2);
      expect(result.text, rest.join(' ')).toContain(message);
    }
    const noPrompts = await run(
      args('generate', out, 'trial', '--arms', 'sample:haiku').map((arg, i, all) =>
        all[i - 1] === '--prompts-dir' ? join(out, 'no-such-dir') : arg,
      ),
    );
    expect(noPrompts.code).toBe(2);
    expect(noPrompts.text).toContain('cannot read the prompt file');
    expect(await readdir(out)).toEqual([]);
  });
});

describe('what an arm is set against', () => {
  it('is the model that writes its answer, then the other it uses; a thinking call, itself not thinking', async () => {
    const roster = await loadRosterFile(ROSTER);
    if (!roster.ok) throw new Error(roster.error);
    const arms = [
      'call:haiku-think',
      'sample:haiku',
      'refine:haiku',
      'sample:local-fast',
      'refine:local-fast',
      'sample:local-fast+haiku',
      'refine:local-fast+haiku',
      'call:sonnet',
      'swarm:cheap',
    ].map((text) => {
      const arm = parseArm(text);
      if (!arm.ok) throw new Error(arm.error);
      return arm.value;
    });
    expect(referencesOf(roster.value, arms)).toEqual({
      'call:haiku-think': ['haiku'],
      'sample:haiku': ['haiku'],
      'refine:haiku': ['haiku'],
      'sample:local-fast': ['local-fast'],
      'refine:local-fast': ['local-fast'],
      'sample:local-fast+haiku': ['haiku', 'local-fast'],
      'refine:local-fast+haiku': ['local-fast', 'haiku'],
    });
    expect(thinksOnAnthropic(roster.value, 'haiku-think')).toBe(true);
    expect(thinksOnAnthropic(roster.value, 'haiku')).toBe(false);
    // Room for thinking is an Anthropic matter (ADR-0013); a local model's alias is left alone.
    expect(thinksOnAnthropic(roster.value, 'local-think')).toBe(false);
    expect(thinksOnAnthropic(roster.value, 'nope')).toBe(false);
  });
});

describe('the store, with drafts and with records made before them', () => {
  it('reads back a draft it wrote', async () => {
    const dir = await tempDir();
    const store = fileMeasureStore(dir);
    expect(await store.listDrafts()).toEqual([]);
    const draft: DraftRecord = {
      problemId: 'one',
      alias: 'local-fast',
      run: 2,
      index: 3,
      at: '2026-12-13T00:00:00.000Z',
      commit: null,
      spentUsd: 0,
      tries: 2,
      outcome: 'failed',
      why: 'network: unreachable',
    };
    await store.writeDraft(draft);
    expect(await store.readDraft(draft)).toEqual(draft);
    expect(await store.listDrafts()).toEqual([draft]);
    expect(await readdir(join(dir, 'drafts', 'one'))).toEqual(['local-fast--r2--d3.json']);
    expect(await store.readDraft({ ...draft, index: 1 })).toBeUndefined();
  });

  it('still reads the closing measurement, whose records know none of this', async () => {
    const store = fileMeasureStore(CLOSING);
    const manifest = await store.readManifest();
    expect(manifest).toMatchObject({
      label: 'closing',
      beside: null,
      prompts: null,
      references: {},
    });
    const answers = await store.listAnswers();
    expect(answers).toHaveLength(90);
    expect(answers.filter((a) => a.outcome === 'answered')).toHaveLength(88);
    const calls = answers.flatMap((a) =>
      a.outcome !== 'failed' && a.detail.kind === 'call' ? [a.detail.thinkingRoomTokens] : [],
    );
    expect(new Set(calls)).toEqual(new Set([0]));
    expect(await store.listScores()).toHaveLength(176);
    expect(await store.listDrafts()).toEqual([]);
  });
});
