import {
  aliasesOf,
  isBriefed,
  slotsOf,
  type IdeasDesignRecord,
  type SlotKind,
} from './ideas-design';
import {
  armFigures,
  bestKind,
  bestMember,
  compare,
  completeLinkage,
  meanSeries,
  measurePool,
  MEASURES,
  summarise,
  twoByTwo,
  type BestMember,
  type Comparison,
  type Figures,
  type Measure,
  type PoolMeasures,
  type Summary,
  type TwoByTwo,
} from './ideas-measures';
import {
  ALONE_KINDS,
  armOf,
  drawsBySlot,
  ideasHash,
  poolSpecs,
  problemAnswers,
  resolvePool,
  slotState,
  TEAM,
  type AloneKind,
  type IdeaItem,
  type PoolKind,
  type PoolSpec,
  type ProblemAnswers,
} from './ideas-pools';
import type { IdeaProblem } from './ideas-problems';
import { ratingsOf } from './ideas-rate';
import {
  decodeDistances,
  type DistancesRecord,
  type DrawRecord,
  type IdeasManifest,
  type PairBatchRecord,
  type RatingBatchRecord,
  type RatingPlan,
  type ThresholdRecord,
} from './ideas-store';
import { wordCount } from './words';

// Everything the report of a measurement of idea pools says, computed from its records
// (ADR-0022). Pure: records in, figures out. The rendering is ideas-report.ts.

export interface SummaryInput {
  manifest: IdeasManifest;
  /** The measurement's problems, in file order. */
  problems: readonly IdeaProblem[];
  draws: readonly DrawRecord[];
  distances: readonly DistancesRecord[];
  plans: readonly RatingPlan[];
  ratingBatches: readonly RatingBatchRecord[];
  pairBatches: readonly PairBatchRecord[];
  /** The threshold fitted in this folder, when a rehearsal fitted one. */
  fitted: ThresholdRecord | undefined;
}

export interface ProblemRow {
  id: string;
  title: string;
  field: string;
  set: IdeaProblem['set'];
  ideas: number;
  voidSlots: { alias: string; slot: string }[];
  openSlots: { alias: string; slot: string }[];
  /** Its distances are of its ideas as they stand. */
  embedded: boolean;
  /** Every idea has a rating. */
  rated: boolean;
  ratedIdeas: number;
  batches: { planned: number; rated: number; failed: number };
}

export interface GenerationRow {
  alias: string;
  model: string;
  local: boolean;
  /** Slots it owes over every problem, and where they stand. */
  slots: number;
  answered: number;
  voidSlots: number;
  openSlots: number;
  /** Calls made that came back, and how many of those were void; calls that failed. */
  draws: number;
  voidDraws: number;
  failedDraws: number;
  /** By kind of answer: draws made and void. */
  byKind: Record<SlotKind, { draws: number; voidDraws: number }>;
  /** Answers that came with more ideas than asked, and how many ideas were not kept. */
  overCount: number;
  extraIdeas: number;
  /** Of those, answers that ran on until they were cut off at their allowance. */
  cutOff: number;
  /** Words of an idea, title and description: median and longest. */
  wordsPerIdea: { median: number; max: number } | null;
  /** Output tokens a second over its answers (median); the rate of a local model. */
  tokensPerSecond: number | null;
  /** By the clock, every draw. */
  minutes: number;
  thinkingTokens: number;
  costUsd: number;
}

export interface CheckRow {
  alias: string;
  /** Nothing is wrong and nothing is left to make. */
  pass: boolean;
  /** What the check found, in words: empty when nothing is wrong. */
  faults: string[];
  slots: number;
  voidSlots: number;
  openSlots: number;
  draws: number;
  voidDraws: number;
  /** Lists of the full size among the lists it owes. */
  lists: { owed: number; whole: number };
  /** Characters of thinking in a reply asked for with thinking off; null when not probed. */
  thinkingChars: number | null;
}

