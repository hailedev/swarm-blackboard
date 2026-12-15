import {
  addUsage,
  estimateInput,
  fitCall,
  zeroUsage,
  type Model,
  type ModelCallTags,
  type ModelErrorKind,
  type Result,
  type Usage,
} from '@team/core';
import type { z } from 'zod';

import { hitAllowance } from './baseline';
import type { StageBudget } from './strategies';

// A call to the model that rates ideas or says whether two are one (ADR-0022): it is given a
// numbered list and must answer for every number. A reply that leaves one out, answers one
// twice, fails the schema or is cut off is asked for once more, in the same words; a second
// such reply is a failure, tried again by the next invocation. Each call is fitted to what
// the stage has left before it is made, and made only at its whole allowance (CLAUDE.md
// rule 4): a judgment cut short by a small allowance is worse than none.

export interface CompleteCall<T, R> {
  model: Model;
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  /** The reply's own allowance, and the room on top for a model that thinks. */
  maxOutputTokens: number;
  thinkingRoomTokens: number;
  budget: StageBudget;
  tags: ModelCallTags;
  /** What the reply amounts to, or why it does not answer for everything. */
  check(object: T): Result<R, string>;
}

export type CompleteOutcome<R> =
  | {
      kind: 'answered';
      value: R;
      /** Every call made for it, the one that was not kept included. */
      usage: Usage;
      latencyMs: number;
      costUsd: number;
      attempts: number;
    }
  /** No call was made: what the stage has left does not cover one whole. */
  | { kind: 'not_run'; why: string }
  | {
      kind: 'failed';
      why: string;
      usage: Usage;
      costUsd: number;
      attempts: number;
      /** How the provider failed the call, when it did; null when the replies were no good. */
      errorKind: ModelErrorKind | null;
    };

export const askComplete = async <T, R>(call: CompleteCall<T, R>): Promise<CompleteOutcome<R>> => {
  const allowance = call.maxOutputTokens + call.thinkingRoomTokens;
  const estimate = estimateInput(
    { system: call.system, prompt: call.prompt, schema: call.schema },
    call.model.charsPerToken,
  );
  let usage = zeroUsage();
  let latencyMs = 0;
  let attempts = 0;
  let why = '';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const fit = fitCall({
      pricing: call.model.pricing,
      inputTokens: estimate.tokens,
      maxOutputTokens: allowance,
      remainingUsd: call.budget.remainingUsd,
    });
    if (!fit.fits || fit.shrunk) {
      const short = `$${call.budget.remainingUsd.toFixed(4)} left does not cover the call at its whole allowance of ${String(allowance)} output tokens`;
      if (attempt === 1) return { kind: 'not_run', why: short };
      return {
        kind: 'failed',
        why: `${why}; ${short}, so it was not asked again`,
        usage,
        costUsd: usage.costUsd,
        attempts,
        errorKind: null,
      };
    }
    const response = await call.model.generateObject({
      schema: call.schema,
      system: call.system,
      prompt: call.prompt,
      maxOutputTokens: allowance,
      tags: call.tags,
    });
    attempts += 1;
    if (!response.ok) {
      const error = response.error;
      if (error.kind !== 'invalid_output') {
        return {
          kind: 'failed',
          why: 'message' in error ? `${error.kind}: ${error.message}` : error.kind,
          usage,
          costUsd: usage.costUsd,
          attempts,
          errorKind: error.kind,
        };
      }
      call.budget.charge(error.usage.costUsd);
      usage = addUsage(usage, error.usage);
      why = hitAllowance(error.usage.outputTokens, allowance)
        ? `the reply used its whole allowance of ${String(allowance)} output tokens`
        : `the reply failed the schema: ${error.issues.join('; ')}`;
      continue;
    }
    call.budget.charge(response.value.usage.costUsd);
    usage = addUsage(usage, response.value.usage);
    latencyMs += response.value.latencyMs;
    const checked = call.check(response.value.object);
    if (checked.ok) {
      return {
        kind: 'answered',
        value: checked.value,
        usage,
        latencyMs,
        costUsd: usage.costUsd,
        attempts,
      };
    }
    why = checked.error;
  }
  return {
    kind: 'failed',
    why: `${why}, on the second request too`,
    usage,
    costUsd: usage.costUsd,
    attempts,
    errorKind: null,
  };
};

/**
 * Checks that a reply answers for every number from 1 to `count` exactly once, and hands
 * the answers back in that order.
 */
export const everyNumberOnce = <A extends { n: number }>(
  answers: readonly A[],
  count: number,
  what: string,
): Result<A[], string> => {
  const byNumber = new Map<number, A>();
  const twice: number[] = [];
  for (const answer of answers) {
    if (byNumber.has(answer.n)) twice.push(answer.n);
    byNumber.set(answer.n, answer);
  }
  const missing: number[] = [];
  const inOrder: A[] = [];
  for (let n = 1; n <= count; n += 1) {
    const answer = byNumber.get(n);
    if (answer === undefined) missing.push(n);
    else inOrder.push(answer);
  }
  const strangers = answers.filter((a) => a.n < 1 || a.n > count).map((a) => a.n);
  const faults = [
    missing.length > 0
      ? `no ${what} for ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ', …' : ''}`
      : null,
    twice.length > 0 ? `${String(twice.length)} given twice` : null,
    strangers.length > 0 ? `${String(strangers.length)} for a number not in the list` : null,
  ].filter((fault): fault is string => fault !== null);
  return faults.length === 0
    ? { ok: true, value: inOrder }
    : {
        ok: false,
        error: `the reply does not cover the ${String(count)} asked: ${faults.join('; ')}`,
      };
};
