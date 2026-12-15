# Pools of ideas: `idea-pools-rehearsal-1`

Does a team of different local models produce a greater variety of good ideas than its best member alone with the same budget? (ADR-0022.)

- Made 2026-12-15 at commit `5875599`, from `evals/measurements/idea-pools-rehearsal.yaml` (ffa5a087).
- Problems: 3 (0 held out, 3 of the development set).
- An answer holds 8 ideas, a pool 32; 200 output tokens an idea; a slot is drawn 3 times at most.
- Local models sample at temperature 1; every other sampling setting is the model's own.
  - qwen3.8-27b: team member 1: ollama/qwen3.8:27b, not thinking
  - gemma4-31b: team member 2: ollama/gemma4:31b, not thinking
  - mistral-small3.2-24b: team member 3: ollama/mistral-small3.2:24b, not thinking
  - granite4.2-30b: team member 4: ollama/granite4.2:30b, not thinking
  - haiku-think: yardstick: anthropic/claude-haiku-5-5, thinking; everything a member makes
  - rater: `opus` (anthropic/claude-opus-5-5), 4000 output tokens of room for its thinking
  - embedder: `mxbai-embed-large` on the Ollama server
- Ollama 0.40.22: `qwen3.8-27b` is `qwen3.8:27b` 22130167c4c2, Q4_K_M, gguf; `gemma4-31b` is `gemma4:31b` 92808281a855, , safetensors; `mistral-small3.2-24b` is `mistral-small3.2:24b` 5a408ab55df5, Q4_K_M, gguf; `granite4.2-30b` is `granite4.2:30b` be22829aa92a, Q4_K_M, gguf.
  - `qwen3.8-27b` ships with: presence_penalty 0, repeat_penalty 1, temperature 1, top_k 20, top_p 0.95, draft_num_predict 4, min_p 0.
  - `gemma4-31b` ships with: temperature 1, top_k 64, top_p 0.95.
  - `mistral-small3.2-24b` ships with: temperature 0.15.
  - `granite4.2-30b` ships with: temperature 1, top_p 0.95.
- Prompts: `generator.md` v1, `brief-pragmatist.md` v1, `brief-contrarian.md` v1, `brief-outsider.md` v1, `brief-long-view.md` v1, `rater.md` v1, `same-idea.md` v1.
- The same idea: a cosine distance of 0.2249 or less (as fitted in this folder: a rehearsal, not yet fixed); an idea rated 2 or more is good.
- Spent: $0.0199 generating of a cap of $0.1000, $0.3655 on pairs of $0.5000, $0.0393 rating of $0.1400.
- The local models took 1.5 hours by the clock.

## What was made

| Model | Slots | Answered | Void | Open | Draws | Void draws (plain / briefed / list) | Failed | Answers over count (ideas not kept; cut off at their allowance) | Words an idea (median / longest) | Tokens a second | Minutes | Thinking tokens | Cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `haiku-think` | 27 | 27 | 0 | 0 | 28 | 1 (0 / 1 / 0) | 0 | 3 (5; 0) | 47 / 77 | 142.0 | 4.2 | 9206 | $0.0199 |
| `qwen3.8-27b` | 27 | 27 | 0 | 0 | 27 | 0 (0 / 0 / 0) | 0 | 0 (0; 0) | 37 / 64 | 15.8 | 19.1 | 0 | $0.0000 |
| `gemma4-31b` | 27 | 27 | 0 | 0 | 27 | 0 (0 / 0 / 0) | 0 | 0 (0; 0) | 28 / 44 | 20.7 | 12.5 | 0 | $0.0000 |
| `mistral-small3.2-24b` | 27 | 27 | 0 | 0 | 28 | 1 (0 / 0 / 1) | 0 | 1 (1; 0) | 26 / 61 | 16.8 | 15.2 | 0 | $0.0000 |
| `granite4.2-30b` | 27 | 26 | 1 | 0 | 29 | 3 (0 / 0 / 3) | 0 | 1 (2; 0) | 32 / 74 | 13.2 | 44.9 | 0 | $0.0000 |

