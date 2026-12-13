# ADR-0020: A follow-up measurement made from a design file: thinking with refining, a thinking Sonnet call, the first rewrite as an arm, a second judge and a screen of local writers

- **Status:** accepted
- **Date:** 2026-12-13

## Context

The `strategies` measurement (ADR-0017 to ADR-0019, `evals/results/2026-12-13-strategies`) left the decision about what the app uses to make answers open on five points:

- On Haiku, a call that thinks, three drafts merged and a draft critiqued and rewritten each add 8 to 10 points to the single call, and the three are not told apart. Whether thinking and refining add up was not measured.
- The best arm measured so far is one Sonnet call (88.8). Nothing was measured above it.
- Every one of the sixty refinements used both rounds. What the second round adds to the first was not measured: only the final answer was scored.
- Every score so far comes from one judge, Sonnet without thinking. A gain that a more careful judge does not see would be a gain in what this judge likes.
- Nothing lifts `local-fast` (56.3 and 55.2 against 55.5 for its draft). The Mac mini holds other models that have never been asked.

Hai asked on 2026-12-13 for one more measurement, `followup`, to answer these five, shown beside `closing` and `strategies`. He fixed what does not move: nothing of the two earlier measurements is generated again or scored again by the first judge, and nothing is written to their folders; the problems, the rubrics, the judge's prompt, the call prompt, the three strategy prompts and the 900-word ask stay as they are; what the app uses to make answers does not change. His caps are $0.25 for a rehearsal, $1.50 to generate, $5.25 for the first judge and $4.00 for the second.

Two things found while planning shaped the decision:

- **A call longer than five minutes fails today, whatever timeout it is given.** Node's `fetch` gives up on a reply whose headers take over 300 seconds, and Ollama sends the headers of a reply that is not streamed only when the whole reply is ready. The two Qwen 3.6 builds write at 33 and 45 tokens a second on the Mac mini; `llama3.3:70b` (42.5 GB) and a model that thinks first are several times slower and cross five minutes.
- **The same local call scored 4.7 points higher in December than in November** (standard error 1.3, same tag). Nothing on record says whether the server or the build behind the tag had changed.

## Decision

### The design is a file

`evals/measurements/followup.yaml` says what the measurement is, and `pnpm eval:measure generate --design <file>` copies it into the manifest when the measurement is first made (`measure-design.ts`). It holds what the command line's flags hold (arms, runs, profile, the measurements it is shown beside) and what they cannot: an arm with a cap of its own, the refine arms whose first rewrite is scored, a second judge and its arms, and every comparison the report makes. The comparisons are in the file so that they are fixed before any result exists. The manifest records the file's name and hash, and a later invocation given another design for the same label is refused. `--only <arm>,…` narrows one invocation to some arms, as `--problems` does for problems.

A measurement made this way may stand beside several earlier ones. An arm is looked for in the measurement itself, then in those beside it, the latest first; an arm of its own may not have the name of an arm beside it.

### 1. Thinking with refining: `refine:haiku-think`

Two runs per problem. Draft, critiques and rewrites are all by `haiku-think`, and each call has 8,000 output tokens of room for its thinking on top of its own allowance: 2,700 for the draft and for each rewrite, 2,000 for each critique. Nothing else about the arm changes: the prompts are the three files as they are, and the answer keeps the $0.03 cap (five calls at their whole allowance come to $0.028).

A draft is still exactly what `call:<alias>` makes. For an alias whose call arm is the thinking call of ADR-0017, the pool makes its draw with that call's own function (`askThinkingCall`), so `draft:haiku-think` is `call:haiku-think` made again. Such a draw may be void with no text at all, when it runs out of its room twice.

The main comparison is the arm against its starting draft, paired by run. Beside it: `refine:haiku` and `call:haiku-think` of `strategies`.

### 2. The top of the range: `call:sonnet-think`

