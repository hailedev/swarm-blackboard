# Measurement: followup

- Design: `evals/measurements/followup.yaml` (66619980)
- Arms generated: `refine:haiku-think`, `call:sonnet-think`, `draft:local`, `draft:local-think`, `draft:local-fast-think`, `draft:qwen3.8-27b`, `draft:qwen3.8-27b-mlx`, `draft:llama3.3-70b`; 2 runs per problem for a sample or refine arm, one answer for a call arm and for a screen arm
  - refine:haiku-think: one call of `haiku-think` (anthropic/claude-haiku-5-5) as `call:haiku-think` makes it, critiqued by the same model and rewritten by its writer, twice at most; every call of a model that thinks is made thinking, with 8000 output tokens of room for it on top of its own allowance
  - call:sonnet-think: one call of `sonnet-think` (anthropic/claude-sonnet-5-5), thinking, with 8000 output tokens of room for it on top of the answer's
  - draft:local: a screen arm: the first draw of `local` (ollama/qwen3.6:35b-a3b-q8_0) that is not void, each draw one call as `call:local` makes it, 3 draws at most; one answer per problem
  - draft:local-think: a screen arm: the first draw of `local-think` (ollama/qwen3.6:35b-a3b-q8_0) that is not void, each draw one call as `call:local-think` makes it, thinking, 3 draws at most; one answer per problem
  - draft:local-fast-think: a screen arm: the first draw of `local-fast-think` (ollama/qwen3.6:35b-mlx) that is not void, each draw one call as `call:local-fast-think` makes it, thinking, 3 draws at most; one answer per problem
  - draft:qwen3.8-27b: a screen arm: the first draw of `qwen3.8-27b` (ollama/qwen3.8:27b) that is not void, each draw one call as `call:qwen3.8-27b` makes it, 3 draws at most; one answer per problem
  - draft:qwen3.8-27b-mlx: a screen arm: the first draw of `qwen3.8-27b-mlx` (ollama/qwen3.8:27b-mlx) that is not void, each draw one call as `call:qwen3.8-27b-mlx` makes it, 3 draws at most; one answer per problem
  - draft:llama3.3-70b: a screen arm: the first draw of `llama3.3-70b` (ollama/llama3.3:70b) that is not void, each draw one call as `call:llama3.3-70b` makes it, 3 draws at most; one answer per problem
  - judge: `sonnet` (anthropic/claude-sonnet-5-5)
  - answer length sized on: `sonnet` (anthropic/claude-sonnet-5-5)
  - second judge: `opus` (anthropic/claude-opus-5-5), with 8000 output tokens of room for its thinking on top of the judge's allowance
- Derived, not generated: `rewrite1:haiku` · text of strategies, first rewrites, `draft:haiku-think` · starting drafts, `rewrite1:haiku-think` · first rewrites. A starting draft is the draw its run’s refinement began from; a first rewrite is the answer as it stood after one round of critique and rewrite
- Beside it: `closing` (`call:sonnet`, `call:haiku`, `swarm:cheap`, `swarm:dev`, `call:local-fast`), read from that measurement’s records; nothing of it was generated again, scored again by the first judge, or written to
- Beside it: `strategies` (`call:haiku-think`, `sample:haiku`, `refine:haiku`, `sample:local-fast`, `refine:local-fast`, `sample:local-fast+haiku`, `refine:local-fast+haiku`), read from that measurement’s records; nothing of it was generated again, scored again by the first judge, or written to
- Second judge: `opus`, 1 score(s) for each answer of `draft:haiku`, `refine:haiku`, `call:haiku-think`, `call:sonnet`, with the first judge’s prompt and schema. Its scores are kept apart: every figure below is the first judge’s unless its section says otherwise, and the two never share a mean
- Problems: 10; every answer asked for about 900 words with the same sentence; each answer capped at $0.0300, its drafts counted, except `call:sonnet-think` at $0.2300
- Scoring: each answer alone against the rubric, 2 times by the first judge, blind to the arm; nothing is judged pairwise
- Ollama: version 0.40.22, seen 2026-12-14T08:35:35.093Z
  - `local`: `qwen3.6:35b-a3b-q8_0`, digest `0218f872e86b`, Q8_0, 38.7 GB
  - `local-think`: `qwen3.6:35b-a3b-q8_0`, digest `0218f872e86b`, Q8_0, 38.7 GB
  - `local-fast-think`: `qwen3.6:35b-mlx`, digest `e92a3e94bbca`, nvfp4, 23.6 GB
  - `qwen3.8-27b`: `qwen3.8:27b`, digest `22130167c4c2`, Q4_K_M, 17.7 GB
  - `qwen3.8-27b-mlx`: `qwen3.8:27b-mlx`, digest `5642e97495e1`, nvfp4, 18.2 GB
  - `llama3.3-70b`: `llama3.3:70b`, digest `a6eb4748fd29`, Q4_K_M, 42.5 GB
- Prompts: `merger.md` version 3 (c6bcfce6), `critic.md` version 1 (dd4817ec), `reviser.md` version 2 (dcd5fdc1)
- Commit: `1181297`
- Spent: answers $0.6307 of a $1.5000 cap; first judge $3.9540 of a $5.2500 cap; second judge $2.7778 of a $5.0000 cap

## Stage 1: the answers

30 of 30 answers made; 0 void, 0 failed, 0 not yet made. Void: no answer, or under half its word budget after its one retry; not scored, and left out of every mean. Failed: nothing came of the attempt for a reason outside the arm; tried again by the next invocation.

| Arm | Expected | Answered | Void | Failed | Not yet made | Cost of its own calls | Words min / median / max |
|---|---|---|---|---|---|---|---|
| `refine:haiku-think` | 20 | 20 | 0 | 0 | 0 | $0.1494 | 1020 / 1209 / 1540 |
| `call:sonnet-think` | 10 | 10 | 0 | 0 | 0 | $0.4384 | 936 / 1083 / 1166 |

**The draft pool.** Each draw is one call exactly as `call:<alias>` makes it, with that arm’s one retry. A draw that is void is kept on record and the run draws again, until it has 3 that are not void or 8 were drawn. Every arm that starts from a model’s drafts starts from the same ones: a sample arm merges the run’s first 3 that are not void, a refine arm rewrites the first, and that one is scored as `draft:<alias>`.

| Model | Runs | Drafts drawn | Not void | Void | Void, % of drawn | Failed | Took a second attempt | Cost | Words min / median / max | Runs that drew more than three | Runs left with fewer than three | Runs starting from draw 1 | from a later draw | with no draft | not yet known |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `haiku-think` | 20 | 20 | 20 | 0 | 0 | 0 | 0 | $0.0429 | 779 / 926 / 1141 | — | — | 20 | 0 | 0 | 0 |

| Refine arm | Answers | Stopped early after critique 1 | after critique 2 | Rewrote twice | Other endings | Unchanged (the draft stands) | Started from a later draw | Rewrites made | kept | not kept: void | not kept: cut off | Rewrite length, % of what it rewrote: min / median / max |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `refine:haiku-think` | 20 | 0 | 0 | 14 | rewrite_cut_off × 6 | 2 | 0 | 38 | 32 | 0 | 6 | 96 / 117 / 146 |

A rewrite that is void (under half its word budget after its retry) or was cut off at its allowance does not become the answer: the version before it stands and the refinement ends there. How long a rewrite is beside what it rewrote is otherwise the writer’s own, and is shown, not checked.

**Refinements that ended on a rewrite that was not kept**

- `confidential-llm-summaries/refine-haiku-think--r2`: rewrite 2 was cut off at its allowance (1386 words): rewrite 1 stands
- `flaky-test-suite/refine-haiku-think--r2`: rewrite 1 was cut off at its allowance (1441 words): the starting draft stands
- `local-first-sync/refine-haiku-think--r1`: rewrite 1 was cut off at its allowance (1470 words): the starting draft stands
- `local-first-sync/refine-haiku-think--r2`: rewrite 2 was cut off at its allowance (1420 words): rewrite 1 stands
- `oidc-migration/refine-haiku-think--r1`: rewrite 2 was cut off at its allowance (1618 words): rewrite 1 stands
- `oidc-migration/refine-haiku-think--r2`: rewrite 2 was cut off at its allowance (1461 words): rewrite 1 stands

Findings per critique, by severity. A critique with nothing blocking or major ends the refinement; minor findings are recorded and not sent to the writer.

| Refine arm | Round | Critiques | Blocking | Major | Minor | Findings per critique | Dropped over eight | Cut off, salvaged | Unreadable | Rewrites that followed |
|---|---|---|---|---|---|---|---|---|---|---|
| `refine:haiku-think` | 1 | 20 | 11 | 65 | 39 | 5.8 | 0 | 0 | 0 | 20 |
| `refine:haiku-think` | 2 | 18 | 11 | 49 | 36 | 5.3 | 0 | 0 | 0 | 18 |

| Thinking arm | Answers | Thinking tokens per answer: min / median / max | mean | Mean output tokens billed | Allowance | Second attempts |
|---|---|---|---|---|---|---|
| `call:sonnet-think` | 10 | 1230 / 2217 / 2606 | 2072 | 4176 | 10700 | 0 |

**Void answers**

- `monorepo-decision/draft-local--r1`: all 3 draws of the run are void

**The screen.** One answer per problem for each model: the first draw that is not void, each draw the call arm’s call with its one retry, 3 draws at most. A draw is void when it is under half the words asked for after its retry, or when a model that thinks spent its whole allowance thinking and wrote no paragraph. Minutes per answer count every draw made for the model, the void ones and a model’s loading included, by the clock.

| Screen arm | Problems answered | Draws | Void | Failed | Took a second attempt | Answers from a later draw | Problems with no answer | Words min / median / max | Minutes per answer | Seconds per draw, median | Longest draw, seconds |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `draft:local` | 9 of 10 | 14 | 5 | 0 | 5 | 2 | 1 | 565 / 1114 / 1280 | 0.5 | 21 | 39 |
| `draft:local-think` | 10 of 10 | 10 | 0 | 0 | 0 | 0 | 0 | 663 / 826 / 981 | 2.1 | 127 | 160 |
| `draft:local-fast-think` | 10 of 10 | 10 | 0 | 0 | 0 | 0 | 0 | 767 / 848 / 938 | 1.6 | 95 | 112 |
| `draft:qwen3.8-27b` | 10 of 10 | 10 | 0 | 0 | 0 | 0 | 0 | 817 / 995 / 1692 | 1.5 | 87 | 131 |
| `draft:qwen3.8-27b-mlx` | 10 of 10 | 10 | 0 | 0 | 0 | 0 | 0 | 453 / 808 / 1173 | 0.7 | 45 | 59 |
| `draft:llama3.3-70b` | 10 of 10 | 10 | 0 | 0 | 2 | 0 | 0 | 725 / 1003 / 1214 | 3.6 | 214 | 289 |

Thinking, call by call, for the arms whose model thinks. Thinking is billed as output, so each call has room for it on top of its own allowance. The model decides how much to think, and may not think at all. The room is for thinking: a reply whose own text, its output less its thinking, is longer than the call’s own allowance counts as cut off at that allowance. A call or a draft is then asked for once more and is void if it does it again; a rewrite is not kept, and the version before it stands. A critique is not an answer: its replies past the allowance are counted, and nothing more. The last column counts such replies, discarded attempts included.

| Arm | Step | Replies on record | Thinking tokens: min / median / max | mean | Mean output tokens billed | Replies that did not think | Own allowance | Replies whose text alone ran past it |
|---|---|---|---|---|---|---|---|---|
| `refine:haiku-think` | draft | 20 | 1125 / 2197 / 4710 | 2326 | 4078 | 0 | 2700 | 0 |
| `refine:haiku-think` | critique | 38 | 1069 / 2236 / 3968 | 2175 | 3460 | 0 | 2000 | 0 |
| `refine:haiku-think` | rewrite | 38 | 0 / 0 / 6938 | 770 | 3085 | 29 | 2700 | 6 |
| `call:sonnet-think` | call | 10 | 1230 / 2217 / 2606 | 2072 | 4176 | 0 | 2700 | 0 |

## Stage 2: the scores

First judge: 282 of 282 scores given (2 for each answer that is judged); 0 failed, 0 not yet given; 8 answer(s) are another answer word for word and take its scores.

Second judge `opus`: 60 of 60 scores given (1 for each answer that is judged); 0 failed, 0 not yet given; 0 answer(s) are another answer word for word and take its scores.

