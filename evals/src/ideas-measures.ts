// What is measured of a pool of ideas, and how two arms are compared (ADR-0022). Pure
// arithmetic: ideas come in as positions, with a distance between any two and a rating for
// each.
//
// Two ideas are the same idea when their distance is at or under a threshold. Within a pool
// they are grouped by complete linkage: two groups are joined only while every idea of one
// is within the threshold of every idea of the other, so no chain of near neighbours ever
// joins two ideas that are far apart. A pool's figures depend on nothing outside the pool.

export type Distance = (i: number, j: number) => number;

/**
 * Groups of positions 0 to n-1, each a set of ideas every two of which are within
 * `threshold`. Agglomerative, complete linkage: the two groups whose farthest pair is
 * closest are joined first, while that pair is within the threshold. Ties go to the pair of
 * groups that comes first, so the same input always gives the same groups.
 */
export const completeLinkage = (n: number, distance: Distance, threshold: number): number[][] => {
  let groups: number[][] = Array.from({ length: n }, (_, i) => [i]);
  const farthest = (a: readonly number[], b: readonly number[]): number => {
    let worst = 0;
    for (const i of a) for (const j of b) worst = Math.max(worst, distance(i, j));
    return worst;
  };
  for (;;) {
    let best: { a: number; b: number; d: number } | null = null;
    for (let a = 0; a < groups.length; a += 1) {
      for (let b = a + 1; b < groups.length; b += 1) {
        const d = farthest(groups[a] ?? [], groups[b] ?? []);
        if (d <= threshold && (best === null || d < best.d)) best = { a, b, d };
      }
    }
    if (best === null) return groups;
    const { a, b } = best;
    groups = [
      ...groups.slice(0, a),
      [...(groups[a] ?? []), ...(groups[b] ?? [])].sort((x, y) => x - y),
      ...groups.slice(a + 1, b),
      ...groups.slice(b + 1),
    ];
  }
};

export interface PoolMeasures {
  ideas: number;
  /** Groups: the ideas of the pool, the same idea counted once. */
  distinct: number;
  /** The mean distance between two ideas of the pool. */
  meanDistance: number;
  /** The headline: groups holding an idea rated good or better. Null while an idea is unrated. */
  distinctGood: number | null;
  /** Ideas rated good or better, however alike. */
  good: number | null;
  meanRating: number | null;
  /**
   * Good groups with no idea within the threshold of any idea of another model: what this
   * pool has that the others' answers do not. Null when not asked for, or unrated.
   */
  ownGood: number | null;
  /** The groups, as positions in the pool. */
  groups: number[][];
}

export interface PoolInput {
  /** How many ideas the pool holds; positions are 0 to n-1. */
  n: number;
  distance: Distance;
  /** The rating of the idea at a position; null when it has none yet. */
  rating: (i: number) => number | null;
  threshold: number;
  /** An idea rated this or more is good. */
  goodRating: number;
  /**
   * For `ownGood`: the least distance from the idea at a position to any idea of another
   * model on the problem. Left out, `ownGood` is null.
   */
  nearestOther?: (i: number) => number;
}

export const measurePool = (input: PoolInput): PoolMeasures => {
  const { n, distance, threshold } = input;
  const groups = completeLinkage(n, distance, threshold);
  let total = 0;
  let count = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      total += distance(i, j);
      count += 1;
    }
  }
  const ratings = Array.from({ length: n }, (_, i) => input.rating(i));
  const rated = ratings.every((r): r is number => r !== null);
  const isGood = (i: number): boolean => (ratings[i] ?? -1) >= input.goodRating;
  const goodGroups = groups.filter((group) => group.some(isGood));
  const nearestOther = input.nearestOther;
  return {
    ideas: n,
    distinct: groups.length,
    meanDistance: count === 0 ? 0 : total / count,
    distinctGood: rated ? goodGroups.length : null,
    good: rated ? ratings.filter((_, i) => isGood(i)).length : null,
    meanRating: rated && n > 0 ? ratings.reduce((sum, r) => sum + r, 0) / n : null,
    ownGood:
      rated && nearestOther !== undefined
        ? goodGroups.filter((group) => group.every((i) => nearestOther(i) > threshold)).length
        : null,
    groups,
  };
};

