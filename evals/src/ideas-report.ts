import { poolSize } from './ideas-design';
import type { Comparison, Measure, Summary, TwoByTwo } from './ideas-measures';
import { STANDARD_ERRORS } from './ideas-measures';
import { poolSpecs, problemAnswers, resolvePool, TEAM, type IdeaItem } from './ideas-pools';
import { flatRefs } from './ideas-prompts';
import type { DrawRecord } from './ideas-store';
import { PAIR_KINDS, type PairKind } from './ideas-same';
import {
  bestKindOf,
  type ArmRow,
  type IdeasSummary,
  type SameAccount,
  type VersusRow,
} from './ideas-summary';
import { mulberry32 } from './judge';

// The report of a measurement of idea pools (ADR-0022), rendered from its summary
// (ideas-summary.ts): what was made, the mechanical check of each local model, the
// threshold, the ratings, then the verdict and everything beside it; and the files in
// which three unlabelled sets of ideas are laid out for a person to rank blind.

const fixed = (value: number | null | undefined, digits = 1): string =>
  value == null ? '–' : value.toFixed(digits);

const signed = (value: number | null, digits = 1): string =>
  value === null ? '–' : `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`;

const usd = (value: number): string => `$${value.toFixed(4)}`;

const table = (head: readonly string[], rows: readonly (readonly string[])[]): string[] => [
  `| ${head.join(' | ')} |`,
  `| ${head.map(() => '---').join(' | ')} |`,
  ...rows.map((row) => `| ${row.join(' | ')} |`),
];

/** An arm in words: whose pool, and how it is made. */
export const armName = (arm: string, size: number): string => {
  const [kind, owner] = arm.split(':');
  switch (kind) {
    case 'alone-plain':
      return `\`${owner ?? ''}\` alone, plain`;
    case 'alone-briefs':
      return `\`${owner ?? ''}\` alone, briefed`;
    case 'alone-list':
      return `\`${owner ?? ''}\` alone, list of ${String(size)}`;
    case 'team-plain':
      return 'plain team';
    case 'team-briefs':
      return 'team';
    default:
      return arm;
  }
};

/** A kind of a model's own pool in words: what it is made of. */
export const kindName = (kind: string, size: number): string =>
  kind === 'alone-plain'
    ? 'its plain answers together'
    : kind === 'alone-briefs'
      ? 'its briefed answers together'
      : `its one list of ${String(size)}`;

const meanSd = (summary: Summary, digits = 1): string =>
  summary.mean === null
    ? '–'
    : `${summary.mean.toFixed(digits)}${summary.sd === null ? '' : ` ± ${summary.sd.toFixed(digits)}`}`;

const verdictWords = (comparison: Comparison): string => {
  switch (comparison.verdict) {
    case 'ahead':
      return `ahead by more than ${String(STANDARD_ERRORS)} standard errors`;
    case 'behind':
      return `behind by more than ${String(STANDARD_ERRORS)} standard errors`;
    case 'not established':
      return `inside ${String(STANDARD_ERRORS)} standard errors: not established`;
    case 'no data':
      return 'no problem has both';
  }
};

const comparisonCells = (comparison: Comparison): string[] => [
  String(comparison.n),
  `**${signed(comparison.mean, 2)}**`,
  fixed(comparison.se, 2),
  fixed(comparison.ratio, 1),
  verdictWords(comparison),
];

/** The comparisons as a table; the held-out problems get a column of their own when there are other problems too. */
const versusTable = (rows: readonly VersusRow[], size: number, apart: boolean): string[] =>
  table(
    [
      'First',
      'Second',
      'Problems',
      'Δ',
      'Standard error',
      'Δ in standard errors',
      'Verdict',
      ...(apart ? ['On the held-out problems: Δ (standard error, problems)'] : []),
    ],
    rows.map((row) => [
      armName(row.first, size),
      armName(row.second, size),
      ...comparisonCells(row.all),
      ...(apart
        ? [
            `${signed(row.heldOut.mean, 2)} (${fixed(row.heldOut.se, 2)}, ${String(row.heldOut.n)}), ${verdictWords(row.heldOut)}`,
          ]
        : []),
    ]),
  );