One answer per problem, the call arm with thinking and the same 8,000 tokens of room. It is asked for the same 900 words, sized under $0.03 like every arm. Its call cannot fit $0.03: at its whole allowance it is 10,696 output tokens, $0.107 on Sonnet, plus the prompt. **This arm alone has a cap on one answer of $0.23**, which covers the call and its one retry, the mechanism `call:haiku-think` has under $0.03. A design gives such a cap by the arm's name (`answerCaps`).

### 3. The first rewrite as an arm: `rewrite1:<writer>`

A derived arm like `draft:<alias>`: the answer of a refine run as it stood after one round. Its text is in the refine answer's own record, so nothing is generated. For `refine:haiku` the text is read from `strategies` and the scores are written to `followup`.

A text is never judged twice by one judge. A run that kept no rewrite is its starting draft at every stage and takes that draft's scores. A run that kept one rewrite and made no second has a first rewrite that is its final answer word for word; the first rewrite takes the final answer's scores.

The comparisons, paired by run: first rewrite against starting draft, and final answer against first rewrite.

### 4. A second judge, kept apart

`sonnet-think` scores four arms that exist already, once each: `draft:haiku`, `refine:haiku` and `call:haiku-think` of `strategies` and `call:sonnet` of `closing`, sixty answers. The system prompt, the prompt and the schema are the first judge's. It has 8,000 tokens of room on top of the judge's 4,096.

Its records are in `scores-sonnet-think/`, a folder nothing that reads the first judge's scores ever opens, and each carries the judge's alias. It is a stage of its own (`score --judge sonnet-think`) with its own cap. The report gives, for these arms, each arm's mean under each judge, the six comparisons among them under each, the same on the `correctness` criterion alone, and the difference between the two judges answer by answer. No figure mixes the two.

### 5. A screen of local writers

Seven models already on the Mac mini, each as single calls with the call prompt unchanged, one answer per problem: `local`, `local-think`, `local-fast-think`, `qwen3.8-27b`, `qwen3.8-27b-think`, `qwen3.8-27b-mlx`, `llama3.3-70b`. The five that were not in the roster are new aliases in `agents.yaml`; no profile uses them.

**A screen arm is `draft:<alias>` asked for by name.** That is what it is in ADR-0018's terms: the first draw of the pool that is not void, each draw the call arm's call with its one retry, eight draws at most, so a void does not cost an arm a problem. It is then the same thing as the `draft:local-fast` and `draft:haiku` it is read against. It has one run per problem and no answer record of its own: the draws are its record.

It is a screen. It finds a model worth measuring properly, and the report does not rank screen arms whose means are close.

- **Only what the server lists.** Before a local arm is asked anything, `generate` reads `/api/version` and `/api/tags` (`listOllamaModels`). An arm whose tag is not listed is left out and named; nothing is ever pulled.
- **The server's version and each model's digest go into the manifest**, once per change, so a later shift in a local model's scores can be traced to a new server or a new build behind the same tag.
- **A fetch that waits.** `patientFetch` in `packages/providers` goes over `node:http`, which has no five-minute limit of its own. Only the screen's models are built with it, with a twenty-minute timeout and no automatic retry of a call that timed out. The app's models are built as before.
- **Time by the clock.** A draw records how long it took from start to end, every attempt and a model's loading included; the report's minutes per answer count every draw made for a model.
- A local model that thinks reports its thinking inside its output count. The check for a cut-off answer compares against the allowance plus the adapter's thinking room for such a model, so an answer is not flagged for having thought.

### The report

`followup-report.ts`. One table of every arm of the three measurements (mean, spread, answers at 100 %, median words, cost, calls and minutes per answer); one table of verdicts for the comparisons the design lists, by question; in sentences, what cannot be told apart; the leading arms problem by problem, with a plain statement where several sit at 100 % and the rubric has run out; the two judges; a refinement round by round; the screen; then the tables the earlier reports have. Spot-check files hold `refine:haiku-think` with its draft, findings, first rewrite and final answer, and the best screen model beside `draft:local-fast`.

