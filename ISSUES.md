# Issues

Source of truth for open work on this fork. Closed items are removed from this file once done.

GitHub sync: each item is mirrored as an issue on `natedreger/keymaster` (linked number). Do not file them on the upstream `FutureTense/keymaster`.

## Open

- **[#1](https://github.com/natedreger/keymaster/issues/1) Weekly schedule: support hours that run past midnight.** `_is_slot_active` in `coordinator.py` compares hours within one day, so 22:00 to 06:00 never allows (or never blocks) the code. The card warns but still saves it. Needs a back-end change.
- **[#2](https://github.com/natedreger/keymaster/issues/2) Check the tabbed lock card in a real Home Assistant.** Now also covers the Keymaster sidebar page and PIN saving: PINs must survive switching slots, leaving the page and restarting Home Assistant. So far the front end is only tested with fake data, and the Python tests have not been run. Deployed 2026-12-19; waiting for a restart and a check by the owner.
- **[#3](https://github.com/natedreger/keymaster/issues/3) Replace the confusing "Disconnected" sync wording on the card.** It only means the code isn't on the lock, but it reads as if the lock is offline. Worst for scheduled codes, which Keymaster removes on purpose outside their allowed times. Say why instead (outside its schedule, no uses left, turned off, no PIN). Front end only; keep the sensor values so automations don't break.
- **[#4](https://github.com/natedreger/keymaster/issues/4) Notifications don't seem to be sent.** Reported 2026-12-19, cause not confirmed. Keymaster notifies only by calling a script; a blank setting falls back to `script.keymaster_<lock_name>_manual_notify`, and a missing script only logs a warning. The tabbed card also lacks the lock and door notification switches. Check the script, the switches and the log first.
