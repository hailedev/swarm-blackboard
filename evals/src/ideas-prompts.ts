import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { err, ok, type Result } from '@team/core';
import { z } from 'zod';

import {
  parseStrategyPrompt,
  PromptRefSchema,
  promptRef,
  type PromptRef,
  type StrategyPrompt,
} from './strategy-prompts';

// The prompts of the side experiment on pools of ideas (ADR-0022), one markdown file each
// under evals/prompts/ideas, read like the strategy prompts: a front matter with a version,
// the hash of the whole file, and a test that pins the two together. A measurement records
// what it was made with and refuses to go on once a file differs.
//
//   generator.md        the system prompt of every call that asks for ideas
//   brief-<name>.md     one per brief: the passage a briefed call adds, and the only
//                       difference between it and a plain call
//   rater.md            the system prompt of the model that rates ideas
//   same-idea.md        the system prompt of the model that says whether two ideas are one

export const DEFAULT_IDEA_PROMPTS_DIR = 'evals/prompts/ideas';

export interface IdeaPrompts {
  generator: StrategyPrompt;
  /** By brief name, as the design lists them. */
  briefs: Readonly<Record<string, StrategyPrompt>>;
  rater: StrategyPrompt;
  sameIdea: StrategyPrompt;
}

export const IdeaPromptRefsSchema = z.object({
  generator: PromptRefSchema,
  briefs: z.record(z.string(), PromptRefSchema),
  rater: PromptRefSchema,
  sameIdea: PromptRefSchema,
});
export type IdeaPromptRefs = z.infer<typeof IdeaPromptRefsSchema>;

export const ideaPromptRefs = (prompts: IdeaPrompts): IdeaPromptRefs => ({
  generator: promptRef(prompts.generator),
  briefs: Object.fromEntries(
    Object.entries(prompts.briefs).map(([name, prompt]) => [name, promptRef(prompt)]),
  ),
  rater: promptRef(prompts.rater),
  sameIdea: promptRef(prompts.sameIdea),
});

/** Every prompt of a set, by the name of its file without `.md`. */
export const flatRefs = (refs: IdeaPromptRefs): Record<string, PromptRef> => ({
  generator: refs.generator,
  ...Object.fromEntries(Object.entries(refs.briefs).map(([name, ref]) => [`brief-${name}`, ref])),
  rater: refs.rater,
  'same-idea': refs.sameIdea,
});

/** The prompts whose file is not the one `stored` names, one line each; empty when none. */
export const changedIdeaPrompts = (stored: IdeaPromptRefs, now: IdeaPromptRefs): string[] => {
  const before = flatRefs(stored);
  const after = flatRefs(now);
  return Object.entries(before).flatMap(([name, was]) => {
    const is = after[name];
    if (is === undefined) return [`${name}.md is no longer read`];
    return is.sha256 === was.sha256
      ? []
      : [
          `${name}.md is version ${String(is.version)} (${is.sha256.slice(0, 8)}), the measurement was made with version ${String(was.version)} (${was.sha256.slice(0, 8)})`,
        ];
  });
};

export const loadIdeaPrompts = async (
  briefs: readonly string[],
  dir: string = DEFAULT_IDEA_PROMPTS_DIR,
): Promise<Result<IdeaPrompts, string>> => {
  const read = async (name: string): Promise<Result<StrategyPrompt, string>> => {
    const path = join(dir, `${name}.md`);
    let raw: string;
    try {
      raw = await readFile(path, 'utf8');
    } catch {
      return err(`cannot read the prompt file ${path}`);
    }
    const parsed = parseStrategyPrompt(raw, path);
    if (!parsed.ok) return parsed;
    const parts = Object.keys(parsed.value.parts);
    if (parts.length > 0) return err(`${path}: has a part nothing uses ("${parts.join('", "')}")`);
    return ok({
      version: parsed.value.version,
      sha256: parsed.value.sha256,
      text: parsed.value.text,
    });
  };
  const generator = await read('generator');
  if (!generator.ok) return generator;
  const briefPrompts: Record<string, StrategyPrompt> = {};
  for (const name of briefs) {
    const brief = await read(`brief-${name}`);
    if (!brief.ok) return brief;
    briefPrompts[name] = brief.value;
  }
  const rater = await read('rater');
  if (!rater.ok) return rater;
  const sameIdea = await read('same-idea');
  if (!sameIdea.ok) return sameIdea;
  return ok({
    generator: generator.value,
    briefs: briefPrompts,
    rater: rater.value,
    sameIdea: sameIdea.value,
  });
};