## Every arm

Rubric score in percent under the first judge. An answer’s score is the mean of its scores; an arm’s score on a problem is the mean over its answers; the mean and the spread are over problems. Cost, calls and minutes are per answer made, and count the drafts an answer used, as if its arm had run alone; minutes are the calls’ own latencies added up. For a starting draft and a screen arm they are those of the draw that is the answer; the screen table above has the time with every draw counted. An arm marked with a measurement’s name is that measurement’s, from its own records.

| Arm | Mean | SD over problems | Lowest to highest problem | Problems | Answers at 100 % | Median words | Cost per answer | Calls | Minutes |
|---|---|---|---|---|---|---|---|---|---|
| `call:sonnet` · closing | **88.8** | 6.9 | 82.1 to 100.0 | 10 | 1 of 10 | 1117 | $0.0234 | 1.0 | 0.3 |
| `call:haiku` · closing | **79.9** | 12.0 | 61.9 to 95.5 | 10 | 0 of 10 | 815 | $0.0009 | 1.0 | 0.2 |
| `swarm:cheap` · closing | **77.3** | 9.3 | 62.3 to 91.7 | 10 | 0 of 30 | 729 | $0.0186 | 23.2 | 4.7 |
| `swarm:dev` · closing | **55.7** | 7.7 | 38.5 to 65.9 | 10 | 0 of 30 | 838 | $0.0000 | 23.1 | 5.3 |
| `call:local-fast` · closing | **50.0** | 10.4 | 31.0 to 60.6 | 8 | 0 of 8 | 1010 | $0.0000 | 1.3 | 0.2 |
| `draft:haiku` · strategies, starting drafts | **77.9** | 9.0 | 69.0 to 92.4 | 10 | 0 of 20 | 939 | $0.0009 | 1.0 | 0.2 |
| `draft:local-fast` · strategies, starting drafts | **55.5** | 8.9 | 36.9 to 65.3 | 10 | 0 of 20 | 1039 | $0.0000 | 1.4 | 0.3 |
| `call:haiku-think` · strategies | **85.9** | 10.1 | 70.2 to 100.0 | 10 | 1 of 10 | 858 | $0.0024 | 1.0 | 0.4 |
| `sample:haiku` · strategies | **86.1** | 9.0 | 76.2 to 98.8 | 10 | 2 of 20 | 1146 | $0.0044 | 4.0 | 0.7 |
| `refine:haiku` · strategies | **87.6** | 8.4 | 73.2 to 100.0 | 10 | 2 of 20 | 1142 | $0.0059 | 5.3 | 0.7 |
| `sample:local-fast` · strategies | **56.3** | 9.3 | 40.5 to 67.3 | 10 | 0 of 20 | 898 | $0.0000 | 5.5 | 1.3 |
| `refine:local-fast` · strategies | **55.2** | 9.7 | 38.5 to 67.3 | 10 | 0 of 20 | 974 | $0.0000 | 5.7 | 1.5 |
| `sample:local-fast+haiku` · strategies | **78.7** | 9.1 | 61.9 to 91.1 | 10 | 0 of 20 | 954 | $0.0016 | 5.5 | 1.1 |
| `refine:local-fast+haiku` · strategies | **60.2** | 7.9 | 47.0 to 72.6 | 10 | 0 of 20 | 1036 | $0.0022 | 5.7 | 1.3 |
| `rewrite1:haiku` · text of strategies, first rewrites | **83.6** | 9.6 | 61.3 to 95.5 | 10 | 0 of 20 | 1031 | $0.0033 | 3.2 | 0.4 |
| `draft:haiku-think` · starting drafts | **85.5** | 8.3 | 69.6 to 95.1 | 10 | 0 of 20 | 926 | $0.0021 | 1.0 | 0.4 |
| `rewrite1:haiku-think` · first rewrites | **88.3** | 7.9 | 73.8 to 95.2 | 10 | 1 of 20 | 1121 | $0.0058 | 3.0 | 0.8 |
| `refine:haiku-think` | **87.9** | 7.7 | 72.6 to 96.2 | 10 | 0 of 20 | 1209 | $0.0096 | 4.8 | 1.3 |
| `call:sonnet-think` | **91.4** | 5.6 | 83.3 to 100.0 | 10 | 1 of 10 | 1083 | $0.0438 | 1.0 | 0.6 |
| `draft:local` · screen | **54.2** | 13.6 | 31.0 to 78.6 | 9 | 0 of 9 | 1114 | $0.0000 | 1.1 | 0.4 |
| `draft:local-think` · screen | **58.6** | 10.3 | 40.5 to 75.8 | 10 | 0 of 10 | 826 | $0.0000 | 1.0 | 2.1 |
| `draft:local-fast-think` · screen | **58.0** | 11.1 | 38.1 to 73.8 | 10 | 0 of 10 | 848 | $0.0000 | 1.0 | 1.6 |
| `draft:qwen3.8-27b` · screen | **56.2** | 8.2 | 43.6 to 71.4 | 10 | 0 of 10 | 995 | $0.0000 | 1.0 | 1.5 |
| `draft:qwen3.8-27b-mlx` · screen | **54.7** | 12.8 | 31.0 to 69.0 | 10 | 0 of 10 | 808 | $0.0000 | 1.0 | 0.7 |
| `draft:llama3.3-70b` · screen | **39.5** | 7.4 | 30.8 to 54.8 | 10 | 0 of 10 | 1003 | $0.0000 | 1.2 | 3.5 |

## Verdicts

Every comparison the design lists, under the first judge. Δ is the first arm minus the second, in points; a difference within two standard errors of zero is not established by this measurement, whichever way it points.

| Question | Arm | Against | How | Problems | Mean Δ | Standard error | Δ in standard errors | Verdict |
|---|---|---|---|---|---|---|---|---|
| 1. Do thinking and refining stack? | `refine:haiku-think` | `draft:haiku-think` · starting drafts | same run, paired | 10 | **+2.4** | 1.3 | 1.8 | inside two standard errors: not established |
| 1. Do thinking and refining stack? | `refine:haiku-think` | `refine:haiku` · strategies | by problem, not paired | 10 | **+0.2** | 1.5 | 0.1 | inside two standard errors: not established |
| 1. Do thinking and refining stack? | `refine:haiku-think` | `call:haiku-think` · strategies | by problem, not paired | 10 | **+2.0** | 1.2 | 1.7 | inside two standard errors: not established |
| 1. Do thinking and refining stack? | `draft:haiku-think` · starting drafts | `call:haiku-think` · strategies | by problem, not paired | 10 | **-0.4** | 1.4 | -0.3 | inside two standard errors: not established |
| 2. The top of the range | `call:sonnet-think` | `call:sonnet` · closing | by problem, not paired | 10 | **+2.6** | 1.3 | 2.0 | inside two standard errors: not established |
| 2. The top of the range | `call:sonnet-think` | `call:haiku-think` · strategies | by problem, not paired | 10 | **+5.6** | 1.8 | 3.0 | ahead by more than two standard errors |
| 2. The top of the range | `call:sonnet-think` | `sample:haiku` · strategies | by problem, not paired | 10 | **+5.4** | 1.4 | 3.8 | ahead by more than two standard errors |
| 2. The top of the range | `call:sonnet-think` | `refine:haiku` · strategies | by problem, not paired | 10 | **+3.8** | 1.3 | 2.8 | ahead by more than two standard errors |
| 2. The top of the range | `call:sonnet-think` | `refine:haiku-think` | by problem, not paired | 10 | **+3.6** | 1.2 | 3.0 | ahead by more than two standard errors |
| 3. Does the second round earn its cost? | `rewrite1:haiku` · text of strategies, first rewrites | `draft:haiku` · strategies, starting drafts | same run, paired | 10 | **+5.7** | 1.9 | 2.9 | ahead by more than two standard errors |
| 3. Does the second round earn its cost? | `refine:haiku` · strategies | `rewrite1:haiku` · text of strategies, first rewrites | same run, paired | 10 | **+4.1** | 1.2 | 3.3 | ahead by more than two standard errors |
| 3. Does the second round earn its cost? | `rewrite1:haiku-think` · first rewrites | `draft:haiku-think` · starting drafts | same run, paired | 10 | **+2.8** | 1.3 | 2.2 | ahead by more than two standard errors |
| 3. Does the second round earn its cost? | `refine:haiku-think` | `rewrite1:haiku-think` · first rewrites | same run, paired | 10 | **-0.4** | 0.5 | -0.9 | inside two standard errors: not established |
| 4. Does the gain hold under a more careful judge? | `refine:haiku` · strategies | `draft:haiku` · strategies, starting drafts | same run, paired | 10 | **+9.8** | 1.3 | 7.3 | ahead by more than two standard errors |
| 4. Does the gain hold under a more careful judge? | `call:haiku-think` · strategies | `draft:haiku` · strategies, starting drafts | by problem, not paired | 10 | **+8.0** | 1.7 | 4.6 | ahead by more than two standard errors |
| 4. Does the gain hold under a more careful judge? | `refine:haiku` · strategies | `call:haiku-think` · strategies | by problem, not paired | 10 | **+1.8** | 1.6 | 1.1 | inside two standard errors: not established |
| 4. Does the gain hold under a more careful judge? | `call:sonnet` · closing | `draft:haiku` · strategies, starting drafts | by problem, not paired | 10 | **+10.9** | 1.4 | 7.6 | ahead by more than two standard errors |
| 4. Does the gain hold under a more careful judge? | `call:sonnet` · closing | `refine:haiku` · strategies | by problem, not paired | 10 | **+1.2** | 1.7 | 0.7 | inside two standard errors: not established |
| 4. Does the gain hold under a more careful judge? | `call:sonnet` · closing | `call:haiku-think` · strategies | by problem, not paired | 10 | **+3.0** | 2.4 | 1.2 | inside two standard errors: not established |
| 5. A better local writer? | `draft:local` · screen | `draft:local-fast` · strategies, starting drafts | by problem, not paired | 9 | **-1.5** | 3.9 | -0.4 | inside two standard errors: not established |
| 5. A better local writer? | `draft:local` · screen | `draft:haiku` · strategies, starting drafts | by problem, not paired | 9 | **-24.7** | 5.0 | -4.9 | behind by more than two standard errors |
| 5. A better local writer? | `draft:local-think` · screen | `draft:local-fast` · strategies, starting drafts | by problem, not paired | 10 | **+3.1** | 2.5 | 1.2 | inside two standard errors: not established |
| 5. A better local writer? | `draft:local-think` · screen | `draft:haiku` · strategies, starting drafts | by problem, not paired | 10 | **-19.3** | 3.9 | -5.0 | behind by more than two standard errors |
| 5. A better local writer? | `draft:local-fast-think` · screen | `draft:local-fast` · strategies, starting drafts | by problem, not paired | 10 | **+2.5** | 2.6 | 0.9 | inside two standard errors: not established |
| 5. A better local writer? | `draft:local-fast-think` · screen | `draft:haiku` · strategies, starting drafts | by problem, not paired | 10 | **-19.9** | 3.1 | -6.4 | behind by more than two standard errors |
| 5. A better local writer? | `draft:qwen3.8-27b` · screen | `draft:local-fast` · strategies, starting drafts | by problem, not paired | 10 | **+0.7** | 1.8 | 0.4 | inside two standard errors: not established |
| 5. A better local writer? | `draft:qwen3.8-27b` · screen | `draft:haiku` · strategies, starting drafts | by problem, not paired | 10 | **-21.7** | 3.3 | -6.5 | behind by more than two standard errors |
| 5. A better local writer? | `draft:qwen3.8-27b-mlx` · screen | `draft:local-fast` · strategies, starting drafts | by problem, not paired | 10 | **-0.8** | 2.2 | -0.4 | inside two standard errors: not established |
| 5. A better local writer? | `draft:qwen3.8-27b-mlx` · screen | `draft:haiku` · strategies, starting drafts | by problem, not paired | 10 | **-23.2** | 4.8 | -4.8 | behind by more than two standard errors |
| 5. A better local writer? | `draft:llama3.3-70b` · screen | `draft:local-fast` · strategies, starting drafts | by problem, not paired | 10 | **-16.0** | 1.8 | -8.7 | behind by more than two standard errors |
| 5. A better local writer? | `draft:llama3.3-70b` · screen | `draft:haiku` · strategies, starting drafts | by problem, not paired | 10 | **-38.4** | 3.2 | -12.1 | behind by more than two standard errors |
| Beside: the leading arms against each other | `sample:haiku` · strategies | `refine:haiku` · strategies | by problem, not paired | 10 | **-1.6** | 1.5 | -1.1 | inside two standard errors: not established |
| Beside: the leading arms against each other | `sample:haiku` · strategies | `call:haiku-think` · strategies | by problem, not paired | 10 | **+0.2** | 2.2 | 0.1 | inside two standard errors: not established |
| Beside: the leading arms against each other | `sample:haiku` · strategies | `call:sonnet` · closing | by problem, not paired | 10 | **-2.8** | 1.7 | -1.6 | inside two standard errors: not established |
| Beside: the leading arms against each other | `refine:haiku-think` | `sample:haiku` · strategies | by problem, not paired | 10 | **+1.8** | 1.8 | 1.0 | inside two standard errors: not established |
| Beside: the leading arms against each other | `refine:haiku-think` | `call:sonnet` · closing | by problem, not paired | 10 | **-1.0** | 2.3 | -0.4 | inside two standard errors: not established |

