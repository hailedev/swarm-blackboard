import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createFakeModel,
  err,
  ok,
  zeroUsage,
  type FakeModel,
  type FakeResponse,
  type Model,
  type ModelPricing,
  type Result,
} from '@team/core';
import { SCENARIO_PRICING } from '@team/core/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { BASELINE_SYSTEM, baselinePrompt } from './baseline';
import { createFakeBaseline, createFakeJudge, createFakeStep } from './fake';
import { runGenerate, runScore, type GenerateDeps, type GenerateOptions } from './measure';
import { ollamaSighting, recordSighting, sightingChanged } from './measure-cli';
import { armsReferred, loadDesign, parseDesign } from './measure-design';
import {
  designProblems,
  firstRewriteArms,
  locateArm,
  scoreTargetOf,
  type Measurement,
} from './measure-sources';
import {
  armRef,
  armSlug,
  besideLabels,
  fileMeasureStore,
  ManifestSchema,
  memoryMeasureStore,
  parseAnyArm,
  parseArm,
  runsFor,
  type Arm,
  type DesignRecord,
  type Finding,
  type Manifest,
  type MeasuredAnswer,
  type MeasureStore,
} from './measure-store';
import type { Problem } from './problems';
import {
  createDraftPool,
  CRITIQUE_MAX_OUTPUT_TOKENS,
  firstRewriteAnswer,
  readAnyAnswer,
  readRunDrafts,
  runRefine,
  scoredAs,
  startingDraft,
  THINKING_ROOM_TOKENS,
  type StageBudget,
  type StrategyContext,
  type StrategyOutcome,
} from './strategies';
import type { StrategyPrompts } from './strategy-prompts';

// What ADR-0020 added to a measurement, each on its own: the arms a design may name, the
// design file, thinking in every call of a refine arm, the first rewrite as an arm, the
// screen, an arm with a cap of its own, scoring a text another measurement made, and a
// second judge whose scores are kept apart. The whole of it, from the command line, is in
// measure-followup.test.ts.

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DESIGN = join(ROOT, 'evals/measurements/followup.yaml');
const CLOSING = join(ROOT, 'evals/results/2026-11-17-closing');
const STRATEGIES = join(ROOT, 'evals/results/2026-12-13-strategies');

const temps: string[] = [];
const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'team-followup-'));
  temps.push(dir);
  return dir;
};
afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const problem: Problem = {
  id: 'demo',
  title: 'Demo',
  domain: 'test',
  constraints: ['Two engineers for six weeks.'],
  successCriteria: ['Names the first step.'],
  rubric: [
    { id: 'coverage', weight: 3, criterion: 'Covers the question', scale: '0 = no; 3 = fully' },
    { id: 'correctness', weight: 2, criterion: 'Nothing wrong', scale: '0 = no; 3 = fully' },
  ],
  statement: 'Decide how to do the thing.',
};
const other: Problem = { ...problem, id: 'other', statement: 'Decide another thing.' };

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

type Role = 'eval-draft' | 'eval-critique' | 'eval-revise' | 'eval-think';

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

const text = (tag: string, count: number): string =>
  `${tag} ${Array.from({ length: count - 1 }, () => 'word').join(' ')}`;

/** An answer of `count` words that starts with `tag`; `thinking` of its output tokens are thinking. */
const answer = (tag: string, count = 600, outputTokens = 600, thinking = 0): FakeResponse => ({
  object: { paragraphs: [text(tag, count)] },
  usage: { inputTokens: 500, outputTokens, reasoningTokens: thinking },
  latencyMs: 2_000,
});

const finding = (severity: Finding['severity'], n: number): Finding => ({
  where: `place ${String(n)}`,
  problem: `problem ${String(n)}`,
  severity,
  fix: `fix ${String(n)}`,
});

const critique = (findings: readonly Finding[], thinking = 0): FakeResponse => ({
  object: { findings },
  usage: { inputTokens: 800, outputTokens: 200 + thinking, reasoningTokens: thinking },
  latencyMs: 1_000,
});

/** A pool and a context whose aliases named in `thinks` are models that think. */
const harness = (
  models: Record<string, FakeModel>,
  over: { thinks?: string[]; uncounted?: Record<string, number>; store?: MeasureStore } = {},
) => {
  const store = over.store ?? memoryMeasureStore();
  let spent = 0;
  const budget: StageBudget = {
    get remainingUsd() {
      return Math.max(0, 5 - spent);
    },
    charge: (usd) => {
      spent += usd;
    },
  };
  const lookup = (alias: string): Result<FakeModel, string> => {
    const model = models[alias];
    return model === undefined ? err(`unknown model alias "${alias}"`) : ok(model);
  };
  const thinks = (alias: string): boolean => (over.thinks ?? []).includes(alias);
  const tags = (role: string) => ({ role, runId: 'eval:s1', round: 0 });
  let clock = NOW;
  const pool = createDraftPool({
    store,
    callModel: lookup,
    budget,
    runCapUsd: 1,
    paidStop: () => Promise.resolve(null),
    onRefusal: () => undefined,
    commit: 'abc1234',
    // Each reading of the clock is a second later, so a draw has a length.
    now: () => {
      clock += 1_000;
      return clock;
    },
    tags: tags('eval-draft'),
    log: () => undefined,
    thinking: (alias) =>
      thinks(alias) ? { model: lookup(alias), roomTokens: THINKING_ROOM_TOKENS } : null,
    uncountedOutputTokens: (alias) => over.uncounted?.[alias] ?? 0,
  });
  const context = (run = 1): StrategyContext => {
    let own = 0;
    return {
      problem,
      run,
      allowance: ALLOWANCE,
      wordBudget: WORDS,
      answerCapUsd: 1,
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
      thinkingRoom: (alias) => (thinks(alias) ? THINKING_ROOM_TOKENS : 0),
    };
  };
  return { store, pool, context };
};

const REFINE: Extract<Arm, { kind: 'refine' }> = { kind: 'refine', writer: 'w', critic: 'w' };
const REWRITE: Extract<Arm, { kind: 'rewrite1' }> = { kind: 'rewrite1', writer: 'w', critic: 'w' };
const DRAFT: Arm = { kind: 'draft', alias: 'w' };

/** A strategy's outcome as the generate stage records it. */
const recorded = (outcome: StrategyOutcome, arm: Arm, run = 1): MeasuredAnswer => {
  if (outcome.outcome !== 'answered' && outcome.outcome !== 'void') {
    throw new Error(`nothing to record: ${outcome.outcome} (${outcome.why})`);
  }
  const base = {
    problemId: problem.id,
    arm,
    run,
    at: '2026-12-13T00:00:00.000Z',
    commit: 'abc1234',
    spentUsd: 0.01,
    tries: 1,
    detail: outcome.detail,
  };
  return outcome.outcome === 'answered'
    ? {
        ...base,
        outcome: 'answered',
        text: outcome.text,
        words: outcome.text.split(/\s+/).length,
        wordBudget: WORDS,
      }
    : {
        ...base,
        outcome: 'void',
        why: outcome.why,
        text: outcome.text,
        words: 0,
        wordBudget: WORDS,
      };
};

