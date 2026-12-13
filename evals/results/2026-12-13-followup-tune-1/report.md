# Measurement: followup-tune-1

- Design: `evals/measurements/followup.yaml` (c2ea9f13)
- Arms generated: `refine:haiku-think`, `call:sonnet-think`, `draft:local`, `draft:local-think`, `draft:local-fast-think`, `draft:qwen3.8-27b`, `draft:qwen3.8-27b-think`, `draft:qwen3.8-27b-mlx`, `draft:llama3.3-70b`; 1 runs per problem for a sample or refine arm, one answer for a call arm and for a screen arm
  - refine:haiku-think: one call of `haiku-think` (anthropic/claude-haiku-5-5) as `call:haiku-think` makes it, critiqued by the same model and rewritten by its writer, twice at most; every call of a model that thinks is made thinking, with 8000 output tokens of room for it on top of its own allowance
  - call:sonnet-think: one call of `sonnet-think` (anthropic/claude-sonnet-5-5), thinking, with 8000 output tokens of room for it on top of the answer's
  - draft:local: a screen arm: the first draw of `local` (ollama/qwen3.6:35b-a3b-q8_0) that is not void, each draw one call as `call:local` makes it, eight draws at most; one answer per problem
  - draft:local-think: a screen arm: the first draw of `local-think` (ollama/qwen3.6:35b-a3b-q8_0) that is not void, each draw one call as `call:local-think` makes it, thinking, eight draws at most; one answer per problem
  - draft:local-fast-think: a screen arm: the first draw of `local-fast-think` (ollama/qwen3.6:35b-mlx) that is not void, each draw one call as `call:local-fast-think` makes it, thinking, eight draws at most; one answer per problem
  - draft:qwen3.8-27b: a screen arm: the first draw of `qwen3.8-27b` (ollama/qwen3.8:27b) that is not void, each draw one call as `call:qwen3.8-27b` makes it, eight draws at most; one answer per problem
  - draft:qwen3.8-27b-think: a screen arm: the first draw of `qwen3.8-27b-think` (ollama/qwen3.8:27b) that is not void, each draw one call as `call:qwen3.8-27b-think` makes it, thinking, eight draws at most; one answer per problem
  - draft:qwen3.8-27b-mlx: a screen arm: the first draw of `qwen3.8-27b-mlx` (ollama/qwen3.8:27b-mlx) that is not void, each draw one call as `call:qwen3.8-27b-mlx` makes it, eight draws at most; one answer per problem
  - draft:llama3.3-70b: a screen arm: the first draw of `llama3.3-70b` (ollama/llama3.3:70b) that is not void, each draw one call as `call:llama3.3-70b` makes it, eight draws at most; one answer per problem
  - judge: `sonnet` (anthropic/claude-sonnet-5-5)
  - answer length sized on: `sonnet` (anthropic/claude-sonnet-5-5)
  - second judge: `sonnet-think` (anthropic/claude-sonnet-5-5), with 8000 output tokens of room for its thinking on top of the judge's allowance
