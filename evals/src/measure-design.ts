import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { err, ok, type Result } from '@team/core';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

import {
  armRef,
  MAX_DRAWS_PER_RUN,
  parseAnyArm,
  sameArm,
  type Arm,
  type DesignRecord,
  type VersusSpec,
} from './measure-store';
import { THINKING_ROOM_TOKENS } from './strategies';

// The design of a measurement as a file (ADR-0020): what `pnpm eval:measure generate
// --design <file>` reads once, when the measurement is first made, and copies into the
// manifest. It says what the command line's flags say (the arms, the runs, the profile, what
// it is shown beside) and what they cannot: an arm with a cap of its own, a screen of single
// calls, the refine arms whose first rewrite is scored, a second judge and the arms it
// scores, and every comparison the report is to make. The comparisons are in the file so
// that they are fixed before any result exists.
//
//   profile: cheap                    # whose judge scores and whose baseline model sizes
//   runs: 2                           # of each sample and refine arm per problem
//   beside: [closing, strategies]     # earlier measurements, read and never written to
//   arms:                             # in the order they are worked through
//     - refine:haiku-think
//     - call:sonnet-think
//     - draft:local                   # a screen arm: the first draw that is not void, one run
//   screenDraws: 3                    # the draws a screen arm may take for its one answer
//   answerCaps: { call:sonnet-think: 0.23 }
//   firstRewrites: [refine:haiku, refine:haiku-think]
//   secondJudge: { alias: sonnet-think, arms: [draft:haiku, refine:haiku] }
//   comparisons:
//     - { group: '1', arm: refine:haiku-think, against: draft:haiku-think, pairing: run }
//     - { group: '2', arm: call:sonnet-think, against: [call:sonnet, refine:haiku] }

export const DEFAULT_DESIGNS_DIR = 'evals/measurements';

const ArmName = z.string().min(1);

export const DesignFileSchema = z.strictObject({
  profile: z.string().min(1),
  runs: z.int().min(1),
  /** The cap on one answer; the command line's default when the file does not say. */
  runCapUsd: z.number().positive().optional(),
  beside: z.array(z.string().min(1)).default([]),
  arms: z.array(ArmName).min(1),
  /** The draws a screen arm may take on a problem; the pool's own limit when the file does not say. */
  screenDraws: z.int().min(1).max(MAX_DRAWS_PER_RUN).optional(),
  answerCaps: z.record(z.string(), z.number().positive()).default({}),
  firstRewrites: z.array(ArmName).default([]),
  secondJudge: z
    .strictObject({
      alias: z.string().min(1),
      scores: z.int().min(1).default(1),
      thinkingRoomTokens: z.int().nonnegative().default(THINKING_ROOM_TOKENS),
      arms: z.array(ArmName).min(1),
    })
    .nullable()
    .default(null),
  comparisons: z
    .array(
      z.strictObject({
        group: z.string().min(1),
        arm: ArmName,
        /** One arm, or several: one comparison each. */
        against: z.union([ArmName, z.array(ArmName).min(1)]),
        pairing: z.enum(['run', 'problem']).default('problem'),
      }),
    )
    .default([]),
});
export type DesignFile = z.infer<typeof DesignFileSchema>;

/** A design, read and checked: what the manifest of a new measurement is made from. */
export interface MeasurementDesign {
  profile: string;
  runs: number;
  runCapUsd: number | null;
  /** In the order they are worked through. A `draft:` arm here is a screen arm. */
  arms: Arm[];
  /** Everything else, as the manifest keeps it. */
  record: DesignRecord;
}

const GENERATED: readonly Arm['kind'][] = ['call', 'swarm', 'sample', 'refine', 'draft'];

/**
 * The design a file's content describes. `runs` overrides the file's, for a rehearsal that
 * takes one run where the measurement takes two. Refuses, with every reason, a design
 * that names an arm it cannot parse, asks for an arm twice, gives a cap to an arm it does
 * not have, or asks for `draft:<alias>` beside an arm that already derives it.
 */
