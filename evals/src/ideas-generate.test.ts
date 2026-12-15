import { createFakeModel, type FakeModel, type FakeResponse, type ModelRequest } from '@team/core';
import { SCENARIO_PRICING } from '@team/core/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { IdeasDesign } from './ideas-design';
import {
  ideasCallSchema,
  ideasPrompt,
  runIdeasGenerate,
  salvageIdeas,
  type GenerateDeps,
} from './ideas-generate';
import type { IdeaProblem } from './ideas-problems';
import type { IdeaPrompts } from './ideas-prompts';
import { memoryIdeasStore, type DrawRecord, type Idea, type IdeasStore } from './ideas-store';

// The first stage of a measurement of idea pools (ADR-0022), on scripted models: what an
// answer is asked with, and what becomes of a reply that has too few ideas, too many, fails
// the schema, is cut off, or never arrives.

const DESIGN: IdeasDesign = {
  sets: ['development'],
  team: ['a', 'b'],
  yardsticks: [],
  briefs: ['pragmatist', 'contrarian'],
  ideasPerAnswer: 2,
  plainAnswers: 2,
  tokensPerIdea: 200,
  maxDraws: 3,
  thinkingRoomTokens: 8_000,
  temperature: 1,
  embedder: 'e',
  rater: { alias: 'r', batchSize: 4, maxOutputTokens: 600, thinkingRoomTokens: 0 },
  pairs: { perProblem: 4, closest: 40, maxOutputTokens: 600 },
  sameIdeaDistance: 0.2,
  goodRating: 2,
  seed: 7,
};

const prompt = (text: string) => ({ version: 1, sha256: 'a'.repeat(64), text });
const PROMPTS: IdeaPrompts = {
  generator: prompt('# Giving ideas\n\nGive the ideas asked for.'),
  briefs: {
    pragmatist: prompt('Think as the person who has to carry it out.'),
    contrarian: prompt('Assume the obvious answers have been tried.'),
  },
  rater: prompt('# Rating ideas'),
  sameIdea: prompt('# The same idea?'),
};

const PROBLEMS: IdeaProblem[] = [
  {
    id: 'bread',
    title: 'Bread',
    field: 'product',
    set: 'development',
    statement: 'What could the bakery do?',
  },
  {
    id: 'choir',
    title: 'Choir',
    field: 'arts',
    set: 'development',
    statement: 'What could the concert be?',
  },
];

const ideas = (count: number, tag = 'idea'): Idea[] =>
  Array.from({ length: count }, (_, i) => ({
    title: `${tag} ${String(i + 1)}`,
    description: 'What would be done, and why it would help.',
  }));

const asked = (request: ModelRequest<unknown>): number =>
  Number(/Give exactly (\d+) ideas\./.exec(request.prompt)?.[1] ?? '0');

/** A model that gives what it is asked for, unless `script` says otherwise for a call. */
const model = (
  script: (request: ModelRequest<unknown>, call: number) => FakeResponse | undefined = () =>
    undefined,
  options: { priced?: boolean } = {},
): FakeModel =>
  createFakeModel({
    id: 'scripted',
    pricing: options.priced === true ? SCENARIO_PRICING : null,
    script: (request, call) =>
      script(request, call) ?? {
        object: { ideas: ideas(asked(request)) },
        usage: { inputTokens: 100, outputTokens: 60 },
      },
  });

const run = async (
  fake: FakeModel,
  store: IdeasStore = memoryIdeasStore(),
  overrides: Partial<GenerateDeps> & {
    aliases?: string[];
    capUsd?: number;
    problems?: IdeaProblem[];
  } = {},
) => {
  const lines: string[] = [];
  const { aliases, capUsd, problems, ...deps } = overrides;
  const tally = await runIdeasGenerate(
    {
      sessionId: 's1',
      problems: problems ?? PROBLEMS,
      design: DESIGN,
      aliases: aliases ?? ['a'],
      capUsd: capUsd ?? 1,
    },
    {
      store,
      prompts: PROMPTS,
      model: () => ({ ok: true, value: fake }),
      thinks: () => false,
      month: null,
      commit: 'abc1234',
      now: () => 1_000,
      log: (line) => lines.push(line),
      ...deps,
    },
  );
  return { tally, lines, store, draws: await store.listDraws() };
};

