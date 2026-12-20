/**
 * Pure helpers for the keymaster-lock-card: entity mapping, state helpers,
 * input validation and "is this limit complete" checks. No DOM, no hass.
 */
import { slugify } from "./slugify";
import { formatInZone, isValidTimeZone } from "./zoned-time";

export const DAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

/** The subset of an entity registry entry we use. */
export interface RegistryEntry {
  entity_id: string;
  platform?: string;
  config_entry_id?: string | null;
  unique_id?: string;
  disabled_by?: string | null;
}

export interface StateLike {
  state: string;
  attributes: Record<string, unknown>;
}

export type StateMap = Record<string, StateLike | undefined>;

export interface DayEntities {
  allowed?: string;
  limitByTime?: string;
  includeExclude?: string;
  start?: string;
  end?: string;
}

export interface SlotEntities {
  slot: number;
  name?: string;
  pin?: string;
  enabled?: string;
  notifications?: string;
  active?: string;
  lastUsed?: string;
  synced?: string;
  overrideParent?: string;
  reset?: string;
  countEnabled?: string;
  count?: string;
  dateEnabled?: string;
  dateStart?: string;
  dateEnd?: string;
  weekEnabled?: string;
  days: DayEntities[];
}

export interface LockEntities {
  connected?: string;
  autolockEnabled?: string;
  autolockDay?: string;
  autolockNight?: string;
  retryLock?: string;
  lockNotifications?: string;
  doorNotifications?: string;
  autolockTimer?: string;
  parentName?: string;
  resetLock?: string;
  slots: Map<number, SlotEntities>;
  isChild: boolean;
}

/** Home Assistant's unique_id suffix for a keymaster property. */
export function propSlug(prop: string): string {
  return slugify(prop, "_");
}

export function uniqueIdFor(entryId: string, prop: string): string {
  return `${entryId}_${propSlug(prop)}`;
}

/**
 * Map keymaster properties to entity IDs using the entity registry only.
 * Entity IDs are never derived from names because users rename them.
 * Entries disabled in the registry are skipped.
 */
export function resolveEntities(
  registry: RegistryEntry[],
  entryId: string,
  slotStart: number,
  slotCount: number,
): LockEntities {
  const byUniqueId = new Map<string, string>();
  for (const e of registry) {
    if (
      e.platform === "keymaster" &&
      e.config_entry_id === entryId &&
      !e.disabled_by &&
      e.unique_id
    ) {
      byUniqueId.set(e.unique_id, e.entity_id);
    }
  }
  const find = (prop: string): string | undefined =>
    byUniqueId.get(uniqueIdFor(entryId, prop));

  const slots = new Map<number, SlotEntities>();
  let isChild = false;
  for (let slot = slotStart; slot < slotStart + slotCount; slot++) {
    const p = `code_slots:${slot}`;
    const days: DayEntities[] = DAY_NAMES.map((_, i) => {
      const d = `${p}.accesslimit_day_of_week:${i}`;
      return {
        allowed: find(`switch.${d}.dow_enabled`),
        limitByTime: find(`switch.${d}.limit_by_time`),
        includeExclude: find(`switch.${d}.include_exclude`),
        start: find(`time.${d}.time_start`),
        end: find(`time.${d}.time_end`),
      };
    });
    const entities: SlotEntities = {
      slot,
      name: find(`text.${p}.name`),
      pin: find(`text.${p}.pin`),
      enabled: find(`switch.${p}.enabled`),
      notifications: find(`switch.${p}.notifications`),
      active: find(`binary_sensor.${p}.active`),
      lastUsed: find(`event.${p}.last_used`),
      synced: find(`sensor.${p}.synced`),
      overrideParent: find(`switch.${p}.override_parent`),
      reset: find(`button.${p}.reset`),
      countEnabled: find(`switch.${p}.accesslimit_count_enabled`),
      count: find(`number.${p}.accesslimit_count`),
      dateEnabled: find(`switch.${p}.accesslimit_date_range_enabled`),
      dateStart: find(`datetime.${p}.accesslimit_date_range_start`),
      dateEnd: find(`datetime.${p}.accesslimit_date_range_end`),
      weekEnabled: find(`switch.${p}.accesslimit_day_of_week_enabled`),
      days,
    };
    if (entities.overrideParent) {
      isChild = true;
    }
    slots.set(slot, entities);
  }
  return {
    connected: find("binary_sensor.connected"),
    autolockEnabled: find("switch.autolock_enabled"),
    autolockDay: find("number.autolock_min_day"),
    autolockNight: find("number.autolock_min_night"),
    retryLock: find("switch.retry_lock"),
    lockNotifications: find("switch.lock_notifications"),
    doorNotifications: find("switch.door_notifications"),
    autolockTimer: find("sensor.autolock_timer"),
    parentName: find("sensor.parent_name"),
    resetLock: find("button.reset_lock"),
    slots,
    isChild,
  };
}

