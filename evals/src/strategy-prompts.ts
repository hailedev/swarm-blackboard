import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { err, ok, type Result } from '@team/core';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

// The prompts of the trial strategies (ADR-0017): the merger of `sample:` arms, and the
// critic and the reviser of `refine:` arms. One markdown file each under evals/prompts,
// with a front matter that carries its version, as the baseline prompt carries
// BASELINE_PROMPT_VERSION: the number is bumped whenever the text changes, and a test pins
// each version to the hash of its file, so a change of text without a bump fails
// `pnpm test`. A measurement records the version and the hash it was made with, and
// refuses to go on once a file differs.

export const STRATEGY_PROMPT_NAMES = ['merger', 'critic', 'reviser'] as const;
export type StrategyPromptName = (typeof STRATEGY_PROMPT_NAMES)[number];

export const DEFAULT_STRATEGY_PROMPTS_DIR = 'evals/prompts';

/** Which text a call was made with: enough to tell two answers were asked for alike. */
export const PromptRefSchema = z.object({
  version: z.int().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type PromptRef = z.infer<typeof PromptRefSchema>;

export const StrategyPromptRefsSchema = z.object({
  merger: PromptRefSchema,
  critic: PromptRefSchema,
  reviser: PromptRefSchema,
});
export type StrategyPromptRefs = z.infer<typeof StrategyPromptRefsSchema>;

export interface StrategyPrompt extends PromptRef {
  /** The system prompt: the file without its front matter. */
  text: string;
}
export type StrategyPrompts = Record<StrategyPromptName, StrategyPrompt>;

export const promptRef = (prompt: StrategyPrompt): PromptRef => ({
  version: prompt.version,
  sha256: prompt.sha256,
});

export const promptRefs = (prompts: StrategyPrompts): StrategyPromptRefs => ({
  merger: promptRef(prompts.merger),
  critic: promptRef(prompts.critic),
  reviser: promptRef(prompts.reviser),
});

/** The prompts whose file is not the one `stored` names, one line each; empty when none. */
export const changedPrompts = (stored: StrategyPromptRefs, now: StrategyPromptRefs): string[] =>
  STRATEGY_PROMPT_NAMES.filter((name) => stored[name].sha256 !== now[name].sha256).map(
    (name) =>
      `${name}.md is version ${String(now[name].version)} (${now[name].sha256.slice(0, 8)}), the measurement was made with version ${String(stored[name].version)} (${stored[name].sha256.slice(0, 8)})`,
  );

const FRONT_MATTER_OPEN = '---\n';
const FRONT_MATTER_CLOSE = '\n---\n';
const FrontMatterSchema = z.object({ version: z.int().min(1) });

/** Parses one prompt file. The hash is of the whole file, line endings normalised. */
export const parseStrategyPrompt = (raw: string, name: string): Result<StrategyPrompt, string> => {
  const normalised = raw.replace(/\r\n/g, '\n');
  if (!normalised.startsWith(FRONT_MATTER_OPEN)) {
    return err(`${name}: must start with a "---" front matter line`);
  }
  const close = normalised.indexOf(FRONT_MATTER_CLOSE, FRONT_MATTER_OPEN.length);
  if (close === -1) return err(`${name}: the front matter is never closed with "---"`);
  let front: unknown;
  try {
    front = parseYaml(normalised.slice(FRONT_MATTER_OPEN.length, close));
  } catch (cause) {
    return err(
      `${name}: front matter is not YAML (${cause instanceof Error ? cause.message : 'unknown error'})`,
    );
  }
  const parsed = FrontMatterSchema.safeParse(front);
  if (!parsed.success) return err(`${name}: the front matter needs \`version: <integer>\``);
  const text = normalised.slice(close + FRONT_MATTER_CLOSE.length).trim();
  if (text.length === 0) return err(`${name}: the prompt is empty`);
  return ok({
    version: parsed.data.version,
    sha256: createHash('sha256').update(normalised).digest('hex'),
    text,
  });
};

export const loadStrategyPrompts = async (
  dir: string = DEFAULT_STRATEGY_PROMPTS_DIR,
): Promise<Result<StrategyPrompts, string>> => {
  const loaded: Partial<StrategyPrompts> = {};
  for (const name of STRATEGY_PROMPT_NAMES) {
    const path = join(dir, `${name}.md`);
    let raw: string;
    try {
      raw = await readFile(path, 'utf8');
    } catch {
      return err(`cannot read the prompt file ${path}`);
    }
    const parsed = parseStrategyPrompt(raw, path);
    if (!parsed.ok) return parsed;
    loaded[name] = parsed.value;
  }
  const { merger, critic, reviser } = loaded;
  if (merger === undefined || critic === undefined || reviser === undefined) {
    return err(`a prompt file is missing under ${dir}`);
  }
  return ok({ merger, critic, reviser });
};
