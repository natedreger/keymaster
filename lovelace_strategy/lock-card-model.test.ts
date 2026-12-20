import { describe, expect, it } from "vitest";

import {
  RegistryEntry,
  type SlotEntities,
  StateMap,
  dateRangeIssue,
  dayHoursIssue,
  generatePin,
  hiddenActiveLimits,
  isWeakPin,
  keySequence,
  limitVisibility,
  lockOffline,
  noDaysAllowed,
  normalizeTime,
  pinClashes,
  propSlug,
  resolveEntities,
  syncStatus,
  tabLabel,
  uniqueIdFor,
  usesIssue,
  validateCount,
  validateName,
  validatePin,
  validateTime,
} from "./lock-card-model";

const ENTRY = "01ABC";

function reg(prop: string, entityId: string, extra: Partial<RegistryEntry> = {}): RegistryEntry {
  return {
    entity_id: entityId,
    platform: "keymaster",
    config_entry_id: ENTRY,
    unique_id: uniqueIdFor(ENTRY, prop),
    disabled_by: null,
    ...extra,
  };
}

const st = (state: string, attributes: Record<string, unknown> = {}) => ({ state, attributes });

describe("entity mapping", () => {
  it("builds unique ids the way entity.py does", () => {
    expect(propSlug("switch.code_slots:1.accesslimit_day_of_week:0.dow_enabled")).toBe(
      "switch_code_slots_1_accesslimit_day_of_week_0_dow_enabled",
    );
    expect(uniqueIdFor("E", "text.code_slots:12.pin")).toBe("E_text_code_slots_12_pin");
  });

  it("uses registry entity ids even when the user renamed them", () => {
    const registry = [
      reg("text.code_slots:1.name", "text.my_custom_name_box"),
      reg("switch.code_slots:1.accesslimit_day_of_week:0.dow_enabled", "switch.mondays"),
      reg("switch.code_slots:1.accesslimit_day_of_week:6.dow_enabled", "switch.sundays"),
    ];
    const lock = resolveEntities(registry, ENTRY, 1, 2);
    const s1 = lock.slots.get(1)!;
    expect(s1.name).toBe("text.my_custom_name_box");
    expect(s1.days[0].allowed).toBe("switch.mondays");
    expect(s1.days[6].allowed).toBe("switch.sundays");
    expect(s1.days[3].allowed).toBeUndefined();
    expect(lock.slots.get(2)!.name).toBeUndefined();
  });

  it("ignores other platforms, other entries and disabled entities", () => {
    const registry = [
      reg("text.code_slots:1.name", "text.other_platform", { platform: "mqtt" }),
      reg("text.code_slots:1.pin", "text.other_entry", { config_entry_id: "OTHER" }),
      reg("switch.code_slots:1.enabled", "switch.disabled", { disabled_by: "user" }),
      reg("switch.code_slots:1.notifications", "switch.ok"),
    ];
    const s1 = resolveEntities(registry, ENTRY, 1, 1).slots.get(1)!;
    expect(s1.name).toBeUndefined();
    expect(s1.pin).toBeUndefined();
    expect(s1.enabled).toBeUndefined();
    expect(s1.notifications).toBe("switch.ok");
  });

  it("detects child locks by the override_parent entity", () => {
    const parent = resolveEntities([reg("switch.code_slots:1.enabled", "switch.e")], ENTRY, 1, 1);
    const child = resolveEntities(
      [reg("switch.code_slots:1.override_parent", "switch.o")],
      ENTRY,
      1,
      1,
    );
    expect(parent.isChild).toBe(false);
    expect(child.isChild).toBe(true);
  });
});

describe("limit visibility", () => {
  const registry = [
    reg("switch.code_slots:1.accesslimit_count_enabled", "switch.ce"),
    reg("number.code_slots:1.accesslimit_count", "number.c"),
    reg("switch.code_slots:1.accesslimit_day_of_week_enabled", "switch.we"),
    reg("switch.code_slots:1.accesslimit_day_of_week:0.dow_enabled", "switch.d0"),
  ];
  const slot = resolveEntities(registry, ENTRY, 1, 1).slots.get(1)!;

  it("shows limits whose entities exist, hides ones that don't (no date range configured)", () => {
    expect(limitVisibility(slot, {})).toEqual({ uses: true, dateRange: false, weekly: true });
  });

  it("false hides a limit; undefined and true show it", () => {
    expect(limitVisibility(slot, { show_uses: false }).uses).toBe(false);
    expect(limitVisibility(slot, { show_weekly_schedule: false }).weekly).toBe(false);
    expect(limitVisibility(slot, { show_uses: true, show_weekly_schedule: true })).toMatchObject({
      uses: true,
      weekly: true,
    });
  });
});