### How it is run

A rehearsal on the three development problems, two rounds at most, for mechanics only: no first-judge call, one second-judge call on an existing answer to learn what a thinking judge call costs. Then a stop, to show the result and the measured time of the local stretch. Generation: the two API arms, then the screen in one stretch. Before scoring, `generate` is invoked once more to mend failed answers; the run stops if any remain, or if `refine:haiku-think` or `call:sonnet-think` has more than one void answer. Void answers in the screen are reported and do not stop it. Then the first judge, twice per answer, then the second judge.

## Consequences

- `+` The five questions are answered on the same problems, rubric, length and first judge as everything before, for about the cost of `strategies`.
- `+` What a second round adds is read from runs already paid for: twenty of the forty first rewrites are in `strategies`' records.
- `+` A second judge's scores can never leak into the first judge's means: they are in another folder, and the report's arithmetic is given one list or the other.
- `+` A local model's digest and the server's version are on record with its answers.
- `+` A call to a local model may now take longer than five minutes.
- `+` The comparisons are fixed before the results: the report cannot grow a comparison that happens to come out well.
- `−` `rewrite1:haiku` is scored in another session than its run's draft and final answer. The comparisons between the three are paired by run, not by judging session; a drift of the judge between sessions would sit in them. The same holds for every comparison across measurements.
- `−` About 56 comparisons, counting those made under the second judge and on correctness alone. At two standard errors about three cross by chance.
- `−` The second judge scores each answer once: its own run-to-run difference is not measured.
- `−` The screen has one answer per problem and a redraw rule. It can show that a model is far from another, not rank two that are close; and a screen arm's answer is what a caller who asks again until the answer is long enough gets, not what one call gives.
- `−` `packages/providers` gains a second way to reach Ollama. It is used by the eval's screen only, and is forty lines; but two fetches are two things to keep working.
- `−` `agents.yaml` holds five aliases no profile uses.
- `−` A measurement can now be made in two ways, from flags or from a design file. The flags are unchanged, and the two earlier measurements are read as they were written.

## Alternatives considered

- **More flags instead of a design file.** About a dozen, some repeated per arm, and the comparisons would have had to live in code or in rules; a file can be read before anything is run.
- **Let `strategies` take on the new arms.** A measurement is made from one commit and one set of rules (ADR-0017); a new one that reads the old leaves the old as it was made.
- **Name the screen arms `call:<alias>`.** A call arm is one call with one retry and may be void; an arm that draws again is what ADR-0018 calls a draft. The name says which.
- **Three draws for a screen arm instead of eight.** Hai asked for the pool's rule, and the pool's limit is eight; the rehearsal shows each model's void rate before the ten problems are run.
- **Score the second round by judging only final answers of a one-round arm.** That would be a new arm with new drafts and its own luck; the first rewrite of the same run is paired with what came before and after it.
- **Put the second judge's scores beside the first judge's, told apart by a field.** A field can be forgotten by the next piece of arithmetic; a folder that is never read cannot.
- **Give `call:sonnet-think` a cap of $0.12**, one call at its whole allowance. An answer that ran out of room would then be void without the second attempt `call:haiku-think` has; the two thinking arms would not be the same arm on two models.
- **A dependency on `undici` to lift the five-minute limit.** Forty lines over `node:http` do it without a new package.
- **Stream the local calls.** It would change the adapter the app runs on, for the sake of a screen.
- **Add `qwen3.8:27b-mxfp8`, which the Mac mini also holds.** A screen of ten answers cannot separate two builds of one model; if `qwen3.8:27b` looks worth measuring, its builds can be compared then.
- **Refuse to go on when the server's version or a digest changes mid-measurement.** The screen is made in one stretch; a change is recorded and said in the report instead, since a mending invocation a day later should not be blocked by an update.
