import {
  addUsage,
  estimateInput,
  fitCall,
  isoFromMs,
  zeroUsage,
  type Model,
  type ModelCallTags,
  type ModelErrorKind,
  type Result,
  type Usage,
} from '@team/core';
import { z } from 'zod';

import { askForAnswer, askOnceMore, type GuardedAnswer } from './answer-call';
import {
  BASELINE_SYSTEM,
  describeBaselineError,
  generateGuardedBaseline,
  hitAllowance,
  sizeBaseline,
  wordBudgetFor,
  type BaselineError,
} from './baseline';
import { findDraftMentions } from './draft-mentions';
import {
  DRAFTS_PER_RUN,
  FindingSchema,
  MAX_DRAWS_PER_RUN,
  SEVERITIES,
  type AnswerDetail,
  type AnswerKey,
  type AnswerStep,
  type Arm,
  type Critique,
  type DraftKey,
  type DraftRecord,
  type DraftUse,
  type Finding,
  type MeasuredAnswer,
  refineArmOf,
  type MeasureStore,
  type UsableDraft,
} from './measure-store';
import { problemText, type Problem } from './problems';
import {
  PREVIOUS_SLOT,
  promptRef,
  SENTENCES_SLOT,
  type MergerPrompt,
  type StrategyPrompts,
} from './strategy-prompts';
import { wordCount } from './words';

// The trial strategies of ADR-0017, as arms of a measurement (measure.ts). Three ways of
// spending more than one call on an answer, each simpler than the swarm:
//
//   call:<alias that thinks>       the call arm unchanged, except that the model thinks;
//   sample:<alias>[+<merger>]      three independent drafts, then one call that merges them;
//   refine:<writer>[+<critic>]     a draft, a critique of it, a rewrite; twice at most.
//
// A draft is exactly what `call:<alias>` makes: the same function, prompt and guard
// (baseline.ts). Drafts are kept in a pool on disk, by run, so every arm that starts from
// the same model's drafts starts from the same ones, and what a merger or a critic adds is
// read against like for like. Every other answer-shaped call goes through answer-call.ts,
// and so is asked for the same words in the same sentence and falls under the same void rule.
//
// Three rules were added after the tuning rounds (ADR-0018). A draft that is void after its
// retry is drawn again, until the run has three that are not void or eight were drawn. A
// merge that names its drafts is asked for once more, as the swarm's write-up is for a
// leak. And a rewrite that is void or cut off does not become the answer: the version
// before it stands, and the refinement ends there.
//
// Nothing here reads a file or a clock of its own: models, the store and the stage's ledger
// come in through the context. Budgets are kept in code (CLAUDE.md rule 4): each call is
// fitted to what the answer has left of its cap, its drafts counted, and to what the stage
// has left, before it is made.

/** Room on top of the answer's allowance for a model that thinks (ADR-0017). */
export const THINKING_ROOM_TOKENS = 8_000;
/** A refine arm critiques and rewrites this many times at most. */
export const MAX_REFINE_ROUNDS = 2;
/** The findings a critique may hand on; a longer reply is trimmed to them, never rejected. */
export const MAX_FINDINGS = 8;
export const CRITIQUE_MAX_OUTPUT_TOKENS = 2_000;

/** What is left of the stage's cap, and where a call's cost goes. */
export interface StageBudget {
  readonly remainingUsd: number;
  charge(usd: number): void;
}

// ── The draft pool ───────────────────────────────────────────────────────────────────────

export type PooledDraft =
  | { kind: 'draft'; record: UsableDraft }
  /** Nothing came of the attempt for a reason outside the arm; tried again next time. */
  | { kind: 'failed'; why: string }
  /** Not attempted: the stage's cap or the month's limit does not cover it. */
  | { kind: 'not_run'; why: string };

export interface DraftPool {
  /** Draw `index` (1 to `MAX_DRAWS_PER_RUN`) of run `run`: read from disk, or made now and kept. */
  draft(
    problem: Problem,
    alias: string,
    run: number,
    index: number,
    allowance: number,
  ): Promise<PooledDraft>;
}

export interface DraftPoolDeps {
  store: Pick<MeasureStore, 'readDraft' | 'writeDraft'>;
  /** The model behind a draft's alias: the one a `call:` arm on it would use. */
  callModel(alias: string): Result<Model, string>;
  /** The stage's ledger: a draft is paid for once, whichever arm asks for it first. */
  budget: StageBudget;
  /** The cap a single call is sized under, as a call arm's is. */
  runCapUsd: number;
  /** Why no paid call is to be made any more, or null. */
  paidStop(): Promise<string | null>;
  /** Told when the provider refuses the account, so no further paid call is tried. */
  onRefusal(kind: string): void;
  commit: string | null;
  now(): number;
  tags: ModelCallTags;
  log(line: string): void;
  /**
   * For an alias whose call arm is the thinking call of ADR-0017, the model that call
   * uses and its room; null for every other alias. A draw of such an alias is made as
   * that call is, so a draft stays exactly what `call:<alias>` makes (ADR-0020).
   */
  thinking?(alias: string): { model: Result<Model, string>; roomTokens: number } | null;
  /**
   * Output tokens the adapter of a local model that thinks allows on top of the answer's
   * allowance and counts with it; 0 for every other alias.
   */
  uncountedOutputTokens?(alias: string): number;
}

const REFUSALS: readonly string[] = ['billing', 'auth'];

/** What a failed baseline call cost: an answer that failed the schema was still billed. */
export const costOfBaselineError = (error: BaselineError): number => {
  if (error.kind === 'invalid_output') return error.usage.costUsd;
  if (error.kind === 'truncated') return error.usage.usage.costUsd;
  return 0;
};