describe('arms a design may name', () => {
  it('reads the screen arm and the first rewrite, which --arms still refuses', () => {
    expect(parseAnyArm('draft:local')).toEqual(ok({ kind: 'draft', alias: 'local' }));
    expect(parseAnyArm('rewrite1:haiku')).toEqual(
      ok({ kind: 'rewrite1', writer: 'haiku', critic: 'haiku' }),
    );
    expect(parseAnyArm('rewrite1:w+c')).toEqual(ok({ kind: 'rewrite1', writer: 'w', critic: 'c' }));
    expect(parseAnyArm('refine:w+c')).toEqual(ok({ kind: 'refine', writer: 'w', critic: 'c' }));
    for (const name of ['draft:local', 'rewrite1:haiku']) {
      expect(parseArm(name).ok, name).toBe(false);
    }
    for (const bad of [
      'draft:a+b',
      'rewrite1:',
      'rewrite1:a+',
      'draft:',
      'screen:x',
      'draft:a:b',
    ]) {
      expect(parseAnyArm(bad).ok, bad).toBe(false);
    }
  });

  it('names them as they were read, and files them under names of their own', () => {
    for (const name of ['draft:qwen3.8-27b', 'rewrite1:haiku-think', 'rewrite1:w+c']) {
      const arm = parseAnyArm(name);
      expect(arm.ok && armRef(arm.value)).toBe(name);
    }
    expect(armSlug({ kind: 'rewrite1', writer: 'haiku-think', critic: 'haiku-think' })).toBe(
      'rewrite1-haiku-think',
    );
    expect(armSlug({ kind: 'draft', alias: 'qwen3.8-27b-mlx' })).toBe('draft-qwen3.8-27b-mlx');
  });
});

