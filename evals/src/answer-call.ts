import {
  estimateInput,
  fitCall,
  lengthInstruction,
  type Model,
  type ModelCallTags,
  type ModelError,
  type ModelErrorKind,
  type Usage,
} from '@team/core';

import {
  BaselineAnswerSchema,
  hitAllowance,
  PARAGRAPH_SEPARATOR,
  salvageParagraphs,
} from './baseline';
import { isShort, wordCount } from './words';

// How the trial strategies (ADR-0017) ask a model for an answer: the thinking call, the
// merge of a `sample:` arm and the revisions of a `refine:` arm. The single call of a
// `call:` arm, and every draft, still go through baseline.ts untouched; this is the same
// contract for the calls that are not one. An answer comes back as the call arm's
// `paragraphs`, its prompt ends with the same length sentence, and it passes the same
// guard: under half its word budget it is asked for once more with the same prompt, the
// longer of the two is kept, and one that is still short is void.
//
// A model that thinks gets room on top of the answer's allowance, because its thinking is
// billed as output and counts against it (ADR-0013); the word budget stays what the answer's
// own allowance buys. Such a reply that stops on its allowance is not salvaged: it is asked
// for once more, and is void if it stops there again.
//
// The room is for thinking (ADR-0021). A reply of a model that thinks whose own text, its
// output less its thinking, is longer than the answer's allowance counts as cut off at
// that allowance: the same answer from a model that does not think would have been. A
// call, a draft or a merge is then asked for once more and is void if it does it again; a
// rewrite is handed back as cut off, for the refinement to discard (`overlong`).
//
// A merge that named its drafts is asked for once more (ADR-0018): that second request is
// one call with no retry of its own (`askOnceMore`), and the caller keeps what it had when
// nothing better comes back.
//
// Every call is fitted to what it may cost before it is made, and made only at its whole
// allowance (CLAUDE.md rule 4): one shrunk to fit would be asked for the same words with
// less room to write them.

export interface AnswerRequest {
  model: Model;
  system: string;
  /** The prompt before the length sentence: the problem, then whatever the step adds. */
  body: string;
  /** The words the answer is asked for. */
  wordBudget: number;
  /** The answer's own output allowance: what the word budget was derived from. */
  maxOutputTokens: number;
  /** Room on top for a model that thinks; 0 for one that does not. */
  thinkingRoomTokens: number;
  /** The most the call, and its one retry, may cost together. */
  capUsd: number;
  /**
   * What becomes of a reply whose own text is longer than `maxOutputTokens`, which only a
   * model with room to think can write. `ask_again`, the default: it is not kept, and the
   * answer is asked for once more. `cut_off`: it is returned as a reply cut off at its
   * allowance, for a caller that discards such a reply itself.
   */
  overlong?: 'ask_again' | 'cut_off';
}

/** The prompt of an answer call: the body, then the sentence every arm is given. */
export const answerPrompt = (body: string, wordBudget: number): string =>
  `${body}\n\n${lengthInstruction(wordBudget)}`;

export interface AnswerReply {
  text: string;
  words: number;
  usage: Usage;
  latencyMs: number;
  modelId: string;
  /**
   * The reply is cut off at its allowance: it used the whole of it, or (a model that
   * thinks) its own text is longer than the answer's allowance.
   */
  truncated: boolean;
  /** Its own text, the output less the thinking, is longer than the answer's allowance. */
  overlong: boolean;
}

/** The output tokens of a reply that are its text: what is left when the thinking is taken off. */
export const textTokens = (usage: Pick<Usage, 'outputTokens' | 'reasoningTokens'>): number =>
  Math.max(0, usage.outputTokens - usage.reasoningTokens);

type ProviderError = Exclude<ModelError, { kind: 'invalid_output' }>;

type Attempt =
  | { kind: 'reply'; reply: AnswerReply; stoppedOnAllowance: boolean }
  /** Not made: what is left does not cover the call at its whole allowance. */
  | { kind: 'does_not_fit'; remainingUsd: number }
  /** Made and billed, and nothing usable came back. */
  | { kind: 'unusable'; why: string; usage: Usage; stoppedOnAllowance: boolean }
  /** The provider failed the call: nothing to do with the arm. */
  | { kind: 'failed'; error: ProviderError };

const describeProviderError = (error: ProviderError): string =>
  error.kind === 'script_exhausted'
    ? `the scripted model ran out after ${String(error.calls)} calls`
    : `${error.kind}: ${error.message}`;