## What cannot be told apart

Of the 36 comparisons, 19 are inside two standard errors. This measurement does not tell these arms apart, whichever has the higher mean:

- **1. Do thinking and refining stack?**
  - `refine:haiku-think` and `draft:haiku-think`: Δ +2.4, standard error 1.3, 10 problems
  - `refine:haiku-think` and `refine:haiku`: Δ +0.2, standard error 1.5, 10 problems
  - `refine:haiku-think` and `call:haiku-think`: Δ +2.0, standard error 1.2, 10 problems
  - `draft:haiku-think` and `call:haiku-think`: Δ -0.4, standard error 1.4, 10 problems
- **2. The top of the range**
  - `call:sonnet-think` and `call:sonnet`: Δ +2.6, standard error 1.3, 10 problems
- **3. Does the second round earn its cost?**
  - `refine:haiku-think` and `rewrite1:haiku-think`: Δ -0.4, standard error 0.5, 10 problems
- **4. Does the gain hold under a more careful judge?**
  - `refine:haiku` and `call:haiku-think`: Δ +1.8, standard error 1.6, 10 problems
  - `call:sonnet` and `refine:haiku`: Δ +1.2, standard error 1.7, 10 problems
  - `call:sonnet` and `call:haiku-think`: Δ +3.0, standard error 2.4, 10 problems
- **5. A better local writer?**
  - `draft:local` and `draft:local-fast`: Δ -1.5, standard error 3.9, 9 problems
  - `draft:local-think` and `draft:local-fast`: Δ +3.1, standard error 2.5, 10 problems
  - `draft:local-fast-think` and `draft:local-fast`: Δ +2.5, standard error 2.6, 10 problems
  - `draft:qwen3.8-27b` and `draft:local-fast`: Δ +0.7, standard error 1.8, 10 problems
  - `draft:qwen3.8-27b-mlx` and `draft:local-fast`: Δ -0.8, standard error 2.2, 10 problems
- **Beside: the leading arms against each other**
  - `sample:haiku` and `refine:haiku`: Δ -1.6, standard error 1.5, 10 problems
  - `sample:haiku` and `call:haiku-think`: Δ +0.2, standard error 2.2, 10 problems
  - `sample:haiku` and `call:sonnet`: Δ -2.8, standard error 1.7, 10 problems
  - `refine:haiku-think` and `sample:haiku`: Δ +1.8, standard error 1.8, 10 problems
  - `refine:haiku-think` and `call:sonnet`: Δ -1.0, standard error 2.3, 10 problems

## Where the rubric has run out

The leading arms, those within 5 points of the best mean (8 at most), problem by problem. A score of 100 % is the most the rubric can give: where several of these arms have it, the rubric cannot show which answer is better.

| Problem | `call:sonnet-think` | `call:sonnet` | `rewrite1:haiku-think` | `refine:haiku-think` | `refine:haiku` | Leading arms at 100 % |
|---|---|---|---|---|---|---|
| mobile-release-cadence | 97.6 | 97.6 | 95.2 | 94.0 | 95.2 | 0 |
| local-first-sync | 94.4 | 87.5 | 91.0 | 91.0 | 91.7 | 0 |
| api-rate-limiting (dev) | **100.0** | **100.0** | 94.4 | 94.4 | **100.0** | 3 |
| oidc-migration (dev) | 85.7 | 82.1 | 78.6 | 78.6 | 73.2 | 0 |
| flaky-test-suite | 83.3 | 89.3 | 73.8 | 72.6 | 80.4 | 0 |
| confidential-llm-summaries | 87.9 | 84.8 | 86.4 | 86.4 | 86.4 | 0 |
| eu-log-retention | 97.0 | 97.0 | 94.7 | 96.2 | 95.5 | 0 |
| teen-reading-programme (dev) | 90.5 | 85.7 | 94.0 | 91.7 | 82.1 | 0 |
| onboarding-dropoff | 89.7 | 82.1 | 93.6 | 91.0 | 91.0 | 0 |
| monorepo-decision | 88.1 | 82.1 | 81.0 | 82.7 | 81.0 | 0 |

**The rubric has run out on 1 of 10 problems** (api-rate-limiting): two or more of the leading arms score 100 % there, so a difference between them can only come from the other 9.

| Leading arm | Mean | Answers at 100 % | Problems at 100 % |
|---|---|---|---|
| `call:sonnet-think` | 91.4 | 1 of 10 | 1 |
| `call:sonnet` · closing | 88.8 | 1 of 10 | 1 |
| `rewrite1:haiku-think` · first rewrites | 88.3 | 1 of 20 | 0 |
| `refine:haiku-think` | 87.9 | 0 of 20 | 0 |
| `refine:haiku` · strategies | 87.6 | 2 of 20 | 1 |

## The two judges

The first judge scored every answer twice; `opus` scored the answers of these arms once, with the same prompt and schema and room to think. A row gives an arm under each judge; no figure mixes the two. Correctness is the share of the points on the rubric’s `correctness` criterion, over the problems whose rubric has it.

| Arm | Mean, first judge | Mean, opus | Correctness, first judge | Correctness, opus | Answers both scored | opus − first, mean | mean absolute | largest |
|---|---|---|---|---|---|---|---|---|
| `draft:haiku` · strategies | **77.9** | **74.2** | 68.8 | 43.7 | 20 | -3.7 | 7.7 | 20.5 |
| `refine:haiku` · strategies | **87.6** | **77.1** | 87.5 | 43.7 | 20 | -10.5 | 10.8 | 28.2 |
| `call:haiku-think` · strategies | **85.9** | **83.9** | 87.5 | 58.3 | 10 | -2.0 | 6.9 | 13.9 |
| `call:sonnet` · closing | **88.8** | **85.9** | 81.2 | 45.8 | 10 | -2.9 | 4.4 | 11.1 |

**How much the second judge thought:** 60 of its 60 calls thought at all; thinking tokens a call, min / median / max 556 / 902 / 1281, mean 907, of 8000 it had room for. The model decides how much to think.

Answer by answer, over 60 answers: `opus` minus the first judge is -5.6 points on average (SD 8.4); the two differ by 8.0 points on average and by 28.2 at most; their scores correlate at r = 0.65. For scale, the first judge’s own two scores of one of these answers differ by 3.5 points on average.

The comparisons between these arms, under each judge. Δ is the first arm minus the second, then its standard error and the problems it is over.

| Arm | Against | How | First judge: Δ | verdict | opus: Δ | verdict | First judge, correctness: Δ | verdict | opus, correctness: Δ | verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| `refine:haiku` | `draft:haiku` | same run, paired | +9.8 ± 1.3 (n 10) | ahead | +3.0 ± 1.3 (n 10) | ahead | +18.8 ± 6.4 (n 8) | ahead | +0.0 ± 7.7 (n 8) | not established |
| `call:haiku-think` | `draft:haiku` | by problem, not paired | +8.0 ± 1.7 (n 10) | ahead | +9.7 ± 3.1 (n 10) | ahead | +18.8 ± 7.2 (n 8) | ahead | +14.6 ± 6.6 (n 8) | ahead |
| `refine:haiku` | `call:haiku-think` | by problem, not paired | +1.8 ± 1.6 (n 10) | not established | -6.8 ± 2.3 (n 10) | behind | +0.0 ± 3.9 (n 8) | not established | -14.6 ± 8.0 (n 8) | not established |
| `call:sonnet` | `draft:haiku` | by problem, not paired | +10.9 ± 1.4 (n 10) | ahead | +11.8 ± 2.6 (n 10) | ahead | +12.5 ± 6.3 (n 8) | not established | +2.1 ± 8.6 (n 8) | not established |
| `call:sonnet` | `refine:haiku` | by problem, not paired | +1.2 ± 1.7 (n 10) | not established | +8.8 ± 1.8 (n 10) | ahead | -6.3 ± 5.4 (n 8) | not established | +2.1 ± 5.8 (n 8) | not established |
| `call:sonnet` | `call:haiku-think` | by problem, not paired | +3.0 ± 2.4 (n 10) | not established | +2.0 ± 1.7 (n 10) | not established | -6.3 ± 7.7 (n 8) | not established | -12.5 ± 10.8 (n 8) | not established |

The verdict differs between the judges for: `refine:haiku` against `call:haiku-think` (not established under the first, behind under `opus`); `call:sonnet` against `refine:haiku` (not established under the first, ahead under `opus`).

## Round by round

A refine arm’s answer as it stood at each stage of the same runs: the starting draft, the first rewrite, and the final answer, which is the second rewrite where a second round was made. Δ is against the stage before it, paired by run. Cost, calls and minutes are what an answer had taken by that stage.

| Arm | Stage | Mean | Δ against the stage before | Verdict | Cost per answer so far | Calls so far | Minutes so far | Median words |
|---|---|---|---|---|---|---|---|---|
| `draft:haiku` · strategies, starting drafts | starting draft | **77.9** | — | — | $0.0009 | 1.0 | 0.2 | 939 |
| `rewrite1:haiku` · text of strategies, first rewrites | after one round | **83.6** | +5.7 ± 1.9 (n 10) | ahead | $0.0033 | 3.2 | 0.4 | 1031 |
| `refine:haiku` · strategies | final answer | **87.6** | +4.1 ± 1.2 (n 10) | ahead | $0.0059 | 5.3 | 0.7 | 1142 |
| `draft:haiku-think` · starting drafts | starting draft | **85.5** | — | — | $0.0021 | 1.0 | 0.4 | 926 |
| `rewrite1:haiku-think` · first rewrites | after one round | **88.3** | +2.8 ± 1.3 (n 10) | ahead | $0.0058 | 3.0 | 0.8 | 1121 |
| `refine:haiku-think` | final answer | **87.9** | -0.4 ± 0.5 (n 10) | not established | $0.0096 | 4.8 | 1.3 | 1209 |

## The local screen

A screen: one answer per problem for each model, to find one worth measuring properly. It does not rank models whose means are close: with one answer on each of ten problems the standard error of a model’s mean is a few points, and a difference between two screen arms inside two of them is no ranking.

| Screen arm | Mean | SD over problems | Problems | Draws | Void | Median words | Minutes per answer | Correctness | Other criteria | Δ against `draft:local-fast` | Δ against `draft:haiku` |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `draft:local` | **54.2** | 13.6 | 9 | 14 | 5 | 1114 | 0.5 | 28.6 | 62.2 | -1.5 ± 3.9 (n 9), not established | -24.7 ± 5.0 (n 9), behind |
| `draft:local-think` | **58.6** | 10.3 | 10 | 10 | 0 | 826 | 2.1 | 27.1 | 60.9 | +3.1 ± 2.5 (n 10), not established | -19.3 ± 3.9 (n 10), behind |
| `draft:local-fast-think` | **58.0** | 11.1 | 10 | 10 | 0 | 848 | 1.6 | 31.2 | 60.0 | +2.5 ± 2.6 (n 10), not established | -19.9 ± 3.1 (n 10), behind |
| `draft:qwen3.8-27b` | **56.2** | 8.2 | 10 | 10 | 0 | 995 | 1.5 | 27.1 | 60.5 | +0.7 ± 1.8 (n 10), not established | -21.7 ± 3.3 (n 10), behind |
| `draft:qwen3.8-27b-mlx` | **54.7** | 12.8 | 10 | 10 | 0 | 808 | 0.7 | 27.1 | 58.6 | -0.8 ± 2.2 (n 10), not established | -23.2 ± 4.8 (n 10), behind |
| `draft:llama3.3-70b` | **39.5** | 7.4 | 10 | 10 | 0 | 1003 | 3.6 | 25.0 | 41.1 | -16.0 ± 1.8 (n 10), behind | -38.4 ± 3.2 (n 10), behind |

