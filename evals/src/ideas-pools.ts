import { createHash } from 'node:crypto';

import {
  aliasesOf,
  briefSlot,
  isBriefed,
  LIST_SLOT,
  plainSlot,
  slotsOf,
  type IdeasDesign,
} from './ideas-design';
import { ideaId, ideaText, type AnsweredDraw, type DrawRecord, type Idea } from './ideas-store';

// The pools of ideas that are compared (ADR-0022), each made of answers that exist already:
// nothing is generated for a pool. Pure: draws in, pools out.
//
//   alone-plain    a model's four plain answers
//   alone-briefs   a model's four briefed answers, one per brief
//   alone-list     a model's one list
//   team-plain     plain answer j of each member: one pool per j
//   team-briefs    one briefed answer of each member, each under a different brief: pool j
//                  has member i under brief (i + j) mod n, a Latin square, so over the n
//                  pools every member meets every brief
//
// Every plain answer of a member is in exactly one team-plain pool and every briefed answer
// in exactly one team-briefs pool: a team arm and its members' pools are the same answers,
// grouped another way.

type Shape = Pick<
  IdeasDesign,
  'team' | 'yardsticks' | 'briefs' | 'ideasPerAnswer' | 'plainAnswers'
>;

// ── The answers of a problem ─────────────────────────────────────────────────────────────

export type SlotState =
  | { state: 'answered'; draw: AnsweredDraw; draws: number; voids: number }
  /** Every draw it may take came back void. */
  | { state: 'void'; draws: number; voids: number }
  /** Not settled: a draw is still to be made, or the last one failed. */
  | { state: 'open'; draws: number; voids: number };

/** Where a slot stands, from its draws: the first that is an answer is its answer. */
export const slotState = (draws: readonly DrawRecord[], maxDraws: number): SlotState => {
  const inOrder = [...draws].sort((a, b) => a.index - b.index).filter((d) => d.index <= maxDraws);
  const voids = inOrder.filter((d) => d.outcome === 'void').length;
  const made = inOrder.filter((d) => d.outcome !== 'failed').length;
  const answered = inOrder.find((d): d is AnsweredDraw => d.outcome === 'answered');
  if (answered !== undefined) return { state: 'answered', draw: answered, draws: made, voids };
  return { state: voids >= maxDraws ? 'void' : 'open', draws: made, voids };
};

const slotKey = (alias: string, slot: string): string => `${alias}\u0000${slot}`;

/** The draws of one problem, by the slot they are draws of. */
export const drawsBySlot = (draws: readonly DrawRecord[]): Map<string, DrawRecord[]> => {
  const bySlot = new Map<string, DrawRecord[]>();
  for (const draw of draws) {
    const key = slotKey(draw.alias, draw.slot);
    bySlot.set(key, [...(bySlot.get(key) ?? []), draw]);
  }
  return bySlot;
};

export interface IdeaItem {
  /** `<alias>/<slot>/<n>`: unique within its problem. */
  id: string;
  alias: string;
  slot: string;
  n: number;
  idea: Idea;
  text: string;
}

export interface ProblemAnswers {
  /** Every idea of every answered slot, model by model in the order of work, slot by slot. */
  items: IdeaItem[];
  /** By `slotRef`: the ideas of that slot, when it is answered. */
  bySlot: Map<string, IdeaItem[]>;
  /** Slots with no answer and none to come: every draw was void. */
  voidSlots: { alias: string; slot: string }[];
  /** Slots still to be drawn, or whose last draw failed. */
  openSlots: { alias: string; slot: string }[];
}

export const slotRef = (alias: string, slot: string): string => `${alias}/${slot}`;

/** What the draws of one problem amount to. */
export const problemAnswers = (
  design: Shape & Pick<IdeasDesign, 'maxDraws'>,
  draws: readonly DrawRecord[],
): ProblemAnswers => {
  const grouped = drawsBySlot(draws);
  const answers: ProblemAnswers = { items: [], bySlot: new Map(), voidSlots: [], openSlots: [] };
  for (const alias of aliasesOf(design)) {
    for (const slot of slotsOf(design, alias)) {
      const state = slotState(grouped.get(slotKey(alias, slot.name)) ?? [], design.maxDraws);
      if (state.state === 'void') answers.voidSlots.push({ alias, slot: slot.name });
      if (state.state === 'open') answers.openSlots.push({ alias, slot: slot.name });
      if (state.state !== 'answered') continue;
      const items = state.draw.ideas.map((idea, i): IdeaItem => ({
        id: ideaId(alias, slot.name, i + 1),
        alias,
        slot: slot.name,
        n: i + 1,
        idea,
        text: ideaText(idea),
      }));
      answers.bySlot.set(slotRef(alias, slot.name), items);
      answers.items.push(...items);
    }
  }
  return answers;
};

