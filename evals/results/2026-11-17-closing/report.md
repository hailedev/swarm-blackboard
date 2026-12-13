# Measurement: closing

- Arms: `call:sonnet`, `call:haiku`, `swarm:cheap`, `swarm:dev`, `call:local-fast`; 3 runs per problem for a swarm arm, one call for a call arm
  - call:sonnet: one call of `sonnet` (anthropic/claude-sonnet-5-5)
  - call:haiku: one call of `haiku` (anthropic/claude-haiku-5-5)
  - swarm:cheap: the `cheap` swarm: planner `haiku`, researcher `local`, solver `local`, critic `haiku`, synthesizer `haiku`, fallback `haiku`
  - swarm:dev: the `dev` swarm: planner `local-fast`, researcher `local-fast`, solver `local-fast`, critic `local-fast`, synthesizer `local-fast`, fallback none
  - call:local-fast: one call of `local-fast` (ollama/qwen3.6:35b-mlx)
  - judge: `sonnet` (anthropic/claude-sonnet-5-5)
  - answer length sized on: `sonnet` (anthropic/claude-sonnet-5-5)
- Problems: 10; every answer asked for about 900 words with the same sentence; each swarm run capped at $0.0300
- Scoring: each answer alone against the rubric, 2 times, blind to the arm; nothing is judged pairwise
- Commit: `d37db99`
- Spent: answers $0.8015 of a $1.2000 cap; scores $2.4269 of a $2.8000 cap

## Stage 1: the answers

88 of 90 answers made; 2 void, 0 failed, 0 not yet made. Void: no answer, or under half its word budget after its one retry; not scored, and left out of every mean. Failed: nothing came of the attempt for a reason outside the arm; tried again by the next invocation.

| Arm | Expected | Answered | Void | Failed | Not yet made | Cost | Words min / median / max |
|---|---|---|---|---|---|---|---|
| `call:sonnet` | 10 | 10 | 0 | 0 | 0 | $0.2339 | 922 / 1117 / 1254 |
| `call:haiku` | 10 | 10 | 0 | 0 | 0 | $0.0089 | 654 / 815 / 1140 |
| `swarm:cheap` | 30 | 30 | 0 | 0 | 0 | $0.5587 | 590 / 729 / 885 |
| `swarm:dev` | 30 | 30 | 0 | 0 | 0 | $0.0000 | 534 / 838 / 1336 |
| `call:local-fast` | 10 | 8 | 2 | 0 | 0 | $0.0000 | 764 / 1010 / 2045 |

| Swarm arm | How the runs ended | Rounds | Final write-ups | Drafts in their place | Write-up asked again: short | for a leak | Still leaking | Mean minutes a run |
|---|---|---|---|---|---|---|---|---|
| `swarm:cheap` | budget_rounds × 30 | 12 to 12 | 30 | 0 | 0 | 1 | 0 | 4.7 |
| `swarm:dev` | budget_rounds × 30 | 12 to 12 | 30 | 0 | 4 | 4 | 3 | 5.3 |

**Void answers**

- `teen-reading-programme/call-local-fast`: 238 words of about 900 asked for, after a second attempt
- `monorepo-decision/call-local-fast`: 109 words of about 900 asked for, after a second attempt

**Write-ups that still mention the board, the agents or their own confidence after the retry (scored, flagged)**

- `confidential-llm-summaries/swarm-dev--r1`
  - "If the model produces conflicting outputs across repeated runs or low-confidence scores, the summary is flagged for manual review."
- `onboarding-dropoff/swarm-dev--r2`
  - "If results are inconclusive for both experiments, the team will ship the 'Connect Data Source' simplification (if engineering audit revealed specific technical errors) as a high-confidence fix, while scheduling further research for long-te…"
- `confidential-llm-summaries/swarm-dev--r3`
  - "If the variance exceeds a set threshold, the summary is flagged as 'low confidence.' Phase 2 is manual review."
  - "The staff member reviews only the flagged summaries or a random 10% sample of high-confidence ones."

