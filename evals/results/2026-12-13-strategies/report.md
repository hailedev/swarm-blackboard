# Measurement: strategies

- Arms: `call:haiku-think`, `sample:haiku`, `refine:haiku`, `sample:local-fast`, `refine:local-fast`, `sample:local-fast+haiku`, `refine:local-fast+haiku`; 2 runs per problem for a sample, refine or swarm arm, one call for a call arm
  - call:haiku-think: one call of `haiku-think` (anthropic/claude-haiku-5-5), thinking, with 8000 output tokens of room for it on top of the answer's
  - sample:haiku: three calls of `haiku` (anthropic/claude-haiku-5-5), each as `call:haiku` makes it, merged into one answer by the same model
  - refine:haiku: one call of `haiku` (anthropic/claude-haiku-5-5) as `call:haiku` makes it, critiqued by the same model and rewritten by its writer, twice at most
  - sample:local-fast: three calls of `local-fast` (ollama/qwen3.6:35b-mlx), each as `call:local-fast` makes it, merged into one answer by the same model
  - refine:local-fast: one call of `local-fast` (ollama/qwen3.6:35b-mlx) as `call:local-fast` makes it, critiqued by the same model and rewritten by its writer, twice at most
  - sample:local-fast+haiku: three calls of `local-fast` (ollama/qwen3.6:35b-mlx), each as `call:local-fast` makes it, merged into one answer by `haiku` (anthropic/claude-haiku-5-5)
  - refine:local-fast+haiku: one call of `local-fast` (ollama/qwen3.6:35b-mlx) as `call:local-fast` makes it, critiqued by `haiku` (anthropic/claude-haiku-5-5) and rewritten by its writer, twice at most
  - judge: `sonnet` (anthropic/claude-sonnet-5-5)
  - answer length sized on: `sonnet` (anthropic/claude-sonnet-5-5)
- Derived, not asked for: `draft:haiku`, `draft:local-fast`, the starting draft of each run, scored like any answer
- Beside it: the arms of `closing` (`call:sonnet`, `call:haiku`, `swarm:cheap`, `swarm:dev`, `call:local-fast`), read from that measurement’s records; nothing of it was generated or scored again
- Problems: 10; every answer asked for about 900 words with the same sentence; each answer capped at $0.0300, its drafts counted
- Scoring: each answer alone against the rubric, 2 times, blind to the arm; nothing is judged pairwise
- Prompts: `merger.md` version 3 (c6bcfce6), `critic.md` version 1 (dd4817ec), `reviser.md` version 2 (dcd5fdc1)
- Commit: `e1bae4d`
- Spent: answers $0.2872 of a $1.5000 cap ($0.0557 of it on drafts, each paid for once); scores $4.8255 of a $5.2500 cap

## Stage 1: the answers

130 of 130 answers made; 0 void, 0 failed, 0 not yet made. Void: no answer, or under half its word budget after its one retry; not scored, and left out of every mean. Failed: nothing came of the attempt for a reason outside the arm; tried again by the next invocation.

| Arm | Expected | Answered | Void | Failed | Not yet made | Cost of its own calls | Words min / median / max |
|---|---|---|---|---|---|---|---|
| `call:haiku-think` | 10 | 10 | 0 | 0 | 0 | $0.0236 | 768 / 858 / 1059 |
| `sample:haiku` | 20 | 20 | 0 | 0 | 0 | $0.0329 | 917 / 1146 / 1262 |
| `refine:haiku` | 20 | 20 | 0 | 0 | 0 | $0.0995 | 991 / 1142 / 1319 |
| `sample:local-fast` | 20 | 20 | 0 | 0 | 0 | $0.0000 | 648 / 898 / 1125 |
| `refine:local-fast` | 20 | 20 | 0 | 0 | 0 | $0.0000 | 498 / 974 / 1667 |
| `sample:local-fast+haiku` | 20 | 20 | 0 | 0 | 0 | $0.0322 | 795 / 954 / 1293 |
| `refine:local-fast+haiku` | 20 | 20 | 0 | 0 | 0 | $0.0432 | 544 / 1036 / 1406 |

**The draft pool.** Each draw is one call exactly as `call:<alias>` makes it, with that arm’s one retry. A draw that is void is kept on record and the run draws again, until it has 3 that are not void or 8 were drawn. Every arm that starts from a model’s drafts starts from the same ones: a sample arm merges the run’s first 3 that are not void, a refine arm rewrites the first, and that one is scored as `draft:<alias>`.

| Model | Runs | Drafts drawn | Not void | Void | Void, % of drawn | Failed | Took a second attempt | Cost | Words min / median / max | Runs that drew more than three | Runs left with fewer than three | Runs starting from draw 1 | from a later draw | with no draft | not yet known |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `haiku` | 20 | 60 | 60 | 0 | 0 | 0 | 0 | $0.0557 | 654 / 890 / 1199 | 0 | 0 | 20 | 0 | 0 | 0 |
| `local-fast` | 20 | 66 | 60 | 6 | 9 | 0 | 23 | $0.0000 | 483 / 1036 / 2126 | 5 | 0 | 18 | 2 | 0 | 0 |

| Sample arm | Answers | Draws they looked at | Void among them | Merged three | Merged two | No merge | Merge asked again for length | Merge cut off | Asked again for naming its drafts | Second answer kept | Still names them (flagged) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `sample:haiku` | 20 | 60 | 0 | 20 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| `sample:local-fast` | 20 | 66 | 6 | 20 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `sample:local-fast+haiku` | 20 | 66 | 6 | 20 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

A merge whose answer names the drafts it was made from (“Draft 2”, “neither draft”, “the drafts disagree”: the label and a few narrow phrases, never the word alone) is asked for once more, with the sentences quoted and the first answer to build on, as the swarm’s write-up is for a leak. Of the two the one with fewer such sentences is kept, then the longer; no answer is edited. One that still names them is scored like any other and listed here.

| Refine arm | Answers | Stopped early after critique 1 | after critique 2 | Rewrote twice | Other endings | Unchanged (the draft stands) | Started from a later draw | Rewrites made | kept | not kept: void | not kept: cut off | Rewrite length, % of what it rewrote: min / median / max |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `refine:haiku` | 20 | 0 | 0 | 20 | — | 0 | 0 | 40 | 40 | 0 | 0 | 98 / 112 / 149 |
| `refine:local-fast` | 20 | 0 | 0 | 20 | — | 0 | 2 | 40 | 40 | 0 | 0 | 56 / 100 / 124 |
| `refine:local-fast+haiku` | 20 | 0 | 0 | 20 | — | 0 | 2 | 40 | 40 | 0 | 0 | 68 / 98 / 181 |

A rewrite that is void (under half its word budget after its retry) or was cut off at its allowance does not become the answer: the version before it stands and the refinement ends there. How long a rewrite is beside what it rewrote is otherwise the writer’s own, and is shown, not checked.

Findings per critique, by severity. A critique with nothing blocking or major ends the refinement; minor findings are recorded and not sent to the writer.

| Refine arm | Round | Critiques | Blocking | Major | Minor | Findings per critique | Dropped over eight | Cut off, salvaged | Unreadable | Rewrites that followed |
|---|---|---|---|---|---|---|---|---|---|---|
| `refine:haiku` | 1 | 20 | 7 | 57 | 62 | 6.3 | 0 | 0 | 0 | 20 |
| `refine:haiku` | 2 | 20 | 10 | 48 | 68 | 6.3 | 0 | 2 | 0 | 20 |
| `refine:local-fast` | 1 | 20 | 36 | 38 | 20 | 4.7 | 0 | 0 | 0 | 20 |
| `refine:local-fast` | 2 | 20 | 28 | 42 | 22 | 4.6 | 0 | 0 | 0 | 20 |
| `refine:local-fast+haiku` | 1 | 20 | 18 | 78 | 35 | 6.5 | 0 | 1 | 0 | 20 |
| `refine:local-fast+haiku` | 2 | 20 | 17 | 77 | 49 | 7.2 | 0 | 1 | 0 | 20 |

| Thinking arm | Answers | Thinking tokens per answer: min / median / max | mean | Mean output tokens billed | Allowance | Second attempts |
|---|---|---|---|---|---|---|
| `call:haiku-think` | 10 | 1187 / 2806 / 4141 | 2840 | 4514 | 10696 | 0 |

## Stage 2: the scores

340 of 340 scores given (2 for each answer that is judged, the starting drafts included); 0 failed, 0 not yet given. 0 refine answer(s) are their starting draft word for word: they take that draft’s scores and were not judged again.

## Per arm