Void slots, whose pools are void on that problem: day-old-bread: `granite4.2-30b` list.

## The mechanical check of each local model

A member passes when every slot is filled within its draws, no more than about one draw in ten is void, every list is whole, and it does not think when told not to. A member with slots it has not been asked for yet is not complete.

| Model | Check | Slots void | Slots open | Void draws of draws | Lists whole | Thinking with thinking off | What is wrong |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `qwen3.8-27b` | passes | 0 of 27 | 0 | 0 of 27 | 3 of 3 | none | – |
| `gemma4-31b` | passes | 0 of 27 | 0 | 0 of 27 | 3 of 3 | none | – |
| `mistral-small3.2-24b` | passes | 0 of 27 | 0 | 1 of 28 | 3 of 3 | none | – |
| `granite4.2-30b` | **fails** | 1 of 27 | 0 | 3 of 29 | 2 of 3 | none | 1 slots void after 3 draws |

## The same idea: the threshold

426 pairs were judged: 27 the same idea, 399 different, at distances from 0.0181 to 0.3100.
The distance that separates them best is **0.2249** (the middle of the gap from 0.2249 to 0.2250): 85 % of the pairs judged the same are at or under it and 80 % of those judged different are over it, a balanced agreement of 83 %.

| Problem | Sample | Pairs judged | The same | Taken from | Note |
| --- | --- | --- | --- | --- | --- |
| camera-trap-archive | edge-1 | 34 | 2 | pairs of two models from 0.220 up to 0.250 | – |
| camera-trap-archive | edge-2 | 34 | 1 | pairs of two models from 0.250 up to 0.280 | – |
| camera-trap-archive | edge-3 | 34 | 0 | pairs of two models from 0.280 up to 0.310 | – |
| camera-trap-archive | first | 40 | 7 | its 6000 closest pairs | – |
| choir-anniversary | edge-1 | 34 | 0 | pairs of two models from 0.220 up to 0.250 | – |
| choir-anniversary | edge-2 | 34 | 1 | pairs of two models from 0.250 up to 0.280 | – |
| choir-anniversary | edge-3 | 34 | 0 | pairs of two models from 0.280 up to 0.310 | – |
| choir-anniversary | first | 40 | 8 | its 6000 closest pairs | – |
| day-old-bread | edge-1 | 34 | 3 | pairs of two models from 0.220 up to 0.250 | – |
| day-old-bread | edge-2 | 34 | 0 | pairs of two models from 0.250 up to 0.280 | – |
| day-old-bread | edge-3 | 34 | 0 | pairs of two models from 0.280 up to 0.310 | – |
| day-old-bread | first | 40 | 5 | its 6000 closest pairs | – |

Whether one distance means the same for two ideas of one model as for two ideas of different models: pairs judged the same, of those judged, by how far apart they are. A model's own turn of phrase can bring its different ideas close, and the same idea in two models' words can sit further apart; where the two columns differ in a band, one line merges one kind of pair more readily than the other.

| Distance | Two ideas of one model | Two ideas of different models |
| --- | --- | --- |
| 0.000 to 0.180 | 5 of 11 | 9 of 19 |
| 0.180 to 0.281 | 0 of 21 | 13 of 279 |
| 0.281 and over | – | 0 of 96 |

## Ratings

64 of 1408 ideas are rated, in 1 batches of 23 planned.
The rater thought 0 to 0 tokens a batch (median 0); a batch cost $0.0393 on average.

