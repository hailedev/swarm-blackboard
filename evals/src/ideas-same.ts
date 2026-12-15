import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { err, ok, type Result } from '@team/core';
import { parse as parseYaml } from 'yaml';

import type { IdeasDesign } from './ideas-design';
import { poolSpecs, resolvePool, type IdeaItem, type ProblemAnswers } from './ideas-pools';
import { textKey } from './ideas-store';
import {
  PAIR_KINDS,
  SameIdeaRulesSchema,
  type JudgedBatchRecord,
  type JudgePair,
  type JudgePlan,
  type PairKind,
  type SameIdeaRecord,
  type SameIdeaRules,
} from './ideas-same-schema';
import { mulberry32 } from './judge';

export {
  JudgedBatchRecordSchema,
  JudgePairSchema,
  JudgePlanSchema,
  PAIR_KINDS,
  SameIdeaRecordSchema,
  SameIdeaRulesSchema,
} from './ideas-same-schema';
export type {
  JudgedBatchRecord,
  JudgePair,
  JudgePlan,
  PairKind,
  SameIdeaRecord,
  SameIdeaRules,
} from './ideas-same-schema';

// Whether two ideas are the same idea (ADR-0024). The rehearsal showed that one line of
// embedding distance cannot say: at one distance two ideas of one model are rarely the same
// idea and two ideas of different models often are. So for the count the verdict rests on,
// a judge decides: every pair of ideas that share a pool, are both rated good and lie under
// an upper edge of distance is judged, once; over the edge a pair is different. Distance
// only says which pairs need no judging.
//
// Everything else (counts not limited to good ideas, comparisons across pools) goes by
// distance, with a line for each kind of pair fitted from the pairs the judge has judged,
// and is rougher.

export const pairKind = (
  a: Pick<IdeaItem, 'alias' | 'slot'>,
  b: Pick<IdeaItem, 'alias' | 'slot'>,
): PairKind =>
  a.alias !== b.alias ? 'two-models' : a.slot === b.slot ? 'same-answer' : 'same-model';

/** The kind of a pair from its two idea ids (`<alias>/<slot>/<n>`). */
export const pairKindOfIds = (a: string, b: string): PairKind => {
  const [aAlias, aSlot] = a.split('/');
  const [bAlias, bSlot] = b.split('/');
  return aAlias !== bAlias ? 'two-models' : aSlot === bSlot ? 'same-answer' : 'same-model';
};

/** A pair by its two idea ids, whichever way round it is given. */
export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** The distance over which a pair of this kind is different without being judged. */
export const edgeFor = (rules: Pick<SameIdeaRules, 'edge'>, kind: PairKind): number =>
  typeof rules.edge === 'number' ? rules.edge : rules.edge[kind];

export const parseSameIdeaRules = (
  text: string,
  file: string,
): Result<SameIdeaRecord, string[]> => {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (cause) {
    return err([`${file}: not YAML (${cause instanceof Error ? cause.message : 'unreadable'})`]);
  }
  const parsed = SameIdeaRulesSchema.safeParse(raw);
  if (!parsed.success) {
    return err(parsed.error.issues.map((i) => `${file}: ${i.path.join('.')}: ${i.message}`));
  }
  return ok({ ...parsed.data, file, sha256: createHash('sha256').update(text).digest('hex') });
};

export const loadSameIdeaRules = async (
  file: string,
): Promise<Result<SameIdeaRecord, string[]>> => {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return err([`cannot read the rules file ${file}`]);
  }
  return parseSameIdeaRules(text.replace(/\r\n/g, '\n'), file.replace(/\\/g, '/'));
};

// ── The pairs that share a pool ──────────────────────────────────────────────────────────

export interface PoolPair {
  a: IdeaItem;
  b: IdeaItem;
  kind: PairKind;
}

/**
 * Every pair of ideas of a problem that are together in at least one pool, once, in a fixed
 * order. Two ideas with the same text are one text, not a pair.
 */