/** A hash of the ideas something was computed from: other ideas, another hash. */
export const ideasHash = (items: readonly IdeaItem[]): string =>
  createHash('sha256')
    .update(JSON.stringify(items.map((item) => [item.id, item.text])))
    .digest('hex');

// ── The pools ────────────────────────────────────────────────────────────────────────────

export const POOL_KINDS = [
  'alone-plain',
  'alone-briefs',
  'alone-list',
  'team-plain',
  'team-briefs',
] as const;
export type PoolKind = (typeof POOL_KINDS)[number];
export const ALONE_KINDS = ['alone-plain', 'alone-briefs', 'alone-list'] as const;
export type AloneKind = (typeof ALONE_KINDS)[number];

/** The owner of a team pool, where a member's pool has its alias. */
export const TEAM = 'team';

export interface PoolSpec {
  /** `<kind>:<owner>` for a pool that is alone of its kind, `<kind>:team#<j>` for a team pool. */
  id: string;
  kind: PoolKind;
  /** A model's alias, or `team`. */
  owner: string;
  /** 1 for a member's pool; 1 to n for the pools of a team arm. */
  index: number;
  parts: { alias: string; slot: string }[];
}

/** The arm a pool belongs to: its kind and its owner. A team arm has several pools. */
export const armOf = (pool: Pick<PoolSpec, 'kind' | 'owner'>): string =>
  `${pool.kind}:${pool.owner}`;

/** Pool j (from 0) of the Latin square: member i under brief (i + j) mod n. */
export const latinRow = (
  team: readonly string[],
  briefs: readonly string[],
  j: number,
): { alias: string; brief: string }[] =>
  team.flatMap((alias, i) => {
    const brief = briefs[(i + j) % briefs.length];
    return brief === undefined ? [] : [{ alias, brief }];
  });

/** Every pool of a design, in a fixed order: each model's own, then the two team arms. */
export const poolSpecs = (design: Shape): PoolSpec[] => {
  const specs: PoolSpec[] = [];
  const plain = Array.from({ length: design.plainAnswers }, (_, i) => plainSlot(i + 1));
  for (const alias of aliasesOf(design)) {
    specs.push({
      id: `alone-plain:${alias}`,
      kind: 'alone-plain',
      owner: alias,
      index: 1,
      parts: plain.map((slot) => ({ alias, slot })),
    });
    if (isBriefed(design, alias)) {
      specs.push({
        id: `alone-briefs:${alias}`,
        kind: 'alone-briefs',
        owner: alias,
        index: 1,
        parts: design.briefs.map((brief) => ({ alias, slot: briefSlot(brief) })),
      });
    }
    specs.push({
      id: `alone-list:${alias}`,
      kind: 'alone-list',
      owner: alias,
      index: 1,
      parts: [{ alias, slot: LIST_SLOT }],
    });
  }
  plain.forEach((slot, j) => {
    specs.push({
      id: `team-plain:${TEAM}#${String(j + 1)}`,
      kind: 'team-plain',
      owner: TEAM,
      index: j + 1,
      parts: design.team.map((alias) => ({ alias, slot })),
    });
  });
  design.briefs.forEach((_, j) => {
    specs.push({
      id: `team-briefs:${TEAM}#${String(j + 1)}`,
      kind: 'team-briefs',
      owner: TEAM,
      index: j + 1,
      parts: latinRow(design.team, design.briefs, j).map(({ alias, brief }) => ({
        alias,
        slot: briefSlot(brief),
      })),
    });
  });
  return specs;
};

export interface ResolvedPool {
  spec: PoolSpec;
  /** Its ideas, part by part; null when a part has no answer, and the pool is void. */
  items: IdeaItem[] | null;
  missing: { alias: string; slot: string }[];
}

export const resolvePool = (
  spec: PoolSpec,
  answers: Pick<ProblemAnswers, 'bySlot'>,
): ResolvedPool => {
  const missing = spec.parts.filter((part) => !answers.bySlot.has(slotRef(part.alias, part.slot)));
  return {
    spec,
    items:
      missing.length > 0
        ? null
        : spec.parts.flatMap((part) => answers.bySlot.get(slotRef(part.alias, part.slot)) ?? []),
    missing,
  };
};
