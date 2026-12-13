# ADR-0017: Measure three simple multi-call strategies beside the swarm before deciding what replaces it

- **Status:** accepted
- **Date:** 2026-12-13

## Context

The closing measurement of Phase 5 (`evals/results/2026-11-17-closing`, answers made on 2026-11-17, scored on 2026-12-13) put five arms on the ten problems, every answer asked for about 900 words and scored alone, twice:

| Arm               | Mean | Problems scored | Calls an answer | Minutes | Cost an answer |
| ----------------- | ---- | --------------- | --------------- | ------- | -------------- |
| `call:sonnet`     | 88.8 | 10              | 1               | 0.4     | $0.0234        |
| `call:haiku`      | 79.9 | 10              | 1               | 0.2     | $0.0009        |
| `swarm:cheap`     | 77.3 | 10              | 23.2            | 4.7     | $0.0186        |
| `swarm:dev`       | 55.7 | 10              | 23.1            | 5.3     | free           |
| `call:local-fast` | 50.0 | 8               | 1.3             | 0.2     | free           |

- `swarm:cheap` against one call of the model that writes its answer (`call:haiku`): −2.6 points, standard error 2.0, ten problems. About two dozen calls do not beat one.
- `swarm:dev` against `call:local-fast`: +4.9, standard error 2.1, on the eight problems where the call was not void. That is 2.3 standard errors, just over the line this project uses, with the usual 95 % bar for eight problems at about 2.4. It buys five points for about 23 calls and five minutes, and still sits 24 points under one Haiku call.

So the blackboard swarm, as built, does not pay for itself on the paid profile and pays little on the free one. Before deciding what replaces it, Hai asked (2026-12-13) for three simpler ways of spending more than one call to be measured in the same harness, beside the same five arms: letting the model think, merging several independent drafts, and having a draft critiqued and rewritten. He was shown the table above before any of this was run, and chose to carry on, with the arms that end on `local-fast` also set against `swarm:dev`.

These are trial pipelines. They live in `evals/` and nothing in `packages/core`, `packages/providers`, the controller or the UI changes for them. The problems, the rubrics, the judge and the call arms' prompt stay exactly as they are.

## Decision

### Three new kinds of arm for `pnpm eval:measure`

Each is asked for the same words as every other arm by the same sentence (`lengthInstruction`), answers in the call arm's shape (`paragraphs`), falls under the same void rule (under half its word budget after one retry with the same prompt), and under the same cap of $0.03 on one answer, which here is the sum of its calls, drafts included. Every call goes through the traced models and the `model_calls` ledger (roles `eval-draft`, `eval-think`, `eval-merge`, `eval-critique`, `eval-revise`). A call is made only at its whole output allowance; one that would have to shrink is not made.

