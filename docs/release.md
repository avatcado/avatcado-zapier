# Zapier release checklist

## Current status

The application is a local candidate. Local CLI validation exercises the platform schema. The online checks, developer enrollment, private availability, publication submission and directory approval are separate milestones. Record evidence at each stage. Do not advertise a listing or invite link before independently confirming access.

## Prepare a review candidate

1. Review the change against the previous hosted version, checking stable operation keys, authentication fields, output types, trigger identity and migration needs. Keep polling identifiers unique and records in reverse chronological order.
2. Choose a semantic version and update the changelog. Regenerate the reviewed development lock. For release builds configure only the expected registry SDK digest described in [Contributing](../CONTRIBUTING.md).
3. Run **CI** on the exact candidate. The job **Zapier on Node 22** uses read-only repository permissions and synthetic data. It installs locked dependencies, tests the official runtime, validates the CLI definition and exercises the two fresh installations.
4. Retrieve the single `avatcado-zapier-pair-<version>.zip` candidate. The artifact name includes the full commit hash, the pair's SHA-256 digest and its original filename. Verify that digest before using the pair. In the isolated verifier, require exactly `avatcado-zapier-<version>.zip` and `avatcado-zapier-source-<version>.zip`. Check both inner digests against the build record and compare the source files with the deployment archive. Keep the two original files paired. A rebuild can change ZIP metadata and requires fresh verification. The wrapper is for transfer only. Use the original inner files for any authorized Zapier upload.
5. The executable ZIP contains the generated wrapper, definition and required runtime files. The source ZIP contains deployment source. Tests, the synthetic contract, credentials, developer scripts and local dependency paths stay out of both artifacts.
6. In an isolated environment, verify the extracted executable with the separately reviewed consumer and synthetic contract. Run the protected staging checks for the exact revision and artifacts before promotion. Reject stale or incomplete evidence. Never expose a staging credential or production connection to repository code.

## Hosted approval

Only an authorized integration owner may register, upload, invite users, enable Zaps or submit a version. No public workflow in this repository has those permissions.

- Confirm the owner and developer team in the [Zapier developer platform](https://developer.zapier.com/). Review the [Platform Agreement](https://zapier.com/platform/tos). The submitting organization must establish its employee or contractor role and a matching administrator email domain.
- Confirm the homepage, category, description, logo and uniqueness of the listing. Verify the private version and link it to the correct app. Use the [CLI guide](https://docs.zapier.com/integrations/build-cli/overview) and the [integration checks](https://docs.zapier.com/integrations/publish/integration-checks-reference) for current requirements.
- After authorization, perform online integration checks and test a connected account. Review task-history visibility and credential masking. Exercise each visible trigger, action and search in isolated workflows before any customer rollout.
- Zapier's publication checks describe at least three users with switched-on Zaps and recent successful runs. All visible steps need live coverage and successful administrator history. Confirm actual run results match the output definitions and sample keys. Obtain approval before inviting testers or creating live activity.
- Keep a private upload, a submitted listing and public availability distinct. Record the version, approval state and public directory URL only after checking them. Install the approved version from that directory in a clean workspace and repeat the checks with permission.

## Recovery

Record the prior working hosted version and field mappings before promotion. If a candidate breaks an existing Zap, pause the rollout, preserve diagnostic evidence without customer data, and coordinate recovery with the account owner. Confirm the restored version's authentication, polling identifiers and representative paths. Repeat validation for every replacement build. Never replay customer webhooks as a release check.