export const draftId = (key: DraftKey): string =>
  `${key.problemId}/${key.alias} run ${String(key.run)} draft ${String(key.index)}`;

/**
 * The call arm's request to a model that thinks (ADR-0017): its system prompt and prompt,
 * word for word, with room for the thinking on top of the answer's allowance. One function
 * for the `call:` arm and for a draw of the pool, so a draft of such a model is that call.
 */
export const askThinkingCall = (
  model: Model,
  request: {
    problem: Problem;
    allowance: number;
    wordBudget: number;
    roomTokens: number;
    capUsd: number;
    tags: ModelCallTags;
  },
): Promise<GuardedAnswer> =>
  askForAnswer(
    {
      model,
      system: BASELINE_SYSTEM,
      body: problemText(request.problem),
      wordBudget: request.wordBudget,
      maxOutputTokens: request.allowance,
      thinkingRoomTokens: request.roomTokens,
      capUsd: request.capUsd,
    },
    request.tags,
  );

/** What a thinking call's record says of it: the kept reply's usage, every attempt's time. */
export const thinkingDetail = (
  model: Model,
  answer: Extract<GuardedAnswer, { outcome: 'answered' | 'void' }>,
  allowance: number,
  roomTokens: number,
): Extract<AnswerDetail, { kind: 'call' }> => ({
  kind: 'call',
  modelId: answer.reply?.modelId ?? model.id,
  maxOutputTokens: allowance,
  usage: answer.reply?.usage ?? zeroUsage(),
  latencyMs: answer.latencyMs,
  attempts: Math.max(1, answer.calls),
  truncated: false,
  thinkingRoomTokens: roomTokens,
  overlongAttempts: answer.overlong,
});

export const createDraftPool = (deps: DraftPoolDeps): DraftPool => ({
  async draft(problem, alias, run, index, allowance) {
    const key: DraftKey = { problemId: problem.id, alias, run, index };
    const prior = await deps.store.readDraft(key);
    if (prior !== undefined && prior.outcome !== 'failed') return { kind: 'draft', record: prior };
    const startedMs = deps.now();
    const base = {
      ...key,
      commit: deps.commit,
      tries: (prior?.tries ?? 0) + 1,
    };
    const carried = prior?.spentUsd ?? 0;
    const fail = async (why: string, costUsd: number): Promise<PooledDraft> => {
      await deps.store.writeDraft({
        ...base,
        at: isoFromMs(deps.now()),
        spentUsd: carried + costUsd,
        outcome: 'failed',
        why,
      });
      deps.log(`   ${draftId(key)}: FAILED (${why}); $${costUsd.toFixed(4)}`);
      return { kind: 'failed', why };
    };
    const thinking = deps.thinking?.(alias) ?? null;
    const model = thinking === null ? deps.callModel(alias) : thinking.model;
    if (!model.ok) return fail(model.error, 0);
    const paid = model.value.pricing !== null;
    if (paid) {
      const stop = await deps.paidStop();
      if (stop !== null) return { kind: 'not_run', why: stop };
    }
    const capUsd = paid ? Math.min(deps.runCapUsd, deps.budget.remainingUsd) : deps.runCapUsd;
    if (thinking !== null) {
      // The thinking call, as `call:<alias>` makes it: the same request and the same guard.
      const answer = await askThinkingCall(model.value, {
        problem,
        allowance,
        wordBudget: wordBudgetFor(allowance),
        roomTokens: thinking.roomTokens,
        capUsd,
        tags: deps.tags,
      });
      deps.budget.charge(answer.costUsd);
      if (answer.outcome === 'not_run') return { kind: 'not_run', why: answer.why };
      if (answer.outcome === 'failed') {
        if (REFUSALS.includes(answer.errorKind)) deps.onRefusal(answer.errorKind);
        return fail(answer.why, answer.costUsd);
      }
      const common = {
        ...base,
        at: isoFromMs(deps.now()),
        elapsedMs: Math.max(0, deps.now() - startedMs),
        spentUsd: carried + answer.costUsd,
        wordBudget: wordBudgetFor(allowance),
        detail: thinkingDetail(model.value, answer, allowance, thinking.roomTokens),
      };
      const record: UsableDraft =
        answer.outcome === 'void'
          ? {
              ...common,
              outcome: 'void',
              why: answer.why,
              text: answer.reply?.text ?? null,
              words: answer.reply?.words ?? 0,
            }
          : { ...common, outcome: 'answered', text: answer.reply.text, words: answer.reply.words };
      await deps.store.writeDraft(record);
      deps.log(
        `   ${draftId(key)}: ${record.outcome === 'void' ? `VOID (${record.why})` : `${String(record.words)} words`}, ${String(record.detail.usage.reasoningTokens)} thinking tokens; $${answer.costUsd.toFixed(4)}`,
      );
      return { kind: 'draft', record };
    }
    const uncounted = deps.uncountedOutputTokens?.(alias) ?? 0;
    const request = {
      model: model.value,
      problem,
      capUsd,
      maxOutputTokens: allowance,
      ...(uncounted > 0 ? { uncountedOutputTokens: uncounted } : {}),
    };
    // Only at its whole allowance, as a call arm's call is.
    const fit = sizeBaseline(request).fit;
    if (!fit.fits || fit.maxOutputTokens < allowance) {
      return {
        kind: 'not_run',
        why: `the stage cap has $${deps.budget.remainingUsd.toFixed(4)} left`,
      };
    }
    const generated = await generateGuardedBaseline(request, deps.tags, () => deps.now());
    if (!generated.ok) {
      const cost = costOfBaselineError(generated.error);
      deps.budget.charge(cost);
      // A model that thinks and spent its whole allowance, the room included, before it
      // finished one paragraph: that is the model's doing, not a failure outside it, so the
      // draw is void and the run draws again (ADR-0021). It is not asked a second time
      // inside the draw: the next draw is the second chance.
      if (uncounted > 0 && generated.error.kind === 'truncated') {
        const record: UsableDraft = {
          ...base,
          at: isoFromMs(deps.now()),
          elapsedMs: Math.max(0, deps.now() - startedMs),
          spentUsd: carried + cost,
          outcome: 'void',
          why: `it spent its whole allowance of ${String(generated.error.maxOutputTokens)} output tokens, thinking included, and wrote no paragraph`,
          text: null,
          words: 0,
          wordBudget: wordBudgetFor(allowance),
          detail: {
            kind: 'call',
            modelId: model.value.id,
            maxOutputTokens: allowance,
            usage: generated.error.usage.usage,
            latencyMs: 0,
            attempts: 1,
            truncated: true,
            thinkingRoomTokens: uncounted,
            overlongAttempts: 0,
          },
        };
        await deps.store.writeDraft(record);
        deps.log(`   ${draftId(key)}: VOID (${record.why}); $${cost.toFixed(4)}`);
        return { kind: 'draft', record };
      }
      if (REFUSALS.includes(generated.error.kind)) deps.onRefusal(generated.error.kind);
      return fail(describeBaselineError(generated.error), cost);
    }
    const made = generated.value.record;
    deps.budget.charge(generated.value.costUsd);
    const words = wordCount(made.answer);
    const common = {
      ...base,
      at: isoFromMs(deps.now()),
      elapsedMs: Math.max(0, deps.now() - startedMs),
      spentUsd: carried + generated.value.costUsd,
      text: made.answer,
      words,
      wordBudget: made.wordBudget,
      detail: {
        kind: 'call' as const,
        modelId: made.modelId,
        maxOutputTokens: made.maxOutputTokens,
        usage: made.usage,
        latencyMs: made.latencyMs,
        attempts: made.attempts,
        truncated: made.truncated,
        thinkingRoomTokens: uncounted,
        overlongAttempts: 0,
      },
    };
    const record: UsableDraft = made.void
      ? {
          ...common,
          outcome: 'void',
          why: `${String(words)} words of about ${String(made.wordBudget)} asked for, after a second attempt`,
        }
      : { ...common, outcome: 'answered' };
    await deps.store.writeDraft(record);
    deps.log(
      `   ${draftId(key)}: ${record.outcome === 'void' ? `VOID (${record.why})` : `${String(words)} words`}; $${generated.value.costUsd.toFixed(4)}`,
    );
    return { kind: 'draft', record };
  },
});

