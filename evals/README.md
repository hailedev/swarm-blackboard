# Evals

The swarm against a single strong model at equal cost, on ten open-ended problems, judged blind (docs/PLAN.md §6 Phase 5, ADR-0012). Evals measure quality, not correctness: they are not part of `pnpm test` and never gate a commit.

## Running a pass

```
pnpm eval --fake                                  # scripted swarm, baseline and judge; nothing billed
pnpm eval --profile dev --limit 2                 # real local models, zero API spend
pnpm eval --profile cheap --yes --label pass1     # a paid pass: Haiku-led swarm, Sonnet baseline and judge
```

- The swarm runs on the profile (`agents.yaml`); the baseline and the judge are the profile's `evals` entry there. A free profile evaluates with free models.
- `--baseline <alias>` is for a **control pass**: another model of the roster writes the baseline (`--baseline haiku` sets the Haiku-led swarm against one Haiku call), with the same prompt and the output allowance, and so the word budget, the profile's own baseline would be given under the cap, so the swarm's write-up is asked for the same length as on an ordinary pass. The judge is unchanged. Its answers are cached under the stand-in's own model id; the report's header says it was a control pass.
- Every call is traced into `model_calls` in the usual database, tagged `eval-baseline` or `eval-judge` with `runId` `eval:<pass id>`; API-billed calls count in the month's ledger like any other.
- A paid pass prints the banner and needs `--yes` (or a yes at the prompt). It is refused when the month cannot absorb its cap.
- Caps: `--max-cost` on the pass (default $1.00) and `--run-cap` on each swarm run and each baseline call (default $0.03; $0.10 under `--fake`, whose scripted prices are far higher): equal budget means the same cap for both arms (ADR-0013). See docs/budget-guardrails.md §9.
- Per problem the baseline comes first, then the swarm run, then the judge. The swarm's answer is its **final write-up**: when the run ends, the Synthesizer's model writes the answer once more from the whole board (docs/PLAN.md §2.3 step 9), with the output allowance the baseline got and so the same word budget. Its cost is part of the run's cap, held back from the first round.
- `--judge-orders 2` (the default) judges each pair in both orders; `--seed` fixes the first order.

- **The baseline's length guard.** A baseline answer under half the words it was asked for is asked for once more, with the same prompt; the longer of the two is kept. One that is still short is **void**: it is not judged, not cached, and its pair is left out of the means instead of scoring 0. A cached answer that short is treated as absent and made again.

## Judging again, without a swarm

```
pnpm eval:judge --profile cheap --yes --max-cost 0.35 --label judge-only \
  --problems api-rate-limiting,oidc-migration,teen-reading-programme \
  --pair control-haiku=sonnet \
  --solo baseline:sonnet,swarm:step2b,swarm:control-haiku,baseline:haiku
```

A judge-only session judges answers that already exist. No swarm runs and nothing about the controller is involved; the judge is the profile's own, and the whole session has one cap, enforced in code.

- `--pair <pass>=<alias>` is **pairwise**: the swarm answers of an earlier pass (named by its label, the results folder without the date) beside the cached baseline answers of a model alias, blind and in both orders, exactly as a pass judges a pair.
- `--solo <ref>,…` is **solo**: each answer alone against the rubric, with no second answer in the prompt, once. A reference is `swarm:<pass>` or `baseline:<alias>`. The reason still comes before the score.
- A baseline the cache does not hold (or holds under half its word budget) is made first, with the length guard above, at the allowance the profile's own baseline would be given.

The report (`<date>-<label>/report.md`, with `report.json` beside it) has one table per problem: every answer the session was pointed at, its solo score, and every pairwise score the same text has received so far with the answer it received each against. A pairwise score is given with another answer on the page; the solo score is what tells how much of a difference between two passes is the answer and how much is the company it kept.

## Measuring several arms, each answer scored alone