**Call answers that used their whole allowance (end probably missing):** `onboarding-dropoff/call-local-fast`

## Stage 2: the scores

176 of 176 scores given (2 for each answered answer); 0 failed, 0 not yet given.

## Per arm

Rubric score in percent. An answer’s score is the mean of its scores; an arm’s score on a problem is the mean over its answers; the mean and the spread here are over problems. The development set is the three problems every change of Phase 5 was tried on; the other seven were held out until this measurement.

| Arm | Mean | SD over problems | Lowest to highest problem | Problems | Development set | Held out |
|---|---|---|---|---|---|---|
| `call:sonnet` | **88.8** | 6.9 | 82.1 to 100.0 | 10 | 89.3 (n 3) | 88.6 (n 7) |
| `call:haiku` | **79.9** | 12.0 | 61.9 to 95.5 | 10 | 77.8 (n 3) | 80.8 (n 7) |
| `swarm:cheap` | **77.3** | 9.3 | 62.3 to 91.7 | 10 | 76.2 (n 3) | 77.7 (n 7) |
| `swarm:dev` | **55.7** | 7.7 | 38.5 to 65.9 | 10 | 55.0 (n 3) | 56.0 (n 7) |
| `call:local-fast` | **50.0** | 10.4 | 31.0 to 60.6 | 8 | 44.6 (n 2) | 51.7 (n 6) |

## Answers at 100 %

| Arm | Answers with every score at 100 % | Single scores at 100 % |
|---|---|---|
| `call:sonnet` | 1 of 10 | 3 of 20 |
| `call:haiku` | 0 of 10 | 2 of 20 |
| `swarm:cheap` | 0 of 30 | 0 of 60 |
| `swarm:dev` | 0 of 30 | 0 of 60 |
| `call:local-fast` | 0 of 8 | 0 of 16 |

## Run to run

How far the same swarm moves between runs on the same problem. Pooled SD: the root of the mean within-problem variance of a run’s score. Range: highest run minus lowest.

| Swarm arm | Problems with two or more runs | Pooled SD | Mean range | Largest range |
|---|---|---|---|---|
| `swarm:cheap` | 10 | 5.0 | 8.5 | 16.7 (teen-reading-programme) |
| `swarm:dev` | 10 | 6.4 | 10.8 | 22.7 (eu-log-retention) |

| Problem | `swarm:cheap` runs (SD, range) | `swarm:dev` runs (SD, range) |
|---|---|---|
| mobile-release-cadence | 79.8 / 81.0 / 90.5 (5.9, 10.7) | 58.3 / 61.9 / 66.7 (4.2, 8.3) |
| local-first-sync | 80.6 / 80.6 / 77.8 (1.6, 2.8) | 47.2 / 66.7 / 58.3 (9.8, 19.4) |
| api-rate-limiting | 86.1 / 94.4 / 94.4 (4.8, 8.3) | 56.9 / 63.9 / 61.1 (3.5, 6.9) |
| oidc-migration | 67.9 / 59.5 / 59.5 (4.8, 8.3) | 40.5 / 33.3 / 41.7 (4.5, 8.3) |
| flaky-test-suite | 78.6 / 78.6 / 73.8 (2.7, 4.8) | 58.3 / 54.8 / 61.9 (3.6, 7.1) |
| confidential-llm-summaries | 78.8 / 72.7 / 74.2 (3.2, 6.1) | 56.1 / 53.0 / 51.5 (2.3, 4.5) |
| eu-log-retention | 89.4 / 93.9 / 86.4 (3.8, 7.6) | 47.0 / 69.7 / 57.6 (11.4, 22.7) |
| teen-reading-programme | 78.6 / 81.0 / 64.3 (9.0, 16.7) | 69.0 / 54.8 / 73.8 (9.9, 19.0) |
| onboarding-dropoff | 74.4 / 62.8 / 65.4 (6.1, 11.5) | 52.6 / 50.0 / 48.7 (2.0, 3.8) |
| monorepo-decision | 69.0 / 67.9 / 76.2 (4.5, 8.3) | 47.6 / 52.4 / 54.8 (3.6, 7.1) |