/** A draw as an answer that looked at it accounts for it. */
export const draftUse = (record: UsableDraft): DraftUse => ({
  index: record.index,
  outcome: record.outcome,
  words: record.words,
  costUsd: record.spentUsd,
  latencyMs: record.detail.latencyMs,
  calls: record.detail.attempts,
});

const costOfDraws = (uses: readonly DraftUse[]): number =>
  uses.reduce((sum, use) => sum + use.costUsd, 0);

/**
 * The starting draft of a run: its first draw that is not void, provided every draw
 * before it is known to be void. `undefined` while that is not yet known (a draw is
 * missing or failed); `null` when all of the run's draws are void: `maxDraws` of them,
 * which is the pool's eight unless the run is a screen arm's with fewer (ADR-0021).
 */
export const startingDraft = (
  drafts: readonly (DraftRecord | undefined)[],
  maxDraws: number = MAX_DRAWS_PER_RUN,
): Extract<DraftRecord, { outcome: 'answered' }> | null | undefined => {
  for (let index = 1; index <= maxDraws; index += 1) {
    const record = drafts.find((d) => d?.index === index);
    if (record === undefined || record.outcome === 'failed') return undefined;
    if (record.outcome === 'answered') return record;
  }
  return null;
};

/**
 * The arms nobody asks for: `draft:<alias>` for each model whose drafts a sample or refine
 * arm starts from. Its answer on a run is that run's starting draft, which is what one call
 * of the model gave in the very run the other arms built on.
 */
export const draftArms = (arms: readonly Arm[]): Arm[] => {
  const aliases = arms.flatMap((arm) =>
    arm.kind === 'sample' ? [arm.alias] : arm.kind === 'refine' ? [arm.writer] : [],
  );
  return [...new Set(aliases)].map((alias) => ({ kind: 'draft', alias }));
};

/** The draws of one run, in the order of their index, each present or not. */
export const readRunDrafts = (
  store: Pick<MeasureStore, 'readDraft'>,
  problemId: string,
  alias: string,
  run: number,
): Promise<(DraftRecord | undefined)[]> =>
  Promise.all(
    Array.from({ length: MAX_DRAWS_PER_RUN }, (_, i) =>
      store.readDraft({ problemId, alias, run, index: i + 1 }),
    ),
  );

/**
 * The answer of a `draft:<alias>` arm on a run, from the run's drafts: its starting draft,
 * void when every draft of the run is, and not there while that is not yet known.
 */
export const draftAnswer = (
  key: AnswerKey,
  drafts: readonly (DraftRecord | undefined)[],
  maxDraws: number = MAX_DRAWS_PER_RUN,
): MeasuredAnswer | undefined => {
  const start = startingDraft(drafts, maxDraws);
  if (start === undefined) return undefined;
  if (start !== null) {
    return {
      problemId: key.problemId,
      arm: key.arm,
      run: key.run,
      at: start.at,
      commit: start.commit,
      spentUsd: start.spentUsd,
      tries: start.tries,
      outcome: 'answered',
      text: start.text,
      words: start.words,
      wordBudget: start.wordBudget,
      detail: start.detail,
    };
  }
  const last = drafts.find((d) => d?.index === maxDraws);
  if (last === undefined || last.outcome === 'failed') return undefined;
  return {
    problemId: key.problemId,
    arm: key.arm,
    run: key.run,
    at: last.at,
    commit: last.commit,
    spentUsd: 0,
    tries: last.tries,
    outcome: 'void',
    why: `all ${String(maxDraws)} draws of the run are void`,
    text: null,
    words: 0,
    wordBudget: last.wordBudget,
    detail: last.detail,
  };
};