/** Which limits to show: config flag AND the entities exist. */
export interface LimitVisibility {
  uses: boolean;
  dateRange: boolean;
  weekly: boolean;
}

export interface LimitFlags {
  show_uses?: boolean;
  show_date_range?: boolean;
  show_weekly_schedule?: boolean;
}

export function limitVisibility(
  slot: SlotEntities,
  flags: LimitFlags,
): LimitVisibility {
  return {
    uses:
      flags.show_uses !== false && !!slot.countEnabled && !!slot.count,
    dateRange:
      flags.show_date_range !== false &&
      !!slot.dateEnabled &&
      !!slot.dateStart &&
      !!slot.dateEnd,
    weekly:
      flags.show_weekly_schedule !== false &&
      !!slot.weekEnabled &&
      slot.days.some((d) => !!d.allowed),
  };
}

/* ---------------------------- state helpers ---------------------------- */

export function isUsable(s: StateLike | undefined): s is StateLike {
  return !!s && s.state !== "unavailable" && s.state !== "unknown";
}

export function isOn(s: StateLike | undefined): boolean {
  return !!s && s.state === "on";
}

/** The state's value, or "" when missing/unavailable/unknown. */
export function valueOf(s: StateLike | undefined): string {
  return isUsable(s) ? s.state : "";
}