## The judge against itself

The same answer scored twice by the same judge with the same prompt: the absolute difference between the two scores, in points.

| Arm | Answers scored twice | Mean difference | Largest |
|---|---|---|---|
| `call:sonnet` | 10 | 4.3 | 16.7 |
| `call:haiku` | 10 | 3.7 | 13.9 |
| `swarm:cheap` | 30 | 3.4 | 17.9 |
| `swarm:dev` | 30 | 4.1 | 23.1 |
| `call:local-fast` | 8 | 2.9 | 11.1 |
| **All** | 88 | 3.7 | 23.1 |

## Every arm, per problem

A call arm’s cell is its one answer’s score; a swarm arm’s is the mean of its runs, with the lowest and highest run.

| Problem | `call:sonnet` | `call:haiku` | `swarm:cheap` | `swarm:dev` | `call:local-fast` |
|---|---|---|---|---|---|
| mobile-release-cadence | 97.6 | 94.0 | 83.7 (79.8 to 90.5) | 62.3 (58.3 to 66.7) | 57.1 |
| local-first-sync | 87.5 | 80.6 | 79.6 (77.8 to 80.6) | 57.4 (47.2 to 66.7) | 47.2 |
| api-rate-limiting (dev) | 100.0 | 93.1 | 91.7 (86.1 to 94.4) | 60.6 (56.9 to 63.9) | 58.3 |
| oidc-migration (dev) | 82.1 | 61.9 | 62.3 (59.5 to 67.9) | 38.5 (33.3 to 41.7) | 31.0 |
| flaky-test-suite | 89.3 | 73.8 | 77.0 (73.8 to 78.6) | 58.3 (54.8 to 61.9) | 57.1 |
| confidential-llm-summaries | 84.8 | 78.8 | 75.3 (72.7 to 78.8) | 53.5 (51.5 to 56.1) | 60.6 |
| eu-log-retention | 97.0 | 95.5 | 89.9 (86.4 to 93.9) | 58.1 (47.0 to 69.7) | 48.5 |
| teen-reading-programme (dev) | 85.7 | 78.6 | 74.6 (64.3 to 81.0) | 65.9 (54.8 to 73.8) | — |
| onboarding-dropoff | 82.1 | 80.8 | 67.5 (62.8 to 74.4) | 50.4 (48.7 to 52.6) | 39.7 |
| monorepo-decision | 82.1 | 61.9 | 71.0 (67.9 to 76.2) | 51.6 (47.6 to 54.8) | — |
| **Mean** | **88.8** | **79.9** | **77.3** | **55.7** | **50.0** |

## `swarm:cheap` against `call:haiku`

The swarm beside one call of the model that writes its answer. Δ is the swarm’s mean minus the call’s score.

| Problem | Call (its scores) | Run 1 | Run 2 | Run 3 | Swarm mean | Δ | Runs above the call |
|---|---|---|---|---|---|---|---|
| mobile-release-cadence | 94.0 (88.1, 100.0) | 79.8 | 81.0 | 90.5 | 83.7 | -10.3 | 0 of 3 |
| local-first-sync | 80.6 (80.6, 80.6) | 80.6 | 80.6 | 77.8 | 79.6 | -0.9 | 0 of 3 |
| api-rate-limiting (dev) | 93.1 (86.1, 100.0) | 86.1 | 94.4 | 94.4 | 91.7 | -1.4 | 2 of 3 |
| oidc-migration (dev) | 61.9 (61.9, 61.9) | 67.9 | 59.5 | 59.5 | 62.3 | +0.4 | 1 of 3 |
| flaky-test-suite | 73.8 (73.8, 73.8) | 78.6 | 78.6 | 73.8 | 77.0 | +3.2 | 2 of 3 |
| confidential-llm-summaries | 78.8 (78.8, 78.8) | 78.8 | 72.7 | 74.2 | 75.3 | -3.5 | 0 of 3 |
| eu-log-retention | 95.5 (93.9, 97.0) | 89.4 | 93.9 | 86.4 | 89.9 | -5.6 | 0 of 3 |
| teen-reading-programme (dev) | 78.6 (78.6, 78.6) | 78.6 | 81.0 | 64.3 | 74.6 | -4.0 | 1 of 3 |
| onboarding-dropoff | 80.8 (76.9, 84.6) | 74.4 | 62.8 | 65.4 | 67.5 | -13.2 | 0 of 3 |
| monorepo-decision | 61.9 (61.9, 61.9) | 69.0 | 67.9 | 76.2 | 71.0 | +9.1 | 3 of 3 |