/**
 * An answer of any arm: read from its own file, or, for a draft arm, from the pool, where
 * `maxDraws` is how many draws its run may take (the pool's eight unless said otherwise).
 */
export const readAnyAnswer = async (
  store: Pick<MeasureStore, 'readAnswer' | 'readDraft'>,
  key: AnswerKey,
  maxDraws: number = MAX_DRAWS_PER_RUN,
): Promise<MeasuredAnswer | undefined> =>
  key.arm.kind === 'draft'
    ? draftAnswer(key, await readRunDrafts(store, key.problemId, key.arm.alias, key.run), maxDraws)
    : key.arm.kind === 'rewrite1'
      ? firstRewriteAnswer(key, await store.readAnswer({ ...key, arm: refineArmOf(key.arm) }))
      : store.readAnswer(key);

/** Every answer the pool gives the draft arms: one per problem, model and run it knows. */
export const draftAnswers = (
  drafts: readonly DraftRecord[],
  maxDrawsOf: (alias: string) => number = () => MAX_DRAWS_PER_RUN,
): MeasuredAnswer[] => {
  const runs = new Map<string, DraftRecord[]>();
  for (const draft of drafts) {
    const id = `${draft.problemId}\u0000${draft.alias}\u0000${String(draft.run)}`;
    runs.set(id, [...(runs.get(id) ?? []), draft]);
  }
  return [...runs.values()].flatMap((records) => {
    const first = records[0];
    if (first === undefined) return [];
    const answer = draftAnswer(
      { problemId: first.problemId, arm: { kind: 'draft', alias: first.alias }, run: first.run },
      records,
      maxDrawsOf(first.alias),
    );
    return answer === undefined ? [] : [answer];
  });
};

/**
 * The answer whose scores stand for this one, when it is not scored itself. A refine answer
 * that no rewrite changed (none was made, or the one that was did not become the answer)
 * is its starting draft, word for word: scoring the same text again would only add the
 * judge's noise to a difference that is exactly zero.
 */
export const scoredAs = (answer: MeasuredAnswer): AnswerKey | null => {
  if (answer.outcome !== 'answered' || answer.detail.kind !== 'refine') return null;
  const arm = answer.arm;
  if (arm.kind !== 'refine' && arm.kind !== 'rewrite1') return null;
  const draft: AnswerKey = {
    problemId: answer.problemId,
    arm: { kind: 'draft', alias: arm.writer },
    run: answer.run,
  };
  if (answer.detail.revisions === 0) return draft;
  // One rewrite was kept and no second: the first rewrite is the final answer, and takes
  // the scores that answer was given (ADR-0020).
  if (arm.kind === 'rewrite1' && answer.detail.revisions === 1) {
    return { problemId: answer.problemId, arm: refineArmOf(arm), run: answer.run };
  }
  return null;
};

/**
 * The answer of a `rewrite1:` arm on a run, from that run's refine answer (ADR-0020): the
 * answer as it stood after one round of critique and rewrite. That is the first rewrite
 * when it was kept; otherwise nothing was rewritten and it is the refine answer itself,
 * which is then the starting draft word for word. It carries the refine answer's detail,
 * so `scoredAs` can tell whose scores it takes, and it cost nothing of its own.
 */
export const firstRewriteAnswer = (
  key: AnswerKey,
  refined: MeasuredAnswer | undefined,
): MeasuredAnswer | undefined => {
  if (refined === undefined || refined.outcome === 'failed') return undefined;
  if (refined.outcome === 'void') return { ...refined, arm: key.arm, spentUsd: 0 };
  if (refined.detail.kind !== 'refine') return undefined;
  const first = refined.detail.rounds[0]?.revision ?? null;
  const kept = first !== null && first.kept && first.text.length > 0;
  return {
    ...refined,
    arm: key.arm,
    spentUsd: 0,
    text: kept ? first.text : refined.text,
    words: kept ? Math.max(1, first.words) : refined.words,
  };
};

// ── What a strategy comes to ─────────────────────────────────────────────────────────────

export type StrategyDetail = Extract<AnswerDetail, { kind: 'call' | 'sample' | 'refine' }>;

export type StrategyOutcome =
  | { outcome: 'answered'; text: string; detail: StrategyDetail }
  | { outcome: 'void'; why: string; text: string | null; detail: StrategyDetail }
  /** Nothing came of it for a reason outside the arm; `refusal` when the account was refused. */
  | { outcome: 'failed'; why: string; refusal: string | null }
  /** Nothing was attempted, and nothing spent: the stage's cap does not cover the next call. */
  | { outcome: 'not_run'; why: string };

export interface StrategyContext {
  problem: Problem;
  run: number;
  /** The answer's output allowance on this problem, and the words it buys. */
  allowance: number;
  wordBudget: number;
  /** The cap on one answer: the sum of its calls, its drafts included. */
  answerCapUsd: number;
  /** The stage's ledger for this answer's own calls; drafts are charged by the pool. */
  budget: StageBudget;
  /** What this answer's own calls have cost so far, to tell a first call from a later one. */
  ownSpentUsd(): number;
  prompts: StrategyPrompts;
  pool: DraftPool;
  /** The model behind an alias, for the calls that are not drafts. */
  stepModel(alias: string): Result<Model, string>;
  tags(role: string): ModelCallTags;
  /**
   * Room on top of a call's own allowance when the model behind the alias thinks, for the
   * merge, the critiques and the rewrites (ADR-0020); 0, or absent, for one that does not.
   */
  thinkingRoom?(alias: string): number;
}

