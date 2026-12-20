/**
 * Pure helpers for the Settings tab of the keymaster-lock-card: which badge
 * is the physical lock / door / battery, the read-only status tiles, and which
 * notification script the integration will call. No DOM, no hass.
 */
import { LockEntities, StateLike, StateMap, isUsable, valueOf } from "./lock-card-model";
import { slugify } from "./slugify";
import { formatInZone } from "./zoned-time";

/* ------------------------------ badge entities ----------------------------- */

export interface BadgeEntities {
  lock?: string;
  door?: string;
  battery?: string;
}

/**
 * The physical lock, door sensor and battery come from the badges returned by
 * keymaster/get_view_metadata (lovelace_cards._generate_lock_badges). Those
 * badges are entity badges that carry `name` only when `show_name` is true, and
 * only the "Lock", "Door" and "Battery" badges use exactly those names (the
 * keymaster ones are "Lock Name", "Lock Notifications", ...). The lock is also
 * recognised by its `lock.` domain should the name ever change.
 */
export function badgeEntities(badges: unknown): BadgeEntities {
  const out: BadgeEntities = {};
  if (!Array.isArray(badges)) {
    return out;
  }
  for (const b of badges) {
    if (!b || typeof b !== "object") {
      continue;
    }
    const { entity, name } = b as { entity?: unknown; name?: unknown };
    if (typeof entity !== "string" || !entity.includes(".")) {
      continue;
    }
    const domain = entity.split(".")[0];
    if (!out.lock && (name === "Lock" || domain === "lock")) {
      out.lock = entity;
    } else if (!out.door && name === "Door") {
      out.door = entity;
    } else if (!out.battery && name === "Battery") {
      out.battery = entity;
    }
  }
  return out;
}

/* ------------------------------ status tiles ------------------------------- */

export interface StatusTile {
  key: string;
  label: string;
  value: string;
}

const NO_VALUE = "—";

const LOCK_WORDS: Record<string, string> = {
  locked: "Locked",
  unlocked: "Unlocked",
  locking: "Locking…",
  unlocking: "Unlocking…",
  open: "Open",
  opening: "Opening…",
  jammed: "Jammed",
};

export function lockStateText(s: StateLike): string {
  return isUsable(s) ? (LOCK_WORDS[s.state] ?? NO_VALUE) : NO_VALUE;
}

export function doorStateText(s: StateLike): string {
  if (!isUsable(s)) {
    return NO_VALUE;
  }
  return s.state === "on" ? "Open" : s.state === "off" ? "Closed" : NO_VALUE;
}

export function connectionText(s: StateLike): string {
  if (!isUsable(s)) {
    return NO_VALUE;
  }
  return s.state === "on" ? "Online" : s.state === "off" ? "Offline" : NO_VALUE;
}

export function batteryText(s: StateLike): string {
  if (!isUsable(s) || s.state.trim() === "") {
    return NO_VALUE;
  }
  const n = Number(s.state);
  if (!Number.isFinite(n)) {
    return NO_VALUE;
  }
  const unit = s.attributes?.unit_of_measurement;
  return `${Math.round(n * 10) / 10}${typeof unit === "string" ? unit : "%"}`;
}

/** When the auto lock timer will fire; "Not running" while it has no end time. */
export function timerText(s: StateLike, tz: string, locale?: string): string {
  if (s.state === "unavailable") {
    return NO_VALUE;
  }
  if (s.state === "unknown" || s.state === "") {
    return "Not running";
  }
  const when = formatInZone(s.state, tz, locale);
  return when ? `Locks at ${when}` : NO_VALUE;
}

/**
 * Read-only tiles, in display order. A tile is left out when its entity is not
 * known or has no state at all.
 */
export function statusTiles(
  lock: LockEntities,
  badges: BadgeEntities,
  states: StateMap,
  tz: string,
  locale?: string,
): StatusTile[] {
  const specs: Array<[string, string, string | undefined, (s: StateLike) => string]> = [
    ["lock", "Lock", badges.lock, lockStateText],
    ["door", "Door", badges.door, doorStateText],
    ["battery", "Battery", badges.battery, batteryText],
    ["connection", "Connection", lock.connected, connectionText],
    ["timer", "Auto lock timer", lock.autolockTimer, (s) => timerText(s, tz, locale)],
    ["parent", "Parent lock", lock.parentName, (s) => valueOf(s) || NO_VALUE],
  ];
  const tiles: StatusTile[] = [];
  for (const [key, label, id, format] of specs) {
    const s = id ? states[id] : undefined;
    if (s) {
      tiles.push({ key, label, value: format(s) });
    }
  }
  return tiles;
}

/** Ids of every entity the status tiles read. */
export function statusEntityIds(lock: LockEntities, badges: BadgeEntities): string[] {
  return [
    badges.lock,
    badges.door,
    badges.battery,
    lock.connected,
    lock.autolockTimer,
    lock.parentName,
  ].filter((x): x is string => !!x);
}

/* --------------------------- notification script --------------------------- */

/** Values the integration treats as "no script" (const.NORMALIZED_TO_NONE_SENTINELS). */
const NONE_SENTINELS = ["(none)", "sensor.fake", "binary_sensor.fake"];

export interface NotifyScript {
  /** Entity id the integration will call, e.g. script.keymaster_front_door_manual_notify. */
  entityId: string;
  /** False when no script is chosen and the default name is used. */
  chosen: boolean;
}

/**
 * Which script the integration calls (entry_setup.normalize_config_data):
 * a blank or "(none)" value falls back to keymaster_<slug(lock name)>_manual_notify,
 * and a "script." prefix is stripped before the service is called. The service
 * is script.<name>, so its entity is script.<name>.
 * Returns undefined when the configured value is not known.
 */
export function notifyScript(
  configured: Record<string, unknown> | undefined,
): NotifyScript | undefined {
  if (!configured || !("notify_script" in configured)) {
    return undefined;
  }
  const raw = configured.notify_script;
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw === "string" && raw !== "" && !NONE_SENTINELS.includes(raw)) {
    const name = raw.startsWith("script.") ? raw.split(".").slice(1).join(".") : raw;
    return { entityId: `script.${name}`, chosen: true };
  }
  if (raw !== null && typeof raw !== "string") {
    return undefined;
  }
  const lockName = configured.lockname;
  if (typeof lockName !== "string") {
    return undefined;
  }
  return {
    entityId: `script.keymaster_${slugify(lockName, "_")}_manual_notify`,
    chosen: false,
  };
}

/** Text of the warning, or undefined when the script exists or is not known. */
export function notifyWarning(
  script: NotifyScript | undefined,
  states: StateMap,
): string | undefined {
  if (!script || states[script.entityId]) {
    return undefined;
  }
  return script.chosen
    ? `The notification script ${script.entityId} doesn't exist, so nothing will be sent. Choose another under Configuration.`
    : "No working notification script was found, so nothing will be sent. Choose one under Configuration.";
}
