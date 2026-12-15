# ADR-0023: A list is told where it ends, and a list cut off at its allowance keeps its first ideas

- **Status:** accepted
- **Date:** 2026-12-15

## Context

ADR-0022 has every model answer against one schema that carries no count: the number of ideas is in the prompt and checked in code, an answer with too few ideas is void and drawn again, and an answer with more keeps the first 8 or 32. Its reason for no count in the schema was that a provider may strip one, so that the arms would not be asked alike.

The first rehearsal round (`evals/results/2026-12-15-idea-pools-rehearsal-1`, the three development problems, 135 slots) found what that leaves open:

- **A local model that loses count never stops.** On `day-old-bread`, `granite4.2:30b` was asked for 32 ideas three times and wrote 94, 100 and 128, each time until its 6,400 output tokens ran out, eight minutes a draw. Nothing in the grammar its reply is decoded against says the list ends. All three draws were void, the slot was void, and with it every pool that needs that list. On the other two problems the same model stopped at 34 and at 32.
- Each of those replies held three times the ideas it was asked for, complete and in order. They were thrown away because the 95th idea was unfinished.
- Elsewhere the rule worked as written: a list of 31 was drawn again, lists of 33 and 34 were cut to 32, and an answer of 7 ideas was drawn again.

A second rehearsal round was allowed for in advance for a mechanical fault. This is one. This record amends ADR-0022 in the two points below; everything else in it stands.

## Decision

- **The schema a call is made with says where the list ends.** It has a maximum number of items, the number asked for, and no minimum. The maximum is carried as metadata of the schema: it is in the JSON schema a provider is sent and not in what a reply is checked against. A local model's grammar honours it and the model stops there. A provider that strips it (Anthropic) is asked exactly as before, and a longer list from it is cut to its first ideas in code, as before.
- **A reply cut off at its allowance keeps the ideas it finished, when they are enough.** A list that ran on past the number asked for is an answer with too many ideas whose end is missing: its first 8 or 32 complete ideas are the answer, and the record says it was cut off. With fewer complete ideas than asked it is void and drawn again, and what it finished stays on record.
- **Not for a model with room to think.** There the allowance is mostly room (ADR-0021), and running out of it is not a long list: such a reply stays void.
- Either way the answer is the first 8 or 32 ideas the model wrote, and nothing in them is edited. What a maximum changes is only that a local model no longer spends its whole allowance past the end.
- The report counts, for each model, the answers that came over the count and how many of those were cut off at their allowance.

## Consequences

- `+` A model that cannot count to 32 no longer loses its list, or eight minutes a draw.
- `+` The two parts cover each other: where a provider ignores the maximum, the first ideas are kept all the same.
- `+` Too few ideas is still the model's own doing: there is no minimum, so no model is spared a void that another is not.
- `−` The schema is no longer the same thing to every provider in effect: a local model is stopped at the count, Claude is not. The ideas kept are the same either way.
- `−` A model stopped at the count is not told it was: a list that would have run on shows no sign of it in its record, where one cut off at its allowance does.
- `−` The ideas of a cut-off reply are read out of text that is not valid JSON, by matching braces and quotes. An idea that does not parse ends the reading there.

## Alternatives considered

- **Leave it, and report the void slot.** One member's list would be missing on about one problem in three, and with it that member's third kind of pool.
- **A minimum as well as a maximum.** A local model could then never be short, where Claude can: the asymmetry ADR-0022 ruled out.
- **A smaller allowance for the list.** A runaway is void sooner, and still void.
- **Only the salvage, with no maximum.** It gives the same answers and costs eight minutes of the Mac mini for each runaway.
- **Ask the model to number its ideas.** A change of prompt for every model to help one, and no guarantee it stops.