const failed = (why: string, errorKind: ModelErrorKind | null = null): StrategyOutcome => ({
  outcome: 'failed',
  why,
  refusal: errorKind !== null && REFUSALS.includes(errorKind) ? errorKind : null,
});

/** What a call may cost: what the answer has left of its cap and, when paid, the stage's. */
const capFor = (model: Model, answerLeftUsd: number, budget: StageBudget): number =>
  model.pricing === null ? answerLeftUsd : Math.min(answerLeftUsd, budget.remainingUsd);

/** Whether it is the stage's cap, not the answer's own, that a paid call ran into. */
const stageBinds = (model: Model, answerLeftUsd: number, budget: StageBudget): boolean =>
  model.pricing !== null && budget.remainingUsd < answerLeftUsd;

/**
 * A call that the stage's cap did not cover. With nothing spent on the answer yet it was
 * simply not run; once something was, the attempt is recorded as failed, so what it spent
 * is on disk and the next invocation, with more to spend, tries again.
 */
const stageStop = (context: StrategyContext): StrategyOutcome => {
  const why = `the stage cap has $${context.budget.remainingUsd.toFixed(4)} left`;
  return context.ownSpentUsd() > 0 ? failed(why) : { outcome: 'not_run', why };
};

const stepOf = (answer: Extract<GuardedAnswer, { outcome: 'answered' | 'void' }>): AnswerStep => ({
  modelId: answer.reply?.modelId ?? 'unknown',
  usage: answer.reply?.usage ?? zeroUsage(),
  latencyMs: answer.latencyMs,
  attempts: Math.max(1, answer.calls),
  truncated: answer.reply?.truncated ?? false,
  words: answer.reply?.words ?? 0,
  costUsd: answer.costUsd,
});

// ── a) The call arm, thinking ────────────────────────────────────────────────────────────

/**
 * `call:<alias>` on a model that thinks: the call arm's system prompt and prompt, word for
 * word, with room for the thinking on top of the answer's allowance.
 */
export const runThinkingCall = async (
  model: Model,
  context: Pick<
    StrategyContext,
    'problem' | 'allowance' | 'wordBudget' | 'answerCapUsd' | 'budget' | 'tags'
  >,
): Promise<StrategyOutcome> => {
  const answer = await askThinkingCall(model, {
    problem: context.problem,
    allowance: context.allowance,
    wordBudget: context.wordBudget,
    roomTokens: THINKING_ROOM_TOKENS,
    capUsd: capFor(model, context.answerCapUsd, context.budget),
    tags: context.tags('eval-think'),
  });
  context.budget.charge(answer.costUsd);
  if (answer.outcome === 'not_run') return { outcome: 'not_run', why: answer.why };
  if (answer.outcome === 'failed') return failed(answer.why, answer.errorKind);
  const detail: StrategyDetail = thinkingDetail(
    model,
    answer,
    context.allowance,
    THINKING_ROOM_TOKENS,
  );
  return answer.outcome === 'void'
    ? { outcome: 'void', why: answer.why, text: answer.reply?.text ?? null, detail }
    : { outcome: 'answered', text: answer.reply.text, detail };
};

// ── b) Sample and merge ──────────────────────────────────────────────────────────────────

const problemSection = (problem: Problem): string => `# Problem\n\n${problemText(problem)}`;

/**
 * What the merger reads before the length sentence: the problem, the drafts, then the
 * rule once more (the `after-drafts` part of its prompt file), closest to the writing.
 */
export const renderMergeBody = (
  problem: Problem,
  drafts: readonly string[],
  afterDrafts: string,
): string =>
  [
    problemSection(problem),
    ...drafts.map((draft, i) => `# Draft ${String(i + 1)} of ${String(drafts.length)}\n\n${draft}`),
    afterDrafts,
  ].join('\n\n');

const SLOTS = /(\{\{sentences\}\}|\{\{previous\}\})/;

/**
 * The second request to a merge that named its drafts: the same prompt, then the
 * sentences quoted and the first answer to build on (the `asked-again` part of the
 * prompt file), as the swarm's write-up is asked again (ADR-0016).
 */
export const renderMergeAgainBody = (
  problem: Problem,
  drafts: readonly string[],
  prompt: Pick<MergerPrompt, 'afterDrafts' | 'askedAgain'>,
  previous: string,
  sentences: readonly string[],
): string => {
  const quoted = sentences.map((sentence) => `- "${sentence}"`).join('\n');
  const again = prompt.askedAgain
    .split(SLOTS)
    .map((piece) =>
      piece === SENTENCES_SLOT ? quoted : piece === PREVIOUS_SLOT ? previous : piece,
    )
    .join('');
  return [renderMergeBody(problem, drafts, prompt.afterDrafts), again].join('\n\n');
};

type SampleArm = Extract<Arm, { kind: 'sample' }>;
type SampleDetail = Extract<AnswerDetail, { kind: 'sample' }>;

