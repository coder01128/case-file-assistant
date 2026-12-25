# Case File Assistant

A retrieval-augmented generation (RAG) demo: ask natural-language questions about 300 synthetic personal injury case files (1,096 documents) and get answers grounded in the data. Every answer comes with clickable citations that highlight the exact sentence or record line used, and a **"How this was answered"** panel showing which tool ran and why, the filters, how many records were checked, the passages retrieved with similarity scores, and the time taken.

**Live:** https://case-file-assistant.vercel.app · **Eval scores:** https://case-file-assistant.vercel.app/evals.html

## Results: before and after

37 eval questions with expected answers computed from [`scripts/cases.json`](scripts/cases.json). Retrieval and answer are scored separately:

- **Retrieval** passes when the evidence the answer needs, for every case involved, reached the model.
- **Answer** passes when the final answer is right. Values are matched as text. For case lists and numbers, a small model reads which cases or figure the answer gives, **without seeing the expected result**, and code compares them. A small LLM judge (`claude-haiku-5-5`) decides only the "the files don't hold this" questions. Every run in this README is scored with the same graders.

<!-- EVAL_TABLE_START -->
| Metric | Before: original pipeline | After: new pipeline (live) |
|---|---|---|
| **Answer correct** | 12/37 (32.4%) | 37/37 (100%) |
| **Retrieval (evidence reached the model)** | 6/32 (18.8%) | 32/32 (100%) |
| single facts: answer / retrieval | 6/10 (60%) / 6/10 (60%) | 10/10 (100%) / 10/10 (100%) |
| filters: answer / retrieval | 0/10 (0%) / 0/10 (0%) | 10/10 (100%) / 10/10 (100%) |
| totals: answer / retrieval | 0/7 (0%) / 0/7 (0%) | 7/7 (100%) / 7/7 (100%) |
| follow-ups: answer / retrieval | 1/5 (20%) / 0/5 (0%) | 5/5 (100%) / 5/5 (100%) |
| unanswerable: answer / retrieval | 5/5 (100%) / n/a | 5/5 (100%) / n/a |
| Median latency | 3.1 s | 3.6 s |
| Eval run cost (pipeline) | $0.2107 | $0.0247 |
| Average cost per question | $0.0057 | $0.0007 |
| Model | `claude-sonnet-4-6` | `claude-haiku-5-5` |
<!-- EVAL_TABLE_END -->

Both pipelines ran on the same 300 cases, using an in-memory copy of the database ([`evals/local-db.js`](evals/local-db.js): same rows, same embeddings, exact search).

**Design or model?** On the first version of the library (30 cases), the new pipeline scored 37/37 on three different models: the original `claude-sonnet-4-6`, `claude-opus-5-6` and the small `claude-haiku-5-5`. So the gain comes from the design (tool routing, structured records, exact search), not from the model. The live site runs `claude-haiku-5-5`, at under a tenth of a cent per question; Opus cost about 2.3 cents.

### Beyond the main eval: 948 generated questions

37 questions is a small set, so [`evals/generated.js`](evals/generated.js) builds 948 more from the case data, covering every field, filter value and case. One run on the live model:

| Category | Answers correct | Retrieval | Every case or total cited |
|---|---|---|---|
| single facts | 299/300 | 300/300 | 292/300 |
| filters | 119/119 | 119/119 | 112/119 |
| counts | 106/106 | 106/106 | 106/106 |
| totals | 102/102 | 102/102 | 102/102 |
| rankings | 21/21 | 21/21 | 21/21 |
| follow-ups | 68/68 | 68/68 | 67/68 |
| document search | 164/169 | 169/169 | 161/169 |
| unanswerable | 63/63 | n/a | n/a |
| **All** | **942/948 (99.4%)** | **885/885 (100%)** | **861/885 (97.3%)** |

