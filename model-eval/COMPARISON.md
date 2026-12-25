# Model comparison

Full reports: [`RESULTS.md`](RESULTS.md) (qwen2.5:3b) and [`RESULTS-qwen2.5-7b.md`](RESULTS-qwen2.5-7b.md).

Same test set, same PC (Windows 11, Ollama 0.40), only the chat model changed. Search uses `nomic-embed-text` in every run.

| Chat model | Items found (of 21) | Hinglish/Hindi (of 11) | Right type | Right owner | Right deadline | Wrong extra items | Time for 5 meetings | Questions understood (of 40) | Rewrites passing checks (of 4) |
|---|---|---|---|---|---|---|---|---|---|
| qwen2.5:3b (default) | 18 | 9 | 10 | 9 | 18 | 0 | 22 s | 32 | 0 |
| gemma3:4b | 18 | 8 | 15 | 13 | 18 | 3 | 76 s | 33 | 3 |
| qwen2.5-coder:7b | 18 | 9 | 17 | 10 | 17 | 0 | 95 s | 31 | 3 |
| qwen2.5:7b | 18 | **11** | 15 | **15** | 18 | 0 | 405 s* | 31 | 2 |

\* qwen2.5:7b was measured on 2026-12-25 while WorkTrace itself was also running on the PC; its speed is not directly comparable with the others (its first meeting includes loading the model).

Rules-only extraction finds 6 of 21 (0 of 11 in Hinglish/Hindi); rules-only question understanding gets 16 of 40.

**What this means**
- Every model finds the same items; larger ones label them better. `qwen2.5:7b` is the most accurate overall: every Hinglish and Hindi item, and the most owners right (15 of 21). `qwen2.5-coder:7b` gets the most types right. Both are 3–4× slower, which matters little because extraction runs in the background and a person reviews every item.
- On this PC `qwen2.5:7b` was the slowest by far (about 4–5× `qwen2.5-coder:7b` in the same size class), so it suits a machine with enough GPU memory for a 4.7 GB model. To use one, set `OLLAMA_MODEL=qwen2.5:7b` (or `gemma3:4b`) in `.env`. The default stays `qwen2.5:3b` because it is fast and is what setup installs.
- Answer rewording stays off (`ASSISTANT_COMPOSE=off`): the rewrites that passed were near-copies of the verified answer, and the one real rewrite turned "promised to finish" into "completed".