```
pnpm eval:measure generate --label closing --profile cheap --runs 3 --max-cost 1.20 --yes \
  --arms call:sonnet,call:haiku,swarm:cheap,swarm:dev,call:local-fast
pnpm eval:measure score  --label closing --scores 2 --max-cost 2.80 --yes
pnpm eval:measure report --label closing
```

A pass sets one swarm run against one baseline call and judges the pair. A measurement answers a different question: where does each of several **arms** stand on its own, and how far does it move between runs? Nothing is judged pairwise, because a pairwise score moves with the answer it is read beside (18 to 29 points on 2026-11-17, `results/2026-11-17-judge-only`).

- **An arm** is `call:<alias>`, one call of that roster model with the baseline's prompt unchanged, or `swarm:<profile>`, that swarm profile run `--runs` times per problem. They are worked through in the order given, so a local model is loaded once for everything that needs it; within a swarm arm, run 1 of every problem comes before run 2.
- **Every arm is asked for the same words**, by the same sentence: the output allowance the profile's baseline model (`--profile`, `evals` in `agents.yaml`) fits under the run cap, at most the write-up's default of 2,700 tokens, so about 900 words. A cheaper or free model gets that allowance, not the larger one its price would buy, and so does each swarm run's write-up. The stage refuses, before spending anything, a problem that would be asked for another length.
- **Two stages, each resumable, each with a cap over the whole stage.** `generate` writes one record per answer under `answers/<problem>/`, `score` one per score under `scores/<problem>/`. A stage skips what is on disk; `--max-cost` is what the stage may spend in all, across every invocation, counted from the records. `--dry-run` says what a stage would do and spends nothing.
- **Outcomes.** `answered`; `void` when there is no answer or it is under half its word budget after its one retry (the same rule for a call and for a write-up), which is not scored and is left out of every mean; `failed` when nothing came of the attempt for a reason outside the arm (the local model unreachable, the provider overloaded, a run left paused), which the next invocation tries again. A swarm answer that is a draft because its write-up failed is kept, scored and flagged; so is a write-up that still mentions the board, the agents or its own confidence after its retry.
- **Scoring** is the solo judge of a judge-only session: one answer alone against the rubric, handles removed, reason before score, `--scores` times by separate calls. The first score of every answer is given before any second one, problem by problem, so a cap that bites costs some second scores of the last problems across every arm alike. A judge call is made only at its whole allowance.
- **The folder** is `results/<date>-<label>`, found afterwards by its label whatever the date. What the measurement is (arms, runs, the profile) is fixed by the first `generate` and kept in `manifest.json`; `--problems` narrows one invocation, not the measurement.

`report.md` (rewritten by every stage, or by `report` alone) starts with the account of stage 1: answers made, void and failed, cost and words per arm, how the swarm runs ended, write-ups asked for again and why. Once scores exist it adds, with an answer's score as the mean of its scores and an arm's score on a problem as the mean over its answers:

- per arm, the mean and the spread over problems, with the development set and the held-out problems apart;
- answers at 100 %, where the rubric can no longer tell a better answer;
- the run-to-run spread of each swarm arm (per problem, and pooled);
- the judge against itself: the difference between its two scores of one answer;
- every arm side by side per problem;
- each swarm arm beside the call arm on its Synthesizer's own model, problem by problem, with the mean difference and its standard error;
- the limits of what it shows.

`spot-check/<problem>.md` writes three problems out in full for a human to read: where the swarm leads its call by most, where the call leads by most, and the closest, each with the judge's reasons.

### Simple strategies as arms (ADR-0017, ADR-0018, ADR-0019)

```
pnpm eval:measure generate --label strategies --beside closing --profile cheap --runs 2 --max-cost 1.50 --yes \
  --arms call:haiku-think,sample:haiku,refine:haiku,sample:local-fast,refine:local-fast,sample:local-fast+haiku,refine:local-fast+haiku
pnpm eval:measure score  --label strategies --scores 2 --max-cost 5.25 --yes
pnpm eval:measure report --label strategies
```

