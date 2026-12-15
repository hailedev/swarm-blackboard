import {
  estimateInput,
  fitCall,
  isoFromMs,
  zeroUsage,
  type Model,
  type ModelCallTags,
  type Result,
} from '@team/core';
import { z } from 'zod';

import { textTokens } from './answer-call';
import { hitAllowance } from './baseline';
import { answerTokens, slotsOf, type IdeaSlot, type IdeasDesign } from './ideas-design';
import { drawsBySlot, slotState } from './ideas-pools';
import type { IdeaProblem } from './ideas-problems';
import type { IdeaPrompts } from './ideas-prompts';
import {
  drawId,
  IdeaSchema,
  spentOn,
  type DrawKey,
  type DrawRecord,
  type Idea,
  type IdeasStore,
} from './ideas-store';
import type { StageTally } from './measure';
import { PassBudget, type MonthGuard } from './pass';

// The first stage of a measurement of idea pools (ADR-0022): every model makes its answers
// on every problem. An answer is one call that asks for a number of ideas; a slot is the
// place of one answer (a plain answer, a briefed one, the list).
//
// An answer with too few ideas is void and its slot is drawn again, up to the design's
// `maxDraws`, every draw on record. A reply that fails the schema is void in the same way:
// it is the model's doing. An answer with more ideas than asked keeps the first ones, and
// so does one that ran on until it was cut off at its allowance, when the ideas it finished
// are enough (ADR-0023): in the first rehearsal a local model wrote a hundred ideas for 32
// asked, three times, and each was void. A provider failure is a failed draw, tried again
// by the next invocation. Nothing in a reply is edited.
//
// The stage is resumable and has one dollar cap over all its invocations, counted from the
// draws on disk. A call is fitted to what is left before it is made and made only at its
// whole allowance (CLAUDE.md rule 4).

/** What a reply is checked against: ideas, however many. The count is checked in code. */
export const IdeasReplySchema = z.object({ ideas: z.array(IdeaSchema) });
export type IdeasReply = z.infer<typeof IdeasReplySchema>;

const callSchemas = new Map<number, z.ZodType<IdeasReply>>();

/**
 * The schema a call for `count` ideas is made with (ADR-0023): the same, and it says where
 * the list ends. The maximum is metadata, so it is in the JSON schema a provider is sent
 * and not in what a reply is checked against. A local model's grammar honours it and the
 * model stops there; a provider that ignores it sends a longer list, which keeps its first
 * `count` ideas all the same. There is no minimum: too few stays the model's doing.
 */
export const ideasCallSchema = (count: number): z.ZodType<IdeasReply> => {
  const known = callSchemas.get(count);
  if (known !== undefined) return known;
  const schema = z.object({ ideas: z.array(IdeaSchema).meta({ maxItems: count }) });
  callSchemas.set(count, schema);
  return schema;
};

/**
 * The ideas a reply finished before it was cut off: every complete object of its `ideas`
 * array that is an idea, in order. The one it was writing when it stopped is left out.
 */
export const salvageIdeas = (raw: string): Idea[] => {
  const start = raw.indexOf('"ideas"');
  const open = start === -1 ? -1 : raw.indexOf('[', start);
  if (open === -1) return [];
  const ideas: Idea[] = [];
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
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw.slice(from, i + 1));
        } catch {
          return ideas;
        }
        const idea = IdeaSchema.safeParse(parsed);
        if (idea.success) ideas.push(idea.data);
        from = -1;
      }
    } else if (char === ']' && depth === 0) break;
  }
  return ideas;
};

export const countSentence = (count: number): string => `Give exactly ${String(count)} ideas.`;

/** The request for one answer: a brief is the only thing a briefed call adds. */
export const ideasPrompt = (
  problem: Pick<IdeaProblem, 'statement'>,
  slot: Pick<IdeaSlot, 'count' | 'brief'>,
  prompts: Pick<IdeaPrompts, 'generator' | 'briefs'>,
): Result<{ system: string; prompt: string }, string> => {
  const parts = ['# Problem', problem.statement];
  if (slot.brief !== null) {
    const brief = prompts.briefs[slot.brief];
    if (brief === undefined) return { ok: false, error: `no prompt for the brief "${slot.brief}"` };
    parts.push('# Your brief', brief.text);
  }
  parts.push(countSentence(slot.count));
  return { ok: true, value: { system: prompts.generator.text, prompt: parts.join('\n\n') } };
};

const isIdea = (idea: Idea): boolean =>
  idea.title.trim().length > 0 && idea.description.trim().length > 0;

export interface GenerateOptions {
  sessionId: string;
  /** In the order they are worked through. */
  problems: readonly IdeaProblem[];
  design: IdeasDesign;
  /** The models this invocation works on, in order: each is finished before the next. */
  aliases: readonly string[];
  /** Hard cap on the whole stage, across every invocation of it. */
  capUsd: number;
}