describe('a design file', () => {
  const minimal = [
    'profile: cheap',
    'runs: 2',
    'beside: [earlier]',
    'arms: [refine:w, call:big, draft:local]',
    'answerCaps: { call:big: 0.23 }',
    'firstRewrites: [refine:w, refine:old]',
    'secondJudge: { alias: careful, arms: [draft:old, refine:old] }',
    'comparisons:',
    '  - { group: one, arm: refine:w, against: draft:w, pairing: run }',
    '  - { group: two, arm: call:big, against: [call:old, refine:w] }',
  ].join('\n');

  it('is read into the arms and the record a manifest keeps', () => {
    const design = parseDesign(minimal, 'designs/x.yaml');
    if (!design.ok) throw new Error(design.error.join('; '));
    expect(design.value).toMatchObject({ profile: 'cheap', runs: 2, runCapUsd: null });
    expect(design.value.arms.map(armRef)).toEqual(['refine:w', 'call:big', 'draft:local']);
    const record = design.value.record;
    expect(record).toMatchObject({
      file: 'designs/x.yaml',
      beside: ['earlier'],
      // A screen arm has one answer per problem, whatever the measurement's runs.
      runsBy: { 'draft:local': 1 },
      answerCaps: { 'call:big': 0.23 },
    });
    expect(record.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(record.firstRewrites.map(armRef)).toEqual(['refine:w', 'refine:old']);
    expect(record.secondJudge).toEqual({
      alias: 'careful',
      scores: 1,
      thinkingRoomTokens: THINKING_ROOM_TOKENS,
      arms: [
        { kind: 'draft', alias: 'old' },
        { kind: 'refine', writer: 'old', critic: 'old' },
      ],
      capUsd: null,
    });
    // One comparison for each arm a line is set against.
    expect(record.versus.map((v) => `${armRef(v.arm)}>${armRef(v.against)}:${v.pairing}`)).toEqual([
      'refine:w>draft:w:run',
      'call:big>call:old:problem',
      'call:big>refine:w:problem',
    ]);
    expect(armsReferred(record).map(armRef).sort()).toEqual(
      ['call:big', 'call:old', 'draft:old', 'draft:w', 'refine:old', 'refine:w'].sort(),
    );
    expect(firstRewriteArms(record).map(armRef)).toEqual(['rewrite1:w', 'rewrite1:old']);
  });

  it('takes another number of runs for a rehearsal, and is the same design by its hash', () => {
    const once = parseDesign(minimal, 'x.yaml', 1);
    const twice = parseDesign(minimal, 'x.yaml');
    expect(once.ok && once.value.runs).toBe(1);
    expect(once.ok && twice.ok && once.value.record.sha256 === twice.value.record.sha256).toBe(
      true,
    );
  });

  it('is refused with every reason when it cannot be a measurement', () => {
    const bad = (yaml: string): string => {
      const design = parseDesign(yaml, 'x.yaml');
      return design.ok ? 'accepted' : design.error.join(' | ');
    };
    expect(bad('profile: [')).toContain('not YAML');
    expect(bad('profile: cheap\nruns: 2\narms: [call:a]\nsurprise: 1')).toContain('x.yaml');
    expect(bad('profile: cheap\nruns: 2\narms: [nonsense, call:a, call:a]')).toMatch(
      /"nonsense" is not .* \| x\.yaml: arms names call:a twice/,
    );
    expect(bad('profile: cheap\nruns: 2\narms: [rewrite1:w]')).toContain(
      'derived from a refine arm, never asked for',
    );
    expect(bad('profile: cheap\nruns: 2\narms: [refine:w, draft:w]')).toContain(
      'draft:w is already derived from the arm that drafts on `w`',
    );
    expect(bad('profile: cheap\nruns: 2\narms: [call:a]\nanswerCaps: { call:b: 0.1 }')).toContain(
      'answerCaps names call:b, which is not one of the arms',
    );
    expect(bad('profile: cheap\nruns: 2\narms: [call:a]\nfirstRewrites: [call:a]')).toContain(
      'firstRewrites: call:a is not a refine arm',
    );
    expect(
      bad(
        'profile: cheap\nruns: 2\narms: [call:a]\ncomparisons:\n  - { group: g, arm: call:a, against: call:a }',
      ),
    ).toContain('call:a is set against itself');
  });

  it('reads the follow-up design of ADR-0020 as it is committed', async () => {
    const design = await loadDesign(DESIGN);
    if (!design.ok) throw new Error(design.error.join('; '));
    expect(design.value).toMatchObject({ profile: 'cheap', runs: 2, runCapUsd: null });
    expect(design.value.arms.map(armRef)).toEqual([
      'refine:haiku-think',
      'call:sonnet-think',
      'draft:local',
      'draft:local-think',
      'draft:local-fast-think',
      'draft:qwen3.8-27b',
      'draft:qwen3.8-27b-mlx',
      'draft:llama3.3-70b',
    ]);
    const record = design.value.record;
    expect(record.beside).toEqual(['closing', 'strategies']);
    expect(record.answerCaps).toEqual({ 'call:sonnet-think': 0.23 });
    // Six screen arms, each with one run and three draws at most (ADR-0021).
    expect(Object.keys(record.runsBy)).toHaveLength(6);
    expect(record.maxDrawsBy).toEqual(
      Object.fromEntries(Object.keys(record.runsBy).map((name) => [name, 3])),
    );
    expect(record.firstRewrites.map(armRef)).toEqual(['refine:haiku', 'refine:haiku-think']);
    expect(record.secondJudge).toMatchObject({
      alias: 'opus',
      scores: 1,
      thinkingRoomTokens: 8_000,
    });
    expect(record.secondJudge?.arms.map(armRef)).toEqual([
      'draft:haiku',
      'refine:haiku',
      'call:haiku-think',
      'call:sonnet',
    ]);
    // 4 for the first question, 5 for the second, 4 for the third, the 6 pairs among the
    // second judge's four arms, 12 for the screen, 5 among the leading arms.
    expect(record.versus).toHaveLength(36);
    const judged = record.secondJudge?.arms ?? [];
    const among = record.versus.filter((v) =>
      [v.arm, v.against].every((arm) => judged.some((j) => armRef(j) === armRef(arm))),
    );
    expect(among).toHaveLength(6);
  });

  it('stands on the two measurements it is shown beside, and on nothing else', async () => {
    const design = await loadDesign(DESIGN);
    if (!design.ok) throw new Error(design.error.join('; '));
    const beside: { manifest: Manifest }[] = [];
    for (const dir of [CLOSING, STRATEGIES]) {
      const manifest = await fileMeasureStore(dir).readManifest();
      if (manifest === undefined) throw new Error(`no manifest in ${dir}`);
      beside.push({ manifest });
    }
    expect(designProblems({ arms: design.value.arms }, design.value.record, beside)).toEqual([]);
    // Without `strategies` the arms it points at exist nowhere.
    const alone = designProblems({ arms: design.value.arms }, design.value.record, [
      ...beside.slice(0, 1),
    ]);
    expect(alone.join('\n')).toContain('rewrite1:haiku is named by the design');
    expect(alone.join('\n')).toContain('the arm refine:haiku');
    // An arm of its own may not have the name of an arm beside it.
    const clash = designProblems(
      { arms: [...design.value.arms, { kind: 'call', alias: 'haiku-think' }] },
      design.value.record,
      beside,
    );
    expect(clash).toEqual([
      'call:haiku-think is an arm of "strategies" too: an arm of this measurement needs a name of its own',
    ]);
  });

  it('is the same design whatever the line ends of the checkout', async () => {
    const dir = await tempDir();
    const unix = join(dir, 'unix.yaml');
    const dos = join(dir, 'dos.yaml');
    const yaml = 'profile: cheap\nruns: 2\narms: [call:a]\n';
    await writeFile(unix, yaml, 'utf8');
    await writeFile(dos, yaml.replace(/\n/g, '\r\n'), 'utf8');
    const a = await loadDesign(unix);
    const b = await loadDesign(dos);
    expect(a.ok && b.ok && a.value.record.sha256 === b.value.record.sha256).toBe(true);
    expect((await loadDesign(join(dir, 'none.yaml'))).ok).toBe(false);
  });
});

describe('records made before ADR-0020', () => {
  it('are read as they were: no design, one measurement beside at most, the old run counts', async () => {
    const closing = await fileMeasureStore(CLOSING).readManifest();
    const strategies = await fileMeasureStore(STRATEGIES).readManifest();
    if (closing === undefined || strategies === undefined) throw new Error('no manifest');
    expect(closing).toMatchObject({ design: null, ollama: [] });
    expect(strategies).toMatchObject({ design: null, ollama: [], beside: 'closing' });
    expect(besideLabels(closing)).toEqual([]);
    expect(besideLabels(strategies)).toEqual(['closing']);
    expect(runsFor(closing, { kind: 'call', alias: 'sonnet' })).toBe(1);
    expect(runsFor(closing, { kind: 'swarm', profile: 'cheap' })).toBe(3);
    expect(runsFor(strategies, { kind: 'draft', alias: 'haiku' })).toBe(2);
    // No score of theirs names a judge, and no draft a length by the clock.
    const scores = await fileMeasureStore(STRATEGIES).listScores();
    expect(scores).toHaveLength(340);
    expect(scores.every((s) => s.judge === null)).toBe(true);
    const drafts = await fileMeasureStore(STRATEGIES).listDrafts();
    expect(drafts.every((d) => d.outcome === 'failed' || d.elapsedMs === 0)).toBe(true);
  });

  it('gives a design’s own run counts and the measurements it names', () => {
    const record: DesignRecord = {
      file: 'x.yaml',
      sha256: 'f'.repeat(64),
      beside: ['closing', 'strategies'],
      runsBy: { 'draft:local': 1 },
      maxDrawsBy: {},
      answerCaps: {},
      firstRewrites: [],
      secondJudge: null,
      versus: [],
    };
    const manifest = { runs: 2, design: record, beside: null };
    expect(besideLabels(manifest)).toEqual(['closing', 'strategies']);
    expect(runsFor(manifest, { kind: 'draft', alias: 'local' })).toBe(1);
    expect(runsFor(manifest, { kind: 'draft', alias: 'haiku-think' })).toBe(2);
    expect(runsFor(manifest, { kind: 'call', alias: 'sonnet-think' })).toBe(1);
    expect(ManifestSchema.shape.design.parse(undefined)).toBeNull();
  });
});

describe('a draw of a model that thinks', () => {
  it('is the thinking call: the call arm’s request with room on top, its thinking on record', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [answer('D1', 600, 3_600, 3_000)],
    });
    const h = harness({ w }, { thinks: ['w'] });
    const drawn = await h.pool.draft(problem, 'w', 1, 1, ALLOWANCE);
    expect(w.calls).toHaveLength(1);
    expect(w.calls[0]?.request).toMatchObject({
      system: BASELINE_SYSTEM,
      prompt: baselinePrompt(problem, WORDS),
      maxOutputTokens: ALLOWANCE + THINKING_ROOM_TOKENS,
      tags: { role: 'eval-draft' },
    });
    expect(drawn).toMatchObject({
      kind: 'draft',
      record: {
        outcome: 'answered',
        words: 600,
        wordBudget: WORDS,
        detail: {
          kind: 'call',
          maxOutputTokens: ALLOWANCE,
          thinkingRoomTokens: THINKING_ROOM_TOKENS,
          truncated: false,
          usage: { outputTokens: 3_600, reasoningTokens: 3_000 },
        },
      },
    });
    // How long the draw took by the clock, not only the kept reply's latency.
    expect(drawn.kind === 'draft' && drawn.record.elapsedMs).toBeGreaterThan(0);
    // Made once: the second arm to ask reads it.
    await h.pool.draft(problem, 'w', 1, 1, ALLOWANCE);
    expect(w.calls).toHaveLength(1);
  });

  it('is void with no text when it runs out of its room twice, and the run draws again', async () => {
    const full = ALLOWANCE + THINKING_ROOM_TOKENS;
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [
        answer('lost', 600, full, full - 100),
        answer('lost again', 600, full, full - 100),
        answer('D2', 700, 3_000, 2_000),
      ],
    });
    const h = harness({ w }, { thinks: ['w'] });
    const first = await h.pool.draft(problem, 'w', 1, 1, ALLOWANCE);
    expect(first).toMatchObject({
      kind: 'draft',
      record: { outcome: 'void', text: null, words: 0, detail: { attempts: 2 } },
    });
    expect(first.kind === 'draft' && first.record.outcome === 'void' && first.record.why).toMatch(
      /stopped on its allowance of 10700 output tokens, on the second attempt too/,
    );
    const second = await h.pool.draft(problem, 'w', 1, 2, ALLOWANCE);
    expect(second).toMatchObject({ kind: 'draft', record: { outcome: 'answered', index: 2 } });
    const start = startingDraft(await readRunDrafts(h.store, 'demo', 'w', 1));
    expect(start?.index).toBe(2);
  });

  it('of a local model that thinks is not taken for cut off because it thought', async () => {
    // Ollama counts the thinking in the output it reports: 4,000 tokens for an allowance
    // of 2,700 is an answer with its thinking, not one that hit its allowance.
    const reply = (): FakeResponse => answer('local', 600, 4_000);
    const plain = scripted('plain', null, { 'eval-draft': [reply()] });
    const thinking = scripted('thinking', null, { 'eval-draft': [reply()] });
    const h = harness({ plain, thinking }, { uncounted: { thinking: 8_192 } });
    const a = await h.pool.draft(problem, 'plain', 1, 1, ALLOWANCE);
    const b = await h.pool.draft(problem, 'thinking', 1, 1, ALLOWANCE);
    expect(a).toMatchObject({ record: { detail: { truncated: true, thinkingRoomTokens: 0 } } });
    expect(b).toMatchObject({
      record: { detail: { truncated: false, thinkingRoomTokens: 8_192 } },
    });
    // The request is the call arm's either way: the room is the adapter's, not the prompt's.
    expect(thinking.calls[0]?.request).toMatchObject({
      prompt: baselinePrompt(problem, WORDS),
      maxOutputTokens: ALLOWANCE,
    });
  });
});