export interface ArmRow {
  /** `<kind>:<owner>`. */
  arm: string;
  kind: PoolKind;
  owner: string;
  /** Pools the arm has on a problem: one for a model's own, several for a team arm. */
  pools: number;
  /** Its figures on each problem, in problem order. */
  perProblem: Figures[];
  all: Record<Measure, Summary>;
  heldOut: Record<Measure, Summary>;
}

export interface VersusRow {
  first: string;
  second: string;
  all: Comparison;
  heldOut: Comparison;
}

export interface OnlyTeamIdea {
  title: string;
  description: string;
  alias: string;
  slot: string;
  rating: number;
  /** Not within the threshold of anything the best member wrote on the problem, in any of its answers. */
  newToMember: boolean;
}

export interface RatingAccount {
  ideas: number;
  rated: number;
  batches: { planned: number; rated: number; failed: number };
  /** Batches that needed a second request. */
  askedTwice: number;
  /** Thinking tokens of a rated batch: lowest, median, highest. */
  thinking: { min: number; median: number; max: number } | null;
  costPerBatchUsd: number | null;
  /** The share of each rating, 0 to 3, by model and kind of answer. */
  byArm: { alias: string; kind: SlotKind; ideas: number; shares: number[]; mean: number }[];
  spentUsd: number;
}

export interface PairBand {
  /** Distances from `from` up to, not including, `to`; null for no upper end. */
  from: number;
  to: number | null;
  oneModel: { judged: number; same: number };
  twoModels: { judged: number; same: number };
}

/** A band below the line, a band around it, and everything beyond: as shares of the line. */
export const PAIR_BANDS = [0.8, 1.25] as const;

const pairBands = (batches: readonly PairBatchRecord[], line: number | null): PairBand[] => {
  if (line === null) return [];
  const [low, high] = [line * PAIR_BANDS[0], line * PAIR_BANDS[1]];
  const bands: PairBand[] = [
    { from: 0, to: low },
    { from: low, to: high },
    { from: high, to: null },
  ].map((band) => ({
    ...band,
    oneModel: { judged: 0, same: 0 },
    twoModels: { judged: 0, same: 0 },
  }));
  for (const batch of batches) {
    if (batch.outcome !== 'judged') continue;
    for (const pair of batch.pairs) {
      const judgement = batch.judgements.find((j) => j.n === pair.n);
      const band = bands.find(
        (b) => pair.distance >= b.from && (b.to === null || pair.distance < b.to),
      );
      if (judgement === undefined || band === undefined) continue;
      // An idea's id starts with the alias of the model that made it.
      const cell = pair.a.split('/')[0] === pair.b.split('/')[0] ? band.oneModel : band.twoModels;
      cell.judged += 1;
      if (judgement.same) cell.same += 1;
    }
  }
  return bands;
};

export interface IdeasSummary {
  label: string;
  commit: string | null;
  createdAt: string;
  fake: boolean;
  design: IdeasDesignRecord;
  models: Record<string, string>;
  manifest: Pick<IdeasManifest, 'ollama' | 'shipped' | 'probes' | 'prompts' | 'caps'>;
  problems: ProblemRow[];
  threshold: {
    value: number | null;
    source: 'design' | 'fitted here' | 'none';
    fitted: ThresholdRecord | null;
    pairs: {
      problemId: string;
      /** The name of a further sample, and what it was limited to; empty and null for the first. */
      sample: string;
      band: PairBatchRecord['band'];
      judged: number;
      same: number;
      failed: boolean;
      /** How many of the problem's closest pairs the sample was spread over. */
      closest: number;
    }[];
    /**
     * The judged pairs by how far apart they are, relative to the fitted line, and by whether
     * the two ideas are one model's or two models': a distance that means the same thing for
     * both kinds of pair shows the same share judged the same in each band.
     */
    byModels: PairBand[];
    spentUsd: number;
  };
  generation: { rows: GenerationRow[]; localHours: number; spentUsd: number };
  check: CheckRow[];
  rating: RatingAccount;
  /** Whether there is anything to say of pools: a threshold, and distances for a problem. */
  measured: boolean;
  /** Whether a problem has every idea rated, so the headline can be given. */
  scored: boolean;
  arms: ArmRow[];
  verdict: {
    best: BestMember<AloneKind> | null;
    /** The team against that member's best pool. */
    team: VersusRow | null;
    plainTeam: VersusRow | null;
  };
  /** Both team arms against every member's every kind, and against the yardsticks. */
  versus: VersusRow[];
  twoByTwo: { all: TwoByTwo; heldOut: TwoByTwo } | null;
  onlyTeam: { problemId: string; ideas: OnlyTeamIdea[] }[];
  /** The team against the best member at a threshold lower and higher: not the verdict. */
  sensitivity: { threshold: number; best: BestMember<AloneKind> | null; team: Comparison | null }[];
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};