Rubric score in percent. An answer’s score is the mean of its scores; an arm’s score on a problem is the mean over its answers; the mean and the spread are over problems. Cost, calls and minutes are per answer made, and for a sample or refine arm count the drafts it used, as if it had run alone; minutes are the calls’ own latencies added up. Arms marked `closing` are that measurement’s, from its own records.

| Arm | Mean | SD over problems | Lowest to highest problem | Problems | Development set | Held out | Answers at 100 % | Cost per answer | Calls | Minutes |
|---|---|---|---|---|---|---|---|---|---|---|
| `call:sonnet` · closing | **88.8** | 6.9 | 82.1 to 100.0 | 10 | 89.3 (n 3) | 88.6 (n 7) | 1 of 10 | $0.0234 | 1.0 | 0.3 |
| `call:haiku` · closing | **79.9** | 12.0 | 61.9 to 95.5 | 10 | 77.8 (n 3) | 80.8 (n 7) | 0 of 10 | $0.0009 | 1.0 | 0.2 |
| `swarm:cheap` · closing | **77.3** | 9.3 | 62.3 to 91.7 | 10 | 76.2 (n 3) | 77.7 (n 7) | 0 of 30 | $0.0186 | 23.2 | 4.7 |
| `swarm:dev` · closing | **55.7** | 7.7 | 38.5 to 65.9 | 10 | 55.0 (n 3) | 56.0 (n 7) | 0 of 30 | $0.0000 | 23.1 | 5.3 |
| `call:local-fast` · closing | **50.0** | 10.4 | 31.0 to 60.6 | 8 | 44.6 (n 2) | 51.7 (n 6) | 0 of 8 | $0.0000 | 1.3 | 0.2 |
| `draft:haiku` · starting drafts | **77.9** | 9.0 | 69.0 to 92.4 | 10 | 77.9 (n 3) | 77.9 (n 7) | 0 of 20 | $0.0009 | 1.0 | 0.2 |
| `draft:local-fast` · starting drafts | **55.5** | 8.9 | 36.9 to 65.3 | 10 | 55.5 (n 3) | 55.5 (n 7) | 0 of 20 | $0.0000 | 1.4 | 0.3 |
| `call:haiku-think` | **85.9** | 10.1 | 70.2 to 100.0 | 10 | 87.7 (n 3) | 85.1 (n 7) | 1 of 10 | $0.0024 | 1.0 | 0.4 |
| `sample:haiku` | **86.1** | 9.0 | 76.2 to 98.8 | 10 | 84.7 (n 3) | 86.7 (n 7) | 2 of 20 | $0.0044 | 4.0 | 0.7 |
| `refine:haiku` | **87.6** | 8.4 | 73.2 to 100.0 | 10 | 85.1 (n 3) | 88.7 (n 7) | 2 of 20 | $0.0059 | 5.3 | 0.7 |
| `sample:local-fast` | **56.3** | 9.3 | 40.5 to 67.3 | 10 | 58.3 (n 3) | 55.4 (n 7) | 0 of 20 | $0.0000 | 5.5 | 1.3 |
| `refine:local-fast` | **55.2** | 9.7 | 38.5 to 67.3 | 10 | 53.1 (n 3) | 56.0 (n 7) | 0 of 20 | $0.0000 | 5.7 | 1.5 |
| `sample:local-fast+haiku` | **78.7** | 9.1 | 61.9 to 91.1 | 10 | 74.8 (n 3) | 80.4 (n 7) | 0 of 20 | $0.0016 | 5.5 | 1.1 |
| `refine:local-fast+haiku` | **60.2** | 7.9 | 47.0 to 72.6 | 10 | 57.9 (n 3) | 61.2 (n 7) | 0 of 20 | $0.0022 | 5.7 | 1.3 |

## Correctness beside the other criteria

The `correctness` criterion of the rubric (no wrong or baseless claim, figures that hold) beside all the other criteria together, each as a percentage of the points available on it; the other criteria are weighted as the rubric weights them. Both columns are over the problems whose rubric has a `correctness` criterion and on which the arm has a scored answer, so the two are read on the same answers; a problem without the criterion is in neither.

| Arm | Correctness | Other criteria | Correctness − others | Problems |
|---|---|---|---|---|
| `call:sonnet` · closing | 81.2 | 89.6 | -8.3 | 8 |
| `call:haiku` · closing | 66.7 | 80.1 | -13.4 | 8 |
| `swarm:cheap` · closing | 54.9 | 79.7 | -24.9 | 8 |
| `swarm:dev` · closing | 28.5 | 60.5 | -32.0 | 8 |
| `call:local-fast` · closing | 19.4 | 53.8 | -34.3 | 6 |
| `draft:haiku` · starting drafts | 68.8 | 77.9 | -9.2 | 8 |
| `draft:local-fast` · starting drafts | 27.1 | 60.0 | -32.9 | 8 |
| `call:haiku-think` | 87.5 | 84.2 | +3.3 | 8 |
| `sample:haiku` | 79.2 | 86.8 | -7.6 | 8 |
| `refine:haiku` | 87.5 | 86.8 | +0.7 | 8 |
| `sample:local-fast` | 28.1 | 60.0 | -31.9 | 8 |
| `refine:local-fast` | 30.2 | 57.8 | -27.6 | 8 |
| `sample:local-fast+haiku` | 61.5 | 81.2 | -19.7 | 8 |
| `refine:local-fast+haiku` | 31.2 | 63.7 | -32.4 | 8 |

## Verdicts

Every comparison of this report in one table. Δ is the first arm minus the second, in points; a difference within two standard errors of zero is not established by this measurement, whichever way it points.

| Arm | Against | How | Problems | Mean Δ | Standard error | Δ in standard errors | Verdict |
|---|---|---|---|---|---|---|---|
| `sample:haiku` | `draft:haiku` | same run, paired | 10 | **+8.2** | 1.1 | 7.3 | ahead by more than two standard errors |
| `refine:haiku` | `draft:haiku` | same run, paired | 10 | **+9.8** | 1.3 | 7.3 | ahead by more than two standard errors |
| `sample:local-fast` | `draft:local-fast` | same run, paired | 10 | **+0.8** | 1.8 | 0.4 | inside two standard errors: not established |
| `refine:local-fast` | `draft:local-fast` | same run, paired | 10 | **-0.3** | 2.5 | -0.1 | inside two standard errors: not established |
| `sample:local-fast+haiku` | `draft:local-fast` | same run, paired | 10 | **+23.2** | 3.2 | 7.2 | ahead by more than two standard errors |
| `refine:local-fast+haiku` | `draft:local-fast` | same run, paired | 10 | **+4.7** | 2.5 | 1.9 | inside two standard errors: not established |
| `call:haiku-think` | `draft:haiku` | by problem, not paired | 10 | **+8.0** | 1.7 | 4.6 | ahead by more than two standard errors |
| `sample:local-fast+haiku` | `draft:haiku` | by problem, not paired | 10 | **+0.8** | 2.1 | 0.4 | inside two standard errors: not established |
| `refine:local-fast+haiku` | `draft:haiku` | by problem, not paired | 10 | **-17.7** | 2.4 | -7.3 | behind by more than two standard errors |
| `call:haiku-think` | `call:haiku` · closing | by problem, not paired | 10 | **+6.0** | 1.8 | 3.3 | ahead by more than two standard errors |
| `sample:haiku` | `call:haiku` · closing | by problem, not paired | 10 | **+6.2** | 2.0 | 3.1 | ahead by more than two standard errors |
| `refine:haiku` | `call:haiku` · closing | by problem, not paired | 10 | **+7.8** | 1.8 | 4.4 | ahead by more than two standard errors |
| `sample:local-fast` | `call:local-fast` · closing | by problem, not paired | 8 | **+6.9** | 2.2 | 3.1 | ahead by more than two standard errors |
| `refine:local-fast` | `call:local-fast` · closing | by problem, not paired | 8 | **+5.2** | 3.1 | 1.7 | inside two standard errors: not established |
| `sample:local-fast+haiku` | `call:haiku` · closing | by problem, not paired | 10 | **-1.2** | 1.8 | -0.6 | inside two standard errors: not established |
| `sample:local-fast+haiku` | `call:local-fast` · closing | by problem, not paired | 8 | **+29.6** | 4.1 | 7.2 | ahead by more than two standard errors |
| `refine:local-fast+haiku` | `call:local-fast` · closing | by problem, not paired | 8 | **+10.5** | 2.8 | 3.7 | ahead by more than two standard errors |
| `refine:local-fast+haiku` | `call:haiku` · closing | by problem, not paired | 10 | **-19.7** | 2.2 | -8.8 | behind by more than two standard errors |
| `draft:haiku` | `call:haiku` · closing | by problem, not paired | 10 | **-2.0** | 1.8 | -1.1 | inside two standard errors: not established |
| `draft:local-fast` | `call:local-fast` · closing | by problem, not paired | 8 | **+4.7** | 1.3 | 3.5 | ahead by more than two standard errors |
| `call:haiku-think` | `swarm:cheap` · closing | by problem, not paired | 10 | **+8.6** | 2.4 | 3.6 | ahead by more than two standard errors |
| `sample:haiku` | `swarm:cheap` · closing | by problem, not paired | 10 | **+8.8** | 2.0 | 4.4 | ahead by more than two standard errors |
| `refine:haiku` | `swarm:cheap` · closing | by problem, not paired | 10 | **+10.4** | 1.7 | 6.1 | ahead by more than two standard errors |
| `sample:local-fast` | `swarm:dev` · closing | by problem, not paired | 10 | **+0.6** | 2.0 | 0.3 | inside two standard errors: not established |
| `refine:local-fast` | `swarm:dev` · closing | by problem, not paired | 10 | **-0.5** | 2.1 | -0.2 | inside two standard errors: not established |
| `sample:local-fast+haiku` | `swarm:cheap` · closing | by problem, not paired | 10 | **+1.5** | 2.3 | 0.6 | inside two standard errors: not established |
| `refine:local-fast+haiku` | `swarm:dev` · closing | by problem, not paired | 10 | **+4.5** | 1.7 | 2.7 | ahead by more than two standard errors |
| `draft:haiku` | `swarm:cheap` · closing | by problem, not paired | 10 | **+0.6** | 1.3 | 0.5 | inside two standard errors: not established |
| `draft:local-fast` | `swarm:dev` · closing | by problem, not paired | 10 | **-0.2** | 1.7 | -0.1 | inside two standard errors: not established |

