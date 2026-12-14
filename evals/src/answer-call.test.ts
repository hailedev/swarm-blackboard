import { createFakeModel, lengthInstruction, type FakeResponse } from '@team/core';
import { SCENARIO_PRICING } from '@team/core/testing';
import { describe, expect, it } from 'vitest';

import { answerPrompt, askForAnswer, askOnceMore, type AnswerRequest } from './answer-call';
import { BASELINE_SYSTEM, baselinePrompt } from './baseline';
import { problemText, type Problem } from './problems';

const problem: Problem = {
  id: 'demo',
  title: 'Demo',
  domain: 'test',
  constraints: ['c1'],
  successCriteria: ['s1'],
  rubric: [{ id: 'a', weight: 1, criterion: 'A', scale: 's' }],
  statement: 'Do the thing.',
};

const tags = { role: 'eval-merge', runId: 'eval:p1', round: 0 };

/** A reply of `words` words in two paragraphs, billed for `outputTokens`. */
/** A reply of `words` words; `thinking` of its output tokens are thinking, the rest its text. */
const reply = (words: number, outputTokens = 300, thinking = 0): FakeResponse => ({
  object: {
    paragraphs: [
      Array.from({ length: Math.ceil(words / 2) }, () => 'word').join(' '),
      Array.from({ length: Math.floor(words / 2) }, () => 'more').join(' '),
    ],
  },
  usage: { inputTokens: 500, outputTokens, reasoningTokens: thinking },
  latencyMs: 1_000,
});

/** What one such reply costs at SCENARIO_PRICING: 500 in at $1, 300 out at $5, per million. */
const REPLY_COST = 0.002;

const request = (
  script: readonly FakeResponse[],
  over: Partial<Omit<AnswerRequest, 'model'>> = {},
) => {
  const model = createFakeModel({ id: 'fake-writer', pricing: SCENARIO_PRICING, script });
  const asked: AnswerRequest = {
    model,
    system: 'Write the answer.',
    body: problemText(problem),
    wordBudget: 100,
    maxOutputTokens: 300,
    thinkingRoomTokens: 0,
    capUsd: 0.03,
    ...over,
  };
  return { model, asked };
};

describe('answerPrompt', () => {
  it('is the call arm’s prompt, word for word, when the body is the problem', () => {
    expect(answerPrompt(problemText(problem), 900)).toBe(baselinePrompt(problem, 900));
    expect(answerPrompt('Anything.', 900).endsWith(`\n\n${lengthInstruction(900)}`)).toBe(true);
  });
});