export const poolPairs = (
  design: Pick<IdeasDesign, 'team' | 'yardsticks' | 'briefs' | 'ideasPerAnswer' | 'plainAnswers'>,
  answers: Pick<ProblemAnswers, 'bySlot'>,
): PoolPair[] => {
  const seen = new Set<string>();
  const pairs: PoolPair[] = [];
  for (const spec of poolSpecs(design)) {
    const items = resolvePool(spec, answers).items;
    if (items === null) continue;
    const keys = items.map((item) => textKey(item.idea));
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i];
        const b = items[j];
        if (a === undefined || b === undefined || keys[i] === keys[j]) continue;
        const key = pairKey(a.id, b.id);
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push({ a, b, kind: pairKind(a, b) });
      }
    }
  }
  return pairs;
};

/**
 * The pairs a judge is to be shown: those that share a pool, are under the edge of their
 * kind, and (when `rating` is given) have both ideas rated good.
 */
export const pairsToJudge = (input: {
  pairs: readonly PoolPair[];
  distance(a: string, b: string): number;
  rules: Pick<SameIdeaRules, 'edge'>;
  /** The rating of an idea, and from which rating it is good; left out, every pair under the edge. */
  good?: { rating(id: string): number | undefined; from: number };
}): JudgePair[] =>
  input.pairs.flatMap(({ a, b, kind }) => {
    const good = input.good;
    if (good !== undefined) {
      if ((good.rating(a.id) ?? -1) < good.from || (good.rating(b.id) ?? -1) < good.from) return [];
    }
    const distance = input.distance(a.id, b.id);
    return distance < edgeFor(input.rules, kind) ? [{ a: a.id, b: b.id, distance, kind }] : [];
  });

// ── The plan of a problem's judging, and its records ─────────────────────────────────────

const hashOf = (text: string): number => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

/** The hash of which ideas are good: the pairs to judge follow from it. */
export const goodHash = (goodIds: readonly string[]): string =>
  createHash('sha256')
    .update(JSON.stringify([...goodIds].sort()))
    .digest('hex');

const inBatches = <T>(items: readonly T[], batchSize: number): T[][] => {
  const count = Math.max(1, Math.ceil(items.length / batchSize));
  const batches: T[][] = [];
  let start = 0;
  for (let batch = 1; batch <= count && start < items.length; batch += 1) {
    const size = Math.ceil((items.length - start) / (count - batch + 1));
    batches.push(items.slice(start, start + size));
    start += size;
  }
  return batches;
};

/**
 * The batches of one problem: every pair once, in an order drawn from the seed, in batches
 * of about the same size; then `repeats` of those pairs again, drawn by the seed, in
 * batches of their own, so that each is judged a second time in other company.
 */
export const makeJudgePlan = (input: {
  problemId: string;
  pairs: readonly JudgePair[];
  seed: number;
  batchSize: number;
  repeats: number;
  hashes: Pick<JudgePlan, 'ideasSha256' | 'goodSha256' | 'rulesSha256'>;
  at: string;
}): JudgePlan => {
  const rng = mulberry32((input.seed ^ hashOf(`judge:${input.problemId}`)) >>> 0);
  const shuffled = input.pairs
    .map((pair) => ({ pair, order: rng(), flipped: rng() < 0.5 }))
    .sort((x, y) => x.order - y.order);
  const again = shuffled
    .map((entry) => ({ ...entry, order: rng(), flipped: rng() < 0.5 }))
    .sort((x, y) => x.order - y.order)
    .slice(0, Math.min(input.repeats, shuffled.length));
  const numbered = (
    groups: { pair: JudgePair; flipped: boolean }[][],
    repeat: boolean,
    from: number,
  ): JudgePlan['batches'] =>
    groups.map((group, i) => ({
      batch: from + i,
      repeat,
      pairs: group.map(({ pair, flipped }, n) => ({ ...pair, n: n + 1, flipped })),
    }));
  const first =
    shuffled.length === 0 ? [] : numbered(inBatches(shuffled, input.batchSize), false, 1);
  const second =
    again.length === 0 ? [] : numbered(inBatches(again, input.batchSize), true, first.length + 1);
  return {
    problemId: input.problemId,
    at: input.at,
    seed: input.seed,
    ...input.hashes,
    batches: [...first, ...second],
  };
};

// ── What the judge said ──────────────────────────────────────────────────────────────────

