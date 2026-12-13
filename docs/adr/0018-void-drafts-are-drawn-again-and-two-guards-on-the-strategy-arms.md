# ADR-0018: Void drafts are drawn again, a merge that names its drafts is asked once more, and a failed rewrite leaves the version before it

- **Status:** accepted
- **Date:** 2026-12-13

## Context

ADR-0017 set out three trial strategies for `pnpm eval:measure` and had their prompts tuned on mechanics before the ten problems are run. Four tuning rounds on the three development problems (`evals/results/2026-12-13-strategies-tune-1` to `-4`, 136 calls, no judge) left the three arms on Haiku passing every point and the four arms that use `local-fast` failing, for three reasons that a prompt did not cure:

- **`local-fast` drafts are often void.** In the last round 4 of 9 were void after their retry (the model returns one paragraph of about 200 words and stops); in the round before, none; in November, 2 of 10. A sample arm needs two of its three drafts, so both sample arms on `local-fast` were void on one problem of three. On ten problems most of what would be measured is how often three calls leave two usable answers.
- **A merge now and then names its drafts.** "the Sliding Window Log (Drafts 1 and 2)"; "Neither draft's four-week timeline is realistic … and Draft 2's idea of bulk-importing hashes conflicts …". Two of the ten merges of `local-fast` drafts, one of them by Haiku and with the tightened prompt; none of the five merges of Haiku drafts.
- **A rewrite by `local-fast` is erratic in length.** One ran on until it was cut off at its allowance (2,021 words for 900 asked), others came in at 60 to 76 % of what they rewrote. Under ADR-0017 a cut-off rewrite became the answer, and a void one made the whole answer void although a sound draft stood behind it.

ADR-0017 rejected filtering merged answers for words like "draft", because such filters catch honest words. That objection stands and shapes the second rule below.

Decided by Hai on 2026-12-13, at the tuning stop of ADR-0017, before the ten problems are run. This record amends ADR-0017 in these three points and in its tuning limit; everything else in it stands.

## Decision

- **A void draft is drawn again.** When a draft is void after its retry, the run draws another, until it has three that are not void or eight have been drawn (`MAX_DRAWS_PER_RUN`). Every draw stays on record (`drafts/<problem>/<alias>--r<run>--d<1..8>.json`), void ones included, and every arm on a model still reads the same draws. A sample arm merges the run's first three that are not void, and two when eight draws give no third; with fewer than two the answer is void. A refine arm starts from the first that is not void, and that is the draft scored as `draft:<alias>`. An answer's cost counts every draw it looked at, and a further draw is made only while the draws so far leave something of the answer's cap. The report gives draws and void draws per model.
- **A merge that names its drafts is asked for once more**, as the swarm's write-up is for a leak (ADR-0016). `findDraftMentions` (`evals/src/draft-mentions.ts`) returns the offending sentences. It looks for phrases, not words: a draft with a number or a letter ("Draft 2"), drafts counted or told apart ("both drafts", "neither draft", "the other draft"), the drafts as a group ("the drafts disagree"), and the analysts the merger's prompt speaks of. A family of phrases whose word the problem statement itself uses is not looked for. The second request is one call: the same prompt, the sentences quoted, the first answer to build on. Of the two answers the one with fewer such sentences is kept, then the longer; a second reply that is short or unusable, or that the answer's cap does not cover, leaves the first. An answer that still names its drafts is scored like any other and flagged in the report with its sentences. No answer is edited by code.
- **A rewrite that is void or cut off does not become the answer.** The version before it stands (the starting draft, or the first rewrite), the refinement ends there, and the answer is flagged in the report. A refine answer whose only rewrite was not kept is its starting draft word for word and takes that draft's scores, as one with no rewrite does. Rewrite length is otherwise the writer's own: the report shows it, and the tuning check that a rewrite keep 80 % of its draft's words is dropped.
- **The merger's prompt file carries what its user prompt says.** `evals/prompts/merger.md` (version 3) holds, after its system prompt, two named parts: `after-drafts`, the rule against naming the drafts once more, placed after the drafts and just before the length sentence, where it is closest to the writing; and `asked-again`, the second request. Both are under the file's version and hash like the rest.
- **One more tuning round**, on `sample:haiku` and the four arms that use `local-fast`, to confirm these three mechanics work, not to show that no merge ever names its drafts. If they work the ten problems are run.
- **The gate before scoring**, restated by Hai for these arms: generation is invoked once more to mend failed answers, and stops if any remain. The three arms on Haiku keep ADR-0017's gate (at most one void answer each). For the four arms that use `local-fast` void answers no longer stop the run: they are reported per arm and problem, and the run stops only if one of those arms has more than four of its twenty answers void.

Checked before use against every answer text already under `evals/results` (251 distinct texts: the closing measurement's answers, the tuning rounds' drafts, merges and rewrites, the earlier passes): `findDraftMentions` finds the two merges known to name their drafts and nothing else.

## Consequences

- `+` The sample arms on `local-fast` are measured on merges, not on how often three calls leave two usable drafts; and `draft:local-fast` has an answer on nearly every run, so the same-run comparison has its pairs.
- `+` A merge that names its drafts gets one more chance, and one that survives is in the report with its sentences instead of being found, or not, by the judge.
- `+` A refine answer is never worse than what it started from for a mechanical reason: a rewrite that fell apart is discarded, and the report says how often.
- `−` Redrawing conditions the pool on length. `draft:local-fast` is the first draw of at least half the words asked for, which is what a caller who retries until the answer is long enough would get, not what one call gives: its void rate is reported beside it and belongs in any reading of it. `closing`'s `call:local-fast`, void on two problems, is not the same thing.
- `−` The sample and refine arms on `local-fast` cost more calls than three and one: every void draw is two calls. Calls and minutes per answer in the report count them.
- `−` The check for named drafts is a list of English phrases. It misses one worded another way ("the earlier proposals"), and it can take an honest sentence for one. A false alarm costs one more call and can leave a flag; the flagged sentences are listed so a reader can tell.
- `−` A refine arm's answer now mixes rewrites with drafts that stood because the rewrite failed. Its difference from the draft is pulled towards zero by those; the report counts them so the two can be told apart.
- `−` A provider failure on the second merge request makes the answer `failed`, to be made again by the next invocation, where the swarm keeps its first write-up (ADR-0016): a measurement can be invoked again, a run cannot.

## Alternatives considered

- **Leave void drafts as they are and report the void sample answers.** What the first plan did; with four void drafts in nine it would have made the `local-fast` sample arms a measure of the void rate.
- **Redraw without a limit.** A model that never writes enough would loop; eight draws is two and a half times what is wanted and bounds the cost.
- **Redraw inside the call arm's own guard** (more retries of one draft). It would change what `call:<alias>` is, and with it the like-for-like claim of ADR-0017: a draft is still one call with one retry, and a void one stays on record as such.
- **Strip or rewrite the sentences that name drafts in code.** Rejected as in ADR-0014 and ADR-0016: code would be writing part of the answer.
- **Make a merge that names its drafts void.** It is still the arm's answer; it is flagged instead, as a leaking write-up is.
- **Ask the merge again with its own length retry** (up to four merge calls). One request can say what was wrong; the first answer stands if the second is no answer.
- **Retry a rewrite that was cut off.** The writer has already had its allowance once on this text, and `local-fast`'s runaway rewrites repeat themselves; the version before it is a complete answer.
- **Keep the 80 % length check as a gate.** The scatter is `local-fast`'s own on plain drafts too (125 to 2,047 words for 900 asked); a prompt rule did not move it. It is reported, not enforced.