interface ProblemData {
  problem: IdeaProblem;
  answers: ProblemAnswers;
  /** The position of an idea in the distance record, when the record is of these ideas. */
  position: Map<string, number> | null;
  distance: ((i: number, j: number) => number) | null;
  ratings: Map<string, number>;
}

const dataOf = (input: SummaryInput, problem: IdeaProblem): ProblemData => {
  const draws = input.draws.filter((d) => d.problemId === problem.id);
  const answers = problemAnswers(input.manifest.design, draws);
  const record = input.distances.find((d) => d.problemId === problem.id);
  const current = record !== undefined && record.ideasSha256 === ideasHash(answers.items);
  return {
    problem,
    answers,
    position: current ? new Map(record.ideaIds.map((id, i) => [id, i])) : null,
    distance: current ? decodeDistances(record) : null,
    ratings: ratingsOf(
      input.plans.find((p) => p.problemId === problem.id),
      input.ratingBatches,
    ),
  };
};

/** The measures of one pool on one problem; null when the pool is void or nothing can be measured. */
const poolOn = (
  data: ProblemData,
  spec: PoolSpec,
  design: IdeasDesignRecord,
  threshold: number,
): PoolMeasures | null => {
  const { position, distance } = data;
  if (position === null || distance === null) return null;
  const items = resolvePool(spec, data.answers).items;
  if (items === null) return null;
  const at = items.map((item) => position.get(item.id) ?? -1);
  if (at.some((p) => p < 0)) return null;
  // What other members wrote on the problem: for a model's own pool only.
  const others =
    spec.owner === TEAM
      ? null
      : data.answers.items
          .filter((item) => design.team.includes(item.alias) && item.alias !== spec.owner)
          .map((item) => position.get(item.id) ?? -1)
          .filter((p) => p >= 0);
  return measurePool({
    n: items.length,
    distance: (i, j) => distance(at[i] ?? 0, at[j] ?? 0),
    rating: (i) => data.ratings.get(items[i]?.id ?? '') ?? null,
    threshold,
    goodRating: design.goodRating,
    ...(others === null
      ? {}
      : {
          nearestOther: (i: number) =>
            others.reduce((least, o) => Math.min(least, distance(at[i] ?? 0, o)), Infinity),
        }),
  });
};

const armRows = (
  data: readonly ProblemData[],
  design: IdeasDesignRecord,
  threshold: number,
): ArmRow[] => {
  const specs = poolSpecs(design);
  const arms = [...new Set(specs.map(armOf))];
  const heldOut = data.map((d) => d.problem.set === 'held-out');
  return arms.flatMap((arm) => {
    const pools = specs.filter((spec) => armOf(spec) === arm);
    const first = pools[0];
    if (first === undefined) return [];
    const perProblem = data.map((d) =>
      armFigures(pools.map((spec) => poolOn(d, spec, design, threshold))),
    );
    const over = (keep: (i: number) => boolean): Record<Measure, Summary> =>
      Object.fromEntries(
        MEASURES.map((measure) => [
          measure,
          summarise(perProblem.filter((_, i) => keep(i)).map((figures) => figures[measure])),
        ]),
      ) as Record<Measure, Summary>;
    return [
      {
        arm,
        kind: first.kind,
        owner: first.owner,
        pools: pools.length,
        perProblem,
        all: over(() => true),
        heldOut: over((i) => heldOut[i] === true),
      },
    ];
  });
};

