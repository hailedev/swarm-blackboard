import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { err, ok, type Result } from '@team/core';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

import { IDEA_SETS } from './ideas-problems';

// The design of a measurement of idea pools as a file (ADR-0022): what
// `pnpm eval:ideas generate --design <file>` reads once, when the measurement is first
// made, and copies into the manifest with the file's hash. Everything the verdict depends
// on is here, so that it is fixed before any result exists: who is in the team and in what
// order (the order is the Latin square's), the briefs, how many ideas an answer holds, the
// distance under which two ideas are one, and the rating from which an idea is good.
//
//   sets: [development, held-out]        # which problems the measurement is of
//   team: [qwen3.8-27b, gemma4-31b, mistral-small3.2-24b, granite4.2-30b]
//   yardsticks:
//     - { alias: haiku-think }           # makes everything a member makes
//     - { alias: sonnet-think, briefed: false }   # the plain answers and the list only
//   briefs: [pragmatist, contrarian, outsider, long-view]   # evals/prompts/ideas/brief-<name>.md
//   ideasPerAnswer: 8
//   plainAnswers: 4                      # and the list holds ideasPerAnswer x plainAnswers
//   tokensPerIdea: 200                   # output allowance: 1,600 for 8 ideas, 6,400 for 32
//   maxDraws: 3                          # draws of one slot before it is void
//   temperature: 1                       # for the local models; null leaves each its own
//   embedder: mxbai-embed-large          # an Ollama tag
//   rater: { alias: opus, batchSize: 64, maxOutputTokens: 1200, thinkingRoomTokens: 4000 }
//   pairs: { perProblem: 40, closest: 4000, maxOutputTokens: 600 }
//   sameIdeaDistance: null               # set by a rehearsal, then written here and left alone
//   goodRating: 2
//   seed: 20261215

export const DEFAULT_IDEA_DESIGNS_DIR = 'evals/measurements';

/** Room on top of an answer's allowance for a yardstick that thinks, as ADR-0017 gives it. */
export const DEFAULT_THINKING_ROOM_TOKENS = 8_000;

const Alias = z.string().min(1);
const BriefName = z.string().regex(/^[a-z][a-z0-9-]*$/, 'lower-case letters, digits and hyphens');

export const IdeasDesignSchema = z.strictObject({
  sets: z.array(z.enum(IDEA_SETS)).min(1),
  /** Roster aliases of the local models, in the order the Latin square takes them. */
  team: z.array(Alias).min(2),
  yardsticks: z
    .array(z.strictObject({ alias: Alias, briefed: z.boolean().default(true) }))
    .default([]),
  briefs: z.array(BriefName).min(2),
  ideasPerAnswer: z.int().min(1),
  plainAnswers: z.int().min(1),
  tokensPerIdea: z.int().min(50),
  maxDraws: z.int().min(1).max(8),
  thinkingRoomTokens: z.int().nonnegative().default(DEFAULT_THINKING_ROOM_TOKENS),
  temperature: z.number().min(0).max(2).nullable(),
  embedder: z.string().min(1),
  rater: z.strictObject({
    alias: Alias,
    batchSize: z.int().min(1),
    maxOutputTokens: z.int().min(256),
    thinkingRoomTokens: z.int().nonnegative(),
  }),
  pairs: z.strictObject({
    perProblem: z.int().min(1),
    closest: z.int().min(1),
    maxOutputTokens: z.int().min(256),
  }),
  /** Cosine distance at or under which two ideas are the same idea; null until a rehearsal sets it. */
  sameIdeaDistance: z.number().positive().max(2).nullable(),
  goodRating: z.int().min(1).max(3),
  seed: z.int().nonnegative(),
});
export type IdeasDesign = z.infer<typeof IdeasDesignSchema>;

