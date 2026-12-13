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
//
// A file is the system prompt of its step. The merger's file also holds two passages that
// go into the merge's user prompt (ADR-0018), each after a line `<!-- part: <name> -->`:
// `after-drafts`, put after the drafts and just before the length sentence, and
// `asked-again`, the second request to a merge that named its drafts. They are text a
// model reads, so they live in the file and under its version and hash like the rest.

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
  /** The system prompt: the file without its front matter and without its parts. */
  text: string;
}

/** Where the quoted sentences and the first answer go in the merger's `asked-again` part. */
export const SENTENCES_SLOT = '{{sentences}}';
export const PREVIOUS_SLOT = '{{previous}}';

export interface MergerPrompt extends StrategyPrompt {
  /** What the merge's user prompt says after the drafts, just before the length sentence. */
  afterDrafts: string;
  /**
   * The second request to a merge that named its drafts, put after `afterDrafts`: it
   * holds `SENTENCES_SLOT` and `PREVIOUS_SLOT`, once each.
   */
  askedAgain: string;
}

export interface StrategyPrompts {
  merger: MergerPrompt;
  critic: StrategyPrompt;
  reviser: StrategyPrompt;
}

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

const PART_MARK = /^<!-- part: ([a-z][a-z-]*) -->$/gm;

/** A prompt file as read: its system prompt, and the named parts that follow it. */
export interface ParsedPrompt extends StrategyPrompt {
  parts: Readonly<Record<string, string>>;
}

/** Parses one prompt file. The hash is of the whole file, line endings normalised. */
export const parseStrategyPrompt = (raw: string, name: string): Result<ParsedPrompt, string> => {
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
  const body = normalised.slice(close + FRONT_MATTER_CLOSE.length);
  const marks = [...body.matchAll(PART_MARK)];
  const text = body.slice(0, marks[0]?.index ?? body.length).trim();
  if (text.length === 0) return err(`${name}: the prompt is empty`);
  const parts: Record<string, string> = {};
  for (const [i, mark] of marks.entries()) {
    const part = mark[1] ?? '';
    const passage = body.slice(mark.index + mark[0].length, marks[i + 1]?.index).trim();
    if (part in parts) return err(`${name}: the part "${part}" is there twice`);
    if (passage.length === 0) return err(`${name}: the part "${part}" is empty`);
    parts[part] = passage;
  }
  return ok({
    version: parsed.data.version,
    sha256: createHash('sha256').update(normalised).digest('hex'),
    text,
    parts,
  });
};

const withoutParts = (parsed: ParsedPrompt, name: string): Result<StrategyPrompt, string> => {
  const extra = Object.keys(parsed.parts);
  if (extra.length > 0) return err(`${name}: has a part nothing uses ("${extra.join('", "')}")`);
  return ok({ version: parsed.version, sha256: parsed.sha256, text: parsed.text });
};

const MERGER_PARTS = ['after-drafts', 'asked-again'];

/** The merger's file: its system prompt and its two parts, the second with both slots. */
export const mergerPrompt = (parsed: ParsedPrompt, name: string): Result<MergerPrompt, string> => {
  const afterDrafts = parsed.parts['after-drafts'];
  const askedAgain = parsed.parts['asked-again'];
  const extra = Object.keys(parsed.parts).filter((part) => !MERGER_PARTS.includes(part));
  if (afterDrafts === undefined || askedAgain === undefined || extra.length > 0) {
    return err(
      `${name}: needs the parts "after-drafts" and "asked-again" and no other, each after a line <!-- part: name -->`,
    );
  }
  for (const slot of [SENTENCES_SLOT, PREVIOUS_SLOT]) {
    if (askedAgain.split(slot).length !== 2) {
      return err(`${name}: the part "asked-again" must hold ${slot} exactly once`);
    }
  }
  return ok({
    version: parsed.version,
    sha256: parsed.sha256,
    text: parsed.text,
    afterDrafts,
    askedAgain,
  });
};

export const loadStrategyPrompts = async (
  dir: string = DEFAULT_STRATEGY_PROMPTS_DIR,
): Promise<Result<StrategyPrompts, string>> => {
  const read = async (name: StrategyPromptName): Promise<Result<ParsedPrompt, string>> => {
    const path = join(dir, `${name}.md`);
    let raw: string;
    try {
      raw = await readFile(path, 'utf8');
    } catch {
      return err(`cannot read the prompt file ${path}`);
    }
    return parseStrategyPrompt(raw, path);
  };
  const mergerFile = await read('merger');
  if (!mergerFile.ok) return mergerFile;
  const merger = mergerPrompt(mergerFile.value, join(dir, 'merger.md'));
  if (!merger.ok) return merger;
  const criticFile = await read('critic');
  if (!criticFile.ok) return criticFile;
  const critic = withoutParts(criticFile.value, join(dir, 'critic.md'));
  if (!critic.ok) return critic;
  const reviserFile = await read('reviser');
  if (!reviserFile.ok) return reviserFile;
  const reviser = withoutParts(reviserFile.value, join(dir, 'reviser.md'));
  if (!reviser.ok) return reviser;
  return ok({ merger: merger.value, critic: critic.value, reviser: reviser.value });
};