- `draft:local-fast` · strategies, starting drafts: mean 55.5, correctness 27.1, other criteria 60.0, median 1039 words; 2 run(s) per problem.
- `draft:haiku` · strategies, starting drafts: mean 77.9, correctness 68.8, other criteria 77.9, median 939 words; 2 run(s) per problem.

## 1. Do thinking and refining stack?

### `refine:haiku-think` against `draft:haiku-think`

| Problem | `draft:haiku-think` · starting drafts | `refine:haiku-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 91.7 (95.2, 88.1) | 94.0 (95.2, 92.9) | +2.4 |
| local-first-sync | 82.6 (84.7, 80.6) | 91.0 (84.7, 97.2) | +8.3 |
| api-rate-limiting (dev) | 95.1 (95.8, 94.4) | 94.4 (94.4, 94.4) | -0.7 |
| oidc-migration (dev) | 69.6 (66.7, 72.6) | 78.6 (86.9, 70.2) | +8.9 |
| flaky-test-suite | 75.0 (78.6, 71.4) | 72.6 (73.8, 71.4) | -2.4 |
| confidential-llm-summaries | 81.8 (78.8, 84.8) | 86.4 (78.8, 93.9) | +4.5 |
| eu-log-retention | 91.7 (87.9, 95.5) | 96.2 (97.0, 95.5) | +4.5 |
| teen-reading-programme (dev) | 92.9 (92.9, 92.9) | 91.7 (95.2, 88.1) | -1.2 |
| onboarding-dropoff | 89.7 (89.7, 89.7) | 91.0 (92.3, 89.7) | +1.3 |
| monorepo-decision | 84.5 (82.1, 86.9) | 82.7 (88.1, 77.4) | -1.8 |

Same run, paired. Over 10 problems: mean Δ **+2.4** points (SD 4.1, standard error 1.3); ahead on 6, behind on 4, level on 0. **Inside two standard errors: not established.**

### `refine:haiku-think` against `refine:haiku`

| Problem | `refine:haiku` · strategies | `refine:haiku-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 95.2 (97.6, 92.9) | 94.0 (95.2, 92.9) | -1.2 |
| local-first-sync | 91.7 (91.7, 91.7) | 91.0 (84.7, 97.2) | -0.7 |
| api-rate-limiting (dev) | 100.0 (100.0, 100.0) | 94.4 (94.4, 94.4) | -5.6 |
| oidc-migration (dev) | 73.2 (72.6, 73.8) | 78.6 (86.9, 70.2) | +5.4 |
| flaky-test-suite | 80.4 (84.5, 76.2) | 72.6 (73.8, 71.4) | -7.7 |
| confidential-llm-summaries | 86.4 (90.9, 81.8) | 86.4 (78.8, 93.9) | +0.0 |
| eu-log-retention | 95.5 (97.0, 93.9) | 96.2 (97.0, 95.5) | +0.8 |
| teen-reading-programme (dev) | 82.1 (90.5, 73.8) | 91.7 (95.2, 88.1) | +9.5 |
| onboarding-dropoff | 91.0 (87.2, 94.9) | 91.0 (92.3, 89.7) | +0.0 |
| monorepo-decision | 81.0 (78.6, 83.3) | 82.7 (88.1, 77.4) | +1.8 |

By problem, not paired. Over 10 problems: mean Δ **+0.2** points (SD 4.9, standard error 1.5); ahead on 4, behind on 4, level on 2. **Inside two standard errors: not established.**

### `refine:haiku-think` against `call:haiku-think`

| Problem | `call:haiku-think` · strategies | `refine:haiku-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 92.9 | 94.0 (95.2, 92.9) | +1.2 |
| local-first-sync | 84.7 | 91.0 (84.7, 97.2) | +6.3 |
| api-rate-limiting (dev) | 100.0 | 94.4 (94.4, 94.4) | -5.6 |
| oidc-migration (dev) | 72.6 | 78.6 (86.9, 70.2) | +6.0 |
| flaky-test-suite | 70.2 | 72.6 (73.8, 71.4) | +2.4 |
| confidential-llm-summaries | 84.8 | 86.4 (78.8, 93.9) | +1.5 |
| eu-log-retention | 97.0 | 96.2 (97.0, 95.5) | -0.8 |
| teen-reading-programme (dev) | 90.5 | 91.7 (95.2, 88.1) | +1.2 |
| onboarding-dropoff | 89.7 | 91.0 (92.3, 89.7) | +1.3 |
| monorepo-decision | 76.2 | 82.7 (88.1, 77.4) | +6.5 |

By problem, not paired. Over 10 problems: mean Δ **+2.0** points (SD 3.7, standard error 1.2); ahead on 8, behind on 2, level on 0. **Inside two standard errors: not established.**

### `draft:haiku-think` against `call:haiku-think`

| Problem | `call:haiku-think` · strategies | `draft:haiku-think` · starting drafts | Δ |
|---|---|---|---|
| mobile-release-cadence | 92.9 | 91.7 (95.2, 88.1) | -1.2 |
| local-first-sync | 84.7 | 82.6 (84.7, 80.6) | -2.1 |
| api-rate-limiting (dev) | 100.0 | 95.1 (95.8, 94.4) | -4.9 |
| oidc-migration (dev) | 72.6 | 69.6 (66.7, 72.6) | -3.0 |
| flaky-test-suite | 70.2 | 75.0 (78.6, 71.4) | +4.8 |
| confidential-llm-summaries | 84.8 | 81.8 (78.8, 84.8) | -3.0 |
| eu-log-retention | 97.0 | 91.7 (87.9, 95.5) | -5.3 |
| teen-reading-programme (dev) | 90.5 | 92.9 (92.9, 92.9) | +2.4 |
| onboarding-dropoff | 89.7 | 89.7 (89.7, 89.7) | +0.0 |
| monorepo-decision | 76.2 | 84.5 (82.1, 86.9) | +8.3 |

By problem, not paired. Over 10 problems: mean Δ **-0.4** points (SD 4.4, standard error 1.4); ahead on 3, behind on 6, level on 1. **Inside two standard errors: not established.**

## 2. The top of the range

### `call:sonnet-think` against `call:sonnet`

| Problem | `call:sonnet` · closing | `call:sonnet-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 97.6 | 97.6 | +0.0 |
| local-first-sync | 87.5 | 94.4 | +6.9 |
| api-rate-limiting (dev) | 100.0 | 100.0 | +0.0 |
| oidc-migration (dev) | 82.1 | 85.7 | +3.6 |
| flaky-test-suite | 89.3 | 83.3 | -6.0 |
| confidential-llm-summaries | 84.8 | 87.9 | +3.0 |
| eu-log-retention | 97.0 | 97.0 | +0.0 |
| teen-reading-programme (dev) | 85.7 | 90.5 | +4.8 |
| onboarding-dropoff | 82.1 | 89.7 | +7.7 |
| monorepo-decision | 82.1 | 88.1 | +6.0 |

By problem, not paired. Over 10 problems: mean Δ **+2.6** points (SD 4.2, standard error 1.3); ahead on 6, behind on 1, level on 3. **Inside two standard errors: not established.**

### `call:sonnet-think` against `call:haiku-think`

| Problem | `call:haiku-think` · strategies | `call:sonnet-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 92.9 | 97.6 | +4.8 |
| local-first-sync | 84.7 | 94.4 | +9.7 |
| api-rate-limiting (dev) | 100.0 | 100.0 | +0.0 |
| oidc-migration (dev) | 72.6 | 85.7 | +13.1 |
| flaky-test-suite | 70.2 | 83.3 | +13.1 |
| confidential-llm-summaries | 84.8 | 87.9 | +3.0 |
| eu-log-retention | 97.0 | 97.0 | +0.0 |
| teen-reading-programme (dev) | 90.5 | 90.5 | +0.0 |
| onboarding-dropoff | 89.7 | 89.7 | +0.0 |
| monorepo-decision | 76.2 | 88.1 | +11.9 |

By problem, not paired. Over 10 problems: mean Δ **+5.6** points (SD 5.8, standard error 1.8); ahead on 6, behind on 0, level on 4. **Ahead by more than two standard errors.**

### `call:sonnet-think` against `sample:haiku`

| Problem | `sample:haiku` · strategies | `call:sonnet-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 98.8 (97.6, 100.0) | 97.6 | -1.2 |
| local-first-sync | 94.4 (94.4, 94.4) | 94.4 | +0.0 |
| api-rate-limiting (dev) | 94.4 (100.0, 88.9) | 100.0 | +5.6 |
| oidc-migration (dev) | 79.2 (84.5, 73.8) | 85.7 | +6.5 |
| flaky-test-suite | 77.4 (71.4, 83.3) | 83.3 | +6.0 |
| confidential-llm-summaries | 78.8 (78.8, 78.8) | 87.9 | +9.1 |
| eu-log-retention | 97.0 (97.0, 97.0) | 97.0 | +0.0 |
| teen-reading-programme (dev) | 80.4 (83.3, 77.4) | 90.5 | +10.1 |
| onboarding-dropoff | 84.0 (83.3, 84.6) | 89.7 | +5.8 |
| monorepo-decision | 76.2 (69.0, 83.3) | 88.1 | +11.9 |

By problem, not paired. Over 10 problems: mean Δ **+5.4** points (SD 4.5, standard error 1.4); ahead on 7, behind on 1, level on 2. **Ahead by more than two standard errors.**

### `call:sonnet-think` against `refine:haiku`

| Problem | `refine:haiku` · strategies | `call:sonnet-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 95.2 (97.6, 92.9) | 97.6 | +2.4 |
| local-first-sync | 91.7 (91.7, 91.7) | 94.4 | +2.8 |
| api-rate-limiting (dev) | 100.0 (100.0, 100.0) | 100.0 | +0.0 |
| oidc-migration (dev) | 73.2 (72.6, 73.8) | 85.7 | +12.5 |
| flaky-test-suite | 80.4 (84.5, 76.2) | 83.3 | +3.0 |
| confidential-llm-summaries | 86.4 (90.9, 81.8) | 87.9 | +1.5 |
| eu-log-retention | 95.5 (97.0, 93.9) | 97.0 | +1.5 |
| teen-reading-programme (dev) | 82.1 (90.5, 73.8) | 90.5 | +8.3 |
| onboarding-dropoff | 91.0 (87.2, 94.9) | 89.7 | -1.3 |
| monorepo-decision | 81.0 (78.6, 83.3) | 88.1 | +7.1 |

By problem, not paired. Over 10 problems: mean Δ **+3.8** points (SD 4.2, standard error 1.3); ahead on 8, behind on 1, level on 1. **Ahead by more than two standard errors.**

### `call:sonnet-think` against `refine:haiku-think`

| Problem | `refine:haiku-think` | `call:sonnet-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 94.0 (95.2, 92.9) | 97.6 | +3.6 |
| local-first-sync | 91.0 (84.7, 97.2) | 94.4 | +3.5 |
| api-rate-limiting (dev) | 94.4 (94.4, 94.4) | 100.0 | +5.6 |
| oidc-migration (dev) | 78.6 (86.9, 70.2) | 85.7 | +7.1 |
| flaky-test-suite | 72.6 (73.8, 71.4) | 83.3 | +10.7 |
| confidential-llm-summaries | 86.4 (78.8, 93.9) | 87.9 | +1.5 |
| eu-log-retention | 96.2 (97.0, 95.5) | 97.0 | +0.8 |
| teen-reading-programme (dev) | 91.7 (95.2, 88.1) | 90.5 | -1.2 |
| onboarding-dropoff | 91.0 (92.3, 89.7) | 89.7 | -1.3 |
| monorepo-decision | 82.7 (88.1, 77.4) | 88.1 | +5.4 |

By problem, not paired. Over 10 problems: mean Δ **+3.6** points (SD 3.8, standard error 1.2); ahead on 8, behind on 2, level on 0. **Ahead by more than two standard errors.**

## 3. Does the second round earn its cost?

### `rewrite1:haiku` against `draft:haiku`