export const runSample = async (
  arm: SampleArm,
  context: StrategyContext,
): Promise<StrategyOutcome> => {
  // The run's first three draws that are not void: a void one is drawn again, eight
  // draws at most, and only while the draws so far leave something of the answer's cap.
  const uses: DraftUse[] = [];
  const texts: string[] = [];
  for (let index = 1; index <= MAX_DRAWS_PER_RUN && texts.length < DRAFTS_PER_RUN; index += 1) {
    if (index > 1 && costOfDraws(uses) >= context.answerCapUsd) break;
    const pooled = await context.pool.draft(
      context.problem,
      arm.alias,
      context.run,
      index,
      context.allowance,
    );
    if (pooled.kind === 'failed') return failed(`draft ${String(index)}: ${pooled.why}`);
    if (pooled.kind === 'not_run') return { outcome: 'not_run', why: pooled.why };
    uses.push(draftUse(pooled.record));
    if (pooled.record.outcome === 'answered') texts.push(pooled.record.text);
  }
  const draftsCost = costOfDraws(uses);
  const detail = (
    merge: AnswerStep | null,
    again: SampleDetail['again'] = null,
    naming: readonly string[] = [],
  ): StrategyDetail => ({
    kind: 'sample',
    drafts: uses,
    merged: merge === null ? 0 : texts.length,
    merge,
    again,
    naming: [...naming],
    calls:
      uses.reduce((sum, use) => sum + use.calls, 0) +
      (merge?.attempts ?? 0) +
      (again?.step?.attempts ?? 0),
    costUsd: draftsCost + (merge?.costUsd ?? 0) + (again?.step?.costUsd ?? 0),
    elapsedMs:
      uses.reduce((sum, use) => sum + use.latencyMs, 0) +
      (merge?.latencyMs ?? 0) +
      (again?.step?.latencyMs ?? 0),
    prompt: promptRef(context.prompts.merger),
  });
  if (texts.length < 2) {
    return {
      outcome: 'void',
      why: `${String(texts.length)} of ${String(uses.length)} draws are not void: nothing to merge`,
      text: null,
      detail: detail(null),
    };
  }
  const merger = context.stepModel(arm.merger);
  if (!merger.ok) return failed(merger.error);
  const left = context.answerCapUsd - draftsCost;
  const request = {
    model: merger.value,
    system: context.prompts.merger.text,
    wordBudget: context.wordBudget,
    maxOutputTokens: context.allowance,
    thinkingRoomTokens: context.thinkingRoom?.(arm.merger) ?? 0,
  };
  const merged = await askForAnswer(
    {
      ...request,
      body: renderMergeBody(context.problem, texts, context.prompts.merger.afterDrafts),
      capUsd: capFor(merger.value, left, context.budget),
    },
    context.tags('eval-merge'),
  );
  context.budget.charge(merged.costUsd);
  if (merged.outcome === 'failed') return failed(`merge: ${merged.why}`, merged.errorKind);
  if (merged.outcome === 'not_run') {
    if (stageBinds(merger.value, left, context.budget)) return stageStop(context);
    return {
      outcome: 'void',
      why: `the answer's cap of $${context.answerCapUsd.toFixed(4)} does not cover the merge after its drafts`,
      text: null,
      detail: detail(null),
    };
  }
  const step = stepOf(merged);
  if (merged.outcome === 'void') {
    return {
      outcome: 'void',
      why: `merge: ${merged.why}`,
      text: merged.reply?.text ?? null,
      detail: detail(step),
    };
  }
  const first = merged.reply;
  const mentionsOf = (text: string): string[] =>
    findDraftMentions(text, problemText(context.problem), texts);
  const sentences = mentionsOf(first.text);
  if (sentences.length === 0) {
    return { outcome: 'answered', text: first.text, detail: detail(step) };
  }

  // It names its drafts: asked for once more, with the sentences quoted and the first
  // answer to build on. The first stands when no second comes that is an answer.
  const firstStands = (again: AnswerStep | null, discarded: string | null): StrategyOutcome => ({
    outcome: 'answered',
    text: first.text,
    detail: detail(step, { sentences, step: again, kept: false, discarded }, sentences),
  });
  const leftNow = left - merged.costUsd;
  const second = await askOnceMore(
    {
      ...request,
      body: renderMergeAgainBody(
        context.problem,
        texts,
        context.prompts.merger,
        first.text,
        sentences,
      ),
      capUsd: capFor(merger.value, leftNow, context.budget),
    },
    context.tags('eval-merge'),
  );
  context.budget.charge(second.costUsd);
  if (second.outcome === 'failed') {
    return failed(`merge, asked again: ${second.why}`, second.errorKind);
  }
  if (second.outcome === 'not_run') return firstStands(null, null);
  const againStep = stepOf(second);
  if (second.outcome === 'void') return firstStands(againStep, second.reply?.text ?? null);
  // Two answers, neither short: the one with fewer such sentences, then the longer.
  const still = mentionsOf(second.reply.text);
  const better =
    still.length < sentences.length ||
    (still.length === sentences.length && second.reply.words > first.words);
  if (!better) return firstStands(againStep, second.reply.text);
  return {
    outcome: 'answered',
    text: second.reply.text,
    detail: detail(step, { sentences, step: againStep, kept: true, discarded: first.text }, still),
  };
};

// ── c) Draft, critique, revise ───────────────────────────────────────────────────────────

/** What the model answers against. No bound on the list: a long reply is trimmed in code. */
export const CritiqueReplySchema = z.object({ findings: z.array(FindingSchema) });

const rank = (finding: Finding): number => SEVERITIES.indexOf(finding.severity);

/** The findings a critique hands on: the most severe first, in the order given, eight at most. */
export const trimFindings = (
  findings: readonly Finding[],
): { findings: Finding[]; dropped: number } => {
  const ordered = findings
    .map((finding, order) => ({ finding, order }))
    .sort((a, b) => rank(a.finding) - rank(b.finding) || a.order - b.order)
    .map(({ finding }) => finding);
  return {
    findings: ordered.slice(0, MAX_FINDINGS),
    dropped: Math.max(0, ordered.length - MAX_FINDINGS),
  };
};