// ── Figures of an arm, and comparisons between arms ──────────────────────────────────────

export const MEASURES = [
  'distinctGood',
  'distinct',
  'meanDistance',
  'meanRating',
  'ownGood',
] as const;
export type Measure = (typeof MEASURES)[number];

export type Figures = Record<Measure, number | null>;

const meanOf = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * An arm's figures on one problem: the mean over its pools. Null for a measure when the
 * arm has no pool there, when one of its pools is void (`null` in the list), or when one
 * lacks the measure: a team arm is the mean of all its pools or it is nothing.
 */
export const armFigures = (pools: readonly (PoolMeasures | null)[]): Figures => {
  const figure = (measure: Measure): number | null => {
    const values = pools.map((pool) => (pool === null ? null : pool[measure]));
    return values.length > 0 && values.every((v): v is number => v !== null)
      ? meanOf(values)
      : null;
  };
  return {
    distinctGood: figure('distinctGood'),
    distinct: figure('distinct'),
    meanDistance: figure('meanDistance'),
    meanRating: figure('meanRating'),
    ownGood: figure('ownGood'),
  };
};

export interface Summary {
  /** Problems with a value. */
  n: number;
  mean: number | null;
  /** The spread over problems (sample standard deviation); null with fewer than two. */
  sd: number | null;
}

export const summarise = (values: readonly (number | null)[]): Summary => {
  const present = values.filter((v): v is number => v !== null);
  if (present.length === 0) return { n: 0, mean: null, sd: null };
  const mean = meanOf(present);
  return {
    n: present.length,
    mean,
    sd:
      present.length < 2
        ? null
        : Math.sqrt(
            present.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (present.length - 1),
          ),
  };
};

export type Verdict = 'ahead' | 'behind' | 'not established' | 'no data';

export interface Comparison {
  /** Problems where both sides have a value. */
  n: number;
  /** Problems left out because one side has none there. */
  leftOut: number;
  /** The mean of the first minus the second, problem by problem. */
  mean: number | null;
  /** The standard error of that mean; null with fewer than two problems. */
  se: number | null;
  /** The mean in standard errors. */
  ratio: number | null;
  verdict: Verdict;
}

/** The line this project draws: a difference inside it is not established. */
export const STANDARD_ERRORS = 2;

/**
 * The first series minus the second, paired by problem. Ahead or behind only when the mean
 * difference is more than two standard errors from zero; a difference that is the same on
 * every problem has no error at all, and stands as it is unless it is zero.
 */
export const compare = (
  first: readonly (number | null)[],
  second: readonly (number | null)[],
): Comparison => {
  const differences: number[] = [];
  const length = Math.max(first.length, second.length);
  for (let i = 0; i < length; i += 1) {
    const a = first[i] ?? null;
    const b = second[i] ?? null;
    if (a !== null && b !== null) differences.push(a - b);
  }
  const leftOut = length - differences.length;
  const { n, mean, sd } = summarise(differences);
  if (mean === null) return { n, leftOut, mean, se: null, ratio: null, verdict: 'no data' };
  const se = sd === null ? null : sd / Math.sqrt(n);
  if (se === null) return { n, leftOut, mean, se, ratio: null, verdict: 'not established' };
  if (se === 0) {
    return {
      n,
      leftOut,
      mean,
      se,
      ratio: null,
      verdict: mean > 0 ? 'ahead' : mean < 0 ? 'behind' : 'not established',
    };
  }
  const ratio = mean / se;
  return {
    n,
    leftOut,
    mean,
    se,
    ratio,
    verdict:
      ratio > STANDARD_ERRORS ? 'ahead' : ratio < -STANDARD_ERRORS ? 'behind' : 'not established',
  };
};

/** The mean of several series, problem by problem, over those that have a value there. */
export const meanSeries = (series: readonly (readonly (number | null)[])[]): (number | null)[] => {
  const length = Math.max(0, ...series.map((s) => s.length));
  return Array.from({ length }, (_, i) => {
    const present = series.map((s) => s[i] ?? null).filter((v): v is number => v !== null);
    return present.length === 0 ? null : meanOf(present);
  });
};