export interface GenerateDeps {
  store: IdeasStore;
  prompts: IdeaPrompts;
  /** The model behind an alias, built once. */
  model(alias: string): Result<Model, string>;
  /** Whether an alias is a model that thinks, and so has room to on top of its allowance. */
  thinks(alias: string): boolean;
  /**
   * Called once before the first call of a model in an invocation, and only when it has a
   * call to make: a host loads and checks a local model here. A reason handed back leaves
   * the model out of this invocation; null lets it go on.
   */
  prepare?(alias: string): Promise<string | null>;
  month: MonthGuard | null;
  commit: string | null;
  now(): number;
  log(line: string): void;
}

const REFUSALS: readonly string[] = ['billing', 'auth'];
/** After this many failed draws in a row a model is left for the next invocation. */
export const FAILURES_BEFORE_LEAVING = 3;

type Drawn =
  | { kind: 'record'; record: DrawRecord }
  /** Not attempted: the stage's cap or the month's limit does not cover it. */
  | { kind: 'not_run'; why: string };

export const runIdeasGenerate = async (
  options: GenerateOptions,
  deps: GenerateDeps,
): Promise<StageTally> => {
  const { design } = options;
  const before = spentOn(await deps.store.listDraws());
  const budget = new PassBudget(options.capUsd);
  budget.charge(before);
  const tally: StageTally = {
    items: 0,
    onDisk: 0,
    done: 0,
    failed: 0,
    notRun: 0,
    spentUsd: 0,
    stageSpentUsd: before,
    capUsd: options.capUsd,
    stopped: null,
  };
  const tags: ModelCallTags = { role: 'eval-ideas', runId: `eval:${options.sessionId}`, round: 0 };

  /** Why no paid call is to be made any more, or null; the month is read again before each. */
  const paidStop = async (): Promise<string | null> => {
    if (tally.stopped !== null || deps.month === null) return tally.stopped;
    const spentUsd = await deps.month.spentUsd();
    if (spentUsd >= deps.month.limitUsd) {
      tally.stopped = `monthly_budget: $${spentUsd.toFixed(4)} of $${deps.month.limitUsd.toFixed(2)} spent`;
    }
    return tally.stopped;
  };

  const draw = async (
    problem: IdeaProblem,
    alias: string,
    slot: IdeaSlot,
    index: number,
    prior: DrawRecord | undefined,
  ): Promise<Drawn> => {
    const key: DrawKey = { problemId: problem.id, alias, slot: slot.name, index };
    const startedMs = deps.now();
    const allowance = answerTokens(design, slot.count);
    const room = deps.thinks(alias) ? design.thinkingRoomTokens : 0;
    const carried = prior?.spentUsd ?? 0;
    const base = {
      ...key,
      asked: slot.count,
      commit: deps.commit,
      maxOutputTokens: allowance,
      thinkingRoomTokens: room,
      tries: (prior?.tries ?? 0) + 1,
    };
    const fail = (why: string, modelId: string): Drawn => ({
      kind: 'record',
      record: {
        ...base,
        at: isoFromMs(deps.now()),
        modelId,
        usage: zeroUsage(),
        latencyMs: 0,
        elapsedMs: Math.max(0, deps.now() - startedMs),
        spentUsd: carried,
        outcome: 'failed',
        why,
      },
    });
    const model = deps.model(alias);
    if (!model.ok) return fail(model.error, alias);
    const request = ideasPrompt(problem, slot, deps.prompts);
    if (!request.ok) return fail(request.error, model.value.id);
    const paid = model.value.pricing !== null;
    if (paid) {
      const stop = await paidStop();
      if (stop !== null) return { kind: 'not_run', why: stop };
    }
    const total = allowance + room;
    const schema = ideasCallSchema(slot.count);
    const estimate = estimateInput({ ...request.value, schema }, model.value.charsPerToken);
    const fit = fitCall({
      pricing: model.value.pricing,
      inputTokens: estimate.tokens,
      maxOutputTokens: total,
      remainingUsd: budget.remainingUsd,
    });
    if (!fit.fits || fit.shrunk) {
      tally.stopped = `stage cap: $${budget.remainingUsd.toFixed(4)} left does not cover a call of ${alias} at its whole allowance of ${String(total)} output tokens`;
      return { kind: 'not_run', why: tally.stopped };
    }
    const response = await model.value.generateObject({
      schema,
      ...request.value,
      maxOutputTokens: total,
      tags,
    });
    const elapsedMs = Math.max(0, deps.now() - startedMs);
    if (!response.ok) {
      const error = response.error;
      if (error.kind !== 'invalid_output') {
        if (REFUSALS.includes(error.kind)) tally.stopped = error.kind;
        return fail(
          'message' in error ? `${error.kind}: ${error.message}` : error.kind,
          model.value.id,
        );
      }
      // The model's doing, and billed all the same.
      budget.charge(error.usage.costUsd);
      const failed = {
        ...base,
        at: isoFromMs(deps.now()),
        modelId: model.value.id,
        usage: error.usage,
        latencyMs: 0,
        elapsedMs,
        spentUsd: carried + error.usage.costUsd,
      };
      if (!hitAllowance(error.usage.outputTokens, total)) {
        return {
          kind: 'record',
          record: {
            ...failed,
            outcome: 'void',
            why: `it failed the schema: ${error.issues.join('; ')}`,
            ideas: [],
          },
        };
      }
      // Cut off at its allowance. A list that ran on past the number asked for is an answer
      // with too many ideas whose end is missing: the first ones are kept, as they are for
      // one that stopped by itself (ADR-0023). Not for a model with room to think: there
      // the allowance was mostly room, and running out of it is not a long list.
      const finished = room > 0 ? [] : salvageIdeas(error.raw).filter(isIdea);
      return {
        kind: 'record',
        record:
          finished.length >= slot.count
            ? {
                ...failed,
                outcome: 'answered',
                ideas: finished.slice(0, slot.count),
                extra: finished.length - slot.count,
                cutOff: true,
              }
            : {
                ...failed,
                outcome: 'void',
                why: `it was cut off at its allowance of ${String(total)} output tokens${room > 0 ? '' : ` with ${String(finished.length)} ideas of the ${String(slot.count)} asked for finished`}`,
                ideas: finished,
              },
      };
    }
    const { object, usage, latencyMs, modelId } = response.value;
    budget.charge(usage.costUsd);
    const ideas = object.ideas.filter(isIdea);
    const common = {
      ...base,
      at: isoFromMs(deps.now()),
      modelId,
      usage,
      latencyMs,
      elapsedMs,
      spentUsd: carried + usage.costUsd,
    };
    // The room on top is for thinking (ADR-0021): text longer than the answer's own
    // allowance is a reply cut off there, as it would be for a model that does not think.
    const overlong = room > 0 && textTokens(usage) > allowance;
    const why = overlong
      ? `its own text is ${String(textTokens(usage))} output tokens, over the answer's allowance of ${String(allowance)}: the room on top is for thinking`
      : ideas.length < slot.count
        ? `${String(ideas.length)} ideas of the ${String(slot.count)} asked for`
        : null;
    return {
      kind: 'record',
      record:
        why !== null
          ? { ...common, outcome: 'void', why, ideas }
          : {
              ...common,
              outcome: 'answered',
              ideas: ideas.slice(0, slot.count),
              extra: ideas.length - slot.count,
              cutOff: false,
            },
    };
  };

  for (const alias of options.aliases) {
    let failuresInARow = 0;
    let left = false;
    let prepared = false;
    for (const problem of options.problems) {
      const onDisk = drawsBySlot(
        (await deps.store.listDraws()).filter(
          (d) => d.problemId === problem.id && d.alias === alias,
        ),
      );
      for (const slot of slotsOf(design, alias)) {
        tally.items += 1;
        const draws = [...onDisk.values()].flat().filter((d) => d.slot === slot.name);
        if (slotState(draws, design.maxDraws).state !== 'open') {
          tally.onDisk += 1;
          continue;
        }
        if (!prepared && !left) {
          prepared = true;
          const why = (await deps.prepare?.(alias)) ?? null;
          if (why !== null) {
            left = true;
            deps.log(`   ${alias}: left out of this invocation (${why})`);
          }
        }
        if (left) {
          tally.notRun += 1;
          continue;
        }
        for (let index = 1; index <= design.maxDraws; index += 1) {
          const prior = draws.find((d) => d.index === index);
          if (prior?.outcome === 'void') continue;
          const drawn = await draw(problem, alias, slot, index, prior);
          const name = drawId({ problemId: problem.id, alias, slot: slot.name, index });
          if (drawn.kind === 'not_run') {
            tally.notRun += 1;
            deps.log(`   ${name}: not run (${drawn.why})`);
            break;
          }
          const { record } = drawn;
          await deps.store.writeDraw(record);
          const cost = `$${(record.spentUsd - (prior?.spentUsd ?? 0)).toFixed(4)}`;
          if (record.outcome === 'failed') {
            tally.failed += 1;
            failuresInARow += 1;
            deps.log(`   ${name}: FAILED (${record.why})`);
            if (failuresInARow >= FAILURES_BEFORE_LEAVING) {
              left = true;
              deps.log(
                `   ${alias}: ${String(failuresInARow)} draws in a row failed; the rest of it is left for the next invocation`,
              );
            }
            break;
          }
          failuresInARow = 0;
          const seconds = (record.elapsedMs / 1000).toFixed(0);
          if (record.outcome === 'answered') {
            tally.done += 1;
            deps.log(
              `   ${name}: ${String(record.ideas.length)} ideas${record.extra > 0 || record.cutOff ? ` (${String(record.extra)} more not kept${record.cutOff ? '; cut off at its allowance' : ''})` : ''}, ${String(record.usage.outputTokens)} output tokens${record.usage.reasoningTokens > 0 ? ` (${String(record.usage.reasoningTokens)} thinking)` : ''}, ${seconds} s; ${cost}`,
            );
            break;
          }
          const last = index === design.maxDraws;
          deps.log(
            `   ${name}: VOID (${record.why})${last ? '; the slot is void' : '; drawing again'}, ${seconds} s; ${cost}`,
          );
          // A slot whose last draw is void is settled: it is void, and its pools with it.
          if (last) tally.done += 1;
        }
      }
    }
  }

  tally.spentUsd = budget.spentUsd - before;
  tally.stageSpentUsd = budget.spentUsd;
  return tally;
};