const series = (rows: readonly ArmRow[], arm: string, measure: Measure): (number | null)[] =>
  rows.find((row) => row.arm === arm)?.perProblem.map((figures) => figures[measure]) ?? [];

/** The best member by the headline, from the arms' series. */
const bestOf = (rows: readonly ArmRow[], team: readonly string[]): BestMember<AloneKind> | null =>
  bestMember(
    team.map((alias) => ({
      alias,
      kinds: ALONE_KINDS.map((kind) => ({
        kind,
        values: series(rows, `${kind}:${alias}`, 'distinctGood'),
      })),
    })),
  );

const versus = (
  rows: readonly ArmRow[],
  heldOut: readonly boolean[],
  first: string,
  second: string,
): VersusRow => {
  const a = series(rows, first, 'distinctGood');
  const b = series(rows, second, 'distinctGood');
  const keep = <T>(values: readonly T[]): T[] => values.filter((_, i) => heldOut[i] === true);
  return { first, second, all: compare(a, b), heldOut: compare(keep(a), keep(b)) };
};

const cellsOf = (rows: readonly ArmRow[], team: readonly string[]): TwoByTwo['cells'] => ({
  oneModelOnePrompt: meanSeries(
    team.map((alias) => series(rows, `alone-plain:${alias}`, 'distinctGood')),
  ),
  oneModelFourBriefs: meanSeries(
    team.map((alias) => series(rows, `alone-briefs:${alias}`, 'distinctGood')),
  ),
  fourModelsOnePrompt: series(rows, `team-plain:${TEAM}`, 'distinctGood'),
  fourModelsFourBriefs: series(rows, `team-briefs:${TEAM}`, 'distinctGood'),
});

/** The good ideas of the team's pools that the best member's best pool does not hold. */
const onlyTeamOn = (
  data: ProblemData,
  design: IdeasDesignRecord,
  threshold: number,
  best: BestMember<AloneKind>,
): OnlyTeamIdea[] => {
  const { position, distance } = data;
  if (position === null || distance === null) return [];
  const specs = poolSpecs(design);
  const teamItems = new Map<string, IdeaItem>();
  for (const spec of specs.filter((s) => s.kind === 'team-briefs')) {
    for (const item of resolvePool(spec, data.answers).items ?? []) teamItems.set(item.id, item);
  }
  const bestSpec = specs.find((s) => s.id === `${best.kind}:${best.alias}`);
  const bestItems = bestSpec === undefined ? null : resolvePool(bestSpec, data.answers).items;
  if (bestItems === null || teamItems.size === 0) return [];
  const items = [...teamItems.values()];
  const at = (item: IdeaItem): number => position.get(item.id) ?? 0;
  const nearest = (item: IdeaItem, among: readonly IdeaItem[]): number =>
    among.reduce((least, other) => Math.min(least, distance(at(item), at(other))), Infinity);
  const memberItems = data.answers.items.filter((item) => item.alias === best.alias);
  const rating = (item: IdeaItem): number => data.ratings.get(item.id) ?? -1;
  return completeLinkage(
    items.length,
    (i, j) => {
      const a = items[i];
      const b = items[j];
      return a === undefined || b === undefined ? Infinity : distance(at(a), at(b));
    },
    threshold,
  )
    .map((group) => group.flatMap((i) => (items[i] === undefined ? [] : [items[i]])))
    .filter(
      (group) =>
        group.some((item) => rating(item) >= design.goodRating) &&
        group.every((item) => nearest(item, bestItems) > threshold),
    )
    .map((group) => {
      const shown = [...group].sort((a, b) => rating(b) - rating(a))[0];
      return shown === undefined
        ? null
        : {
            title: shown.idea.title,
            description: shown.idea.description,
            alias: shown.alias,
            slot: shown.slot,
            rating: rating(shown),
            newToMember: group.every((item) => nearest(item, memberItems) > threshold),
          };
    })
    .filter((idea): idea is OnlyTeamIdea => idea !== null)
    .sort((a, b) => b.rating - a.rating);
};