## The same run: each arm against the draft it started from

The main comparison. Run r of the arm is set against `draft:<alias>` run r: the very call it started from, made minutes earlier by the same model with the call arm’s own prompt. Δ is the mean of those differences within a problem; the mean and its standard error are over problems. Run-to-run luck of the draft is in both sides, so it cancels.

### `sample:haiku` against `draft:haiku`

| Problem | `draft:haiku` | `sample:haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 84.5 (83.3, 85.7) | 98.8 (97.6, 100.0) | +14.3 |
| local-first-sync | 82.6 (80.6, 84.7) | 94.4 (94.4, 94.4) | +11.8 |
| api-rate-limiting (dev) | 91.0 (90.3, 91.7) | 94.4 (100.0, 88.9) | +3.5 |
| oidc-migration (dev) | 69.0 (66.7, 71.4) | 79.2 (84.5, 73.8) | +10.1 |
| flaky-test-suite | 69.0 (69.0, 69.0) | 77.4 (71.4, 83.3) | +8.3 |
| confidential-llm-summaries | 74.2 (72.7, 75.8) | 78.8 (78.8, 78.8) | +4.5 |
| eu-log-retention | 92.4 (87.9, 97.0) | 97.0 (97.0, 97.0) | +4.5 |
| teen-reading-programme (dev) | 73.8 (76.2, 71.4) | 80.4 (83.3, 77.4) | +6.5 |
| onboarding-dropoff | 73.1 (74.4, 71.8) | 84.0 (83.3, 84.6) | +10.9 |
| monorepo-decision | 69.0 (64.3, 73.8) | 76.2 (69.0, 83.3) | +7.1 |

Over 10 problems: mean Δ **+8.2** points (SD 3.6, standard error 1.1); ahead on 10, behind on 0, level on 0. **Ahead by more than two standard errors.**

### `refine:haiku` against `draft:haiku`

| Problem | `draft:haiku` | `refine:haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 84.5 (83.3, 85.7) | 95.2 (97.6, 92.9) | +10.7 |
| local-first-sync | 82.6 (80.6, 84.7) | 91.7 (91.7, 91.7) | +9.0 |
| api-rate-limiting (dev) | 91.0 (90.3, 91.7) | 100.0 (100.0, 100.0) | +9.0 |
| oidc-migration (dev) | 69.0 (66.7, 71.4) | 73.2 (72.6, 73.8) | +4.2 |
| flaky-test-suite | 69.0 (69.0, 69.0) | 80.4 (84.5, 76.2) | +11.3 |
| confidential-llm-summaries | 74.2 (72.7, 75.8) | 86.4 (90.9, 81.8) | +12.1 |
| eu-log-retention | 92.4 (87.9, 97.0) | 95.5 (97.0, 93.9) | +3.0 |
| teen-reading-programme (dev) | 73.8 (76.2, 71.4) | 82.1 (90.5, 73.8) | +8.3 |
| onboarding-dropoff | 73.1 (74.4, 71.8) | 91.0 (87.2, 94.9) | +17.9 |
| monorepo-decision | 69.0 (64.3, 73.8) | 81.0 (78.6, 83.3) | +11.9 |

Over 10 problems: mean Δ **+9.8** points (SD 4.2, standard error 1.3); ahead on 10, behind on 0, level on 0. **Ahead by more than two standard errors.**

### `sample:local-fast` against `draft:local-fast`

| Problem | `draft:local-fast` | `sample:local-fast` | Δ |
|---|---|---|---|
| mobile-release-cadence | 59.5 (61.9, 57.1) | 57.1 (54.8, 59.5) | -2.4 |
| local-first-sync | 56.3 (58.3, 54.2) | 61.8 (66.7, 56.9) | +5.6 |
| api-rate-limiting (dev) | 65.3 (65.3, 65.3) | 65.3 (63.9, 66.7) | +0.0 |
| oidc-migration (dev) | 36.9 (35.7, 38.1) | 42.3 (45.2, 39.3) | +5.4 |
| flaky-test-suite | 55.4 (52.4, 58.3) | 54.2 (52.4, 56.0) | -1.2 |
| confidential-llm-summaries | 65.2 (65.2, 65.2) | 65.2 (69.7, 60.6) | +0.0 |
| eu-log-retention | 50.0 (54.5, 45.5) | 56.1 (54.5, 57.6) | +6.1 |
| teen-reading-programme (dev) | 64.3 (61.9, 66.7) | 67.3 (64.3, 70.2) | +3.0 |
| onboarding-dropoff | 48.7 (43.6, 53.8) | 53.2 (53.8, 52.6) | +4.5 |
| monorepo-decision | 53.6 (54.8, 52.4) | 40.5 (35.7, 45.2) | -13.1 |

Over 10 problems: mean Δ **+0.8** points (SD 5.8, standard error 1.8); ahead on 5, behind on 3, level on 2. **Inside two standard errors: not established.**

### `refine:local-fast` against `draft:local-fast`

| Problem | `draft:local-fast` | `refine:local-fast` | Δ |
|---|---|---|---|
| mobile-release-cadence | 59.5 (61.9, 57.1) | 67.3 (71.4, 63.1) | +7.7 |
| local-first-sync | 56.3 (58.3, 54.2) | 63.9 (66.7, 61.1) | +7.6 |
| api-rate-limiting (dev) | 65.3 (65.3, 65.3) | 56.9 (52.8, 61.1) | -8.3 |
| oidc-migration (dev) | 36.9 (35.7, 38.1) | 41.7 (39.3, 44.0) | +4.8 |
| flaky-test-suite | 55.4 (52.4, 58.3) | 50.0 (51.2, 48.8) | -5.4 |
| confidential-llm-summaries | 65.2 (65.2, 65.2) | 59.8 (54.5, 65.2) | -5.3 |
| eu-log-retention | 50.0 (54.5, 45.5) | 62.9 (63.6, 62.1) | +12.9 |
| teen-reading-programme (dev) | 64.3 (61.9, 66.7) | 60.7 (64.3, 57.1) | -3.6 |
| onboarding-dropoff | 48.7 (43.6, 53.8) | 38.5 (28.2, 48.7) | -10.3 |
| monorepo-decision | 53.6 (54.8, 52.4) | 50.0 (47.6, 52.4) | -3.6 |

Over 10 problems: mean Δ **-0.3** points (SD 7.9, standard error 2.5); ahead on 4, behind on 6, level on 0. **Inside two standard errors: not established.**

### `sample:local-fast+haiku` against `draft:local-fast`

