import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { err, ok, type Result } from '@team/core';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

// A problem of the side experiment on pools of ideas (ADR-0022): a situation with stated
// limits, many possible good answers and none a matter of fact. It is its statement: there
// is no rubric, no list of constraints and no success criteria beside it, because an idea
// is rated on whether it fits the problem as stated. These files live apart from
// evals/problems, whose loader wants a rubric.

export const DEFAULT_IDEA_PROBLEMS_DIR = 'evals/idea-problems';

export const IDEA_FIELDS = ['product', 'engineering', 'science', 'community', 'arts'] as const;
export type IdeaField = (typeof IDEA_FIELDS)[number];

/** `development`: the mechanics are rehearsed and the threshold set on it. `held-out`: untouched until the measurement. */
export const IDEA_SETS = ['development', 'held-out'] as const;
export type IdeaSet = (typeof IDEA_SETS)[number];

const Slug = z.string().regex(/^[a-z][a-z0-9-]*$/, 'lower-case letters, digits and hyphens');

export const IdeaProblemSchema = z.object({
  id: Slug,
  title: z.string().min(1),
  field: z.enum(IDEA_FIELDS),
  set: z.enum(IDEA_SETS),
  /** Everything a model, and the rater, is told of the problem. */
  statement: z.string().min(1),
});
export type IdeaProblem = z.infer<typeof IdeaProblemSchema>;

const FRONT_MATTER_OPEN = '---\n';
const FRONT_MATTER_CLOSE = '\n---\n';

/** Parses one problem file. `name` only labels the error. */
export const parseIdeaProblemFile = (
  text: string,
  name = 'problem',
): Result<IdeaProblem, string> => {
  const normalised = text.replace(/\r\n/g, '\n');
  if (!normalised.startsWith(FRONT_MATTER_OPEN)) {
    return err(`${name}: must start with a "---" front matter line`);
  }
  const close = normalised.indexOf(FRONT_MATTER_CLOSE, FRONT_MATTER_OPEN.length);
  if (close === -1) return err(`${name}: the front matter is never closed with "---"`);
  let raw: unknown;
  try {
    raw = parseYaml(normalised.slice(FRONT_MATTER_OPEN.length, close));
  } catch (cause) {
    return err(
      `${name}: front matter is not YAML (${cause instanceof Error ? cause.message : 'unknown error'})`,
    );
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return err(`${name}: front matter must be a mapping`);
  }
  const statement = normalised.slice(close + FRONT_MATTER_CLOSE.length).trim();
  const parsed = IdeaProblemSchema.safeParse({ ...raw, statement });
  if (!parsed.success) {
    return err(
      `${name}: ${parsed.error.issues.map((i) => `${i.path.map(String).join('.') || 'problem'}: ${i.message}`).join('; ')}`,
    );
  }
  return ok(parsed.data);
};

/** The problem files of a directory, in file-name order. */
export const loadIdeaProblems = async (dir: string): Promise<Result<IdeaProblem[], string>> => {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith('.md')).sort();
  } catch {
    return err(`cannot read the idea problems directory ${dir}`);
  }
  const problems: IdeaProblem[] = [];
  for (const name of names) {
    const parsed = parseIdeaProblemFile(await readFile(join(dir, name), 'utf8'), join(dir, name));
    if (!parsed.ok) return parsed;
    if (problems.some((p) => p.id === parsed.value.id)) {
      return err(`two idea problem files share the id "${parsed.value.id}"`);
    }
    problems.push(parsed.value);
  }
  if (problems.length === 0) return err(`no idea problems in ${dir}`);
  return ok(problems);
};

/**
 * The order problems are worked through: the held-out ones before the development set, each
 * in file order, so a cap that bites costs development problems first (ADR-0022).
 */
export const heldOutFirst = <P extends Pick<IdeaProblem, 'set'>>(problems: readonly P[]): P[] => [
  ...problems.filter((p) => p.set === 'held-out'),
  ...problems.filter((p) => p.set === 'development'),
];