const generationRows = (input: SummaryInput): GenerationRow[] => {
  const { design } = input.manifest;
  const local = new Set(design.team);
  return aliasesOf(design).map((alias) => {
    const mine = input.draws.filter((d) => d.alias === alias);
    const slots = slotsOf(design, alias);
    const kindOf = new Map(slots.map((slot) => [slot.name, slot.kind]));
    const byKind: GenerationRow['byKind'] = {
      plain: { draws: 0, voidDraws: 0 },
      brief: { draws: 0, voidDraws: 0 },
      list: { draws: 0, voidDraws: 0 },
    };
    let answered = 0;
    let voidSlots = 0;
    let openSlots = 0;
    for (const problem of input.problems) {
      const grouped = drawsBySlot(mine.filter((d) => d.problemId === problem.id));
      for (const slot of slots) {
        const state = slotState(
          [...grouped.values()].flat().filter((d) => d.slot === slot.name),
          design.maxDraws,
        ).state;
        if (state === 'answered') answered += 1;
        else if (state === 'void') voidSlots += 1;
        else openSlots += 1;
      }
    }
    for (const draw of mine) {
      if (draw.outcome === 'failed') continue;
      const kind = byKind[kindOf.get(draw.slot) ?? 'plain'];
      kind.draws += 1;
      if (draw.outcome === 'void') kind.voidDraws += 1;
    }
    const answers = mine.filter((d) => d.outcome === 'answered');
    const words = answers.flatMap((d) =>
      d.ideas.map((idea) => wordCount(`${idea.title} ${idea.description}`)),
    );
    const rates = answers
      .filter((d) => d.latencyMs > 0 && d.usage.outputTokens > 0)
      .map((d) => d.usage.outputTokens / (d.latencyMs / 1000));
    return {
      alias,
      model: mine[0]?.modelId ?? input.manifest.models[alias] ?? alias,
      local: local.has(alias),
      slots: slots.length * input.problems.length,
      answered,
      voidSlots,
      openSlots,
      draws: mine.filter((d) => d.outcome !== 'failed').length,
      voidDraws: mine.filter((d) => d.outcome === 'void').length,
      failedDraws: mine.filter((d) => d.outcome === 'failed').length,
      byKind,
      overCount: answers.filter((d) => d.extra > 0).length,
      extraIdeas: answers.reduce((sum, d) => sum + d.extra, 0),
      cutOff: answers.filter((d) => d.cutOff).length,
      wordsPerIdea: words.length === 0 ? null : { median: median(words), max: Math.max(...words) },
      tokensPerSecond: rates.length === 0 ? null : median(rates),
      minutes: mine.reduce((sum, d) => sum + d.elapsedMs, 0) / 60_000,
      thinkingTokens: mine.reduce((sum, d) => sum + d.usage.reasoningTokens, 0),
      costUsd: mine.reduce((sum, d) => sum + d.spentUsd, 0),
    };
  });
};

/** The share of draws that may be void before a model fails the check: about one in ten. */
export const VOID_DRAWS_ALLOWED = 0.1;

const checkRows = (input: SummaryInput, rows: readonly GenerationRow[]): CheckRow[] => {
  const { design } = input.manifest;
  return design.team.flatMap((alias) => {
    const row = rows.find((r) => r.alias === alias);
    if (row === undefined) return [];
    const lists = input.draws.filter(
      (d) => d.alias === alias && d.slot === 'list' && d.outcome === 'answered',
    );
    const probe = input.manifest.probes[alias];
    const allowed = Math.ceil(row.draws * VOID_DRAWS_ALLOWED);
    const faults = [
      row.voidSlots > 0
        ? `${String(row.voidSlots)} slots void after ${String(design.maxDraws)} draws`
        : null,
      row.voidDraws > allowed
        ? `${String(row.voidDraws)} of ${String(row.draws)} draws void, more than one in ten`
        : null,
      probe !== undefined && probe.thinkingChars > 0
        ? `it thought (${String(probe.thinkingChars)} characters) when told not to`
        : null,
    ].filter((fault): fault is string => fault !== null);
    return [
      {
        alias,
        // Slots it was never asked for are not a fault: the check is then not complete.
        pass: faults.length === 0 && row.openSlots === 0,
        faults,
        slots: row.slots,
        voidSlots: row.voidSlots,
        openSlots: row.openSlots,
        draws: row.draws,
        voidDraws: row.voidDraws,
        lists: { owed: input.problems.length, whole: lists.length },
        thinkingChars: probe?.thinkingChars ?? null,
      },
    ];
  });
};