| Problem | `draft:local-fast` | `sample:local-fast+haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 59.5 (61.9, 57.1) | 91.1 (89.3, 92.9) | +31.5 |
| local-first-sync | 56.3 (58.3, 54.2) | 78.5 (80.6, 76.4) | +22.2 |
| api-rate-limiting (dev) | 65.3 (65.3, 65.3) | 84.0 (86.1, 81.9) | +18.8 |
| oidc-migration (dev) | 36.9 (35.7, 38.1) | 61.9 (61.9, 61.9) | +25.0 |
| flaky-test-suite | 55.4 (52.4, 58.3) | 73.8 (73.8, 73.8) | +18.5 |
| confidential-llm-summaries | 65.2 (65.2, 65.2) | 72.0 (72.7, 71.2) | +6.8 |
| eu-log-retention | 50.0 (54.5, 45.5) | 89.4 (97.0, 81.8) | +39.4 |
| teen-reading-programme (dev) | 64.3 (61.9, 66.7) | 78.6 (76.2, 81.0) | +14.3 |
| onboarding-dropoff | 48.7 (43.6, 53.8) | 85.9 (87.2, 84.6) | +37.2 |
| monorepo-decision | 53.6 (54.8, 52.4) | 72.0 (66.7, 77.4) | +18.5 |

Over 10 problems: mean Δ **+23.2** points (SD 10.2, standard error 3.2); ahead on 10, behind on 0, level on 0. **Ahead by more than two standard errors.**

### `refine:local-fast+haiku` against `draft:local-fast`

| Problem | `draft:local-fast` | `refine:local-fast+haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 59.5 (61.9, 57.1) | 72.6 (67.9, 77.4) | +13.1 |
| local-first-sync | 56.3 (58.3, 54.2) | 54.2 (47.2, 61.1) | -2.1 |
| api-rate-limiting (dev) | 65.3 (65.3, 65.3) | 61.1 (61.1, 61.1) | -4.2 |
| oidc-migration (dev) | 36.9 (35.7, 38.1) | 47.0 (45.2, 48.8) | +10.1 |
| flaky-test-suite | 55.4 (52.4, 58.3) | 59.5 (57.1, 61.9) | +4.2 |
| confidential-llm-summaries | 65.2 (65.2, 65.2) | 62.1 (62.1, 62.1) | -3.0 |
| eu-log-retention | 50.0 (54.5, 45.5) | 69.7 (69.7, 69.7) | +19.7 |
| teen-reading-programme (dev) | 64.3 (61.9, 66.7) | 65.5 (61.9, 69.0) | +1.2 |
| onboarding-dropoff | 48.7 (43.6, 53.8) | 57.7 (53.8, 61.5) | +9.0 |
| monorepo-decision | 53.6 (54.8, 52.4) | 52.4 (52.4, 52.4) | -1.2 |

Over 10 problems: mean Δ **+4.7** points (SD 8.0, standard error 2.5); ahead on 6, behind on 4, level on 0. **Inside two standard errors: not established.**

## The same measurement: against the other model’s drafts

Not paired: the arm did not start from these drafts. An arm whose answer another model writes or reviews is set against that model’s own single call in this measurement, and the thinking call against the same model not thinking. Δ is the arm’s mean on a problem minus the draft arm’s.

### `call:haiku-think` against `draft:haiku`

| Problem | `draft:haiku` | `call:haiku-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 84.5 (83.3, 85.7) | 92.9 | +8.3 |
| local-first-sync | 82.6 (80.6, 84.7) | 84.7 | +2.1 |
| api-rate-limiting (dev) | 91.0 (90.3, 91.7) | 100.0 | +9.0 |
| oidc-migration (dev) | 69.0 (66.7, 71.4) | 72.6 | +3.6 |
| flaky-test-suite | 69.0 (69.0, 69.0) | 70.2 | +1.2 |
| confidential-llm-summaries | 74.2 (72.7, 75.8) | 84.8 | +10.6 |
| eu-log-retention | 92.4 (87.9, 97.0) | 97.0 | +4.5 |
| teen-reading-programme (dev) | 73.8 (76.2, 71.4) | 90.5 | +16.7 |
| onboarding-dropoff | 73.1 (74.4, 71.8) | 89.7 | +16.7 |
| monorepo-decision | 69.0 (64.3, 73.8) | 76.2 | +7.1 |

Over 10 problems: mean Δ **+8.0** points (SD 5.5, standard error 1.7); ahead on 10, behind on 0, level on 0. **Ahead by more than two standard errors.**

### `sample:local-fast+haiku` against `draft:haiku`

| Problem | `draft:haiku` | `sample:local-fast+haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 84.5 (83.3, 85.7) | 91.1 (89.3, 92.9) | +6.5 |
| local-first-sync | 82.6 (80.6, 84.7) | 78.5 (80.6, 76.4) | -4.2 |
| api-rate-limiting (dev) | 91.0 (90.3, 91.7) | 84.0 (86.1, 81.9) | -6.9 |
| oidc-migration (dev) | 69.0 (66.7, 71.4) | 61.9 (61.9, 61.9) | -7.1 |
| flaky-test-suite | 69.0 (69.0, 69.0) | 73.8 (73.8, 73.8) | +4.8 |
| confidential-llm-summaries | 74.2 (72.7, 75.8) | 72.0 (72.7, 71.2) | -2.3 |
| eu-log-retention | 92.4 (87.9, 97.0) | 89.4 (97.0, 81.8) | -3.0 |
| teen-reading-programme (dev) | 73.8 (76.2, 71.4) | 78.6 (76.2, 81.0) | +4.8 |
| onboarding-dropoff | 73.1 (74.4, 71.8) | 85.9 (87.2, 84.6) | +12.8 |
| monorepo-decision | 69.0 (64.3, 73.8) | 72.0 (66.7, 77.4) | +3.0 |

Over 10 problems: mean Δ **+0.8** points (SD 6.5, standard error 2.1); ahead on 5, behind on 5, level on 0. **Inside two standard errors: not established.**

### `refine:local-fast+haiku` against `draft:haiku`

| Problem | `draft:haiku` | `refine:local-fast+haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 84.5 (83.3, 85.7) | 72.6 (67.9, 77.4) | -11.9 |
| local-first-sync | 82.6 (80.6, 84.7) | 54.2 (47.2, 61.1) | -28.5 |
| api-rate-limiting (dev) | 91.0 (90.3, 91.7) | 61.1 (61.1, 61.1) | -29.9 |
| oidc-migration (dev) | 69.0 (66.7, 71.4) | 47.0 (45.2, 48.8) | -22.0 |
| flaky-test-suite | 69.0 (69.0, 69.0) | 59.5 (57.1, 61.9) | -9.5 |
| confidential-llm-summaries | 74.2 (72.7, 75.8) | 62.1 (62.1, 62.1) | -12.1 |
| eu-log-retention | 92.4 (87.9, 97.0) | 69.7 (69.7, 69.7) | -22.7 |
| teen-reading-programme (dev) | 73.8 (76.2, 71.4) | 65.5 (61.9, 69.0) | -8.3 |
| onboarding-dropoff | 73.1 (74.4, 71.8) | 57.7 (53.8, 61.5) | -15.4 |
| monorepo-decision | 69.0 (64.3, 73.8) | 52.4 (52.4, 52.4) | -16.7 |

Over 10 problems: mean Δ **-17.7** points (SD 7.7, standard error 2.4); ahead on 0, behind on 10, level on 0. **Behind by more than two standard errors.**

## Against the single call of the earlier measurement

Each new arm against one call, made in `closing`, of the model that writes its final answer, and the arms that use two models against both. Not paired, and the call was made once per problem, so its own call-to-call luck is all in Δ. The last tables set this measurement’s drafts against that call: the same model asked the same thing again, which shows how far a single call moves on its own.

### `call:haiku-think` against `call:haiku`

| Problem | `call:haiku` | `call:haiku-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 94.0 | 92.9 | -1.2 |
| local-first-sync | 80.6 | 84.7 | +4.2 |
| api-rate-limiting (dev) | 93.1 | 100.0 | +6.9 |
| oidc-migration (dev) | 61.9 | 72.6 | +10.7 |
| flaky-test-suite | 73.8 | 70.2 | -3.6 |
| confidential-llm-summaries | 78.8 | 84.8 | +6.1 |
| eu-log-retention | 95.5 | 97.0 | +1.5 |
| teen-reading-programme (dev) | 78.6 | 90.5 | +11.9 |
| onboarding-dropoff | 80.8 | 89.7 | +9.0 |
| monorepo-decision | 61.9 | 76.2 | +14.3 |

Over 10 problems: mean Δ **+6.0** points (SD 5.8, standard error 1.8); ahead on 8, behind on 2, level on 0. **Ahead by more than two standard errors.**

### `sample:haiku` against `call:haiku`

