# Case File Assistant

A retrieval-augmented generation (RAG) demo: ask natural-language questions about 30 synthetic personal injury case files and get answers grounded in the data. Every answer comes with clickable citations that highlight the exact sentence or record line used, and a **"How this was answered"** panel showing which tool ran and why, the filters, how many records were checked, the passages retrieved with similarity scores, and the time taken.

**Live:** https://case-file-assistant.vercel.app · **Eval scores:** https://case-file-assistant.vercel.app/evals.html

## Results: before and after

37 eval questions with expected answers computed from [`scripts/cases.json`](scripts/cases.json). Retrieval and answer are scored separately:

- **Retrieval** passes when the evidence the answer needs, for every case involved, reached the model.
- **Answer** passes when the final answer is right. Values, numbers and case lists are checked exactly; a small LLM judge (`claude-haiku-5-5`) is used only for "the files don't hold this" questions.

<!-- EVAL_TABLE_START -->
| Metric | Before: original pipeline | After: new pipeline (live) | New pipeline, original model | New pipeline, Opus |
|---|---|---|---|---|
| **Answer correct** | 12/37 (32.4%) | 37/37 (100%) | 37/37 (100%) | 37/37 (100%) |
| **Retrieval (evidence reached the model)** | 7/32 (21.9%) | 32/32 (100%) | 30/32 (93.8%) | 32/32 (100%) |
| single facts: answer / retrieval | 6/10 (60%) / 6/10 (60%) | 10/10 (100%) / 10/10 (100%) | 10/10 (100%) / 10/10 (100%) | 10/10 (100%) / 10/10 (100%) |
| filters: answer / retrieval | 1/10 (10%) / 1/10 (10%) | 10/10 (100%) / 10/10 (100%) | 10/10 (100%) / 10/10 (100%) | 10/10 (100%) / 10/10 (100%) |
| totals: answer / retrieval | 0/7 (0%) / 0/7 (0%) | 7/7 (100%) / 7/7 (100%) | 7/7 (100%) / 7/7 (100%) | 7/7 (100%) / 7/7 (100%) |
| follow-ups: answer / retrieval | 0/5 (0%) / 0/5 (0%) | 5/5 (100%) / 5/5 (100%) | 5/5 (100%) / 3/5 (60%) | 5/5 (100%) / 5/5 (100%) |
| unanswerable: answer / retrieval | 5/5 (100%) / n/a | 5/5 (100%) / n/a | 5/5 (100%) / n/a | 5/5 (100%) / n/a |
| Median latency | 3.2 s | 4.6 s | 6.0 s | 5.0 s |
| Eval run cost (pipeline) | $0.1958 | $0.0293 | $0.5454 | $0.8667 |
| Average cost per question | $0.0053 | $0.0008 | $0.0147 | $0.0234 |
| Model | `claude-sonnet-4-6` | `claude-haiku-5-5` | `claude-sonnet-4-6` | `claude-opus-5-6` |
<!-- EVAL_TABLE_END -->

**Design or model?** The new pipeline scores 37/37 on three different models: the original `claude-sonnet-4-6`, `claude-opus-5-6` and the small `claude-haiku-5-5`. So the gain comes from the design (tool routing, structured records, exact search), not from the model. The live site runs `claude-haiku-5-5`: same score as Opus, slightly faster, at about 1/30th of the cost (under a tenth of a cent per question). Retrieval had no misses after the change, so hybrid search and re-ranking were not added.

### Beyond the main eval: document search, citations, overfitting

The main set mostly exercises the record tools: only 1 of its 37 questions needed document search. Three further checks were added afterwards, without changing the pipeline:

| Check | `claude-haiku-5-5` (live) | `claude-opus-5-5` |
|---|---|---|
| **Document-only set** (13 questions whose answers exist only in the documents, including meaning matches such as "neck" for "cervical"): retrieval | 13/13 | 13/13 |
| Document-only set: every needed case cited with a passage holding the fact | 13/13 | 12/13 |
| **Citation coverage on the main set** (every case or total in the answer cited with supporting text) | 26/32 | 32/32 |
| Citations pointing at a case the question is about | 100% main, 96% documents | 100% main, 93% documents |
| Cost per question, main / documents | $0.0007 / $0.0019 | $0.023 / $0.045 |

- **Citations:** no citation on either model pointed at the wrong case; the off-target ones are cases an answer mentions on purpose ("Joseph Anderson: wrist, not forearm, so left off"). Haiku's weak spot is coverage: of its 6 automatic fails, one is a grader miss (a correct citation phrased differently), and on the other 5 answers some claims carry no citation (mostly totals and follow-ups). When an answer has none, the UI says so.
- **Document-only answers:** 9/13 on the automatic check for both models, 13/13 on manual review. The four automatic fails are correct answers that also mention other cases as context, which the strict list grader counts as wrong. The grader was left strict rather than loosened after seeing results.
- **Held-out check for overfitting** ([`evals/holdout.js`](evals/holdout.js)): 25 questions written after the build (synonyms, typos, ambiguous names, thresholds, rankings, a median, a false premise, a document-only ranking). Haiku: 25/25 on manual review, 22/25 automatic (same grader issue).
- **Limits:** 30 synthetic cases with templated documents, one run per question, and the extra questions were written and reviewed by the same author. This is a demo-scale check, not a benchmark.

Results: `evals/results/docs-*.json`, `current-citations.json`, `current-opus55.json`, `holdout-*.json`.

### Why the original pipeline failed

| Problem (confirmed in code) | Effect | Fix |
|---|---|---|
| Top 5 chunks only, deduped per case | Any count, total or "which cases" question over more than 5 cases was silently incomplete (filters 1/10, totals 0/7) | `query_cases` tool runs fixed filters and aggregations over **every** case row |
| Narratives often omit law firm, status, funding; `metadata` never reached the model | Single-fact questions about those fields failed | `cases` table with structured fields; `get_case` returns the full record |
| ivfflat index (`lists = 20`) on ~100 rows | Approximate search can skip the list holding the answer | Index removed; exact cosine search (instant at this size) |
| Random generator, `cases.json` gitignored | Results could not be reproduced | Seeded PRNG, `cases.json` committed, idempotent seeding |
| No conversation history | "Who performed it?" had no referent (follow-ups 0/5) | Last 3 Q/A pairs sent with each question |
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
   node scripts/seed-database.js --legacy && node evals/run.js --pipeline baseline
   node scripts/seed-database.js && node evals/run.js --pipeline current
   node evals/run.js --set docs        # document-only questions
   node evals/holdout.js               # held-out questions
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
lib/                   pipeline, tools, guards, pricing, vocab, redaction
scripts/               generator, seeder, cases.json, local server
evals/                 questions, graders, runner, results
```