describe('askForAnswer', () => {
  it('keeps a reply of at least half its word budget, in one call', async () => {
    const { model, asked } = request([reply(60, 200)]);
    const answer = await askForAnswer(asked, tags);
    expect(answer).toMatchObject({ outcome: 'answered', calls: 1, latencyMs: 1_000 });
    expect(answer.outcome === 'answered' && answer.reply).toMatchObject({
      words: 60,
      modelId: 'fake-writer',
      truncated: false,
    });
    expect(answer.costUsd).toBeCloseTo(0.0015, 10);
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0]?.request).toMatchObject({
      system: 'Write the answer.',
      prompt: answerPrompt(problemText(problem), 100),
      maxOutputTokens: 300,
      tags,
    });
  });

  it('asks once more, in the same words, for a reply under half its budget, and keeps the longer', async () => {
    const { model, asked } = request([reply(20, 200), reply(70, 200)]);
    const answer = await askForAnswer(asked, tags);
    expect(answer).toMatchObject({ outcome: 'answered', calls: 2, latencyMs: 2_000 });
    expect(answer.outcome === 'answered' && answer.reply.words).toBe(70);
    expect(answer.costUsd).toBeCloseTo(0.003, 10);
    expect(model.calls[1]?.request.prompt).toBe(model.calls[0]?.request.prompt);
  });

  it('is void when the longer of two replies is still short, and says how short', async () => {
    const { asked } = request([reply(30, 200), reply(20, 200)]);
    const answer = await askForAnswer(asked, tags);
    expect(answer).toMatchObject({
      outcome: 'void',
      calls: 2,
      why: '30 words of about 100 asked for, after a second attempt',
    });
    expect(answer.outcome === 'void' && answer.reply?.words).toBe(30);
  });

  it('keeps the finished paragraphs of a reply cut off at its allowance, flagged', async () => {
    const cutOff: FakeResponse = {
      // What a model leaves when it runs out mid-string: the fake reports it as a reply
      // that fails the schema, with the raw text the paragraphs are salvaged from.
      object: { paragraphs: [Array.from({ length: 60 }, () => 'word').join(' '), 'Then', 42] },
      usage: { inputTokens: 500, outputTokens: 300 },
    };
    const { model, asked } = request([cutOff]);
    const answer = await askForAnswer(asked, tags);
    expect(answer).toMatchObject({ outcome: 'answered', calls: 1 });
    expect(answer.outcome === 'answered' && answer.reply).toMatchObject({
      words: 61,
      truncated: true,
    });
    expect(answer.costUsd).toBeCloseTo(REPLY_COST, 10);
    expect(model.calls).toHaveLength(1);
  });

  it('asks again for a reply that fails the schema, and is void when the second does too', async () => {
    const broken: FakeResponse = {
      object: { text: 'not the shape' },
      usage: { inputTokens: 500, outputTokens: 100 },
    };
    const recovered = await askForAnswer(request([broken, reply(60, 200)]).asked, tags);
    expect(recovered).toMatchObject({ outcome: 'answered', calls: 2 });
    expect(recovered.costUsd).toBeCloseTo(0.001 + 0.0015, 10);

    const lost = await askForAnswer(request([broken, broken]).asked, tags);
    expect(lost).toMatchObject({ outcome: 'void', calls: 2, reply: null });
    expect(lost.outcome === 'void' && lost.why).toMatch(
      /^it failed the schema: .*, on the second attempt too$/,
    );
    expect(lost.costUsd).toBeCloseTo(0.002, 10);
  });

  it('makes no call that its cap does not cover at the whole allowance', async () => {
    // 300 output tokens at $5 per million are $0.0015 before the prompt is counted.
    const { model, asked } = request([reply(60)], { capUsd: 0.0015 });
    const answer = await askForAnswer(asked, tags);
    expect(answer).toMatchObject({ outcome: 'not_run', calls: 0, costUsd: 0 });
    expect(model.calls).toHaveLength(0);
  });

  it('is void, not retried, when the cap covers the first call and not a second', async () => {
    // The first reply leaves $0.0005 of the cap: not a second call at the whole allowance.
    const { model, asked } = request([reply(20, 300), reply(70)], { capUsd: 0.0025 });
    const answer = await askForAnswer(asked, tags);
    expect(answer).toMatchObject({
      outcome: 'void',
      calls: 1,
      why: '20 words of about 100 asked for, and what is left does not cover a second attempt',
    });
    expect(model.calls).toHaveLength(1);
  });

  it('fails, with what was spent, when the provider fails a call', async () => {
    const down: FakeResponse = { error: { kind: 'overloaded', message: 'try later', attempts: 3 } };
    const first = await askForAnswer(request([down]).asked, tags);
    expect(first).toMatchObject({
      outcome: 'failed',
      errorKind: 'overloaded',
      why: 'overloaded: try later',
      costUsd: 0,
    });
    const second = await askForAnswer(request([reply(20, 200), down]).asked, tags);
    expect(second).toMatchObject({ outcome: 'failed', errorKind: 'overloaded', calls: 2 });
    expect(second.costUsd).toBeCloseTo(0.0015, 10);
  });

  describe('for a model that thinks', () => {
    const thinking = { maxOutputTokens: 300, thinkingRoomTokens: 800, wordBudget: 100 };

    it('adds the room to the allowance and leaves the prompt and the word budget alone', async () => {
      // 700 output tokens of which 500 are thinking: the text is within the answer's 300.
      const { model, asked } = request([reply(60, 700, 500)], {
        ...thinking,
        system: BASELINE_SYSTEM,
      });
      const answer = await askForAnswer(asked, tags);
      expect(answer).toMatchObject({ outcome: 'answered', calls: 1 });
      expect(model.calls[0]?.request).toMatchObject({
        system: BASELINE_SYSTEM,
        prompt: baselinePrompt(problem, 100),
        maxOutputTokens: 1_100,
      });
    });

    it('asks again for a reply that stopped on its allowance, however long, and is void the second time', async () => {
      const stopped = reply(90, 1_100, 900);
      const recovered = await askForAnswer(
        request([stopped, reply(60, 700, 500)], thinking).asked,
        tags,
      );
      expect(recovered).toMatchObject({ outcome: 'answered', calls: 2, overlong: 0 });
      expect(recovered.outcome === 'answered' && recovered.reply).toMatchObject({
        words: 60,
        truncated: false,
      });

      const lost = await askForAnswer(request([stopped, stopped], thinking).asked, tags);
      expect(lost).toMatchObject({
        outcome: 'void',
        calls: 2,
        reply: null,
        why: 'it stopped on its allowance of 1100 output tokens, on the second attempt too',
      });
    });

    it('takes a reply whose own text is longer than the answer’s allowance for cut off: the room is for thinking', async () => {
      // 100 tokens of thinking and 600 of text, where the answer's own allowance is 300.
      const long = reply(120, 700, 100);
      const fits = reply(60, 700, 500);
      const recovered = await askForAnswer(request([long, fits], thinking).asked, tags);
      expect(recovered).toMatchObject({ outcome: 'answered', calls: 2, overlong: 1 });
      expect(recovered.outcome === 'answered' && recovered.reply).toMatchObject({
        words: 60,
        truncated: false,
        overlong: false,
      });

      const lost = await askForAnswer(request([long, long], thinking).asked, tags);
      expect(lost).toMatchObject({
        outcome: 'void',
        calls: 2,
        overlong: 2,
        reply: null,
        why: 'its own text is 600 output tokens, over the answer’s allowance of 300: the room on top is for thinking, on the second attempt too'.replace(
          '’',
          "'",
        ),
      });
    });

    it('hands such a reply back as cut off to a caller that discards it itself, and does not ask again', async () => {
      const long = reply(120, 700, 100);
      const { model, asked } = request([long, reply(60, 700, 500)], {
        ...thinking,
        overlong: 'cut_off',
      });
      const answer = await askForAnswer(asked, tags);
      expect(answer).toMatchObject({ outcome: 'answered', calls: 1, overlong: 1 });
      expect(answer.outcome === 'answered' && answer.reply).toMatchObject({
        words: 120,
        truncated: true,
        overlong: true,
      });
      expect(model.calls).toHaveLength(1);
    });

    it('does not count a model that does not think: its allowance is the only one it has', async () => {
      // No room, so no reply can be longer than its allowance without having hit it.
      const answer = await askForAnswer(request([reply(120, 290)]).asked, tags);
      expect(answer).toMatchObject({ outcome: 'answered', calls: 1, overlong: 0 });
      expect(answer.outcome === 'answered' && answer.reply).toMatchObject({
        truncated: false,
        overlong: false,
      });
    });

    it('salvages nothing from a reply that ran out before its JSON closed', async () => {
      const cutOff: FakeResponse = {
        object: { paragraphs: [Array.from({ length: 60 }, () => 'word').join(' '), 42] },
        usage: { inputTokens: 500, outputTokens: 1_100 },
      };
      const lost = await askForAnswer(request([cutOff, cutOff], thinking).asked, tags);
      expect(lost).toMatchObject({
        outcome: 'void',
        calls: 2,
        reply: null,
        why: 'it used its whole allowance of 1100 output tokens, on the second attempt too',
      });
    });
  });
});