const armTable = (
  arms: readonly ArmRow[],
  size: number,
  which: 'all' | 'heldOut',
  scored: boolean,
  /** The headline is by the judge's word, and the two counts by distance are the rougher ones. */
  judged: boolean,
): string[] => {
  const rough = judged ? ' (by distance)' : '';
  const head = scored
    ? [
        'Pool',
        'Pools a problem',
        'Problems',
        'Distinct good ideas',
        `Distinct ideas${rough}`,
        'Mean distance',
        'Mean rating',
        'Words an idea',
        `Good ideas no other member has${rough}`,
      ]
    : ['Pool', 'Pools a problem', 'Problems', 'Distinct ideas', 'Mean distance'];
  return table(
    head,
    arms.map((arm) => {
      const figures = arm[which];
      const cell = (measure: Measure, digits = 1): string => meanSd(figures[measure], digits);
      return scored
        ? [
            armName(arm.arm, size),
            String(arm.pools),
            String(figures.distinctGood.n),
            `**${cell('distinctGood')}**`,
            cell('distinct'),
            cell('meanDistance', 3),
            cell('meanRating', 2),
            fixed(figures.words.mean, 0),
            arm.owner === TEAM ? '–' : cell('ownGood'),
          ]
        : [
            armName(arm.arm, size),
            String(arm.pools),
            String(figures.distinct.n),
            cell('distinct'),
            cell('meanDistance', 3),
          ];
    }),
  );
};

const twoByTwoLines = (grid: TwoByTwo, problems: string): string[] => {
  const mean = (values: readonly (number | null)[]): string => {
    const present = values.filter((v): v is number => v !== null);
    return present.length === 0
      ? '–'
      : (present.reduce((sum, v) => sum + v, 0) / present.length).toFixed(1);
  };
  const effect = (name: string, comparison: Comparison): string[] => [
    name,
    ...comparisonCells(comparison),
  ];
  return [
    `Distinct good ideas in a pool, ${problems}. The cells with one model are the mean of the four members' own pools.`,
    '',
    ...table(
      ['', 'One prompt', 'Four briefs'],
      [
        ['One model', mean(grid.cells.oneModelOnePrompt), mean(grid.cells.oneModelFourBriefs)],
        [
          'Four models',
          mean(grid.cells.fourModelsOnePrompt),
          mean(grid.cells.fourModelsFourBriefs),
        ],
      ],
    ),
    '',
    ...table(
      ['Effect', 'Problems', 'Δ', 'Standard error', 'Δ in standard errors', 'Verdict'],
      [
        effect('Four models for one, under one prompt', grid.models.onePrompt),
        effect('Four models for one, under four briefs', grid.models.fourBriefs),
        effect('Four models for one, over both', grid.models.main),
        effect('Four briefs for one prompt, with one model', grid.briefs.oneModel),
        effect('Four briefs for one prompt, with four models', grid.briefs.fourModels),
        effect('Four briefs for one prompt, over both', grid.briefs.main),
        effect(
          'What four models add under briefs beyond what they add under one prompt',
          grid.interaction,
        ),
      ],
    ),
  ];
};

const KIND_WORDS: Record<PairKind, string> = {
  'same-answer': 'two ideas of one answer',
  'same-model': 'two ideas of one model in two answers',
  'two-models': 'two ideas of different models',
};

/** What the judge said of the pairs of good ideas, and the lines of distance fitted to it. */
const judgedLines = (same: SameAccount): string[] => {
  const { rules, agreement } = same;
  const judged = same.problems.reduce((sum, row) => sum + row.judged, 0);
  const sameIdea = same.problems.reduce((sum, row) => sum + row.same, 0);
  const share = (part: number, whole: number): string =>
    whole === 0 ? '–' : `${((part / whole) * 100).toFixed(0)} %`;
  const lines: string[] = [
    '## The same idea: what the judge said',
    '',
    `Every pair of ideas that share a pool, are both rated good and lie under the edge is judged once by \`${rules.judge}\` (${rules.file}, ${rules.sha256.slice(0, 8)}); over the edge a pair is different, and two ideas with one text are one idea.`,
    '',
    judged === 0
      ? 'No pair has been judged yet.'
      : `${String(judged)} pairs are judged, ${String(sameIdea)} of them the same idea (${share(sameIdea, judged)})${same.complete ? '' : '; **the judging is not complete**, and a pool with a pair still to judge has no headline'}${same.costPerPairUsd === null ? '' : `; ${usd(same.spentUsd)} in all, ${usd(same.costPerPairUsd)} a pair`}.`,
    '',
    ...table(
      [
        'Problem',
        'Pairs to judge',
        'Judged',
        'The same idea',
        'Still to judge',
        'Batches judged of planned',
      ],
      same.problems.map((row) => [
        row.problemId,
        row.planned === null ? 'not planned yet' : String(row.planned),
        String(row.judged),
        String(row.same),
        String(row.pending),
        `${String(row.batches.judged)} of ${String(row.batches.planned)}${row.batches.failed > 0 ? ` (${String(row.batches.failed)} failed)` : ''}`,
      ]),
    ),
    '',
    '### The judge against itself',
    '',
    agreement.pairs === 0
      ? 'No pair has been judged a second time yet.'
      : `${String(agreement.pairs)} pairs were judged a second time, in other batches: the two judgments agree on ${String(agreement.agreed)} (${share(agreement.agreed, agreement.pairs)}). Of the ${String(agreement.sameBoth + agreement.sameThenDifferent)} first judged the same idea, ${String(agreement.sameBoth)} were again; of the ${String(agreement.differentBoth + agreement.differentThenSame)} first judged different, ${String(agreement.differentBoth)} were again. The first judgment is the one that counts.`,
    '',
    '### The lines of distance, for the rougher counts',
    '',
    'Counts that are not limited to good ideas, and comparisons across pools, go by distance: for each kind of pair, the distance under which there are as many judged pairs as the judge called the same. They are fitted to pairs of good ideas and used for all ideas.',
    '',
    ...table(
      [
        'Kind of pair',
        'Edge',
        'Judged',
        'The same idea',
        'Line',
        'Same pairs under the line',
        'Different pairs over it',
      ],
      same.lines.map((line) => [
        KIND_WORDS[line.kind],
        (typeof rules.edge === 'number' ? rules.edge : rules.edge[line.kind]).toFixed(2),
        String(line.judged),
        `${String(line.same)} (${share(line.same, line.judged)})`,
        line.line === null ? 'none' : line.line.toFixed(4),
        line.sameWithin === null ? '–' : `${(line.sameWithin * 100).toFixed(0)} %`,
        line.differentBeyond === null ? '–' : `${(line.differentBeyond * 100).toFixed(0)} %`,
      ]),
    ),
  ];
  return lines;
};

