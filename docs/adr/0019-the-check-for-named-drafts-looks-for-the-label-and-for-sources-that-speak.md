# ADR-0019: The check for a merge that names its drafts looks for the label and for sources that speak, and spares words the drafts themselves use

- **Status:** accepted
- **Date:** 2026-12-13

## Context

ADR-0018 has a merge that names its drafts asked for once more, and described what `findDraftMentions` looks for: a draft with a number, drafts counted or told apart, the drafts as a group, and "the analysts" of the merger's prompt, with a family of phrases left alone when the problem statement uses its word. Checked against the 251 answer texts then on disk it found the two merges known to name their drafts and nothing else, and tuning round 5 gave it no occasion to act.

The first generation of the `strategies` measurement (commit `49769e3`, 2026-12-13) was the first time it acted on real merges, and it was watched for that. In its first ten merges, Haiku merging Haiku drafts on each of the ten problems, it asked twice and was wrong twice:

- `teen-reading-programme`: "… scored by a volunteer panel …, comparing a week-two draft with the final product." The teenagers' own drafts; "two" is the tail of "week-two". The model returned the same answer, and the first stood with a flag it did not deserve.
- `onboarding-dropoff`: "Week one is data work done by the analyst and one engineer." The plan's own analyst. The second answer was as long as the first and was kept, so a false alarm replaced an answer.

None of the ten merges named a draft. Both real cases from the tuning rounds carry the label the merger's prompt gives its drafts ("(Drafts 1 and 2)", "Draft 2's idea"); neither false alarm does. The generation was stopped by me seven minutes in, at 20 answers and 30 drafts ($0.0735), before any arm on `local-fast` had run. A measurement is made from one commit and one set of rules, so it is started again from nothing; the stopped attempt's records are set aside and are not part of the measurement.

This record amends ADR-0018 in what the check looks for. Everything else in it stands: one second request, the sentences quoted, the answer with fewer such sentences kept, no answer edited, what remains flagged.

## Decision

- **The label is always looked for**: "Draft 2", "(Drafts 1 and 3)", "draft B", unless the problem statement itself speaks of drafts.
- **The other phrases are narrow.** Drafts told apart as sources: "neither draft", "both drafts", "all three drafts", "one of the drafts", "the two drafts", "the other draft". A draft or the drafts with a verb of saying or a possessive: "the drafts disagree", "the drafts' timelines", "the second draft proposes", "the first draft's figure". Analysts only as speakers or told apart: "the analysts agree", "one analyst proposes", "both of the analysts". A count or an ordinal is matched only as a word of its own.
- **No longer looked for**: a bare "the drafts", "each draft", "one draft", "two drafts", "some drafts", "the first draft was …", and "the analyst", "an analyst", "the analysts" without a verb of saying. These are how a plan speaks of its own drafts and its own staff.
- **A word the merged drafts themselves use is honest for their merge.** Where one of the drafts that went into a merge speaks of drafts or drafting, or of analysts, only the label is looked for in that merge, as ADR-0018 already has it for a word of the problem statement (there the label too is left alone).

Checked against every answer text now under `evals/results` and in the stopped attempt (340 distinct texts, with no problem statement and no drafts given, so nothing is exempt): it finds the two merges known to name their drafts and nothing else.

## Consequences

- `+` The two false alarms seen are gone, and with them the class they stand for: a plan that has drafts or analysts of its own.
- `+` A merge on a problem whose answers are about writing is no longer asked again for speaking of its subject.
- `−` Recall is lower. A merge that says "the drafts take different views" or "one draft goes further" without a label or a verb on the list is not found; nor is "both drafts recommend …" in a merge whose drafts cite, say, an IETF draft. Such an answer is scored as it stands, which is what happened before there was a check.
- `−` The list was shaped on a handful of cases: two real leaks and two false alarms. It is a guard against the leak seen so far, not a measure of how often merges leak; the report's count of merges asked again is a count of what this list finds.
- `−` The first attempt cost $0.0735 and seven minutes that produce no result. The generation cap of $1.50 is counted from the measurement's own records, so that sum is outside it; it is in the month's ledger and is reported with the measurement.

## Alternatives considered

- **Let the run finish and list the false flags.** ADR-0018 allows a flag an honest sentence did not deserve. It does not allow for what the second case did: a false alarm that replaces an answer changes what is measured, on the problems where it is likeliest.
- **Only stop a hyphenated numeral from matching.** It answers the first case and not the second, nor the next plan that has "each draft" read aloud.
- **Look for the label alone.** Both real cases carry it; but "Neither draft's timeline is realistic" without a "Draft 2" beside it is as plain a leak, and costs nothing to keep.
- **Drop the analysts.** No leak seen so far names them. Kept in the narrow form because the merger's own prompt uses the word for the drafts' writers.
- **Keep the stopped attempt's thinking answers and drafts, which the check never touched, and redo only its merges.** The measurement would hold answers from two commits; starting again costs seven cents.
- **Ask a model whether the answer names its drafts.** A paid call per merge to check one kind of sentence, rejected in ADR-0016 for the same reason.
