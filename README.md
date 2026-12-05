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