| Problem | `call:haiku` | `sample:haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 94.0 | 98.8 (97.6, 100.0) | +4.8 |
| local-first-sync | 80.6 | 94.4 (94.4, 94.4) | +13.9 |
| api-rate-limiting (dev) | 93.1 | 94.4 (100.0, 88.9) | +1.4 |
| oidc-migration (dev) | 61.9 | 79.2 (84.5, 73.8) | +17.3 |
| flaky-test-suite | 73.8 | 77.4 (71.4, 83.3) | +3.6 |
| confidential-llm-summaries | 78.8 | 78.8 (78.8, 78.8) | +0.0 |
| eu-log-retention | 95.5 | 97.0 (97.0, 97.0) | +1.5 |
| teen-reading-programme (dev) | 78.6 | 80.4 (83.3, 77.4) | +1.8 |
| onboarding-dropoff | 80.8 | 84.0 (83.3, 84.6) | +3.2 |
| monorepo-decision | 61.9 | 76.2 (69.0, 83.3) | +14.3 |

Over 10 problems: mean Δ **+6.2** points (SD 6.4, standard error 2.0); ahead on 9, behind on 0, level on 1. **Ahead by more than two standard errors.**

### `refine:haiku` against `call:haiku`

| Problem | `call:haiku` | `refine:haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 94.0 | 95.2 (97.6, 92.9) | +1.2 |
| local-first-sync | 80.6 | 91.7 (91.7, 91.7) | +11.1 |
| api-rate-limiting (dev) | 93.1 | 100.0 (100.0, 100.0) | +6.9 |
| oidc-migration (dev) | 61.9 | 73.2 (72.6, 73.8) | +11.3 |
| flaky-test-suite | 73.8 | 80.4 (84.5, 76.2) | +6.5 |
| confidential-llm-summaries | 78.8 | 86.4 (90.9, 81.8) | +7.6 |
| eu-log-retention | 95.5 | 95.5 (97.0, 93.9) | +0.0 |
| teen-reading-programme (dev) | 78.6 | 82.1 (90.5, 73.8) | +3.6 |
| onboarding-dropoff | 80.8 | 91.0 (87.2, 94.9) | +10.3 |
| monorepo-decision | 61.9 | 81.0 (78.6, 83.3) | +19.0 |

Over 10 problems: mean Δ **+7.8** points (SD 5.6, standard error 1.8); ahead on 9, behind on 0, level on 1. **Ahead by more than two standard errors.**

### `sample:local-fast` against `call:local-fast`

| Problem | `call:local-fast` | `sample:local-fast` | Δ |
|---|---|---|---|
| mobile-release-cadence | 57.1 | 57.1 (54.8, 59.5) | +0.0 |
| local-first-sync | 47.2 | 61.8 (66.7, 56.9) | +14.6 |
| api-rate-limiting (dev) | 58.3 | 65.3 (63.9, 66.7) | +6.9 |
| oidc-migration (dev) | 31.0 | 42.3 (45.2, 39.3) | +11.3 |
| flaky-test-suite | 57.1 | 54.2 (52.4, 56.0) | -3.0 |
| confidential-llm-summaries | 60.6 | 65.2 (69.7, 60.6) | +4.5 |
| eu-log-retention | 48.5 | 56.1 (54.5, 57.6) | +7.6 |
| teen-reading-programme (dev) | — | 67.3 (64.3, 70.2) | — |
| onboarding-dropoff | 39.7 | 53.2 (53.8, 52.6) | +13.5 |
| monorepo-decision | — | 40.5 (35.7, 45.2) | — |

Over 8 problems: mean Δ **+6.9** points (SD 6.2, standard error 2.2); ahead on 6, behind on 1, level on 1. **Ahead by more than two standard errors.**

### `refine:local-fast` against `call:local-fast`

| Problem | `call:local-fast` | `refine:local-fast` | Δ |
|---|---|---|---|
| mobile-release-cadence | 57.1 | 67.3 (71.4, 63.1) | +10.1 |
| local-first-sync | 47.2 | 63.9 (66.7, 61.1) | +16.7 |
| api-rate-limiting (dev) | 58.3 | 56.9 (52.8, 61.1) | -1.4 |
| oidc-migration (dev) | 31.0 | 41.7 (39.3, 44.0) | +10.7 |
| flaky-test-suite | 57.1 | 50.0 (51.2, 48.8) | -7.1 |
| confidential-llm-summaries | 60.6 | 59.8 (54.5, 65.2) | -0.8 |
| eu-log-retention | 48.5 | 62.9 (63.6, 62.1) | +14.4 |
| teen-reading-programme (dev) | — | 60.7 (64.3, 57.1) | — |
| onboarding-dropoff | 39.7 | 38.5 (28.2, 48.7) | -1.3 |
| monorepo-decision | — | 50.0 (47.6, 52.4) | — |

Over 8 problems: mean Δ **+5.2** points (SD 8.8, standard error 3.1); ahead on 4, behind on 4, level on 0. **Inside two standard errors: not established.**

### `sample:local-fast+haiku` against `call:haiku`

| Problem | `call:haiku` | `sample:local-fast+haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 94.0 | 91.1 (89.3, 92.9) | -3.0 |
| local-first-sync | 80.6 | 78.5 (80.6, 76.4) | -2.1 |
| api-rate-limiting (dev) | 93.1 | 84.0 (86.1, 81.9) | -9.0 |
| oidc-migration (dev) | 61.9 | 61.9 (61.9, 61.9) | +0.0 |
| flaky-test-suite | 73.8 | 73.8 (73.8, 73.8) | +0.0 |
| confidential-llm-summaries | 78.8 | 72.0 (72.7, 71.2) | -6.8 |
| eu-log-retention | 95.5 | 89.4 (97.0, 81.8) | -6.1 |
| teen-reading-programme (dev) | 78.6 | 78.6 (76.2, 81.0) | +0.0 |
| onboarding-dropoff | 80.8 | 85.9 (87.2, 84.6) | +5.1 |
| monorepo-decision | 61.9 | 72.0 (66.7, 77.4) | +10.1 |

Over 10 problems: mean Δ **-1.2** points (SD 5.7, standard error 1.8); ahead on 2, behind on 5, level on 3. **Inside two standard errors: not established.**

### `sample:local-fast+haiku` against `call:local-fast`

| Problem | `call:local-fast` | `sample:local-fast+haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 57.1 | 91.1 (89.3, 92.9) | +33.9 |
| local-first-sync | 47.2 | 78.5 (80.6, 76.4) | +31.3 |
| api-rate-limiting (dev) | 58.3 | 84.0 (86.1, 81.9) | +25.7 |
| oidc-migration (dev) | 31.0 | 61.9 (61.9, 61.9) | +31.0 |
| flaky-test-suite | 57.1 | 73.8 (73.8, 73.8) | +16.7 |
| confidential-llm-summaries | 60.6 | 72.0 (72.7, 71.2) | +11.4 |
| eu-log-retention | 48.5 | 89.4 (97.0, 81.8) | +40.9 |
| teen-reading-programme (dev) | — | 78.6 (76.2, 81.0) | — |
| onboarding-dropoff | 39.7 | 85.9 (87.2, 84.6) | +46.2 |
| monorepo-decision | — | 72.0 (66.7, 77.4) | — |

Over 8 problems: mean Δ **+29.6** points (SD 11.6, standard error 4.1); ahead on 8, behind on 0, level on 0. **Ahead by more than two standard errors.**

### `refine:local-fast+haiku` against `call:local-fast`

