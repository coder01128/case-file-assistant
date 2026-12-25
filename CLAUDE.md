# Case File Assistant

## What this is

RAG demo: a chat interface where users ask natural-language questions about 300 synthetic personal injury case files (1,096 documents) and get answers grounded in the data, with clickable citations and a "How this was answered" panel on every answer.

Portfolio evidence for job applications — not a production system. Pragmatic choices over perfect architecture.

## Stack

- **Supabase** — Postgres + pgvector (exact cosine search, no ANN index), plus rate-limit and spend tables
- **OpenAI `text-embedding-3-small`** — embeddings (1536 dims)
- **Claude API (`claude-haiku-5-5`, effort `low`)** — tool routing + answer with `search_result` citations. Override with `CLAUDE_MODEL`. Same eval score as Opus 5.6 at a small fraction of the cost (~$0.0007 vs ~$0.023 a question).
- **Vanilla HTML/JS** — `index.html` (chat) and `evals.html` (scores), no build step
- **Vercel** — static hosting + serverless function `api/query.js`

## Repo structure

```
setup-database.sql        ← SINGLE SOURCE OF TRUTH: tables, functions, RLS, env var names
index.html                ← chat UI (CSS/JS inline)
evals.html                ← eval scores page (reads evals/results/summary.json)
api/query.js              ← Vercel function: CORS → validation → rate limit → spend cap → pipeline
lib/
  pipeline.js             ← Claude tool loop, citations, answer trace
  tools.js                ← query_cases / get_case / search_documents (definitions + executors)
  tidy.js                 ← drops source lines the answer repeats word for word, keeps their citations
  guard.js                ← rate limit, daily spend cap, allowed origins
  pricing.js              ← token prices for cost tracking
  vocab.js                ← enum values shared by the generator and the tools
  redact.js               ← strips key-like strings from logged errors
scripts/
  generate-cases.js       ← seeded generator → scripts/cases.json (committed); first 30 cases never change
  more-cases.js           ← cases 31–300: varied documents, plus `facts` (document-only values for the evals)
  chunks.js               ← cases → passages, shared by the seeder and evals/local-db.js
  seed-database.js        ← idempotent seed (--legacy = original chunking, for the baseline eval)
  local-server.js         ← local UI testing only (not the Vercel CLI)
evals/
  questions.js            ← 37 main questions + 13 document-only (DOC_QUESTIONS), expected answers computed from cases.json
  generated.js            ← 948 questions generated from cases.json: every field, filter value and case
  extract.js              ← reads which cases / figure an answer presents, without seeing the expected result
  validate-grader.js      ← checks the grader on reviewed answers and on the same answers with errors put in
  grade.js                ← retrieval, answer and citation graders (LLM judge only for unanswerable)
  run.js                  ← node evals/run.js --pipeline baseline|current [--set main|docs|generated] [--db local] [--repeat 3] [--label x]
  local-db.js             ← in-memory copy of the database, so new cases can be tested before seeding the live one
  test-tidy.js            ← offline tests for lib/tidy.js
  holdout.js              ← 25 held-out questions written after the build (overfitting check)
  regrade.js              ← re-score saved answers after a grader fix
  summarize.js            ← writes evals/results/summary.json + README table
  results/30-cases/       ← runs on the original 30-case library (incl. Sonnet and Opus); don't regrade them against today's cases.json
  baseline-pipeline.js    ← the original pipeline, frozen, for the "before" score
```

## Database (see setup-database.sql for exact definitions)

- `cases` — one row per case, structured fields (law firm, statuses, funding, doctor…)
- `case_documents` — one row per document chunk; unique `(case_id, doc_type, chunk_index)`; `content_hash` skips re-embedding unchanged text
- `rate_limits`, `daily_spend` — abuse controls
- RPC: `search_chunks` (exact top-k + `total_compared`), `match_documents` (legacy, baseline only), `hit_rate_limit`, `reserve_spend`, `adjust_spend`, `get_spend_today`
- RLS enabled on every table with no policies; functions executable by `service_role` only

## Query pipeline

```
POST /api/query { question, history? }  (history = last 3 Q/A pairs, in memory on the client)
  → Claude picks tools (each call carries a one-line "reason"):
      query_cases       fixed filters + aggregations over ALL case rows (never model-written SQL); over 25 matches = count + first 10, rest in `more_rows` for the page
      get_case          one case's record + all its passages
      search_documents  embed → search_chunks (exact) → top passages with similarity
  → tool results returned as search_result blocks → Claude answers with citations
  → { answer_blocks (text + citations), sources, cited, trace }
```

## Build constraints

- Single-file HTML pages. No React, no bundler.
- API keys NEVER in client code; never printed or logged (use `redact()` for error output).
- No localStorage — conversation history lives in page memory only.
- 4.5:1 contrast minimum, 13px minimum font, hover state on everything clickable, stable `data-testid`s on input, send button, answer, panel.
- **Deploy via `git push` to main only.** NEVER run any `vercel` CLI command.
- The database is shared with the live site: seeding new cases and pushing the matching code go together.
- After changing data, prompt or tools: re-run `node evals/run.js --pipeline current`, then `node evals/summarize.js current-sonnet46 current-opus56`, and update the README table.

## Environment variables

Required: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`.
Optional (defaults in setup-database.sql header): `ALLOWED_ORIGINS`, `DAILY_SPEND_CAP_USD`, `RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_PER_DAY`, `RATE_LIMIT_SALT`, `CLAUDE_MODEL`, `CLAUDE_EFFORT`.