const outcomes = (draws: readonly DrawRecord[], slot: string, problemId = 'bread'): string[] =>
  draws
    .filter((d) => d.slot === slot && d.problemId === problemId)
    .sort((x, y) => x.index - y.index)
    .map((d) => d.outcome);

describe('ideasPrompt', () => {
  const problem = { statement: 'What could the bakery do?' };

  it('asks a plain answer with the problem and the count, and nothing else', () => {
    const request = ideasPrompt(problem, { count: 8, brief: null }, PROMPTS);
    expect(request).toEqual({
      ok: true,
      value: {
        system: '# Giving ideas\n\nGive the ideas asked for.',
        prompt: '# Problem\n\nWhat could the bakery do?\n\nGive exactly 8 ideas.',
      },
    });
  });

  it('adds the brief to a briefed answer, and nothing but the brief', () => {
    const plain = ideasPrompt(problem, { count: 8, brief: null }, PROMPTS);
    const briefed = ideasPrompt(problem, { count: 8, brief: 'contrarian' }, PROMPTS);
    if (!plain.ok || !briefed.ok) throw new Error('no prompt');
    expect(briefed.value.system).toBe(plain.value.system);
    expect(briefed.value.prompt).toBe(
      '# Problem\n\nWhat could the bakery do?\n\n# Your brief\n\nAssume the obvious answers have been tried.\n\nGive exactly 8 ideas.',
    );
    expect(
      briefed.value.prompt.replace(
        '# Your brief\n\nAssume the obvious answers have been tried.\n\n',
        '',
      ),
    ).toBe(plain.value.prompt);
    // The list is the plain prompt with another number.
    const list = ideasPrompt(problem, { count: 32, brief: null }, PROMPTS);
    expect(list.ok && list.value.prompt).toBe(
      plain.value.prompt.replace('exactly 8 ideas', 'exactly 32 ideas'),
    );
  });

  it('refuses a brief it has no prompt for', () => {
    expect(ideasPrompt(problem, { count: 8, brief: 'optimist' }, PROMPTS)).toEqual({
      ok: false,
      error: 'no prompt for the brief "optimist"',
    });
  });
});

describe('salvageIdeas', () => {
  const one = '{"title":"Sell crumbs","description":"Dry it, grind it."}';
  const two = '{"description":"A brace } and a quote \\" inside.","title":"Odd {text}"}';

  it('takes every finished idea of a reply that stopped mid-list', () => {
    const raw = `{\n  "ideas": [\n    ${one},\n    ${two},\n    {"title":"Unfinished","descr`;
    expect(salvageIdeas(raw)).toEqual([
      { title: 'Sell crumbs', description: 'Dry it, grind it.' },
      { title: 'Odd {text}', description: 'A brace } and a quote " inside.' },
    ]);
  });

  it('reads a list that closed, and leaves out what is not an idea', () => {
    expect(
      salvageIdeas(
        `{"ideas":[${one},{"title":"No description"},${two}],"note":[{"title":"x","description":"y"}]}`,
      ),
    ).toHaveLength(2);
  });

  it('finds nothing in a reply with no list', () => {
    expect(salvageIdeas('')).toEqual([]);
    expect(salvageIdeas('{"ideas": "cut')).toEqual([]);
    expect(salvageIdeas('I could not')).toEqual([]);
  });
});