| Model | Answers | Ideas rated | Rated 0 | Rated 1 | Rated 2 | Rated 3 | Mean |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `haiku-think` | plain | 5 | 0 % | 0 % | 60 % | 40 % | 2.40 |
| `haiku-think` | briefed | 4 | 0 % | 25 % | 50 % | 25 % | 2.00 |
| `haiku-think` | list | 6 | 0 % | 17 % | 67 % | 17 % | 2.00 |
| `qwen3.8-27b` | plain | 7 | 14 % | 29 % | 57 % | 0 % | 1.43 |
| `qwen3.8-27b` | briefed | 5 | 20 % | 40 % | 40 % | 0 % | 1.20 |
| `qwen3.8-27b` | list | 5 | 40 % | 40 % | 20 % | 0 % | 0.80 |
| `gemma4-31b` | plain | 5 | 0 % | 20 % | 80 % | 0 % | 1.80 |
| `gemma4-31b` | briefed | 5 | 0 % | 0 % | 80 % | 20 % | 2.20 |
| `gemma4-31b` | list | 5 | 20 % | 60 % | 20 % | 0 % | 1.00 |
| `mistral-small3.2-24b` | plain | 6 | 50 % | 17 % | 33 % | 0 % | 0.83 |
| `mistral-small3.2-24b` | briefed | 1 | 0 % | 100 % | 0 % | 0 % | 1.00 |
| `mistral-small3.2-24b` | list | 1 | 100 % | 0 % | 0 % | 0 % | 0.00 |
| `granite4.2-30b` | plain | 4 | 25 % | 50 % | 25 % | 0 % | 1.00 |
| `granite4.2-30b` | briefed | 5 | 20 % | 60 % | 20 % | 0 % | 1.00 |

## Every pool (not rated yet)

Mean over problems ± the spread between problems. A team arm is the mean of its four pools on each problem.

| Pool | Pools a problem | Problems | Distinct ideas | Mean distance |
| --- | --- | --- | --- | --- |
| `haiku-think` alone, plain | 1 | 3 | 12.7 ± 0.6 | 0.287 ± 0.039 |
| `haiku-think` alone, briefed | 1 | 3 | 20.7 ± 2.1 | 0.330 ± 0.033 |
| `haiku-think` alone, list of 32 | 1 | 3 | 25.0 ± 4.0 | 0.338 ± 0.035 |
| `qwen3.8-27b` alone, plain | 1 | 3 | 19.3 ± 2.1 | 0.322 ± 0.014 |
| `qwen3.8-27b` alone, briefed | 1 | 3 | 26.0 ± 2.0 | 0.381 ± 0.020 |
| `qwen3.8-27b` alone, list of 32 | 1 | 3 | 25.3 ± 2.1 | 0.345 ± 0.011 |
| `gemma4-31b` alone, plain | 1 | 3 | 16.3 ± 2.9 | 0.350 ± 0.025 |
| `gemma4-31b` alone, briefed | 1 | 3 | 23.0 ± 5.6 | 0.376 ± 0.017 |
| `gemma4-31b` alone, list of 32 | 1 | 3 | 29.3 ± 2.1 | 0.387 ± 0.005 |
| `mistral-small3.2-24b` alone, plain | 1 | 3 | 14.7 ± 2.5 | 0.293 ± 0.002 |
| `mistral-small3.2-24b` alone, briefed | 1 | 3 | 20.7 ± 2.3 | 0.338 ± 0.009 |
| `mistral-small3.2-24b` alone, list of 32 | 1 | 3 | 18.3 ± 4.9 | 0.326 ± 0.021 |
| `granite4.2-30b` alone, plain | 1 | 3 | 18.7 ± 1.2 | 0.334 ± 0.024 |
| `granite4.2-30b` alone, briefed | 1 | 3 | 26.3 ± 0.6 | 0.380 ± 0.021 |
| `granite4.2-30b` alone, list of 32 | 1 | 2 | 24.5 ± 3.5 | 0.355 ± 0.014 |
| plain team | 4 | 3 | 21.5 ± 1.6 | 0.338 ± 0.012 |
| team | 4 | 3 | 26.0 ± 1.5 | 0.377 ± 0.018 |

## Limits

- One rater, each idea rated once and without reasons: how far the rater agrees with itself is not measured.
- "The same idea" is a distance between embeddings at one threshold. It is a proxy, checked against a sample of pairs.
- A team pool and a member's briefed pool share a quarter of their ideas, so the two sides of the verdict are not independent.
- 3 problems is a small sample. The line is two standard errors; the usual bar is about 2.3 for ten problems, and higher for fewer.
- Only the pool is measured. Nothing here says whether the good ideas in a pool would be found and chosen.

