# ADR-0021: Claude Opus 5.5 is the second judge, a screen arm draws three times at most and a thinking run-out is void, and thinking room is for thinking

- **Status:** accepted
- **Date:** 2026-12-14

## Context

ADR-0020 set out the `followup` measurement and had its mechanics rehearsed on the three development problems before the ten are run (`evals/results/2026-12-13-followup-tune-1`, $0.12, no first-judge call). The rehearsal found three things the design had wrong:

- **The second judge did not think.** `sonnet-think` asks Claude Sonnet 5.5 for adaptive thinking, and with adaptive thinking the model decides. On the judging prompt it decided not to, on both answers it was given: 0 thinking tokens, $0.016 and $0.018, the cost of a first-judge call. As designed, question 4 would have compared the first judge with the first judge made again. (That is not nothing: on one answer it gave 57.1 where the first judge gave 66.7 twice. But it is not a more careful judge.)
- **`qwen3.8-27b-think` spent its whole allowance thinking on two draws of three.** The one that answered took 514 seconds and 10,652 of its 10,892 tokens. The two that did not were recorded as failed, because a reply that uses its whole allowance without finishing a paragraph is a failure for a model that does not think. A failed draw is tried again by the next invocation and trips the gate before scoring; this one would fail again.
- **A reply that does not think can write into the thinking room.** The room (8,000 output tokens) and the call's own allowance are one allowance to the model. Four of six `refine:haiku-think` rewrites did not think at all, one of them wrote more text than its own 2,700 tokens allow, and the arm's answers came to 1,226 to 1,469 words for 900 asked, where `refine:haiku` wrote 991 to 1,319. A rewrite of that length by a model that does not think would have been cut off at its allowance and not kept (ADR-0018).

Decided by Hai on 2026-12-14, at the rehearsal stop of ADR-0020, before the ten problems are run. This record amends ADR-0020 in these points; everything else in it stands.

## Decision

### The second judge is Claude Opus 5.5

- `opus` is a roster alias for `claude-opus-5-5`, `think: true`. Opus 5.5 always thinks: the API refuses a request that turns its thinking off, so the alias has no thinking-off form and needs no new roster field. No role runs on it.
- It takes the place of `sonnet-think` in the design, with nothing else changed: the first judge's system prompt, prompt and schema, 8,000 output tokens of room on top of the judge's 4,096, one score per answer, the same four arms, its scores in a folder of their own (`scores-opus/`). **`sonnet-think` is not run as a judge.**
- Its stage cap is $5.00, where ADR-0020 had $4.00. One call at its whole allowance is 12,096 output tokens at $20 a million, $0.24, plus the prompt.
- The report says how many of its calls thought at all and gives their thinking tokens (lowest, median, highest, mean).
- Its price was checked on the pricing page on 2026-12-14: $4 in and $20 out per million tokens, $5 for a five-minute cache write, $0.20 for a cache read. The table already had those figures. The same page has Sonnet 5.5's cache read at $0.10, where the table had $0.20 since it was written; that is corrected with the table's date, and the ledger had overstated Sonnet's cache reads by about six cents in all.
- A judge call has 290 seconds, just under the five minutes after which Node's `fetch` drops a reply that is not streamed.
- An effort setting on a roster alias, which would be the way to make a Sonnet judge think, waits for the build that follows these results.

### The screen

- **A draw of a local model that thinks and spends its whole allowance before finishing a paragraph is void**, not failed: it is the model's doing, not a failure outside it. The run then draws again, as for any void draw. It is not asked a second time inside the draw: the next draw is the second chance. For a model that does not think, the same reply is still a failure, as it always was.
- **A screen arm draws three times at most for its one answer on a problem** (`screenDraws` in the design file, kept per arm in the manifest), where the pool's own limit is eight. A problem whose three draws are all void has a void answer for that arm.
- **`qwen3.8-27b-think` is not in the screen.** Its alias stays in the roster.

### Thinking room is for thinking