export const renderIdeasReport = (summary: IdeasSummary): string => {
  const { design } = summary;
  const size = poolSize(design);
  const lines: string[] = [];
  const add = (...more: string[]): void => {
    lines.push(...more);
  };
  const heldOut = summary.problems.filter((p) => p.set === 'held-out').length;
  const development = summary.problems.length - heldOut;
  const sighting = summary.manifest.ollama[summary.manifest.ollama.length - 1];
  /** Whether the held-out problems are told apart: only when there are development ones beside them. */
  const apart = heldOut > 0 && development > 0;

  add(`# Pools of ideas: \`${summary.label}\``, '');
  add(
    'Does a team of different local models produce a greater variety of good ideas than its best member alone with the same budget? (ADR-0022.)',
    '',
  );
  if (summary.fake) add('**Scripted models: nothing here is a result.**', '');
  add(
    `- Made ${summary.createdAt.slice(0, 10)} at commit \`${summary.commit ?? 'unknown'}\`, from \`${design.file}\` (${design.sha256.slice(0, 8)}).`,
    `- Problems: ${String(summary.problems.length)} (${String(heldOut)} held out, ${String(development)} of the development set).`,
    `- An answer holds ${String(design.ideasPerAnswer)} ideas, a pool ${String(size)}; ${String(design.tokensPerIdea)} output tokens an idea; a slot is drawn ${String(design.maxDraws)} times at most.`,
    `- Local models sample at ${design.temperature === null ? 'the temperature each ships with' : `temperature ${String(design.temperature)}`}; every other sampling setting is the model's own.`,
  );
  for (const [name, what] of Object.entries(summary.models)) add(`  - ${name}: ${what}`);
  if (sighting !== undefined) {
    add(
      `- Ollama ${sighting.version}: ${Object.entries(sighting.models)
        .map(
          ([alias, model]) =>
            `\`${alias}\` is \`${model.model}\` ${model.digest.slice(0, 12)}${model.quantization === null ? '' : `, ${model.quantization}`}${model.format === null ? '' : `, ${model.format}`}`,
        )
        .join('; ')}.`,
    );
  }
  for (const [alias, shipped] of Object.entries(summary.manifest.shipped)) {
    add(
      `  - \`${alias}\` ships with: ${
        shipped.parameters === null
          ? 'no sampling parameters'
          : shipped.parameters
              .split('\n')
              .map((line) => line.replace(/\s+/g, ' ').trim())
              .join(', ')
      }.`,
    );
  }
  add(
    `- Prompts: ${Object.entries(flatRefs(summary.manifest.prompts))
      .map(([name, ref]) => `\`${name}.md\` v${String(ref.version)}`)
      .join(', ')}.`,
    `- The same idea: ${
      summary.same !== null
        ? `for two good ideas that share a pool, the word of \`${summary.same.rules.judge}\` on every pair closer than ${typeof summary.same.rules.edge === 'number' ? summary.same.rules.edge.toFixed(2) : PAIR_KINDS.map((kind) => `${summary.same?.rules.edge === undefined || typeof summary.same.rules.edge === 'number' ? '' : summary.same.rules.edge[kind].toFixed(2)} for ${KIND_WORDS[kind]}`).join(', ')}, and different beyond that; every other count goes by distance, a line for each kind of pair, and is rougher`
        : summary.threshold.value === null
          ? 'no threshold yet'
          : `a cosine distance of ${summary.threshold.value.toFixed(4)} or less (${summary.threshold.source === 'design' ? 'fixed in the design file' : 'as fitted in this folder: a rehearsal, not yet fixed'})`
    }; an idea rated ${String(design.goodRating)} or more is good.`,
    `- Spent: ${usd(summary.generation.spentUsd)} generating${summary.manifest.caps.generateUsd === null ? '' : ` of a cap of ${usd(summary.manifest.caps.generateUsd)}`}, ${usd(summary.threshold.spentUsd)} on pairs${summary.manifest.caps.pairsUsd === null ? '' : ` of ${usd(summary.manifest.caps.pairsUsd)}`}, ${usd(summary.rating.spentUsd)} rating${summary.manifest.caps.rateUsd === null ? '' : ` of ${usd(summary.manifest.caps.rateUsd)}`}.`,
    `- The local models took ${summary.generation.localHours.toFixed(1)} hours by the clock.`,
    '',
  );

  // ── What was made ──────────────────────────────────────────────────────────────────────
  add('## What was made', '');
  add(
    ...table(
      [
        'Model',
        'Slots',
        'Answered',
        'Void',
        'Open',
        'Draws',
        'Void draws (plain / briefed / list)',
        'Failed',
        'Answers over count (ideas not kept; cut off at their allowance)',
        'Words an idea (median / longest)',
        'Tokens a second',
        'Minutes',
        'Thinking tokens',
        'Cost',
      ],
      summary.generation.rows.map((row) => [
        `\`${row.alias}\``,
        String(row.slots),
        String(row.answered),
        String(row.voidSlots),
        String(row.openSlots),
        String(row.draws),
        `${String(row.voidDraws)} (${String(row.byKind.plain.voidDraws)} / ${String(row.byKind.brief.voidDraws)} / ${String(row.byKind.list.voidDraws)})`,
        String(row.failedDraws),
        `${String(row.overCount)} (${String(row.extraIdeas)}; ${String(row.cutOff)})`,
        row.wordsPerIdea === null
          ? '–'
          : `${row.wordsPerIdea.median.toFixed(0)} / ${String(row.wordsPerIdea.max)}`,
        fixed(row.tokensPerSecond, 1),
        row.minutes.toFixed(1),
        String(row.thinkingTokens),
        usd(row.costUsd),
      ]),
    ),
    '',
  );
  const voids = summary.problems.flatMap((p) =>
    p.voidSlots.map((slot) => `${p.id}: \`${slot.alias}\` ${slot.slot}`),
  );
  add(
    voids.length === 0
      ? 'No slot is void.'
      : `Void slots, whose pools are void on that problem: ${voids.join('; ')}.`,
    '',
  );
  const open = summary.problems.filter((p) => p.openSlots.length > 0);
  if (open.length > 0) {
    add(
      `Not settled yet: ${open.map((p) => `${p.id} (${String(p.openSlots.length)} slots)`).join(', ')}.`,
      '',
    );
  }

  // ── The mechanical check ───────────────────────────────────────────────────────────────
  add('## The mechanical check of each local model', '');
  add(
    'A member passes when every slot is filled within its draws, no more than about one draw in ten is void, every list is whole, and it does not think when told not to. A member with slots it has not been asked for yet is not complete.',
    '',
    ...table(
      [
        'Model',
        'Check',
        'Slots void',
        'Slots open',
        'Void draws of draws',
        'Lists whole',
        'Thinking with thinking off',
        'What is wrong',
      ],
      summary.check.map((row) => [
        `\`${row.alias}\``,
        row.pass ? 'passes' : row.faults.length > 0 ? '**fails**' : 'not complete',
        `${String(row.voidSlots)} of ${String(row.slots)}`,
        String(row.openSlots),
        `${String(row.voidDraws)} of ${String(row.draws)}`,
        `${String(row.lists.whole)} of ${String(row.lists.owed)}`,
        row.thinkingChars === null
          ? 'not probed'
          : row.thinkingChars === 0
            ? 'none'
            : `${String(row.thinkingChars)} characters`,
        row.faults.length === 0 ? '–' : row.faults.join('; '),
      ]),
    ),
    '',
  );

  // ── The same idea, judged ──────────────────────────────────────────────────────────────
  if (summary.same !== null) add(...judgedLines(summary.same), '');

  // ── The threshold ──────────────────────────────────────────────────────────────────────
  if (summary.same === null) add('## The same idea: the threshold', '');
  const fitted = summary.threshold.fitted;
  if (summary.same !== null) {
    // A measurement that goes by the judge has no one threshold to account for.
  } else if (fitted === null) {
    add(
      summary.threshold.source === 'design'
        ? 'The threshold was set by a rehearsal and is fixed in the design file; no pair was judged here.'
        : 'No pair has been judged yet.',
      '',
    );
  } else {
    add(
      `${String(fitted.pairs)} pairs were judged: ${String(fitted.same)} the same idea, ${String(fitted.different)} different${fitted.sampled === null ? '' : `, at distances from ${fitted.sampled.from.toFixed(4)} to ${fitted.sampled.to.toFixed(4)}`}.`,
      fitted.threshold === null
        ? 'The judge called them all alike, so no distance separates them: no threshold can be set from this sample.'
        : `The distance that separates them best is **${fitted.threshold.toFixed(4)}** (the middle of the gap from ${fixed(fitted.range?.from, 4)} to ${fixed(fitted.range?.to, 4)}): ${fixed((fitted.sameWithin ?? 0) * 100, 0)} % of the pairs judged the same are at or under it and ${fixed((fitted.differentBeyond ?? 0) * 100, 0)} % of those judged different are over it, a balanced agreement of ${fixed((fitted.balancedAccuracy ?? 0) * 100, 0)} %.`,
      '',
      ...table(
        ['Problem', 'Sample', 'Pairs judged', 'The same', 'Taken from', 'Note'],
        summary.threshold.pairs.map((row) => [
          row.problemId,
          row.sample === '' ? 'first' : row.sample,
          String(row.judged),
          String(row.same),
          row.band === null
            ? `its ${String(row.closest)} closest pairs`
            : `${row.band.twoModels ? 'pairs of two models' : 'pairs'}${row.band.from === null ? '' : ` from ${row.band.from.toFixed(3)}`}${row.band.to === null ? '' : ` up to ${row.band.to.toFixed(3)}`}`,
          row.failed ? 'the batch failed' : '–',
        ]),
      ),
      '',
    );
    if (summary.threshold.byModels.length > 0) {
      const share = (cell: { judged: number; same: number }): string =>
        cell.judged === 0 ? '–' : `${String(cell.same)} of ${String(cell.judged)}`;
      add(
        "Whether one distance means the same for two ideas of one model as for two ideas of different models: pairs judged the same, of those judged, by how far apart they are. A model's own turn of phrase can bring its different ideas close, and the same idea in two models' words can sit further apart; where the two columns differ in a band, one line merges one kind of pair more readily than the other.",
        '',
        ...table(
          ['Distance', 'Two ideas of one model', 'Two ideas of different models'],
          summary.threshold.byModels.map((band) => [
            band.to === null
              ? `${band.from.toFixed(3)} and over`
              : `${band.from.toFixed(3)} to ${band.to.toFixed(3)}`,
            share(band.oneModel),
            share(band.twoModels),
          ]),
        ),
        '',
      );
    }
  }

  // ── Ratings ────────────────────────────────────────────────────────────────────────────
  add('## Ratings', '');
  const rating = summary.rating;
  add(
    `${String(rating.rated)} of ${String(rating.ideas)} ideas are rated, in ${String(rating.batches.rated)} batches${rating.batches.planned > 0 ? ` of ${String(rating.batches.planned)} planned` : ''}${rating.batches.failed > 0 ? `; ${String(rating.batches.failed)} batches failed` : ''}${rating.askedTwice > 0 ? `; ${String(rating.askedTwice)} needed a second request` : ''}.`,
  );
  if (rating.thinking !== null && rating.costPerBatchUsd !== null) {
    add(
      `The rater thought ${String(rating.thinking.min)} to ${String(rating.thinking.max)} tokens a batch (median ${rating.thinking.median.toFixed(0)}); a batch cost ${usd(rating.costPerBatchUsd)} on average.`,
    );
  }
  add('');
  if (rating.byArm.length > 0) {
    add(
      ...table(
        [
          'Model',
          'Answers',
          'Ideas rated',
          'Rated 0',
          'Rated 1',
          'Rated 2',
          'Rated 3',
          'Mean rating',
          'Words an idea',
        ],
        rating.byArm.map((row) => [
          `\`${row.alias}\``,
          row.kind === 'plain' ? 'plain' : row.kind === 'brief' ? 'briefed' : 'list',
          String(row.ideas),
          ...row.shares.map((share) => `${(share * 100).toFixed(0)} %`),
          row.mean.toFixed(2),
          row.words.toFixed(0),
        ]),
      ),
      '',
    );
  }

  if (!summary.measured) {
    add(
      '## Pools',
      '',
      'Nothing can be said of pools yet: there is no threshold, or no problem has its distances.',
      '',
    );
    return `${lines.join('\n')}\n`;
  }

  // ── The verdict ────────────────────────────────────────────────────────────────────────
  if (summary.scored) {
    add('## The verdict', '');
    const { best, team, plainTeam } = summary.verdict;
    if (best === null || team === null) {
      add('No member has a rated pool yet.', '');
    } else {
      const sentence =
        team.all.verdict === 'ahead'
          ? `**The team beats its best member.** Its pools hold ${signed(team.all.mean, 2)} distinct good ideas more than that member's best pool, ${fixed(team.all.ratio, 1)} standard errors over ${String(team.all.n)} problems.`
          : team.all.verdict === 'behind'
            ? `**The team does not beat its best member: it is behind it.** Its pools hold ${signed(team.all.mean, 2)} distinct good ideas against that member's best pool, ${fixed(team.all.ratio, 1)} standard errors over ${String(team.all.n)} problems.`
            : `**The team does not beat its best member: the difference is inside two standard errors.** Its pools hold ${signed(team.all.mean, 2)} distinct good ideas against that member's best pool (standard error ${fixed(team.all.se, 2)}, ${String(team.all.n)} problems), which is not established either way.`;
      add(
        `The best member is \`${best.alias}\`, and its best kind of pool is ${kindName(best.kind, size)}: ${best.mean.toFixed(1)} distinct good ideas on average over ${String(best.n)} problems.`,
        '',
        sentence,
        '',
        ...versusTable(plainTeam === null ? [team] : [team, plainTeam], size, apart),
        '',
        'The best member is picked on the same figures it is then compared on, which favours the member.',
        '',
      );
    }
  }

  // ── Every arm ──────────────────────────────────────────────────────────────────────────
  add(summary.scored ? '## Every pool, all problems' : '## Every pool (not rated yet)', '');
  add(
    'Mean over problems ± the spread between problems. A team arm is the mean of its four pools on each problem.',
    '',
    ...armTable(summary.arms, size, 'all', summary.scored, summary.same !== null),
    '',
  );
  if (apart) {
    add(
      `### The ${String(heldOut)} held-out problems apart`,
      '',
      ...armTable(summary.arms, size, 'heldOut', summary.scored, summary.same !== null),
      '',
    );
  }

  if (summary.scored) {
    add('## The two team arms against every member and every yardstick', '');
    add('Distinct good ideas, the first minus the second, paired by problem.', '');
    add(...versusTable(summary.versus, size, apart), '');

    const inside = summary.versus.filter((row) => row.all.verdict === 'not established');
    add('### What is inside two standard errors', '');
    add(
      inside.length === 0
        ? 'No comparison above is inside two standard errors.'
        : `These ${String(inside.length)} of ${String(summary.versus.length)} comparisons are inside two standard errors, and so are not established either way:`,
      '',
      ...inside.map(
        (row) =>
          `- ${armName(row.first, size)} and ${armName(row.second, size)}: Δ ${signed(row.all.mean, 2)}, standard error ${fixed(row.all.se, 2)}, ${String(row.all.n)} problems`,
      ),
      '',
      `${String(summary.versus.length)} comparisons are made from one set of ratings: at two standard errors about one in twenty crosses the line by chance.`,
      '',
    );

    if (summary.twoByTwo !== null) {
      add('## One model or four, one prompt or four briefs', '');
      add(
        ...twoByTwoLines(summary.twoByTwo.all, `all ${String(summary.problems.length)} problems`),
        '',
      );
      if (apart) {
        add(
          `### The ${String(heldOut)} held-out problems apart`,
          '',
          ...twoByTwoLines(summary.twoByTwo.heldOut, `the ${String(heldOut)} held-out problems`),
          '',
        );
      }
    }

    add('## Problem by problem', '');
    add(
      'Distinct good ideas in a pool.',
      '',
      ...table(
        ['Pool', ...summary.problems.map((p) => p.id)],
        summary.arms.map((arm) => [
          armName(arm.arm, size),
          ...arm.perProblem.map((figures) => fixed(figures.distinctGood, 1)),
        ]),
      ),
      '',
    );

    add(`## The good ideas only the team had${summary.same === null ? '' : ' (by distance)'}`, '');
    add(
      `For each problem: the good ideas in the team's four pools with nothing like them in the best member's best pool. Those marked new are like nothing that member wrote on the problem in any of its answers.${summary.same === null ? '' : ' This compares ideas across pools, so it goes by distance, a line for each kind of pair, and is rougher than the headline: read it as a list to look through, not as a count.'}`,
      '',
    );
    for (const { problemId, ideas } of summary.onlyTeam) {
      add(`### ${problemId}`, '');
      if (ideas.length === 0) add('None.', '');
      else {
        add(
          ...ideas.map(
            (idea) =>
              `- **${idea.title}** (rated ${String(idea.rating)}; \`${idea.alias}\`, ${idea.slot}${idea.newToMember ? '; new' : ''}). ${idea.description}`,
          ),
          '',
        );
      }
    }

    if (summary.sensitivity.length > 0) {
      const edge = summary.sensitivity.some((row) => row.what === 'edge');
      add(edge ? '## If the edge were lower' : '## If the threshold were elsewhere', '');
      add(
        edge
          ? 'Not the verdict: the same comparison with the edge at four fifths and at nine tenths of where it is, so that the pairs between there and the edge count as different whatever the judge said of them. It shows how much the farthest pairs judged matter.'
          : 'Not the verdict: the same comparison with the threshold 15 % lower and 15 % higher, to show how far it leans on that one number.',
        '',
        ...table(
          [
            edge ? 'Edge' : 'Threshold',
            'Best member and kind',
            'Problems',
            'Δ',
            'Standard error',
            'Δ in standard errors',
            'Verdict',
          ],
          summary.sensitivity.map((row) => [
            row.threshold.toFixed(4),
            row.best === null ? '–' : armName(`${row.best.kind}:${row.best.alias}`, size),
            ...(row.team === null ? ['–', '–', '–', '–', '–'] : comparisonCells(row.team)),
          ]),
        ),
        '',
      );
    }
  }

  add('## Limits', '');
  add(
    '- One rater, each idea rated once and without reasons: how far the rater agrees with itself on a rating is not measured.',
    summary.same === null
      ? '- "The same idea" is a distance between embeddings at one threshold. It is a proxy, checked against a sample of pairs.'
      : '- "The same idea" is one judge\'s word, pair by pair, for good ideas under the edge; over the edge a pair is different by rule. The counts marked "by distance" are a proxy fitted to those judgments.',
    "- A team pool and a member's briefed pool share a quarter of their ideas, so the two sides of the verdict are not independent.",
    `- ${String(summary.problems.length)} problems is a small sample. The line is two standard errors; the usual bar is about 2.3 for ten problems, and higher for fewer.`,
    '- Only the pool is measured. Nothing here says whether the good ideas in a pool would be found and chosen.',
    '',
  );
  return `${lines.join('\n')}\n`;
};

