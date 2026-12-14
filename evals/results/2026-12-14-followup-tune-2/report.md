# Measurement: followup-tune-2

- Design: `evals/measurements/followup-tune-2.yaml` (293dbeb6)
- Arms generated: `refine:haiku-think`, `draft:local-think`, `draft:local-fast-think`, `draft:qwen3.8-27b-think`; 1 runs per problem for a sample or refine arm, one answer for a call arm and for a screen arm
  - refine:haiku-think: one call of `haiku-think` (anthropic/claude-haiku-5-5) as `call:haiku-think` makes it, critiqued by the same model and rewritten by its writer, twice at most; every call of a model that thinks is made thinking, with 8000 output tokens of room for it on top of its own allowance
  - draft:local-think: a screen arm: the first draw of `local-think` (ollama/qwen3.6:35b-a3b-q8_0) that is not void, each draw one call as `call:local-think` makes it, thinking, 3 draws at most; one answer per problem
  - draft:local-fast-think: a screen arm: the first draw of `local-fast-think` (ollama/qwen3.6:35b-mlx) that is not void, each draw one call as `call:local-fast-think` makes it, thinking, 3 draws at most; one answer per problem
  - draft:qwen3.8-27b-think: a screen arm: the first draw of `qwen3.8-27b-think` (ollama/qwen3.8:27b) that is not void, each draw one call as `call:qwen3.8-27b-think` makes it, thinking, 3 draws at most; one answer per problem
  - judge: `sonnet` (anthropic/claude-sonnet-5-5)
  - answer length sized on: `sonnet` (anthropic/claude-sonnet-5-5)
  - second judge: `opus` (anthropic/claude-opus-5-5), with 8000 output tokens of room for its thinking on top of the judge's allowance
- Derived, not generated: `rewrite1:haiku` · text of strategies, first rewrites, `draft:haiku-think` · starting drafts, `rewrite1:haiku-think` · first rewrites. A starting draft is the draw its run’s refinement began from; a first rewrite is the answer as it stood after one round of critique and rewrite
- Beside it: `closing` (`call:sonnet`, `call:haiku`, `swarm:cheap`, `swarm:dev`, `call:local-fast`), read from that measurement’s records; nothing of it was generated again, scored again by the first judge, or written to
- Beside it: `strategies` (`call:haiku-think`, `sample:haiku`, `refine:haiku`, `sample:local-fast`, `refine:local-fast`, `sample:local-fast+haiku`, `refine:local-fast+haiku`), read from that measurement’s records; nothing of it was generated again, scored again by the first judge, or written to
- Second judge: `opus`, 1 score(s) for each answer of `draft:haiku`, `refine:haiku`, `call:haiku-think`, `call:sonnet`, with the first judge’s prompt and schema. Its scores are kept apart: every figure below is the first judge’s unless its section says otherwise, and the two never share a mean
- Problems: 10; every answer asked for about 900 words with the same sentence; each answer capped at $0.0300, its drafts counted
- Scoring: each answer alone against the rubric, 2 times by the first judge, blind to the arm; nothing is judged pairwise
- Ollama: version 0.40.22, seen 2026-12-14T07:53:29.711Z
  - `local-think`: `qwen3.6:35b-a3b-q8_0`, digest `0218f872e86b`, Q8_0, 38.7 GB
  - `local-fast-think`: `qwen3.6:35b-mlx`, digest `e92a3e94bbca`, nvfp4, 23.6 GB
  - `qwen3.8-27b-think`: `qwen3.8:27b`, digest `22130167c4c2`, Q4_K_M, 17.7 GB
- Prompts: `merger.md` version 3 (c6bcfce6), `critic.md` version 1 (dd4817ec), `reviser.md` version 2 (dcd5fdc1)
- Commit: `af75678`, `a75f329` (**the answers were made on more than one commit**)
- Spent: answers $0.0349 of a $0.1000 cap; first judge $0.0000; second judge $0.0000

## Stage 1: the answers

3 of 10 answers made; 0 void, 0 failed, 7 not yet made. Void: no answer, or under half its word budget after its one retry; not scored, and left out of every mean. Failed: nothing came of the attempt for a reason outside the arm; tried again by the next invocation.

| Arm | Expected | Answered | Void | Failed | Not yet made | Cost of its own calls | Words min / median / max |
|---|---|---|---|---|---|---|---|
| `refine:haiku-think` | 10 | 3 | 0 | 0 | 7 | $0.0274 | 1172 / 1304 / 1310 |

