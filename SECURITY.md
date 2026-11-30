# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 0.7.x   | Yes       |
| 0.6.x   | Yes       |
| < 0.6.0 | No        |

## Reporting a Vulnerability

Please report security vulnerabilities privately through [GitHub Security Advisories](https://github.com/IbrahimHafez1/loadwise/security/advisories/new) instead of opening a public issue.

Include a brief description of the issue, steps to reproduce (or a minimal fixture), and any affected CLI flags or modes. You can expect an initial response within 72 hours and updates as a fix is prepared.

## Scope

Loadwise runs locally on your source files, configs, traces, and query plans by default. You can opt in to sending sanitized reports of unexpected CLI errors to Sentry. See the [README](https://github.com/IbrahimHafez1/loadwise#install--quick-start) for crash-reporting options. Issues that could lead to unintended file writes, command execution via untrusted project inputs, or sandbox/path escapes in `--fix` or MCP tools are in scope.

A vulnerable pattern that the security checker misses or reports by mistake is not a vulnerability in Loadwise: report it as a [bug](https://github.com/IbrahimHafez1/loadwise/issues/new?template=bug-report.yml) or a [false positive](https://github.com/IbrahimHafez1/loadwise/issues/new?template=false-positive.yml).