| Problem | `draft:haiku` · strategies, starting drafts | `rewrite1:haiku` · text of strategies, first rewrites | Δ |
|---|---|---|---|
| mobile-release-cadence | 84.5 (83.3, 85.7) | 91.7 (90.5, 92.9) | +7.1 |
| local-first-sync | 82.6 (80.6, 84.7) | 88.2 (91.7, 84.7) | +5.6 |
| api-rate-limiting (dev) | 91.0 (90.3, 91.7) | 91.0 (95.8, 86.1) | +0.0 |
| oidc-migration (dev) | 69.0 (66.7, 71.4) | 61.3 (70.2, 52.4) | -7.7 |
| flaky-test-suite | 69.0 (69.0, 69.0) | 79.8 (78.6, 81.0) | +10.7 |
| confidential-llm-summaries | 74.2 (72.7, 75.8) | 81.8 (81.8, 81.8) | +7.6 |
| eu-log-retention | 92.4 (87.9, 97.0) | 95.5 (97.0, 93.9) | +3.0 |
| teen-reading-programme (dev) | 73.8 (76.2, 71.4) | 79.8 (83.3, 76.2) | +6.0 |
| onboarding-dropoff | 73.1 (74.4, 71.8) | 85.9 (87.2, 84.6) | +12.8 |
| monorepo-decision | 69.0 (64.3, 73.8) | 81.0 (76.2, 85.7) | +11.9 |

Same run, paired. Over 10 problems: mean Δ **+5.7** points (SD 6.1, standard error 1.9); ahead on 9, behind on 1, level on 0. **Ahead by more than two standard errors.**

### `refine:haiku` against `rewrite1:haiku`

| Problem | `rewrite1:haiku` · text of strategies, first rewrites | `refine:haiku` · strategies | Δ |
|---|---|---|---|
| mobile-release-cadence | 91.7 (90.5, 92.9) | 95.2 (97.6, 92.9) | +3.6 |
| local-first-sync | 88.2 (91.7, 84.7) | 91.7 (91.7, 91.7) | +3.5 |
| api-rate-limiting (dev) | 91.0 (95.8, 86.1) | 100.0 (100.0, 100.0) | +9.0 |
| oidc-migration (dev) | 61.3 (70.2, 52.4) | 73.2 (72.6, 73.8) | +11.9 |
| flaky-test-suite | 79.8 (78.6, 81.0) | 80.4 (84.5, 76.2) | +0.6 |
| confidential-llm-summaries | 81.8 (81.8, 81.8) | 86.4 (90.9, 81.8) | +4.5 |
| eu-log-retention | 95.5 (97.0, 93.9) | 95.5 (97.0, 93.9) | +0.0 |
| teen-reading-programme (dev) | 79.8 (83.3, 76.2) | 82.1 (90.5, 73.8) | +2.4 |
| onboarding-dropoff | 85.9 (87.2, 84.6) | 91.0 (87.2, 94.9) | +5.1 |
| monorepo-decision | 81.0 (76.2, 85.7) | 81.0 (78.6, 83.3) | +0.0 |

Same run, paired. Over 10 problems: mean Δ **+4.1** points (SD 3.9, standard error 1.2); ahead on 8, behind on 0, level on 2. **Ahead by more than two standard errors.**

### `rewrite1:haiku-think` against `draft:haiku-think`

| Problem | `draft:haiku-think` · starting drafts | `rewrite1:haiku-think` · first rewrites | Δ |
|---|---|---|---|
| mobile-release-cadence | 91.7 (95.2, 88.1) | 95.2 (100.0, 90.5) | +3.6 |
| local-first-sync | 82.6 (84.7, 80.6) | 91.0 (84.7, 97.2) | +8.3 |
| api-rate-limiting (dev) | 95.1 (95.8, 94.4) | 94.4 (94.4, 94.4) | -0.7 |
| oidc-migration (dev) | 69.6 (66.7, 72.6) | 78.6 (86.9, 70.2) | +8.9 |
| flaky-test-suite | 75.0 (78.6, 71.4) | 73.8 (76.2, 71.4) | -1.2 |
| confidential-llm-summaries | 81.8 (78.8, 84.8) | 86.4 (78.8, 93.9) | +4.5 |
| eu-log-retention | 91.7 (87.9, 95.5) | 94.7 (92.4, 97.0) | +3.0 |
| teen-reading-programme (dev) | 92.9 (92.9, 92.9) | 94.0 (95.2, 92.9) | +1.2 |
| onboarding-dropoff | 89.7 (89.7, 89.7) | 93.6 (94.9, 92.3) | +3.8 |
| monorepo-decision | 84.5 (82.1, 86.9) | 81.0 (78.6, 83.3) | -3.6 |

Same run, paired. Over 10 problems: mean Δ **+2.8** points (SD 4.0, standard error 1.3); ahead on 7, behind on 3, level on 0. **Ahead by more than two standard errors.**

### `refine:haiku-think` against `rewrite1:haiku-think`