- **The six failures.** Three are right answers in other words ("about half a year, roughly six months"). Three are real, all in document search across cases: two named only one of the matching clients, and one included a case that didn't belong.
- **Long lists.** Up to 25 matches are listed in full. Above that, the answer gives the exact count and the first 10, and the page shows every match under Sources. The graders check it that way: exact count, no wrong case, and the sample marked as partial.
- **Document search finds the closest passages, not all of them.** For "which clients …" questions about things only the documents say, an answer passes if every client named is right and at least three are found. A ranking over document text ("who has the longest prognosis?") can't be guaranteed, and the assistant is told to say so. Kinds of injury are searched across every record, so those lists are complete.
- **Document-only set:** 13/13. **Held-out set** ([`evals/holdout.js`](evals/holdout.js), synonyms, typos, ambiguous names, a median, a false premise): 25/25. Expected answers were recomputed for 300 cases, and one question (the longest prognosis) now also accepts an answer that says the ranking may be incomplete.
- **Testing the grader:** [`evals/validate-grader.js`](evals/validate-grader.js) runs it on answers an independent text check also finds correct, and on copies with an error put in. It passed 137 of 137 correct answers and caught 173 of 173 errors.
- **Copied record lines:** Haiku tends to repeat the line it cites. [`lib/tidy.js`](lib/tidy.js) removes a copy when the answer has already stated the fact, and keeps its citation.

### What going from 30 to 300 cases broke

| Problem at 300 cases | Fix |
|---|---|
| Lists of 25 or more cases took over 10 seconds and could be cut off silently at the output limit | Exact count plus a sample above 25, full list on the page, and a notice if an answer is ever cut |
| "Which clients have neck injuries?" relied on the top 10 passages | `query_cases` can search the injury description of every record |
| "How many of those had surgery?" after a long list counted only the 10 cases shown | Follow-ups re-run the original filter over every match |
| A surname can match many clients, and only the first 5 were returned | All matching clients are listed, and the assistant asks which one is meant |

**Limits.** This is a demo-scale check, not a benchmark. The cases are synthetic. The documents are built from many varied sentences, but they are still short, clean and generated, and the generated questions follow templates, so a high score shows reliability on this data, not performance on messy real files. The questions were written and reviewed by the same author, and some expected answers, wording checks and grading rules were corrected after reading failed answers.

Results: `evals/results/`. Runs on the original 30-case library are in `evals/results/30-cases/`.

### Why the original pipeline failed

| Problem (confirmed in code) | Effect | Fix |
|---|---|---|
| Top 5 chunks only, deduped per case | Any count, total or "which cases" question over more than 5 cases was silently incomplete (filters 0/10, totals 0/7) | `query_cases` tool runs fixed filters and aggregations over **every** case row |
| Narratives often omit law firm, status, funding; `metadata` never reached the model | Single-fact questions about those fields failed | `cases` table with structured fields; `get_case` returns the full record |
| ivfflat index (`lists = 20`) on ~100 rows (the original library) | Approximate search can skip the list holding the answer | Index removed; exact cosine search (instant at this size) |
| Random generator, `cases.json` gitignored | Results could not be reproduced | Seeded PRNG, `cases.json` committed, idempotent seeding |
| No conversation history | "Who performed it?" had no referent (follow-ups 1/5) | Last 3 Q/A pairs sent with each question |
| No rate limit, CORS `*` | Anyone could spend the API budget | Per-visitor rate limits and a daily spend cap in Supabase; CORS allowlist; 500-char limit |

## How it works

```
Browser ──POST /api/query { question, history }──▶ Vercel function
   CORS allowlist → length check → rate limit (Supabase) → reserve spend (Supabase)
                                   │
                                   ▼
                        Claude (claude-haiku-5-5) chooses tools
        ┌───────────────────────┬──────────────────────┬─────────────────────────┐
        │ query_cases           │ get_case             │ search_documents        │
        │ fixed filters +       │ one case: record +   │ embed (OpenAI) → exact  │
        │ count/sum/avg/max     │ all its passages     │ pgvector top-k          │
        │ over ALL rows         │                      │                         │
        └───────────────────────┴──────────────────────┴─────────────────────────┘
                                   │ results as search_result blocks
                                   ▼
            Answer with citations (exact sentences) + trace of what ran
```

