---
name: github-issue-sync
description: ISSUES.md syncs to the fork's GitHub issues, never upstream
metadata:
  type: project
---

ISSUES.md syncs to GitHub issues on the fork (`origin`, natedreger/keymaster). The owner had issues enabled there on 2026-12-19.

**Why:** `upstream` (FutureTense/keymaster) is someone else's project, so nothing gets filed there.
**How to apply:** Always pass `-R natedreger/keymaster` to `gh`, because it defaults to upstream in this repo.