Three ways of spending more than one call on an answer, each simpler than the swarm, measured as arms like any other: the same words asked for by the same sentence, the same void rule, and the run cap ($0.03) as the cap on one answer, the sum of its calls.

- **`call:<alias>` on an Anthropic alias with `think: true`** (`call:haiku-think`) is the call arm unchanged except that the model thinks. Thinking is billed as output, so the call gets 8,000 output tokens of room on top of the answer's allowance; the word budget does not move. A reply that stops on its allowance is asked for once more, and is void if it stops there again.
- **`sample:<alias>[+<merger>]`** takes three independent drafts, then one merge call (by `<alias>` unless a merger is named) that sees the problem and the drafts and writes one new answer. A draft that is void is drawn again: the arm merges its run's first three that are not void, two when eight draws give no third, and is void with fewer. A merge whose answer names its drafts ("Draft 2", "neither draft", "the drafts disagree": the label and a few narrow phrases, never the word alone, and not the phrases where the merged drafts speak of drafts themselves; `draft-mentions.ts`, ADR-0019) is asked for once more, with the sentences quoted and the first answer to build on, as the swarm's write-up is for a leak; the answer with fewer such sentences is kept, and one that still names them is scored and flagged.
- **`refine:<writer>[+<critic>]`** takes one draft, has a critic (the writer's model unless one is named) list what is wrong with it, and has the writer rewrite the whole answer for the blocking and major findings; then once more. It stops early when a critique has nothing blocking or major, and the answer is then the draft, or the first rewrite, as it stands. A rewrite that is void or was cut off at its allowance does not become the answer: the version before it stands, flagged, and the refinement ends there. The critic sees the problem and the answer, never the rubric. A critique over eight findings is trimmed to the eight most severe, never rejected.
- **A draft is exactly what `call:<alias>` makes**, by the same function. Drafts live in a pool, `drafts/<problem>/<alias>--r<run>--d<1..8>.json`, and every arm that starts from a model's drafts starts from the same ones, so a merger and a critic, or two mergers on different models, are compared like for like. A draw that is void (under half its word budget after the call arm's one retry) stays on record and the run draws again, until it has three that are not void or eight were drawn. A draw is paid for once. A run's **starting draft** is its first that is not void: the one a refine arm rewrites.
- **`draft:<alias>`** is an arm nobody asks for: the starting draft of each run, scored like any answer. It is what one call of the model gave in the very run the strategies built on, so the main comparison is within a run: run r of an arm minus run r of its draft arm. A refine answer that no rewrite changed (none was made, or the one that was is void or cut off) is its starting draft word for word and takes that draft's scores instead of being judged again.
- **The three prompts** are `evals/prompts/merger.md`, `critic.md` and `reviser.md`, each with a `version:` in its front matter. A test pins every version to the hash of its file (`strategy-prompts.test.ts`): change the text, bump the version and update the pin. A measurement records the versions it started with and refuses to generate once a file differs. The prompt of each call is built in code: the problem, then the drafts (or the answer and the findings), then the length sentence. `merger.md` also holds two passages of the merge's user prompt, each after a line `<!-- part: <name> -->`: `after-drafts`, placed after the drafts and just before the length sentence, and `asked-again`, the second request to a merge that named its drafts.
- **`--beside <label>`** shows the arms of an earlier measurement of the same problems in this one's report, read from its records. Nothing of the earlier measurement is generated or scored again, and nothing is written to its folder.

The report of such a measurement (`strategies-report.ts`) has the account of stage 1 with the pool (drafts drawn and void per model, the runs that drew again, which draw each run started from), what each sample arm merged and which merges were asked again or still name their drafts, the findings of each refine arm per round by severity, how often it stopped early and which rewrites were not kept, the void answers by arm and problem, and the thinking tokens per answer. Once scores exist it adds:

- one table of every arm, the earlier measurement's and the draft arms included: mean and spread over problems, answers at 100 %, and cost, calls and minutes per answer (a sample or refine answer counts the drafts it used);
- for every arm, the mean on the rubric's `correctness` criterion beside the mean on all the other criteria, each as a share of the points available, on the problems that have that criterion;
- one table of verdicts: every comparison with its mean difference, its standard error, and whether the difference is inside two standard errors (not established), ahead or behind;
- the comparisons problem by problem: each arm against the draft it started from, paired by run; against the single call of the earlier measurement on every model the arm uses; and against the earlier swarm whose answer the same model writes;
- the run-to-run spread of every arm with more than one run (for a draft arm, how far one call of the model moves from call to call), the judge against itself, and every arm per problem.

`spot-check/<arm>--<problem>.md` writes out three problems for the best new arm on each model: the draft it started from, its answer, every score with the judge's reasons, and the findings or the drafts that went into it.

The prompts are tuned on the development set only, and only for their mechanics, without the judge: each round is a small measurement of its own (`--label strategies-tune-<n> --runs 1 --problems api-rate-limiting,oidc-migration,teen-reading-programme`) whose answers are read against a checklist (long enough and not cut off, no mention of the drafts or the review, findings that name a place and are not about style). Rewrite length is reported, not checked (ADR-0018).

### A measurement from a design file (ADR-0020, ADR-0021)

```
pnpm eval:measure generate --label followup --design evals/measurements/followup.yaml --max-cost 1.50 --yes \
  --only refine:haiku-think,call:sonnet-think          # the API arms; then again without --only for the rest
pnpm eval:measure score  --label followup --scores 2 --max-cost 5.25 --yes
pnpm eval:measure score  --label followup --judge opus --max-cost 5.00 --yes
pnpm eval:measure report --label followup
```

A design file says what a measurement is, in place of `--arms`, `--beside` and `--profile`, and says what those flags cannot. `generate` reads it once, when the measurement is first made, and copies it into the manifest with the file's hash; a later invocation given another design for the same label is refused. Its format is in `measure-design.ts`.

- **`beside`** may name several earlier measurements of the same problems. Their arms are in the report's tables, read from their own records; nothing of theirs is generated again, scored again by the first judge, or written to. An arm is looked for in this measurement first, then in those beside it, the latest first, and an arm of its own may not have the name of an arm beside it.
- **`arms`** are worked through in the order given. `draft:<alias>`, which `--arms` refuses, is here a **screen arm**: one answer per problem, the first draw of the pool that is not void, each draw the call arm's call with its one retry. **`screenDraws`** says how many draws it may take on a problem (three in `followup`; the pool's eight when the file does not say); a problem whose draws are all void has a void answer. A draw of a local model that thinks and spends its whole allowance before finishing a paragraph is void too, where for a model that does not think that reply is a failure. A screen arm is the same thing as the `draft:<alias>` a refine arm derives, with one run. It has no answer record of its own: the draws are its record.
- **A model that thinks** is given 8,000 output tokens of room on top of the call's own allowance in every call of a refine or sample arm, as `call:<alias>` gives it: the draft (made by the thinking call's own function, so a draft is still what `call:<alias>` makes), each critique and each rewrite. **The room is for thinking**: a reply whose own text, its output tokens less its thinking tokens, is longer than the answer's allowance counts as cut off at that allowance. A rewrite is then not kept and the version before it stands; a call, a draft or a merge is asked for once more and is void if it does it again. A critique is only counted. Ollama reports thinking and text as one count, so the rule is not applied to a local model.
- **`answerCaps`** gives an arm a cap on one answer of its own. `call:sonnet-think` has $0.23: one thinking call at its whole allowance is $0.107 on Sonnet, and the cap covers the call and its one retry. The words asked for do not move.
- **`firstRewrites`** names refine arms, of this measurement or of one beside it, whose first rewrite is scored as the derived arm **`rewrite1:<writer>`**: the answer as it stood after one round. The text is in the refine answer's record, so nothing is generated; the scores are written here. A first rewrite that is its starting draft, or its final answer, word for word takes that text's scores and is not judged again.
- **`secondJudge`** is a further judge: a roster alias, the arms it scores, wherever they were made, and how often. In `followup` it is `opus`, Claude Opus 5.5, which always thinks (`sonnet-think` was rehearsed there and did not think at all: with adaptive thinking the model decides). It has the first judge's prompt and schema, and room to think on top of the judge's allowance; the report says how many of its calls thought, and how much. It is a stage of its own, `score --judge <alias>`, under a cap of its own, and its records are in `scores-<alias>/`: nothing that reads the first judge's scores opens that folder, and no figure of the report mixes the two.
- **`comparisons`** are all the report makes: each the first arm minus the second, paired by run or by problem, under a heading (`group`). They are in the file so that they are fixed before any result exists.
- **`--only <arm>,…`** narrows one invocation to some arms, as `--problems` does for problems; for `score` it narrows what is scored.
- **Local arms.** Before a local arm is asked anything, `generate` reads what the Ollama server runs and has pulled. An arm whose tag the server does not list is left out and named; nothing is ever pulled. The server's version and each model's digest go into the manifest (`ollama`), a new entry whenever one of them changes. A screen arm's model is called over a fetch with no five-minute limit of its own (`patientFetch`), with twenty minutes for a call, and a draw records how long it took by the clock.

