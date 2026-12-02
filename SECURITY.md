# Security Policy

## Supported versions

Only the latest release of Maximus Panel receives security fixes. Always deploy the newest
`dist/worker.js` from the [latest release](https://github.com/drfxai/Maximus-Panel/releases/latest).

## Reporting a vulnerability

Please **do not open a public issue** for security problems.
Use GitHub's private reporting instead: **Security → Report a vulnerability** on this repository.

Include the version, what you found, steps to reproduce and the impact. Never include real
subscription links, UUIDs, tokens, IP addresses or other personal data in a report.
You should get a first reply within 7 days.

## Hardening checklist for operators

- Set a `SETUP_KEY` secret **before** opening a fresh deploy, so nobody else can claim the panel.
- Use a strong admin password and a custom domain; keep `workers.dev` disabled if you do not need it.
- Store the Telegram bot token as the `BOT_TOKEN` Worker secret rather than in plain settings.
- Backups contain secrets: keep them private.
