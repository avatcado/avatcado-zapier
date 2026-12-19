# Changelog

## Unreleased

## 0.1.0

- Added connection verification, single VAT, GST and EORI checks and ordered VAT or GST batches.
- Added rate and delivery searches with country and recent attempt dropdowns.
- Added polling for rate record updates and failed webhook deliveries.
- Added outcome-based routing, provenance, optional disclosure and an offline supplier review example.
- Added native platform tests, contract verification and clean installation checks for both CLI archives.
- Matched each returned registration, rate and delivery to the request. Batch rows now include the test indicator.
- Added paging to the delivery dropdown and bounded failed-delivery polling to two pages per run.
- Limited retry requests to confirmed burst refusals and required the exact Node 0.10.0 package during package checks.
- Bundled both original CLI ZIPs into one deterministic transfer archive with a single commit-bound digest.

No hosted version or directory listing has been released.