/** Normalise "9:00", "09:00" or "09:00:00" to "HH:MM:SS"; "" if invalid. */
export function normalizeTime(value: string): string {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!m) {
    return "";
  }
  const h = Number(m[1]);
  const mi = Number(m[2]);
  const s = m[3] ? Number(m[3]) : 0;
  if (h > 23 || mi > 59 || s > 59) {
    return "";
  }
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(h)}:${p(mi)}:${p(s)}`;
}

/** "HH:MM" for an <input type="time">. */
export function timeForInput(state: StateLike | undefined): string {
  const t = normalizeTime(valueOf(state));
  return t ? t.slice(0, 5) : "";
}

/* ------------------------------ validation ------------------------------ */

export type Validation = { ok: true; value: string } | { ok: false; error: string };

function numAttr(s: StateLike | undefined, key: string): number | undefined {
  const v = s?.attributes?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function patternOk(s: StateLike | undefined, value: string): boolean {
  const pattern = s?.attributes?.pattern;
  if (typeof pattern !== "string" || !pattern) {
    return true;
  }
  try {
    return new RegExp(`^(?:${pattern})$`).test(value);
  } catch {
    return true;
  }
}

/** Slot name: free text within the entity's min/max/pattern. Empty clears it. */
export function validateName(value: string, entity: StateLike | undefined): Validation {
  const v = value.trim();
  const min = numAttr(entity, "min") ?? 0;
  const max = numAttr(entity, "max") ?? 100;
  if (v.length > max) {
    return { ok: false, error: `Name can be at most ${max} characters.` };
  }
  if (v.length > 0 && v.length < min) {
    return { ok: false, error: `Name needs at least ${min} characters.` };
  }
  if (!patternOk(entity, v)) {
    return { ok: false, error: "Name is not in an accepted format." };
  }
  return { ok: true, value: v };
}

export const MIN_PIN_LENGTH = 4;

/**
 * PIN rules mirror text.py: digits only, at least 4 long, or empty to clear
 * the code from the lock. Never echoes the PIN back in the message.
 */
export function validatePin(value: string, entity: StateLike | undefined): Validation {
  const v = value.trim();
  if (v === "") {
    return { ok: true, value: "" };
  }
  if (!/^\d+$/.test(v)) {
    return { ok: false, error: "PIN must be digits only." };
  }
  if (v.length < MIN_PIN_LENGTH) {
    return { ok: false, error: `PIN must be at least ${MIN_PIN_LENGTH} digits.` };
  }
  const min = numAttr(entity, "min") ?? 0;
  const max = numAttr(entity, "max") ?? 100;
  if (v.length < min) {
    return { ok: false, error: `PIN must be at least ${min} digits.` };
  }
  if (v.length > max) {
    return { ok: false, error: `PIN must be at most ${max} digits.` };
  }
  if (!patternOk(entity, v)) {
    return { ok: false, error: "PIN is not in an accepted format." };
  }
  return { ok: true, value: v };
}

/** Whole number within the entity's min/max, falling back to the given bounds. */
function validateWholeNumber(
  value: string,
  entity: StateLike | undefined,
  fallbackMin: number,
  fallbackMax: number,
): Validation {
  const v = value.trim();
  if (v === "" || !/^-?\d+$/.test(v)) {
    return { ok: false, error: "Enter a whole number." };
  }
  const n = Number(v);
  const min = numAttr(entity, "min") ?? fallbackMin;
  const max = numAttr(entity, "max") ?? fallbackMax;
  if (n < min || n > max) {
    return { ok: false, error: `Enter a number from ${min} to ${max}.` };
  }
  return { ok: true, value: String(n) };
}

/** Uses remaining (number.py: 0-100 uses). */
export function validateCount(value: string, entity: StateLike | undefined): Validation {
  return validateWholeNumber(value, entity, 0, 100);
}

/** Auto lock delay in whole minutes (number.py: 1-1440). */
export function validateMinutes(value: string, entity: StateLike | undefined): Validation {
  return validateWholeNumber(value, entity, 1, 1440);
}

export function validateTime(value: string): Validation {
  const t = normalizeTime(value);
  return t ? { ok: true, value: t } : { ok: false, error: "Enter a valid time." };
}

/* ------------------------ "limit on but incomplete" ----------------------- */
/*
 * These mirror KeymasterCoordinator._is_slot_active (coordinator.py):
 *  - uses: on and remaining is not a whole number > 0   -> slot inactive
 *  - date range: on and start or end missing            -> slot inactive
 *  - weekly: a day that is allowed + "limit by time" with start or end
 *    missing is inactive that day for BOTH include and exclude modes.
 */

export function usesIssue(
  countEnabled: StateLike | undefined,
  count: StateLike | undefined,
): string | undefined {
  if (!isOn(countEnabled)) {
    return undefined;
  }
  const raw = valueOf(count);
  const n = raw === "" ? NaN : Number(raw);
  if (!Number.isFinite(n)) {
    return "No number of uses is set, so this code will not work. Enter how many uses are left.";
  }
  if (n <= 0) {
    return "No uses are left, so this code will not work. Enter a number above 0 to enable it again.";
  }
  return undefined;
}

export function dateRangeIssue(
  enabled: StateLike | undefined,
  start: StateLike | undefined,
  end: StateLike | undefined,
): string | undefined {
  if (!isOn(enabled)) {
    return undefined;
  }
  const s = valueOf(start);
  const e = valueOf(end);
  if (!s || !e) {
    return "Both a start and an end are needed. Until they are set, this code will not work.";
  }
  if (Date.parse(e) < Date.parse(s)) {
    return "The end is before the start, so this code will not work.";
  }
  return undefined;
}

export function dayHoursIssue(
  day: DayEntities,
  states: StateMap,
): string | undefined {
  if (!day.allowed || !isOn(states[day.allowed])) {
    return undefined;
  }
  if (!day.limitByTime || !isOn(states[day.limitByTime])) {
    return undefined;
  }
  const s = valueOf(day.start ? states[day.start] : undefined);
  const e = valueOf(day.end ? states[day.end] : undefined);
  if (!s || !e) {
    return "Set a start and end time. Until then this code will not work on this day.";
  }
  // The coordinator compares times within a single day only (it never wraps
  // past midnight), so an end before the start (or equal to it) matters.
  const start = normalizeTime(s);
  const end = normalizeTime(e);
  if (!start || !end) {
    return undefined;
  }
  const exclude = !!day.includeExclude && states[day.includeExclude]?.state === "off";
  if (start > end) {
    return exclude
      ? "The end is earlier than the start. Hours can't run past midnight, so this exclusion has no effect and the code works all day."
      : "The end is earlier than the start. Hours can't run past midnight, so this code will not work on this day.";
  }
  if (start === end) {
    return exclude
      ? "The start and end are the same, so this exclusion has no effect and the code works all day."
      : "The start and end are the same, so this code will not work on this day.";
  }
  return undefined;
}

/** Limits hidden by the card config whose switch is still ON. */
export function hiddenActiveLimits(
  slot: SlotEntities,
  flags: LimitFlags,
  states: StateMap,
): string[] {
  const out: string[] = [];
  if (flags.show_uses === false && isOn(slot.countEnabled ? states[slot.countEnabled] : undefined)) {
    out.push("Number of uses");
  }
  if (
    flags.show_date_range === false &&
    isOn(slot.dateEnabled ? states[slot.dateEnabled] : undefined)
  ) {
    out.push("Date range");
  }
  if (
    flags.show_weekly_schedule === false &&
    isOn(slot.weekEnabled ? states[slot.weekEnabled] : undefined)
  ) {
    out.push("Weekly schedule");
  }
  return out;
}

export function noDaysAllowed(days: DayEntities[], states: StateMap): boolean {
  const known = days.filter((d) => !!d.allowed);
  return (
    known.length > 0 &&
    known.every((d) => {
      const s = states[d.allowed!];
      return isUsable(s) && s.state === "off";
    })
  );
}

/* ------------------------------- lock-level ------------------------------ */

/** True when the whole lock is offline (not just a child slot). */
export function lockOffline(lock: LockEntities, states: StateMap): boolean {
  if (lock.connected) {
    const c = states[lock.connected];
    if (c && c.state === "off") {
      return true;
    }
  }
  if (lock.isChild) {
    return false;
  }
  const enabledIds = [...lock.slots.values()]
    .map((s) => s.enabled)
    .filter((id): id is string => !!id);
  return (
    enabledIds.length > 0 &&
    enabledIds.every((id) => states[id]?.state === "unavailable")
  );
}

/** Tab label: the slot name, or the number when there is none. */
export function tabLabel(slot: SlotEntities, states: StateMap): string {
  const name = slot.name ? valueOf(states[slot.name]).trim() : "";
  return name || String(slot.slot);
}

/* ------------------- text shared by the slot view and Settings ------------------- */

/** "Yes"/"No" for a slot's active sensor; "—" when unknown. */
export function activeText(active: StateLike | undefined): string {
  return isUsable(active) ? (active.state === "on" ? "Yes" : "No") : "—";
}

export interface SyncStatus {
  /** What the card shows. */
  text: string;
  /** The sync sensor's own value, for a tooltip ("" when there is none). */
  raw: string;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

/** Weekday (Monday = 0) and "HH:MM:SS" of an instant in a time zone. */
function zonedDayAndTime(
  now: Date,
  tz: string,
): { day: number; time: string } | undefined {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      ...(isValidTimeZone(tz) ? { timeZone: tz } : {}),
    }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    const day = WEEKDAY_INDEX[get("weekday")];
    const time = normalizeTime(`${get("hour")}:${get("minute")}:${get("second")}`);
    return day === undefined || !time ? undefined : { day, time };
  } catch {
    return undefined;
  }
}

/**
 * Why a slot's code is not on the lock, in the order the coordinator checks
 * (`_is_slot_active`). "" when nothing explains it (the code is just not added yet).
 */
export function notOnLockReason(
  slot: SlotEntities,
  states: StateMap,
  now: Date,
  tz: string,
): string {
  const st = (id: string | undefined) => (id ? states[id] : undefined);
  // A hidden PIN ("[REDACTED]", "****") is still a PIN; only an empty one counts.
  if (slot.pin && !valueOf(st(slot.pin)).trim()) {
    return "no PIN";
  }
  if (slot.enabled && st(slot.enabled)?.state === "off") {
    return "turned off";
  }
  if (slot.countEnabled && isOn(st(slot.countEnabled))) {
    const raw = valueOf(st(slot.count)).trim();
    const n = raw === "" ? NaN : Number(raw);
    if (!Number.isFinite(n) || n <= 0) {
      return "no uses left";
    }
  }
  if (slot.dateEnabled && isOn(st(slot.dateEnabled))) {
    const a = Date.parse(valueOf(st(slot.dateStart)));
    const b = Date.parse(valueOf(st(slot.dateEnd)));
    const t = now.getTime();
    if (Number.isNaN(a) || Number.isNaN(b) || t < a || t > b) {
      return "outside its dates";
    }
  }
  if (slot.weekEnabled && isOn(st(slot.weekEnabled))) {
    const zt = zonedDayAndTime(now, tz);
    const day = zt ? slot.days[zt.day] : undefined;
    if (zt && day) {
      if (day.allowed && st(day.allowed)?.state === "off") {
        return "not allowed today";
      }
      if (day.limitByTime && isOn(st(day.limitByTime))) {
        const start = normalizeTime(valueOf(st(day.start)));
        const end = normalizeTime(valueOf(st(day.end)));
        const include = !day.includeExclude || st(day.includeExclude)?.state !== "off";
        const inside = !!start && !!end && start <= zt.time && zt.time <= end;
        if (!start || !end || (include ? !inside : inside)) {
          return "outside its hours";
        }
      }
    }
  }
  return "";
}

/**
 * A slot's sync sensor in plain words, plus the sensor's own value. The sensor
 * itself is unchanged (automations use it); "Disconnected" only means the code
 * is not on the lock, so say that and why.
 */
export function syncStatus(
  slot: SlotEntities,
  states: StateMap,
  now: Date,
  tz: string,
): SyncStatus {
  const raw = valueOf(slot.synced ? states[slot.synced] : undefined);
  switch (raw) {
    case "":
      return { text: "—", raw };
    case "Synced":
      return { text: "On the lock", raw };
    case "Adding":
      return { text: "Adding to the lock…", raw };
    case "Deleting":
      return { text: "Removing from the lock…", raw };
    case "Out of Sync":
      return { text: "Doesn't match the lock, retrying", raw };
    case "Disconnected": {
      const why = notOnLockReason(slot, states, now, tz) || "not added yet";
      return { text: `Not on the lock: ${why}`, raw };
    }
    default:
      return { text: raw, raw };
  }
}

/** When a code was last used, in the given time zone. */
export function lastUsedText(
  lastUsed: StateLike | undefined,
  tz: string,
  locale?: string,
): string {
  if (!lastUsed || lastUsed.state === "unavailable") {
    return "—";
  }
  if (lastUsed.state === "unknown") {
    return "Never";
  }
  return formatInZone(lastUsed.state, tz, locale) || "—";
}

/* ------------------------- keypads with paired digits ------------------------ */
/*
 * Some keypads put two digits on each key (1/2, 3/4, 5/6, 7/8, 9/0), so two
 * PINs that press the same keys in the same order can't be told apart.
 */

const KEY_OF: Record<string, string> = {
  "1": "a",
  "2": "a",
  "3": "b",
  "4": "b",
  "5": "c",
  "6": "c",
  "7": "d",
  "8": "d",
  "9": "e",
  "0": "e",
};

/** The keys a PIN presses, in order, or undefined for anything that isn't all digits. */
export function keySequence(pin: string): string | undefined {
  const v = pin.trim();
  if (v === "" || !/^\d+$/.test(v)) {
    return undefined;
  }
  return [...v].map((d) => KEY_OF[d]).join("");
}

export interface PinClashes {
  /** Slots with exactly this PIN. */
  exact: number[];
  /** Slots whose PIN differs but presses the same keys in the same order. */
  sameKeys: number[];
}

/**
 * Which other slots clash with `pin`. Empty, unknown/unavailable and non-digit
 * values (such as a hidden "[REDACTED]" or "****") are ignored on both sides.
 * An exact match wins over a same-keys match.
 */
export function pinClashes(
  pin: string,
  ownSlot: number,
  others: Array<{ slot: number; pin: string }>,
): PinClashes {
  const out: PinClashes = { exact: [], sameKeys: [] };
  const mine = keySequence(pin);
  if (mine === undefined) {
    return out;
  }
  const own = pin.trim();
  for (const o of others) {
    if (o.slot === ownSlot) {
      continue;
    }
    const theirs = keySequence(o.pin);
    if (theirs === undefined) {
      continue;
    }
    if (o.pin.trim() === own) {
      out.exact.push(o.slot);
    } else if (theirs === mine) {
      out.sameKeys.push(o.slot);
    }
  }
  return out;
}

/** Length of a generated PIN when the slot has no saved PIN to copy the length from. */
export const DEFAULT_GENERATED_PIN_LENGTH = 5;

/** How many random candidates generatePin tries before giving up. */
export const GENERATE_PIN_ATTEMPTS = 200;

function isRun(values: number[]): boolean {
  if (values.length < 2) {
    return false;
  }
  const step = values[1] - values[0];
  return (
    (step === 1 || step === -1) && values.every((v, i) => i === 0 || v - values[i - 1] === step)
  );
}

/**
 * A PIN that is too easy to guess. Weak means any of:
 *  - it presses only one key (11111, 12121, 1212);
 *  - its digits step by exactly +1 or -1 all the way (12345, 54321, 3456);
 *  - its keys step by exactly one key all the way (13579, 24680, 97531).
 * Not digits, or empty: not judged weak here (validation handles those).
 */
export function isWeakPin(pin: string): boolean {
  const keys = keySequence(pin);
  if (keys === undefined) {
    return false;
  }
  if (new Set(keys).size <= 1) {
    return true;
  }
  if (isRun([...pin.trim()].map(Number))) {
    return true;
  }
  return isRun([...keys].map((k) => k.charCodeAt(0)));
}

/** A uniform random number in [0, 1), from crypto when available. */
export function secureRandom(): number {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.getRandomValues) {
    return c.getRandomValues(new Uint32Array(1))[0] / 4294967296;
  }
  return Math.random();
}

/**
 * A random PIN of `length` digits that is not weak and neither matches nor
 * presses the same keys as any of `others` (empty and non-digit values are
 * ignored). Returns undefined if no candidate is found in a bounded number of
 * tries. `random` returns a number in [0, 1); inject one for tests.
 */
export function generatePin(
  length: number,
  others: string[],
  random: () => number = secureRandom,
): string | undefined {
  if (!Number.isInteger(length) || length < MIN_PIN_LENGTH) {
    return undefined;
  }
  const taken = new Set<string>();
  for (const o of others) {
    const k = keySequence(o);
    if (k !== undefined) {
      taken.add(k);
    }
  }
  for (let i = 0; i < GENERATE_PIN_ATTEMPTS; i++) {
    let pin = "";
    for (let j = 0; j < length; j++) {
      pin += String(Math.min(9, Math.floor(random() * 10)));
    }
    // Same keys covers an exact match too, since an equal PIN has equal keys.
    if (!isWeakPin(pin) && !taken.has(keySequence(pin) as string)) {
      return pin;
    }
  }
  return undefined;
}