export const parseDesign = (
  text: string,
  file: string,
  runs?: number,
): Result<MeasurementDesign, string[]> => {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (cause) {
    return err([`${file}: not YAML (${cause instanceof Error ? cause.message : 'unreadable'})`]);
  }
  const parsed = DesignFileSchema.safeParse(raw);
  if (!parsed.success) {
    return err(parsed.error.issues.map((i) => `${file}: ${i.path.join('.')}: ${i.message}`));
  }
  const design = parsed.data;
  const problems: string[] = [];
  const armOf = (name: string, where: string): Arm | null => {
    const arm = parseAnyArm(name);
    if (arm.ok) return arm.value;
    problems.push(`${file}: ${where}: ${arm.error}`);
    return null;
  };

  const arms: Arm[] = [];
  for (const name of design.arms) {
    const arm = armOf(name, 'arms');
    if (arm === null) continue;
    if (!GENERATED.includes(arm.kind)) {
      problems.push(`${file}: arms: ${name} is derived from a refine arm, never asked for`);
    } else if (arms.some((a) => sameArm(a, arm))) {
      problems.push(`${file}: arms names ${name} twice`);
    } else arms.push(arm);
  }
  // A screen arm is one run of the pool for its alias: an arm that drafts on the same alias
  // already derives `draft:<alias>` from its own runs, and the two would be one name.
  const drafting = new Set(
    arms.flatMap((a) => (a.kind === 'sample' ? [a.alias] : a.kind === 'refine' ? [a.writer] : [])),
  );
  const runsBy: Record<string, number> = {};
  const maxDrawsBy: Record<string, number> = {};
  for (const arm of arms) {
    if (arm.kind !== 'draft') continue;
    if (design.screenDraws !== undefined) maxDrawsBy[armRef(arm)] = design.screenDraws;
    if (drafting.has(arm.alias)) {
      problems.push(
        `${file}: arms: ${armRef(arm)} is already derived from the arm that drafts on \`${arm.alias}\``,
      );
    }
    runsBy[armRef(arm)] = 1;
  }
  for (const name of Object.keys(design.answerCaps)) {
    if (!arms.some((a) => armRef(a) === name)) {
      problems.push(`${file}: answerCaps names ${name}, which is not one of the arms`);
    }
  }
  const firstRewrites: Arm[] = [];
  for (const name of design.firstRewrites) {
    const arm = armOf(name, 'firstRewrites');
    if (arm === null) continue;
    if (arm.kind !== 'refine') {
      problems.push(`${file}: firstRewrites: ${name} is not a refine arm`);
    } else if (!firstRewrites.some((a) => sameArm(a, arm))) firstRewrites.push(arm);
  }
  const judged: Arm[] = [];
  for (const name of design.secondJudge?.arms ?? []) {
    const arm = armOf(name, 'secondJudge.arms');
    if (arm !== null && !judged.some((a) => sameArm(a, arm))) judged.push(arm);
  }
  const versus: VersusSpec[] = [];
  for (const comparison of design.comparisons) {
    const arm = armOf(comparison.arm, 'comparisons');
    const others =
      typeof comparison.against === 'string' ? [comparison.against] : comparison.against;
    for (const name of others) {
      const against = armOf(name, 'comparisons');
      if (arm === null || against === null) continue;
      if (sameArm(arm, against)) {
        problems.push(`${file}: comparisons: ${name} is set against itself`);
      } else {
        versus.push({ group: comparison.group, arm, against, pairing: comparison.pairing });
      }
    }
  }
  if (problems.length > 0) return err(problems);
  return ok({
    profile: design.profile,
    runs: runs ?? design.runs,
    runCapUsd: design.runCapUsd ?? null,
    arms,
    record: {
      file,
      sha256: createHash('sha256').update(text).digest('hex'),
      beside: design.beside,
      runsBy,
      maxDrawsBy,
      answerCaps: design.answerCaps,
      firstRewrites,
      secondJudge:
        design.secondJudge === null
          ? null
          : {
              alias: design.secondJudge.alias,
              scores: design.secondJudge.scores,
              thinkingRoomTokens: design.secondJudge.thinkingRoomTokens,
              arms: judged,
              capUsd: null,
            },
      versus,
    },
  });
};

export const loadDesign = async (
  file: string,
  runs?: number,
): Promise<Result<MeasurementDesign, string[]>> => {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return err([`cannot read the design file ${file}`]);
  }
  // The hash is of the text as git keeps it, so a checkout with other line ends is the same design.
  return parseDesign(text.replace(/\r\n/g, '\n'), file.replace(/\\/g, '/'), runs);
};

/** Every arm a design's record points at without generating it: what must exist somewhere. */
export const armsReferred = (record: DesignRecord): Arm[] => {
  const all = [
    ...record.firstRewrites,
    ...(record.secondJudge?.arms ?? []),
    ...record.versus.flatMap((v) => [v.arm, v.against]),
  ];
  return all.filter((arm, i) => all.findIndex((a) => sameArm(a, arm)) === i);
};
