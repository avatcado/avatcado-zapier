# Security policy

Report suspected vulnerabilities privately to [hello@avatcado.com](mailto:hello@avatcado.com). Include the affected app version, Zapier platform version, impact and a minimal reproduction with synthetic input. Omit keys, account labels, customer records, screenshots of task history, request headers and private URLs.

## Protect connections

- Configure credentials only through the connection's password field. Use a separate account for test workflows. Restrict who can edit Zaps, use the shared connection and view task history.
- Rotate any exposed API key immediately. Reconnect affected workflows and review task history and downstream copies for accidental disclosure.
- Each task constructs a fresh client from its own connection. The app fixes the HTTPS origin, prevents redirects and disables automatic HTTP patching in the platform runtime. Error messages use predefined text. Inputs and outputs are still workflow data.
- Enabling company details can copy names and addresses into other systems. Send only required fields and apply an appropriate retention policy. Delivery results omit URLs, signed bodies, headers, receiver text and secrets.
- Treat mapped content as untrusted. Do not execute it as code or embed it unescaped in templates. A registration response is evidence for review. A timeout does not establish a negative answer.

## Release boundaries

Public checks have read-only repository permissions and use synthetic credentials. Keep login files, real Zapier deploy keys, customer data and staging credentials outside this repository. Do not execute code from a proposed change with production access. The protected verifier must select the exact reviewed artifacts and use only a constrained test broker.

This app does not receive webhooks. A separate receiver must independently verify original signed bytes and protect itself against duplicate processing. A Zapier delivery status is unsuitable for authenticating a payload.