describe("validation", () => {
  it("PIN: digits only, at least 4, or empty to clear; never echoes the PIN", () => {
    expect(validatePin("", undefined)).toEqual({ ok: true, value: "" });
    expect(validatePin("1234", undefined)).toEqual({ ok: true, value: "1234" });
    for (const bad of ["123", "12a4", "12 34-"]) {
      const r = validatePin(bad, undefined);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error).not.toContain(bad);
      }
    }
  });

  it("PIN honours entity min/max/pattern", () => {
    expect(validatePin("123456", st("1", { max: 5 })).ok).toBe(false);
    expect(validatePin("12345", st("1", { min: 6 })).ok).toBe(false);
    expect(validatePin("1234", st("1", { pattern: "[0-9]{6}" })).ok).toBe(false);
    expect(validatePin("123456", st("1", { pattern: "[0-9]{6}" })).ok).toBe(true);
  });

  it("name: trimmed, may be empty, limited by max", () => {
    expect(validateName("  Nate ", undefined)).toEqual({ ok: true, value: "Nate" });
    expect(validateName("", undefined)).toEqual({ ok: true, value: "" });
    expect(validateName("x".repeat(11), st("", { max: 10 })).ok).toBe(false);
  });

  it("count: whole number inside min/max", () => {
    expect(validateCount("5", undefined)).toEqual({ ok: true, value: "5" });
    expect(validateCount("0", undefined).ok).toBe(true);
    expect(validateCount("101", undefined).ok).toBe(false);
    expect(validateCount("-1", undefined).ok).toBe(false);
    expect(validateCount("2.5", undefined).ok).toBe(false);
    expect(validateCount("", undefined).ok).toBe(false);
    expect(validateCount("7", st("3", { min: 1, max: 5 })).ok).toBe(false);
  });

  it("time normalisation", () => {
    expect(normalizeTime("9:00")).toBe("09:00:00");
    expect(normalizeTime("09:05:07")).toBe("09:05:07");
    expect(normalizeTime("24:00")).toBe("");
    expect(validateTime("").ok).toBe(false);
    expect(validateTime("17:30")).toEqual({ ok: true, value: "17:30:00" });
  });
});

