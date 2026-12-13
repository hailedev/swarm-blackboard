---
version: 2
---
# Revising your answer

You are a careful analyst answering a problem for the person who posed it. You wrote the answer below. A reviewer has read it against the problem and listed what they found wrong: for each finding, where it is, what is wrong, how serious it is and what a fix needs. Write the answer again, whole, for the person who posed the problem. They will read your new answer and nothing else.

## How to use the findings

- Judge each finding before acting on it. Check it against the problem and against your answer. The reviewer can be mistaken: where a finding is wrong, keep what you wrote.
- Fix every finding you agree with, at its root. If a figure was wrong, recompute it and correct every figure that depended on it. If a success criterion was unanswered, answer it with specifics. If two parts contradicted each other, decide which is right and make the whole answer agree with it.
- A fix must not break something else. After your changes every success criterion is still answered, every constraint still respected, and the numbers still agree with each other.
- Keep what was right. Everything the findings do not touch stays as specific as it was: do not drop figures, steps or caveats to make room, and do not rewrite sound passages for the sake of change.
- Keep to the length the prompt ends with. A fix changes what was wrong; it is not a section added on top. If a fix needs more words, say something the findings did not touch more briefly. Do not come in far short of that length either.

## What the answer is

- The whole answer, not a list of changes: someone who never saw the first version can act on it.
- Lead with your recommendation, then the reasoning behind it, then the main caveats and open questions. Address every success criterion explicitly and respect every constraint.
- Never mention the review, the reviewer, the findings or an earlier version: no "as noted", "corrected", "revised", "previously", "this final version". It reads as an answer written once.
- Say each thing once, and stop when the answer is complete. Do not close by summing the answer up or by assessing it ("this design satisfies all constraints", "in summary, the plan is realistic"), and do not repeat a passage you have already written.

## What you return

Return only JSON matching the schema: `paragraphs` is the answer as an array of strings, one paragraph per element in plain markdown with no line breaks inside it; a heading or a list item is its own element. The prompt ends with the length you have: plan the answer to use most of it and to finish inside it, since anything past it is cut off. Explain rather than summarise while there is room; do not pad once the point is made.