/** The findings a rewrite is owed: a critique with none of these ends the refinement. */
export const findingsToFix = (findings: readonly Finding[]): Finding[] =>
  findings.filter((finding) => finding.severity !== 'minor');

/**
 * The complete findings of a reply whose JSON never closed: every finished object of the
 * `findings` array that is a finding. The unfinished last one is left out.
 */
export const salvageFindings = (raw: string): Finding[] => {
  const start = raw.indexOf('"findings"');
  if (start === -1) return [];
  const open = raw.indexOf('[', start);
  if (open === -1) return [];
  const found: Finding[] = [];
  let depth = 0;
  let from = -1;
  let inString = false;
  let escaped = false;
  for (let i = open + 1; i < raw.length; i += 1) {
    const char = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') {
      if (depth === 0) from = i;
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0 && from !== -1) {
        let value: unknown;
        try {
          value = JSON.parse(raw.slice(from, i + 1));
        } catch {
          return found;
        }
        const parsed = FindingSchema.safeParse(value);
        if (!parsed.success) return found;
        found.push(parsed.data);
        from = -1;
      }
    } else if (char === ']' && depth === 0) break;
  }
  return found;
};

/** What the critic reads: the problem as the arms see it, and the answer. Never the rubric. */
export const renderCritiquePrompt = (problem: Problem, answer: string): string =>
  [problemSection(problem), `# Answer under review\n\n${answer}`].join('\n\n');

const renderFinding = (finding: Finding, number: number): string =>
  [
    `${String(number)}. Severity: ${finding.severity}`,
    `   Where: ${finding.where}`,
    `   What is wrong: ${finding.problem}`,
    `   What a fix needs: ${finding.fix}`,
  ].join('\n');

/** What the writer reads before the length sentence: the problem, its answer, the findings. */
export const renderReviseBody = (
  problem: Problem,
  answer: string,
  findings: readonly Finding[],
): string =>
  [
    problemSection(problem),
    `# Your answer\n\n${answer}`,
    `# What the reviewer found\n\n${findings.map((finding, i) => renderFinding(finding, i + 1)).join('\n\n')}`,
  ].join('\n\n');

export type CritiqueOutcome =
  /** A critique, or the record of one that could not be read (`failed: true`). */
  | { outcome: 'reviewed'; critique: Critique }
  | { outcome: 'failed'; why: string; errorKind: ModelErrorKind; costUsd: number }
  | { outcome: 'not_run' };

/**
 * One critique, asked for once more when nothing of the reply can be read. A reply over
 * eight findings is trimmed; one cut off at its allowance keeps the findings it finished.
 */
export const askForCritique = async (
  request: {
    model: Model;
    system: string;
    problem: Problem;
    answer: string;
    capUsd: number;
    /** Room on top of the critique's allowance for a critic that thinks; 0 when absent. */
    thinkingRoomTokens?: number;
  },
  tags: ModelCallTags,
): Promise<CritiqueOutcome> => {
  const prompt = renderCritiquePrompt(request.problem, request.answer);
  const allowance = CRITIQUE_MAX_OUTPUT_TOKENS + (request.thinkingRoomTokens ?? 0);
  let usage: Usage = zeroUsage();
  let latencyMs = 0;
  let attempts = 0;
  const reviewed = (
    all: readonly Finding[],
    salvaged: boolean,
    unreadable: boolean,
  ): CritiqueOutcome => {
    const trimmed = trimFindings(all);
    return {
      outcome: 'reviewed',
      critique: {
        modelId: request.model.id,
        usage,
        latencyMs,
        attempts,
        costUsd: usage.costUsd,
        findings: trimmed.findings,
        dropped: trimmed.dropped,
        salvaged,
        failed: unreadable,
      },
    };
  };
  for (;;) {
    const estimate = estimateInput(
      { system: request.system, prompt, schema: CritiqueReplySchema },
      request.model.charsPerToken,
    );
    const fit = fitCall({
      pricing: request.model.pricing,
      inputTokens: estimate.tokens,
      maxOutputTokens: allowance,
      remainingUsd: Math.max(0, request.capUsd - usage.costUsd),
    });
    if (!fit.fits || fit.shrunk) {
      // A second attempt the cap does not cover leaves the first: an unreadable critique.
      return attempts === 0 ? { outcome: 'not_run' } : reviewed([], false, true);
    }
    const response = await request.model.generateObject({
      schema: CritiqueReplySchema,
      system: request.system,
      prompt,
      maxOutputTokens: allowance,
      tags,
    });
    attempts += 1;
    if (response.ok) {
      usage = addUsage(usage, response.value.usage);
      latencyMs += response.value.latencyMs;
      return reviewed(response.value.object.findings, false, false);
    }
    const error = response.error;
    if (error.kind !== 'invalid_output') {
      return {
        outcome: 'failed',
        why:
          error.kind === 'script_exhausted'
            ? `the scripted model ran out after ${String(error.calls)} calls`
            : `${error.kind}: ${error.message}`,
        errorKind: error.kind,
        costUsd: usage.costUsd,
      };
    }
    usage = addUsage(usage, error.usage);
    if (hitAllowance(error.usage.outputTokens, allowance)) {
      const salvaged = salvageFindings(error.raw);
      if (salvaged.length > 0) return reviewed(salvaged, true, false);
    }
    if (attempts >= 2) return reviewed([], false, true);
  }
};

type RefineArm = Extract<Arm, { kind: 'refine' }>;
type RefineDetail = Extract<AnswerDetail, { kind: 'refine' }>;