- Derived, not generated: `rewrite1:haiku` · text of strategies, first rewrites, `draft:haiku-think` · starting drafts, `rewrite1:haiku-think` · first rewrites. A starting draft is the draw its run’s refinement began from; a first rewrite is the answer as it stood after one round of critique and rewrite
- Beside it: `closing` (`call:sonnet`, `call:haiku`, `swarm:cheap`, `swarm:dev`, `call:local-fast`), read from that measurement’s records; nothing of it was generated again, scored again by the first judge, or written to
- Beside it: `strategies` (`call:haiku-think`, `sample:haiku`, `refine:haiku`, `sample:local-fast`, `refine:local-fast`, `sample:local-fast+haiku`, `refine:local-fast+haiku`), read from that measurement’s records; nothing of it was generated again, scored again by the first judge, or written to
- Second judge: `sonnet-think`, 1 score(s) for each answer of `draft:haiku`, `refine:haiku`, `call:haiku-think`, `call:sonnet`, with the first judge’s prompt and schema. Its scores are kept apart: every figure below is the first judge’s unless its section says otherwise, and the two never share a mean
- Problems: 10; every answer asked for about 900 words with the same sentence; each answer capped at $0.0300, its drafts counted, except `call:sonnet-think` at $0.2300
- Scoring: each answer alone against the rubric, 2 times by the first judge, blind to the arm; nothing is judged pairwise
- Ollama: version 0.40.16, seen 2026-12-13T11:10:31.279Z
  - `local`: `qwen3.6:35b-a3b-q8_0`, digest `0218f872e86b`, Q8_0, 38.7 GB
  - `local-think`: `qwen3.6:35b-a3b-q8_0`, digest `0218f872e86b`, Q8_0, 38.7 GB
  - `local-fast-think`: `qwen3.6:35b-mlx`, digest `e92a3e94bbca`, nvfp4, 23.6 GB
  - `qwen3.8-27b`: `qwen3.8:27b`, digest `22130167c4c2`, Q4_K_M, 17.7 GB
  - `qwen3.8-27b-think`: `qwen3.8:27b`, digest `22130167c4c2`, Q4_K_M, 17.7 GB
  - `qwen3.8-27b-mlx`: `qwen3.8:27b-mlx`, digest `5642e97495e1`, nvfp4, 18.2 GB
  - `llama3.3-70b`: `llama3.3:70b`, digest `a6eb4748fd29`, Q4_K_M, 42.5 GB
- Prompts: `merger.md` version 3 (c6bcfce6), `critic.md` version 1 (dd4817ec), `reviser.md` version 2 (dcd5fdc1)
- Commit: `2ed06c1`
- Spent: answers $0.0863 of a $0.1440 cap; first judge $0.0000; second judge $0.0341 of a $0.1600 cap

## Stage 1: the answers

4 of 20 answers made; 0 void, 0 failed, 16 not yet made. Void: no answer, or under half its word budget after its one retry; not scored, and left out of every mean. Failed: nothing came of the attempt for a reason outside the arm; tried again by the next invocation.

| Arm | Expected | Answered | Void | Failed | Not yet made | Cost of its own calls | Words min / median / max |
|---|---|---|---|---|---|---|---|
| `refine:haiku-think` | 10 | 3 | 0 | 0 | 7 | $0.0254 | 1226 / 1418 / 1469 |
| `call:sonnet-think` | 10 | 1 | 0 | 0 | 9 | $0.0536 | 1113 / 1113 / 1113 |

**The draft pool.** Each draw is one call exactly as `call:<alias>` makes it, with that arm’s one retry. A draw that is void is kept on record and the run draws again, until it has 3 that are not void or 8 were drawn. Every arm that starts from a model’s drafts starts from the same ones: a sample arm merges the run’s first 3 that are not void, a refine arm rewrites the first, and that one is scored as `draft:<alias>`.

| Model | Runs | Drafts drawn | Not void | Void | Void, % of drawn | Failed | Took a second attempt | Cost | Words min / median / max | Runs that drew more than three | Runs left with fewer than three | Runs starting from draw 1 | from a later draw | with no draft | not yet known |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `haiku-think` | 10 | 3 | 3 | 0 | 0 | 0 | 0 | $0.0073 | 889 / 954 / 1022 | — | — | 3 | 0 | 0 | 7 |

| Refine arm | Answers | Stopped early after critique 1 | after critique 2 | Rewrote twice | Other endings | Unchanged (the draft stands) | Started from a later draw | Rewrites made | kept | not kept: void | not kept: cut off | Rewrite length, % of what it rewrote: min / median / max |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `refine:haiku-think` | 3 | 0 | 0 | 3 | — | 0 | 0 | 6 | 6 | 0 | 0 | 100 / 120 / 138 |

A rewrite that is void (under half its word budget after its retry) or was cut off at its allowance does not become the answer: the version before it stands and the refinement ends there. How long a rewrite is beside what it rewrote is otherwise the writer’s own, and is shown, not checked.

Findings per critique, by severity. A critique with nothing blocking or major ends the refinement; minor findings are recorded and not sent to the writer.

