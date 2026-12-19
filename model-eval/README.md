# Local model evaluation

Measures, on the computer where Ollama runs, how the local models do on WorkTrace's own tasks, next to the rule-based approaches the app uses today:

- **Extraction** from English, Hinglish and Hindi meetings, scored against hand-written expected items (found, type, owner, deadline), using the AI service's real prompt and quote verification.
- **Understanding unusual questions** (40 phrasings, including Hinglish), compared with the rules parser.
- **Meaning-based search** with an embedding model, compared with PostgreSQL keyword search on the same lines.
- **Assistant phrasing**, checked with the same number-and-link validation the API applies.

`baseline_rules_intents.json` and `baseline_fts.json` hold the rules parser's and PostgreSQL's answers for the same inputs. Nothing leaves the computer: the only network calls go to Ollama.

## Run

```
cd ai-service
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
cd ..\model-eval
..\ai-service\.venv\Scripts\python run_eval.py
```

Results are written to `model-eval/results/report.md` and `results.json`. The latest run is kept in [`RESULTS.md`](RESULTS.md).
