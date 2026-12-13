# Measurement: strategies-tune-5

- Arms: `sample:haiku`, `sample:local-fast`, `refine:local-fast`, `sample:local-fast+haiku`, `refine:local-fast+haiku`; 1 runs per problem for a sample, refine or swarm arm, one call for a call arm
  - sample:haiku: three calls of `haiku` (anthropic/claude-haiku-5-5), each as `call:haiku` makes it, merged into one answer by the same model
  - sample:local-fast: three calls of `local-fast` (ollama/qwen3.6:35b-mlx), each as `call:local-fast` makes it, merged into one answer by the same model
  - refine:local-fast: one call of `local-fast` (ollama/qwen3.6:35b-mlx) as `call:local-fast` makes it, critiqued by the same model and rewritten by its writer, twice at most
  - sample:local-fast+haiku: three calls of `local-fast` (ollama/qwen3.6:35b-mlx), each as `call:local-fast` makes it, merged into one answer by `haiku` (anthropic/claude-haiku-5-5)
  - refine:local-fast+haiku: one call of `local-fast` (ollama/qwen3.6:35b-mlx) as `call:local-fast` makes it, critiqued by `haiku` (anthropic/claude-haiku-5-5) and rewritten by its writer, twice at most
  - judge: `sonnet` (anthropic/claude-sonnet-5-5)
  - answer length sized on: `sonnet` (anthropic/claude-sonnet-5-5)
- Derived, not asked for: `draft:haiku`, `draft:local-fast`, the starting draft of each run, scored like any answer
- Problems: 10; every answer asked for about 900 words with the same sentence; each answer capped at $0.0300, its drafts counted
- Scoring: each answer alone against the rubric, 2 times, blind to the arm; nothing is judged pairwise
- Prompts: `merger.md` version 3 (c6bcfce6), `critic.md` version 1 (dd4817ec), `reviser.md` version 2 (dcd5fdc1)
- Commit: `ef12145`
- Spent: answers $0.0253 of a $0.0800 cap ($0.0089 of it on drafts, each paid for once); scores $0.0000

## Stage 1: the answers

15 of 50 answers made; 0 void, 0 failed, 35 not yet made. Void: no answer, or under half its word budget after its one retry; not scored, and left out of every mean. Failed: nothing came of the attempt for a reason outside the arm; tried again by the next invocation.

| Arm | Expected | Answered | Void | Failed | Not yet made | Cost of its own calls | Words min / median / max |
|---|---|---|---|---|---|---|---|
| `sample:haiku` | 10 | 3 | 0 | 0 | 7 | $0.0047 | 987 / 1041 / 1179 |
| `sample:local-fast` | 10 | 3 | 0 | 0 | 7 | $0.0000 | 877 / 889 / 933 |
| `refine:local-fast` | 10 | 3 | 0 | 0 | 7 | $0.0000 | 908 / 1042 / 1110 |
| `sample:local-fast+haiku` | 10 | 3 | 0 | 0 | 7 | $0.0050 | 931 / 958 / 962 |
| `refine:local-fast+haiku` | 10 | 3 | 0 | 0 | 7 | $0.0067 | 763 / 900 / 1383 |

**The draft pool.** Each draw is one call exactly as `call:<alias>` makes it, with that arm’s one retry. A draw that is void is kept on record and the run draws again, until it has 3 that are not void or 8 were drawn. Every arm that starts from a model’s drafts starts from the same ones: a sample arm merges the run’s first 3 that are not void, a refine arm rewrites the first, and that one is scored as `draft:<alias>`.

| Model | Runs | Drafts drawn | Not void | Void | Void, % of drawn | Failed | Took a second attempt | Cost | Words min / median / max | Runs that drew more than three | Runs left with fewer than three | Runs starting from draw 1 | from a later draw | with no draft | not yet known |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `haiku` | 10 | 9 | 9 | 0 | 0 | 0 | 0 | $0.0089 | 741 / 828 / 927 | 0 | 7 | 3 | 0 | 0 | 7 |
| `local-fast` | 10 | 9 | 9 | 0 | 0 | 0 | 6 | $0.0000 | 925 / 1053 / 1779 | 0 | 7 | 3 | 0 | 0 | 7 |

| Sample arm | Answers | Draws they looked at | Void among them | Merged three | Merged two | No merge | Merge asked again for length | Merge cut off | Asked again for naming its drafts | Second answer kept | Still names them (flagged) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `sample:haiku` | 3 | 9 | 0 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `sample:local-fast` | 3 | 9 | 0 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `sample:local-fast+haiku` | 3 | 9 | 0 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

A merge whose answer names the drafts it was made from (“Draft 2”, “both drafts”, “the analysts”: phrases, not the word alone) is asked for once more, with the sentences quoted and the first answer to build on, as the swarm’s write-up is for a leak. Of the two the one with fewer such sentences is kept, then the longer; no answer is edited. One that still names them is scored like any other and listed here.

| Refine arm | Answers | Stopped early after critique 1 | after critique 2 | Rewrote twice | Other endings | Unchanged (the draft stands) | Started from a later draw | Rewrites made | kept | not kept: void | not kept: cut off | Rewrite length, % of what it rewrote: min / median / max |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `refine:local-fast` | 3 | 0 | 0 | 3 | — | 0 | 0 | 6 | 6 | 0 | 0 | 82 / 102 / 109 |
| `refine:local-fast+haiku` | 3 | 0 | 0 | 3 | — | 0 | 0 | 6 | 6 | 0 | 0 | 69 / 98 / 128 |

A rewrite that is void (under half its word budget after its retry) or was cut off at its allowance does not become the answer: the version before it stands and the refinement ends there. How long a rewrite is beside what it rewrote is otherwise the writer’s own, and is shown, not checked.

Findings per critique, by severity. A critique with nothing blocking or major ends the refinement; minor findings are recorded and not sent to the writer.

| Refine arm | Round | Critiques | Blocking | Major | Minor | Findings per critique | Dropped over eight | Cut off, salvaged | Unreadable | Rewrites that followed |
|---|---|---|---|---|---|---|---|---|---|---|
| `refine:local-fast` | 1 | 3 | 3 | 8 | 4 | 5.0 | 0 | 0 | 0 | 3 |
| `refine:local-fast` | 2 | 3 | 3 | 6 | 5 | 4.7 | 0 | 0 | 0 | 3 |
| `refine:local-fast+haiku` | 1 | 3 | 3 | 11 | 6 | 6.7 | 0 | 0 | 0 | 3 |
| `refine:local-fast+haiku` | 2 | 3 | 3 | 10 | 9 | 7.3 | 0 | 0 | 0 | 3 |

**Answers that took more than one invocation**

- `api-rate-limiting/sample-haiku--r1`: 2 tries

## Stage 2: the scores

0 of 42 scores given (2 for each answer that is judged, the starting drafts included); 0 failed, 42 not yet given. 0 refine answer(s) are their starting draft word for word: they take that draft’s scores and were not judged again.

No answer has been scored yet: the sections below appear once stage 2 has run.
