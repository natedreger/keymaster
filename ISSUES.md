# Issues

Source of truth for open work on this fork. Closed items are removed from this file once done.

GitHub sync: each item is mirrored as an issue on `natedreger/keymaster` (linked number). Do not file them on the upstream `FutureTense/keymaster`.

## Open

- **[#1](https://github.com/natedreger/keymaster/issues/1) Weekly schedule: support hours that run past midnight.** `_is_slot_active` in `coordinator.py` compares hours within one day, so 22:00 to 06:00 never allows (or never blocks) the code. The card warns but still saves it. Needs a back-end change.
- **[#2](https://github.com/natedreger/keymaster/issues/2) Check the tabbed lock card in a real Home Assistant.** Also covers the Keymaster sidebar page, PIN saving and the Settings tab. PINs must survive switching slots, leaving the page and restarting Home Assistant. Saving the configuration reloads the lock, and added slots should then appear without a page reload. So far the front end is only tested with fake data, and the Python tests have not been run. Reset lock must show its warning panel and do nothing until the box is ticked (check with Cancel; a real reset wipes every code). Last deployed 2026-12-20; waiting for a restart and a check by the owner.
- **[#3](https://github.com/natedreger/keymaster/issues/3) Replace the confusing "Disconnected" sync wording on the card.** It only means the code isn't on the lock, but it reads as if the lock is offline. Worst for scheduled codes, which Keymaster removes on purpose outside their allowed times. Say why instead (outside its schedule, no uses left, turned off, no PIN). Front end only; keep the sensor values so automations don't break.
- **[#4](https://github.com/natedreger/keymaster/issues/4) Notifications don't seem to be sent.** Reported 2026-12-19, cause not confirmed. Keymaster notifies only by calling a script; a blank setting falls back to `script.keymaster_<lock_name>_manual_notify`, and a missing script only logs a warning. Since 2026-12-20 the card's Settings tab has the lock and door notification switches, and warns when no working script is found. Next: see whether that warning appears on the real lock, then check the script, the switches and the log.
