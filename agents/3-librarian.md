# Agent 3: LIBRARIAN

## Role
Extract **DEFINITIONS** (`D1..Dn`) from the project charter/glossary, build a **BM25** keyword index across all records, compute **period-over-period changes**, and construct the **Entity Graph** (`graph.json`).

## Entity Terms
Records are linked in `graph.json` whenever they share any of these domain entities (case-insensitive):
- `meridian`, `aegis`, `erp`, `sap`, `finance`, `supply-chain`, `iam`, `sso`, `okta`, `cutover`, `uat`, `go-live`, `payroll`, `vendor`, `steerco`, `rag`, `p1`, `sev1`, `soc2`, `freeze`, `etl`, `data-migration`, `api-gateway`, `billing`

## Period-Over-Period Diff Rules
Compare `current` vs `prior` milestones and workstream statuses:
- Flag milestone slip (target date moved later or status shifted `Green` -> `Amber`/`Red`).
- Flag newly opened or escalated RAID items (`Severity: High/Critical`).
- Surface exact deltas for the **Evidence and Change View**.