| Problem | `call:local-fast` | `refine:local-fast+haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 57.1 | 72.6 (67.9, 77.4) | +15.5 |
| local-first-sync | 47.2 | 54.2 (47.2, 61.1) | +6.9 |
| api-rate-limiting (dev) | 58.3 | 61.1 (61.1, 61.1) | +2.8 |
| oidc-migration (dev) | 31.0 | 47.0 (45.2, 48.8) | +16.1 |
| flaky-test-suite | 57.1 | 59.5 (57.1, 61.9) | +2.4 |
| confidential-llm-summaries | 60.6 | 62.1 (62.1, 62.1) | +1.5 |
| eu-log-retention | 48.5 | 69.7 (69.7, 69.7) | +21.2 |
| teen-reading-programme (dev) | — | 65.5 (61.9, 69.0) | — |
| onboarding-dropoff | 39.7 | 57.7 (53.8, 61.5) | +17.9 |
| monorepo-decision | — | 52.4 (52.4, 52.4) | — |

Over 8 problems: mean Δ **+10.5** points (SD 8.0, standard error 2.8); ahead on 8, behind on 0, level on 0. **Ahead by more than two standard errors.**

### `refine:local-fast+haiku` against `call:haiku`

| Problem | `call:haiku` | `refine:local-fast+haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 94.0 | 72.6 (67.9, 77.4) | -21.4 |
| local-first-sync | 80.6 | 54.2 (47.2, 61.1) | -26.4 |
| api-rate-limiting (dev) | 93.1 | 61.1 (61.1, 61.1) | -31.9 |
| oidc-migration (dev) | 61.9 | 47.0 (45.2, 48.8) | -14.9 |
| flaky-test-suite | 73.8 | 59.5 (57.1, 61.9) | -14.3 |
| confidential-llm-summaries | 78.8 | 62.1 (62.1, 62.1) | -16.7 |
| eu-log-retention | 95.5 | 69.7 (69.7, 69.7) | -25.8 |
| teen-reading-programme (dev) | 78.6 | 65.5 (61.9, 69.0) | -13.1 |
| onboarding-dropoff | 80.8 | 57.7 (53.8, 61.5) | -23.1 |
| monorepo-decision | 61.9 | 52.4 (52.4, 52.4) | -9.5 |

Over 10 problems: mean Δ **-19.7** points (SD 7.1, standard error 2.2); ahead on 0, behind on 10, level on 0. **Behind by more than two standard errors.**

### `draft:haiku` against `call:haiku`

| Problem | `call:haiku` | `draft:haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 94.0 | 84.5 (83.3, 85.7) | -9.5 |
| local-first-sync | 80.6 | 82.6 (80.6, 84.7) | +2.1 |
| api-rate-limiting (dev) | 93.1 | 91.0 (90.3, 91.7) | -2.1 |
| oidc-migration (dev) | 61.9 | 69.0 (66.7, 71.4) | +7.1 |
| flaky-test-suite | 73.8 | 69.0 (69.0, 69.0) | -4.8 |
| confidential-llm-summaries | 78.8 | 74.2 (72.7, 75.8) | -4.5 |
| eu-log-retention | 95.5 | 92.4 (87.9, 97.0) | -3.0 |
| teen-reading-programme (dev) | 78.6 | 73.8 (76.2, 71.4) | -4.8 |
| onboarding-dropoff | 80.8 | 73.1 (74.4, 71.8) | -7.7 |
| monorepo-decision | 61.9 | 69.0 (64.3, 73.8) | +7.1 |

Over 10 problems: mean Δ **-2.0** points (SD 5.7, standard error 1.8); ahead on 3, behind on 7, level on 0. **Inside two standard errors: not established.**

### `draft:local-fast` against `call:local-fast`

| Problem | `call:local-fast` | `draft:local-fast` | Δ |
|---|---|---|---|
| mobile-release-cadence | 57.1 | 59.5 (61.9, 57.1) | +2.4 |
| local-first-sync | 47.2 | 56.3 (58.3, 54.2) | +9.0 |
| api-rate-limiting (dev) | 58.3 | 65.3 (65.3, 65.3) | +6.9 |
| oidc-migration (dev) | 31.0 | 36.9 (35.7, 38.1) | +6.0 |
| flaky-test-suite | 57.1 | 55.4 (52.4, 58.3) | -1.8 |
| confidential-llm-summaries | 60.6 | 65.2 (65.2, 65.2) | +4.5 |
| eu-log-retention | 48.5 | 50.0 (54.5, 45.5) | +1.5 |
| teen-reading-programme (dev) | — | 64.3 (61.9, 66.7) | — |
| onboarding-dropoff | 39.7 | 48.7 (43.6, 53.8) | +9.0 |
| monorepo-decision | — | 53.6 (54.8, 52.4) | — |

Over 8 problems: mean Δ **+4.7** points (SD 3.8, standard error 1.3); ahead on 7, behind on 1, level on 0. **Ahead by more than two standard errors.**

## Against the swarm of the earlier measurement

Each new arm against the swarm of `closing` whose answer the same model writes: what a handful of calls buys beside what the swarm’s couple of dozen bought. Not paired.

### `call:haiku-think` against `swarm:cheap`

| Problem | `swarm:cheap` | `call:haiku-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 83.7 (79.8, 81.0, 90.5) | 92.9 | +9.1 |
| local-first-sync | 79.6 (80.6, 80.6, 77.8) | 84.7 | +5.1 |
| api-rate-limiting (dev) | 91.7 (86.1, 94.4, 94.4) | 100.0 | +8.3 |
| oidc-migration (dev) | 62.3 (67.9, 59.5, 59.5) | 72.6 | +10.3 |
| flaky-test-suite | 77.0 (78.6, 78.6, 73.8) | 70.2 | -6.7 |
| confidential-llm-summaries | 75.3 (78.8, 72.7, 74.2) | 84.8 | +9.6 |
| eu-log-retention | 89.9 (89.4, 93.9, 86.4) | 97.0 | +7.1 |
| teen-reading-programme (dev) | 74.6 (78.6, 81.0, 64.3) | 90.5 | +15.9 |
| onboarding-dropoff | 67.5 (74.4, 62.8, 65.4) | 89.7 | +22.2 |
| monorepo-decision | 71.0 (69.0, 67.9, 76.2) | 76.2 | +5.2 |

Over 10 problems: mean Δ **+8.6** points (SD 7.5, standard error 2.4); ahead on 9, behind on 1, level on 0. **Ahead by more than two standard errors.**

### `sample:haiku` against `swarm:cheap`

| Problem | `swarm:cheap` | `sample:haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 83.7 (79.8, 81.0, 90.5) | 98.8 (97.6, 100.0) | +15.1 |
| local-first-sync | 79.6 (80.6, 80.6, 77.8) | 94.4 (94.4, 94.4) | +14.8 |
| api-rate-limiting (dev) | 91.7 (86.1, 94.4, 94.4) | 94.4 (100.0, 88.9) | +2.8 |
| oidc-migration (dev) | 62.3 (67.9, 59.5, 59.5) | 79.2 (84.5, 73.8) | +16.9 |
| flaky-test-suite | 77.0 (78.6, 78.6, 73.8) | 77.4 (71.4, 83.3) | +0.4 |
| confidential-llm-summaries | 75.3 (78.8, 72.7, 74.2) | 78.8 (78.8, 78.8) | +3.5 |
| eu-log-retention | 89.9 (89.4, 93.9, 86.4) | 97.0 (97.0, 97.0) | +7.1 |
| teen-reading-programme (dev) | 74.6 (78.6, 81.0, 64.3) | 80.4 (83.3, 77.4) | +5.8 |
| onboarding-dropoff | 67.5 (74.4, 62.8, 65.4) | 84.0 (83.3, 84.6) | +16.5 |
| monorepo-decision | 71.0 (69.0, 67.9, 76.2) | 76.2 (69.0, 83.3) | +5.2 |

Over 10 problems: mean Δ **+8.8** points (SD 6.3, standard error 2.0); ahead on 10, behind on 0, level on 0. **Ahead by more than two standard errors.**

### `refine:haiku` against `swarm:cheap`

| Problem | `swarm:cheap` | `refine:haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 83.7 (79.8, 81.0, 90.5) | 95.2 (97.6, 92.9) | +11.5 |
| local-first-sync | 79.6 (80.6, 80.6, 77.8) | 91.7 (91.7, 91.7) | +12.0 |
| api-rate-limiting (dev) | 91.7 (86.1, 94.4, 94.4) | 100.0 (100.0, 100.0) | +8.3 |
| oidc-migration (dev) | 62.3 (67.9, 59.5, 59.5) | 73.2 (72.6, 73.8) | +10.9 |
| flaky-test-suite | 77.0 (78.6, 78.6, 73.8) | 80.4 (84.5, 76.2) | +3.4 |
| confidential-llm-summaries | 75.3 (78.8, 72.7, 74.2) | 86.4 (90.9, 81.8) | +11.1 |
| eu-log-retention | 89.9 (89.4, 93.9, 86.4) | 95.5 (97.0, 93.9) | +5.6 |
| teen-reading-programme (dev) | 74.6 (78.6, 81.0, 64.3) | 82.1 (90.5, 73.8) | +7.5 |
| onboarding-dropoff | 67.5 (74.4, 62.8, 65.4) | 91.0 (87.2, 94.9) | +23.5 |
| monorepo-decision | 71.0 (69.0, 67.9, 76.2) | 81.0 (78.6, 83.3) | +9.9 |

Over 10 problems: mean Δ **+10.4** points (SD 5.4, standard error 1.7); ahead on 10, behind on 0, level on 0. **Ahead by more than two standard errors.**