describe("incomplete limits (mirrors coordinator._is_slot_active)", () => {
  it("uses: on without a positive count is flagged", () => {
    expect(usesIssue(st("on"), st("unknown"))).toMatch(/will not work/);
    expect(usesIssue(st("on"), st("0"))).toMatch(/No uses are left/);
    expect(usesIssue(st("on"), st("3"))).toBeUndefined();
    expect(usesIssue(st("off"), st("0"))).toBeUndefined();
  });

  it("date range: both ends required when on; end before start flagged", () => {
    expect(dateRangeIssue(st("on"), st("unknown"), st("2026-02-01T00:00:00+00:00"))).toBeTruthy();
    expect(dateRangeIssue(st("on"), st("2026-02-01T00:00:00+00:00"), st("2026-01-01T00:00:00+00:00"))).toBeTruthy();
    expect(dateRangeIssue(st("on"), st("2026-01-01T00:00:00+00:00"), st("2026-02-01T00:00:00+00:00"))).toBeUndefined();
    expect(dateRangeIssue(st("off"), st("unknown"), st("unknown"))).toBeUndefined();
  });

  it("day hours: allowed + limited with a missing time is flagged in either mode", () => {
    const day = { allowed: "a", limitByTime: "l", includeExclude: "i", start: "s", end: "e" };
    const base: StateMap = { a: st("on"), l: st("on"), i: st("on"), s: st("09:00:00"), e: st("unknown") };
    expect(dayHoursIssue(day, base)).toBeTruthy();
    expect(dayHoursIssue(day, { ...base, i: st("off") })).toBeTruthy();
    expect(dayHoursIssue(day, { ...base, e: st("17:00:00") })).toBeUndefined();
    expect(dayHoursIssue(day, { ...base, a: st("off") })).toBeUndefined();
    expect(dayHoursIssue(day, { ...base, l: st("off") })).toBeUndefined();
  });

  it("day hours: overnight and equal times warn per mode (no wrap past midnight)", () => {
    const day = { allowed: "a", limitByTime: "l", includeExclude: "i", start: "s", end: "e" };
    const over: StateMap = { a: st("on"), l: st("on"), i: st("on"), s: st("22:00:00"), e: st("06:00:00") };
    expect(dayHoursIssue(day, over)).toMatch(/past midnight.*will not work/);
    expect(dayHoursIssue(day, { ...over, i: st("off") })).toMatch(/past midnight.*no effect.*all day/);
    const same: StateMap = { ...over, s: st("09:00:00"), e: st("09:00")  };
    expect(dayHoursIssue(day, same)).toMatch(/same.*will not work/);
    expect(dayHoursIssue(day, { ...same, i: st("off") })).toMatch(/same.*no effect/);
    expect(dayHoursIssue(day, { ...over, l: st("off") })).toBeUndefined();
    expect(dayHoursIssue(day, { ...over, a: st("off") })).toBeUndefined();
  });

  it("hiddenActiveLimits names hidden limits whose switch is on", () => {
    const slot = {
      slot: 1,
      days: [],
      countEnabled: "c",
      dateEnabled: "d",
      weekEnabled: "w",
    } as unknown as SlotEntities;
    const states: StateMap = { c: st("on"), d: st("off"), w: st("on") };
    expect(hiddenActiveLimits(slot, { show_uses: false, show_date_range: false, show_weekly_schedule: false }, states)).toEqual([
      "Number of uses",
      "Weekly schedule",
    ]);
    expect(hiddenActiveLimits(slot, {}, states)).toEqual([]);
  });

  it("no days allowed", () => {
    const days = [{ allowed: "a" }, { allowed: "b" }];
    expect(noDaysAllowed(days, { a: st("off"), b: st("off") })).toBe(true);
    expect(noDaysAllowed(days, { a: st("off"), b: st("on") })).toBe(false);
    expect(noDaysAllowed(days, { a: st("unavailable"), b: st("off") })).toBe(false);
  });
});

describe("lock level", () => {
  const registry = [
    reg("binary_sensor.connected", "binary_sensor.net"),
    reg("switch.code_slots:1.enabled", "switch.e1"),
    reg("switch.code_slots:2.enabled", "switch.e2"),
  ];
  const lock = resolveEntities(registry, ENTRY, 1, 2);

  it("offline when the connection sensor is off or every slot is unavailable", () => {
    expect(lockOffline(lock, { "binary_sensor.net": st("off") })).toBe(true);
    expect(
      lockOffline(lock, {
        "binary_sensor.net": st("on"),
        "switch.e1": st("unavailable"),
        "switch.e2": st("unavailable"),
      }),
    ).toBe(true);
    expect(
      lockOffline(lock, { "binary_sensor.net": st("on"), "switch.e1": st("on"), "switch.e2": st("unavailable") }),
    ).toBe(false);
  });

  it("tab label is the slot name or the number", () => {
    const reg2 = resolveEntities([reg("text.code_slots:1.name", "text.n1")], ENTRY, 1, 2);
    expect(tabLabel(reg2.slots.get(1)!, { "text.n1": st("Nate") })).toBe("Nate");
    expect(tabLabel(reg2.slots.get(1)!, { "text.n1": st("unknown") })).toBe("1");
    expect(tabLabel(reg2.slots.get(1)!, { "text.n1": st("unavailable") })).toBe("1");
    expect(tabLabel(reg2.slots.get(2)!, {})).toBe("2");
  });
});