// ── Three sets to rank blind ─────────────────────────────────────────────────────────────

const hashOf = (text: string): number => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const shuffled = <T>(items: readonly T[], rng: () => number): T[] =>
  items
    .map((item) => ({ item, order: rng() }))
    .sort((a, b) => a.order - b.order)
    .map(({ item }) => item);

export interface BlindFiles {
  /** One file per problem: three sets of ideas, nothing saying whose. */
  problems: { name: string; text: string }[];
  /** Which set is whose, in a file of its own. */
  key: string;
}

/**
 * For each problem, three unlabelled sets of ideas: one of the team's pools (drawn by the
 * seed), the best member's best pool, and the first yardstick's best kind of pool. Sets and
 * ideas are in an order drawn from the seed. Null until there is a best member to show.
 */
export const blindFiles = (
  summary: IdeasSummary,
  problems: readonly { id: string; title: string; statement: string }[],
  draws: readonly DrawRecord[],
): BlindFiles | null => {
  const { design } = summary;
  const best = summary.verdict.best;
  const yardstick = design.yardsticks[0]?.alias;
  if (best === null || yardstick === undefined) return null;
  const yardstickKind = bestKindOf(summary, yardstick);
  if (yardstickKind === null) return null;
  const specs = poolSpecs(design);
  const files: BlindFiles['problems'] = [];
  const key: string[] = [
    '# Which set is whose',
    '',
    'Open this after ranking the sets in the files beside it.',
    '',
  ];
  for (const problem of problems) {
    const answers = problemAnswers(
      design,
      draws.filter((d) => d.problemId === problem.id),
    );
    const rng = mulberry32((design.seed ^ hashOf(`blind:${problem.id}`)) >>> 0);
    const teamPools = specs
      .filter((spec) => spec.kind === 'team-briefs')
      .map((spec) => ({ spec, items: resolvePool(spec, answers).items }))
      .filter(
        (pool): pool is { spec: (typeof specs)[number]; items: IdeaItem[] } => pool.items !== null,
      );
    const team = teamPools[Math.floor(rng() * teamPools.length)];
    const poolOf = (id: string): IdeaItem[] | null => {
      const spec = specs.find((s) => s.id === id);
      return spec === undefined ? null : resolvePool(spec, answers).items;
    };
    const member = poolOf(`${best.kind}:${best.alias}`);
    const yard = poolOf(`${yardstickKind}:${yardstick}`);
    if (team === undefined || member === null || yard === null) {
      key.push(`- ${problem.id}: no file, a pool is void on this problem`);
      continue;
    }
    const sets = shuffled(
      [
        { who: `the team (pool ${String(team.spec.index)})`, items: team.items },
        {
          who: `the best member, ${armName(`${best.kind}:${best.alias}`, poolSize(design))}`,
          items: member,
        },
        { who: armName(`${yardstickKind}:${yardstick}`, poolSize(design)), items: yard },
      ],
      rng,
    );
    const text: string[] = [
      `# ${problem.title}`,
      '',
      problem.statement,
      '',
      `Three sets of ${String(poolSize(design))} ideas for this problem, each from a different source. Rank the sets, best first, by how much there is in each that is good and different.`,
      '',
    ];
    sets.forEach((set, i) => {
      const letter = String.fromCharCode(65 + i);
      text.push(`## Set ${letter}`, '');
      shuffled(set.items, rng).forEach((item, n) => {
        text.push(`${String(n + 1)}. **${item.idea.title}.** ${item.idea.description}`);
      });
      text.push('');
      key.push(`- ${problem.id}, set ${letter}: ${set.who}`);
    });
    files.push({ name: `${problem.id}.md`, text: `${text.join('\n')}\n` });
  }
  return { problems: files, key: `${key.join('\n')}\n` };
};