### `sample:local-fast` against `swarm:dev`

| Problem | `swarm:dev` | `sample:local-fast` | Δ |
|---|---|---|---|
| mobile-release-cadence | 62.3 (58.3, 61.9, 66.7) | 57.1 (54.8, 59.5) | -5.2 |
| local-first-sync | 57.4 (47.2, 66.7, 58.3) | 61.8 (66.7, 56.9) | +4.4 |
| api-rate-limiting (dev) | 60.6 (56.9, 63.9, 61.1) | 65.3 (63.9, 66.7) | +4.6 |
| oidc-migration (dev) | 38.5 (40.5, 33.3, 41.7) | 42.3 (45.2, 39.3) | +3.8 |
| flaky-test-suite | 58.3 (58.3, 54.8, 61.9) | 54.2 (52.4, 56.0) | -4.2 |
| confidential-llm-summaries | 53.5 (56.1, 53.0, 51.5) | 65.2 (69.7, 60.6) | +11.6 |
| eu-log-retention | 58.1 (47.0, 69.7, 57.6) | 56.1 (54.5, 57.6) | -2.0 |
| teen-reading-programme (dev) | 65.9 (69.0, 54.8, 73.8) | 67.3 (64.3, 70.2) | +1.4 |
| onboarding-dropoff | 50.4 (52.6, 50.0, 48.7) | 53.2 (53.8, 52.6) | +2.8 |
| monorepo-decision | 51.6 (47.6, 52.4, 54.8) | 40.5 (35.7, 45.2) | -11.1 |

Over 10 problems: mean Δ **+0.6** points (SD 6.4, standard error 2.0); ahead on 6, behind on 4, level on 0. **Inside two standard errors: not established.**

### `refine:local-fast` against `swarm:dev`

| Problem | `swarm:dev` | `refine:local-fast` | Δ |
|---|---|---|---|
| mobile-release-cadence | 62.3 (58.3, 61.9, 66.7) | 67.3 (71.4, 63.1) | +5.0 |
| local-first-sync | 57.4 (47.2, 66.7, 58.3) | 63.9 (66.7, 61.1) | +6.5 |
| api-rate-limiting (dev) | 60.6 (56.9, 63.9, 61.1) | 56.9 (52.8, 61.1) | -3.7 |
| oidc-migration (dev) | 38.5 (40.5, 33.3, 41.7) | 41.7 (39.3, 44.0) | +3.2 |
| flaky-test-suite | 58.3 (58.3, 54.8, 61.9) | 50.0 (51.2, 48.8) | -8.3 |
| confidential-llm-summaries | 53.5 (56.1, 53.0, 51.5) | 59.8 (54.5, 65.2) | +6.3 |
| eu-log-retention | 58.1 (47.0, 69.7, 57.6) | 62.9 (63.6, 62.1) | +4.8 |
| teen-reading-programme (dev) | 65.9 (69.0, 54.8, 73.8) | 60.7 (64.3, 57.1) | -5.2 |
| onboarding-dropoff | 50.4 (52.6, 50.0, 48.7) | 38.5 (28.2, 48.7) | -12.0 |
| monorepo-decision | 51.6 (47.6, 52.4, 54.8) | 50.0 (47.6, 52.4) | -1.6 |

Over 10 problems: mean Δ **-0.5** points (SD 6.6, standard error 2.1); ahead on 5, behind on 5, level on 0. **Inside two standard errors: not established.**

### `sample:local-fast+haiku` against `swarm:cheap`

| Problem | `swarm:cheap` | `sample:local-fast+haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 83.7 (79.8, 81.0, 90.5) | 91.1 (89.3, 92.9) | +7.3 |
| local-first-sync | 79.6 (80.6, 80.6, 77.8) | 78.5 (80.6, 76.4) | -1.2 |
| api-rate-limiting (dev) | 91.7 (86.1, 94.4, 94.4) | 84.0 (86.1, 81.9) | -7.6 |
| oidc-migration (dev) | 62.3 (67.9, 59.5, 59.5) | 61.9 (61.9, 61.9) | -0.4 |
| flaky-test-suite | 77.0 (78.6, 78.6, 73.8) | 73.8 (73.8, 73.8) | -3.2 |
| confidential-llm-summaries | 75.3 (78.8, 72.7, 74.2) | 72.0 (72.7, 71.2) | -3.3 |
| eu-log-retention | 89.9 (89.4, 93.9, 86.4) | 89.4 (97.0, 81.8) | -0.5 |
| teen-reading-programme (dev) | 74.6 (78.6, 81.0, 64.3) | 78.6 (76.2, 81.0) | +4.0 |
| onboarding-dropoff | 67.5 (74.4, 62.8, 65.4) | 85.9 (87.2, 84.6) | +18.4 |
| monorepo-decision | 71.0 (69.0, 67.9, 76.2) | 72.0 (66.7, 77.4) | +1.0 |

Over 10 problems: mean Δ **+1.5** points (SD 7.2, standard error 2.3); ahead on 4, behind on 6, level on 0. **Inside two standard errors: not established.**

### `refine:local-fast+haiku` against `swarm:dev`

| Problem | `swarm:dev` | `refine:local-fast+haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 62.3 (58.3, 61.9, 66.7) | 72.6 (67.9, 77.4) | +10.3 |
| local-first-sync | 57.4 (47.2, 66.7, 58.3) | 54.2 (47.2, 61.1) | -3.2 |
| api-rate-limiting (dev) | 60.6 (56.9, 63.9, 61.1) | 61.1 (61.1, 61.1) | +0.5 |
| oidc-migration (dev) | 38.5 (40.5, 33.3, 41.7) | 47.0 (45.2, 48.8) | +8.5 |
| flaky-test-suite | 58.3 (58.3, 54.8, 61.9) | 59.5 (57.1, 61.9) | +1.2 |
| confidential-llm-summaries | 53.5 (56.1, 53.0, 51.5) | 62.1 (62.1, 62.1) | +8.6 |
| eu-log-retention | 58.1 (47.0, 69.7, 57.6) | 69.7 (69.7, 69.7) | +11.6 |
| teen-reading-programme (dev) | 65.9 (69.0, 54.8, 73.8) | 65.5 (61.9, 69.0) | -0.4 |
| onboarding-dropoff | 50.4 (52.6, 50.0, 48.7) | 57.7 (53.8, 61.5) | +7.3 |
| monorepo-decision | 51.6 (47.6, 52.4, 54.8) | 52.4 (52.4, 52.4) | +0.8 |

Over 10 problems: mean Δ **+4.5** points (SD 5.3, standard error 1.7); ahead on 8, behind on 2, level on 0. **Ahead by more than two standard errors.**

### `draft:haiku` against `swarm:cheap`

| Problem | `swarm:cheap` | `draft:haiku` | Δ |
|---|---|---|---|
| mobile-release-cadence | 83.7 (79.8, 81.0, 90.5) | 84.5 (83.3, 85.7) | +0.8 |
| local-first-sync | 79.6 (80.6, 80.6, 77.8) | 82.6 (80.6, 84.7) | +3.0 |
| api-rate-limiting (dev) | 91.7 (86.1, 94.4, 94.4) | 91.0 (90.3, 91.7) | -0.7 |
| oidc-migration (dev) | 62.3 (67.9, 59.5, 59.5) | 69.0 (66.7, 71.4) | +6.7 |
| flaky-test-suite | 77.0 (78.6, 78.6, 73.8) | 69.0 (69.0, 69.0) | -7.9 |
| confidential-llm-summaries | 75.3 (78.8, 72.7, 74.2) | 74.2 (72.7, 75.8) | -1.0 |
| eu-log-retention | 89.9 (89.4, 93.9, 86.4) | 92.4 (87.9, 97.0) | +2.5 |
| teen-reading-programme (dev) | 74.6 (78.6, 81.0, 64.3) | 73.8 (76.2, 71.4) | -0.8 |
| onboarding-dropoff | 67.5 (74.4, 62.8, 65.4) | 73.1 (74.4, 71.8) | +5.6 |
| monorepo-decision | 71.0 (69.0, 67.9, 76.2) | 69.0 (64.3, 73.8) | -2.0 |

Over 10 problems: mean Δ **+0.6** points (SD 4.2, standard error 1.3); ahead on 5, behind on 5, level on 0. **Inside two standard errors: not established.**

### `draft:local-fast` against `swarm:dev`