describe("paired-digit keypad helpers", () => {
  it("maps digits to keys, including 9/0, in order and length", () => {
    expect(keySequence("1357")).toBe(keySequence("2468"));
    expect(keySequence("9090")).toBe(keySequence("0909"));
    expect(keySequence("9")).toBe(keySequence("0"));
    expect(keySequence("1357")).not.toBe(keySequence("3157")); // order matters
    expect(keySequence("1357")).not.toBe(keySequence("13579")); // length matters
    expect(keySequence("1357")).not.toBe(keySequence("1359"));
  });

  it("gives no keys for empty or non-digit values", () => {
    for (const v of ["", " ", "[REDACTED]", "****", "unknown", "12a4"]) {
      expect(keySequence(v)).toBeUndefined();
    }
  });

  it("finds exact and same-key matches by slot, exact winning, ignoring junk", () => {
    const others = [
      { slot: 1, pin: "4826" },
      { slot: 2, pin: "3715" },
      { slot: 3, pin: "" },
      { slot: 4, pin: "[REDACTED]" },
      { slot: 5, pin: "3715" },
      { slot: 6, pin: "9999" },
      { slot: 7, pin: "unavailable" },
    ];
    expect(pinClashes("3715", 9, others)).toEqual({ exact: [2, 5], sameKeys: [1] });
    expect(pinClashes("3716", 9, others)).toEqual({ exact: [], sameKeys: [1, 2, 5] });
    expect(pinClashes("4826", 1, others)).toEqual({ exact: [], sameKeys: [2, 5] }); // own slot skipped
    expect(pinClashes("", 9, others)).toEqual({ exact: [], sameKeys: [] });
    expect(pinClashes("****", 9, others)).toEqual({ exact: [], sameKeys: [] });
    expect(pinClashes("1234", 9, others)).toEqual({ exact: [], sameKeys: [] });
  });
});

describe("isWeakPin", () => {
  it("flags one-key, digit-run and key-run PINs", () => {
    for (const w of ["11111", "12121", "1212", "00000", "12345", "54321", "23456", "13579", "24680", "97531"]) {
      expect(isWeakPin(w), w).toBe(true);
    }
  });
  it("accepts other PINs and ignores non-digits", () => {
    for (const ok of ["48261", "13590", "1359", "10293"]) {
      expect(isWeakPin(ok), ok).toBe(false);
    }
    expect(isWeakPin("")).toBe(false);
    expect(isWeakPin("****")).toBe(false);
  });
});

describe("generatePin", () => {
  /** A deterministic random source: a repeatable sequence in [0, 1). */
  const seeded = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  it("makes a digit string of the requested length", () => {
    for (const len of [4, 5, 8]) {
      expect(generatePin(len, [], seeded(len))).toMatch(new RegExp(`^\\d{${len}}$`));
    }
  });

  it("works with the real random source", () => {
    expect(generatePin(5, [])).toMatch(/^\d{5}$/);
  });

  it("never clashes with or presses the same keys as the others, and is never weak", () => {
    const others = ["48261", "", "unknown", "****", "90817"];
    const taken = others.map(keySequence);
    const rnd = seeded(7);
    for (let i = 0; i < 300; i++) {
      const pin = generatePin(5, others, rnd)!;
      expect(pin).toBeDefined();
      expect(others).not.toContain(pin);
      expect(taken).not.toContain(keySequence(pin));
      expect(isWeakPin(pin)).toBe(false);
    }
  });

  it("returns undefined when it cannot find one", () => {
    expect(generatePin(5, [], () => 0)).toBeUndefined(); // 00000 is weak
    expect(generatePin(5, ["48261"], () => 0.5)).toBeUndefined(); // 55555 is weak
    expect(generatePin(3, [], seeded(1))).toBeUndefined(); // too short
  });

  it("returns undefined when the only candidate shares keys with another PIN", () => {
    // Always yields 48261 (digits 4,8,2,6,1), whose keys match another slot's 37151.
    const digits = [4, 8, 2, 6, 1];
    let i = 0;
    const fixed = () => (digits[i++ % 5] + 0.5) / 10;
    expect(generatePin(5, ["37151"], fixed)).toBeUndefined();
    i = 0;
    expect(generatePin(5, [], fixed)).toBe("48261");
  });
});