const askOnce = async (
  request: AnswerRequest,
  remainingUsd: number,
  tags: ModelCallTags,
): Promise<Attempt> => {
  const prompt = answerPrompt(request.body, request.wordBudget);
  const allowance = request.maxOutputTokens + request.thinkingRoomTokens;
  const thinks = request.thinkingRoomTokens > 0;
  const estimate = estimateInput(
    { system: request.system, prompt, schema: BaselineAnswerSchema },
    request.model.charsPerToken,
  );
  const fit = fitCall({
    pricing: request.model.pricing,
    inputTokens: estimate.tokens,
    maxOutputTokens: allowance,
    remainingUsd,
  });
  if (!fit.fits || fit.shrunk) return { kind: 'does_not_fit', remainingUsd };
  const response = await request.model.generateObject({
    schema: BaselineAnswerSchema,
    system: request.system,
    prompt,
    maxOutputTokens: allowance,
    tags,
  });
  const reply = (
    paragraphs: readonly string[],
    usage: Usage,
    latencyMs: number,
    modelId: string,
    stoppedOnAllowance: boolean,
  ): Attempt => {
    const text = paragraphs.join(PARAGRAPH_SEPARATOR);
    const overlong = thinks && textTokens(usage) > request.maxOutputTokens;
    return {
      kind: 'reply',
      reply: {
        text,
        words: wordCount(text),
        usage,
        latencyMs,
        modelId,
        truncated: stoppedOnAllowance || overlong,
        overlong,
      },
      stoppedOnAllowance,
    };
  };
  if (!response.ok) {
    const error = response.error;
    if (error.kind !== 'invalid_output') return { kind: 'failed', error };
    const stopped = hitAllowance(error.usage.outputTokens, allowance);
    // Cut off before the JSON closed: what finished is kept and flagged, as a call's is.
    // Not for a model that thinks: there the allowance was mostly room, and running out
    // of it says the answer was not written, not that it was long.
    if (stopped && !thinks) {
      const salvaged = salvageParagraphs(error.raw);
      if (salvaged.length > 0) return reply(salvaged, error.usage, 0, request.model.id, true);
    }
    return {
      kind: 'unusable',
      why: stopped
        ? `it used its whole allowance of ${String(allowance)} output tokens`
        : `it failed the schema: ${error.issues.join('; ')}`,
      usage: error.usage,
      stoppedOnAllowance: stopped,
    };
  }
  const { object, usage, latencyMs, modelId } = response.value;
  return reply(
    object.paragraphs,
    usage,
    latencyMs,
    modelId,
    hitAllowance(usage.outputTokens, allowance),
  );
};

interface Spent {
  /** Calls made: 0, 1 or 2. */
  calls: number;
  /** What they cost together. */
  costUsd: number;
  /** Their latencies together. */
  latencyMs: number;
  /** Replies among them whose own text was longer than the answer's allowance. */
  overlong: number;
}

/** Why a reply whose own text is too long is not an answer, in words. */
const describeOverlong = (reply: AnswerReply, request: AnswerRequest): string =>
  `its own text is ${String(textTokens(reply.usage))} output tokens, over the answer's allowance of ${String(request.maxOutputTokens)}: the room on top is for thinking`;

export type GuardedAnswer =
  | (Spent & { outcome: 'answered'; reply: AnswerReply })
  /** Not an answer: short after its retry, or (thinking) stopped on its allowance twice. */
  | (Spent & { outcome: 'void'; why: string; reply: AnswerReply | null })
  /** The provider failed a call: the caller tries the whole answer again another time. */
  | (Spent & { outcome: 'failed'; why: string; errorKind: ModelErrorKind })
  /** No call was made: `capUsd` does not cover one at its whole allowance. */
  | (Spent & { outcome: 'not_run'; why: string });

/**
 * One more request for an answer the caller already has: a single call, never repeated.
 * `answered` when a reply came back that is not short; `void` when it is short or
 * nothing usable came, and the caller keeps what it had.
 */
