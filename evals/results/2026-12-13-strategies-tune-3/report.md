# Measurement: strategies-tune-3

- Arms: `sample:haiku`, `refine:haiku`; 1 runs per problem for a sample, refine or swarm arm, one call for a call arm
  - sample:haiku: three calls of `haiku` (anthropic/claude-haiku-5-5), each as `call:haiku` makes it, merged into one answer by the same model
  - refine:haiku: one call of `haiku` (anthropic/claude-haiku-5-5) as `call:haiku` makes it, critiqued by the same model and rewritten by its writer, twice at most
  - judge: `sonnet` (anthropic/claude-sonnet-5-5)
  - answer length sized on: `sonnet` (anthropic/claude-sonnet-5-5)
- Derived, not asked for: `draft:haiku`, the starting draft of each run, scored like any answer
- Problems: 10; every answer asked for about 900 words with the same sentence; each answer capped at $0.0300, its drafts counted
- Scoring: each answer alone against the rubric, 2 times, blind to the arm; nothing is judged pairwise
- Prompts: `merger.md` version 2 (9cd1dcf1), `critic.md` version 1 (dd4817ec), `reviser.md` version 2 (dcd5fdc1)
- Commit: `0f81f7e`
- Spent: answers $0.0269 of a $0.0600 cap ($0.0075 of it on drafts, each paid for once); scores $0.0000

## Stage 1: the answers

5 of 20 answers made; 0 void, 1 failed, 14 not yet made. Void: no answer, or under half its word budget after its one retry; not scored, and left out of every mean. Failed: nothing came of the attempt for a reason outside the arm; tried again by the next invocation.

| Arm | Expected | Answered | Void | Failed | Not yet made | Cost of its own calls | Words min / median / max |
|---|---|---|---|---|---|---|---|
| `sample:haiku` | 10 | 2 | 0 | 1 | 7 | $0.0033 | 1039 / 1068 / 1096 |
| `refine:haiku` | 10 | 3 | 0 | 0 | 7 | $0.0161 | 852 / 1035 / 1137 |

**The draft pool.** Each draft is one call exactly as `call:<alias>` makes it, three to a run; every arm that starts from a model’s drafts starts from the same ones. A run’s starting draft is its first that is not void: the draft a refine arm rewrites, and the one scored as `draft:<alias>`.

| Model | Runs | Drafts answered | Void | Failed | Took a second attempt | Cost | Words min / median / max | Runs starting from draft 1 | from draft 2 | from draft 3 | with no draft | not yet known |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `haiku` | 10 | 7 | 0 | 1 | 0 | $0.0075 | 688 / 878 / 964 | 3 | 0 | 0 | 0 | 7 |

| Sample arm | Answers | Void drafts among theirs | Merged three | Merged two | No merge | Merge asked again | Merge cut off |
|---|---|---|---|---|---|---|---|
| `sample:haiku` | 2 | 0 | 2 | 0 | 0 | 0 | 0 |

| Refine arm | Answers | Stopped early after critique 1 | after critique 2 | Rewrote twice | Other endings | Unchanged (the draft stands) | Started from a later draft | Rewrites | Rewrite length, % of what it rewrote: min / median / max | Rewrites cut off |
|---|---|---|---|---|---|---|---|---|---|---|
| `refine:haiku` | 3 | 0 | 0 | 3 | — | 0 | 0 | 6 | 104 / 111 / 113 | 0 |

Findings per critique, by severity. A critique with nothing blocking or major ends the refinement; minor findings are recorded and not sent to the writer.

| Refine arm | Round | Critiques | Blocking | Major | Minor | Findings per critique | Dropped over eight | Cut off, salvaged | Unreadable | Rewrites that followed |
|---|---|---|---|---|---|---|---|---|---|---|
| `refine:haiku` | 1 | 3 | 2 | 10 | 10 | 7.3 | 0 | 1 | 0 | 3 |
| `refine:haiku` | 2 | 3 | 2 | 6 | 10 | 6.0 | 0 | 1 | 0 | 3 |

**Failed answers**

- `api-rate-limiting/sample-haiku--r1`: draft 2: the model's answer failed the schema: paragraphs.1: Too small: expected string to have >=1 characters; paragraphs.3: Too small: expected string to have >=1 characters; paragraphs.5: Too small: expected string to have >=1 characters; paragraphs.7: Too small: expected string to have >=1 characters; paragraphs.9: Too small: expected string to have >=1 characters; paragraphs.11: Too small: expected string to have >=1 characters (1 tries)

## Stage 2: the scores

0 of 16 scores given (2 for each answer that is judged, the starting drafts included); 0 failed, 16 not yet given. 0 refine answer(s) are their starting draft word for word: they take that draft’s scores and were not judged again.

No answer has been scored yet: the sections below appear once stage 2 has run.