describe('askOnceMore', () => {
  it('is one call, and an answer when the reply is not short', async () => {
    const { model, asked } = request([reply(60, 200), reply(90)]);
    const answer = await askOnceMore(asked, tags);
    expect(answer).toMatchObject({ outcome: 'answered', calls: 1, latencyMs: 1_000 });
    expect(answer.outcome === 'answered' && answer.reply.words).toBe(60);
    expect(answer.costUsd).toBeCloseTo(0.0015, 10);
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0]?.request.prompt).toBe(answerPrompt(problemText(problem), 100));
  });

  it('is not repeated when the reply is short or unusable: the caller keeps what it had', async () => {
    const short = request([reply(40), reply(90)]);
    const brief = await askOnceMore(short.asked, tags);
    expect(brief).toMatchObject({
      outcome: 'void',
      why: '40 words of about 100 asked for',
      calls: 1,
    });
    expect(brief.outcome === 'void' && brief.reply?.words).toBe(40);
    expect(brief.costUsd).toBeCloseTo(REPLY_COST, 10);
    expect(short.model.calls).toHaveLength(1);

    const broken = request([{ object: {}, usage: { inputTokens: 500, outputTokens: 100 } }]);
    const unusable = await askOnceMore(broken.asked, tags);
    expect(unusable).toMatchObject({ outcome: 'void', reply: null, calls: 1 });
    expect(unusable.costUsd).toBeCloseTo(0.001, 10);
  });

  it('is not made when its cap does not cover it, and fails with the provider', async () => {
    const poor = request([reply(60)], { capUsd: 0.001 });
    expect(await askOnceMore(poor.asked, tags)).toMatchObject({
      outcome: 'not_run',
      calls: 0,
      costUsd: 0,
    });
    expect(poor.model.calls).toHaveLength(0);

    const down = request([{ error: { kind: 'network', message: 'unreachable', attempts: 3 } }]);
    expect(await askOnceMore(down.asked, tags)).toEqual({
      outcome: 'failed',
      why: 'network: unreachable',
      errorKind: 'network',
      calls: 1,
      costUsd: 0,
      latencyMs: 0,
      overlong: 0,
    });
  });

  it('keeps what it had when the second reply of a model that thinks writes past the allowance', async () => {
    const thinking = { maxOutputTokens: 300, thinkingRoomTokens: 800, wordBudget: 100 };
    const again = await askOnceMore(request([reply(120, 700, 100)], thinking).asked, tags);
    expect(again).toMatchObject({ outcome: 'void', reply: null, calls: 1, overlong: 1 });
    expect(again.outcome === 'void' && again.why).toContain('the room on top is for thinking');
  });
});