export const askOnceMore = async (
  request: AnswerRequest,
  tags: ModelCallTags,
): Promise<GuardedAnswer> => {
  const made = await askOnce(request, Math.max(0, request.capUsd), tags);
  if (made.kind === 'does_not_fit') {
    return {
      calls: 0,
      costUsd: 0,
      latencyMs: 0,
      overlong: 0,
      outcome: 'not_run',
      why: `$${made.remainingUsd.toFixed(4)} does not cover the call at its whole allowance`,
    };
  }
  if (made.kind === 'failed') {
    return {
      calls: 1,
      costUsd: 0,
      latencyMs: 0,
      overlong: 0,
      outcome: 'failed',
      why: describeProviderError(made.error),
      errorKind: made.error.kind,
    };
  }
  if (made.kind === 'unusable') {
    return {
      calls: 1,
      costUsd: made.usage.costUsd,
      latencyMs: 0,
      overlong: 0,
      outcome: 'void',
      why: made.why,
      reply: null,
    };
  }
  const spent = {
    calls: 1,
    costUsd: made.reply.usage.costUsd,
    latencyMs: made.reply.latencyMs,
    overlong: made.reply.overlong ? 1 : 0,
  };
  if (made.reply.overlong) {
    return { ...spent, outcome: 'void', why: describeOverlong(made.reply, request), reply: null };
  }
  if (request.thinkingRoomTokens > 0 && made.stoppedOnAllowance) {
    return {
      ...spent,
      outcome: 'void',
      why: `it stopped on its allowance of ${String(request.maxOutputTokens + request.thinkingRoomTokens)} output tokens`,
      reply: null,
    };
  }
  return isShort(made.reply.words, request.wordBudget)
    ? {
        ...spent,
        outcome: 'void',
        why: `${String(made.reply.words)} words of about ${String(request.wordBudget)} asked for`,
        reply: made.reply,
      }
    : { ...spent, outcome: 'answered', reply: made.reply };
};

/**
 * One answer, with its one retry. The first reply is asked for again, in the same words,
 * when it is under half its word budget, when nothing usable came back, or when a model
 * that thinks stopped on its allowance. Of the replies that may be kept the longer is; if
 * that one is still short, or there is none, the answer is void.
 */
export const askForAnswer = async (
  request: AnswerRequest,
  tags: ModelCallTags,
): Promise<GuardedAnswer> => {
  const thinks = request.thinkingRoomTokens > 0;
  const askAgain = (request.overlong ?? 'ask_again') === 'ask_again';
  const spent: Spent = { calls: 0, costUsd: 0, latencyMs: 0, overlong: 0 };
  const attempt = async (): Promise<Attempt> => {
    const made = await askOnce(request, Math.max(0, request.capUsd - spent.costUsd), tags);
    if (made.kind === 'reply') {
      spent.calls += 1;
      spent.costUsd += made.reply.usage.costUsd;
      spent.latencyMs += made.reply.latencyMs;
      if (made.reply.overlong) spent.overlong += 1;
    } else if (made.kind === 'unusable') {
      spent.calls += 1;
      spent.costUsd += made.usage.costUsd;
    } else if (made.kind === 'failed') {
      spent.calls += 1;
    }
    return made;
  };
  /** A reply that may stand as the answer, short or not. */
  const keepable = (made: Attempt): AnswerReply | null =>
    made.kind === 'reply' &&
    !(thinks && made.stoppedOnAllowance) &&
    !(askAgain && made.reply.overlong)
      ? made.reply
      : null;
  const failed = (error: ProviderError): GuardedAnswer => ({
    ...spent,
    outcome: 'failed',
    why: describeProviderError(error),
    errorKind: error.kind,
  });

  const first = await attempt();
  if (first.kind === 'does_not_fit') {
    return {
      ...spent,
      outcome: 'not_run',
      why: `$${first.remainingUsd.toFixed(4)} does not cover the call at its whole allowance`,
    };
  }
  if (first.kind === 'failed') return failed(first.error);
  const firstReply = keepable(first);
  if (firstReply !== null && !isShort(firstReply.words, request.wordBudget)) {
    return { ...spent, outcome: 'answered', reply: firstReply };
  }

  const second = await attempt();
  if (second.kind === 'failed') return failed(second.error);
  const secondReply = keepable(second);
  const kept =
    firstReply === null
      ? secondReply
      : secondReply === null || secondReply.words <= firstReply.words
        ? firstReply
        : secondReply;
  if (kept === null) {
    const last = second.kind === 'does_not_fit' ? first : second;
    const why =
      last.kind === 'unusable'
        ? last.why
        : last.reply.overlong && !last.stoppedOnAllowance
          ? describeOverlong(last.reply, request)
          : `it stopped on its allowance of ${String(request.maxOutputTokens + request.thinkingRoomTokens)} output tokens`;
    return {
      ...spent,
      outcome: 'void',
      why:
        second.kind === 'does_not_fit'
          ? `${why}, and what is left does not cover a second attempt`
          : `${why}, on the second attempt too`,
      reply: null,
    };
  }
  if (isShort(kept.words, request.wordBudget)) {
    return {
      ...spent,
      outcome: 'void',
      why: `${String(kept.words)} words of about ${String(request.wordBudget)} asked for${second.kind === 'does_not_fit' ? ', and what is left does not cover a second attempt' : ', after a second attempt'}`,
      reply: kept,
    };
  }
  return { ...spent, outcome: 'answered', reply: kept };
};