| Problem | `rewrite1:haiku-think` · first rewrites | `refine:haiku-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 95.2 (100.0, 90.5) | 94.0 (95.2, 92.9) | -1.2 |
| local-first-sync | 91.0 (84.7, 97.2) | 91.0 (84.7, 97.2) | +0.0 |
| api-rate-limiting (dev) | 94.4 (94.4, 94.4) | 94.4 (94.4, 94.4) | +0.0 |
| oidc-migration (dev) | 78.6 (86.9, 70.2) | 78.6 (86.9, 70.2) | +0.0 |
| flaky-test-suite | 73.8 (76.2, 71.4) | 72.6 (73.8, 71.4) | -1.2 |
| confidential-llm-summaries | 86.4 (78.8, 93.9) | 86.4 (78.8, 93.9) | +0.0 |
| eu-log-retention | 94.7 (92.4, 97.0) | 96.2 (97.0, 95.5) | +1.5 |
| teen-reading-programme (dev) | 94.0 (95.2, 92.9) | 91.7 (95.2, 88.1) | -2.4 |
| onboarding-dropoff | 93.6 (94.9, 92.3) | 91.0 (92.3, 89.7) | -2.6 |
| monorepo-decision | 81.0 (78.6, 83.3) | 82.7 (88.1, 77.4) | +1.8 |

Same run, paired. Over 10 problems: mean Δ **-0.4** points (SD 1.5, standard error 0.5); ahead on 2, behind on 4, level on 4. **Inside two standard errors: not established.**

## 4. Does the gain hold under a more careful judge?

### `refine:haiku` against `draft:haiku`

| Problem | `draft:haiku` · strategies, starting drafts | `refine:haiku` · strategies | Δ |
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

Same run, paired. Over 10 problems: mean Δ **+9.8** points (SD 4.2, standard error 1.3); ahead on 10, behind on 0, level on 0. **Ahead by more than two standard errors.**

### `call:haiku-think` against `draft:haiku`

| Problem | `draft:haiku` · strategies, starting drafts | `call:haiku-think` · strategies | Δ |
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

By problem, not paired. Over 10 problems: mean Δ **+8.0** points (SD 5.5, standard error 1.7); ahead on 10, behind on 0, level on 0. **Ahead by more than two standard errors.**

### `refine:haiku` against `call:haiku-think`

| Problem | `call:haiku-think` · strategies | `refine:haiku` · strategies | Δ |
|---|---|---|---|
| mobile-release-cadence | 92.9 | 95.2 (97.6, 92.9) | +2.4 |
| local-first-sync | 84.7 | 91.7 (91.7, 91.7) | +6.9 |
| api-rate-limiting (dev) | 100.0 | 100.0 (100.0, 100.0) | +0.0 |
| oidc-migration (dev) | 72.6 | 73.2 (72.6, 73.8) | +0.6 |
| flaky-test-suite | 70.2 | 80.4 (84.5, 76.2) | +10.1 |
| confidential-llm-summaries | 84.8 | 86.4 (90.9, 81.8) | +1.5 |
| eu-log-retention | 97.0 | 95.5 (97.0, 93.9) | -1.5 |
| teen-reading-programme (dev) | 90.5 | 82.1 (90.5, 73.8) | -8.3 |
| onboarding-dropoff | 89.7 | 91.0 (87.2, 94.9) | +1.3 |
| monorepo-decision | 76.2 | 81.0 (78.6, 83.3) | +4.8 |

By problem, not paired. Over 10 problems: mean Δ **+1.8** points (SD 5.0, standard error 1.6); ahead on 7, behind on 2, level on 1. **Inside two standard errors: not established.**

### `call:sonnet` against `draft:haiku`

| Problem | `draft:haiku` · strategies, starting drafts | `call:sonnet` · closing | Δ |
|---|---|---|---|
| mobile-release-cadence | 84.5 (83.3, 85.7) | 97.6 | +13.1 |
| local-first-sync | 82.6 (80.6, 84.7) | 87.5 | +4.9 |
| api-rate-limiting (dev) | 91.0 (90.3, 91.7) | 100.0 | +9.0 |
| oidc-migration (dev) | 69.0 (66.7, 71.4) | 82.1 | +13.1 |
| flaky-test-suite | 69.0 (69.0, 69.0) | 89.3 | +20.2 |
| confidential-llm-summaries | 74.2 (72.7, 75.8) | 84.8 | +10.6 |
| eu-log-retention | 92.4 (87.9, 97.0) | 97.0 | +4.5 |
| teen-reading-programme (dev) | 73.8 (76.2, 71.4) | 85.7 | +11.9 |
| onboarding-dropoff | 73.1 (74.4, 71.8) | 82.1 | +9.0 |
| monorepo-decision | 69.0 (64.3, 73.8) | 82.1 | +13.1 |

By problem, not paired. Over 10 problems: mean Δ **+10.9** points (SD 4.6, standard error 1.4); ahead on 10, behind on 0, level on 0. **Ahead by more than two standard errors.**

### `call:sonnet` against `refine:haiku`

| Problem | `refine:haiku` · strategies | `call:sonnet` · closing | Δ |
|---|---|---|---|
| mobile-release-cadence | 95.2 (97.6, 92.9) | 97.6 | +2.4 |
| local-first-sync | 91.7 (91.7, 91.7) | 87.5 | -4.2 |
| api-rate-limiting (dev) | 100.0 (100.0, 100.0) | 100.0 | +0.0 |
| oidc-migration (dev) | 73.2 (72.6, 73.8) | 82.1 | +8.9 |
| flaky-test-suite | 80.4 (84.5, 76.2) | 89.3 | +8.9 |
| confidential-llm-summaries | 86.4 (90.9, 81.8) | 84.8 | -1.5 |
| eu-log-retention | 95.5 (97.0, 93.9) | 97.0 | +1.5 |
| teen-reading-programme (dev) | 82.1 (90.5, 73.8) | 85.7 | +3.6 |
| onboarding-dropoff | 91.0 (87.2, 94.9) | 82.1 | -9.0 |
| monorepo-decision | 81.0 (78.6, 83.3) | 82.1 | +1.2 |

By problem, not paired. Over 10 problems: mean Δ **+1.2** points (SD 5.5, standard error 1.7); ahead on 6, behind on 3, level on 1. **Inside two standard errors: not established.**

### `call:sonnet` against `call:haiku-think`

| Problem | `call:haiku-think` · strategies | `call:sonnet` · closing | Δ |
|---|---|---|---|
| mobile-release-cadence | 92.9 | 97.6 | +4.8 |
| local-first-sync | 84.7 | 87.5 | +2.8 |
| api-rate-limiting (dev) | 100.0 | 100.0 | +0.0 |
| oidc-migration (dev) | 72.6 | 82.1 | +9.5 |
| flaky-test-suite | 70.2 | 89.3 | +19.0 |
| confidential-llm-summaries | 84.8 | 84.8 | +0.0 |
| eu-log-retention | 97.0 | 97.0 | +0.0 |
| teen-reading-programme (dev) | 90.5 | 85.7 | -4.8 |
| onboarding-dropoff | 89.7 | 82.1 | -7.7 |
| monorepo-decision | 76.2 | 82.1 | +6.0 |

By problem, not paired. Over 10 problems: mean Δ **+3.0** points (SD 7.6, standard error 2.4); ahead on 5, behind on 2, level on 3. **Inside two standard errors: not established.**

## 5. A better local writer?

### `draft:local` against `draft:local-fast`

| Problem | `draft:local-fast` · strategies, starting drafts | `draft:local` · screen | Δ |
|---|---|---|---|
| mobile-release-cadence | 59.5 (61.9, 57.1) | 57.1 | -2.4 |
| local-first-sync | 56.3 (58.3, 54.2) | 61.1 | +4.9 |
| api-rate-limiting (dev) | 65.3 (65.3, 65.3) | 58.3 | -6.9 |
| oidc-migration (dev) | 36.9 (35.7, 38.1) | 31.0 | -6.0 |
| flaky-test-suite | 55.4 (52.4, 58.3) | 54.8 | -0.6 |
| confidential-llm-summaries | 65.2 (65.2, 65.2) | 39.4 | -25.8 |
| eu-log-retention | 50.0 (54.5, 45.5) | 48.5 | -1.5 |
| teen-reading-programme (dev) | 64.3 (61.9, 66.7) | 78.6 | +14.3 |
| onboarding-dropoff | 48.7 (43.6, 53.8) | 59.0 | +10.3 |
| monorepo-decision | 53.6 (54.8, 52.4) | — | — |

By problem, not paired. Over 9 problems: mean Δ **-1.5** points (SD 11.6, standard error 3.9); ahead on 3, behind on 6, level on 0. **Inside two standard errors: not established.**

### `draft:local` against `draft:haiku`

| Problem | `draft:haiku` · strategies, starting drafts | `draft:local` · screen | Δ |
|---|---|---|---|
| mobile-release-cadence | 84.5 (83.3, 85.7) | 57.1 | -27.4 |
| local-first-sync | 82.6 (80.6, 84.7) | 61.1 | -21.5 |
| api-rate-limiting (dev) | 91.0 (90.3, 91.7) | 58.3 | -32.6 |
| oidc-migration (dev) | 69.0 (66.7, 71.4) | 31.0 | -38.1 |
| flaky-test-suite | 69.0 (69.0, 69.0) | 54.8 | -14.3 |
| confidential-llm-summaries | 74.2 (72.7, 75.8) | 39.4 | -34.8 |
| eu-log-retention | 92.4 (87.9, 97.0) | 48.5 | -43.9 |
| teen-reading-programme (dev) | 73.8 (76.2, 71.4) | 78.6 | +4.8 |
| onboarding-dropoff | 73.1 (74.4, 71.8) | 59.0 | -14.1 |
| monorepo-decision | 69.0 (64.3, 73.8) | — | — |

By problem, not paired. Over 9 problems: mean Δ **-24.7** points (SD 15.1, standard error 5.0); ahead on 1, behind on 8, level on 0. **Behind by more than two standard errors.**

### `draft:local-think` against `draft:local-fast`

| Problem | `draft:local-fast` · strategies, starting drafts | `draft:local-think` · screen | Δ |
|---|---|---|---|
| mobile-release-cadence | 59.5 (61.9, 57.1) | 50.0 | -9.5 |
| local-first-sync | 56.3 (58.3, 54.2) | 66.7 | +10.4 |
| api-rate-limiting (dev) | 65.3 (65.3, 65.3) | 56.9 | -8.3 |
| oidc-migration (dev) | 36.9 (35.7, 38.1) | 40.5 | +3.6 |
| flaky-test-suite | 55.4 (52.4, 58.3) | 61.9 | +6.5 |
| confidential-llm-summaries | 65.2 (65.2, 65.2) | 75.8 | +10.6 |
| eu-log-retention | 50.0 (54.5, 45.5) | 63.6 | +13.6 |
| teen-reading-programme (dev) | 64.3 (61.9, 66.7) | 66.7 | +2.4 |
| onboarding-dropoff | 48.7 (43.6, 53.8) | 52.6 | +3.8 |
| monorepo-decision | 53.6 (54.8, 52.4) | 51.2 | -2.4 |

By problem, not paired. Over 10 problems: mean Δ **+3.1** points (SD 7.8, standard error 2.5); ahead on 7, behind on 3, level on 0. **Inside two standard errors: not established.**

### `draft:local-think` against `draft:haiku`

| Problem | `draft:haiku` · strategies, starting drafts | `draft:local-think` · screen | Δ |
|---|---|---|---|
| mobile-release-cadence | 84.5 (83.3, 85.7) | 50.0 | -34.5 |
| local-first-sync | 82.6 (80.6, 84.7) | 66.7 | -16.0 |
| api-rate-limiting (dev) | 91.0 (90.3, 91.7) | 56.9 | -34.0 |
| oidc-migration (dev) | 69.0 (66.7, 71.4) | 40.5 | -28.6 |
| flaky-test-suite | 69.0 (69.0, 69.0) | 61.9 | -7.1 |
| confidential-llm-summaries | 74.2 (72.7, 75.8) | 75.8 | +1.5 |
| eu-log-retention | 92.4 (87.9, 97.0) | 63.6 | -28.8 |
| teen-reading-programme (dev) | 73.8 (76.2, 71.4) | 66.7 | -7.1 |
| onboarding-dropoff | 73.1 (74.4, 71.8) | 52.6 | -20.5 |
| monorepo-decision | 69.0 (64.3, 73.8) | 51.2 | -17.9 |

By problem, not paired. Over 10 problems: mean Δ **-19.3** points (SD 12.3, standard error 3.9); ahead on 1, behind on 9, level on 0. **Behind by more than two standard errors.**

### `draft:local-fast-think` against `draft:local-fast`

| Problem | `draft:local-fast` · strategies, starting drafts | `draft:local-fast-think` · screen | Δ |
|---|---|---|---|
| mobile-release-cadence | 59.5 (61.9, 57.1) | 73.8 | +14.3 |
| local-first-sync | 56.3 (58.3, 54.2) | 66.7 | +10.4 |
| api-rate-limiting (dev) | 65.3 (65.3, 65.3) | 56.9 | -8.3 |
| oidc-migration (dev) | 36.9 (35.7, 38.1) | 38.1 | +1.2 |
| flaky-test-suite | 55.4 (52.4, 58.3) | 50.0 | -5.4 |
| confidential-llm-summaries | 65.2 (65.2, 65.2) | 71.2 | +6.1 |
| eu-log-retention | 50.0 (54.5, 45.5) | 63.6 | +13.6 |
| teen-reading-programme (dev) | 64.3 (61.9, 66.7) | 57.1 | -7.1 |
| onboarding-dropoff | 48.7 (43.6, 53.8) | 47.4 | -1.3 |
| monorepo-decision | 53.6 (54.8, 52.4) | 54.8 | +1.2 |

By problem, not paired. Over 10 problems: mean Δ **+2.5** points (SD 8.4, standard error 2.6); ahead on 6, behind on 4, level on 0. **Inside two standard errors: not established.**

### `draft:local-fast-think` against `draft:haiku`

| Problem | `draft:haiku` · strategies, starting drafts | `draft:local-fast-think` · screen | Δ |
|---|---|---|---|
| mobile-release-cadence | 84.5 (83.3, 85.7) | 73.8 | -10.7 |
| local-first-sync | 82.6 (80.6, 84.7) | 66.7 | -16.0 |
| api-rate-limiting (dev) | 91.0 (90.3, 91.7) | 56.9 | -34.0 |
| oidc-migration (dev) | 69.0 (66.7, 71.4) | 38.1 | -31.0 |
| flaky-test-suite | 69.0 (69.0, 69.0) | 50.0 | -19.0 |
| confidential-llm-summaries | 74.2 (72.7, 75.8) | 71.2 | -3.0 |
| eu-log-retention | 92.4 (87.9, 97.0) | 63.6 | -28.8 |
| teen-reading-programme (dev) | 73.8 (76.2, 71.4) | 57.1 | -16.7 |
| onboarding-dropoff | 73.1 (74.4, 71.8) | 47.4 | -25.6 |
| monorepo-decision | 69.0 (64.3, 73.8) | 54.8 | -14.3 |

By problem, not paired. Over 10 problems: mean Δ **-19.9** points (SD 9.8, standard error 3.1); ahead on 0, behind on 10, level on 0. **Behind by more than two standard errors.**

### `draft:qwen3.8-27b` against `draft:local-fast`

| Problem | `draft:local-fast` · strategies, starting drafts | `draft:qwen3.8-27b` · screen | Δ |
|---|---|---|---|
| mobile-release-cadence | 59.5 (61.9, 57.1) | 58.3 | -1.2 |
| local-first-sync | 56.3 (58.3, 54.2) | 56.9 | +0.7 |
| api-rate-limiting (dev) | 65.3 (65.3, 65.3) | 61.1 | -4.2 |
| oidc-migration (dev) | 36.9 (35.7, 38.1) | 48.8 | +11.9 |
| flaky-test-suite | 55.4 (52.4, 58.3) | 56.0 | +0.6 |
| confidential-llm-summaries | 65.2 (65.2, 65.2) | 63.6 | -1.5 |
| eu-log-retention | 50.0 (54.5, 45.5) | 54.5 | +4.5 |
| teen-reading-programme (dev) | 64.3 (61.9, 66.7) | 71.4 | +7.1 |
| onboarding-dropoff | 48.7 (43.6, 53.8) | 43.6 | -5.1 |
| monorepo-decision | 53.6 (54.8, 52.4) | 47.6 | -6.0 |

By problem, not paired. Over 10 problems: mean Δ **+0.7** points (SD 5.7, standard error 1.8); ahead on 5, behind on 5, level on 0. **Inside two standard errors: not established.**

### `draft:qwen3.8-27b` against `draft:haiku`

| Problem | `draft:haiku` · strategies, starting drafts | `draft:qwen3.8-27b` · screen | Δ |
|---|---|---|---|
| mobile-release-cadence | 84.5 (83.3, 85.7) | 58.3 | -26.2 |
| local-first-sync | 82.6 (80.6, 84.7) | 56.9 | -25.7 |
| api-rate-limiting (dev) | 91.0 (90.3, 91.7) | 61.1 | -29.9 |
| oidc-migration (dev) | 69.0 (66.7, 71.4) | 48.8 | -20.2 |
| flaky-test-suite | 69.0 (69.0, 69.0) | 56.0 | -13.1 |
| confidential-llm-summaries | 74.2 (72.7, 75.8) | 63.6 | -10.6 |
| eu-log-retention | 92.4 (87.9, 97.0) | 54.5 | -37.9 |
| teen-reading-programme (dev) | 73.8 (76.2, 71.4) | 71.4 | -2.4 |
| onboarding-dropoff | 73.1 (74.4, 71.8) | 43.6 | -29.5 |
| monorepo-decision | 69.0 (64.3, 73.8) | 47.6 | -21.4 |

By problem, not paired. Over 10 problems: mean Δ **-21.7** points (SD 10.5, standard error 3.3); ahead on 0, behind on 10, level on 0. **Behind by more than two standard errors.**

### `draft:qwen3.8-27b-mlx` against `draft:local-fast`

| Problem | `draft:local-fast` · strategies, starting drafts | `draft:qwen3.8-27b-mlx` · screen | Δ |
|---|---|---|---|
| mobile-release-cadence | 59.5 (61.9, 57.1) | 45.2 | -14.3 |
| local-first-sync | 56.3 (58.3, 54.2) | 61.1 | +4.9 |
| api-rate-limiting (dev) | 65.3 (65.3, 65.3) | 63.9 | -1.4 |
| oidc-migration (dev) | 36.9 (35.7, 38.1) | 31.0 | -6.0 |
| flaky-test-suite | 55.4 (52.4, 58.3) | 64.3 | +8.9 |
| confidential-llm-summaries | 65.2 (65.2, 65.2) | 68.2 | +3.0 |
| eu-log-retention | 50.0 (54.5, 45.5) | 48.5 | -1.5 |
| teen-reading-programme (dev) | 64.3 (61.9, 66.7) | 69.0 | +4.8 |
| onboarding-dropoff | 48.7 (43.6, 53.8) | 41.0 | -7.7 |
| monorepo-decision | 53.6 (54.8, 52.4) | 54.8 | +1.2 |

By problem, not paired. Over 10 problems: mean Δ **-0.8** points (SD 6.9, standard error 2.2); ahead on 5, behind on 5, level on 0. **Inside two standard errors: not established.**

### `draft:qwen3.8-27b-mlx` against `draft:haiku`

| Problem | `draft:haiku` · strategies, starting drafts | `draft:qwen3.8-27b-mlx` · screen | Δ |
|---|---|---|---|
| mobile-release-cadence | 84.5 (83.3, 85.7) | 45.2 | -39.3 |
| local-first-sync | 82.6 (80.6, 84.7) | 61.1 | -21.5 |
| api-rate-limiting (dev) | 91.0 (90.3, 91.7) | 63.9 | -27.1 |
| oidc-migration (dev) | 69.0 (66.7, 71.4) | 31.0 | -38.1 |
| flaky-test-suite | 69.0 (69.0, 69.0) | 64.3 | -4.8 |
| confidential-llm-summaries | 74.2 (72.7, 75.8) | 68.2 | -6.1 |
| eu-log-retention | 92.4 (87.9, 97.0) | 48.5 | -43.9 |
| teen-reading-programme (dev) | 73.8 (76.2, 71.4) | 69.0 | -4.8 |
| onboarding-dropoff | 73.1 (74.4, 71.8) | 41.0 | -32.1 |
| monorepo-decision | 69.0 (64.3, 73.8) | 54.8 | -14.3 |

By problem, not paired. Over 10 problems: mean Δ **-23.2** points (SD 15.1, standard error 4.8); ahead on 0, behind on 10, level on 0. **Behind by more than two standard errors.**

### `draft:llama3.3-70b` against `draft:local-fast`

| Problem | `draft:local-fast` · strategies, starting drafts | `draft:llama3.3-70b` · screen | Δ |
|---|---|---|---|
| mobile-release-cadence | 59.5 (61.9, 57.1) | 42.9 | -16.7 |
| local-first-sync | 56.3 (58.3, 54.2) | 36.1 | -20.1 |
| api-rate-limiting (dev) | 65.3 (65.3, 65.3) | 41.7 | -23.6 |
| oidc-migration (dev) | 36.9 (35.7, 38.1) | 31.0 | -6.0 |
| flaky-test-suite | 55.4 (52.4, 58.3) | 38.1 | -17.3 |
| confidential-llm-summaries | 65.2 (65.2, 65.2) | 45.5 | -19.7 |
| eu-log-retention | 50.0 (54.5, 45.5) | 40.9 | -9.1 |
| teen-reading-programme (dev) | 64.3 (61.9, 66.7) | 54.8 | -9.5 |
| onboarding-dropoff | 48.7 (43.6, 53.8) | 30.8 | -17.9 |
| monorepo-decision | 53.6 (54.8, 52.4) | 33.3 | -20.2 |

By problem, not paired. Over 10 problems: mean Δ **-16.0** points (SD 5.8, standard error 1.8); ahead on 0, behind on 10, level on 0. **Behind by more than two standard errors.**

### `draft:llama3.3-70b` against `draft:haiku`

| Problem | `draft:haiku` · strategies, starting drafts | `draft:llama3.3-70b` · screen | Δ |
|---|---|---|---|
| mobile-release-cadence | 84.5 (83.3, 85.7) | 42.9 | -41.7 |
| local-first-sync | 82.6 (80.6, 84.7) | 36.1 | -46.5 |
| api-rate-limiting (dev) | 91.0 (90.3, 91.7) | 41.7 | -49.3 |
| oidc-migration (dev) | 69.0 (66.7, 71.4) | 31.0 | -38.1 |
| flaky-test-suite | 69.0 (69.0, 69.0) | 38.1 | -31.0 |
| confidential-llm-summaries | 74.2 (72.7, 75.8) | 45.5 | -28.8 |
| eu-log-retention | 92.4 (87.9, 97.0) | 40.9 | -51.5 |
| teen-reading-programme (dev) | 73.8 (76.2, 71.4) | 54.8 | -19.0 |
| onboarding-dropoff | 73.1 (74.4, 71.8) | 30.8 | -42.3 |
| monorepo-decision | 69.0 (64.3, 73.8) | 33.3 | -35.7 |

By problem, not paired. Over 10 problems: mean Δ **-38.4** points (SD 10.1, standard error 3.2); ahead on 0, behind on 10, level on 0. **Behind by more than two standard errors.**

## Beside: the leading arms against each other

### `sample:haiku` against `refine:haiku`

| Problem | `refine:haiku` · strategies | `sample:haiku` · strategies | Δ |
|---|---|---|---|
| mobile-release-cadence | 95.2 (97.6, 92.9) | 98.8 (97.6, 100.0) | +3.6 |
| local-first-sync | 91.7 (91.7, 91.7) | 94.4 (94.4, 94.4) | +2.8 |
| api-rate-limiting (dev) | 100.0 (100.0, 100.0) | 94.4 (100.0, 88.9) | -5.6 |
| oidc-migration (dev) | 73.2 (72.6, 73.8) | 79.2 (84.5, 73.8) | +6.0 |
| flaky-test-suite | 80.4 (84.5, 76.2) | 77.4 (71.4, 83.3) | -3.0 |
| confidential-llm-summaries | 86.4 (90.9, 81.8) | 78.8 (78.8, 78.8) | -7.6 |
| eu-log-retention | 95.5 (97.0, 93.9) | 97.0 (97.0, 97.0) | +1.5 |
| teen-reading-programme (dev) | 82.1 (90.5, 73.8) | 80.4 (83.3, 77.4) | -1.8 |
| onboarding-dropoff | 91.0 (87.2, 94.9) | 84.0 (83.3, 84.6) | -7.1 |
| monorepo-decision | 81.0 (78.6, 83.3) | 76.2 (69.0, 83.3) | -4.8 |

By problem, not paired. Over 10 problems: mean Δ **-1.6** points (SD 4.8, standard error 1.5); ahead on 4, behind on 6, level on 0. **Inside two standard errors: not established.**

### `sample:haiku` against `call:haiku-think`

| Problem | `call:haiku-think` · strategies | `sample:haiku` · strategies | Δ |
|---|---|---|---|
| mobile-release-cadence | 92.9 | 98.8 (97.6, 100.0) | +6.0 |
| local-first-sync | 84.7 | 94.4 (94.4, 94.4) | +9.7 |
| api-rate-limiting (dev) | 100.0 | 94.4 (100.0, 88.9) | -5.6 |
| oidc-migration (dev) | 72.6 | 79.2 (84.5, 73.8) | +6.5 |
| flaky-test-suite | 70.2 | 77.4 (71.4, 83.3) | +7.1 |
| confidential-llm-summaries | 84.8 | 78.8 (78.8, 78.8) | -6.1 |
| eu-log-retention | 97.0 | 97.0 (97.0, 97.0) | +0.0 |
| teen-reading-programme (dev) | 90.5 | 80.4 (83.3, 77.4) | -10.1 |
| onboarding-dropoff | 89.7 | 84.0 (83.3, 84.6) | -5.8 |
| monorepo-decision | 76.2 | 76.2 (69.0, 83.3) | -0.0 |

By problem, not paired. Over 10 problems: mean Δ **+0.2** points (SD 6.9, standard error 2.2); ahead on 4, behind on 5, level on 1. **Inside two standard errors: not established.**

### `sample:haiku` against `call:sonnet`

| Problem | `call:sonnet` · closing | `sample:haiku` · strategies | Δ |
|---|---|---|---|
| mobile-release-cadence | 97.6 | 98.8 (97.6, 100.0) | +1.2 |
| local-first-sync | 87.5 | 94.4 (94.4, 94.4) | +6.9 |
| api-rate-limiting (dev) | 100.0 | 94.4 (100.0, 88.9) | -5.6 |
| oidc-migration (dev) | 82.1 | 79.2 (84.5, 73.8) | -3.0 |
| flaky-test-suite | 89.3 | 77.4 (71.4, 83.3) | -11.9 |
| confidential-llm-summaries | 84.8 | 78.8 (78.8, 78.8) | -6.1 |
| eu-log-retention | 97.0 | 97.0 (97.0, 97.0) | +0.0 |
| teen-reading-programme (dev) | 85.7 | 80.4 (83.3, 77.4) | -5.4 |
| onboarding-dropoff | 82.1 | 84.0 (83.3, 84.6) | +1.9 |
| monorepo-decision | 82.1 | 76.2 (69.0, 83.3) | -6.0 |

By problem, not paired. Over 10 problems: mean Δ **-2.8** points (SD 5.4, standard error 1.7); ahead on 3, behind on 6, level on 1. **Inside two standard errors: not established.**

### `refine:haiku-think` against `sample:haiku`

| Problem | `sample:haiku` · strategies | `refine:haiku-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 98.8 (97.6, 100.0) | 94.0 (95.2, 92.9) | -4.8 |
| local-first-sync | 94.4 (94.4, 94.4) | 91.0 (84.7, 97.2) | -3.5 |
| api-rate-limiting (dev) | 94.4 (100.0, 88.9) | 94.4 (94.4, 94.4) | +0.0 |
| oidc-migration (dev) | 79.2 (84.5, 73.8) | 78.6 (86.9, 70.2) | -0.6 |
| flaky-test-suite | 77.4 (71.4, 83.3) | 72.6 (73.8, 71.4) | -4.8 |
| confidential-llm-summaries | 78.8 (78.8, 78.8) | 86.4 (78.8, 93.9) | +7.6 |
| eu-log-retention | 97.0 (97.0, 97.0) | 96.2 (97.0, 95.5) | -0.8 |
| teen-reading-programme (dev) | 80.4 (83.3, 77.4) | 91.7 (95.2, 88.1) | +11.3 |
| onboarding-dropoff | 84.0 (83.3, 84.6) | 91.0 (92.3, 89.7) | +7.1 |
| monorepo-decision | 76.2 (69.0, 83.3) | 82.7 (88.1, 77.4) | +6.5 |

