# Decision & Steering Notes — Project Meridian (2026-W49)

## Thread 1: UAT Entry Gate & IAM Role-Claim Mismatch (W1)
- **Context**: On 2026-12-04, IAM lead K. Verma confirmed that Okta SAML role-claim mapping fails for 3 legacy payroll roles (`ISS-104`). Finance lead A. Mehta asked whether Finance AP/AR UAT can start on 2026-12-08 using local test accounts while IAM finishes the Okta fix.
- **Why not blanket-approve?**: Policy `D2` prohibits UAT entry with an open Critical IAM/SOC2 defect because test results on local accounts do not validate production SSO role segregation.
- **Options Considered**:
  1. Hold all UAT until `ISS-104` is resolved on 2026-12-10 (slips `MS-02` by 5 business days to 2026-12-11, compressing UAT buffer before holiday freeze).
  2. Grant a **scoped UAT exception** for Finance non-payroll GL/AP scripts only, while keeping Payroll & HR gated on `ISS-104` closure by 2026-12-10.
- **Open Decision Needed**: PM and Executive Sponsor must decide whether to approve Option 2 (scoped Finance UAT exception) or hold the full UAT gate until 2026-12-10.

## Thread 2: Supply Chain 3PL EDI Certificate Delay (W2)
- **Context**: Vendor sandbox TLS cert expired on 2026-12-02 (`DEP-312`), pushing `MS-03` from 2026-12-08 to 2026-12-15. Procurement vendor manager has not yet been assigned in the RAID log.
- **Action Needed**: Assign an accountable owner and target date to `DEP-312` before SteerCo.