/** A design as the manifest keeps it: where it was read from, and the hash of that file. */
export const IdeasDesignRecordSchema = IdeasDesignSchema.extend({
  file: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type IdeasDesignRecord = z.infer<typeof IdeasDesignRecordSchema>;

/**
 * The design a file's content describes. Refuses, with every reason, one whose pools would
 * not all be the same size: the team, the briefs and the plain answers must be as many as
 * each other, so that four plain answers, four briefed ones, one answer from each member
 * and the list all hold the same number of ideas.
 */
export const parseIdeasDesign = (
  text: string,
  file: string,
): Result<IdeasDesignRecord, string[]> => {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (cause) {
    return err([`${file}: not YAML (${cause instanceof Error ? cause.message : 'unreadable'})`]);
  }
  const parsed = IdeasDesignSchema.safeParse(raw);
  if (!parsed.success) {
    return err(parsed.error.issues.map((i) => `${file}: ${i.path.join('.')}: ${i.message}`));
  }
  const design = parsed.data;
  const problems: string[] = [];
  if (design.team.length !== design.briefs.length || design.team.length !== design.plainAnswers) {
    problems.push(
      `${file}: the team (${String(design.team.length)}), the briefs (${String(design.briefs.length)}) and plainAnswers (${String(design.plainAnswers)}) must be as many as each other, so that every pool holds the same number of ideas`,
    );
  }
  const aliases = [...design.yardsticks.map((y) => y.alias), ...design.team];
  for (const alias of new Set(aliases.filter((a, i) => aliases.indexOf(a) !== i))) {
    problems.push(`${file}: the alias ${alias} is named twice`);
  }
  for (const brief of new Set(design.briefs.filter((b, i) => design.briefs.indexOf(b) !== i))) {
    problems.push(`${file}: the brief ${brief} is named twice`);
  }
  for (const set of new Set(design.sets.filter((s, i) => design.sets.indexOf(s) !== i))) {
    problems.push(`${file}: the set ${set} is named twice`);
  }
  if (problems.length > 0) return err(problems);
  return ok({ ...design, file, sha256: createHash('sha256').update(text).digest('hex') });
};

export const loadIdeasDesign = async (
  file: string,
): Promise<Result<IdeasDesignRecord, string[]>> => {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return err([`cannot read the design file ${file}`]);
  }
  // The hash is of the text as git keeps it, so a checkout with other line ends is the same design.
  return parseIdeasDesign(text.replace(/\r\n/g, '\n'), file.replace(/\\/g, '/'));
};

// ── What a model is asked for ────────────────────────────────────────────────────────────

export type SlotKind = 'plain' | 'brief' | 'list';

/** One answer a model owes on a problem. */
export interface IdeaSlot {
  /** `plain-1` … `plain-4`, `brief-<name>`, `list`: the name its records carry. */
  name: string;
  kind: SlotKind;
  /** How many ideas it is asked for. */
  count: number;
  /** The brief of a briefed answer; null otherwise. */
  brief: string | null;
}

type Shape = Pick<
  IdeasDesign,
  'team' | 'yardsticks' | 'briefs' | 'ideasPerAnswer' | 'plainAnswers'
>;

/** How many ideas a pool holds, whichever way it is made. */
export const poolSize = (design: Pick<IdeasDesign, 'ideasPerAnswer' | 'plainAnswers'>): number =>
  design.ideasPerAnswer * design.plainAnswers;

export const plainSlot = (index: number): string => `plain-${String(index)}`;
export const briefSlot = (brief: string): string => `brief-${brief}`;
export const LIST_SLOT = 'list';

/** Every model that makes answers, in the order they are worked through: the yardsticks, then the team. */
export const aliasesOf = (design: Pick<IdeasDesign, 'team' | 'yardsticks'>): string[] => [
  ...design.yardsticks.map((y) => y.alias),
  ...design.team,
];

/** Whether a model makes the briefed answers: every member does, a yardstick unless it says not. */
export const isBriefed = (
  design: Pick<IdeasDesign, 'team' | 'yardsticks'>,
  alias: string,
): boolean =>
  design.team.includes(alias) || design.yardsticks.some((y) => y.alias === alias && y.briefed);

/** The answers `alias` owes on every problem: the plain ones, the briefed ones, the list. */
export const slotsOf = (design: Shape, alias: string): IdeaSlot[] => [
  ...Array.from({ length: design.plainAnswers }, (_, i): IdeaSlot => ({
    name: plainSlot(i + 1),
    kind: 'plain',
    count: design.ideasPerAnswer,
    brief: null,
  })),
  ...(isBriefed(design, alias)
    ? design.briefs.map((brief): IdeaSlot => ({
        name: briefSlot(brief),
        kind: 'brief',
        count: design.ideasPerAnswer,
        brief,
      }))
    : []),
  { name: LIST_SLOT, kind: 'list', count: poolSize(design), brief: null },
];

/** The output allowance of an answer of `count` ideas. */
export const answerTokens = (design: Pick<IdeasDesign, 'tokensPerIdea'>, count: number): number =>
  count * design.tokensPerIdea;