**The draft pool.** Each draw is one call exactly as `call:<alias>` makes it, with that arm’s one retry. A draw that is void is kept on record and the run draws again, until it has 3 that are not void or 8 were drawn. Every arm that starts from a model’s drafts starts from the same ones: a sample arm merges the run’s first 3 that are not void, a refine arm rewrites the first, and that one is scored as `draft:<alias>`.

| Model | Runs | Drafts drawn | Not void | Void | Void, % of drawn | Failed | Took a second attempt | Cost | Words min / median / max | Runs that drew more than three | Runs left with fewer than three | Runs starting from draw 1 | from a later draw | with no draft | not yet known |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `haiku-think` | 10 | 3 | 3 | 0 | 0 | 0 | 0 | $0.0076 | 734 / 869 / 965 | — | — | 3 | 0 | 0 | 7 |

| Refine arm | Answers | Stopped early after critique 1 | after critique 2 | Rewrote twice | Other endings | Unchanged (the draft stands) | Started from a later draw | Rewrites made | kept | not kept: void | not kept: cut off | Rewrite length, % of what it rewrote: min / median / max |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `refine:haiku-think` | 3 | 0 | 0 | 3 | — | 0 | 0 | 6 | 6 | 0 | 0 | 110 / 120 / 146 |

A rewrite that is void (under half its word budget after its retry) or was cut off at its allowance does not become the answer: the version before it stands and the refinement ends there. How long a rewrite is beside what it rewrote is otherwise the writer’s own, and is shown, not checked.

Findings per critique, by severity. A critique with nothing blocking or major ends the refinement; minor findings are recorded and not sent to the writer.

| Refine arm | Round | Critiques | Blocking | Major | Minor | Findings per critique | Dropped over eight | Cut off, salvaged | Unreadable | Rewrites that followed |
|---|---|---|---|---|---|---|---|---|---|---|
| `refine:haiku-think` | 1 | 3 | 4 | 9 | 3 | 5.3 | 0 | 0 | 0 | 3 |
| `refine:haiku-think` | 2 | 3 | 1 | 9 | 7 | 5.7 | 0 | 0 | 0 | 3 |

**The screen.** One answer per problem for each model: the first draw that is not void, each draw the call arm’s call with its one retry, 3 draws at most. A draw is void when it is under half the words asked for after its retry, or when a model that thinks spent its whole allowance thinking and wrote no paragraph. Minutes per answer count every draw made for the model, the void ones and a model’s loading included, by the clock.

| Screen arm | Problems answered | Draws | Void | Failed | Took a second attempt | Answers from a later draw | Problems with no answer | Words min / median / max | Minutes per answer | Seconds per draw, median | Longest draw, seconds |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `draft:local-think` | 3 of 10 | 3 | 0 | 0 | 0 | 0 | 7 | 788 / 895 / 912 | 2.4 | 132 | 209 |
| `draft:local-fast-think` | 3 of 10 | 3 | 0 | 0 | 0 | 0 | 7 | 858 / 892 / 1279 | 1.5 | 90 | 106 |
| `draft:qwen3.8-27b-think` | 2 of 10 | 2 | 0 | 0 | 0 | 0 | 8 | 983 / 1029 / 1075 | 4.0 | 240 | 309 |

Thinking, call by call, for the arms whose model thinks. Thinking is billed as output, so each call has room for it on top of its own allowance. The model decides how much to think, and may not think at all. The room is for thinking: a reply whose own text, its output less its thinking, is longer than the call’s own allowance counts as cut off at that allowance. A call or a draft is then asked for once more and is void if it does it again; a rewrite is not kept, and the version before it stands. A critique is not an answer: its replies past the allowance are counted, and nothing more. The last column counts such replies, discarded attempts included.

| Arm | Step | Replies on record | Thinking tokens: min / median / max | mean | Mean output tokens billed | Replies that did not think | Own allowance | Replies whose text alone ran past it |
|---|---|---|---|---|---|---|---|---|
| `refine:haiku-think` | draft | 3 | 3122 / 3210 / 3321 | 3218 | 4831 | 0 | 2700 | 0 |
| `refine:haiku-think` | critique | 6 | 1875 / 2435 / 3899 | 2635 | 3938 | 0 | 2000 | 0 |
| `refine:haiku-think` | rewrite | 6 | 0 / 1041 / 4283 | 1697 | 3903 | 3 | 2700 | 0 |

## Stage 2: the scores

First judge: 0 of 74 scores given (2 for each answer that is judged); 0 failed, 74 not yet given; 0 answer(s) are another answer word for word and take its scores.

Second judge `opus`: 0 of 60 scores given (1 for each answer that is judged); 0 failed, 60 not yet given; 0 answer(s) are another answer word for word and take its scores.

No answer has been scored yet: the sections below appear once stage 2 has run.