/** One series minus another, problem by problem; null where either has no value. */
export const minus = (
  first: readonly (number | null)[],
  second: readonly (number | null)[],
): (number | null)[] =>
  Array.from({ length: Math.max(first.length, second.length) }, (_, i) => {
    const a = first[i] ?? null;
    const b = second[i] ?? null;
    return a === null || b === null ? null : a - b;
  });

export interface BestKind<K extends string> {
  kind: K;
  mean: number;
  n: number;
}

/**
 * The kind of pool a model does best with: the highest mean over the problems. A tie goes
 * to the kind named first. Null when it has no value of any kind.
 */
export const bestKind = <K extends string>(
  kinds: readonly { kind: K; values: readonly (number | null)[] }[],
): BestKind<K> | null => {
  let best: BestKind<K> | null = null;
  for (const { kind, values } of kinds) {
    const { n, mean } = summarise(values);
    if (mean !== null && (best === null || mean > best.mean)) best = { kind, mean, n };
  }
  return best;
};

export interface BestMember<K extends string> extends BestKind<K> {
  alias: string;
}

/**
 * The best member: the one whose best kind of pool has the highest mean. A tie goes to the
 * member named first in the team.
 */
export const bestMember = <K extends string>(
  members: readonly {
    alias: string;
    kinds: readonly { kind: K; values: readonly (number | null)[] }[];
  }[],
): BestMember<K> | null => {
  let best: BestMember<K> | null = null;
  for (const member of members) {
    const kind = bestKind(member.kinds);
    if (kind !== null && (best === null || kind.mean > best.mean)) {
      best = { alias: member.alias, ...kind };
    }
  }
  return best;
};

export interface TwoByTwo {
  /** The four cells, each a series over problems. */
  cells: {
    oneModelOnePrompt: (number | null)[];
    oneModelFourBriefs: (number | null)[];
    fourModelsOnePrompt: (number | null)[];
    fourModelsFourBriefs: (number | null)[];
  };
  /** Four models against one, under one prompt, under four briefs, and over both. */
  models: { onePrompt: Comparison; fourBriefs: Comparison; main: Comparison };
  /** Four briefs against one prompt, with one model, with four, and over both. */
  briefs: { oneModel: Comparison; fourModels: Comparison; main: Comparison };
  /** What four models add under four briefs beyond what they add under one prompt. */
  interaction: Comparison;
}

const zeros = (length: number): number[] => Array.from({ length }, () => 0);

/**
 * One model or four, against one prompt or four briefs. The cells with one model are the
 * mean of the members' own pools, so each cell is made of the same answers as the cell
 * beside it, grouped another way.
 */
export const twoByTwo = (cells: TwoByTwo['cells']): TwoByTwo => {
  const modelsOnePrompt = minus(cells.fourModelsOnePrompt, cells.oneModelOnePrompt);
  const modelsFourBriefs = minus(cells.fourModelsFourBriefs, cells.oneModelFourBriefs);
  const briefsOneModel = minus(cells.oneModelFourBriefs, cells.oneModelOnePrompt);
  const briefsFourModels = minus(cells.fourModelsFourBriefs, cells.fourModelsOnePrompt);
  const half = (a: (number | null)[], b: (number | null)[]): (number | null)[] =>
    a.map((value, i) => {
      const other = b[i] ?? null;
      return value === null || other === null ? null : (value + other) / 2;
    });
  const against = (series: (number | null)[]): Comparison => compare(series, zeros(series.length));
  return {
    cells,
    models: {
      onePrompt: against(modelsOnePrompt),
      fourBriefs: against(modelsFourBriefs),
      main: against(half(modelsOnePrompt, modelsFourBriefs)),
    },
    briefs: {
      oneModel: against(briefsOneModel),
      fourModels: against(briefsFourModels),
      main: against(half(briefsOneModel, briefsFourModels)),
    },
    interaction: against(minus(modelsFourBriefs, modelsOnePrompt)),
  };
};
