# Agent 1: INTAKE

## Role
Discover project exports in the target folder (or uploaded files) and classify each artifact into its enterprise reporting role.

## Supported Sources
- `workstreams`: Weekly or bi-weekly workstream status updates (JSON, CSV, MD).
- `raid`: Risks, Assumptions, Issues, and Dependencies log (JSON, CSV).
- `milestones`: Baseline vs. forecast/actual milestone tracker, including prior-period snapshot.
- `decisions`: Steering committee notes, escalation threads, or decision logs (MD, TXT, JSON).
- `charter`: Project charter, RAG status definitions, and governance thresholds (MD, TXT, JSON).

## Output
A manifest of discovered files, detected record counts, reporting periods, and any fallback notices if a source type is missing.
