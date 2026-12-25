# Case File Assistant

A retrieval-augmented generation (RAG) demo: ask natural-language questions about 300 synthetic personal injury case files (1,096 documents) and get answers grounded in the data. Every answer comes with clickable citations that highlight the exact sentence or record line used, and a **"How this was answered"** panel showing which tool ran and why, the filters, how many records were checked, the passages retrieved with similarity scores, and the time taken.

**Live:** https://case-file-assistant.vercel.app · **Eval scores:** https://case-file-assistant.vercel.app/evals.html

## Results: a blind test on 1,201 questions

The answering code was locked (by fingerprint) before the test files existed. Then 250 new case files were made, with firms, doctors, jobs, medicines, injuries and accidents the app had never seen. Both versions answered the same questions on the same model (`claude-haiku-5-5`), so the difference comes from the design.

| Questions about | Original version | New version |
|---|---|---|
| single facts | 120/250 | 250/250 |
| what the documents say | 143/269 | 262/269 |
| counts | 2/134 | 133/134 |
| lists | 0/99 | 98/99 |
| totals and averages | 0/136 | 136/136 |
| rankings | 1/16 | 16/16 |
| follow-ups | 10/51 | 51/51 |
| clients with two cases | 0/9 | 8/9 |
| things the files don't hold | 69/69 | 69/69 |
| counts of document facts | 0/61 | 61/61 |
| funding by document fact | 0/35 | 35/35 |
| lists by document fact | 0/63 | 63/63 |
| rankings by document fact | 1/9 | 9/9 |
| **All** | **346/1,201 (28.8%)** | **1,191/1,201 (99.2%)** |

- **Speed and cost (new version):** median 2.2 s and $0.0006 a question, on an in-memory copy of the database.
- **Facts read from the documents:** 977 of 977 correct, none invented.

**How the test was built** ([`evals/blind/`](evals/blind/))
- Code decides the facts, so the right answers are known. A different model (Claude Sonnet 5.6) writes the documents in its own words and in six styles. About half the files contain traps: a medicine that was stopped, an outdated work status, planned sessions, a relative's job.
- 1,182 of the 1,201 questions were reworded one by one, with typos and shorthand. A second model checked that the meaning hadn't changed. The other 19 kept their plain wording.
- Expected answers were fixed and hashed before the run. None was changed afterwards.
- The tested code is commit `f67edcf`. A wording cleanup in `lib/tidy.js` came later and was checked on the development sets only.
- Afterwards, a separate text check of every list and figure marked correct found no wrong passes.

**The ten answers marked wrong.** Six are "which clients had this accident?" lists that missed one or more clients, because the documents describe the same event in different words. One dropped digits from a case ID. One counted a torn Achilles tendon as an ankle injury. One split hairs over whether being hit by a hoof is being kicked. The last is a complete, correct answer that the grader misread; it still counts as wrong.

**Model effort.** The table uses `low`, the app's default. My first run used `medium` by accident, because the shell had set `CLAUDE_EFFORT`. I then ran both versions at both settings and changed nothing in between: the new version got 1,193 (99.3%) at medium, the original 325 (27.1%).

**What the original could never answer.** Funding amounts aren't written in the documents it searched, so it had no chance on those questions. The document questions are the fairer comparison: 143/269 (53.2%) against 262/269 (97.4%).

**Limits.** All files are synthetic, short and clean, and I wrote both the system and the test design. This doesn't show how it would do on scanned or badly formatted files, or on questions from real users.

### Why the design works

Vector search returns the few passages closest to a question. That can't count, total or give a full list. So:

- **Record questions** run as fixed database queries over every case.
- **Facts that exist only in documents** (work status, job, medication, therapy sessions, recovery time, lawyer requests, cause) are read from every document when it is loaded ([`lib/facts.js`](lib/facts.js)). Each case is read twice, and a third read settles any difference. Every fact must quote its source word for word or it is thrown away. "How many clients can't work?" is then an exact count, and the answer says how many files don't mention it.
- **Everything else** in the documents uses vector search.

## Development sets

The app was built and tuned on 300 other case files, so these scores check for regressions and say little about new data. They ran at the app's default effort. In this table the original version runs on its original model. 37 hand-written questions, with retrieval and answer scored separately:

- **Retrieval** passes when the evidence the answer needs, for every case involved, reached the model.
- **Answer** passes when the final answer is right. Values are matched as text. For case lists and numbers, a small model reads which cases or figure the answer gives, **without seeing the expected result**, and code compares them. A small LLM judge (`claude-haiku-5-5`) decides only the "the files don't hold this" questions. The same graders score every run.

<!-- EVAL_TABLE_START -->
| Metric | Before: original pipeline | After: new pipeline |
|---|---|---|
| **Answer correct** | 12/37 (32.4%) | 37/37 (100%) |
| **Retrieval (evidence reached the model)** | 6/32 (18.8%) | 32/32 (100%) |
| single facts: answer / retrieval | 6/10 (60%) / 6/10 (60%) | 10/10 (100%) / 10/10 (100%) |
| filters: answer / retrieval | 0/10 (0%) / 0/10 (0%) | 10/10 (100%) / 10/10 (100%) |
| totals: answer / retrieval | 0/7 (0%) / 0/7 (0%) | 7/7 (100%) / 7/7 (100%) |
| follow-ups: answer / retrieval | 1/5 (20%) / 0/5 (0%) | 5/5 (100%) / 5/5 (100%) |
| unanswerable: answer / retrieval | 5/5 (100%) / n/a | 5/5 (100%) / n/a |
| Median latency | 3.1 s | 2.5 s |
| Eval run cost (pipeline) | $0.2107 | $0.0241 |
| Average cost per question | $0.0057 | $0.0007 |
| Model | `claude-sonnet-4-6` | `claude-haiku-5-5` |
<!-- EVAL_TABLE_END -->

