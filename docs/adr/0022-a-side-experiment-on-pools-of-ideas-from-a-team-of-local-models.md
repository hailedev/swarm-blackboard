# ADR-0022: A side experiment on pools of ideas: four local models as a team against the best of them alone

- **Status:** accepted
- **Date:** 2026-12-15

## Context

The three measurements of Phase 5 (ADR-0012, ADR-0017, ADR-0020) scored whole answers of about 900 words against a rubric. On that yardstick no local model on the Mac mini was told apart from another, and all of them sat 19 to 38 points under one Haiku call.

Hai asked on 2026-12-15 for a first test of a different and larger question: whether several local models of similar strength, from different developers, can do together what none does alone, and how that compares with commercial models. The first test is narrow on purpose. **Does a team of four different local models produce a greater variety of good ideas than its best member working alone with the same budget?** Only the pool of ideas is measured. Choosing among ideas, and any fine-tuning, come later and only if the pool wins.

It is a side experiment. It lives in `evals/`; nothing in `packages/core`, the controller or the UI changes for it, it is no phase's definition of done, and nothing of `closing`, `strategies` or `followup` is read, written or scored again. His caps are $0.50 to rehearse, $3.00 to generate and $6.00 to score.

Two things found while planning shaped the decision:

- **The harness has never set a temperature.** Every model has run at what it ships with. Three of the four team models ship at 1.0, which is also what Claude runs at when it thinks; `mistral-small3.2:24b` ships at 0.15, at which four "independent" answers to one prompt would be near copies.
- **Most mid-size local models of late 2026 either always reason or are mixture-of-experts models with 3 to 5 billion active parameters.** Hai's rule is that the local models do not think.

## Decision

### The team, the yardsticks and the embedding model

Four models from four developers, the default Q4 builds of the Ollama library as read on 2026-12-15, dense, run one at a time, thinking off:

| Developer | Tag | Size | Download |
| --------- | ---------------------- | ----- | ----------- |
| Alibaba | `qwen3.8:27b` | 27.3B | 17.7 GB |
| Google | `gemma4:31b` | 30.7B | 19 to 20 GB |
| Mistral | `mistral-small3.2:24b` | 24B | 15 GB |
| IBM | `granite4.2:30b` | 30B | 18 GB |

- **All four sample at temperature 1.0**; every other sampling setting is the model's own and is recorded. This needs one optional `temperature` on the Ollama adapter in `packages/providers`, which the app never sets.
- **Yardsticks:** `haiku-think` makes everything a member makes; `sonnet-think` the plain answers and the list.
- **Embedding model:** `mxbai-embed-large` (mixedbread.ai, 335M), whose developer has no model in the team, among the yardsticks or as rater. The call is in `packages/providers` and traced like any model call (rule 6).
- A model has to pass a mechanical check on the development problems: every slot filled within three draws, about one draw in ten void at most, every list of 32 holding 32, and no thinking when told not to think.

### Ten new problems

`evals/idea-problems/`, two per field (product, engineering, science, community, the arts), each a situation with stated limits, many possible good answers and none a matter of fact. A problem is its statement: there is no rubric. Three are the development set (`day-old-bread`, `camera-trap-archive`, `choir-anniversary`), on which the mechanics are rehearsed and the threshold below is set; the other seven are held out until the measurement, and cover all five fields.

### What each model makes

For every problem, nine answers: four independent answers of 8 ideas to the plain prompt; four answers of 8 ideas, one under each of four briefs (a pragmatist, a contrarian, an outsider borrowing from another field, a long view); and one list of 32 ideas in a single call.

- An idea is a title of at most ten words and one or two sentences.
- The schema is the same for every model and carries no count, since a provider may strip one; the count is in the prompt and checked in code.
- The allowance is 200 output tokens an idea: 1,600 for 8 and 6,400 for 32, so four calls and one have the same room. A model that thinks has 8,000 tokens of room on top, and ADR-0021's rule that the room is for thinking.
- **An answer with too few ideas is void and its slot is drawn again**, three draws at most, every draw on record. A reply that fails the schema or is cut off is void in the same way: it is the model's doing. An answer with more ideas than asked keeps the first 8 or 32. A provider failure is a failed draw, tried again by the next invocation.
- The prompts are files in `evals/prompts/ideas/`, each with a version pinned to its hash by a test: the generator's system prompt, the four briefs, the rater and the pair judge. A brief is the only difference between a plain and a briefed call.

### The pools compared, each of 32 ideas

- **A member alone:** its four plain answers; its four briefed answers; its list of 32.
- **The plain team:** plain answer _j_ of each of the four models. Four pools a problem.
- **The team:** one briefed answer from each model, each under a different brief: model _i_ under brief (_i_ + _j_) mod 4. Four pools a problem, a Latin square, so every model meets every brief.

Nothing is generated for the team pools. Every plain answer is in exactly one plain team pool and every briefed answer in exactly one team pool, so a team arm and the mean of its members' pools are made of the same answers, grouped another way. A team arm's figure on a problem is the mean of its four pools.

### Measures

