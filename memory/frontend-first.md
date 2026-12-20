---
name: frontend-first
description: Setup UI work is front end only; front-end and back-end changes go in separate commits
metadata:
  type: feedback
---

The owner finds Keymaster's setup UI hard to use but says the back end works fine. Keep UI work to the front end, and commit front-end and back-end changes separately.

**Why:** Said on 2026-12-19, when asking for the tabbed lock card.
**How to apply:** Don't change Python as part of UI work; record back-end needs in ISSUES.md instead. The built `www/generated/keymaster.js` belongs in the front-end commit. The fork is public, so never commit the owner's screenshots, which can show PINs.

The card's tab for lock-wide controls and configuration is called "Settings", with a gear icon. The owner rejected "Lock" as its name on 2026-12-20. They asked to see a mockup before it was built.

Reset lock must warn clearly before it runs; the owner asked for this on 2026-12-20. The warning is on the card only: pressing the `Reset Lock` button entity elsewhere still resets at once.