Both pipelines ran on the same 300 cases, using an in-memory copy of the database ([`evals/local-db.js`](evals/local-db.js): same rows, same embeddings, exact search).

**Design or model?** On the first version of the library (30 cases), the new pipeline scored 37/37 on three different models: the original `claude-sonnet-4-6`, `claude-opus-5-6` and the small `claude-haiku-5-5`. So the gain comes from the design (tool routing, structured records, exact search), not from the model. The live site runs `claude-haiku-5-5`, at under a tenth of a cent per question; Opus cost about 2.3 cents.

### Larger development sets

| Set | Answers correct |
|---|---|
| 948 questions generated from the case data ([`evals/generated.js`](evals/generated.js)) | 947/948 (99.9%) |
| 175 questions about document facts over all cases ([`evals/fact-questions.js`](evals/fact-questions.js)) | 175/175 |
| 13 document-only questions | 13/13 |
| 25 questions in different wording ([`evals/holdout.js`](evals/holdout.js)) | 25/25 |

- The 25 were held out when first written. The prompt and tools have changed since, so they are now a regression check.
- **Long lists.** Up to 25 matches are listed in full. Above that, the answer gives the exact count and the first 10, and the page shows every match under Sources.
- **Testing the grader:** [`evals/validate-grader.js`](evals/validate-grader.js) runs it on answers an independent text check also finds correct, and on copies with an error put in. It passed 139 of 139 correct answers and caught 184 of 184 errors.
- **Copied record lines:** Haiku tends to repeat the line it cites. [`lib/tidy.js`](lib/tidy.js) removes a copy when the answer has already stated the fact, and rewords one that sits mid-sentence ("lists Surgery status: completed" becomes "lists the surgery status as completed"). Values and citations are kept.

### What going from 30 to 300 cases broke

| Problem at 300 cases | Fix |
|---|---|
| Lists of 25 or more cases took over 10 seconds and could be cut off silently at the output limit | Exact count plus a sample above 25, full list on the page, and a notice if an answer is ever cut |
| "Which clients have neck injuries?" relied on the top 10 passages | `query_cases` can search the injury description of every record |
| "How many of those had surgery?" after a long list counted only the 10 cases shown | Follow-ups re-run the original filter over every match |
| A surname can match many clients, and only the first 5 were returned | All matching clients are listed, and the assistant asks which one is meant |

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
        │ over ALL rows, incl.  │                      │                         │
        │ facts from documents  │                      │                         │
        └───────────────────────┴──────────────────────┴─────────────────────────┘
                                   │ results as search_result blocks
                                   ▼
            Answer with citations (exact sentences) + trace of what ran
```

- **No model-written SQL.** `query_cases` accepts only enumerated filter values (law firms, statuses, accident types, doctors…), date and amount ranges, document facts, and a fixed set of aggregations. Firm, doctor, hospital and accident names are read from the database, so new files need no code change. Inputs are validated; invalid values go back to Claude as a tool error so it can correct itself.
- **Citations are native.** Tool results are sent as Claude [`search_result`](https://platform.claude.com/docs/en/build-with-claude/search-results) blocks, split into sentences or record lines. Each citation names the exact block range, which the UI highlights. When an answer has no citation, the UI says so.
- **Contextual chunk headers.** Each document chunk is embedded with a `Case | Client | Document type` header, because paragraphs like "The case is being handled by…" don't say whose case it is.
- **Honest trace.** The panel shows only what was recorded during the run: the tool Claude chose and its one-line stated reason, the filters applied, records checked versus matched, the passages retrieved with similarity scores, and the time and cost of each step.

## Tech stack

| Layer | Technology |
|---|---|
| Data | Supabase Postgres: `cases` (structured, plus facts read from the documents), `case_documents` (chunks + pgvector) |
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
   node scripts/extract-facts.js    # reads facts from new or changed documents
   node scripts/seed-database.js    # idempotent; re-embeds only changed text
   ```
4. Evals:
   ```
   # --db local tests on an in-memory copy of the database; leave it out to use Supabase
   node evals/run.js --pipeline baseline --db local
   node evals/run.js --pipeline current --db local
   node evals/run.js --set docs --db local        # document-only questions
   node evals/run.js --set generated --db local --concurrency 50   # about $0.60
   node evals/run.js --set facts --db local       # document facts over all cases
   node evals/holdout.js --local
   # the blind set, new version and original on the same model
   export CLAUDE_EFFORT=low   # some shells, such as Claude Code's, set another value
   node evals/run.js --set blind --label blind-current --concurrency 40
   node evals/run.js --set blind --pipeline baseline --same-model --label blind-baseline --concurrency 40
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
