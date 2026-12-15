# ADR-0024: Whether two good ideas are the same idea is judged by Opus, pair by pair; distance only says which pairs need no judging

- **Status:** accepted
- **Date:** 2026-12-15

## Context

ADR-0022 grouped the ideas of a pool as the same idea by embedding distance, at one threshold set on the development problems and checked against Opus's judgment of a sample of pairs. The rehearsal made that check (`evals/results/2026-12-15-idea-pools-rehearsal-1`, 120 pairs) and it did not pass in the way that matters:

- One line fits, at 0.1755, with a balanced agreement of 79 %. But the same distance does not mean the same thing for the two kinds of pair. Between 0.14 and 0.22 Opus judged 0 of 17 pairs of one model's ideas the same idea, and 13 of 51 pairs of two models' ideas. A model's own turn of phrase brings its different ideas close; the same idea in two models' words sits further apart.
- One line therefore merges a member's pool too readily and a team's too little, and both errors favour the team. On the rehearsal's answers the team's lead over its members' briefed pools in distinct ideas was +1.4 with one line, +0.7 with lines at 0.15 and 0.17 for the two kinds of pair, and −1.2 with lines at 0.14 and 0.20: the bias is the size of the effect.

Hai decided on 2026-12-15, at the rehearsal stop, how the same idea is to be decided, and three smaller points. This record amends ADR-0022 in its measures; the pools, the answers, the verdict rule and the caps stand.

## Decision

### The headline is judged

- **Every idea is rated first.**
- **Opus then judges every pair of ideas that share a pool, are both rated good (2 or more), and lie under an upper edge of distance.** There is no distance under which a pair is taken as the same: the closest pairs are judged too. Over the edge a pair counts as different. A pair is judged once and serves every pool it is in. Two ideas with the same text are one text and are not sent.
- **Distinct good ideas in a pool** is then the number of groups among the pool's good ideas in which every two are the same idea by those judgments (complete linkage, the closest pairs joined first).
- **The upper edge is the distance over which a sample of pairs holds no same idea.** Checked on the development problems, on pairs of two different models, 102 a band, spread evenly over each band:

  | Distance | Judged the same idea |
  | ------------ | -------------------- |
  | 0.22 to 0.25 | 5 of 102 |
  | 0.25 to 0.28 | 2 of 102 |
  | 0.28 to 0.31 | 0 of 102 |

  The edge is **0.28**.
- **200 pairs are judged a second time, in other batches**, and the report says how often Opus agrees with itself. The first judgment is the one that counts.
- **The rules of the judging are a file of their own** (`evals/measurements/idea-pools-same-idea.yaml`: the judge, the edge, the pairs to a call, the pairs judged twice). The design the answers are made from does not hold them, so that they can be settled after the answers exist. They are kept in the manifest, with the hash of the file, from the first invocation of `judge` that finds a problem embedded and rated; after that another file is refused. An edge may be one number or a number for each kind of pair.
- **The stage is `pnpm eval:ideas judge`**, after `rate`: resumable, with a plan on disk of which pair is in which batch, a dollar cap of its own counted from its records, and calls made only at their whole allowance. Rating and judging together are the scoring that ADR-0022 capped at $6.00.

### Everything else is by distance, and marked rougher

Counts that are not limited to good ideas (distinct ideas in a pool), and anything that compares ideas across pools (the good ideas no other member's answers hold; the good ideas only the team had), use **a line of distance for each kind of pair**: two ideas of one answer, two ideas of one model in different answers, two ideas of different models. Each line is fitted from every pair of that kind Opus has judged in the measurement: the distance under which there are as many judged pairs as Opus called the same, so that a count made with it is right on average. The report gives each line with how well it separates, and marks these figures as rougher than the headline.

### A file to mark by hand

The report comes with 30 doubtful pairs, judged by Opus, laid out without its verdicts for Hai to mark (`doubtful/pairs.md`), and the verdicts in a file beside it (`doubtful/key.md`). They are first the pairs Opus did not judge the same way twice, then pairs drawn by the seed from the upper half of the distances under the edge, spread over the problems.

### The rater, the words, Gemma, the month

- `rater.md` is version 2: an idea is rated for itself, not for how fully it is written up. In the one batch rated in the rehearsal `haiku-think`, which writes 47 words an idea where the local models write 26 to 37, had the highest mean.
- The report shows the words an idea beside every mean rating.
- `gemma4:31b` stays the MLX build the Mac mini resolves the tag to; the other three are Q4_K_M GGUF. No second download.
- December's limit is $27. The ten problems are generated, then scored.

## Consequences

- `+` The count the verdict rests on no longer depends on a threshold that treats the two sides of the comparison differently: where distance cannot tell, the judge decides.
- `+` The edge is where a sample found no same idea, not where it was convenient.
- `+` Opus's agreement with itself is measured, on 200 pairs.
- `−` **At an edge of 0.28 the pairs do not fit the scoring cap.** About 1,950 pairs a problem share a pool and lie under it, against about 590 under 0.22. With 30 to 50 % of them between two good ideas that is 6,400 to 10,700 pairs, $5.50 to $9.20 at the rehearsal's $0.00086 a pair, beside about $3.35 for rating: $9 to $13 against a cap of $6.00. Hai asked to be shown before scoring starts if the estimate does not fit; it is put to him with the exact counts once the answers exist.
- `−` The edge was checked on pairs of two models only. For pairs of one model no same idea was seen above 0.14 (0 of 26), so the same edge for them is generous, and most of the pairs under it are of one model.
- `−` Over the edge a pair is different by rule. In the last band checked none of 102 was the same idea; that bounds the rate at a few per cent, among far more pairs than lie under the edge.
- `−` The figures by distance (distinct ideas, what no other member has, what only the team had) are fitted from pairs of good ideas under the edge and applied to all ideas.
- `−` Complete linkage on judgments drops a pair judged the same when a third idea is the same as one and not the other.

## Alternatives considered

- **One line, as ADR-0022 had it, with the bias reported.** The bias is as large as the effect.
- **A line for each kind of pair for the headline too.** It removes the bias on average and stays a guess pair by pair: between 0.14 and 0.22 a third of two-model pairs are the same idea and none of one model's.
- **Judge every doubtful pair, good or not.** Three to four times the pairs, for counts the verdict does not use.
- **A lower distance under which pairs are taken as the same.** Under 0.14 Opus still judged 3 of 10 pairs different.
- **Another embedding model.** It may shift the lines; it does not make a distance a judgment.
