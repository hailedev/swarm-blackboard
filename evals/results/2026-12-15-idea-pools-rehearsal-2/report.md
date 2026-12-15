# Pools of ideas: `idea-pools-rehearsal-2`

Does a team of different local models produce a greater variety of good ideas than its best member alone with the same budget? (ADR-0022.)

- Made 2026-12-15 at commit `5417972`, from `evals/measurements/idea-pools-rehearsal.yaml` (ffa5a087).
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
- Ollama 0.40.22: `granite4.2-30b` is `granite4.2:30b` be22829aa92a, Q4_K_M, gguf; `qwen3.8-27b` is `qwen3.8:27b` 22130167c4c2, Q4_K_M, gguf; `mistral-small3.2-24b` is `mistral-small3.2:24b` 5a408ab55df5, Q4_K_M, gguf; `gemma4-31b` is `gemma4:31b` 92808281a855, , safetensors.
  - `granite4.2-30b` ships with: temperature 1, top_p 0.95.
  - `qwen3.8-27b` ships with: presence_penalty 0, repeat_penalty 1, temperature 1, top_k 20, top_p 0.95, draft_num_predict 4, min_p 0.
  - `gemma4-31b` ships with: temperature 1, top_k 64, top_p 0.95.
  - `mistral-small3.2-24b` ships with: temperature 0.15.
- Prompts: `generator.md` v1, `brief-pragmatist.md` v1, `brief-contrarian.md` v1, `brief-outsider.md` v1, `brief-long-view.md` v1, `rater.md` v1, `same-idea.md` v1.
- The same idea: no threshold yet; an idea rated 2 or more is good.
- Spent: $0.0000 generating of a cap of $0.0100, $0.0000 on pairs, $0.0000 rating.
- The local models took 0.7 hours by the clock.

## What was made

| Model | Slots | Answered | Void | Open | Draws | Void draws (plain / briefed / list) | Failed | Answers over count (ideas not kept; cut off at their allowance) | Words an idea (median / longest) | Tokens a second | Minutes | Thinking tokens | Cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `haiku-think` | 27 | 0 | 0 | 27 | 0 | 0 (0 / 0 / 0) | 0 | 0 (0; 0) | – | – | 0.0 | 0 | $0.0000 |
| `qwen3.8-27b` | 27 | 9 | 0 | 18 | 9 | 0 (0 / 0 / 0) | 0 | 0 (0; 0) | 32 / 53 | 15.0 | 6.2 | 0 | $0.0000 |
| `gemma4-31b` | 27 | 18 | 0 | 9 | 18 | 0 (0 / 0 / 0) | 0 | 0 (0; 0) | 26 / 40 | 20.5 | 8.0 | 0 | $0.0000 |
| `mistral-small3.2-24b` | 27 | 9 | 0 | 18 | 9 | 0 (0 / 0 / 0) | 0 | 0 (0; 0) | 25 / 38 | 16.8 | 4.5 | 0 | $0.0000 |
| `granite4.2-30b` | 27 | 27 | 0 | 0 | 28 | 1 (0 / 0 / 1) | 0 | 0 (0; 0) | 29 / 65 | 13.2 | 23.7 | 0 | $0.0000 |

No slot is void.

Not settled yet: day-old-bread (9 slots), camera-trap-archive (27 slots), choir-anniversary (36 slots).

## The mechanical check of each local model

A member passes when every slot is filled within its draws, no more than about one draw in ten is void, every list is whole, and it does not think when told not to. A member with slots it has not been asked for yet is not complete.

| Model | Check | Slots void | Slots open | Void draws of draws | Lists whole | Thinking with thinking off | What is wrong |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `qwen3.8-27b` | not complete | 0 of 27 | 18 | 0 of 9 | 1 of 3 | none | – |
| `gemma4-31b` | not complete | 0 of 27 | 9 | 0 of 18 | 2 of 3 | none | – |
| `mistral-small3.2-24b` | not complete | 0 of 27 | 18 | 0 of 9 | 1 of 3 | none | – |
| `granite4.2-30b` | passes | 0 of 27 | 0 | 1 of 28 | 3 of 3 | none | – |

## The same idea: the threshold

No pair has been judged yet.

## Ratings

0 of 672 ideas are rated, in 0 batches.

## Pools

Nothing can be said of pools yet: there is no threshold, or no problem has its distances.

