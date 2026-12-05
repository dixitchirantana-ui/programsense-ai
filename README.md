# ProgramSense AI

**Source-Grounded Executive Status Drafting for One Enterprise Project** — built on the 5-agent local Context Crew architecture.

```
🛰 INTAKE      discovers project exports (workstreams, RAID, milestones, charter, decisions)
📥 HARVESTER   normalizes records → FACTS (F1..Fn) with strict provenance
📚 LIBRARIAN   charter → DEFINITIONS (D1..Dn) · BM25 index · period diff · entity graph
🧭 CURATOR     decision notes → DECISION TRACES (W1..Wn) · Review Flags · human PM sign-off
❓ ANALYST     executive status draft → Blind vs Source-Grounded, side by side, with citations
```

## Quick Start

Requires **Node.js 22+** (zero npm dependencies):

```bash
node crew.js
```

## Durable Supabase Storage (Vercel)

The app can use Supabase Auth and Postgres for user accounts and project history. Without the Supabase environment variables, local development keeps using the lightweight browser profile flow.

1. Create a Supabase project and run [`supabase-schema.sql`](supabase-schema.sql) in its SQL Editor. The migration is safe to rerun after a partial attempt. It creates owner-scoped project, snapshot, report-version, report-sharing, and source-file tables, enables row-level security, and creates a private Storage bucket.
2. In Supabase Auth, configure email/password sign-in and add `https://programsense-ai.vercel.app` to the allowed redirect URLs for account confirmation and password recovery.
3. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in Vercel's server environment variables. Database and Storage requests use the signed-in user's JWT, so Supabase row-level security remains enabled and no service-role key is required.
4. After the schema is applied, set `SUPABASE_ENABLED=true` in Vercel and redeploy. The sign-in form switches to Supabase account creation/sign-in, generated project states are saved as timestamped reporting snapshots, explicit report generations are versioned, and uploaded source files are stored in the private bucket.

Each saved state mutation creates a snapshot, preserving the analysis and approval history. Supabase credentials are optional for local-only mode; durable shared history requires the schema, both connection variables, and the activation flag.

Report versions are immutable and can be shared read-only with another existing account by email. Sharing a report does not expose the project's working snapshots or uploaded source files. The home dashboard summarizes the signed-in user's stored portfolio history. Password recovery uses Supabase Auth email links; add the production app URL to Supabase's Auth redirect allowlist.

Your browser opens on `http://127.0.0.1:4747`:
1. **Start**: Run **Offline** (no network, deterministic local RAG) or enter a Gemini API key (in memory only, never written to disk). Pick a synthetic demo project (**Project Meridian — ERP Cloud Migration** or **Project Aegis — IAM & SSO Modernization**) or drop a folder of your own `.json`/`.csv`/`.md` exports.
2. **Crew & Graph**: Watch the 5 agents build the context and inspect the interactive Knowledge Graph.
3. **Review & Approve**: Inspect the **Evidence & Period-Over-Period Change View**, resolve **Review Flags** (`CONFLICTING`, `STALE`, `MISSING`, `WEAKLY_SUPPORTED`), review **Draft RAID Entries**, and complete **Human Authority Sign-Off** (Decision Exception / Release Scope + Approver Name).
4. **Blind vs Grounded**: Compare an un-grounded Blind draft against the citation-backed Source-Grounded draft, and click any `[F#]`, `[D#]`, or `[W#]` badge to inspect source provenance.
5. **Pilot & Export**: Measure prep time, correction effort, and annualized ROI, then open the standalone `report.html`.

## CLI Options

```bash
node crew.js --offline            # deterministic offline mode
node crew.js --cli --offline      # run pipeline in terminal and write ./context/
node crew.js --data <dir>         # point to a project exports folder
node crew.js --out <dir>          # output directory (default ./context)
node crew.js --no-open            # print URL without opening browser
node crew.js --eject              # copy SPEC.md and agents/*.md locally to customize
```

## Outputs (`./context/`)

- `facts.json` — Normalized workstream, RAID, and milestone FACTS with `origin` provenance
- `definitions.json` — Charter & governance DEFINITIONS
- `decisions/W1.md` — Decision traces + human-signed authority block
- `graph.json` — Entity graph linking records across shared domain terms
- `context.md` — Exact context pack read by the grounded Analyst
- `runs.json` — Blind vs Grounded drafts, citations, and unresolved items
- `report.html` — Standalone offline executive status report + provenance ledger

## Tests

```bash
node test/e2e-offline.js
node test/e2e-model.js
```