- **Thinking: `call:<alias>` on an Anthropic alias with `think: true`** (`call:haiku-think`). The call arm's system prompt and prompt, byte for byte. Thinking is billed as output and counts against the allowance (ADR-0013), so the call gets 8,000 output tokens of room on top of the answer's allowance; the word budget stays what the answer's own allowance buys. A reply that stops on its allowance is asked for once more and is void if it stops there again; nothing of it is salvaged, because running out of room that was mostly for thinking says the answer was not written, not that it was long. Thinking tokens are recorded per answer.
- **Sample and merge: `sample:<alias>[+<merger>]`.** Three independent drafts, then one merge call (by `<alias>` unless a merger is named) that sees the problem and the drafts that are not void, numbered as it sees them. The merger writes a new answer: it keeps what is strongest, settles every disagreement by choosing, rechecks the figures the drafts disagree on, may correct or add from its own knowledge, and never mentions the drafts. One void draft: the other two are merged. Fewer than two left: the answer is void and no merge call is made.
- **Draft, critique, revise: `refine:<writer>[+<critic>]`.** A critic (the writer's model unless one is named) sees the problem as the arms see it and the current answer, never the rubric and never its own earlier findings. It returns findings, most severe first, each with where it is, what is wrong, a severity of blocking, major or minor, and what a fix needs; it checks that every success criterion is answered concretely, every constraint respected, every figure recomputed, no part contradicts another, and no claim is wrong or baseless, and it does not comment on style. The writer then rewrites the whole answer, fixing the blocking and major findings it agrees with, without mentioning the review. Once more at most (five calls); it stops early when a critique has nothing blocking or major. A reply over a limit is trimmed, never rejected: over eight findings, the eight most severe are kept in the order given and the number dropped is recorded; a critique cut off at its allowance (2,000 output tokens) keeps the findings it finished. A critique of which nothing can be read is asked for once more, and if that fails too the refinement stops with the answer it has. Minor findings are recorded and not sent to the writer. A last rewrite that is void makes the answer void.

### One pool of drafts, and the draft as an arm of its own

- **A draft is exactly what `call:<alias>` makes**: the same function (`generateGuardedBaseline`), prompt, allowance, guard and model instance. Drafts are kept on disk, three to a run (`drafts/<problem>/<alias>--r<run>--d<1..3>.json`), and every arm that starts from a model's drafts starts from the same ones: `sample:haiku` and `refine:haiku` share a pool, the four arms on `local-fast` another. A draft is paid for once and counted once in the stage's total; an answer's own cost, the figure held to $0.03, counts the drafts it used.
- **A run's starting draft is its first draft that is not void.** A refine arm rewrites it. In November `call:local-fast` was void on two problems even after its retry; without this rule those two would be missing again. The report says how often the starting draft was not the first.
- **`draft:<alias>` is a derived arm**: the starting draft of each run, scored twice like any answer. It is the single call of the model in the very run the strategies built on.
- **A refine answer that no rewrite changed is its starting draft word for word**, and takes that draft's scores instead of being judged again: scoring one text twice more would only add the judge's noise to a difference that is exactly zero.

### The comparison that counts is within a run

- **Main: each sample and refine arm against its starting draft, paired by run.** Run r of the arm minus run r of `draft:<alias>`, averaged within a problem, then the mean and its standard error over problems. The draft's own luck is in both sides and cancels.
- **Beside it: against `closing`'s single call** on the model that writes the arm's final answer; the arms that use two models are set against both. Not paired, and that call was made once per problem. The draft arms are set against the same call too, which shows how far one call moves when it is made again.
- **Against `closing`'s swarm** whose answer the same model writes (`swarm:dev` for the arms that end on `local-fast`, `swarm:cheap` for those that end on Haiku).
- **A difference within two standard errors of zero is called not established**, whichever way it points. The report puts every comparison in one table with that verdict, and says how many comparisons there are, since at two standard errors about one in twenty crosses by chance.
- **Correctness beside the rest.** For every arm, `closing`'s included, the report gives the mean on the rubric's `correctness` criterion beside the mean on all other criteria, each as a share of the points available, on the eight problems whose rubric has that criterion.

### A second measurement that reads the first

The arms are measured as a second measurement, `strategies`, made with `--beside closing`: its report loads `closing`'s folder read-only and shows its five arms in the same tables. Nothing of `closing` is generated or scored again, and nothing is written to it. The report refuses if the two are not of the same problems and says in its header where they were otherwise not made alike.

The arms: `call:haiku-think`, `sample:haiku`, `refine:haiku`, `sample:local-fast`, `refine:local-fast`, `sample:local-fast+haiku`, `refine:local-fast+haiku`; two runs per problem for the sample and refine arms; all ten problems. Caps: $1.50 to generate, $5.25 to score (two scores per answer, the starting drafts included), $0.03 an answer.

### Three prompts as files, tuned on mechanics only

`evals/prompts/merger.md`, `critic.md` and `reviser.md`, each with a `version:` front matter. A test pins each version to the hash of its file, so a change of text without a bump fails `pnpm test`; the manifest and every answer record the version and hash they were made with; and a measurement refuses to go on once a file differs from the one it started with. The merger's and the reviser's answer contract is the call arm's own sentences, so the form of the answer is not what differs between arms.

They are tuned on the three development problems only, and only for their mechanics, with no judge call: merges and rewrites long enough and not cut off, no mention of the drafts or the review, findings that name a place and are not about style, severities that are neither all blocking nor all minor, a rewrite that keeps most of its draft. At most three rounds on Haiku and two on `local-fast`, $0.25 in all; then the ten problems are run once.

### Parked until these results are in

LLM bidding, stall escalation with critic gating, and thinking on for the swarm's Critic and Synthesizer (the remaining Step 2 items of Phase 5) are not worked on until this measurement says whether the swarm is the thing to improve.

## Consequences

- `+` Whether a handful of calls beats one, and by how much, is measured on the same problems, rubric, judge and length as the swarm was, at a cost of cents.
- `+` The same-run comparison separates what a strategy adds from the luck of the draft it started from; `closing` could not do that for its call arms, which have one answer per problem.
- `+` The draft arms give the first measure of how far a single call moves from one call to the next.
- `+` Mergers and critics on different models are compared like for like: they read the same drafts.
- `−` Sharing drafts makes the arms on one model dependent: a lucky or unlucky set of drafts moves `sample:` and `refine:` together. Their differences from the draft are what to read, not their means side by side.
- `−` Two runs per problem is a thin estimate of run-to-run spread.
- `−` About thirty comparisons from one set of scores: one or two verdicts of "ahead" or "behind" are what chance alone gives.
- `−` Prompts tuned without the judge may be far from the best a strategy can do. A strategy that loses here has lost with a first prompt, not for good.
- `−` `evals/` now holds pipeline code that is not the product. Whatever is adopted has to be built again where it belongs, behind an ADR of its own. This ADR records the design of the measurement; what its results decide is a later one.

## Alternatives considered

- **Let `closing` take on the new arms.** It would need run counts per arm in its manifest, caps re-based on money already spent, and answers from two commits in one folder. A second measurement that reads the first leaves `closing` as it was made.
- **Compare only against `closing`'s call.** One call per problem made a month earlier: its call-to-call luck would be all in the difference, and `call:local-fast` is missing on two problems.
- **Score only the final answers and infer the draft's score from `closing`.** The same objection; scoring each run's starting draft costs 80 judge calls and buys the paired comparison.
- **Have the merger pick the best draft.** That measures the picker. Hai asked for a new answer written from all of them.
- **Show the critic the rubric.** The arms never see it, and a critic that does would be tuning the answer to the judge.
- **Tune the prompts against the judge on the development set.** It would spend most of the budget before the measurement and fit three prompts to three problems; mechanics can be checked by reading.
- **Reject a critique with more than eight findings and ask again.** A call spent to learn what trimming gives for nothing (the lesson of ADR-0015: no reply is rejected for its length).
- **Give the thinking call the plain allowance.** At 2,700 tokens the thinking would eat the answer; the measurement would be of a truncated call.
- **Filter merged or rewritten answers for words like "draft" or "review".** ADR-0014 and ADR-0016 found such filters catch honest words; the prompts forbid it and the tuning rounds check it by reading.
