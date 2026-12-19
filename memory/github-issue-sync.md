---
name: github-issue-sync
description: Where ISSUES.md can and cannot be synced on GitHub
metadata:
  type: project
---

As of 2026-12-19, GitHub issues are disabled on the fork (`origin`, natedreger/keymaster), so the sync step of ucscp has nowhere to go.

**Why:** `upstream` (FutureTense/keymaster) is someone else's project.
**How to apply:** Check whether issues are enabled on `origin` before syncing. Always pass `-R natedreger/keymaster` to `gh`, because it defaults to upstream in this repo.
