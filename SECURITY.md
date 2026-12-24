# Security

The verifier runs the original, the candidate, and local quality tools as code. Use repositories and agent commands you trust. Recordings can contain secrets, input data, and output. Review any recording you plan to share.

`record --sandbox` requires working OS isolation and fails closed on startup errors. The current platform verification and commands are in docs/STATUS.md. Application replay uses local HTTP and SMTP fixtures and isolated state directories. The configured original and candidate processes can still perform actions outside those fixtures.

Report vulnerabilities privately through the repository's security advisory feature once the hosted project enables it. Include a version, the affected command, and a small fixture with private data removed. For a private checkout, contact its maintainers directly.

The gate executes the candidate before inspecting its source. A passing gate provides evidence about observed behavior only. Never use it as a security boundary. A configured agent receives project context and may transmit it according to its own settings. Review command arguments, workload fixtures and access to credentials before running an agent.
