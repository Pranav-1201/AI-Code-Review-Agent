# Security policy

## Reporting a vulnerability

Please report it privately, not in a public issue. On this repository's
**Security** tab, choose **Report a vulnerability**. Only the maintainer can
see the report.

Include what you did, what happened, and which commit you were on. A small
reproduction helps more than a long description.

This is a one-person project. Expect a first reply within a week, not within an
hour. There is no bug bounty.

## Supported versions

Only the latest commit on `main` gets fixes.

## What counts

- Anything that lets a visitor run code on the server, read files they should
  not, or reach the server's internal network through a repository URL.
- Anything that exposes one person's data to another.
- Anything that gets around the rate limit, the git host allowlist or the disk
  limits.

A wrong or missing finding in a scan report is a bug, not a vulnerability.
Please open a normal issue for those.

What a report link and an account give access to is described in
`docs/ARCHITECTURE.md`, under "Trust boundaries".