const ratingAccount = (input: SummaryInput, data: readonly ProblemData[]): RatingAccount => {
  const { design } = input.manifest;
  const rated = input.ratingBatches.filter((b) => b.outcome === 'rated');
  const thinking = rated.map((b) => b.usage.reasoningTokens);
  const byArm = aliasesOf(design).flatMap((alias) =>
    (['plain', 'brief', 'list'] as const).flatMap((kind) => {
      if (kind === 'brief' && !isBriefed(design, alias)) return [];
      const slots = new Set(
        slotsOf(design, alias)
          .filter((slot) => slot.kind === kind)
          .map((slot) => slot.name),
      );
      const ratings = data.flatMap((d) =>
        d.answers.items
          .filter((item) => item.alias === alias && slots.has(item.slot))
          .flatMap((item) => {
            const rating = d.ratings.get(item.id);
            return rating === undefined ? [] : [rating];
          }),
      );
      return ratings.length === 0
        ? []
        : [
            {
              alias,
              kind,
              ideas: ratings.length,
              shares: [0, 1, 2, 3].map(
                (level) => ratings.filter((r) => r === level).length / ratings.length,
              ),
              mean: ratings.reduce((sum, r) => sum + r, 0) / ratings.length,
            },
          ];
    }),
  );
  return {
    ideas: data.reduce((sum, d) => sum + d.answers.items.length, 0),
    rated: data.reduce(
      (sum, d) => sum + d.answers.items.filter((item) => d.ratings.has(item.id)).length,
      0,
    ),
    batches: {
      planned: input.plans.reduce((sum, plan) => sum + plan.batches.length, 0),
      rated: rated.length,
      failed: input.ratingBatches.filter((b) => b.outcome === 'failed').length,
    },
    askedTwice: rated.filter((b) => b.attempts > 1).length,
    thinking:
      thinking.length === 0
        ? null
        : { min: Math.min(...thinking), median: median(thinking), max: Math.max(...thinking) },
    costPerBatchUsd:
      rated.length === 0 ? null : rated.reduce((sum, b) => sum + b.spentUsd, 0) / rated.length,
    byArm,
    spentUsd: input.ratingBatches.reduce((sum, b) => sum + b.spentUsd, 0),
  };
};

