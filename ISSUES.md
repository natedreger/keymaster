# Issues

Source of truth for open work on this fork. Closed items are removed from this file once done.

GitHub sync: each item is mirrored as an issue on `natedreger/keymaster` (linked number). Do not file them on the upstream `FutureTense/keymaster`.

## Open

- **[#1](https://github.com/natedreger/keymaster/issues/1) Weekly schedule: support hours that run past midnight.** `_is_slot_active` in `coordinator.py` compares hours within one day, so 22:00 to 06:00 never allows (or never blocks) the code. The card warns but still saves it. Needs a back-end change.
- **[#2](https://github.com/natedreger/keymaster/issues/2) Check the tabbed lock card in a real Home Assistant.** So far only tested with fake data. Deployed 2026-12-19; waiting for a restart and a check by the owner.