Over 10 problems: mean Δ **-2.6** points (SD 6.4, standard error 2.0); the swarm is ahead on 3, behind on 7, level on 0; 9 of 30 single runs scored above the call. For scale: the swarm’s run-to-run pooled SD is 5.0 points, and the judge’s mean difference between its two scores is 3.4 on the swarm’s answers and 3.7 on the call’s.

## `swarm:dev` against `call:local-fast`

The swarm beside one call of the model that writes its answer. Δ is the swarm’s mean minus the call’s score.

| Problem | Call (its scores) | Run 1 | Run 2 | Run 3 | Swarm mean | Δ | Runs above the call |
|---|---|---|---|---|---|---|---|
| mobile-release-cadence | 57.1 (57.1, 57.1) | 58.3 | 61.9 | 66.7 | 62.3 | +5.2 | 3 of 3 |
| local-first-sync | 47.2 (47.2, 47.2) | 47.2 | 66.7 | 58.3 | 57.4 | +10.2 | 2 of 3 |
| api-rate-limiting (dev) | 58.3 (52.8, 63.9) | 56.9 | 63.9 | 61.1 | 60.6 | +2.3 | 2 of 3 |
| oidc-migration (dev) | 31.0 (28.6, 33.3) | 40.5 | 33.3 | 41.7 | 38.5 | +7.5 | 3 of 3 |
| flaky-test-suite | 57.1 (57.1, 57.1) | 58.3 | 54.8 | 61.9 | 58.3 | +1.2 | 2 of 3 |
| confidential-llm-summaries | 60.6 (60.6, 60.6) | 56.1 | 53.0 | 51.5 | 53.5 | -7.1 | 0 of 3 |
| eu-log-retention | 48.5 (48.5, 48.5) | 47.0 | 69.7 | 57.6 | 58.1 | +9.6 | 2 of 3 |
| teen-reading-programme (dev) | — | 69.0 | 54.8 | 73.8 | 65.9 | — | — |
| onboarding-dropoff | 39.7 (43.6, 35.9) | 52.6 | 50.0 | 48.7 | 50.4 | +10.7 | 3 of 3 |
| monorepo-decision | — | 47.6 | 52.4 | 54.8 | 51.6 | — | — |

Over 8 problems: mean Δ **+4.9** points (SD 6.0, standard error 2.1); the swarm is ahead on 7, behind on 1, level on 0; 17 of 24 single runs scored above the call. For scale: the swarm’s run-to-run pooled SD is 6.4 points, and the judge’s mean difference between its two scores is 4.1 on the swarm’s answers and 2.9 on the call’s.

## Limits

- A call arm has one answer per problem, so how far a single call moves from one call to the next is not measured here; a swarm arm’s run-to-run spread is.
- 10 problems. A difference between two arms smaller than about two standard errors of the mean difference is not established by this measurement.
- One judge model, scoring alone against a rubric. Its two scores of one answer differ by the figure above; a single answer’s score is no finer than that.
- Scores at 100 % cannot show a better answer: an arm with many answers at the ceiling is under-measured by this rubric.