describe('refine:<writer> on a model that thinks', () => {
  it('gives every call room on top of its own allowance: draft, critiques and rewrites', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [answer('D1', 600, 3_000, 2_400)],
      'eval-critique': [
        critique([finding('major', 1)], 1_500),
        critique([finding('major', 2)], 900),
      ],
      'eval-revise': [answer('R1', 650, 3_200, 2_500), answer('R2', 700, 3_300, 2_600)],
    });
    const h = harness({ w }, { thinks: ['w'] });
    const outcome = await runRefine(REFINE, h.context());
    expect(outcome).toMatchObject({ outcome: 'answered', text: text('R2', 700) });
    const asked = w.calls.map((call) => [call.request.tags.role, call.request.maxOutputTokens]);
    expect(asked).toEqual([
      ['eval-draft', ALLOWANCE + THINKING_ROOM_TOKENS],
      ['eval-critique', CRITIQUE_MAX_OUTPUT_TOKENS + THINKING_ROOM_TOKENS],
      ['eval-revise', ALLOWANCE + THINKING_ROOM_TOKENS],
      ['eval-critique', CRITIQUE_MAX_OUTPUT_TOKENS + THINKING_ROOM_TOKENS],
      ['eval-revise', ALLOWANCE + THINKING_ROOM_TOKENS],
    ]);
    if (outcome.outcome !== 'answered' || outcome.detail.kind !== 'refine') throw new Error('?');
    expect(outcome.detail).toMatchObject({ revisions: 2, stopped: 'rounds', calls: 5 });
    // The thinking of each step is on its record.
    expect(outcome.detail.rounds.map((r) => r.critique.usage.reasoningTokens)).toEqual([
      1_500, 900,
    ]);
    expect(outcome.detail.rounds.map((r) => r.revision?.usage.reasoningTokens)).toEqual([
      2_500, 2_600,
    ]);
    // The prompts are the ones a model that does not think is given.
    expect(w.calls[1]?.request.system).toBe('CRITIC SYSTEM');
    expect(w.calls[2]?.request.system).toBe('REVISER SYSTEM');
  });

  it('keeps the draft when a rewrite runs out of its room twice', async () => {
    const full = ALLOWANCE + THINKING_ROOM_TOKENS;
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [answer('D1', 600, 3_000, 2_400)],
      'eval-critique': [critique([finding('blocking', 1)], 500)],
      'eval-revise': [answer('lost', 600, full, full - 50), answer('lost', 600, full, full - 50)],
    });
    const h = harness({ w }, { thinks: ['w'] });
    const outcome = await runRefine(REFINE, h.context());
    expect(outcome).toMatchObject({
      outcome: 'answered',
      text: text('D1', 600),
      detail: { revisions: 0, stopped: 'rewrite_void' },
    });
  });

  it('gives a model that does not think no room, as before', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [answer('D1')],
      'eval-critique': [critique([finding('major', 1)]), critique([])],
      'eval-revise': [answer('R1')],
    });
    const h = harness({ w });
    await runRefine(REFINE, h.context());
    expect(w.calls.map((call) => call.request.maxOutputTokens)).toEqual([
      ALLOWANCE,
      CRITIQUE_MAX_OUTPUT_TOKENS,
      ALLOWANCE,
      CRITIQUE_MAX_OUTPUT_TOKENS,
    ]);
  });
});

/** A refinement that ends as told: how many critiques find something to fix. */
const refined = async (rewrites: 0 | 1 | 2, run = 1, store?: MeasureStore) => {
  const critiques = [
    ...Array.from({ length: rewrites }, (_, i) => critique([finding('major', i + 1)])),
    ...(rewrites < 2 ? [critique([finding('minor', 9)])] : []),
  ];
  const w = scripted('w-model', SCENARIO_PRICING, {
    'eval-draft': [answer(`D-r${String(run)}`)],
    'eval-critique': critiques,
    'eval-revise': [answer(`R1-r${String(run)}`, 650), answer(`R2-r${String(run)}`, 700)],
  });
  const h = harness({ w }, store === undefined ? {} : { store });
  const outcome = await runRefine(REFINE, h.context(run));
  const record = recorded(outcome, REFINE, run);
  await h.store.writeAnswer(record);
  return { store: h.store, record };
};

describe('rewrite1:<writer>, the first rewrite as an arm', () => {
  it('is the first rewrite when a second followed, and is scored on its own', async () => {
    const { store, record } = await refined(2);
    const first = firstRewriteAnswer({ problemId: 'demo', arm: REWRITE, run: 1 }, record);
    expect(first).toMatchObject({
      outcome: 'answered',
      arm: REWRITE,
      text: text('R1-r1', 650),
      words: 650,
      spentUsd: 0,
    });
    expect(record).toMatchObject({ text: text('R2-r1', 700) });
    expect(first === undefined ? 'none' : scoredAs(first)).toBeNull();
    expect(scoredAs(record)).toBeNull();
    // Read through the store like any other arm.
    expect(await readAnyAnswer(store, { problemId: 'demo', arm: REWRITE, run: 1 })).toEqual(first);
  });

  it('is the final answer when one rewrite was kept, and takes that answer’s scores', async () => {
    const { record } = await refined(1);
    const first = firstRewriteAnswer({ problemId: 'demo', arm: REWRITE, run: 1 }, record);
    expect(first).toMatchObject({
      outcome: 'answered',
      text: record.outcome === 'answered' ? record.text : '',
    });
    expect(first === undefined ? null : scoredAs(first)).toEqual({
      problemId: 'demo',
      arm: REFINE,
      run: 1,
    });
    // The final answer itself is judged: it is not its draft.
    expect(scoredAs(record)).toBeNull();
  });

  it('is the starting draft when nothing was rewritten, and takes the draft’s scores', async () => {
    const { record } = await refined(0);
    const first = firstRewriteAnswer({ problemId: 'demo', arm: REWRITE, run: 1 }, record);
    expect(first).toMatchObject({ outcome: 'answered', text: text('D-r1', 600) });
    const draft = { problemId: 'demo', arm: DRAFT, run: 1 };
    expect(first === undefined ? null : scoredAs(first)).toEqual(draft);
    expect(scoredAs(record)).toEqual(draft);
  });

  it('is not there while the refine answer is missing or failed, and void when that is void', () => {
    const key = { problemId: 'demo', arm: REWRITE, run: 1 };
    expect(firstRewriteAnswer(key, undefined)).toBeUndefined();
    expect(
      firstRewriteAnswer(key, {
        problemId: 'demo',
        arm: REFINE,
        run: 1,
        at: '2026-12-13T00:00:00.000Z',
        commit: null,
        spentUsd: 0,
        tries: 1,
        outcome: 'failed',
        why: 'overloaded',
      }),
    ).toBeUndefined();
    const none: MeasuredAnswer = {
      problemId: 'demo',
      arm: REFINE,
      run: 1,
      at: '2026-12-13T00:00:00.000Z',
      commit: null,
      spentUsd: 0.002,
      tries: 1,
      outcome: 'void',
      why: 'all 8 draws of the run are void: nothing to start from',
      text: null,
      words: 0,
      wordBudget: WORDS,
      detail: {
        kind: 'refine',
        drafts: [],
        rounds: [],
        revisions: 0,
        stopped: 'no_draft',
        calls: 0,
        costUsd: 0,
        elapsedMs: 0,
        prompts: {
          critic: { version: 1, sha256: 'b'.repeat(64) },
          reviser: { version: 1, sha256: 'c'.repeat(64) },
        },
      },
    };
    expect(firstRewriteAnswer(key, none)).toMatchObject({ outcome: 'void', arm: REWRITE });
  });
});

