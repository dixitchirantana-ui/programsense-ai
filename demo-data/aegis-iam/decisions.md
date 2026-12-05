# Decision & Steering Notes — Project Aegis (2026-W49)

## Thread 1: Billing Portal SAML Adapter (W1)
- **Context**: Legacy billing portal cannot parse SHA-256 assertions (`ISS-401`), delaying `MS-A2` by 5 days to 2026-12-17.
- **Options Considered**:
  1. Downgrade IdP assertion signing to SHA-1 (rejected by Security/SOC2).
  2. Deploy API-Gateway SAML-to-header adapter with a 90-day decommission sunset per `D2`.
- **Open Decision Needed**: PM to confirm 90-day sunset exception for the billing portal and assign an owner for `RSK-405`.