| Problem | `swarm:dev` | `draft:local-fast` | Δ |
|---|---|---|---|
| mobile-release-cadence | 62.3 (58.3, 61.9, 66.7) | 59.5 (61.9, 57.1) | -2.8 |
| local-first-sync | 57.4 (47.2, 66.7, 58.3) | 56.3 (58.3, 54.2) | -1.2 |
| api-rate-limiting (dev) | 60.6 (56.9, 63.9, 61.1) | 65.3 (65.3, 65.3) | +4.6 |
| oidc-migration (dev) | 38.5 (40.5, 33.3, 41.7) | 36.9 (35.7, 38.1) | -1.6 |
| flaky-test-suite | 58.3 (58.3, 54.8, 61.9) | 55.4 (52.4, 58.3) | -3.0 |
| confidential-llm-summaries | 53.5 (56.1, 53.0, 51.5) | 65.2 (65.2, 65.2) | +11.6 |
| eu-log-retention | 58.1 (47.0, 69.7, 57.6) | 50.0 (54.5, 45.5) | -8.1 |
| teen-reading-programme (dev) | 65.9 (69.0, 54.8, 73.8) | 64.3 (61.9, 66.7) | -1.6 |
| onboarding-dropoff | 50.4 (52.6, 50.0, 48.7) | 48.7 (43.6, 53.8) | -1.7 |
| monorepo-decision | 51.6 (47.6, 52.4, 54.8) | 53.6 (54.8, 52.4) | +2.0 |

Over 10 problems: mean Δ **-0.2** points (SD 5.3, standard error 1.7); ahead on 3, behind on 7, level on 0. **Inside two standard errors: not established.**

## Run to run

How far the same arm moves between runs on the same problem. Pooled SD: the root of the mean within-problem variance of a run’s score. Range: highest run minus lowest. For a draft arm this is how far one call of the model moves from one call to the next.

| Arm | Problems with two or more runs | Pooled SD | Mean range | Largest range |
|---|---|---|---|---|
| `swarm:cheap` · closing | 10 | 5.0 | 8.5 | 16.7 (teen-reading-programme) |
| `swarm:dev` · closing | 10 | 6.4 | 10.8 | 22.7 (eu-log-retention) |
| `draft:haiku` · starting drafts | 10 | 3.6 | 4.2 | 9.5 (monorepo-decision) |
| `draft:local-fast` · starting drafts | 10 | 3.9 | 4.4 | 10.3 (onboarding-dropoff) |
| `sample:haiku` | 10 | 5.6 | 5.8 | 14.3 (monorepo-decision) |
| `refine:haiku` | 10 | 5.2 | 5.6 | 16.7 (teen-reading-programme) |
| `sample:local-fast` | 10 | 4.4 | 5.6 | 9.7 (local-first-sync) |
| `refine:local-fast` | 10 | 6.4 | 7.4 | 20.5 (onboarding-dropoff) |
| `sample:local-fast+haiku` | 10 | 4.6 | 4.7 | 15.2 (eu-log-retention) |
| `refine:local-fast+haiku` | 10 | 4.6 | 4.7 | 13.9 (local-first-sync) |

## The judge against itself

The same answer scored twice by the same judge with the same prompt: the absolute difference between the two scores, in points. A refine answer that took its draft’s scores repeats that draft’s difference.

| Arm | Answers scored twice | Mean difference | Largest |
|---|---|---|---|
| `call:sonnet` · closing | 10 | 4.3 | 16.7 |
| `call:haiku` · closing | 10 | 3.7 | 13.9 |
| `swarm:cheap` · closing | 30 | 3.4 | 17.9 |
| `swarm:dev` · closing | 30 | 4.1 | 23.1 |
| `call:local-fast` · closing | 8 | 2.9 | 11.1 |
| `draft:haiku` · starting drafts | 20 | 3.1 | 15.4 |
| `draft:local-fast` · starting drafts | 20 | 4.8 | 13.9 |
| `call:haiku-think` | 10 | 3.7 | 11.9 |
| `sample:haiku` | 20 | 3.5 | 16.7 |
| `refine:haiku` | 20 | 3.6 | 11.9 |
| `sample:local-fast` | 20 | 4.6 | 11.9 |
| `refine:local-fast` | 20 | 3.9 | 11.9 |
| `sample:local-fast+haiku` | 20 | 2.9 | 11.9 |
| `refine:local-fast+haiku` | 20 | 3.2 | 15.2 |

## Every arm, per problem

An arm’s score on each problem: its one answer’s score, or the mean of its runs.

| Arm | mobile-release-cadence | local-first-sync | api-rate-limiting (dev) | oidc-migration (dev) | flaky-test-suite | confidential-llm-summaries | eu-log-retention | teen-reading-programme (dev) | onboarding-dropoff | monorepo-decision | Mean |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `call:sonnet` · closing | 97.6 | 87.5 | 100.0 | 82.1 | 89.3 | 84.8 | 97.0 | 85.7 | 82.1 | 82.1 | **88.8** |
| `call:haiku` · closing | 94.0 | 80.6 | 93.1 | 61.9 | 73.8 | 78.8 | 95.5 | 78.6 | 80.8 | 61.9 | **79.9** |
| `swarm:cheap` · closing | 83.7 | 79.6 | 91.7 | 62.3 | 77.0 | 75.3 | 89.9 | 74.6 | 67.5 | 71.0 | **77.3** |
| `swarm:dev` · closing | 62.3 | 57.4 | 60.6 | 38.5 | 58.3 | 53.5 | 58.1 | 65.9 | 50.4 | 51.6 | **55.7** |
| `call:local-fast` · closing | 57.1 | 47.2 | 58.3 | 31.0 | 57.1 | 60.6 | 48.5 | — | 39.7 | — | **50.0** |
| `draft:haiku` · starting drafts | 84.5 | 82.6 | 91.0 | 69.0 | 69.0 | 74.2 | 92.4 | 73.8 | 73.1 | 69.0 | **77.9** |
| `draft:local-fast` · starting drafts | 59.5 | 56.3 | 65.3 | 36.9 | 55.4 | 65.2 | 50.0 | 64.3 | 48.7 | 53.6 | **55.5** |
| `call:haiku-think` | 92.9 | 84.7 | 100.0 | 72.6 | 70.2 | 84.8 | 97.0 | 90.5 | 89.7 | 76.2 | **85.9** |
| `sample:haiku` | 98.8 | 94.4 | 94.4 | 79.2 | 77.4 | 78.8 | 97.0 | 80.4 | 84.0 | 76.2 | **86.1** |
| `refine:haiku` | 95.2 | 91.7 | 100.0 | 73.2 | 80.4 | 86.4 | 95.5 | 82.1 | 91.0 | 81.0 | **87.6** |
| `sample:local-fast` | 57.1 | 61.8 | 65.3 | 42.3 | 54.2 | 65.2 | 56.1 | 67.3 | 53.2 | 40.5 | **56.3** |
| `refine:local-fast` | 67.3 | 63.9 | 56.9 | 41.7 | 50.0 | 59.8 | 62.9 | 60.7 | 38.5 | 50.0 | **55.2** |
| `sample:local-fast+haiku` | 91.1 | 78.5 | 84.0 | 61.9 | 73.8 | 72.0 | 89.4 | 78.6 | 85.9 | 72.0 | **78.7** |
| `refine:local-fast+haiku` | 72.6 | 54.2 | 61.1 | 47.0 | 59.5 | 62.1 | 69.7 | 65.5 | 57.7 | 52.4 | **60.2** |

## Limits

- 10 problems, and 2 runs of each sample and refine arm on each. A difference smaller than about two standard errors of the mean difference is not established. With ten problems the usual 95 % bar is nearer 2.3 standard errors, with eight 2.4, so a difference just over two says little more than one just under.
- 29 comparisons are made here. At two standard errors about one in twenty crosses the line by chance alone, so one or two verdicts of “ahead” or “behind” in a table this long are what luck gives.
- The same-run comparison removes the draft’s luck from the difference. The comparisons with the earlier measurement do not: its call arms have one answer per problem, and the draft arms here show how far such a single call moves when it is made again.
- One judge model, scoring alone against a rubric. Its two scores of one answer differ by the figure above; a single answer’s score is no finer than that.
- Scores at 100 % cannot show a better answer: an arm with many answers at the ceiling is under-measured by this rubric.
- A draft arm’s answer is its run’s first draw of at least half the words asked for: a draw that is void is drawn again. That is what a caller who asks again until the answer is long enough gets, not what one call gives; the pool table says how many draws were void.
- The three prompts were tuned on the development set for their mechanics only (length, no mention of the drafts or the review, findings that name a place), never against the judge.
- A merge that names its drafts is found by a list of English phrases. It misses one worded another way, and it can take an honest sentence for one; the sentences it flagged are listed above for that reason.
