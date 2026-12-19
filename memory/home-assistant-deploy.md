---
name: home-assistant-deploy
description: What "deploy" does and what stays manual
metadata:
  type: project
---

"Deploy" means running `scripts/deploy_to_ha.sh`, which writes to the owner's Home Assistant config share at `/Volumes/config`. First deployed 2026-12-19, as a new install of keymaster there.

**Why:** The owner asked for this shortcut on 2026-12-19.
**How to apply:** The share must be mounted. Home Assistant must be restarted to load the change, and the owner does that. Files removed from the repo stay on the share; the script lists them.
