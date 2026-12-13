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
- Spent: answers $0.2872 of a $1.5000 cap ($0.0557 of it on drafts, each paid for once); scores $0.0000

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

0 of 340 scores given (2 for each answer that is judged, the starting drafts included); 0 failed, 340 not yet given. 0 refine answer(s) are their starting draft word for word: they take that draft’s scores and were not judged again.

No answer has been scored yet: the sections below appear once stage 2 has run.