export const summariseIdeas = (input: SummaryInput): IdeasSummary => {
  const { manifest } = input;
  const { design } = manifest;
  const data = input.problems.map((problem) => dataOf(input, problem));
  const heldOut = data.map((d) => d.problem.set === 'held-out');
  const fitted = input.fitted ?? null;
  const value = design.sameIdeaDistance ?? fitted?.threshold ?? null;
  const measured = value !== null && data.some((d) => d.distance !== null);

  const rows = value === null ? [] : armRows(data, design, value);
  const best = measured ? bestOf(rows, design.team) : null;
  const bestArm = best === null ? null : `${best.kind}:${best.alias}`;
  const teamArm = `team-briefs:${TEAM}`;
  const plainTeamArm = `team-plain:${TEAM}`;
  const scored = rows.some((row) => row.all.distinctGood.n > 0);

  const others = [
    ...design.team.flatMap((alias) => ALONE_KINDS.map((kind) => `${kind}:${alias}`)),
    ...design.yardsticks.flatMap(({ alias }) =>
      ALONE_KINDS.filter((kind) => kind !== 'alone-briefs' || isBriefed(design, alias)).map(
        (kind) => `${kind}:${alias}`,
      ),
    ),
  ];
  const generation = generationRows(input);

  return {
    label: manifest.label,
    commit: manifest.commit,
    createdAt: manifest.createdAt,
    fake: manifest.fake,
    design,
    models: manifest.models,
    manifest: {
      ollama: manifest.ollama,
      shipped: manifest.shipped,
      probes: manifest.probes,
      prompts: manifest.prompts,
      caps: manifest.caps,
    },
    problems: data.map((d) => {
      const plan = input.plans.find((p) => p.problemId === d.problem.id);
      const batches = input.ratingBatches.filter((b) => b.problemId === d.problem.id);
      const ratedIdeas = d.answers.items.filter((item) => d.ratings.has(item.id)).length;
      return {
        id: d.problem.id,
        title: d.problem.title,
        field: d.problem.field,
        set: d.problem.set,
        ideas: d.answers.items.length,
        voidSlots: d.answers.voidSlots,
        openSlots: d.answers.openSlots,
        embedded: d.distance !== null,
        rated: d.answers.items.length > 0 && ratedIdeas === d.answers.items.length,
        ratedIdeas,
        batches: {
          planned: plan?.batches.length ?? 0,
          rated: batches.filter((b) => b.outcome === 'rated').length,
          failed: batches.filter((b) => b.outcome === 'failed').length,
        },
      };
    }),
    threshold: {
      value,
      source:
        design.sameIdeaDistance !== null
          ? 'design'
          : fitted !== null && fitted.threshold !== null
            ? 'fitted here'
            : 'none',
      fitted,
      pairs: input.pairBatches.map((batch) => ({
        problemId: batch.problemId,
        sample: batch.sample,
        band: batch.band,
        judged: batch.outcome === 'judged' ? batch.judgements.length : 0,
        same: batch.outcome === 'judged' ? batch.judgements.filter((j) => j.same).length : 0,
        failed: batch.outcome === 'failed',
        closest: batch.closest,
      })),
      byModels: pairBands(input.pairBatches, fitted?.threshold ?? null),
      spentUsd: input.pairBatches.reduce((sum, batch) => sum + batch.spentUsd, 0),
    },
    generation: {
      rows: generation,
      localHours: generation.filter((r) => r.local).reduce((sum, r) => sum + r.minutes, 0) / 60,
      spentUsd: generation.reduce((sum, r) => sum + r.costUsd, 0),
    },
    check: checkRows(input, generation),
    rating: ratingAccount(input, data),
    measured,
    scored,
    arms: rows,
    verdict: {
      best,
      team: bestArm === null ? null : versus(rows, heldOut, teamArm, bestArm),
      plainTeam: bestArm === null ? null : versus(rows, heldOut, plainTeamArm, bestArm),
    },
    versus: measured
      ? [teamArm, plainTeamArm].flatMap((first) =>
          others.map((second) => versus(rows, heldOut, first, second)),
        )
      : [],
    twoByTwo: scored
      ? {
          all: twoByTwo(cellsOf(rows, design.team)),
          heldOut: twoByTwo(
            Object.fromEntries(
              Object.entries(cellsOf(rows, design.team)).map(([cell, values]) => [
                cell,
                values.filter((_, i) => heldOut[i] === true),
              ]),
            ) as TwoByTwo['cells'],
          ),
        }
      : null,
    onlyTeam:
      best === null || value === null || !scored
        ? []
        : data.map((d) => ({
            problemId: d.problem.id,
            ideas: onlyTeamOn(d, design, value, best),
          })),
    sensitivity:
      value === null || !scored
        ? []
        : [0.85, 1.15].map((factor) => {
            const at = value * factor;
            const shifted = armRows(data, design, at);
            const bestThere = bestOf(shifted, design.team);
            return {
              threshold: at,
              best: bestThere,
              team:
                bestThere === null
                  ? null
                  : compare(
                      series(shifted, teamArm, 'distinctGood'),
                      series(shifted, `${bestThere.kind}:${bestThere.alias}`, 'distinctGood'),
                    ),
            };
          }),
  };
};

/** The kind of pool a yardstick does best with, by the headline; null when it has no figures. */
export const bestKindOf = (summary: IdeasSummary, alias: string): AloneKind | null =>
  bestKind(
    ALONE_KINDS.map((kind) => ({
      kind,
      values: series(summary.arms, `${kind}:${alias}`, 'distinctGood'),
    })),
  )?.kind ?? null;