- **Rating.** Claude Opus 5.5 rates every idea once, from 0 to 3, on whether it fits the problem, is worth doing and could be done. All of a problem's ideas are shuffled by a fixed seed into batches of about 64 that mix every arm and show none. A text that occurs twice in a problem is rated once. Ratings come without reasons. Opus has 4,000 output tokens of room for its thinking on top of 1,200.
- **The same idea.** Ideas are embedded as "title. description" and compared by cosine distance. Within a pool they are grouped by complete linkage at a threshold: every two ideas of a group are within it.
- **The threshold** is set on the development problems and then left alone: Opus judges 120 pairs `same` or `different` (40 a problem, spread by rank over the problem's 4,000 closest pairs), and the threshold is the distance that best separates the two. It is written into the measurement's design file before the ten problems are generated.
- **Headline: distinct good ideas in a pool**, the groups holding an idea of that pool rated 2 or more. Beside it: distinct ideas, the mean distance between a pool's ideas, the mean rating, and the good ideas no other member's pool on that problem holds.

### The verdict, set in advance

For each member and each kind of pool, the mean of distinct good ideas over the ten problems. A member's best kind is its highest; the best member is the one whose best kind is highest. **The team beats its best member if the team's pools hold more distinct good ideas than that pool, paired by problem, by more than two standard errors over the ten problems.** A difference inside two standard errors is called not established, whichever way it points.

The report gives the same against every member and kind, the two-by-two of one model or four against one prompt or four briefs, the yardsticks beside, all ten problems and the seven apart; for each problem the good ideas only the team had; and a file per problem with three unlabelled sets of ideas (the team's, the best member's, `haiku-think`'s) for Hai to rank blind.

### A command of its own

`pnpm eval:ideas <generate|embed|pairs|rate|report>`, made from a design file (`evals/measurements/idea-pools.yaml`). It is not `pnpm eval:measure`, whose arms are answers of 900 words scored against a rubric. It reuses that harness's wiring: the roster, traced models, the month's ledger, stage caps counted from the records across invocations, a call made only at its whole allowance, the record of the Ollama server's version and digests, and `--fake`.

### How it is run

Scripted tests and a `--fake` run; one rehearsal on the development problems, a second if needed; then a stop, to show Hai each model's check, the threshold, the measured time and cost. No Sonnet call is rehearsed: one at its whole allowance reserves up to $0.15 of the rehearsal's $0.50. The ten problems are generated, and scored, only on his word.

## Consequences

- `+` The question is answered on pools made of the same answers: what the team adds is how answers from four models overlap, not extra calls.
- `+` The verdict, the best member's definition and the threshold are fixed before any result on the seven held-out problems exists.
- `+` The harness can now embed text and hold a local model to a temperature, both behind `packages/providers`.
- `−` **The best member is picked on the same data it is then compared on.** The highest of twelve means is partly luck, which favours the member and counts against the team.
- `−` One rater, each idea rated once, without reasons: the rater's own consistency is not measured.
- `−` "The same idea" is an embedding distance with one threshold. Its agreement with Opus on the sampled pairs is reported; it is a proxy all the same, and the report repeats the headline at a threshold 15 % lower and higher.
- `−` A team pool and a member's briefed pool share a quarter of their ideas, so the two sides of the verdict are not independent.
- `−` Ten problems, and a two-standard-error line where the usual bar for ten is about 2.3.
- `−` Mistral's model is moved off the temperature it ships with, and is a year older than the other three.
- `−` `agents.yaml` holds three more aliases no profile uses, and `evals/` more code that is not the product.
- `−` Scoring is tight against its cap: about $3.30 with no thinking at all, and $1.70 more for every 1,000 tokens Opus thinks per batch.

## Alternatives considered

- **Make it arms of `pnpm eval:measure`.** That harness sizes, guards and scores an answer by its words and its rubric; an idea list has neither.
- **Leave every model at the temperature it ships with.** No provider change, but Mistral's plain pool would measure a setting, not a model.
- **`gpt-oss:20b` or `lfm2.5:24b` as a member.** Both always reason. **`nemotron-3-nano:30b`, `glm-4.7-flash`, `gemma4:26b`:** mixture-of-experts models with 3 to 4B active parameters, not of the others' size in use. **`muse-glimmer:30b` (Meta):** its page does not say thinking can be turned off; it is a reserve.
- **Group ideas across a whole problem, not within a pool.** A pool's count would then move with what other arms wrote. Within a pool it depends on the pool alone; what is shared between pools is read from distances directly.
- **Single linkage.** It chains: two ideas far apart are joined through a third.
- **Have Opus say which ideas are the same.** Tens of thousands of pairs a problem; the embedding does it for nothing, and Opus checks a sample.
- **A reason with every rating.** About $2.70 more, on a cap already tight.
- **Enforce the count in the schema.** Ollama's grammar would honour it and Anthropic would not: the arms would not be asked alike.
- **Keep the rehearsal's answers for the development problems.** A measurement is made from one commit and one set of rules (ADR-0017).
- **A dependency for embeddings or clustering.** One HTTP call and forty lines of arithmetic.
