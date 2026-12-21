---
name: paired-digit-keypad
description: The owner's lock keypad has two digits per key, so different PINs can be the same key presses
metadata:
  type: project
---

The owner's keypad has five keys with two digits each: 1/2, 3/4, 5/6, 7/8, 9/0. Two different PINs can be the same key presses, such as 1357 and 2468.

**Why:** On 2026-12-20 the owner confirmed that two unknown codes found on the lock were their own codes written with the other digits.
**How to apply:** An unfamiliar code on the lock may be one of the owner's own, so compare by key, not digit. They want duplicate PINs avoided and same-key PINs warned about (see ISSUES.md). Never write real PINs in the repo, which is public. The card blocks duplicate PINs, warns on same-key PINs, and its PIN generator avoids both; the owner chose 5 digits as the generator's default length (2026-12-20).

Untracked since #5 closed (2026-12-21): not confirmed whether the lock reports a code back with the other digit on a key; if it does, `_sync_pin` in `coordinator.py` would see a mismatch and keep re-sending the PIN. File an issue if the owner sees repeated re-sends.
