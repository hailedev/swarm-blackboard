# Measurement: strategies-tune-4

- Arms: `sample:local-fast`, `refine:local-fast`, `sample:local-fast+haiku`, `refine:local-fast+haiku`; 1 runs per problem for a sample, refine or swarm arm, one call for a call arm
  - sample:local-fast: three calls of `local-fast` (ollama/qwen3.6:35b-mlx), each as `call:local-fast` makes it, merged into one answer by the same model
  - refine:local-fast: one call of `local-fast` (ollama/qwen3.6:35b-mlx) as `call:local-fast` makes it, critiqued by the same model and rewritten by its writer, twice at most
  - sample:local-fast+haiku: three calls of `local-fast` (ollama/qwen3.6:35b-mlx), each as `call:local-fast` makes it, merged into one answer by `haiku` (anthropic/claude-haiku-5-5)
  - refine:local-fast+haiku: one call of `local-fast` (ollama/qwen3.6:35b-mlx) as `call:local-fast` makes it, critiqued by `haiku` (anthropic/claude-haiku-5-5) and rewritten by its writer, twice at most
  - judge: `sonnet` (anthropic/claude-sonnet-5-5)
  - answer length sized on: `sonnet` (anthropic/claude-sonnet-5-5)
- Derived, not asked for: `draft:local-fast`, the starting draft of each run, scored like any answer
- Problems: 10; every answer asked for about 900 words with the same sentence; each answer capped at $0.0300, its drafts counted
- Scoring: each answer alone against the rubric, 2 times, blind to the arm; nothing is judged pairwise
- Prompts: `merger.md` version 2 (9cd1dcf1), `critic.md` version 1 (dd4817ec), `reviser.md` version 2 (dcd5fdc1)
- Commit: `0f81f7e`
- Spent: answers $0.0089 of a $0.0600 cap ($0.0000 of it on drafts, each paid for once); scores $0.0000

## Stage 1: the answers

10 of 40 answers made; 2 void, 0 failed, 28 not yet made. Void: no answer, or under half its word budget after its one retry; not scored, and left out of every mean. Failed: nothing came of the attempt for a reason outside the arm; tried again by the next invocation.

| Arm | Expected | Answered | Void | Failed | Not yet made | Cost of its own calls | Words min / median / max |
|---|---|---|---|---|---|---|---|
| `sample:local-fast` | 10 | 2 | 1 | 0 | 7 | $0.0000 | 1026 / 1032 / 1038 |
| `refine:local-fast` | 10 | 3 | 0 | 0 | 7 | $0.0000 | 1045 / 1096 / 1711 |
| `sample:local-fast+haiku` | 10 | 2 | 1 | 0 | 7 | $0.0028 | 855 / 900 / 945 |
| `refine:local-fast+haiku` | 10 | 3 | 0 | 0 | 7 | $0.0061 | 775 / 801 / 1095 |

**The draft pool.** Each draft is one call exactly as `call:<alias>` makes it, three to a run; every arm that starts from a model’s drafts starts from the same ones. A run’s starting draft is its first that is not void: the draft a refine arm rewrites, and the one scored as `draft:<alias>`.

| Model | Runs | Drafts answered | Void | Failed | Took a second attempt | Cost | Words min / median / max | Runs starting from draft 1 | from draft 2 | from draft 3 | with no draft | not yet known |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `local-fast` | 10 | 5 | 4 | 0 | 5 | $0.0000 | 799 / 1062 / 1436 | 1 | 2 | 0 | 0 | 7 |

| Sample arm | Answers | Void drafts among theirs | Merged three | Merged two | No merge | Merge asked again | Merge cut off |
|---|---|---|---|---|---|---|---|
| `sample:local-fast` | 3 | 4 | 0 | 2 | 1 | 0 | 0 |
| `sample:local-fast+haiku` | 3 | 4 | 0 | 2 | 1 | 0 | 0 |

| Refine arm | Answers | Stopped early after critique 1 | after critique 2 | Rewrote twice | Other endings | Unchanged (the draft stands) | Started from a later draft | Rewrites | Rewrite length, % of what it rewrote: min / median / max | Rewrites cut off |
|---|---|---|---|---|---|---|---|---|---|---|
| `refine:local-fast` | 3 | 0 | 0 | 3 | — | 0 | 2 | 6 | 76 / 102 / 157 | 0 |
| `refine:local-fast+haiku` | 3 | 0 | 0 | 3 | — | 0 | 2 | 6 | 68 / 88 / 111 | 0 |

Findings per critique, by severity. A critique with nothing blocking or major ends the refinement; minor findings are recorded and not sent to the writer.

| Refine arm | Round | Critiques | Blocking | Major | Minor | Findings per critique | Dropped over eight | Cut off, salvaged | Unreadable | Rewrites that followed |
|---|---|---|---|---|---|---|---|---|---|---|
| `refine:local-fast` | 1 | 3 | 6 | 6 | 2 | 4.7 | 0 | 0 | 0 | 3 |
| `refine:local-fast` | 2 | 3 | 5 | 6 | 5 | 5.3 | 0 | 0 | 0 | 3 |
| `refine:local-fast+haiku` | 1 | 3 | 5 | 8 | 5 | 6.0 | 0 | 0 | 0 | 3 |
| `refine:local-fast+haiku` | 2 | 3 | 6 | 9 | 7 | 7.3 | 0 | 0 | 0 | 3 |

**Void answers**

- `api-rate-limiting/sample-local-fast--r1`: 1 of 3 drafts are not void: nothing to merge
- `api-rate-limiting/sample-local-fast_haiku--r1`: 1 of 3 drafts are not void: nothing to merge

## Stage 2: the scores

0 of 26 scores given (2 for each answer that is judged, the starting drafts included); 0 failed, 26 not yet given. 0 refine answer(s) are their starting draft word for word: they take that draft’s scores and were not judged again.

No answer has been scored yet: the sections below appear once stage 2 has run.