- **A reply of a model that thinks whose own text, its output tokens less its thinking tokens, is longer than the answer's allowance counts as cut off at that allowance.** It then meets what a cut-off reply already meets:
  - a rewrite is not kept, the version before it stands and the refinement ends there (`rewrite_cut_off`, ADR-0018), with no second request;
  - a call, a draft or a merge is asked for once more, and is void if it does it again, as a thinking call that runs out of its room is (ADR-0017).
- A critique is not an answer: one whose text is longer than its 2,000 tokens is counted and otherwise left alone, and its findings are kept.
- The report counts, for each step of each arm that thinks, the replies whose text ran past the allowance (discarded attempts included) beside the replies that did not think at all.
- The rule can only be applied where the provider says how much of the output was thinking. Anthropic does. Ollama reports thinking and text as one count, so for a local model that thinks the rule cannot be applied; the two local arms that think in the screen wrote 641 to 1,089 words in the rehearsal, far under what 2,700 tokens of text hold.
- `refine:haiku-think` is otherwise as ADR-0020 has it.

### How it is run

One more rehearsal round confirms these three, and the ten problems follow without a further stop unless something new breaks. The gate before scoring is ADR-0020's. A judge call is made only at its whole allowance, and for Opus that is $0.27, more than the $0.13 the rehearsal has left: so the second judge is confirmed in the rehearsal by scripted tests and a dry run, and its first real call is the first call of its own stage, read before the stage goes on.

## Consequences

- `+` Question 4 has a judge that is a different and stronger model and always thinks, in place of the first judge's model with a switch it did not use.
- `+` A local model that thinks cannot stop the run by thinking: its run-out is a void draw, counted in the screen table.
- `+` The screen's worst case is bounded: three draws a problem, each a call and its one retry.
- `+` An answer of a thinking arm is held to the same length of text as every other arm's. What `refine:haiku-think` adds over its draft is then thinking and refining, not length.
- `−` Opus costs twice Sonnet a token, and how much it thinks on this prompt is not known before its first call. If a call averages over about $0.079, the $5.00 cap does not cover all sixty.
- `−` The second judge now differs from the first in two ways at once, the model and the thinking. A difference between the judges cannot be put down to thinking alone.
- `−` A refused judge call is a failed score. There is no fallback model: a score given by another model would not be this judge's.
- `−` Three draws leave a model that voids often with void answers: one that voids half its draws loses about one problem in eight. For a screen that is information, not a loss.
- `−` A thinking rewrite that is cut off for its text costs its call and changes nothing, and a thinking call or draft that does it twice is void. `refine:haiku-think`'s gain over its draft is pulled towards zero by the first, as ADR-0018 says of any rewrite that is not kept; the report counts them.
- `−` The text rule is not applied to local models that think, because their server does not report thinking apart.
- `−` The rehearsal's first round was made under ADR-0020's rules and stays as its own record; nothing of it is in the measurement.

## Alternatives considered

- **Run `sonnet-think` as specified and report how many calls thought.** It would have answered a different question (how far a second pass of the same judge moves) at the price of the one asked.
- **Give the Sonnet judge an effort setting or a thinking budget.** A budget is refused by Sonnet 5.5; an effort setting needs a new field on a roster alias, in `packages/core`. Not for a rehearsal fix: it waits for the next build.
- **Keep `qwen3.8-27b-think` under the void rule.** Two draws of three run out at about nine minutes each: three to five hours of the Mac mini for one arm that, as configured, is not a writer the app could use.
- **Ask a local thinking draw once more inside the draw**, as the thinking call is. Each such attempt is nine minutes; the redraw is the second chance.
- **Leave the eight-draw limit for the screen.** With a slow model that voids, eight draws of two calls each is over an hour a problem.
- **Keep an over-long thinking rewrite and report its length.** That is what ADR-0020 did; the length is then part of what is measured against an arm that could not have written it.
- **Shrink the room** so text cannot spill into it. The room is what lets the model think; the count of thinking tokens already says which part of the output was text.
- **Ask an over-long rewrite again.** ADR-0018 rejected retrying a cut-off rewrite: the version before it is a complete answer.
- **Estimate a local model's text tokens from its words.** A guess standing in for a count, deciding whether an answer is kept.
