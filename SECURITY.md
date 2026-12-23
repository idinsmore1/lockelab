# Security Policy

Thank you for helping keep LockeLab and its players safe.

## Reporting a Vulnerability

Please report security vulnerabilities **privately** using [GitHub Private Vulnerability Reporting](https://github.com/idinsmore1/lockelab/security/advisories/new).

Do **not** open a public issue for security vulnerabilities.

When submitting a report, please include:

- A clear description of the issue and its potential impact.
- Steps to reproduce or a minimal proof of concept (using synthetic/dummy data only).
- The affected area (e.g., frontend app, save parser/writer, cloud sync, OAuth, or Cloudflare Worker).

**Never include live session cookies, account IDs, OAuth tokens, or personal emulator save files** in a security report or public issue.

## Scope & Notes

- LockeLab is local-first: all guest features run entirely in the browser.
- Optional cloud sync, authentication, and emulator backups run on a same-origin Cloudflare Worker backed by D1.
- We aim to acknowledge private reports promptly and coordinate a fix before public disclosure.