By problem, not paired. Over 10 problems: mean Δ **+1.8** points (SD 5.8, standard error 1.8); ahead on 4, behind on 5, level on 1. **Inside two standard errors: not established.**

### `refine:haiku-think` against `call:sonnet`

| Problem | `call:sonnet` · closing | `refine:haiku-think` | Δ |
|---|---|---|---|
| mobile-release-cadence | 97.6 | 94.0 (95.2, 92.9) | -3.6 |
| local-first-sync | 87.5 | 91.0 (84.7, 97.2) | +3.5 |
| api-rate-limiting (dev) | 100.0 | 94.4 (94.4, 94.4) | -5.6 |
| oidc-migration (dev) | 82.1 | 78.6 (86.9, 70.2) | -3.6 |
| flaky-test-suite | 89.3 | 72.6 (73.8, 71.4) | -16.7 |
| confidential-llm-summaries | 84.8 | 86.4 (78.8, 93.9) | +1.5 |
| eu-log-retention | 97.0 | 96.2 (97.0, 95.5) | -0.8 |
| teen-reading-programme (dev) | 85.7 | 91.7 (95.2, 88.1) | +6.0 |
| onboarding-dropoff | 82.1 | 91.0 (92.3, 89.7) | +9.0 |
| monorepo-decision | 82.1 | 82.7 (88.1, 77.4) | +0.6 |

By problem, not paired. Over 10 problems: mean Δ **-1.0** points (SD 7.1, standard error 2.3); ahead on 5, behind on 5, level on 0. **Inside two standard errors: not established.**

## Correctness beside the other criteria

The `correctness` criterion of the rubric beside all the other criteria together, each as a percentage of the points available on it, under the first judge; both columns are over the problems whose rubric has the criterion and on which the arm has a scored answer.

| Arm | Correctness | Other criteria | Correctness − others | Problems |
|---|---|---|---|---|
| `call:sonnet` · closing | 81.2 | 89.6 | -8.3 | 8 |
| `call:haiku` · closing | 66.7 | 80.1 | -13.4 | 8 |
| `swarm:cheap` · closing | 54.9 | 79.7 | -24.9 | 8 |
| `swarm:dev` · closing | 28.5 | 60.5 | -32.0 | 8 |
| `call:local-fast` · closing | 19.4 | 53.8 | -34.3 | 6 |
| `draft:haiku` · strategies, starting drafts | 68.8 | 77.9 | -9.2 | 8 |
| `draft:local-fast` · strategies, starting drafts | 27.1 | 60.0 | -32.9 | 8 |
| `call:haiku-think` · strategies | 87.5 | 84.2 | +3.3 | 8 |
| `sample:haiku` · strategies | 79.2 | 86.8 | -7.6 | 8 |
| `refine:haiku` · strategies | 87.5 | 86.8 | +0.7 | 8 |
| `sample:local-fast` · strategies | 28.1 | 60.0 | -31.9 | 8 |
| `refine:local-fast` · strategies | 30.2 | 57.8 | -27.6 | 8 |
| `sample:local-fast+haiku` · strategies | 61.5 | 81.2 | -19.7 | 8 |
| `refine:local-fast+haiku` · strategies | 31.2 | 63.7 | -32.4 | 8 |
| `rewrite1:haiku` · text of strategies, first rewrites | 84.4 | 82.0 | +2.3 | 8 |
| `draft:haiku-think` · starting drafts | 84.4 | 85.4 | -1.0 | 8 |
| `rewrite1:haiku-think` · first rewrites | 86.5 | 88.1 | -1.7 | 8 |
| `refine:haiku-think` | 80.2 | 88.3 | -8.1 | 8 |
| `call:sonnet-think` | 95.8 | 90.5 | +5.3 | 8 |
| `draft:local` · screen | 28.6 | 62.2 | -33.7 | 7 |
| `draft:local-think` · screen | 27.1 | 60.9 | -33.8 | 8 |
| `draft:local-fast-think` · screen | 31.2 | 60.0 | -28.7 | 8 |
| `draft:qwen3.8-27b` · screen | 27.1 | 60.5 | -33.4 | 8 |
| `draft:qwen3.8-27b-mlx` · screen | 27.1 | 58.6 | -31.5 | 8 |
| `draft:llama3.3-70b` · screen | 25.0 | 41.1 | -16.1 | 8 |

