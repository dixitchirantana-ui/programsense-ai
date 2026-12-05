# Project Meridian — Charter & Governance Definitions

## Overall RAG Rules (D1)
- **Green**: All critical-path milestones within +/- 2 business days of baseline and zero open Critical/High RAID items.
- **Amber**: Critical-path slip of 3 to 7 business days OR open High risk with an active, dated mitigation plan.
- **Red**: Critical-path slip > 7 business days OR any open Critical issue blocking a phase gate (such as UAT Entry).

## UAT Entry Gate Policy (D2)
No workstream may enter formal UAT while a Critical IAM/SSO or SOC2 access-control defect remains open, unless the Program Manager and Executive Sponsor explicitly sign a scoped **UAT Entry Exception**.

## Cutover SLA Definition (D3)
Production cutover requires a proven Mock Cutover duration of **<= 8.0 hours** within the standard weekend maintenance window, or prior SteerCo approval for a 12-hour extended window.

## Reporting Cadence & Stale Threshold (D4)
Workstream updates and RAID items must be refreshed weekly. Any record older than **14 calendar days** is flagged as `STALE` and requires PM verification before executive distribution.