The report of such a measurement (`followup-report.ts`) has the account of stage 1 as above, with the screen (draws, void draws, words and minutes per answer for each model) and the thinking tokens of each step of a refine arm that thinks. Once the first judge has scored it adds:

- one table of every arm of every measurement: mean and spread over problems, answers at 100 %, median words, and cost, calls and minutes per answer;
- the verdicts, one row per comparison of the design, by question; then in sentences which comparisons are inside two standard errors, so that it is said plainly what cannot be told apart;
- where the rubric has run out: the leading arms problem by problem, and on which problems two or more of them score 100 %;
- the two judges: each of the second judge's arms under each judge, on every criterion and on `correctness` alone, the comparisons among them under each, and how far the two judges are from each other answer by answer, beside how far the first judge is from itself;
- a refinement round by round: starting draft, first rewrite, final answer, with what each round adds and what an answer had cost by then;
- the screen, scored: each model beside the arms the design sets it against. It is a screen: it does not rank models whose means are close;
- the comparisons problem by problem, correctness beside the other criteria, run to run, the first judge against itself, every arm per problem, and the limits.

`spot-check/` holds, for each refine arm of the measurement, three problems with the starting draft, the findings, the first rewrite and the final answer, each with its scores and the judge's reasons; and for the best screen model three problems beside the first arm it is set against.

## Pools of ideas: a side experiment (ADR-0022, ADR-0024)

```
pnpm eval:ideas generate --label idea-pools --design evals/measurements/idea-pools.yaml --max-cost 3.00 --yes
pnpm eval:ideas embed    --label idea-pools
pnpm eval:ideas rate     --label idea-pools --max-cost <usd> --yes
pnpm eval:ideas judge    --label idea-pools --rules evals/measurements/idea-pools-same-idea.yaml --max-cost <usd> --yes
pnpm eval:ideas report   --label idea-pools
pnpm eval:ideas pairs    --label idea-pools-rehearsal-1 --max-cost 0.26 --yes   # a rehearsal only
```

A different question from everything above, and a command of its own: does a team of four different local models produce a greater variety of good ideas than its best member alone with the same budget? Only the pool of ideas is measured. Nothing here reads or writes the three measurements above, and nothing in `packages/core`, the controller or the UI is involved.