// ── The generate stage: the screen, and an arm with a cap of its own ────────────────────

const SCREEN: Arm = { kind: 'draft', alias: 'local' };

const stage = (models: Record<string, Model>, thinking: string[] = []) => {
  const store = memoryMeasureStore();
  const lines: string[] = [];
  const lookup = (alias: string): Result<Model, string> => {
    const model = models[alias];
    return model === undefined ? err(`unknown model alias "${alias}"`) : ok(model);
  };
  const deps: GenerateDeps = {
    store,
    sizingModel: createFakeBaseline(SCENARIO_PRICING),
    callModel: lookup,
    swarm: () => Promise.resolve(err('no swarm here')),
    month: null,
    commit: 'abc1234',
    now: () => NOW,
    log: (line) => lines.push(line),
    strategies: { prompts, stepModel: lookup, thinks: (alias) => thinking.includes(alias) },
  };
  const options = (overrides: Partial<GenerateOptions> = {}): GenerateOptions => ({
    sessionId: 's1',
    problems: [problem, other],
    arms: [SCREEN],
    runs: 2,
    capUsd: 5,
    runCapUsd: 0.08,
    wordBudget: WORDS,
    maxOutputTokens: ALLOWANCE,
    runsBy: { 'draft:local': 1 },
    ...overrides,
  });
  const generate = async (overrides: Partial<GenerateOptions> = {}) => {
    const result = await runGenerate(options(overrides), deps);
    if (!result.ok) throw new Error(result.error.join('; '));
    return result.value;
  };
  return { store, lines, generate };
};

/** A local model whose replies, in order, have these many words; then a full answer for ever. */
const localWriter = (lengths: number[]): FakeModel =>
  createFakeModel({
    id: 'local-model',
    pricing: null,
    script: () => {
      const count = lengths.shift() ?? 700;
      return {
        object: { paragraphs: [text('local', count)] },
        usage: { inputTokens: 400, outputTokens: 1_000 },
        latencyMs: 3_000,
      };
    },
  });

describe('a screen arm, draft:<alias> asked for by name', () => {
  it('takes one answer per problem: the first draw that is not void', async () => {
    // Problem one: a void draw (short twice), then an answer. Problem two: an answer at once.
    const local = localWriter([100, 120, 700, 800]);
    const s = stage({ local });
    const tally = await s.generate();
    expect(tally).toMatchObject({ items: 2, done: 2, failed: 0, notRun: 0, onDisk: 0 });
    // One run a problem, whatever the measurement's runs: no run 2 was drawn.
    const drafts = await s.store.listDrafts();
    expect(
      drafts.map((d) => `${d.problemId} r${String(d.run)} d${String(d.index)} ${d.outcome}`),
    ).toEqual(['demo r1 d1 void', 'demo r1 d2 answered', 'other r1 d1 answered']);
    // It has no answer record of its own: the draws are its record.
    expect(await s.store.listAnswers()).toEqual([]);
    expect(await readAnyAnswer(s.store, { problemId: 'demo', arm: SCREEN, run: 1 })).toMatchObject({
      outcome: 'answered',
      words: 700,
      detail: { kind: 'call', attempts: 1 },
    });
    expect(s.lines.join('\n')).toContain('demo/draft-local--r1: draw 2, 700 words, after 1 void');
    expect(s.lines.join('\n')).toContain('other/draft-local--r1: draw 1, 800 words');
    // The next invocation has nothing left to make.
    const again = await s.generate();
    expect(again).toMatchObject({ items: 2, done: 0, onDisk: 2 });
    expect(local.calls).toHaveLength(4);
  });

  it('is void on a problem when all eight draws are, and says so', async () => {
    const local = localWriter(Array.from({ length: 16 }, () => 50));
    const s = stage({ local });
    const tally = await s.generate({ problems: [problem] });
    expect(tally).toMatchObject({ items: 1, done: 1, failed: 0 });
    expect(await s.store.listDrafts()).toHaveLength(8);
    expect(await readAnyAnswer(s.store, { problemId: 'demo', arm: SCREEN, run: 1 })).toMatchObject({
      outcome: 'void',
      why: 'all 8 draws of the run are void',
    });
    expect(s.lines.join('\n')).toContain('demo/draft-local--r1: VOID (all 8 draws are void)');
    expect((await s.generate({ problems: [problem] })).onDisk).toBe(1);
  });

  it('fails, to be tried again, when its model cannot be reached', async () => {
    const down = createFakeModel({
      id: 'local-model',
      pricing: null,
      script: () => ({ error: { kind: 'network', message: 'ECONNREFUSED', attempts: 1 } }),
    });
    const s = stage({ local: down });
    const tally = await s.generate({ problems: [problem] });
    expect(tally).toMatchObject({ items: 1, done: 0, failed: 1 });
    expect(s.lines.join('\n')).toContain('demo/draft-local--r1: FAILED (network: ECONNREFUSED)');
    expect(
      await readAnyAnswer(s.store, { problemId: 'demo', arm: SCREEN, run: 1 }),
    ).toBeUndefined();
  });
});

describe('an arm with a cap of its own', () => {
  const THINK: Arm = { kind: 'call', alias: 'big' };

  it('is held to that cap, not the run cap, and is asked for the same words', async () => {
    // A scripted thinking call at its whole allowance is 10,700 output tokens at $5 a
    // million: more than five cents, so the eight-cent run cap covers one and not its retry.
    const big = createFakeStep(SCENARIO_PRICING);
    const s = stage({ big }, ['big']);
    const tight = await s.generate({ arms: [THINK], runCapUsd: 0.04, runsBy: {} });
    expect(tight).toMatchObject({ done: 0, notRun: 2 });
    expect(big.calls).toHaveLength(0);
    const own = await s.generate({
      arms: [THINK],
      runCapUsd: 0.04,
      runsBy: {},
      answerCaps: { 'call:big': 0.23 },
    });
    expect(own).toMatchObject({ done: 2, notRun: 0 });
    expect(big.calls[0]?.request.maxOutputTokens).toBe(ALLOWANCE + THINKING_ROOM_TOKENS);
    expect(big.calls[0]?.request.prompt).toBe(baselinePrompt(problem, WORDS));
    expect(await s.store.readAnswer({ problemId: 'demo', arm: THINK, run: 1 })).toMatchObject({
      outcome: 'answered',
      wordBudget: WORDS,
      detail: { kind: 'call', thinkingRoomTokens: THINKING_ROOM_TOKENS },
    });
  });
});