describe("syncStatus", () => {
  const day = (n: number) => ({
    allowed: `d${n}_allowed`,
    limitByTime: `d${n}_lim`,
    includeExclude: `d${n}_inc`,
    start: `d${n}_start`,
    end: `d${n}_end`,
  });
  const slot: SlotEntities = {
    slot: 1,
    pin: "pin",
    enabled: "en",
    synced: "sync",
    countEnabled: "ce",
    count: "cnt",
    dateEnabled: "de",
    dateStart: "ds",
    dateEnd: "dend",
    weekEnabled: "we",
    days: [0, 1, 2, 3, 4, 5, 6].map(day),
  };
  const make = (over: Record<string, string> = {}): StateMap => {
    const base: Record<string, string> = {
      sync: "Disconnected",
      pin: "1234",
      en: "on",
      ce: "off",
      cnt: "3",
      de: "off",
      we: "off",
    };
    return Object.fromEntries(
      Object.entries({ ...base, ...over }).map(([k, v]) => [k, st(v)]),
    );
  };
  const NOW = new Date("2026-06-03T15:00:00Z"); // Wednesday
  const text = (over: Record<string, string> = {}, now = NOW, tz = "UTC") =>
    syncStatus(slot, make(over), now, tz).text;

  it("maps the plain values", () => {
    const t = (v: string) => syncStatus(slot, make({ sync: v }), NOW, "UTC");
    expect(t("Synced")).toEqual({ text: "On the lock", raw: "Synced" });
    expect(t("Adding").text).toBe("Adding to the lock…");
    expect(t("Deleting").text).toBe("Removing from the lock…");
    expect(t("Out of Sync").text).toBe("Doesn't match the lock, retrying");
    expect(t("Weird")).toEqual({ text: "Weird", raw: "Weird" });
  });

  it("shows a dash when the sensor is missing, unknown or unavailable", () => {
    expect(syncStatus({ ...slot, synced: undefined }, {}, NOW, "UTC")).toEqual({ text: "—", raw: "" });
    expect(text({ sync: "unknown" })).toBe("—");
    expect(text({ sync: "unavailable" })).toBe("—");
    expect(syncStatus(slot, {}, NOW, "UTC").text).toBe("—");
  });

  it("says not added yet when nothing explains Disconnected", () => {
    expect(text()).toBe("Not on the lock: not added yet");
  });

  it("explains an empty PIN but not a hidden one", () => {
    expect(text({ pin: "" })).toBe("Not on the lock: no PIN");
    expect(text({ pin: "unknown" })).toBe("Not on the lock: no PIN");
    expect(text({ pin: "[REDACTED]" })).toBe("Not on the lock: not added yet");
    expect(text({ pin: "****" })).toBe("Not on the lock: not added yet");
  });

  it("explains a disabled slot", () => {
    expect(text({ en: "off" })).toBe("Not on the lock: turned off");
  });

  it("explains used-up codes", () => {
    expect(text({ ce: "on", cnt: "0" })).toBe("Not on the lock: no uses left");
    expect(text({ ce: "on", cnt: "unknown" })).toBe("Not on the lock: no uses left");
    expect(text({ ce: "on", cnt: "abc" })).toBe("Not on the lock: no uses left");
    expect(text({ ce: "on", cnt: "2.0" })).toBe("Not on the lock: not added yet");
    expect(text({ ce: "off", cnt: "0" })).toBe("Not on the lock: not added yet");
  });

  it("explains dates", () => {
    const on = { de: "on" };
    const range = { ds: "2026-06-01T00:00:00+00:00", dend: "2026-06-30T00:00:00+00:00" };
    expect(text({ ...on, ...range })).toBe("Not on the lock: not added yet");
    expect(text({ ...on, ds: "2026-07-01T00:00:00+00:00", dend: "2026-07-02T00:00:00+00:00" })).toBe(
      "Not on the lock: outside its dates",
    );
    expect(text({ ...on, ds: "2026-05-01T00:00:00+00:00", dend: "2026-05-02T00:00:00+00:00" })).toBe(
      "Not on the lock: outside its dates",
    );
    expect(text({ ...on, ds: "unknown", dend: range.dend })).toBe("Not on the lock: outside its dates");
    expect(text({ ...on, ds: range.ds })).toBe("Not on the lock: outside its dates");
  });

  it("explains weekly schedule days", () => {
    // 2026-06-03 is a Wednesday = index 2
    expect(text({ we: "on", d2_allowed: "off" })).toBe("Not on the lock: not allowed today");
    expect(text({ we: "on", d2_allowed: "on" })).toBe("Not on the lock: not added yet");
    expect(text({ we: "on", d1_allowed: "off", d2_allowed: "on" })).toBe(
      "Not on the lock: not added yet",
    );
    expect(text({ we: "off", d2_allowed: "off" })).toBe("Not on the lock: not added yet");
  });

  it("explains hours, include and exclude, inclusive of the ends", () => {
    const inc = { we: "on", d2_allowed: "on", d2_lim: "on", d2_inc: "on", d2_start: "09:00:00", d2_end: "17:00:00" };
    expect(text(inc)).toBe("Not on the lock: not added yet"); // 15:00 is inside 09-17
    expect(text({ ...inc, d2_start: "16:00:00", d2_end: "18:00:00" })).toBe(
      "Not on the lock: outside its hours",
    );
    expect(text({ ...inc, d2_inc: "off" })).toBe("Not on the lock: outside its hours");
    expect(text({ ...inc, d2_inc: "off", d2_start: "16:00:00", d2_end: "18:00:00" })).toBe(
      "Not on the lock: not added yet",
    );
  });

  it("uses the lock's time zone for the day and the time", () => {
    const hours = { we: "on", d2_allowed: "on", d2_lim: "on", d2_start: "09:00:00", d2_end: "17:00:00" };
    const at = new Date("2026-06-03T20:00:00Z"); // 20:00 UTC, 16:00 New York
    expect(text({ ...hours, d2_inc: "on" }, at, "UTC")).toBe("Not on the lock: outside its hours");
    expect(text({ ...hours, d2_inc: "on" }, at, "America/New_York")).toBe(
      "Not on the lock: not added yet",
    );
    expect(text({ ...hours, d2_inc: "off" }, at, "America/New_York")).toBe(
      "Not on the lock: outside its hours",
    );
    expect(text({ ...hours, d2_inc: "off" }, at, "UTC")).toBe("Not on the lock: not added yet");
    // 02:00 UTC Thursday is still Wednesday evening in New York
    const late = new Date("2026-06-04T02:00:00Z");
    expect(text({ we: "on", d2_allowed: "off" }, late, "America/New_York")).toBe(
      "Not on the lock: not allowed today",
    );
    expect(text({ we: "on", d2_allowed: "off" }, late, "UTC")).toBe("Not on the lock: not added yet");
    // ends are inclusive
    const edge = new Date("2026-06-03T17:00:00Z");
    expect(text({ ...hours, d2_inc: "on" }, edge, "UTC")).toBe("Not on the lock: not added yet");
    expect(text({ ...hours, d2_inc: "off" }, edge, "UTC")).toBe("Not on the lock: outside its hours");
  });

  it("treats missing hours as outside", () => {
    expect(text({ we: "on", d2_allowed: "on", d2_lim: "on", d2_inc: "on" })).toBe(
      "Not on the lock: outside its hours",
    );
    expect(text({ we: "on", d2_allowed: "on", d2_lim: "on", d2_inc: "off", d2_start: "09:00:00" })).toBe(
      "Not on the lock: outside its hours",
    );
  });

  it("reports the first reason in the coordinator's order", () => {
    const all = {
      pin: "",
      en: "off",
      ce: "on",
      cnt: "0",
      de: "on",
      ds: "2020-01-01T00:00:00+00:00",
      dend: "2020-01-02T00:00:00+00:00",
      we: "on",
      d2_allowed: "off",
    };
    expect(text(all)).toContain("no PIN");
    expect(text({ ...all, pin: "1234" })).toContain("turned off");
    expect(text({ ...all, pin: "1234", en: "on" })).toContain("no uses left");
    expect(text({ ...all, pin: "1234", en: "on", ce: "off" })).toContain("outside its dates");
    expect(text({ ...all, pin: "1234", en: "on", ce: "off", de: "off" })).toContain("not allowed today");
  });
});