## Run to run

How far the same arm moves between runs on the same problem. Pooled SD: the root of the mean within-problem variance of a run’s score. Range: highest run minus lowest.

| Arm | Problems with two or more runs | Pooled SD | Mean range | Largest range |
|---|---|---|---|---|
| `swarm:cheap` · closing | 10 | 5.0 | 8.5 | 16.7 (teen-reading-programme) |
| `swarm:dev` · closing | 10 | 6.4 | 10.8 | 22.7 (eu-log-retention) |
| `draft:haiku` · strategies, starting drafts | 10 | 3.6 | 4.2 | 9.5 (monorepo-decision) |
| `draft:local-fast` · strategies, starting drafts | 10 | 3.9 | 4.4 | 10.3 (onboarding-dropoff) |
| `sample:haiku` · strategies | 10 | 5.6 | 5.8 | 14.3 (monorepo-decision) |
| `refine:haiku` · strategies | 10 | 5.2 | 5.6 | 16.7 (teen-reading-programme) |
| `sample:local-fast` · strategies | 10 | 4.4 | 5.6 | 9.7 (local-first-sync) |
| `refine:local-fast` · strategies | 10 | 6.4 | 7.4 | 20.5 (onboarding-dropoff) |
| `sample:local-fast+haiku` · strategies | 10 | 4.6 | 4.7 | 15.2 (eu-log-retention) |
| `refine:local-fast+haiku` · strategies | 10 | 4.6 | 4.7 | 13.9 (local-first-sync) |
| `rewrite1:haiku` · text of strategies, first rewrites | 10 | 5.6 | 6.2 | 17.9 (oidc-migration) |
| `draft:haiku-think` · starting drafts | 10 | 3.7 | 4.4 | 7.6 (eu-log-retention) |
| `rewrite1:haiku-think` · first rewrites | 10 | 6.5 | 7.3 | 16.7 (oidc-migration) |
| `refine:haiku-think` | 10 | 6.5 | 7.1 | 16.7 (oidc-migration) |

## The first judge against itself

The same answer scored twice by the first judge with the same prompt: the absolute difference between the two scores, in points.

| Arm | Answers scored twice | Mean difference | Largest |
|---|---|---|---|
| `call:sonnet` · closing | 10 | 4.3 | 16.7 |
| `call:haiku` · closing | 10 | 3.7 | 13.9 |
| `swarm:cheap` · closing | 30 | 3.4 | 17.9 |
| `swarm:dev` · closing | 30 | 4.1 | 23.1 |
| `call:local-fast` · closing | 8 | 2.9 | 11.1 |
| `draft:haiku` · strategies, starting drafts | 20 | 3.1 | 15.4 |
| `draft:local-fast` · strategies, starting drafts | 20 | 4.8 | 13.9 |
| `call:haiku-think` · strategies | 10 | 3.7 | 11.9 |
| `sample:haiku` · strategies | 20 | 3.5 | 16.7 |
| `refine:haiku` · strategies | 20 | 3.6 | 11.9 |
| `sample:local-fast` · strategies | 20 | 4.6 | 11.9 |
| `refine:local-fast` · strategies | 20 | 3.9 | 11.9 |
| `sample:local-fast+haiku` · strategies | 20 | 2.9 | 11.9 |
| `refine:local-fast+haiku` · strategies | 20 | 3.2 | 15.2 |
| `rewrite1:haiku` · text of strategies, first rewrites | 20 | 3.7 | 8.3 |
| `draft:haiku-think` · starting drafts | 20 | 3.5 | 9.5 |
| `rewrite1:haiku-think` · first rewrites | 20 | 4.1 | 16.7 |
| `refine:haiku-think` | 20 | 4.3 | 16.7 |
| `call:sonnet-think` | 10 | 1.6 | 6.1 |
| `draft:local` · screen | 9 | 3.4 | 11.1 |
| `draft:local-think` · screen | 10 | 3.8 | 13.9 |
| `draft:local-fast-think` · screen | 10 | 4.4 | 9.5 |
| `draft:qwen3.8-27b` · screen | 10 | 7.2 | 16.7 |
| `draft:qwen3.8-27b-mlx` · screen | 10 | 2.9 | 9.1 |
| `draft:llama3.3-70b` · screen | 10 | 2.9 | 5.6 |

## Every arm, per problem

An arm’s score on each problem under the first judge: its one answer’s score, or the mean of its runs.

| Arm | mobile-release-cadence | local-first-sync | api-rate-limiting (dev) | oidc-migration (dev) | flaky-test-suite | confidential-llm-summaries | eu-log-retention | teen-reading-programme (dev) | onboarding-dropoff | monorepo-decision | Mean |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `call:sonnet` · closing | 97.6 | 87.5 | 100.0 | 82.1 | 89.3 | 84.8 | 97.0 | 85.7 | 82.1 | 82.1 | **88.8** |
| `call:haiku` · closing | 94.0 | 80.6 | 93.1 | 61.9 | 73.8 | 78.8 | 95.5 | 78.6 | 80.8 | 61.9 | **79.9** |
| `swarm:cheap` · closing | 83.7 | 79.6 | 91.7 | 62.3 | 77.0 | 75.3 | 89.9 | 74.6 | 67.5 | 71.0 | **77.3** |
| `swarm:dev` · closing | 62.3 | 57.4 | 60.6 | 38.5 | 58.3 | 53.5 | 58.1 | 65.9 | 50.4 | 51.6 | **55.7** |
| `call:local-fast` · closing | 57.1 | 47.2 | 58.3 | 31.0 | 57.1 | 60.6 | 48.5 | — | 39.7 | — | **50.0** |
| `draft:haiku` · strategies, starting drafts | 84.5 | 82.6 | 91.0 | 69.0 | 69.0 | 74.2 | 92.4 | 73.8 | 73.1 | 69.0 | **77.9** |
| `draft:local-fast` · strategies, starting drafts | 59.5 | 56.3 | 65.3 | 36.9 | 55.4 | 65.2 | 50.0 | 64.3 | 48.7 | 53.6 | **55.5** |
| `call:haiku-think` · strategies | 92.9 | 84.7 | 100.0 | 72.6 | 70.2 | 84.8 | 97.0 | 90.5 | 89.7 | 76.2 | **85.9** |
| `sample:haiku` · strategies | 98.8 | 94.4 | 94.4 | 79.2 | 77.4 | 78.8 | 97.0 | 80.4 | 84.0 | 76.2 | **86.1** |
| `refine:haiku` · strategies | 95.2 | 91.7 | 100.0 | 73.2 | 80.4 | 86.4 | 95.5 | 82.1 | 91.0 | 81.0 | **87.6** |
| `sample:local-fast` · strategies | 57.1 | 61.8 | 65.3 | 42.3 | 54.2 | 65.2 | 56.1 | 67.3 | 53.2 | 40.5 | **56.3** |
| `refine:local-fast` · strategies | 67.3 | 63.9 | 56.9 | 41.7 | 50.0 | 59.8 | 62.9 | 60.7 | 38.5 | 50.0 | **55.2** |
| `sample:local-fast+haiku` · strategies | 91.1 | 78.5 | 84.0 | 61.9 | 73.8 | 72.0 | 89.4 | 78.6 | 85.9 | 72.0 | **78.7** |
| `refine:local-fast+haiku` · strategies | 72.6 | 54.2 | 61.1 | 47.0 | 59.5 | 62.1 | 69.7 | 65.5 | 57.7 | 52.4 | **60.2** |
| `rewrite1:haiku` · text of strategies, first rewrites | 91.7 | 88.2 | 91.0 | 61.3 | 79.8 | 81.8 | 95.5 | 79.8 | 85.9 | 81.0 | **83.6** |
| `draft:haiku-think` · starting drafts | 91.7 | 82.6 | 95.1 | 69.6 | 75.0 | 81.8 | 91.7 | 92.9 | 89.7 | 84.5 | **85.5** |
| `rewrite1:haiku-think` · first rewrites | 95.2 | 91.0 | 94.4 | 78.6 | 73.8 | 86.4 | 94.7 | 94.0 | 93.6 | 81.0 | **88.3** |
| `refine:haiku-think` | 94.0 | 91.0 | 94.4 | 78.6 | 72.6 | 86.4 | 96.2 | 91.7 | 91.0 | 82.7 | **87.9** |
| `call:sonnet-think` | 97.6 | 94.4 | 100.0 | 85.7 | 83.3 | 87.9 | 97.0 | 90.5 | 89.7 | 88.1 | **91.4** |
| `draft:local` · screen | 57.1 | 61.1 | 58.3 | 31.0 | 54.8 | 39.4 | 48.5 | 78.6 | 59.0 | — | **54.2** |
| `draft:local-think` · screen | 50.0 | 66.7 | 56.9 | 40.5 | 61.9 | 75.8 | 63.6 | 66.7 | 52.6 | 51.2 | **58.6** |
| `draft:local-fast-think` · screen | 73.8 | 66.7 | 56.9 | 38.1 | 50.0 | 71.2 | 63.6 | 57.1 | 47.4 | 54.8 | **58.0** |
| `draft:qwen3.8-27b` · screen | 58.3 | 56.9 | 61.1 | 48.8 | 56.0 | 63.6 | 54.5 | 71.4 | 43.6 | 47.6 | **56.2** |
| `draft:qwen3.8-27b-mlx` · screen | 45.2 | 61.1 | 63.9 | 31.0 | 64.3 | 68.2 | 48.5 | 69.0 | 41.0 | 54.8 | **54.7** |
| `draft:llama3.3-70b` · screen | 42.9 | 36.1 | 41.7 | 31.0 | 38.1 | 45.5 | 40.9 | 54.8 | 30.8 | 33.3 | **39.5** |

## Limits

- 10 problems. A difference smaller than about two standard errors of the mean difference is not established. With ten problems the usual 95 % bar is nearer 2.3 standard errors, so a difference just over two says little more than one just under.
- 54 comparisons are made here, those under the second judge and on correctness alone included. At two standard errors about one in twenty crosses the line by chance alone: about 3 verdicts of “ahead” or “behind” are what luck gives.
- A comparison paired by run removes the starting draft’s luck from the difference. A comparison with an arm of another measurement does not: that arm was made on another day, and a call arm there has one answer per problem.
- The arms of the measurements beside were scored by the first judge in their own sessions, weeks or hours earlier, by the same model with the same prompt. The judge has been steady on a fixed text so far, but a drift between sessions would sit in every comparison across measurements.
- `rewrite1:haiku`: the first rewrite was scored here, the starting draft and the final answer of the same run in the earlier measurement. The comparisons between the three are paired by run, but not by judging session.
- Scores at 100 % cannot show a better answer: where the leading arms sit at the ceiling the rubric under-measures them, and the section above says on which problems.
- A starting draft and a screen arm’s answer are the first draw of at least half the words asked for: a draw that is void is drawn again. That is what a caller who asks again until the answer is long enough gets, not what one call gives; the pool and screen tables say how many draws were void.
- The screen's models ran on the Ollama server and builds named in the header. The local arms of the measurements beside it were made earlier, with no record of the server's version or of the digest behind a tag: a difference between a screen arm and one of those may hold a change of server or build as well as a change of model.
- The screen has one answer per problem. It can show that a model is far from another; it cannot rank two that are close, and a model that looks best here has still to be measured with more than one run.
- The second judge scored each answer once, so its own run-to-run difference is not measured; the first judge’s is, and is given beside the difference between the two.
- The prompts of the refine arm were tuned in an earlier measurement for their mechanics only, on a model that did not think; nothing was tuned here.