// ── Scoring what another measurement made, and a second judge ───────────────────────────

describe('scoring texts from wherever they were made', () => {
  const manifestOf = (
    label: string,
    arms: Arm[],
    design: DesignRecord | null = null,
  ): Manifest => ({
    label,
    createdAt: '2026-12-13T00:00:00.000Z',
    commit: 'abc1234',
    profile: 'cheap',
    arms,
    runs: 2,
    scoresPerAnswer: 2,
    problemIds: ['demo'],
    wordBudget: WORDS,
    runCapUsd: 0.03,
    comparisons: [],
    beside: null,
    prompts: null,
    references: {},
    design,
    ollama: [],
    models: {},
    caps: { generateUsd: null, scoreUsd: null },
    fake: true,
  });
  const record: DesignRecord = {
    file: 'x.yaml',
    sha256: 'f'.repeat(64),
    beside: ['earlier'],
    runsBy: {},
    maxDrawsBy: {},
    answerCaps: {},
    firstRewrites: [REFINE],
    secondJudge: {
      alias: 'careful',
      scores: 1,
      thinkingRoomTokens: THINKING_ROOM_TOKENS,
      arms: [DRAFT, REFINE],
      capUsd: null,
    },
    versus: [],
  };

  /** An earlier measurement with a refine arm: run 1 rewrote twice, run 2 once. */
  const earlier = async (): Promise<Measurement & { store: MeasureStore }> => {
    const store = memoryMeasureStore();
    await refined(2, 1, store);
    await refined(1, 2, store);
    return { manifest: manifestOf('earlier', [REFINE]), store };
  };
  const scoring = (store: MeasureStore, judge = createFakeJudge(SCENARIO_PRICING)) => ({
    judge,
    deps: { store, judgeModel: judge, month: null, now: () => NOW, log: () => undefined },
    options: {
      sessionId: 's2',
      problems: [problem],
      arms: [] as Arm[],
      runs: 2,
      scores: 2,
      capUsd: 5,
      judgeMaxOutputTokens: 4_096,
    },
  });

  it('finds an arm in this measurement first, then in the latest one beside it', async () => {
    const before = await earlier();
    const own: Measurement = {
      manifest: manifestOf('now', [{ kind: 'call', alias: 'big' }], record),
      store: memoryMeasureStore(),
    };
    const older: Measurement = {
      manifest: { ...manifestOf('older', [REFINE]), runs: 3 },
      store: memoryMeasureStore(),
    };
    expect(locateArm(own, [older, before], REFINE)).toMatchObject({ own: false, runs: 2 });
    expect(locateArm(own, [older, before], REFINE)?.measurement).toBe(before);
    // A first rewrite and a starting draft are where their refine arm is.
    expect(locateArm(own, [before], REWRITE)?.measurement).toBe(before);
    expect(locateArm(own, [before], DRAFT)?.measurement).toBe(before);
    expect(locateArm(own, [before], { kind: 'call', alias: 'big' })).toMatchObject({
      own: true,
      runs: 1,
    });
    expect(locateArm(own, [before], { kind: 'call', alias: 'nobody' })).toBeUndefined();
    expect(scoreTargetOf(own, [before], { kind: 'call', alias: 'nobody' })).toBeUndefined();
  });

  it('scores the first rewrites of an earlier measurement here, and never a text twice', async () => {
    const before = await earlier();
    const ownStore = memoryMeasureStore();
    const own: Measurement = { manifest: manifestOf('now', [], record), store: ownStore };
    const target = scoreTargetOf(own, [before], REWRITE);
    if (target === undefined) throw new Error('no target');
    expect(target.runs).toBe(2);
    const s = scoring(ownStore);
    const tally = await runScore({ ...s.options, targets: [target] }, s.deps);
    // Run 1's first rewrite is a text of its own: two scores. Run 2's is its final answer
    // word for word: it takes that answer's scores and is not judged.
    expect(tally).toMatchObject({ items: 2, done: 2, failed: 0 });
    const scores = await ownStore.listScores();
    expect(scores.map((x) => `${armRef(x.arm)} r${String(x.run)} s${String(x.score)}`)).toEqual([
      'rewrite1:w r1 s1',
      'rewrite1:w r1 s2',
    ]);
    expect(scores.every((x) => x.judge === null)).toBe(true);
    // The judge read the first rewrite, not the final answer.
    expect(s.judge.calls[0]?.request.prompt).toContain('R1-r1');
    expect(s.judge.calls[0]?.request.prompt).not.toContain('R2-r1');
    expect(s.judge.calls[0]?.request.tags.role).toBe('eval-judge-solo');
    // Nothing was written to the earlier measurement.
    expect(await before.store.listScores()).toEqual([]);
  });

  it('keeps a second judge’s scores in a store of their own, with its room to think', async () => {
    const before = await earlier();
    const ownStore = memoryMeasureStore();
    const own: Measurement = { manifest: manifestOf('now', [], record), store: ownStore };
    const targets = [DRAFT, REFINE].flatMap((arm) => {
      const target = scoreTargetOf(own, [before], arm);
      return target === undefined ? [] : [target];
    });
    const second = createFakeJudge(SCENARIO_PRICING, { id: 'careful-model', salt: 'second:' });
    const s = scoring(ownStore, second);
    const tally = await runScore(
      {
        ...s.options,
        scores: 1,
        judgeMaxOutputTokens: 4_096 + THINKING_ROOM_TOKENS,
        targets,
        judge: 'careful',
      },
      { ...s.deps, scores: ownStore.scoresOf('careful') },
    );
    // Two starting drafts and two final answers, once each.
    expect(tally).toMatchObject({ items: 4, done: 4 });
    expect(await ownStore.listScores()).toEqual([]);
    const kept = await ownStore.scoresOf('careful').listScores();
    expect(kept).toHaveLength(4);
    expect(kept.every((x) => x.judge === 'careful' && x.judgeModelId === 'careful-model')).toBe(
      true,
    );
    expect(second.calls.every((call) => call.request.tags.role === 'eval-judge-second')).toBe(true);
    expect(second.calls[0]?.request.maxOutputTokens).toBe(4_096 + THINKING_ROOM_TOKENS);
    // The stage is its own: a second invocation finds its scores, the first judge finds none.
    const again = await runScore(
      { ...s.options, scores: 1, judgeMaxOutputTokens: 12_096, targets, judge: 'careful' },
      { ...s.deps, scores: ownStore.scoresOf('careful') },
    );
    expect(again).toMatchObject({ done: 0, onDisk: 4 });
    expect(again.stageSpentUsd).toBeCloseTo(tally.stageSpentUsd, 9);
  });

  it('has a folder of its own on disk for each further judge', async () => {
    const dir = await tempDir();
    const store = fileMeasureStore(dir);
    const score = {
      problemId: 'demo',
      arm: DRAFT,
      run: 1,
      score: 1,
      at: '2026-12-13T00:00:00.000Z',
      judgeModelId: 'claude-sonnet-5-5',
      judge: 'sonnet-think',
      spentUsd: 0.04,
      tries: 1,
      outcome: 'scored' as const,
      percent: 75,
      scores: { coverage: { reason: 'Covers it.', score: 2 } },
      note: 'Fine.',
      usage: { ...zeroUsage(), reasoningTokens: 2_000, costUsd: 0.04 },
    };
    await store.scoresOf('sonnet-think').writeScore(score);
    expect(await readdir(join(dir, 'scores-sonnet-think', 'demo'))).toEqual([
      'draft-w--r1--s1.json',
    ]);
    expect(await store.scoresOf('sonnet-think').readScore(score)).toEqual(score);
    expect(await store.scoresOf('sonnet-think').listScores()).toEqual([score]);
    expect(await store.listScores()).toEqual([]);
    expect(await store.readScore(score)).toBeUndefined();
    const written = await readFile(
      join(dir, 'scores-sonnet-think', 'demo', 'draft-w--r1--s1.json'),
      'utf8',
    );
    expect(JSON.parse(written)).toMatchObject({ judge: 'sonnet-think', percent: 75 });
  });
});