- **The problems** are in `evals/idea-problems/`: ten situations with stated limits, two to a field (product, engineering, science, community, the arts), each with many possible good answers and none a matter of fact. A problem is its statement; there is no rubric. Three are the development set (`set: development`), on which the mechanics were rehearsed and the edge of distance was checked; a stage works through the held-out ones first, so a cap that bites costs development problems first.
- **The design** is a file (`evals/measurements/idea-pools.yaml`; its format is in `ideas-design.ts`), read when the measurement is first generated and copied into the manifest with its hash: the team in the order the Latin square takes it, the yardsticks, the briefs, how many ideas an answer holds, the temperature of the local models, the embedding model, the rater, one distance under which two ideas are one (null for a measurement that goes by the judge's word, as the ten-problem one does), and the rating from which an idea is good. Another design for the same label is refused.
- **What a model makes** on every problem: four plain answers of 8 ideas, four answers of 8 under four briefs, and one list of 32. An idea is a title and one or two sentences. The count is in the prompt and checked in code. The schema a call is made with carries a maximum, the number asked for, and no minimum (ADR-0023): a local model's grammar honours it and the model stops there, Anthropic strips it, and either way the answer is the first 8 or 32 ideas. An answer has 200 output tokens an idea; a yardstick that thinks has 8,000 of room on top, and its own text is held to the answer's allowance (ADR-0021).
- **Draw again.** An answer with too few ideas, or a reply that fails the schema, is void, and its slot is drawn again, three draws at most, every draw on record (`draws/<problem>/<alias>--<slot>--d<k>.json`). An answer with more ideas than asked keeps the first ones, and so does a reply that ran on until it was cut off at its allowance, when the ideas it finished are enough (ADR-0023; not for a model with room to think, whose allowance is mostly room). A provider failure is a failed draw, tried again by the next invocation; after three in a row a model is left for the next invocation. A slot void after three draws leaves its pools void on that problem.
- **Local models.** Before one is asked anything, `generate` reads what the Ollama server runs and has pulled; a model it does not list is left out, and nothing is ever pulled. The models run one at a time: before one is loaded, the server is made to let go of every other model it holds in memory (Ollama keeps a model for minutes after its last call, and its MLX runner fails for want of memory beside them). Each is then loaded by one short call with thinking off, which also says whether it thinks anyway: one that does is left out. The server's version, each digest, the sampling parameters each model ships with and what that call showed go into the manifest. Every local model samples at the design's one temperature.
- **The prompts** are files in `evals/prompts/ideas/`, each with a `version:` pinned to the hash of its file by a test (`ideas-problems.test.ts`): `generator.md`, one `brief-<name>.md` per brief, `rater.md` and `same-idea.md`. A brief is the only difference between a plain and a briefed call. A measurement refuses to go on once a file differs from the one it started with.
- **The pools**, each of 32 ideas and each made of answers that exist already: a model alone (its four plain answers; its four briefed answers; its list), the plain team (plain answer *j* of each member), and the team (one briefed answer from each member, member *i* under brief (*i* + *j*) mod 4). A team arm has four pools a problem and its figure is their mean. Every answer of a member is in exactly one pool of each team arm.
- **`embed`** embeds every idea as "title. description" with the design's embedding model, through `packages/providers` and traced, and keeps the cosine distance between every two ideas of a problem (`distances/<problem>.json`). The vectors are not kept: they are free to make again.
- **`pairs`** is for a rehearsal: the rater judges a sample of pairs of each development problem the same idea or not (spread by rank over the problem's closest pairs, never two ideas of one answer), and the threshold is the distance that best separates the two (`threshold.json`). Where that line falls is known only once the distances are, so `--closest N` spreads the sample over another number of a problem's closest pairs than the design's; each batch records the number it used. `--sample <name> --two-models --from <d> --to <d> --per-problem N` judges a further sample from a band of distances and keeps it beside the first: that is how the edge of ADR-0024 was checked, band by band, until a band held no same idea.
- **`rate`** has the rater rate every idea once, 0 to 3, in batches that mix every arm and show none; a text that occurs twice in a problem is rated once. Which idea is in which batch is fixed in `ratings/<problem>/plan.json`, so the stage leaves alone a problem that still has an answer to draw. A reply must rate every idea, or is asked for once more.
- **`judge`** (ADR-0024) comes after `rate`. One threshold of distance does not mean the same for two ideas of one model as for two ideas of different models, so for the count the verdict rests on a judge decides: every pair of ideas that share a pool, are both rated good and lie under the edge of distance is shown to it once, the closest pairs too; over the edge a pair is different, and two ideas of one text are one idea without asking. A pair is judged once and serves every pool it is in. Some pairs are judged a second time, in other batches, to see how far the judge agrees with itself; the first judgment is the one that counts. Which pair is in which batch, and which of its two ideas is shown first, is fixed in `judged/<problem>/plan.json`, drawn from the seed. A problem is left alone until it is embedded and every idea of it is rated.
- **The rules of the judging** are a file of their own (`evals/measurements/idea-pools-same-idea.yaml`; its format is in `ideas-same-schema.ts`): the judge, the edge (one number, or one for each kind of pair: two ideas of one answer, of one model in two answers, of two models), the pairs to a call and the pairs judged twice. `--rules` names it until the first invocation that finds a problem ready; from then on it is in the manifest with its hash and another file is refused. `judge --dry-run` says how many pairs lie under the edge, by kind and by problem, and once the ideas are rated how many of them are between two good ideas.
- **Caps** are over a whole stage, across invocations, counted from its records; a call is made only at its whole allowance; a paid stage is refused when the month cannot absorb what its cap still allows. `--dry-run` says what a stage would do and what it could cost at worst.

The headline is **distinct good ideas in a pool**: the groups among the pool's good ideas in which every two are the same idea by the judge's word (complete linkage, the closest pairs joined first). Beside it: distinct ideas, the mean distance between the pool's ideas, the mean rating with the words an idea, and the good ideas no other member's answers hold. The counts that are not limited to good ideas, and everything that compares ideas across pools, go by distance, with a line for each kind of pair: the distance under which there are as many judged pairs of that kind as the judge called the same. The report marks them "by distance"; they are rougher than the headline. A pool with a pair still to judge has no headline.

A measurement whose design names one threshold and that has no rules (a rehearsal) groups by that threshold instead: every two ideas of a group are within it, and the headline is the groups holding a good idea.

`report.md` gives what was made (answers, draws, void draws, words an idea, tokens a second, cost), the mechanical check of each local model, what the judge said (pairs judged and found the same by problem, the judge against itself, the line of each kind of pair) or the threshold and its agreement with the judge, the ratings, and then:

- **the verdict**, fixed in advance: the best member is the one whose best kind of pool has the highest mean, and the team beats it only if its pools are ahead of that pool by more than two standard errors over the problems, paired by problem;
- every pool, on all problems and on the held-out ones apart; both team arms against every member's every kind and against the yardsticks; what is inside two standard errors, in sentences;
- the two-by-two of one model or four against one prompt or four briefs;
- for each problem, the good ideas only the team had;
- the same comparison with the edge at four fifths and nine tenths of where it is (or, by one threshold, with it 15 % lower and higher), which is not the verdict.

`blind/<problem>.md` holds three unlabelled sets of ideas for a person to rank (one of the team's pools, the best member's best pool, the first yardstick's best kind), and `blind/key.md` says which is which.

`doubtful/pairs.md` holds 30 pairs the judge judged, laid out without its word, for a person to mark the same idea or not: first the pairs the judge did not judge the same way twice, then pairs drawn from the upper half of the distances under the edge, spread over the problems. `doubtful/key.md` says what the judge said of each.

## Development set and held-out problems

While Phase 5's Step 2 changes the controller, three problems are the development set: `api-rate-limiting`, `oidc-migration` and `teen-reading-programme`. Every pilot, rehearsal and per-change pass runs on those three (`--problems api-rate-limiting,oidc-migration,teen-reading-programme`), on `dev` as well as on a paid profile. The other seven are held out: nothing runs on them until one full pass at the end of Step 2, so that pass measures the swarm on problems no change was tuned against.

## Output

`evals/results/<date>-<label>/`:

- `report.md` — header (commit, profile, models, caps, spend), the result table, per-problem rows, then:
  - **Answers**: per problem, the words each arm wrote against the words it was asked for, whether the swarm's answer is its final write-up or a draft (and why), whether the write-up needed a second attempt and whether it is still under half its word budget, what the write-up cost, and whether the baseline was truncated;
  - **Closing the loop**: per swarm run, beside its rounds and how it ended, the critiques resolved of those raised (resolved = a hypothesis names the critique in `resolves`), those replaced without being named and those still open by severity; model calls rejected of made; replies trimmed to a role's limit; rivals declared, decisions and the hypotheses they rejected; drafts; live subproblems done / claimed / open; and two counts that should read 0, hypotheses that name critiques yet supersede nothing and subproblems left with a second answer nobody declared a rival. These are counts from the run's board, event log and traced calls, not judgements;
  - honesty notes, including a draft judged in place of a write-up and arms asked for different lengths;
  - **Where the swarm scored 0 or 1**: every criterion on which a judgement gave the swarm 0 or 1 of 3, with the judge's reason and the baseline's score on the same criterion;
  - which pairs were written out.
- `report.json` — everything the report was rendered from.
- `pairs/<problem>.md` — three pairs in full for the human spot-check: the swarm's widest win, the baseline's, and the closest call.

Baseline answers are cached in `evals/results/baselines/<problem>--<model>.json`, committed, so a later pass compares a new swarm with the same baseline instead of paying for it again. The report notes when a cached baseline's cap has drifted from the swarm's current cost; `--refresh-baselines` redoes them. `pnpm eval --fake` writes under `evals/results/fake/`, which is ignored by git.

## Adding a problem

One markdown file in `evals/problems/`, `NN-slug.md`, with a YAML front matter:

```yaml
---
id: slug                      # lower-case letters, digits and hyphens; unique
title: …
domain: …
constraints:
  - "…"                       # quote items: a colon in an unquoted item is a YAML mapping
successCriteria:
  - "…"
rubric:                       # 3–6 criteria
  - id: coverage
    weight: 3                 # 1–3
    criterion: What a good answer does.
    scale: "0 = …; 1 = …; 2 = …; 3 = …"
---
The statement both arms receive, verbatim.
```

The statement, constraints and success criteria go to the swarm as its `problem` entry and to the baseline as its prompt. The baseline answers as an array of paragraphs that the harness joins with a blank line, the shape the Synthesizer uses, because a local model under a JSON `format` may not be able to emit a line break inside a string (ADR-0008). Its prompt ends with the length it has, as a word count derived from the output allowance that fits the cap (0.4 words per output token less 15 % for the JSON, `wordBudgetFor` in `packages/core/src/agents/word-budget.ts`: Sonnet spends about two output tokens on each word of a structured answer, so a $0.03 cap asks for about 900 words); an answer that still uses its whole allowance is reported as truncated. Before judging, every board handle (H16, E24, …) is removed from both answers so the judge cannot tell the arms apart; the report and the pair files keep the original text. The judge sees the statement, the constraints, the success criteria, each criterion with its scale (not its weight) and the two answers as "Answer A" and "Answer B". A problem should be answerable from general knowledge in text, since v1 agents have no tools.

## Reading a report

Ten pairs is a small sample. The report prints the judge's own consistency (how far the two orders' scores differed) and how often it preferred whichever answer it saw first; a difference between arms smaller than the consistency figure is noise. Adopt or reject a controller change on the targeted metric and on the score moving the right way across passes (the ADRs 0013 onward record each decision), not on one pass alone.