export interface Verdicts {
  /** By pair: the first judgment, the one that counts. */
  first: Map<string, boolean>;
  /** The pairs judged twice, with both judgments. */
  repeated: { pair: JudgePair; first: boolean; second: boolean }[];
  /** Every pair judged, with its first judgment. */
  judged: { pair: JudgePair; same: boolean }[];
  /** Pairs the plan holds that have no first judgment yet. */
  pending: number;
}

/** The judgments of one problem, from its plan and the batches judged so far. */
export const verdictsOf = (
  plan: JudgePlan | undefined,
  batches: readonly JudgedBatchRecord[],
): Verdicts => {
  const verdicts: Verdicts = { first: new Map(), repeated: [], judged: [], pending: 0 };
  if (plan === undefined) return verdicts;
  const recordOf = (batch: number): JudgedBatchRecord | undefined =>
    batches.find((b) => b.problemId === plan.problemId && b.batch === batch);
  const seconds: { pair: JudgePair; second: boolean }[] = [];
  for (const { batch, repeat, pairs } of plan.batches) {
    const record = recordOf(batch);
    for (const pair of pairs) {
      const same =
        record?.outcome === 'judged'
          ? record.judgements.find((j) => j.n === pair.n)?.same
          : undefined;
      if (same === undefined) {
        if (!repeat) verdicts.pending += 1;
        continue;
      }
      if (repeat) seconds.push({ pair, second: same });
      else {
        verdicts.first.set(pairKey(pair.a, pair.b), same);
        verdicts.judged.push({ pair, same });
      }
    }
  }
  for (const { pair, second } of seconds) {
    const first = verdicts.first.get(pairKey(pair.a, pair.b));
    if (first !== undefined) verdicts.repeated.push({ pair, first, second });
  }
  return verdicts;
};

// ── A line of distance for each kind of pair ─────────────────────────────────────────────

export interface KindLine {
  kind: PairKind;
  judged: number;
  same: number;
  /**
   * The distance under which there are as many judged pairs of this kind as the judge called
   * the same; null when it judged none of this kind the same, or none at all.
   */
  line: number | null;
  /** At that line: the share of same pairs under it, and of different pairs over it. */
  sameWithin: number | null;
  differentBeyond: number | null;
}

/**
 * The line for one kind of pair: a count made by distance is right on average when the line
 * calls as many pairs the same as the judge did. With every judged pair the same, the line
 * is the edge: beyond it pairs are different by rule.
 */
export const fitCountLine = (
  kind: PairKind,
  judged: readonly { distance: number; same: boolean }[],
  edge: number,
): KindLine => {
  const same = judged.filter((pair) => pair.same).length;
  const none: KindLine = {
    kind,
    judged: judged.length,
    same,
    line: null,
    sameWithin: null,
    differentBeyond: null,
  };
  if (same === 0) return none;
  const sorted = judged.map((pair) => pair.distance).sort((x, y) => x - y);
  const below = sorted[same - 1] ?? 0;
  const above = sorted[same];
  const line = above === undefined ? edge : (below + above) / 2;
  const different = judged.length - same;
  return {
    ...none,
    line,
    sameWithin: judged.filter((pair) => pair.same && pair.distance <= line).length / same,
    differentBeyond:
      different === 0
        ? null
        : judged.filter((pair) => !pair.same && pair.distance > line).length / different,
  };
};

/** A line for each kind of pair, from every pair judged. */
export const fitLines = (
  judged: readonly { pair: Pick<JudgePair, 'distance' | 'kind'>; same: boolean }[],
  rules: Pick<SameIdeaRules, 'edge'>,
): KindLine[] =>
  PAIR_KINDS.map((kind) =>
    fitCountLine(
      kind,
      judged
        .filter((entry) => entry.pair.kind === kind)
        .map((entry) => ({ distance: entry.pair.distance, same: entry.same })),
      edgeFor(rules, kind),
    ),
  );

/**
 * How far apart two ideas are relative to the line of their kind: at or under 1 they are
 * the same idea by distance. With no line for the kind, only ideas at no distance are.
 */
export const ratioOf = (lines: readonly KindLine[], kind: PairKind, distance: number): number => {
  const line = lines.find((l) => l.kind === kind)?.line ?? null;
  return line === null || line <= 0
    ? distance === 0
      ? 0
      : Number.POSITIVE_INFINITY
    : distance / line;
};