// ── The rules added after the rehearsal (ADR-0021) ──────────────────────────────────────

describe('thinking room is for thinking', () => {
  // Text is what is left of the output when the thinking is taken off: 3,300 output tokens
  // of which 300 are thinking is 3,000 tokens of text, over the answer's 2,700.
  const long = (tag: string): FakeResponse => answer(tag, 1_400, 3_300, 300);

  it('asks once more for a draft whose own text is past the answer’s allowance, and counts it', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [long('long'), answer('D1', 600, 3_000, 2_400)],
    });
    const h = harness({ w }, { thinks: ['w'] });
    const drawn = await h.pool.draft(problem, 'w', 1, 1, ALLOWANCE);
    expect(w.calls).toHaveLength(2);
    expect(drawn).toMatchObject({
      kind: 'draft',
      record: {
        outcome: 'answered',
        text: text('D1', 600),
        detail: { attempts: 2, overlongAttempts: 1, truncated: false },
      },
    });
  });

  it('makes the draw void when it does it again, and the run draws another', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [long('long'), long('long again'), answer('D2', 600, 3_000, 2_400)],
    });
    const h = harness({ w }, { thinks: ['w'] });
    const first = await h.pool.draft(problem, 'w', 1, 1, ALLOWANCE);
    expect(first).toMatchObject({
      kind: 'draft',
      record: { outcome: 'void', text: null, detail: { attempts: 2, overlongAttempts: 2 } },
    });
    expect(first.kind === 'draft' && first.record.outcome === 'void' && first.record.why).toBe(
      "its own text is 3000 output tokens, over the answer's allowance of 2700: the room on top is for thinking, on the second attempt too",
    );
    const second = await h.pool.draft(problem, 'w', 1, 2, ALLOWANCE);
    expect(second).toMatchObject({ kind: 'draft', record: { outcome: 'answered', index: 2 } });
  });

  it('does not keep a rewrite that wrote into the room: the version before it stands, and it is not asked again', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [answer('D1', 600, 3_000, 2_400)],
      'eval-critique': [
        critique([finding('major', 1)], 1_000),
        critique([finding('major', 2)], 900),
      ],
      'eval-revise': [answer('R1', 650, 2_900, 400), long('R2 too long'), answer('never', 600)],
    });
    const h = harness({ w }, { thinks: ['w'] });
    const outcome = await runRefine(REFINE, h.context());
    // The first rewrite fits (2,500 tokens of text) and is kept; the second does not.
    expect(outcome).toMatchObject({
      outcome: 'answered',
      text: text('R1', 650),
      detail: { revisions: 1, stopped: 'rewrite_cut_off' },
    });
    expect(w.calls.map((call) => call.request.tags.role)).toEqual([
      'eval-draft',
      'eval-critique',
      'eval-revise',
      'eval-critique',
      'eval-revise',
    ]);
    if (outcome.outcome !== 'answered' || outcome.detail.kind !== 'refine') throw new Error('?');
    const last = outcome.detail.rounds[1]?.revision;
    expect(last).toMatchObject({ kept: false, truncated: true, attempts: 1 });
    // What it wrote is on record, with the tokens that say why it was not kept.
    expect(last?.text).toBe(text('R2 too long', 1_400));
    expect(last?.usage).toMatchObject({ outputTokens: 3_300, reasoningTokens: 300 });
    // Its first rewrite is then its final answer, and takes that answer's scores.
    const first = firstRewriteAnswer(
      { problemId: 'demo', arm: REWRITE, run: 1 },
      recorded(outcome, REFINE),
    );
    expect(first === undefined ? null : scoredAs(first)).toEqual({
      problemId: 'demo',
      arm: REFINE,
      run: 1,
    });
  });

  it('leaves a critique alone: it is not an answer, and its findings are kept', async () => {
    const w = scripted('w-model', SCENARIO_PRICING, {
      'eval-draft': [answer('D1', 600, 3_000, 2_400)],
      // 2,600 output tokens of which 100 are thinking: more text than a critique's 2,000.
      'eval-critique': [
        {
          object: { findings: [finding('major', 1)] },
          usage: { inputTokens: 800, outputTokens: 2_600, reasoningTokens: 100 },
        },
        critique([]),
      ],
      'eval-revise': [answer('R1', 650, 2_900, 400)],
    });
    const h = harness({ w }, { thinks: ['w'] });
    const outcome = await runRefine(REFINE, h.context());
    expect(outcome).toMatchObject({
      outcome: 'answered',
      text: text('R1', 650),
      detail: { revisions: 1, stopped: 'clean' },
    });
  });
});