export const runRefine = async (
  arm: RefineArm,
  context: StrategyContext,
): Promise<StrategyOutcome> => {
  // The starting draft: the run's first draw that is not void. A void one is drawn again,
  // eight draws at most, and only while the draws so far leave something of the answer's cap.
  const uses: DraftUse[] = [];
  let answer: string | null = null;
  for (let index = 1; index <= MAX_DRAWS_PER_RUN && answer === null; index += 1) {
    if (index > 1 && costOfDraws(uses) >= context.answerCapUsd) break;
    const pooled = await context.pool.draft(
      context.problem,
      arm.writer,
      context.run,
      index,
      context.allowance,
    );
    if (pooled.kind === 'failed') return failed(`draft ${String(index)}: ${pooled.why}`);
    if (pooled.kind === 'not_run') return { outcome: 'not_run', why: pooled.why };
    uses.push(draftUse(pooled.record));
    if (pooled.record.outcome === 'answered') answer = pooled.record.text;
  }
  const rounds: RefineDetail['rounds'] = [];
  const detail = (stopped: RefineDetail['stopped']): StrategyDetail => {
    const steps = rounds.flatMap((round) => [
      {
        costUsd: round.critique.costUsd,
        latencyMs: round.critique.latencyMs,
        calls: round.critique.attempts,
      },
      ...(round.revision === null
        ? []
        : [
            {
              costUsd: round.revision.costUsd,
              latencyMs: round.revision.latencyMs,
              calls: round.revision.attempts,
            },
          ]),
    ]);
    const all = [...uses, ...steps];
    return {
      kind: 'refine',
      drafts: uses,
      rounds,
      revisions: rounds.filter((round) => round.revision?.kept === true).length,
      stopped,
      calls: all.reduce((sum, item) => sum + item.calls, 0),
      costUsd: all.reduce((sum, item) => sum + item.costUsd, 0),
      elapsedMs: all.reduce((sum, item) => sum + item.latencyMs, 0),
      prompts: {
        critic: promptRef(context.prompts.critic),
        reviser: promptRef(context.prompts.reviser),
      },
    };
  };
  if (answer === null) {
    return {
      outcome: 'void',
      why: `all ${String(uses.length)} draws of the run are void: nothing to start from`,
      text: null,
      detail: detail('no_draft'),
    };
  }
  const writer = context.stepModel(arm.writer);
  if (!writer.ok) return failed(writer.error);
  const critic = context.stepModel(arm.critic);
  if (!critic.ok) return failed(critic.error);
  const draftsCost = costOfDraws(uses);
  const left = (): number => context.answerCapUsd - draftsCost - context.ownSpentUsd();

  for (let round = 1; round <= MAX_REFINE_ROUNDS; round += 1) {
    const critiqueLeft = left();
    const critiqued = await askForCritique(
      {
        model: critic.value,
        system: context.prompts.critic.text,
        problem: context.problem,
        answer,
        capUsd: capFor(critic.value, critiqueLeft, context.budget),
        thinkingRoomTokens: context.thinkingRoom?.(arm.critic) ?? 0,
      },
      context.tags('eval-critique'),
    );
    if (critiqued.outcome === 'not_run') {
      if (stageBinds(critic.value, critiqueLeft, context.budget)) return stageStop(context);
      return { outcome: 'answered', text: answer, detail: detail('cap') };
    }
    if (critiqued.outcome === 'failed') {
      context.budget.charge(critiqued.costUsd);
      return failed(`critique ${String(round)}: ${critiqued.why}`, critiqued.errorKind);
    }
    context.budget.charge(critiqued.critique.costUsd);
    rounds.push({ critique: critiqued.critique, revision: null });
    if (critiqued.critique.failed) {
      return { outcome: 'answered', text: answer, detail: detail('critique_failed') };
    }
    const toFix = findingsToFix(critiqued.critique.findings);
    if (toFix.length === 0) return { outcome: 'answered', text: answer, detail: detail('clean') };

    const reviseLeft = left();
    const revised = await askForAnswer(
      {
        model: writer.value,
        system: context.prompts.reviser.text,
        body: renderReviseBody(context.problem, answer, toFix),
        wordBudget: context.wordBudget,
        maxOutputTokens: context.allowance,
        thinkingRoomTokens: context.thinkingRoom?.(arm.writer) ?? 0,
        // The room is for thinking: a rewrite whose own text is longer than the answer's
        // allowance is cut off at it, and a cut-off rewrite is not kept (ADR-0021).
        overlong: 'cut_off',
        capUsd: capFor(writer.value, reviseLeft, context.budget),
      },
      context.tags('eval-revise'),
    );
    context.budget.charge(revised.costUsd);
    if (revised.outcome === 'failed') {
      return failed(`revision ${String(round)}: ${revised.why}`, revised.errorKind);
    }
    if (revised.outcome === 'not_run') {
      if (stageBinds(writer.value, reviseLeft, context.budget)) return stageStop(context);
      return { outcome: 'answered', text: answer, detail: detail('cap') };
    }
    const step = stepOf(revised);
    // A rewrite that is void, or was cut off at its allowance, does not become the
    // answer: the version before it stands, and the refinement ends there.
    const rejected = revised.outcome === 'void' || step.truncated;
    const current = rounds[rounds.length - 1];
    if (current !== undefined) {
      current.revision = { ...step, text: revised.reply?.text ?? '', kept: !rejected };
    }
    if (revised.outcome === 'void') {
      return { outcome: 'answered', text: answer, detail: detail('rewrite_void') };
    }
    if (step.truncated) {
      return { outcome: 'answered', text: answer, detail: detail('rewrite_cut_off') };
    }
    answer = revised.reply.text;
  }
  return { outcome: 'answered', text: answer, detail: detail('rounds') };
};