describe('runIdeasGenerate', () => {
  it('makes every answer a model owes on every problem, each with its own allowance', async () => {
    const fake = model();
    const { tally, draws } = await run(fake, memoryIdeasStore(), { aliases: ['a', 'b'] });
    // Two plain, two briefed and the list, for two models on two problems.
    expect(tally).toMatchObject({
      items: 20,
      done: 20,
      onDisk: 0,
      failed: 0,
      notRun: 0,
      stopped: null,
    });
    expect(draws).toHaveLength(20);
    expect(draws.every((d) => d.outcome === 'answered' && d.index === 1)).toBe(true);
    const list = draws.find((d) => d.slot === 'list');
    expect(list).toMatchObject({ asked: 4, maxOutputTokens: 800, thinkingRoomTokens: 0, tries: 1 });
    expect(list?.outcome === 'answered' && list.ideas).toHaveLength(4);
    expect(draws.find((d) => d.slot === 'plain-1')).toMatchObject({
      asked: 2,
      maxOutputTokens: 400,
    });
    // The model is asked for exactly the answer's allowance, one model after the other.
    expect(fake.calls.map((c) => c.request.maxOutputTokens)).toEqual(
      Array.from({ length: 4 }, () => [400, 400, 400, 400, 800]).flat(),
    );
    expect(fake.calls[0]?.request.tags).toEqual({ role: 'eval-ideas', runId: 'eval:s1', round: 0 });
    expect(fake.calls[2]?.request.prompt).toContain('# Your brief\n\nThink as the person');
  });

  it('draws a slot again when an answer has too few ideas, and keeps every draw', async () => {
    const { tally, draws, lines } = await run(
      model((_request, call) =>
        call === 0
          ? { object: { ideas: ideas(1) }, usage: { inputTokens: 100, outputTokens: 30 } }
          : undefined,
      ),
      memoryIdeasStore(),
      { problems: PROBLEMS.slice(0, 1) },
    );
    expect(outcomes(draws, 'plain-1')).toEqual(['void', 'answered']);
    const first = draws.find((d) => d.slot === 'plain-1' && d.index === 1);
    expect(first).toMatchObject({ outcome: 'void', why: '1 ideas of the 2 asked for' });
    expect(first?.outcome === 'void' && first.ideas).toHaveLength(1);
    expect(tally).toMatchObject({ items: 5, done: 5 });
    expect(lines[0]).toContain('VOID (1 ideas of the 2 asked for); drawing again');
  });

  it('leaves a slot void after three void draws, and draws no fourth', async () => {
    const fake = model((request) =>
      request.prompt.includes('# Your brief\n\nAssume')
        ? { object: { ideas: [] }, usage: { inputTokens: 100, outputTokens: 5 } }
        : undefined,
    );
    const { tally, draws, lines } = await run(fake, memoryIdeasStore(), {
      problems: PROBLEMS.slice(0, 1),
    });
    expect(outcomes(draws, 'brief-contrarian')).toEqual(['void', 'void', 'void']);
    expect(fake.calls).toHaveLength(4 + 3);
    expect(tally).toMatchObject({ items: 5, done: 5, failed: 0 });
    expect(
      lines.some((line) => line.includes('draw 3: VOID') && line.includes('the slot is void')),
    ).toBe(true);
    // The next invocation has nothing to do for it.
    const again = await run(fake, (await run(fake)).store);
    expect(again.tally.done).toBe(0);
  });

  it('keeps the first ideas of an answer with too many, and says how many it left', async () => {
    const { draws } = await run(
      model((_request, call) =>
        call === 0
          ? { object: { ideas: ideas(5, 'extra') }, usage: { inputTokens: 100, outputTokens: 90 } }
          : undefined,
      ),
    );
    const first = draws.find((d) => d.problemId === 'bread' && d.slot === 'plain-1');
    expect(first).toMatchObject({ outcome: 'answered', extra: 3 });
    expect(first?.outcome === 'answered' && first.ideas.map((idea) => idea.title)).toEqual([
      'extra 1',
      'extra 2',
    ]);
  });

  it('does not count an idea with a blank title or description', async () => {
    const { draws } = await run(
      model((_request, call) =>
        call === 0
          ? {
              object: { ideas: [{ title: '  ', description: 'x' }, ...ideas(1)] },
              usage: { inputTokens: 100, outputTokens: 30 },
            }
          : undefined,
      ),
    );
    expect(outcomes(draws, 'plain-1')).toEqual(['void', 'answered']);
  });

  it('counts a reply that fails the schema, or is cut off, as a void draw that was paid for', async () => {
    const fake = model(
      (_request, call) =>
        call === 0
          ? {
              object: { ideas: [{ title: 'no description' }] },
              usage: { inputTokens: 100, outputTokens: 50 },
            }
          : call === 1
            ? { object: { ideas: 'cut' }, usage: { inputTokens: 100, outputTokens: 400 } }
            : undefined,
      { priced: true },
    );
    const { draws, tally } = await run(fake);
    expect(outcomes(draws, 'plain-1')).toEqual(['void', 'void', 'answered']);
    const [schema, cut] = draws.filter((d) => d.problemId === 'bread' && d.slot === 'plain-1');
    expect(schema?.outcome === 'void' && schema.why).toContain('it failed the schema');
    expect(cut?.outcome === 'void' && cut.why).toBe(
      'it was cut off at its allowance of 400 output tokens with 0 ideas of the 2 asked for finished',
    );
    expect(schema?.spentUsd).toBeGreaterThan(0);
    expect(tally.spentUsd).toBeCloseTo(draws.reduce((sum, d) => sum + d.spentUsd, 0));
  });

  it('tells the model where the list ends, without holding a reply to it (ADR-0023)', async () => {
    const fake = model();
    await run(fake, memoryIdeasStore(), { problems: PROBLEMS.slice(0, 1) });
    const maximum = (call: number): unknown =>
      (
        z.toJSONSchema(fake.calls[call]?.request.schema ?? z.unknown()) as {
          properties?: { ideas?: { maxItems?: number; minItems?: number } };
        }
      ).properties?.ideas;
    // An answer of two ideas, and the list of four: a maximum, and no minimum.
    expect(maximum(0)).toMatchObject({ type: 'array', maxItems: 2 });
    expect(maximum(4)).toMatchObject({ type: 'array', maxItems: 4 });
    expect(maximum(0)).not.toHaveProperty('minItems');
    // A reply past the maximum is still read: it is cut to the first ideas in code.
    expect(ideasCallSchema(2).safeParse({ ideas: ideas(5) }).success).toBe(true);
    expect(ideasCallSchema(2)).toBe(ideasCallSchema(2));
  });

  it('keeps the first ideas of a list that ran on until it was cut off (ADR-0023)', async () => {
    // Five finished ideas and a sixth it was still writing, at the whole allowance.
    const runaway = (finished: number) => ({
      object: { ideas: [...ideas(finished, 'ran on'), { title: 'unfinished' }] },
      usage: { inputTokens: 100, outputTokens: 400 },
    });
    const { draws, lines } = await run(
      model((_request, call) => (call === 0 ? runaway(5) : call === 1 ? runaway(1) : undefined)),
      memoryIdeasStore(),
      { problems: PROBLEMS.slice(0, 1) },
    );
    // The first answer is kept, cut to the two asked for; nothing is drawn again for it.
    expect(outcomes(draws, 'plain-1')).toEqual(['answered']);
    const kept = draws.find((d) => d.slot === 'plain-1');
    expect(kept).toMatchObject({ outcome: 'answered', extra: 3, cutOff: true });
    expect(kept?.outcome === 'answered' && kept.ideas.map((idea) => idea.title)).toEqual([
      'ran on 1',
      'ran on 2',
    ]);
    expect(lines[0]).toContain('2 ideas (3 more not kept; cut off at its allowance)');
    // One finished idea of two is not an answer: void, with what it finished on record.
    expect(outcomes(draws, 'plain-2')).toEqual(['void', 'answered']);
    const short = draws.find((d) => d.slot === 'plain-2' && d.index === 1);
    expect(short?.outcome === 'void' && short.why).toBe(
      'it was cut off at its allowance of 400 output tokens with 1 ideas of the 2 asked for finished',
    );
    expect(short?.outcome === 'void' && short.ideas).toHaveLength(1);
  });

  it('does not keep the ideas of a thinking model that ran out of its room', async () => {
    const { draws } = await run(
      model((_request, call) =>
        call === 0
          ? {
              object: { ideas: [...ideas(5), { title: 'unfinished' }] },
              usage: { inputTokens: 100, outputTokens: 8_400, reasoningTokens: 7_000 },
            }
          : {
              object: { ideas: ideas(asked(_request)) },
              usage: { inputTokens: 100, outputTokens: 300, reasoningTokens: 100 },
            },
      ),
      memoryIdeasStore(),
      { thinks: () => true, problems: PROBLEMS.slice(0, 1) },
    );
    expect(outcomes(draws, 'plain-1')).toEqual(['void', 'answered']);
    const first = draws.find((d) => d.slot === 'plain-1' && d.index === 1);
    expect(first?.outcome === 'void' && first.why).toBe(
      'it was cut off at its allowance of 8400 output tokens',
    );
  });

  it('records a provider failure as failed, and tries that draw again the next time', async () => {
    const store = memoryIdeasStore();
    let down = true;
    const fake = model((_request, call) =>
      down && call === 1
        ? { error: { kind: 'network', message: 'socket hang up', attempts: 1 } }
        : undefined,
    );
    const first = await run(fake, store, { problems: PROBLEMS.slice(0, 1) });
    expect(first.tally).toMatchObject({ done: 4, failed: 1 });
    expect(outcomes(first.draws, 'plain-2')).toEqual(['failed']);
    expect(first.draws.find((d) => d.slot === 'plain-2')).toMatchObject({
      why: 'network: socket hang up',
      tries: 1,
    });
    down = false;
    const second = await run(fake, store, { problems: PROBLEMS.slice(0, 1) });
    expect(second.tally).toMatchObject({ items: 5, onDisk: 4, done: 1, failed: 0 });
    expect(outcomes(second.draws, 'plain-2')).toEqual(['answered']);
    expect(second.draws.find((d) => d.slot === 'plain-2')).toMatchObject({ index: 1, tries: 2 });
  });

  it('leaves a model after three failed draws in a row, and goes on to the next', async () => {
    const fake = model((request) =>
      request.prompt.includes('bakery')
        ? { error: { kind: 'network', message: 'down', attempts: 1 } }
        : undefined,
    );
    const { tally, lines } = await run(fake, memoryIdeasStore(), { aliases: ['a', 'b'] });
    // Three of a's answers on the first problem fail; the rest of a is left; b fails three too.
    expect(tally).toMatchObject({ items: 20, failed: 6, notRun: 14, done: 0 });
    expect(lines.filter((line) => line.includes('left for the next invocation'))).toHaveLength(2);
    expect(fake.calls).toHaveLength(6);
  });

  it('gives a model that thinks room on top, and holds its text to the answer’s allowance', async () => {
    const fake = model((request, call) =>
      call === 0
        ? {
            object: { ideas: ideas(2) },
            // 900 tokens of text for an allowance of 400: written into the room.
            usage: { inputTokens: 100, outputTokens: 1_000, reasoningTokens: 100 },
          }
        : {
            object: { ideas: ideas(asked(request)) },
            usage: { inputTokens: 100, outputTokens: 1_200, reasoningTokens: 1_000 },
          },
    );
    const { draws } = await run(fake, memoryIdeasStore(), {
      thinks: () => true,
      problems: PROBLEMS.slice(0, 1),
    });
    expect(fake.calls[0]?.request.maxOutputTokens).toBe(8_400);
    expect(outcomes(draws, 'plain-1')).toEqual(['void', 'answered']);
    const [overlong, kept] = draws.filter((d) => d.slot === 'plain-1');
    expect(overlong?.outcome === 'void' && overlong.why).toBe(
      "its own text is 900 output tokens, over the answer's allowance of 400: the room on top is for thinking",
    );
    expect(kept).toMatchObject({ thinkingRoomTokens: 8_000, maxOutputTokens: 400 });
    expect(kept?.usage.reasoningTokens).toBe(1_000);
  });

  it('makes a paid call only when the cap covers it whole, across invocations', async () => {
    const store = memoryIdeasStore();
    const fake = model(() => undefined, { priced: true });
    // One answer of two ideas reserves about $0.0021 at its whole allowance and costs $0.0004:
    // after the first, what is left of $0.0024 no longer covers one whole.
    const first = await run(fake, store, { capUsd: 0.0024 });
    expect(first.tally.done).toBe(1);
    expect(first.tally.notRun).toBe(9);
    expect(first.tally.stopped).toContain('stage cap');
    expect(first.lines.at(-1)).toContain('not run (stage cap');
    expect(fake.calls).toHaveLength(1);
    // What the first invocation spent counts against the second's cap.
    const second = await run(fake, store, { capUsd: 0.0024 });
    expect(second.tally).toMatchObject({ onDisk: 1, done: 0 });
    expect(second.tally.stageSpentUsd).toBeCloseTo(first.tally.spentUsd);
    expect(fake.calls).toHaveLength(1);
    // A free model is not held by the cap.
    const free = await run(model(), memoryIdeasStore(), { capUsd: 0 });
    expect(free.tally.done).toBe(10);
  });

  it('stops paid calls when the month is spent or the provider refuses the account', async () => {
    const spent = await run(
      model(() => undefined, { priced: true }),
      memoryIdeasStore(),
      {
        month: { spentUsd: () => Promise.resolve(20), limitUsd: 20 },
      },
    );
    expect(spent.tally).toMatchObject({ done: 0, notRun: 10 });
    expect(spent.tally.stopped).toBe('monthly_budget: $20.0000 of $20.00 spent');
    const fake = model(() => ({ error: { kind: 'billing', message: 'credit balance too low' } }), {
      priced: true,
    });
    const refused = await run(fake, memoryIdeasStore());
    expect(refused.tally).toMatchObject({ failed: 1, stopped: 'billing' });
    expect(fake.calls).toHaveLength(1);
  });

  it('asks the host to prepare a model once, and leaves out one it gives a reason against', async () => {
    const prepared: string[] = [];
    const fake = model();
    const { tally, lines, store } = await run(fake, memoryIdeasStore(), {
      aliases: ['a', 'b'],
      prepare: (alias) => {
        prepared.push(alias);
        return Promise.resolve(alias === 'a' ? 'it thinks when told not to' : null);
      },
    });
    expect(prepared).toEqual(['a', 'b']);
    expect(tally).toMatchObject({ done: 10, notRun: 10 });
    expect(lines[0]).toBe('   a: left out of this invocation (it thinks when told not to)');
    // A model with nothing left to make is not prepared at all.
    prepared.length = 0;
    await run(fake, store, {
      aliases: ['b'],
      prepare: (alias) => Promise.resolve(prepared.push(alias) > 0 ? null : null),
    });
    expect(prepared).toEqual([]);
  });

  it('fails a draw whose model cannot be built, without a call', async () => {
    const { tally, draws } = await run(model(), memoryIdeasStore(), {
      model: () => ({ ok: false, error: 'no API key is set' }),
      problems: PROBLEMS.slice(0, 1),
    });
    expect(tally.failed).toBe(3);
    expect(draws[0]).toMatchObject({ outcome: 'failed', why: 'no API key is set' });
  });
});