- **No model-written SQL.** `query_cases` accepts only enumerated filter values (law firms, statuses, accident types, doctors…), date and amount ranges, and a fixed set of aggregations. Inputs are validated; invalid values go back to Claude as a tool error so it can correct itself.
- **Citations are native.** Tool results are sent as Claude [`search_result`](https://platform.claude.com/docs/en/build-with-claude/search-results) blocks, split into sentences or record lines. Each citation names the exact block range, which the UI highlights. When an answer has no citation, the UI says so.
- **Contextual chunk headers.** Each document chunk is embedded with a `Case | Client | Document type` header, because paragraphs like "The case is being handled by…" don't say whose case it is.
- **Honest trace.** The panel shows only what was recorded during the run: the tool Claude chose and its one-line stated reason, the filters applied, records checked versus matched, the passages retrieved with similarity scores, and the time and cost of each step.

## Tech stack

| Layer | Technology |
|---|---|
| Data | Supabase Postgres: `cases` (structured), `case_documents` (chunks + pgvector) |
| Embeddings | OpenAI `text-embedding-3-small` (1536 dims) |
| Generation and routing | Claude `claude-haiku-5-5` with tool use and search-result citations (any Claude model via `CLAUDE_MODEL`) |
| Abuse controls | Supabase tables + functions: rate limits, daily spend cap |
| Front end | Vanilla HTML/JS, single files, no build step |
| Hosting | Vercel (static + one serverless function), auto-deployed from GitHub |

## Security and cost controls

- API keys live only in Vercel environment variables. No script prints keys, and logged errors are passed through a redactor.
- Row level security is on for every table with no policies, and the database functions are executable by `service_role` only. The browser never talks to Supabase.
- Per visitor (salted hash of the IP, never stored raw): 6 questions a minute, 60 a day.
- A daily spend cap (default $3) is enforced atomically: each request reserves $0.25 before calling any model and settles to the real cost afterwards.
- CORS allows only `https://case-file-assistant.vercel.app` (configurable with `ALLOWED_ORIGINS`). Questions are capped at 500 characters.

## Run it yourself

1. Supabase → SQL Editor → run [`setup-database.sql`](setup-database.sql). It is safe to re-run and documents every environment variable.
2. Copy `.env.example` to `.env` and fill in the four keys.
3. Install and seed:
   ```
   npm install
   node scripts/generate-cases.js   # optional: cases.json is committed and identical
   node scripts/seed-database.js    # idempotent; re-embeds only changed text
   ```
4. Evals:
   ```
   # --db local tests on an in-memory copy of the database; leave it out to use Supabase
   node evals/run.js --pipeline baseline --db local
   node evals/run.js --pipeline current --db local
   node evals/run.js --set docs --db local        # document-only questions
   node evals/run.js --set generated --db local --concurrency 50   # about $0.60
   node evals/holdout.js --local       # held-out questions
   node evals/summarize.js current-sonnet46 current-opus56
   ```
5. Deploy: import the repo in Vercel, set the environment variables, and push to `main`. Don't use the Vercel CLI.

For local UI testing, `node scripts/local-server.js` serves the pages and the real API handler at http://127.0.0.1:3000.

## Repo structure

```
setup-database.sql     schema, functions, RLS, env vars (single source of truth)
index.html             chat UI
evals.html             eval scores page
api/query.js           serverless entry: guards + pipeline
lib/                   pipeline, tools, answer cleanup, guards, pricing, vocab, redaction
scripts/               generator, seeder, cases.json, local server
evals/                 questions, graders, runner, results
```