| Refine arm | Round | Critiques | Blocking | Major | Minor | Findings per critique | Dropped over eight | Cut off, salvaged | Unreadable | Rewrites that followed |
|---|---|---|---|---|---|---|---|---|---|---|
| `refine:haiku-think` | 1 | 3 | 3 | 8 | 5 | 5.3 | 0 | 0 | 0 | 3 |
| `refine:haiku-think` | 2 | 3 | 4 | 12 | 6 | 7.3 | 0 | 0 | 0 | 3 |

| Thinking arm | Answers | Thinking tokens per answer: min / median / max | mean | Mean output tokens billed | Allowance | Second attempts |
|---|---|---|---|---|---|---|
| `call:sonnet-think` | 1 | 2990 / 2990 / 2990 | 2990 | 5148 | 10700 | 0 |

**The screen.** One answer per problem for each model: the first draw that is not void, each draw the call arm’s call with its one retry, 8 draws at most. Minutes per answer count every draw made for the model, the void ones and a model’s loading included, by the clock.

| Screen arm | Problems answered | Draws | Void | Failed | Took a second attempt | Answers from a later draw | Problems with no answer | Words min / median / max | Minutes per answer | Seconds per draw, median | Longest draw, seconds |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `draft:local` | 3 of 10 | 3 | 0 | 0 | 0 | 0 | 7 | 922 / 979 / 1036 | 0.5 | 26 | 37 |
| `draft:local-think` | 3 of 10 | 3 | 0 | 0 | 0 | 0 | 7 | 791 / 1002 / 1089 | 2.1 | 125 | 127 |
| `draft:local-fast-think` | 3 of 10 | 3 | 0 | 0 | 0 | 0 | 7 | 641 / 651 / 799 | 1.4 | 86 | 96 |
| `draft:qwen3.8-27b` | 3 of 10 | 3 | 0 | 0 | 0 | 0 | 7 | 605 / 789 / 1013 | 1.2 | 78 | 83 |
| `draft:qwen3.8-27b-think` | 1 of 10 | 1 | 0 | 2 | 0 | 0 | 9 | 890 / 890 / 890 | 8.6 | 514 | 514 |
| `draft:qwen3.8-27b-mlx` | 3 of 10 | 3 | 0 | 0 | 0 | 0 | 7 | 669 / 793 / 972 | 0.8 | 43 | 58 |
| `draft:llama3.3-70b` | 3 of 10 | 3 | 0 | 0 | 1 | 0 | 7 | 847 / 898 / 1319 | 4.0 | 221 | 295 |

**Draws of the screen that failed**

- `api-rate-limiting/qwen3.8-27b-think run 1 draw 1`: truncated: the answer used its whole allowance of 2700 output tokens and not one paragraph was finished
- `teen-reading-programme/qwen3.8-27b-think run 1 draw 1`: truncated: the answer used its whole allowance of 2700 output tokens and not one paragraph was finished

Thinking tokens of the refine arms whose model thinks, call by call. Thinking is billed as output, so each call has room for it on top of its own allowance. The model decides how much to think, and may not think at all. The room and the call’s own allowance are one allowance to the model: a call that thinks little can write a longer text than its own allowance would have let it, and the last column counts those.

| Refine arm | Step | Calls | Thinking tokens: min / median / max | mean | Mean output tokens billed | Calls that did not think | Own allowance | Calls whose text alone ran past it |
|---|---|---|---|---|---|---|---|---|
| `refine:haiku-think` | draft | 3 | 1791 / 3346 / 3594 | 2910 | 4671 | 0 | 2700 | 0 |
| `refine:haiku-think` | critique | 6 | 1386 / 1990 / 3453 | 2115 | 3638 | 0 | 2000 | 0 |
| `refine:haiku-think` | rewrite | 6 | 0 / 0 / 3260 | 1048 | 3449 | 4 | 2700 | 1 |

## Stage 2: the scores

First judge: 0 of 98 scores given (2 for each answer that is judged); 0 failed, 98 not yet given; 0 answer(s) are another answer word for word and take its scores.

Second judge `sonnet-think`: 2 of 60 scores given (1 for each answer that is judged); 0 failed, 58 not yet given; 0 answer(s) are another answer word for word and take its scores.

No answer has been scored yet: the sections below appear once stage 2 has run.