describe('a screen arm after the rehearsal', () => {
  /** A local model that thinks and spends its whole allowance doing so: no paragraph is written. */
  const ranOut = (): FakeResponse => ({
    object: { paragraphs: [42] },
    usage: { inputTokens: 400, outputTokens: ALLOWANCE + 8_192 },
  });

  it('has a void draw, not a failed one, when its model spent the whole allowance thinking', async () => {
    const thinking = scripted('thinking', null, {
      'eval-draft': [ranOut(), answer('local', 700, 6_000)],
    });
    const h = harness({ thinking }, { uncounted: { thinking: 8_192 } });
    const first = await h.pool.draft(problem, 'thinking', 1, 1, ALLOWANCE);
    expect(first).toMatchObject({
      kind: 'draft',
      record: {
        outcome: 'void',
        text: null,
        words: 0,
        why: 'it spent its whole allowance of 10892 output tokens, thinking included, and wrote no paragraph',
        detail: { attempts: 1, truncated: true, thinkingRoomTokens: 8_192 },
      },
    });
    // It was not asked a second time inside the draw: the next draw is the second chance.
    expect(thinking.calls).toHaveLength(1);
    expect(await h.pool.draft(problem, 'thinking', 1, 2, ALLOWANCE)).toMatchObject({
      kind: 'draft',
      record: { outcome: 'answered', index: 2, words: 700 },
    });
    expect(startingDraft(await readRunDrafts(h.store, 'demo', 'thinking', 1), 3)?.index).toBe(2);
  });

  it('still fails, to be tried again, when a model that does not think writes no paragraph', async () => {
    const plain = scripted('plain', null, {
      'eval-draft': [
        { object: { paragraphs: [42] }, usage: { inputTokens: 400, outputTokens: ALLOWANCE } },
      ],
    });
    const h = harness({ plain });
    expect(await h.pool.draft(problem, 'plain', 1, 1, ALLOWANCE)).toMatchObject({
      kind: 'failed',
      why: 'truncated: the answer used its whole allowance of 2700 output tokens and not one paragraph was finished',
    });
  });

  it('draws three times at most where its design says so, and is void on the problem after that', async () => {
    const local = localWriter(Array.from({ length: 16 }, () => 50));
    const s = stage({ local });
    const options = { problems: [problem], maxDrawsBy: { 'draft:local': 3 } };
    const tally = await s.generate(options);
    expect(tally).toMatchObject({ items: 1, done: 1, failed: 0 });
    // Three draws, each the call with its one retry: six calls, and no fourth draw.
    expect(await s.store.listDrafts()).toHaveLength(3);
    expect(local.calls).toHaveLength(6);
    expect(s.lines.join('\n')).toContain('demo/draft-local--r1: VOID (all 3 draws are void)');
    const key = { problemId: 'demo', arm: SCREEN, run: 1 };
    expect(await readAnyAnswer(s.store, key, 3)).toMatchObject({
      outcome: 'void',
      why: 'all 3 draws of the run are void',
    });
    // Read with the pool's own limit of eight it would still be waiting for a fourth draw.
    expect(await readAnyAnswer(s.store, key)).toBeUndefined();
    // The next invocation knows the answer is void and draws no more.
    expect(await s.generate(options)).toMatchObject({ done: 0, onDisk: 1 });
    expect(local.calls).toHaveLength(6);
  });

  it('is read with its own limit by whatever scores it', async () => {
    const local = localWriter(Array.from({ length: 6 }, () => 50));
    const s = stage({ local });
    await s.generate({ problems: [problem], maxDrawsBy: { 'draft:local': 3 } });
    const record: DesignRecord = {
      file: 'x.yaml',
      sha256: 'f'.repeat(64),
      beside: [],
      runsBy: { 'draft:local': 1 },
      maxDrawsBy: { 'draft:local': 3 },
      answerCaps: {},
      firstRewrites: [],
      secondJudge: null,
      versus: [],
    };
    const own: Measurement = {
      manifest: ManifestSchema.parse({
        label: 'now',
        createdAt: '2026-12-14T00:00:00.000Z',
        commit: null,
        profile: 'cheap',
        arms: [SCREEN],
        runs: 2,
        scoresPerAnswer: 2,
        problemIds: ['demo'],
        wordBudget: WORDS,
        runCapUsd: 0.03,
        comparisons: [],
        design: record,
        models: {},
        caps: { generateUsd: null, scoreUsd: null },
        fake: true,
      }),
      store: s.store,
    };
    const target = scoreTargetOf(own, [], SCREEN);
    expect(target?.runs).toBe(1);
    expect(await target?.read({ problemId: 'demo', arm: SCREEN, run: 1 })).toMatchObject({
      outcome: 'void',
      why: 'all 3 draws of the run are void',
    });
  });

  it('takes its limit of draws from the design file, within the pool’s own', () => {
    const yaml = 'profile: cheap\nruns: 2\narms: [refine:w, draft:local, draft:other]\n';
    const three = parseDesign(`${yaml}screenDraws: 3\n`, 'x.yaml');
    expect(three.ok && three.value.record.maxDrawsBy).toEqual({
      'draft:local': 3,
      'draft:other': 3,
    });
    // A design that does not say leaves the pool's eight, and a record made before has none.
    const unsaid = parseDesign(yaml, 'x.yaml');
    expect(unsaid.ok && unsaid.value.record.maxDrawsBy).toEqual({});
    expect(parseDesign(`${yaml}screenDraws: 9\n`, 'x.yaml').ok).toBe(false);
    expect(parseDesign(`${yaml}screenDraws: 0\n`, 'x.yaml').ok).toBe(false);
  });
});

describe('what the Ollama server said', () => {
  it('is the digest behind each alias’s tag, and the aliases it does not list', () => {
    const listing = {
      version: '0.40.16',
      models: [
        {
          name: 'qwen3.6:35b-mlx',
          digest: 'e92a3e94bbca',
          sizeBytes: 23_600_000_000,
          parameterSize: null,
          quantization: 'nvfp4',
          format: 'safetensors',
        },
        {
          name: 'llama3.3:70b',
          digest: 'a6eb4748fd29',
          sizeBytes: 42_500_000_000,
          parameterSize: '70.6B',
          quantization: 'Q4_K_M',
          format: 'gguf',
        },
      ],
    };
    const seen = ollamaSighting(
      listing,
      [
        { alias: 'local-fast-think', model: 'qwen3.6:35b-mlx' },
        { alias: 'llama3.3-70b', model: 'llama3.3:70b' },
        { alias: 'qwen3.8-27b', model: 'qwen3.8:27b' },
      ],
      '2026-12-13T10:00:00.000Z',
    );
    expect(seen).toEqual({
      at: '2026-12-13T10:00:00.000Z',
      version: '0.40.16',
      models: {
        'local-fast-think': {
          model: 'qwen3.6:35b-mlx',
          digest: 'e92a3e94bbca',
          sizeBytes: 23_600_000_000,
          parameterSize: null,
          quantization: 'nvfp4',
          format: 'safetensors',
        },
        'llama3.3-70b': {
          model: 'llama3.3:70b',
          digest: 'a6eb4748fd29',
          sizeBytes: 42_500_000_000,
          parameterSize: '70.6B',
          quantization: 'Q4_K_M',
          format: 'gguf',
        },
      },
      missing: [{ alias: 'qwen3.8-27b', model: 'qwen3.8:27b' }],
    });
  });

  it('is on record once per change of the server, not once per look at it', () => {
    const model = (digest: string) => ({
      model: 'tag',
      digest,
      sizeBytes: null,
      parameterSize: null,
      quantization: null,
      format: null,
    });
    const first = {
      at: '2026-12-13T11:00:00.000Z',
      version: '0.40.16',
      models: { a: model('d1') },
      missing: [],
    };
    // The same server, asked about another model: the entry grows, and keeps its time.
    const more = { ...first, at: '2026-12-13T12:00:00.000Z', models: { b: model('d2') } };
    expect(sightingChanged(first, more)).toBe(false);
    expect(recordSighting([first], more)).toEqual([
      { ...first, models: { a: model('d1'), b: model('d2') } },
    ]);
    // The same again changes nothing.
    expect(recordSighting([first], { ...first, at: '2026-12-13T13:00:00.000Z' })).toEqual([first]);
    // Another version, or another digest behind a tag, is a second entry.
    const updated = { ...first, at: '2026-12-14T07:00:00.000Z', version: '0.40.22' };
    expect(sightingChanged(first, updated)).toBe(true);
    expect(recordSighting([first], updated)).toEqual([first, updated]);
    const rebuilt = { ...first, at: '2026-12-14T07:00:00.000Z', models: { a: model('d9') } };
    expect(sightingChanged(first, rebuilt)).toBe(true);
    expect(recordSighting([first], rebuilt)).toHaveLength(2);
    // So is a model that was listed and is gone, or was missing and has come.
    const gone = { ...first, models: {}, missing: [{ alias: 'a', model: 'tag' }] };
    expect(sightingChanged(first, gone)).toBe(true);
    expect(sightingChanged(gone, first)).toBe(true);
    expect(recordSighting([], first)).toEqual([first]);
  });
});