// ── Doubtful pairs to mark by hand ───────────────────────────────────────────────────────

export interface DoubtfulFiles {
  /** The pairs, with nothing of what the judge said. */
  pairs: string;
  /** What the judge said of each. */
  key: string;
}

/** The band a doubtful pair lies in: from half the edge of its kind up to the edge. */
export const DOUBTFUL_FROM = 0.5;

export interface JudgedPair {
  problemId: string;
  a: string;
  b: string;
  distance: number;
  kind: PairKind;
  /** The judge's first word, the one that counts. */
  same: boolean;
  /** Its second, for a pair it judged twice. */
  second?: boolean;
}

/**
 * `count` pairs the judge has judged and that are in doubt, laid out without the judge's
 * word, and that word in a file beside it (ADR-0024). First the pairs the judge itself did
 * not judge the same way twice; then pairs from the band where distance does not tell (the
 * upper half of what lies under the edge), spread over the problems. Drawn by the seed.
 */
export const doubtfulFiles = (
  summary: IdeasSummary,
  problems: readonly { id: string; title: string; statement: string }[],
  draws: readonly DrawRecord[],
  judged: readonly JudgedPair[],
  count = 30,
): DoubtfulFiles | null => {
  const same = summary.same;
  if (same === null) return null;
  const edge = (kind: PairKind): number =>
    typeof same.rules.edge === 'number' ? same.rules.edge : same.rules.edge[kind];
  const rng = mulberry32((summary.design.seed ^ hashOf('doubtful')) >>> 0);
  const known = new Set(problems.map((problem) => problem.id));
  const torn = shuffled(
    judged.filter(
      (pair) => known.has(pair.problemId) && pair.second !== undefined && pair.second !== pair.same,
    ),
    rng,
  ).slice(0, count);
  const perProblem = Math.ceil((count - torn.length) / Math.max(1, problems.length));
  const banded: JudgedPair[] = [];
  for (const problem of problems) {
    const mine = judged.filter(
      (pair) =>
        pair.problemId === problem.id &&
        !torn.includes(pair) &&
        pair.distance >= edge(pair.kind) * DOUBTFUL_FROM &&
        pair.distance < edge(pair.kind),
    );
    banded.push(...shuffled(mine, rng).slice(0, perProblem));
  }
  const chosen = shuffled([...torn, ...shuffled(banded, rng).slice(0, count - torn.length)], rng);
  if (chosen.length === 0) return null;
  const pairs: string[] = [
    '# Doubtful pairs',
    '',
    `${String(chosen.length)} pairs of ideas whose distance does not say whether they are the same idea. For each, mark **same** when someone carrying out one would be doing essentially what the other describes, whatever the wording or detail; else **different**. What the judge said is in \`key.md\`.`,
    '',
  ];
  const key: string[] = [
    '# What the judge said',
    '',
    `Open this after marking the pairs in the file beside it.${torn.length === 0 ? '' : ` ${String(torn.length)} of the ${String(chosen.length)} are pairs the judge judged twice and not the same way; the rest are drawn from the pairs it judged whose distance is in the upper half of what lies under the edge.`}`,
    '',
  ];
  const textOf = new Map<string, string>();
  for (const problem of problems) {
    const answers = problemAnswers(
      summary.design,
      draws.filter((d) => d.problemId === problem.id),
    );
    for (const item of answers.items) textOf.set(`${problem.id}|${item.id}`, item.text);
  }
  const word = (verdict: boolean): string => (verdict ? 'same' : 'different');
  chosen.forEach((pair, i) => {
    const problem = problems.find((candidate) => candidate.id === pair.problemId);
    const flip = rng() < 0.5;
    const first = textOf.get(`${pair.problemId}|${flip ? pair.b : pair.a}`) ?? '';
    const second = textOf.get(`${pair.problemId}|${flip ? pair.a : pair.b}`) ?? '';
    pairs.push(
      `## Pair ${String(i + 1)}`,
      '',
      `*${problem?.title ?? pair.problemId}.* ${problem?.statement ?? ''}`,
      '',
      `- A: ${first}`,
      `- B: ${second}`,
      '',
      'Same or different: ',
      '',
    );
    key.push(
      `- Pair ${String(i + 1)} (${pair.problemId}): **${word(pair.same)}**${pair.second === undefined ? '' : pair.second === pair.same ? ', and again the second time' : `, then ${word(pair.second)} the second time`}; distance ${pair.distance.toFixed(3)}, ${KIND_WORDS[pair.kind]}`,
    );
  });
  return { pairs: `${pairs.join('\n')}\n`, key: `${key.join('\n')}\n` };
};
