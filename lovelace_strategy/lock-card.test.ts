import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HomeAssistant } from "./ha_type_stubs";
import {
  CONFIG_CHANGED_EVENT,
  KeymasterLockCard,
  REMASK_TIMEOUT_MS,
  reloadTiming,
} from "./lock-card";
import { DAY_NAMES, RegistryEntry, keySequence, uniqueIdFor } from "./lock-card-model";

if (!customElements.get("keymaster-lock-card")) {
  customElements.define("keymaster-lock-card", KeymasterLockCard);
}

const ENTRY = "entry1";
const FAKE_PIN = "4826";

/** The slot tabs only; the Settings tab always comes first and is skipped. */
function slotTabs(el: KeymasterLockCard) {
  return qa(el, '[role="tab"]').filter((t) => t.id !== "tab-settings");
}

type St = { state: string; attributes: Record<string, unknown> };

function slotProps(slot: number, opts: { dateRange?: boolean; child?: boolean } = {}) {
  const p = `code_slots:${slot}`;
  const props: Array<[string, string, string]> = [
    // [prop, entity_id, ...]
    [`text.${p}.name`, `text.s${slot}_name`, ""],
    [`text.${p}.pin`, `text.s${slot}_pin`, ""],
    [`switch.${p}.enabled`, `switch.s${slot}_enabled`, ""],
    [`switch.${p}.notifications`, `switch.s${slot}_notif`, ""],
    [`binary_sensor.${p}.active`, `binary_sensor.s${slot}_active`, ""],
    [`event.${p}.last_used`, `event.s${slot}_last_used`, ""],
    [`sensor.${p}.synced`, `sensor.s${slot}_synced`, ""],
    [`button.${p}.reset`, `button.s${slot}_reset`, ""],
    [`switch.${p}.accesslimit_count_enabled`, `switch.s${slot}_count_enabled`, ""],
    [`number.${p}.accesslimit_count`, `number.s${slot}_count`, ""],
    [`switch.${p}.accesslimit_day_of_week_enabled`, `switch.s${slot}_week_enabled`, ""],
  ];
  if (opts.dateRange !== false) {
    props.push(
      [`switch.${p}.accesslimit_date_range_enabled`, `switch.s${slot}_date_enabled`, ""],
      [`datetime.${p}.accesslimit_date_range_start`, `datetime.s${slot}_date_start`, ""],
      [`datetime.${p}.accesslimit_date_range_end`, `datetime.s${slot}_date_end`, ""],
    );
  }
  if (opts.child) {
    props.push([`switch.${p}.override_parent`, `switch.s${slot}_override`, ""]);
  }
  DAY_NAMES.forEach((_, i) => {
    const d = `${p}.accesslimit_day_of_week:${i}`;
    props.push(
      [`switch.${d}.dow_enabled`, `switch.s${slot}_d${i}_allowed`, ""],
      [`switch.${d}.limit_by_time`, `switch.s${slot}_d${i}_limit`, ""],
      [`switch.${d}.include_exclude`, `switch.s${slot}_d${i}_incl`, ""],
      [`time.${d}.time_start`, `time.s${slot}_d${i}_start`, ""],
      [`time.${d}.time_end`, `time.s${slot}_d${i}_end`, ""],
    );
  });
  return props;
}

function makeRegistry(opts: { dateRange?: boolean; child?: boolean; slots?: number } = {}) {
  const reg: RegistryEntry[] = [
    {
      entity_id: "binary_sensor.lock_net",
      platform: "keymaster",
      config_entry_id: ENTRY,
      unique_id: uniqueIdFor(ENTRY, "binary_sensor.connected"),
    },
  ];
  for (let slot = 1; slot <= (opts.slots ?? 2); slot++) {
    for (const [prop, id] of slotProps(slot, opts)) {
      reg.push({
        entity_id: id,
        platform: "keymaster",
        config_entry_id: ENTRY,
        unique_id: uniqueIdFor(ENTRY, prop),
        disabled_by: null,
      });
    }
  }
  return reg;
}

function baseStates(slots = 2): Record<string, St> {
  const s: Record<string, St> = {
    "binary_sensor.lock_net": { state: "on", attributes: {} },
  };
  const put = (id: string, state: string, attributes: Record<string, unknown> = {}) => {
    s[id] = { state, attributes };
  };
  for (let n = 1; n <= slots; n++) {
    put(`text.s${n}_name`, n === 1 ? "Nate" : "unknown", { min: 0, max: 100 });
    put(`text.s${n}_pin`, n === 1 ? FAKE_PIN : "unknown", { min: 0, max: 100, mode: "text" });
    put(`switch.s${n}_enabled`, n === 1 ? "on" : "off");
    put(`switch.s${n}_notif`, "off");
    put(`binary_sensor.s${n}_active`, n === 1 ? "on" : "off");
    put(`event.s${n}_last_used`, "unknown");
    put(`sensor.s${n}_synced`, "Synced");
    put(`button.s${n}_reset`, "unknown");
    put(`switch.s${n}_count_enabled`, "off");
    put(`number.s${n}_count`, "unknown", { min: 0, max: 100 });
    put(`switch.s${n}_date_enabled`, "off");
    put(`datetime.s${n}_date_start`, "unknown");
    put(`datetime.s${n}_date_end`, "unknown");
    put(`switch.s${n}_week_enabled`, n === 1 ? "on" : "off");
    for (let i = 0; i < 7; i++) {
      put(`switch.s${n}_d${i}_allowed`, i < 5 ? "on" : "off");
      put(`switch.s${n}_d${i}_limit`, i === 1 ? "on" : "off");
      put(`switch.s${n}_d${i}_incl`, "on");
      put(`time.s${n}_d${i}_start`, i === 1 ? "09:00:00" : "unknown");
      put(`time.s${n}_d${i}_end`, i === 1 ? "17:00:00" : "unknown");
    }
  }
  return s;
}

interface Ctx {
  el: KeymasterLockCard;
  hass: HomeAssistant;
  states: Record<string, St>;
  callService: ReturnType<typeof vi.fn>;
  callWS: ReturnType<typeof vi.fn>;
  callApi: ReturnType<typeof vi.fn>;
  push(changes: Record<string, St>): Promise<void>;
}

async function mount(
  opts: {
    config?: Record<string, unknown>;
    registry?: RegistryEntry[];
    states?: Record<string, St>;
    admin?: boolean;
    tz?: string;
    slots?: number;
    callService?: ReturnType<typeof vi.fn>;
    child?: boolean;
    badges?: unknown[];
    /** Lock-level entities: [prop, entity_id, state, attributes]. */
    lockProps?: Array<[string, string, string, Record<string, unknown>?]>;
    callApi?: ReturnType<typeof vi.fn>;
  } = {},
): Promise<Ctx> {
  const slots = opts.slots ?? 2;
  const registry = opts.registry ?? makeRegistry({ child: opts.child, slots });
  const extraStates: Record<string, St> = {};
  for (const [prop, id, state, attributes] of opts.lockProps ?? []) {
    registry.push({
      entity_id: id,
      platform: "keymaster",
      config_entry_id: ENTRY,
      unique_id: uniqueIdFor(ENTRY, prop),
      disabled_by: null,
    });
    extraStates[id] = { state, attributes: attributes ?? {} };
  }
  const callApi = opts.callApi ?? vi.fn().mockRejectedValue(new Error("no api"));
  const callWS = vi.fn(async (msg: { type: string }) => {
    if (msg.type === "keymaster/get_view_metadata") {
      return { title: "Front Door", badges: opts.badges ?? [], config_entry_id: ENTRY, slot_start: 1, slot_count: slots };
    }
    if (msg.type === "config/entity_registry/list") {
      return [...registry];
    }
    if (msg.type === "keymaster/get_section_config") {
      return { type: "grid", cards: [{ type: "markdown", content: "parent values" }] };
    }
    throw new Error("unexpected " + msg.type);
  });
  const callService = opts.callService ?? vi.fn().mockResolvedValue(undefined);
  let states = Object.fromEntries(
    Object.entries({ ...(opts.states ?? baseStates(slots)), ...extraStates }).map(([k, v]) => [k, { entity_id: k, ...v }]),
  );
  const makeHass = (): HomeAssistant =>
    ({
      config: { time_zone: opts.tz ?? "America/New_York" },
      states: { ...states },
      user: { is_admin: opts.admin ?? true },
      callService,
      callWS,
      callApi,
    }) as unknown as HomeAssistant;

  const el = document.createElement("keymaster-lock-card") as KeymasterLockCard;
  el.setConfig({ type: "custom:keymaster-lock-card", config_entry_id: ENTRY, ...opts.config });
  el.hass = makeHass();
  document.body.appendChild(el);
  await settle(el);
  const ctx: Ctx = {
    el,
    get hass() {
      return el.hass!;
    },
    states: states as unknown as Record<string, St>,
    callService,
    callWS,
    callApi,
    async push(changes) {
      states = {
        ...states,
        ...Object.fromEntries(
          Object.entries(changes).map(([k, v]) => [k, { entity_id: k, ...v }]),
        ),
      };
      el.hass = makeHass();
      await settle(el);
    },
  };
  return ctx;
}

async function settle(el: KeymasterLockCard) {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
    await el.updateComplete;
    await new Promise((r) => setTimeout(r, 0));
  }
}

const q = <T extends Element = HTMLElement>(el: KeymasterLockCard, sel: string) =>
  el.shadowRoot!.querySelector<T>(sel);
const qa = <T extends Element = HTMLElement>(el: KeymasterLockCard, sel: string) =>
  [...el.shadowRoot!.querySelectorAll<T>(sel)];
const input = (el: KeymasterLockCard, label: string) =>
  q<HTMLInputElement>(el, `input[aria-label="${label}"]`)!;

async function type(el: KeymasterLockCard, inp: HTMLInputElement, value: string) {
  inp.value = value;
  inp.dispatchEvent(new Event("input", { bubbles: true }));
  await settle(el);
}
async function blur(el: KeymasterLockCard, inp: HTMLInputElement) {
  inp.dispatchEvent(new Event("blur"));
  await settle(el);
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("loading", () => {
  it("loads metadata and registry once, not on every hass update", async () => {
    const c = await mount();
    expect(c.callWS).toHaveBeenCalledTimes(2);
    await c.push({ "switch.s1_notif": { state: "on", attributes: {} } });
    await c.push({ "switch.s1_notif": { state: "off", attributes: {} } });
    expect(c.callWS).toHaveBeenCalledTimes(2);
  });

  it("shows an error with retry when loading fails", async () => {
    const c = await mount();
    const failing = vi.fn().mockRejectedValue(new Error("boom"));
    const el = document.createElement("keymaster-lock-card") as KeymasterLockCard;
    el.setConfig({ type: "x", lock_name: "Nope" });
    el.hass = { ...c.hass, callWS: failing } as unknown as HomeAssistant;
    document.body.appendChild(el);
    await settle(el);
    expect(q(el, '[role="alert"]')!.textContent).toContain("boom");
    const retry = qa(el, "button").find((b) => b.textContent!.includes("Retry"))!;
    el.hass = { ...c.hass } as unknown as HomeAssistant;
    retry.click();
    await settle(el);
    expect(q(el, '[role="tablist"]')).toBeTruthy();
  });

  it("ignores a stale load when the config changes", async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => (releaseFirst = r));
    const reg2 = makeRegistry({ slots: 1 });
    const callWS = vi.fn(async (msg: { type: string; config_entry_id?: string; lock_name?: string }) => {
      if (msg.type === "keymaster/get_view_metadata") {
        if (msg.lock_name === "Old") {
          await gate;
          return { title: "Old Lock", badges: [], config_entry_id: ENTRY, slot_start: 1, slot_count: 1 };
        }
        return { title: "New Lock", badges: [], config_entry_id: ENTRY, slot_start: 1, slot_count: 1 };
      }
      return reg2;
    });
    const el = document.createElement("keymaster-lock-card") as KeymasterLockCard;
    el.hass = {
      config: { time_zone: "UTC" },
      states: baseStates(1),
      callService: vi.fn(),
      callWS,
    } as unknown as HomeAssistant;
    el.setConfig({ type: "x", lock_name: "Old" });
    document.body.appendChild(el);
    await settle(el);
    el.setConfig({ type: "x", lock_name: "New" });
    await settle(el);
    releaseFirst();
    await settle(el);
    expect(q(el, ".title")!.textContent).toBe("New Lock");
  });

  it("validates config", () => {
    const el = new KeymasterLockCard();
    expect(() => el.setConfig({ type: "x" })).toThrow();
    expect(() => el.setConfig({ type: "x", lock_name: "a", config_entry_id: "b" })).toThrow();
    expect(() => el.setConfig({ type: "x", lock_name: "a", show_uses: "no" as unknown as boolean })).toThrow();
    expect(() => el.setConfig({ type: "x", lock_name: "a" })).not.toThrow();
    expect(el.getCardSize()).toBeGreaterThan(0);
    expect(el.getGridOptions()).toHaveProperty("columns");
    expect(KeymasterLockCard.getStubConfig()).toHaveProperty("type", "custom:keymaster-lock-card");
  });
});

describe("tabs", () => {
  it("labels tabs by name or number with ARIA roles and roving tabindex", async () => {
    const c = await mount();
    const all = qa(c.el, '[role="tab"]');
    expect(all).toHaveLength(3);
    expect(all[0].id).toBe("tab-settings");
    expect(all[0].textContent).toContain("Settings");
    expect(all[0].getAttribute("aria-selected")).toBe("false");
    expect(all[0].getAttribute("tabindex")).toBe("-1");
    expect(all[0].querySelector("svg.gear")).toBeTruthy();
    const tabs = all.slice(1);
    expect(tabs[0].textContent).toContain("Nate");
    expect(tabs[1].textContent!.trim()).toBe("2");
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(tabs[1].getAttribute("aria-selected")).toBe("false");
    expect(tabs[0].getAttribute("tabindex")).toBe("0");
    expect(tabs[1].getAttribute("tabindex")).toBe("-1");
    expect(q(c.el, '[role="tablist"]')).toBeTruthy();
    expect(q(c.el, '[role="tabpanel"]')).toBeTruthy();
  });

  it("supports arrow, Home and End keys and keeps the tab across hass updates", async () => {
    const c = await mount({ slots: 3, registry: makeRegistry({ slots: 3 }), states: baseStates(3) });
    const key = async (k: string) => {
      q(c.el, '[role="tablist"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
      await settle(c.el);
    };
    const selected = () =>
      qa(c.el, '[role="tab"]').findIndex((t) => t.getAttribute("aria-selected") === "true");
    // Tab order: Settings (0), slot 1 (1), slot 2 (2), slot 3 (3); the card opens on slot 1.
    expect(selected()).toBe(1);
    await key("ArrowRight");
    expect(selected()).toBe(2);
    await key("End");
    expect(selected()).toBe(3);
    await key("ArrowRight");
    expect(selected()).toBe(0);
    await key("ArrowLeft");
    expect(selected()).toBe(3);
    await key("Home");
    expect(selected()).toBe(0);
    await key("End");
    await c.push({ "switch.s1_notif": { state: "on", attributes: {} } });
    expect(selected()).toBe(3);
  });
});

describe("writes", () => {
  it("does not write on keystrokes, only on blur", async () => {
    const c = await mount();
    const name = input(c.el, "Name");
    await type(c.el, name, "Na");
    await type(c.el, name, "Nat");
    await type(c.el, name, "Natalie");
    expect(c.callService).not.toHaveBeenCalled();
    await blur(c.el, name);
    expect(c.callService).toHaveBeenCalledTimes(1);
    expect(c.callService).toHaveBeenCalledWith("text", "set_value", {
      entity_id: "text.s1_name",
      value: "Natalie",
    });
  });

  it("commits on Enter", async () => {
    const c = await mount();
    const name = input(c.el, "Name");
    await type(c.el, name, "Bob");
    name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledWith("text", "set_value", { entity_id: "text.s1_name", value: "Bob" });
    // a following blur must not send it again
    await blur(c.el, name);
    expect(c.callService).toHaveBeenCalledTimes(1);
  });

  it("does not send unchanged values", async () => {
    const c = await mount();
    const name = input(c.el, "Name");
    await type(c.el, name, "Nate");
    await blur(c.el, name);
    await blur(c.el, input(c.el, "PIN"));
    expect(c.callService).not.toHaveBeenCalled();
  });

  it("does not send an invalid PIN, shows an error without the PIN in it", async () => {
    const c = await mount();
    const pin = input(c.el, "PIN");
    await type(c.el, pin, "99x");
    await blur(c.el, pin);
    expect(c.callService).not.toHaveBeenCalled();
    const err = q(c.el, ".err")!;
    expect(err.textContent).toBeTruthy();
    expect(err.textContent).not.toContain("99");
  });

  it("allows clearing the PIN with an empty value", async () => {
    const c = await mount();
    const pin = input(c.el, "PIN");
    await type(c.el, pin, "");
    await blur(c.el, pin);
    expect(c.callService).toHaveBeenCalledWith("text", "set_value", { entity_id: "text.s1_pin", value: "" });
  });

  it("restores the real value and shows an inline error when the service rejects", async () => {
    const callService = vi.fn().mockRejectedValue(new Error(`bad pin ${FAKE_PIN}`));
    const c = await mount({ callService });
    const name = input(c.el, "Name");
    await type(c.el, name, "Mallory");
    await blur(c.el, name);
    expect(callService).toHaveBeenCalledTimes(1);
    expect(input(c.el, "Name").value).toBe("Nate");
    const err = q(c.el, ".err")!;
    expect(err.textContent).toContain("Couldn't save");
    expect(err.textContent).not.toContain(FAKE_PIN);
  });

  it("a background state update does not overwrite what the user is typing", async () => {
    const c = await mount();
    const name = input(c.el, "Name");
    await type(c.el, name, "Typing in progr");
    await c.push({ "text.s1_name": { state: "Server value", attributes: { min: 0, max: 100 } } });
    expect(input(c.el, "Name").value).toBe("Typing in progr");
    expect(c.callService).not.toHaveBeenCalled();
  });

  it("switching tabs never carries an in-progress value into another slot", async () => {
    const c = await mount();
    await type(c.el, input(c.el, "Name"), "Half typed");
    await type(c.el, input(c.el, "PIN"), "5555");
    slotTabs(c.el)[1].click();
    await settle(c.el);
    expect(input(c.el, "Name").value).toBe("");
    expect(input(c.el, "PIN").value).toBe("");
    await blur(c.el, input(c.el, "Name"));
    await blur(c.el, input(c.el, "PIN"));
    // The typed values went to slot 1's own entities, once each, never slot 2's.
    expect(c.callService).toHaveBeenCalledTimes(2);
    expect(c.callService).toHaveBeenCalledWith("text", "set_value", { entity_id: "text.s1_name", value: "Half typed" });
    expect(c.callService).toHaveBeenCalledWith("text", "set_value", { entity_id: "text.s1_pin", value: "5555" });
    slotTabs(c.el)[0].click();
    await settle(c.el);
    expect(input(c.el, "Name").value).toBe("Nate");
  });

  it("sends a pending valid draft when switching slots without a blur", async () => {
    const c = await mount();
    await type(c.el, input(c.el, "PIN"), "7391");
    slotTabs(c.el)[1].click();
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledTimes(1);
    expect(c.callService).toHaveBeenCalledWith("text", "set_value", { entity_id: "text.s1_pin", value: "7391" });
  });

  it("does not send twice when blur or Enter also fires", async () => {
    const c = await mount();
    const pin = input(c.el, "PIN");
    await type(c.el, pin, "7391");
    pin.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    slotTabs(c.el)[1].click();
    await blur(c.el, pin);
    expect(c.callService).toHaveBeenCalledTimes(1);
  });

  it("does not send an unchanged draft when switching", async () => {
    const c = await mount();
    await type(c.el, input(c.el, "Name"), "Nate");
    slotTabs(c.el)[1].click();
    await settle(c.el);
    expect(c.callService).not.toHaveBeenCalled();
  });

  it("stays on the slot and shows the error when a draft is invalid", async () => {
    const c = await mount();
    const pin = input(c.el, "PIN");
    await type(c.el, pin, "123");
    slotTabs(c.el)[1].click();
    await settle(c.el);
    expect(c.callService).not.toHaveBeenCalled();
    expect(slotTabs(c.el)[0].getAttribute("aria-selected")).toBe("true");
    expect(input(c.el, "PIN").value).toBe("123");
    const err = q(c.el, ".err")!;
    expect(err.textContent).toBeTruthy();
    expect(err.textContent).not.toContain("123");
    // Escape still discards, after which switching works.
    input(c.el, "PIN").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await settle(c.el);
    slotTabs(c.el)[1].click();
    await settle(c.el);
    expect(slotTabs(c.el)[1].getAttribute("aria-selected")).toBe("true");
    expect(c.callService).not.toHaveBeenCalled();
  });

  it("keeps focus on the current tab when an arrow-key switch is refused", async () => {
    const c = await mount();
    await type(c.el, input(c.el, "PIN"), "123");
    const tab = slotTabs(c.el)[0];
    tab.focus();
    tab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await settle(c.el);
    expect(slotTabs(c.el)[0].getAttribute("aria-selected")).toBe("true");
    expect(c.el.shadowRoot!.activeElement).toBe(slotTabs(c.el)[0]);
  });

  it("alerts with the slot number, not the value, when a save started by switching fails", async () => {
    const callService = vi.fn().mockRejectedValue(new Error(`bad pin ${FAKE_PIN}`));
    const c = await mount({ callService });
    await type(c.el, input(c.el, "PIN"), "7391");
    slotTabs(c.el)[1].click();
    await settle(c.el);
    const alert = q(c.el, ".alert")!;
    expect(alert.textContent).toContain("slot 1");
    expect(alert.textContent).not.toContain("7391");
    expect(alert.textContent).not.toContain(FAKE_PIN);
    // The new slot's fields were not touched, and returning clears the alert.
    expect(input(c.el, "PIN").value).toBe("");
    slotTabs(c.el)[0].click();
    await settle(c.el);
    expect(q(c.el, ".alert")).toBeNull();
  });

  it("alerts when a blur-started save fails after the user switched slots", async () => {
    let reject!: (e: Error) => void;
    const callService = vi.fn(() => new Promise<void>((_, r) => (reject = r)));
    const c = await mount({ callService });
    const pin = input(c.el, "PIN");
    await type(c.el, pin, "7391");
    await blur(c.el, pin);
    slotTabs(c.el)[1].click();
    await settle(c.el);
    expect(callService).toHaveBeenCalledTimes(1);
    reject(new Error(`bad pin ${FAKE_PIN}`));
    await settle(c.el);
    const alert = q(c.el, ".alert")!;
    expect(alert.textContent).toContain("slot 1");
    expect(alert.textContent).not.toContain("7391");
    expect(alert.textContent).not.toContain(FAKE_PIN);
  });

  it("shows only the inline error when a save fails while still on the slot", async () => {
    const callService = vi.fn().mockRejectedValue(new Error("nope"));
    const c = await mount({ callService });
    const pin = input(c.el, "PIN");
    await type(c.el, pin, "7391");
    await blur(c.el, pin);
    expect(q(c.el, ".err")!.textContent).toContain("Couldn't save");
    expect(q(c.el, ".alert")).toBeNull();
  });

  it("does not raise the card alert when a flushed save fails after returning to that slot", async () => {
    let reject!: (e: Error) => void;
    const callService = vi.fn(() => new Promise<void>((_, r) => (reject = r)));
    const c = await mount({ callService });
    await type(c.el, input(c.el, "PIN"), "7391");
    slotTabs(c.el)[1].click();
    await settle(c.el);
    slotTabs(c.el)[0].click();
    await settle(c.el);
    reject(new Error("nope"));
    await settle(c.el);
    expect(q(c.el, ".alert")).toBeNull();
    expect(q(c.el, ".err")!.textContent).toContain("Couldn't save");
  });

  it("sends valid drafts and drops invalid ones when the card is disconnected", async () => {
    const c = await mount();
    await type(c.el, input(c.el, "Name"), "Zed");
    await type(c.el, input(c.el, "PIN"), "12");
    c.el.remove();
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledTimes(1);
    expect(c.callService).toHaveBeenCalledWith("text", "set_value", { entity_id: "text.s1_name", value: "Zed" });
  });

  it("sends pending drafts before a config change resets the card", async () => {
    const c = await mount();
    await type(c.el, input(c.el, "Name"), "Zed");
    c.el.setConfig({ type: "custom:keymaster-lock-card", config_entry_id: "other" });
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledWith("text", "set_value", { entity_id: "text.s1_name", value: "Zed" });
  });

  it("shows Not saved yet for an unsent value and Saving… while it is in flight", async () => {
    let release!: () => void;
    const callService = vi.fn(() => new Promise<void>((r) => (release = r)));
    const c = await mount({ callService });
    expect(q(c.el, ".pending")).toBeNull();
    const name = input(c.el, "Name");
    await type(c.el, name, "Zed");
    expect(q(c.el, ".pending")!.textContent).toBe("Not saved yet");
    await blur(c.el, name);
    expect(q(c.el, ".pending")!.textContent).toBe("Saving…");
    release();
    await settle(c.el);
  });

  it("switches use the normal services against the registry entity id", async () => {
    const c = await mount();
    const sw = qa(c.el, 'button[role="switch"]').find((b) => b.textContent!.includes("Notifications"))!;
    sw.click();
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledWith("switch", "turn_on", { entity_id: "switch.s1_notif" });
    const enabled = qa(c.el, 'button[role="switch"]').find((b) => b.textContent!.includes("Enabled"))!;
    expect(enabled.getAttribute("aria-checked")).toBe("true");
    enabled.click();
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledWith("switch", "turn_off", { entity_id: "switch.s1_enabled" });
  });

  it("uses renamed entity ids from the registry rather than guessing", async () => {
    const registry = makeRegistry().map((r) =>
      r.entity_id === "text.s1_name" ? { ...r, entity_id: "text.front_door_who" } : r,
    );
    const states = baseStates();
    states["text.front_door_who"] = states["text.s1_name"];
    delete states["text.s1_name"];
    const c = await mount({ registry, states });
    const name = input(c.el, "Name");
    await type(c.el, name, "Zed");
    await blur(c.el, name);
    expect(c.callService).toHaveBeenCalledWith("text", "set_value", {
      entity_id: "text.front_door_who",
      value: "Zed",
    });
  });
});

describe("PIN masking", () => {
  it("is masked by default and an eye toggle reveals it, remasking after 30s", async () => {
    const c = await mount();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    expect(input(c.el, "PIN").type).toBe("password");
    const eye = q<HTMLButtonElement>(c.el, 'button[aria-label="Show PIN"]')!;
    eye.click();
    await c.el.updateComplete;
    expect(input(c.el, "PIN").type).toBe("text");
    vi.advanceTimersByTime(REMASK_TIMEOUT_MS - 1);
    await c.el.updateComplete;
    expect(input(c.el, "PIN").type).toBe("text");
    vi.advanceTimersByTime(2);
    await c.el.updateComplete;
    expect(input(c.el, "PIN").type).toBe("password");
  });

  it("remasks when the tab changes", async () => {
    const c = await mount();
    q<HTMLButtonElement>(c.el, 'button[aria-label="Show PIN"]')!.click();
    await settle(c.el);
    slotTabs(c.el)[1].click();
    await settle(c.el);
    slotTabs(c.el)[0].click();
    await settle(c.el);
    expect(input(c.el, "PIN").type).toBe("password");
  });

  it("with hide_pins (mode=password) only admins can reveal", async () => {
    const hidden = baseStates();
    hidden["text.s1_pin"] = { state: FAKE_PIN, attributes: { mode: "password", min: 0, max: 100 } };
    const nonAdmin = await mount({ states: hidden, admin: false });
    expect(q(nonAdmin.el, 'button[aria-label="Show PIN"]')).toBeNull();
    expect(input(nonAdmin.el, "PIN").type).toBe("password");
    document.body.innerHTML = "";
    const admin = await mount({ states: hidden, admin: true });
    expect(q(admin.el, 'button[aria-label="Show PIN"]')).toBeTruthy();
  });

  it("never puts the PIN in text content or labels", async () => {
    const c = await mount();
    const html = c.el.shadowRoot!.innerHTML;
    expect(html).not.toContain(FAKE_PIN);
  });
});

describe("limits", () => {
  it("hides limits turned off in config, without writing anything", async () => {
    const c = await mount({
      config: { show_uses: false, show_date_range: false, show_weekly_schedule: false },
      states: { ...baseStates(), "switch.s1_week_enabled": { state: "off", attributes: {} } },
    });
    const text = c.el.shadowRoot!.textContent!;
    expect(text).not.toContain("Number of uses");
    expect(text).not.toContain("Date range");
    expect(text).not.toContain("Weekly schedule");
    expect(c.callService).not.toHaveBeenCalled();
  });

  it("hides a limit whose entities don't exist (no date range configured)", async () => {
    const c = await mount({ registry: makeRegistry({ dateRange: false }) });
    const text = c.el.shadowRoot!.textContent!;
    expect(text).not.toContain("Date range");
    expect(text).toContain("Number of uses");
    expect(text).toContain("Weekly schedule");
  });

  it("collapses each limit to one switch until it's on", async () => {
    const c = await mount();
    qa(c.el, ".panel button.tab").length;
    // slot 2: weekly off -> no day list
    slotTabs(c.el)[1].click();
    await settle(c.el);
    expect(q(c.el, '[aria-label="Weekly schedule"][role="list"]')).toBeNull();
    expect(c.el.shadowRoot!.textContent).not.toContain("Uses remaining");
  });

  it("shows Monday-first weekly rows, All day vs hours, and the include/exclude wording", async () => {
    const c = await mount();
    const rows = qa(c.el, ".day[role='listitem']");
    expect(rows).toHaveLength(7);
    expect(rows[0].querySelector(".day-name")!.textContent).toBe("Mon");
    expect(rows[0].textContent).toContain("All day");
    expect(rows[1].querySelector(".hours > span")).toBeNull(); // Tuesday has hours
    expect(input(c.el, "Tuesday start time").value).toBe("09:00");
    expect(input(c.el, "Tuesday end time").value).toBe("17:00");
    const select = q<HTMLSelectElement>(c.el, 'select[aria-label^="Tuesday"]')!;
    expect(select.textContent).toContain("Only during these hours");
    expect(select.textContent).toContain("Except during these hours");
    select.value = "exclude";
    select.dispatchEvent(new Event("change"));
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledWith("switch", "turn_off", { entity_id: "switch.s1_d1_incl" });
  });

  it("limit hours / all day toggles limit_by_time", async () => {
    const c = await mount();
    const mon = qa(c.el, ".day[role='listitem']")[0];
    mon.querySelector<HTMLButtonElement>("button.link")!.click();
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledWith("switch", "turn_on", { entity_id: "switch.s1_d0_limit" });
  });

  it("commits a time on blur in HH:MM:SS and rejects empty times", async () => {
    const c = await mount();
    const end = input(c.el, "Tuesday end time");
    await type(c.el, end, "18:30");
    expect(c.callService).not.toHaveBeenCalled();
    await blur(c.el, end);
    expect(c.callService).toHaveBeenCalledWith("time", "set_value", {
      entity_id: "time.s1_d1_end",
      time: "18:30:00",
    });
    c.callService.mockClear();
    const start = input(c.el, "Tuesday start time");
    await type(c.el, start, "");
    await blur(c.el, start);
    expect(c.callService).not.toHaveBeenCalled();
  });

  it("warns plainly when a day limited by time has no times", async () => {
    const states = baseStates();
    states["time.s1_d1_end"] = { state: "unknown", attributes: {} };
    const c = await mount({ states });
    expect(q(c.el, ".warn")!.textContent).toContain("will not work");
    expect(c.el.shadowRoot!.textContent).not.toMatch(/unavailable|unknown/i);
  });

  it("shows the sync status in words with the raw value in the title", async () => {
    const states = baseStates();
    states["sensor.s1_synced"] = { state: "Disconnected", attributes: {} };
    states["switch.s1_enabled"] = { state: "off", attributes: {} };
    const c = await mount({ states });
    const dd = qa(c.el, ".facts dd").find((d) => d.textContent?.includes("Not on the lock"))!;
    expect(dd.textContent!.trim()).toBe("Not on the lock: turned off");
    expect(dd.getAttribute("title")).toBe("Sync sensor: Disconnected");
  });

  it("shows the sync status in the Settings table", async () => {
    const states = baseStates();
    states["sensor.s1_synced"] = { state: "Out of Sync", attributes: {} };
    const c = await mount({ states, callApi: flowApi() });
    await openSettings(c);
    const td = q(c.el, '.slots tbody tr td[data-label="Sync"]')!;
    expect(td.textContent!.trim()).toBe("Doesn't match the lock, retrying");
    expect(td.getAttribute("title")).toBe("Sync sensor: Out of Sync");
  });

  it("uses: number is validated against min/max before sending", async () => {
    const states = baseStates();
    states["switch.s1_count_enabled"] = { state: "on", attributes: {} };
    states["number.s1_count"] = { state: "3.0", attributes: { min: 0, max: 100 } };
    const c = await mount({ states });
    const n = input(c.el, "Uses remaining");
    expect(n.value).toBe("3");
    await type(c.el, n, "500");
    await blur(c.el, n);
    expect(c.callService).not.toHaveBeenCalled();
    await type(c.el, n, "7");
    await blur(c.el, n);
    expect(c.callService).toHaveBeenCalledWith("number", "set_value", {
      entity_id: "number.s1_count",
      value: 7,
    });
  });

  it("date range is shown and written in the Home Assistant time zone, including DST", async () => {
    const states = baseStates();
    states["switch.s1_date_enabled"] = { state: "on", attributes: {} };
    states["datetime.s1_date_start"] = { state: "2026-07-15T16:30:00+00:00", attributes: {} };
    states["datetime.s1_date_end"] = { state: "2026-12-15T17:30:00+00:00", attributes: {} };
    const c = await mount({ states, tz: "America/New_York" });
    expect(input(c.el, "Starts").value).toBe("2026-07-15T12:30");
    expect(input(c.el, "Ends").value).toBe("2026-12-15T12:30");
    const start = input(c.el, "Starts");
    await type(c.el, start, "2026-01-10T09:00");
    await blur(c.el, start);
    expect(c.callService).toHaveBeenCalledWith("datetime", "set_value", {
      entity_id: "datetime.s1_date_start",
      datetime: "2026-01-10T14:00:00Z",
    });
    c.callService.mockClear();
    await type(c.el, input(c.el, "Ends"), "2026-03-08T02:30"); // skipped by DST
    await blur(c.el, input(c.el, "Ends"));
    expect(c.callService).not.toHaveBeenCalled();
    expect(q(c.el, ".err")!.textContent).toContain("doesn't exist");
  });

  it("flags an incomplete date range", async () => {
    const states = baseStates();
    states["switch.s1_date_enabled"] = { state: "on", attributes: {} };
    const c = await mount({ states });
    expect(q(c.el, ".warn")!.textContent).toContain("will not work");
  });
});

describe("unavailable entities and offline", () => {
  it("disables controls and never shows 'unavailable'", async () => {
    const states = baseStates();
    states["text.s1_name"] = { state: "unavailable", attributes: {} };
    states["sensor.s1_synced"] = { state: "unavailable", attributes: {} };
    states["binary_sensor.s1_active"] = { state: "unavailable", attributes: {} };
    states["switch.s1_notif"] = { state: "unavailable", attributes: {} };
    const c = await mount({ states });
    expect(input(c.el, "Name").disabled).toBe(true);
    const notif = qa(c.el, 'button[role="switch"]').find((b) => b.textContent!.includes("Notifications"))!;
    expect((notif as HTMLButtonElement).disabled).toBe(true);
    expect(c.el.shadowRoot!.textContent).not.toMatch(/unavailable/i);
  });

  it("says once that the lock is offline", async () => {
    const states = baseStates();
    states["binary_sensor.lock_net"] = { state: "off", attributes: {} };
    const c = await mount({ states });
    const alerts = qa(c.el, '[role="alert"]').filter((a) => a.textContent!.includes("offline"));
    expect(alerts).toHaveLength(1);
  });

  it("omits controls whose entities are missing", async () => {
    const registry = makeRegistry().filter((r) => !r.entity_id.includes("s1_notif"));
    const c = await mount({ registry });
    expect(qa(c.el, 'button[role="switch"]').some((b) => b.textContent!.includes("Notifications"))).toBe(false);
  });
});

describe("reset", () => {
  it("needs an inline confirmation before pressing the button", async () => {
    const c = await mount();
    const reset = qa(c.el, "button").find((b) => b.textContent!.trim() === "Reset slot")!;
    reset.click();
    await settle(c.el);
    expect(c.callService).not.toHaveBeenCalled();
    qa(c.el, "button").find((b) => b.textContent!.trim() === "Cancel")!.click();
    await settle(c.el);
    expect(c.callService).not.toHaveBeenCalled();
    qa(c.el, "button").find((b) => b.textContent!.trim() === "Reset slot")!.click();
    await settle(c.el);
    qa(c.el, "button").find((b) => b.textContent!.includes("Yes, reset"))!.click();
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledWith("button", "press", { entity_id: "button.s1_reset" });
  });
});

describe("review fixes", () => {
  const dayRow = (c: Ctx, i: number) => qa(c.el, ".day[role='listitem']")[i];
  const tueSelect = (c: Ctx) => q<HTMLSelectElement>(c.el, 'select[aria-label^="Tuesday"]')!;

  it("warns on overnight hours per mode and says hours can't run past midnight", async () => {
    const c = await mount();
    await c.push({
      "time.s1_d1_start": { state: "22:00:00", attributes: {} },
      "time.s1_d1_end": { state: "06:00:00", attributes: {} },
    });
    expect(dayRow(c, 1).textContent).toMatch(/past midnight.*will not work/);
    await c.push({ "switch.s1_d1_incl": { state: "off", attributes: {} } });
    expect(dayRow(c, 1).textContent).toMatch(/past midnight.*no effect.*all day/);
    await c.push({
      "time.s1_d1_start": { state: "09:00:00", attributes: {} },
      "time.s1_d1_end": { state: "09:00:00", attributes: {} },
    });
    expect(dayRow(c, 1).textContent).toMatch(/same.*no effect/);
    await c.push({
      "time.s1_d1_start": { state: "09:00:00", attributes: {} },
      "time.s1_d1_end": { state: "17:00:00", attributes: {} },
    });
    expect(dayRow(c, 1).querySelector(".warn")).toBeNull();
  });

  it("select shows the real mode after a failed call", async () => {
    const callService = vi.fn().mockRejectedValue(new Error("nope"));
    const c = await mount({ callService });
    expect(tueSelect(c).value).toBe("include");
    tueSelect(c).value = "exclude";
    tueSelect(c).dispatchEvent(new Event("change"));
    await settle(c.el);
    expect(callService).toHaveBeenCalledTimes(1);
    expect(tueSelect(c).value).toBe("include");
  });

  it("select follows an external change after the user has used it", async () => {
    const c = await mount();
    tueSelect(c).value = "exclude";
    tueSelect(c).dispatchEvent(new Event("change"));
    await settle(c.el);
    await c.push({ "switch.s1_d1_incl": { state: "off", attributes: {} } });
    expect(tueSelect(c).value).toBe("exclude");
    await c.push({ "switch.s1_d1_incl": { state: "on", attributes: {} } });
    expect(tueSelect(c).value).toBe("include");
    await c.push({ "switch.s1_d1_incl": { state: "off", attributes: {} } });
    await c.push({ "switch.s1_d1_incl": { state: "on", attributes: {} } });
    expect(tueSelect(c).value).toBe("include");
  });

  it("notes active limits that are hidden by config, even when all three are hidden", async () => {
    const states = baseStates();
    states["switch.s1_count_enabled"] = { state: "on", attributes: {} };
    states["switch.s1_date_enabled"] = { state: "on", attributes: {} };
    const all = await mount({
      states,
      config: { show_uses: false, show_date_range: false, show_weekly_schedule: false },
    });
    const note = all.el.shadowRoot!.textContent!;
    expect(note).toMatch(/hidden on this card: Number of uses, Date range, Weekly schedule/);
    expect(q(all.el, ".h3")).toBeNull();
    document.body.innerHTML = "";
    const one = await mount({ states, config: { show_uses: false } });
    expect(one.el.shadowRoot!.textContent).toMatch(/hidden on this card: Number of uses\./);
    expect(one.el.shadowRoot!.textContent).not.toMatch(/hidden on this card: Number of uses, /);
    expect(q(one.el, ".h3")).toBeTruthy();
  });

  it("no hidden-limit note when the hidden limits are off or shown", async () => {
    const off = await mount({
      config: { show_uses: false, show_date_range: false, show_weekly_schedule: false },
      states: { ...baseStates(), "switch.s1_week_enabled": { state: "off", attributes: {} } },
    });
    expect(off.el.shadowRoot!.textContent).not.toContain("hidden on this card");
    document.body.innerHTML = "";
    const shown = await mount();
    expect(shown.el.shadowRoot!.textContent).not.toContain("hidden on this card");
  });

  it("shows the message of a plain {code, message} rejection from callWS", async () => {
    const callWS = vi.fn().mockRejectedValue({ code: "unknown_command", message: "Not allowed here" });
    const el = document.createElement("keymaster-lock-card") as KeymasterLockCard;
    el.hass = { config: { time_zone: "UTC" }, states: {}, callService: vi.fn(), callWS } as unknown as HomeAssistant;
    el.setConfig({ type: "x", lock_name: "Door" });
    document.body.appendChild(el);
    await settle(el);
    expect(el.shadowRoot!.textContent).toContain("Not allowed here");
  });

  it("a plain-object failure loading a child slot shows its message", async () => {
    (window as unknown as Record<string, unknown>).loadCardHelpers = async () => {
      throw { code: "x", message: "helpers broke" };
    };
    const c = await mount({ child: true });
    expect(c.el.shadowRoot!.textContent).toContain("helpers broke");
    delete (window as unknown as Record<string, unknown>).loadCardHelpers;
  });

  it("typing during a settle clears that settle's timer so it can't end a later one early", async () => {
    const c = await mount();
    const name = input(c.el, "Name");
    await type(c.el, name, "Bob");
    await blur(c.el, name);
    const internal = c.el as unknown as { _settle: Map<string, { timer: unknown }> };
    expect(internal._settle.has("text.s1_name")).toBe(true);
    const spy = vi.spyOn(globalThis, "clearTimeout");
    await type(c.el, input(c.el, "Name"), "Bobby");
    expect(spy).toHaveBeenCalled();
    expect(internal._settle.has("text.s1_name")).toBe(false);
    spy.mockRestore();
  });
});

describe("child locks", () => {
  it("keeps tabs but renders the backend section for the selected slot, with hass passed on", async () => {
    const created: Array<HTMLElement & { hass?: unknown; cfg?: unknown }> = [];
    (window as unknown as Record<string, unknown>).loadCardHelpers = async () => ({
      createCardElement: (cfg: object) => {
        const e = document.createElement("div") as HTMLElement & { hass?: unknown; cfg?: unknown };
        e.className = "fake-section";
        e.cfg = cfg;
        created.push(e);
        return e;
      },
    });
    const c = await mount({ child: true });
    expect(qa(c.el, '[role="tab"]')).toHaveLength(3);
    expect(created).toHaveLength(1);
    expect(q(c.el, ".fake-section")).toBeTruthy();
    expect(q(c.el, 'input[aria-label="Name"]')).toBeNull();
    expect(c.callWS).toHaveBeenCalledWith({
      type: "keymaster/get_section_config",
      config_entry_id: ENTRY,
      slot_num: 1,
    });
    await c.push({ "switch.s1_notif": { state: "on", attributes: {} } });
    expect(created[0].hass).toBe(c.hass);
    slotTabs(c.el)[1].click();
    await settle(c.el);
    expect(created).toHaveLength(2);
    delete (window as unknown as Record<string, unknown>).loadCardHelpers;
  });
});

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("without ha-icon", () => {
  it("renders the PIN eye as inline SVG, not ha-icon", async () => {
    const c = await mount();
    expect(q(c.el, "ha-icon")).toBeNull();
    expect(q(c.el, 'button[aria-label="Show PIN"] svg.eye')).toBeTruthy();
  });
});

/* ------------------------------ Settings tab ------------------------------ */

const LOCK_PROPS: Array<[string, string, string, Record<string, unknown>?]> = [
  ["switch.autolock_enabled", "switch.auto_on", "on"],
  ["number.autolock_min_day", "number.auto_day", "5", { min: 1, max: 1440 }],
  ["number.autolock_min_night", "number.auto_night", "2", { min: 1, max: 1440 }],
  ["switch.retry_lock", "switch.retry", "off"],
  ["switch.lock_notifications", "switch.lock_notif", "on"],
  ["switch.door_notifications", "switch.door_notif", "off"],
  ["sensor.autolock_timer", "sensor.auto_timer", "unknown"],
  ["button.reset_lock", "button.reset_all", "unknown"],
];
const BADGES = [
  { type: "entity", entity: "lock.front", show_name: true, name: "Lock" },
  { type: "entity", entity: "binary_sensor.front_door", show_name: true, name: "Door" },
  { type: "entity", entity: "sensor.front_battery", show_name: true, name: "Battery" },
  { type: "entity", entity: "text.lock_name", show_name: true, name: "Lock Name" },
];
const FORM_SCHEMA = [
  { name: "lockname", type: "string", required: true, default: "Front Door" },
  {
    name: "lock_entity_id",
    type: "select",
    required: true,
    default: "lock.front",
    options: [
      ["lock.front", "Front"],
      ["lock.back", "Back"],
    ],
  },
  { name: "slots", type: "integer", required: true, default: 2, valueMin: 1 },
  {
    name: "notify_script",
    type: "select",
    default: "script.notify_front",
    options: [
      ["(none)", "(none)"],
      ["script.notify_front", "script.notify_front"],
    ],
  },
  { name: "hide_pins", type: "boolean", default: false },
];

function flowApi(
  opts: {
    schema?: unknown[];
    postResult?: unknown | (() => unknown);
    startGate?: Promise<void>;
  } = {},
) {
  return vi.fn(async (method: string, path: string) => {
    if (method === "POST" && path === "config/config_entries/flow") {
      if (opts.startGate) {
        await opts.startGate;
      }
      return { type: "form", flow_id: "f1", data_schema: opts.schema ?? FORM_SCHEMA };
    }
    if (method === "POST") {
      const r = opts.postResult ?? { type: "abort", reason: "reconfigure_successful" };
      return typeof r === "function" ? (r as () => unknown)() : r;
    }
    return {};
  });
}
const calls = (api: ReturnType<typeof vi.fn>, method: string) =>
  api.mock.calls.filter((c) => c[0] === method);
const settingsTab = (el: KeymasterLockCard) => q(el, "#tab-settings")!;
async function openSettings(c: Ctx) {
  settingsTab(c.el).click();
  await settle(c.el);
}
const textOf = (el: KeymasterLockCard) => el.shadowRoot!.textContent!.replace(/\s+/g, " ");
const button = (el: KeymasterLockCard, label: string) =>
  qa<HTMLButtonElement>(el, "button").find((b) => b.textContent!.trim() === label);
async function edit(c: Ctx, id: string, value: string) {
  const inp = q<HTMLInputElement>(c.el, `#${id}`)!;
  inp.value = value;
  inp.dispatchEvent(new Event("input", { bubbles: true }));
  await settle(c.el);
}

describe("settings tab", () => {
  it("is first, has the gear, and the card still opens on the first slot", async () => {
    const api = flowApi();
    const c = await mount({ callApi: api });
    const tabs = qa(c.el, '[role="tab"]');
    expect(tabs[0].id).toBe("tab-settings");
    expect(tabs[0].textContent!.trim()).toBe("Settings");
    expect(tabs[0].querySelector("svg.gear")).toBeTruthy();
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
    expect(api).not.toHaveBeenCalled();
    await openSettings(c);
    expect(settingsTab(c.el).getAttribute("aria-selected")).toBe("true");
    expect(q(c.el, '[role="tabpanel"]')!.getAttribute("aria-labelledby")).toBe("tab-settings");
  });

  it("shows status tiles for the entities that exist and leaves the rest out", async () => {
    const states = {
      ...baseStates(2),
      "lock.front": { state: "locked", attributes: {} },
      "sensor.front_battery": { state: "unavailable", attributes: {} },
    };
    const c = await mount({ states, badges: BADGES, lockProps: LOCK_PROPS, callApi: flowApi() });
    await openSettings(c);
    const tiles = qa(c.el, ".tile").map(
      (t) => `${t.querySelector("dt")!.textContent} ${t.querySelector("dd")!.textContent}`,
    );
    expect(tiles).toContain("Lock Locked");
    expect(tiles).toContain("Battery —");
    expect(tiles).toContain("Connection Online");
    expect(tiles).toContain("Auto lock timer Not running");
    expect(tiles.some((t) => t.startsWith("Door"))).toBe(false); // no state for the door
    expect(tiles.some((t) => t.startsWith("Parent lock"))).toBe(false);
  });

  it("shows the auto lock timer in the Home Assistant time zone", async () => {
    const c = await mount({
      lockProps: [["sensor.autolock_timer", "sensor.auto_timer", "2026-06-01T16:30:00+00:00"]],
      tz: "America/Chicago",
      callApi: flowApi(),
    });
    await openSettings(c);
    expect(textOf(c.el)).toMatch(/Locks at .*11:30/);
  });

  it("edits auto lock minutes with the same validation and writes whole numbers", async () => {
    const c = await mount({ lockProps: LOCK_PROPS, callApi: flowApi() });
    await openSettings(c);
    const day = input(c.el, "Daytime delay (minutes)");
    await type(c.el, day, "0");
    await blur(c.el, day);
    expect(textOf(c.el)).toContain("Enter a number from 1 to 1440.");
    expect(c.callService).not.toHaveBeenCalled();
    await type(c.el, day, "15");
    await blur(c.el, day);
    expect(c.callService).toHaveBeenCalledWith("number", "set_value", {
      entity_id: "number.auto_day",
      value: 15,
    });
    // Turning auto lock off hides the dependent fields.
    await c.push({ "switch.auto_on": { state: "off", attributes: {} } });
    expect(q(c.el, 'input[aria-label="Daytime delay (minutes)"]')).toBeNull();
    expect(button(c.el, "Retry if the door was open")).toBeUndefined();
  });

  it("toggles auto lock, retry lock and the notification switches", async () => {
    const c = await mount({ lockProps: LOCK_PROPS, callApi: flowApi() });
    await openSettings(c);
    const sw = (label: string) =>
      qa<HTMLButtonElement>(c.el, '[role="switch"]').find((b) => b.textContent!.trim() === label)!;
    sw("Retry if the door was open").click();
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledWith("switch", "turn_on", { entity_id: "switch.retry" });
    sw("Door open and close").click();
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledWith("switch", "turn_on", { entity_id: "switch.door_notif" });
    expect(sw("Lock and unlock").getAttribute("aria-checked")).toBe("true");
  });

  it("warns when the notification script does not exist, only once the config is known", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const api = flowApi({ startGate: gate });
    const c = await mount({ lockProps: LOCK_PROPS, callApi: api });
    await openSettings(c);
    expect(textOf(c.el)).not.toContain("doesn't exist"); // not known yet: never guessed
    release();
    await settle(c.el);
    expect(textOf(c.el)).toContain("script.notify_front doesn't exist");
    expect(textOf(c.el)).toContain("Configuration");
    await c.push({ "script.notify_front": { state: "off", attributes: {} } });
    expect(textOf(c.el)).not.toContain("doesn't exist");
  });

  it("falls back to the lock-name script when none is chosen", async () => {
    const schema = FORM_SCHEMA.map((f) =>
      f.name === "notify_script" ? { ...f, default: "(none)" } : f,
    );
    const c = await mount({ lockProps: LOCK_PROPS, callApi: flowApi({ schema }) });
    await openSettings(c);
    expect(textOf(c.el)).toContain("No working notification script was found");
  });

  it("lists every slot without PINs and opens a slot from the table", async () => {
    const c = await mount({ callApi: flowApi() });
    await openSettings(c);
    const rows = qa(c.el, ".slots tbody tr");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Nate");
    expect(rows[0].textContent).toContain("Yes");
    expect(rows[0].textContent).toContain("On the lock");
    expect(rows[0].textContent).not.toContain("Synced");
    expect(rows[0].querySelector('td[data-label="Sync"]')!.getAttribute("title")).toBe(
      "Sync sensor: Synced",
    );
    expect(c.el.shadowRoot!.textContent).not.toContain(FAKE_PIN);
    qa<HTMLButtonElement>(c.el, ".slot-link")[1].click();
    await settle(c.el);
    expect(slotTabs(c.el)[1].getAttribute("aria-selected")).toBe("true");
    expect(q(c.el, '[role="tabpanel"]')!.getAttribute("aria-labelledby")).toBe("tab-2");
  });

  const tick = async (c: Ctx, on = true) => {
    const box = q<HTMLInputElement>(c.el, ".ack input")!;
    box.checked = on;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    await settle(c.el);
  };
  const dialogReset = (c: Ctx) =>
    qa<HTMLButtonElement>(c.el, ".reset-panel .reset-actions button").find(
      (b) => b.textContent!.trim() === "Reset lock",
    )!;

  it("resets the lock only after the warning panel and the tick", async () => {
    const c = await mount({ lockProps: LOCK_PROPS, callApi: flowApi() });
    await openSettings(c);
    button(c.el, "Reset lock")!.click();
    await settle(c.el);
    expect(c.callService).not.toHaveBeenCalled();
    const panel = q(c.el, '.reset-panel[role="alertdialog"]')!;
    expect(panel.getAttribute("aria-labelledby")).toBe("reset-title");
    expect(panel.getAttribute("aria-describedby")).toBe("reset-body");
    const t = textOf(c.el);
    expect(t).toContain("Reset Front Door?");
    expect(t).toContain("This can't be undone.");
    expect(t).toContain("All 2 code slots are cleared: names, PINs, schedules and limits.");
    expect(t).toContain("PINs are removed from the lock itself, so those codes stop opening the door.");
    expect(t).toContain("Auto lock, its delays and retry are turned off or cleared.");
    expect(t).toContain("Lock and door notifications are turned off.");
    expect(t).toContain("Locks that use this one as their parent lose the shared codes too.");
    expect(t).toContain("The lock's configuration is kept.");
    expect(t).toContain("In use now: Nate");
    expect(t).not.toContain(FAKE_PIN);
    expect(c.el.shadowRoot!.activeElement?.id).toBe("reset-cancel");
    expect(dialogReset(c).disabled).toBe(true);
    await tick(c);
    expect(dialogReset(c).disabled).toBe(false);
    dialogReset(c).click();
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledTimes(1);
    expect(c.callService).toHaveBeenCalledWith("button", "press", { entity_id: "button.reset_all" });
    expect(q(c.el, ".reset-panel")).toBeNull();
  });

  it("says 'The code slot' for one slot and drops the door wording without a door switch", async () => {
    const props = LOCK_PROPS.filter((p) => p[1] !== "switch.door_notif");
    const c = await mount({ slots: 1, registry: makeRegistry({ slots: 1 }), states: baseStates(1), lockProps: props, callApi: flowApi() });
    await openSettings(c);
    button(c.el, "Reset lock")!.click();
    await settle(c.el);
    expect(textOf(c.el)).toContain("The code slot is cleared: name, PIN, schedule and limits.");
    expect(textOf(c.el)).toContain("Lock notifications are turned off.");
    expect(textOf(c.el)).not.toContain("door notifications");
  });

  it("sends one press on a double click", async () => {
    let release!: () => void;
    const callService = vi.fn(() => new Promise<void>((r) => (release = r)));
    const c = await mount({ lockProps: LOCK_PROPS, callApi: flowApi(), callService });
    await openSettings(c);
    button(c.el, "Reset lock")!.click();
    await settle(c.el);
    await tick(c);
    const b = dialogReset(c);
    b.click();
    b.click();
    await settle(c.el);
    expect(callService).toHaveBeenCalledTimes(1);
    expect(dialogReset(c).disabled).toBe(true);
    expect(button(c.el, "Cancel")!.disabled).toBe(true);
    release();
    await settle(c.el);
  });

  it("Cancel and Escape send nothing, return focus, and the tick is cleared on reopen", async () => {
    const c = await mount({ lockProps: LOCK_PROPS, callApi: flowApi() });
    await openSettings(c);
    button(c.el, "Reset lock")!.click();
    await settle(c.el);
    await tick(c);
    button(c.el, "Cancel")!.click();
    await settle(c.el);
    expect(q(c.el, ".reset-panel")).toBeNull();
    expect(c.el.shadowRoot!.activeElement?.id).toBe("reset-open");
    button(c.el, "Reset lock")!.click();
    await settle(c.el);
    expect(q<HTMLInputElement>(c.el, ".ack input")!.checked).toBe(false);
    expect(dialogReset(c).disabled).toBe(true);
    q(c.el, ".reset-panel")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(c.el);
    expect(q(c.el, ".reset-panel")).toBeNull();
    expect(c.el.shadowRoot!.activeElement?.id).toBe("reset-open");
    expect(c.callService).not.toHaveBeenCalled();
  });

  it("keeps the panel open with the error when the reset fails, and closes on success", async () => {
    const callService = vi.fn().mockRejectedValueOnce(new Error(`bad ${FAKE_PIN}`)).mockResolvedValue(undefined);
    const c = await mount({ lockProps: LOCK_PROPS, callApi: flowApi(), callService });
    await openSettings(c);
    button(c.el, "Reset lock")!.click();
    await settle(c.el);
    await tick(c);
    dialogReset(c).click();
    await settle(c.el);
    expect(q(c.el, ".reset-panel")).toBeTruthy();
    expect(textOf(c.el)).toContain("Couldn't save that change");
    expect(textOf(c.el)).not.toContain(FAKE_PIN);
    dialogReset(c).click();
    await settle(c.el);
    expect(q(c.el, ".reset-panel")).toBeNull();
  });

  it("discards typed drafts so they are not written after the reset", async () => {
    const c = await mount({ lockProps: LOCK_PROPS, callApi: flowApi() });
    await openSettings(c);
    await type(c.el, input(c.el, "Daytime delay (minutes)"), "30"); // typed, never blurred
    button(c.el, "Reset lock")!.click();
    await settle(c.el);
    await tick(c);
    dialogReset(c).click();
    await settle(c.el);
    expect(c.callService.mock.calls.map((x) => x[0] + "." + x[1])).toEqual(["button.press"]);
    slotTabs(c.el)[0].click(); // leaving flushes drafts: nothing may be left to send
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledTimes(1);
  });

  it("omits the reset button when the entity does not exist", async () => {
    const c = await mount({ callApi: flowApi() });
    await openSettings(c);
    expect(button(c.el, "Reset lock")).toBeUndefined();
  });
});

describe("settings tab: switching with drafts", () => {
  it("sends a valid draft when leaving a slot for Settings and re-masks the PIN", async () => {
    const c = await mount({ callApi: flowApi() });
    await type(c.el, input(c.el, "Name"), "Bob");
    q<HTMLButtonElement>(c.el, 'button[aria-label="Show PIN"]')!.click();
    await settle(c.el);
    await openSettings(c);
    expect(c.callService).toHaveBeenCalledWith("text", "set_value", { entity_id: "text.s1_name", value: "Bob" });
    slotTabs(c.el)[0].click();
    await settle(c.el);
    expect(input(c.el, "PIN").type).toBe("password");
  });

  it("stays on the slot with the error when the draft is invalid", async () => {
    const api = flowApi();
    const c = await mount({ callApi: api });
    await type(c.el, input(c.el, "PIN"), "12");
    await openSettings(c);
    expect(slotTabs(c.el)[0].getAttribute("aria-selected")).toBe("true");
    expect(settingsTab(c.el).getAttribute("aria-selected")).toBe("false");
    expect(textOf(c.el)).toContain("at least 4");
    expect(api).not.toHaveBeenCalled();
  });

  it("sends a valid auto lock draft when leaving Settings for a slot", async () => {
    const c = await mount({ lockProps: LOCK_PROPS, callApi: flowApi() });
    await openSettings(c);
    await type(c.el, input(c.el, "Night delay (minutes)"), "9");
    slotTabs(c.el)[0].click();
    await settle(c.el);
    expect(c.callService).toHaveBeenCalledWith("number", "set_value", {
      entity_id: "number.auto_night",
      value: 9,
    });
  });
});

describe("settings tab: configuration form", () => {
  it("starts the flow lazily, once, with the entry id", async () => {
    const api = flowApi();
    const c = await mount({ callApi: api });
    expect(api).not.toHaveBeenCalled();
    await openSettings(c);
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith("POST", "config/config_entries/flow", {
      handler: "keymaster",
      entry_id: ENTRY,
      show_advanced_options: false,
    });
    await c.push({ "switch.s1_notif": { state: "on", attributes: {} } });
    expect(calls(api, "POST")).toHaveLength(1);
    expect(textOf(c.el)).toContain("Lock name");
    expect(textOf(c.el)).toContain("Saving reloads this lock");
  });

  it("makes no flow calls and hides Configuration for non-admins", async () => {
    const api = flowApi();
    const c = await mount({ callApi: api, admin: false, lockProps: LOCK_PROPS });
    await openSettings(c);
    expect(api).not.toHaveBeenCalled();
    expect(q(c.el, ".cfg")).toBeNull();
    expect(textOf(c.el)).not.toContain("Save configuration");
    expect(textOf(c.el)).not.toContain("doesn't exist");
  });

  it("deletes the flow when leaving Settings, and discards a stale start reply", async () => {
    const api = flowApi();
    const c = await mount({ callApi: api });
    await openSettings(c);
    slotTabs(c.el)[0].click();
    await settle(c.el);
    expect(calls(api, "DELETE")).toEqual([["DELETE", "config/config_entries/flow/f1"]]);

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const api2 = flowApi({ startGate: gate });
    const c2 = await mount({ callApi: api2 });
    await openSettings(c2);
    slotTabs(c2.el)[0].click(); // leave while the POST is still in flight
    await settle(c2.el);
    expect(calls(api2, "DELETE")).toHaveLength(0);
    release();
    await settle(c2.el);
    expect(calls(api2, "DELETE")).toEqual([["DELETE", "config/config_entries/flow/f1"]]);
    expect(q(c2.el, ".cfg")).toBeNull();
  });

  it("deletes the flow, and never submits, when the card is disconnected with edits", async () => {
    const api = flowApi();
    const c = await mount({ callApi: api });
    await openSettings(c);
    await edit(c, "cfg-slots", "5");
    c.el.remove();
    await settle(c.el);
    expect(calls(api, "DELETE")).toHaveLength(1);
    expect(calls(api, "POST")).toHaveLength(1); // only the start
  });

  it("deletes the flow when the card config changes", async () => {
    const api = flowApi();
    const c = await mount({ callApi: api });
    await openSettings(c);
    c.el.setConfig({ type: "custom:keymaster-lock-card", config_entry_id: ENTRY, title: "Other" });
    await settle(c.el);
    expect(calls(api, "DELETE")).toHaveLength(1);
    expect(slotTabs(c.el)[0].getAttribute("aria-selected")).toBe("true");
  });

  it("disables Save until something changed and shows Not saved yet", async () => {
    const c = await mount({ callApi: flowApi() });
    await openSettings(c);
    const save = () => button(c.el, "Save configuration")! as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    await edit(c, "cfg-lockname", "Front Gate");
    expect(save().disabled).toBe(false);
    expect(textOf(c.el)).toContain("Not saved yet");
  });

  it("submits every field with the right type and reloads the lock afterwards", async () => {
    reloadTiming.delaysMs = [0, 0];
    const api = flowApi();
    const c = await mount({ callApi: api, slots: 2 });
    const events: CustomEvent[] = [];
    c.el.addEventListener(CONFIG_CHANGED_EVENT, (e) => events.push(e as CustomEvent));
    await openSettings(c);
    await edit(c, "cfg-slots", "3");
    qa<HTMLButtonElement>(c.el, '.cfg [role="switch"]')[0].click(); // hide_pins
    await settle(c.el);
    const before = c.callWS.mock.calls.length;
    button(c.el, "Save configuration")!.click();
    await settle(c.el);
    const post = calls(api, "POST").find((x) => x[1] === "config/config_entries/flow/f1")!;
    expect(post[2]).toEqual({
      lockname: "Front Door",
      lock_entity_id: "lock.front",
      slots: 3,
      notify_script: "script.notify_front",
      hide_pins: true,
    });
    expect(typeof (post[2] as Record<string, unknown>).slots).toBe("number");
    expect(events).toHaveLength(1);
    expect(events[0].detail).toEqual({ config_entry_id: ENTRY });
    expect(events[0].bubbles && events[0].composed).toBe(true);
    // Reloaded metadata and registry by entry id, and stayed on Settings.
    const reloaded = c.callWS.mock.calls.slice(before).map((x) => x[0]);
    expect(reloaded).toContainEqual({ type: "keymaster/get_view_metadata", config_entry_id: ENTRY });
    expect(settingsTab(c.el).getAttribute("aria-selected")).toBe("true");
    expect(textOf(c.el)).toContain("Saved");
  });

  it("clamps the selected slot when slots shrink after a save", async () => {
    reloadTiming.delaysMs = [0];
    const api = flowApi();
    const c = await mount({ callApi: api, slots: 3, registry: makeRegistry({ slots: 3 }), states: baseStates(3) });
    slotTabs(c.el)[2].click();
    await settle(c.el);
    await openSettings(c);
    // The reload now reports one slot only.
    const shrunk = makeRegistry({ slots: 1 });
    c.callWS.mockImplementation(async (msg: { type: string }) => {
      if (msg.type === "keymaster/get_view_metadata") {
        return { title: "Front Door", badges: [], config_entry_id: ENTRY, slot_start: 1, slot_count: 1 };
      }
      return shrunk;
    });
    await edit(c, "cfg-slots", "1");
    button(c.el, "Save configuration")!.click();
    await settle(c.el);
    expect(slotTabs(c.el)).toHaveLength(1);
    expect(settingsTab(c.el).getAttribute("aria-selected")).toBe("true");
    slotTabs(c.el)[0].click();
    await settle(c.el);
    expect(input(c.el, "Name")).toBeTruthy();
  });

  it("blocks saving a select whose saved value is no longer an option", async () => {
    const api = flowApi();
    const schema = FORM_SCHEMA.map((f) =>
      f.name === "lock_entity_id" ? { ...f, default: "lock.gone" } : f,
    );
    const c = await mount({ callApi: flowApi({ schema }) });
    await openSettings(c);
    const sel = q<HTMLSelectElement>(c.el, "#cfg-lock_entity_id")!;
    expect(sel.textContent).toContain("lock.gone (not available)");
    expect(textOf(c.el)).toContain("isn't available any more");
    await edit(c, "cfg-lockname", "Renamed");
    button(c.el, "Save configuration")!.click();
    await settle(c.el);
    const posts = calls(api, "POST");
    expect(posts).toHaveLength(0);
  });

  it("shows the server's field errors and keeps what was typed", async () => {
    const api = flowApi({
      postResult: {
        type: "form",
        flow_id: "f1",
        data_schema: FORM_SCHEMA,
        errors: { lockname: "same_name" },
      },
    });
    const c = await mount({ callApi: api });
    await openSettings(c);
    await edit(c, "cfg-lockname", "Back Door");
    button(c.el, "Save configuration")!.click();
    await settle(c.el);
    expect(textOf(c.el)).toContain("That name is already used by another lock.");
    expect(q<HTMLInputElement>(c.el, "#cfg-lockname")!.value).toBe("Back Door");
    expect(textOf(c.el)).not.toContain("Saved");
  });

  it("treats an unexpected result as a failure and deletes the flow", async () => {
    const api = flowApi({ postResult: { type: "create_entry" } });
    const c = await mount({ callApi: api });
    await openSettings(c);
    await edit(c, "cfg-lockname", "X");
    button(c.el, "Save configuration")!.click();
    await settle(c.el);
    expect(textOf(c.el)).toContain("Couldn't save the configuration");
  });

  it("shows a load error with Retry and a link, while the rest still works", async () => {
    const api = vi.fn().mockRejectedValueOnce(new Error("boom")).mockImplementation(flowApi());
    const c = await mount({ callApi: api, lockProps: LOCK_PROPS });
    await openSettings(c);
    expect(textOf(c.el)).toContain("Couldn't load the configuration");
    expect(q<HTMLAnchorElement>(c.el, '.cfg a[href="/config/integrations/integration/keymaster"]')).toBeTruthy();
    expect(input(c.el, "Daytime delay (minutes)")).toBeTruthy();
    button(c.el, "Retry")!.click();
    await settle(c.el);
    expect(textOf(c.el)).toContain("Lock name");
  });

  it("asks before leaving with unsaved configuration: Stay, Discard, Save", async () => {
    reloadTiming.delaysMs = [0];
    const api = flowApi();
    const c = await mount({ callApi: api });
    await openSettings(c);
    await edit(c, "cfg-lockname", "Changed");
    slotTabs(c.el)[0].click();
    await settle(c.el);
    expect(q(c.el, ".leave")).toBeTruthy();
    expect(settingsTab(c.el).getAttribute("aria-selected")).toBe("true");
    button(c.el, "Stay")!.click();
    await settle(c.el);
    expect(q(c.el, ".leave")).toBeNull();
    expect(q<HTMLInputElement>(c.el, "#cfg-lockname")!.value).toBe("Changed");

    slotTabs(c.el)[0].click();
    await settle(c.el);
    button(c.el, "Discard")!.click();
    await settle(c.el);
    expect(slotTabs(c.el)[0].getAttribute("aria-selected")).toBe("true");
    expect(calls(api, "DELETE")).toHaveLength(1);
    expect(calls(api, "POST")).toHaveLength(1); // nothing was submitted

    await openSettings(c);
    await edit(c, "cfg-lockname", "Saved name");
    slotTabs(c.el)[0].click();
    await settle(c.el);
    qa<HTMLButtonElement>(c.el, ".leave button").find((b) => b.textContent!.trim() === "Save")!.click();
    await settle(c.el);
    const submitted = calls(api, "POST").filter((x) => x[1].endsWith("/f1")).pop()!;
    expect((submitted[2] as Record<string, unknown>).lockname).toBe("Saved name");
    expect(slotTabs(c.el)[0].getAttribute("aria-selected")).toBe("true");
  });

  it("works for child locks without loading a backend section for Settings", async () => {
    (window as unknown as Record<string, unknown>).loadCardHelpers = async () => ({
      createCardElement: () => document.createElement("div"),
    });
    const c = await mount({ child: true, callApi: flowApi() });
    const before = c.callWS.mock.calls.filter((x) => x[0].type === "keymaster/get_section_config").length;
    await openSettings(c);
    const after = c.callWS.mock.calls.filter((x) => x[0].type === "keymaster/get_section_config").length;
    expect(after).toBe(before);
    expect(textOf(c.el)).toContain("All code slots");
    delete (window as unknown as Record<string, unknown>).loadCardHelpers;
  });

  it("opens on Settings when the lock has no code slots", async () => {
    const c = await mount({ slots: 0, registry: makeRegistry({ slots: 0 }), callApi: flowApi() });
    expect(qa(c.el, '[role="tab"]')).toHaveLength(1);
    expect(settingsTab(c.el).getAttribute("aria-selected")).toBe("true");
    expect(textOf(c.el)).toContain("This lock has no code slots.");
  });
});

describe("settings tab: review regressions", () => {
  it("keeps checking after the first ready reload and swaps in entities that appear later", async () => {
    reloadTiming.delaysMs = [0, 0, 0];
    const c = await mount({ callApi: flowApi(), lockProps: LOCK_PROPS });
    await openSettings(c);
    // A draft typed while the reload is running must survive it.
    const day = input(c.el, "Daytime delay (minutes)");
    await type(c.el, day, "9");
    const early = makeRegistry({ slots: 2 });
    const late = makeRegistry({ slots: 3 });
    for (const r of [early, late]) {
      for (const [prop, id] of LOCK_PROPS) {
        r.push({
          entity_id: id,
          platform: "keymaster",
          config_entry_id: ENTRY,
          unique_id: uniqueIdFor(ENTRY, prop),
          disabled_by: null,
        });
      }
    }
    let registryCalls = 0;
    c.callWS.mockImplementation(async (msg: { type: string }) => {
      if (msg.type === "keymaster/get_view_metadata") {
        const n = registryCalls < 1 ? 2 : 3;
        return { title: "Front Door", badges: [], config_entry_id: ENTRY, slot_start: 1, slot_count: n };
      }
      registryCalls++;
      return registryCalls < 2 ? early : late;
    });
    await edit(c, "cfg-lockname", "Renamed");
    button(c.el, "Save configuration")!.click();
    await settle(c.el);
    expect(slotTabs(c.el)).toHaveLength(3);
    expect(input(c.el, "Daytime delay (minutes)").value).toBe("9");
  });

  it("stops refreshing when the card is disconnected", async () => {
    reloadTiming.delaysMs = [5, 5];
    const c = await mount({ callApi: flowApi() });
    await openSettings(c);
    await edit(c, "cfg-lockname", "Renamed");
    const before = c.callWS.mock.calls.length;
    button(c.el, "Save configuration")!.click();
    await settle(c.el);
    c.el.remove();
    await new Promise((r) => setTimeout(r, 30));
    expect(c.callWS.mock.calls.length - before).toBeLessThanOrEqual(2);
  });

  it("shows a blank, not 0, for an unknown minutes state and does not write on focus and blur", async () => {
    const props: typeof LOCK_PROPS = LOCK_PROPS.map((p) =>
      p[1] === "number.auto_day" ? [p[0], p[1], "unknown", { min: 1, max: 720 }] : p,
    );
    const c = await mount({ lockProps: props, callApi: flowApi() });
    await openSettings(c);
    const day = input(c.el, "Daytime delay (minutes)");
    expect(day.value).toBe("");
    expect(textOf(c.el)).toContain("Whole minutes, 1 to 720.");
    day.focus();
    await blur(c.el, day);
    expect(c.callService).not.toHaveBeenCalled();
  });

  it("shows a stored 0 as 0 and still does not write on focus and blur", async () => {
    const props: typeof LOCK_PROPS = LOCK_PROPS.map((p) =>
      p[1] === "number.auto_day" ? [p[0], p[1], "0", { min: 1, max: 1440 }] : p,
    );
    const c = await mount({ lockProps: props, callApi: flowApi() });
    await openSettings(c);
    const day = input(c.el, "Daytime delay (minutes)");
    expect(day.value).toBe("0");
    await blur(c.el, day);
    expect(c.callService).not.toHaveBeenCalled();
  });

  it("uses the 'no working script' text for (none) and names a chosen script that is missing", async () => {
    const none = FORM_SCHEMA.map((f) => (f.name === "notify_script" ? { ...f, default: "(none)" } : f));
    const a = await mount({ lockProps: LOCK_PROPS, callApi: flowApi({ schema: none }) });
    await openSettings(a);
    expect(textOf(a.el)).toContain(
      "No working notification script was found, so nothing will be sent. Choose one under Configuration.",
    );
    const b = await mount({ lockProps: LOCK_PROPS, callApi: flowApi() });
    await openSettings(b);
    expect(textOf(b.el)).toContain("script.notify_front doesn't exist");
  });

  it("renders a form change that is batched with an unrelated hass update", async () => {
    const c = await mount({ callApi: flowApi() });
    await openSettings(c);
    const flow = (c.el as unknown as { _flow: { setValue(n: string, v: unknown): void } })._flow;
    c.el.hass = { ...c.el.hass! } as HomeAssistant; // hass changes, nothing the card shows
    flow.setValue("slots", "7");
    await settle(c.el);
    expect(q<HTMLInputElement>(c.el, "#cfg-slots")!.value).toBe("7");
    expect(textOf(c.el)).toContain("Not saved yet");
  });

  it("does not steal focus from the leave prompt when an arrow key switch is refused", async () => {
    const c = await mount({ callApi: flowApi() });
    await openSettings(c);
    await edit(c, "cfg-lockname", "Changed");
    const tab = settingsTab(c.el);
    tab.focus();
    tab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await settle(c.el);
    expect(q(c.el, ".leave")).toBeTruthy();
    const active = c.el.shadowRoot!.activeElement;
    expect(active?.closest(".leave")).toBeTruthy();
  });

  it("requestLeave: true when clean, prompts when dirty, Stay and failed save refuse, Discard allows", async () => {
    const c = await mount({ callApi: flowApi() });
    expect(await c.el.requestLeave()).toBe(true); // on a slot
    await openSettings(c);
    expect(await c.el.requestLeave()).toBe(true); // nothing edited
    await edit(c, "cfg-lockname", "Changed");
    let p = c.el.requestLeave();
    await settle(c.el);
    expect(q(c.el, ".leave")).toBeTruthy();
    button(c.el, "Stay")!.click();
    expect(await p).toBe(false);
    p = c.el.requestLeave();
    await settle(c.el);
    button(c.el, "Discard")!.click();
    expect(await p).toBe(true);

    const bad = await mount({ callApi: flowApi({ postResult: { type: "create_entry" } }) });
    await openSettings(bad);
    await edit(bad, "cfg-lockname", "Changed");
    p = bad.el.requestLeave();
    await settle(bad.el);
    qa<HTMLButtonElement>(bad.el, ".leave button").find((b) => b.textContent!.trim() === "Save")!.click();
    expect(await p).toBe(false);
    expect(q(bad.el, ".leave")).toBeNull();
  });
});

describe("duplicate and same-key PINs", () => {
  const SAME_KEYS = "3716"; // presses the same keys as 3715
  const DUP = "3715";
  const pinStates = (): Record<string, St> => {
    const s = baseStates(3);
    s["text.s2_pin"] = { state: DUP, attributes: { min: 0, max: 100, mode: "text" } };
    s["text.s2_name"] = { state: "Sam", attributes: {} };
    return s;
  };
  const pinCalls = (c: Ctx, entity = "text.s1_pin") =>
    c.callService.mock.calls.filter((a) => a[2]?.entity_id === entity);
  const hold = (el: KeymasterLockCard) => q(el, ".hold");
  const noPinText = (el: KeymasterLockCard) => {
    const t = textOf(el);
    expect(t).not.toContain(SAME_KEYS);
    expect(t).not.toContain(DUP);
    expect(t).not.toContain(FAKE_PIN);
    expect(el.shadowRoot!.innerHTML).not.toContain(SAME_KEYS);
  };

  it("never sends an exact duplicate: blur, Enter, tab switch, disconnect", async () => {
    const c = await mount({ states: pinStates(), slots: 3 });
    const pin = input(c.el, "PIN");
    await type(c.el, pin, DUP);
    await blur(c.el, pin);
    expect(pinCalls(c)).toHaveLength(0);
    expect(q(c.el, ".err")!.textContent).toBe("Slot 2 (Sam) already uses this PIN. Choose a different one.");
    expect(q(c.el, ".err")!.getAttribute("role")).toBe("alert");
    noPinText(c.el);
    pin.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle(c.el);
    expect(pinCalls(c)).toHaveLength(0);
    slotTabs(c.el)[1].click();
    await settle(c.el);
    expect(slotTabs(c.el)[0].getAttribute("aria-selected")).toBe("true"); // stayed
    expect(pinCalls(c)).toHaveLength(0);
    c.el.remove();
    await settle(c.el);
    expect(pinCalls(c)).toHaveLength(0);
  });

  it("calls an unnamed slot just 'Slot n' and lists several", async () => {
    const s = baseStates(3);
    s["text.s2_pin"] = { state: DUP, attributes: {} };
    s["text.s3_pin"] = { state: DUP, attributes: {} };
    const c = await mount({ states: s, slots: 3 });
    await type(c.el, input(c.el, "PIN"), DUP);
    await blur(c.el, input(c.el, "PIN"));
    expect(q(c.el, ".err")!.textContent).toBe("Slot 2 and Slot 3 already use this PIN. Choose a different one.");
  });

  it("holds a same-keys PIN, warns, and does not send it", async () => {
    const c = await mount({ states: pinStates(), slots: 3 });
    const pin = input(c.el, "PIN");
    await type(c.el, pin, SAME_KEYS);
    await blur(c.el, pin);
    expect(pinCalls(c)).toHaveLength(0);
    expect(hold(c.el)!.getAttribute("role")).toBe("status");
    expect(hold(c.el)!.textContent).toContain("Slot 2 (Sam) uses the same keys.");
    expect(hold(c.el)!.textContent).toContain("(1/2, 3/4, 5/6, 7/8, 9/0)");
    expect(button(c.el, "Save anyway")).toBeTruthy();
    expect(button(c.el, "Discard")).toBeTruthy();
    expect(q(c.el, ".pending")).toBeNull(); // no "Not saved yet" beside the warning
    noPinText(c.el);
  });

  it("Save anyway sends exactly that value once, even when clicked twice or after a blur", async () => {
    const c = await mount({ states: pinStates(), slots: 3 });
    const pin = input(c.el, "PIN");
    await type(c.el, pin, SAME_KEYS);
    await blur(c.el, pin);
    const btn = button(c.el, "Save anyway")!;
    pin.focus();
    pin.dispatchEvent(new Event("blur")); // the click blurs the input first
    btn.click();
    btn.click();
    await settle(c.el);
    expect(pinCalls(c)).toEqual([["text", "set_value", { entity_id: "text.s1_pin", value: SAME_KEYS }]]);
    expect(hold(c.el)).toBeNull();
  });

  it("editing the draft withdraws the approval", async () => {
    const c = await mount({ states: pinStates(), slots: 3 });
    const pin = input(c.el, "PIN");
    await type(c.el, pin, SAME_KEYS);
    await blur(c.el, pin);
    await type(c.el, pin, "3726"); // still the same keys, edited
    expect(hold(c.el)).toBeNull();
    await blur(c.el, pin);
    expect(pinCalls(c)).toHaveLength(0); // held again, not sent
    expect(hold(c.el)).toBeTruthy();
  });

  it("a failed Save anyway shows the generic error and no PIN text", async () => {
    const callService = vi.fn().mockRejectedValue(new Error(`bad ${SAME_KEYS}`));
    const c = await mount({ states: pinStates(), slots: 3, callService });
    const pin = input(c.el, "PIN");
    await type(c.el, pin, SAME_KEYS);
    await blur(c.el, pin);
    button(c.el, "Save anyway")!.click();
    await settle(c.el);
    expect(q(c.el, ".err")!.textContent).toContain("Couldn't save");
    noPinText(c.el);
  });

  it("Discard and Escape restore the saved PIN and clear the warning", async () => {
    const c = await mount({ states: pinStates(), slots: 3 });
    let pin = input(c.el, "PIN");
    await type(c.el, pin, SAME_KEYS);
    await blur(c.el, pin);
    button(c.el, "Discard")!.click();
    await settle(c.el);
    expect(hold(c.el)).toBeNull();
    expect(input(c.el, "PIN").value).toBe(FAKE_PIN);
    pin = input(c.el, "PIN");
    await type(c.el, pin, SAME_KEYS);
    await blur(c.el, pin);
    pin.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(c.el);
    expect(hold(c.el)).toBeNull();
    expect(input(c.el, "PIN").value).toBe(FAKE_PIN);
    // Escape inside the warning (on a button) discards too.
    await type(c.el, input(c.el, "PIN"), SAME_KEYS);
    await blur(c.el, input(c.el, "PIN"));
    button(c.el, "Save anyway")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(c.el);
    expect(hold(c.el)).toBeNull();
    expect(pinCalls(c)).toHaveLength(0);
  });

  it("a held or duplicate draft keeps the user on the slot with the message visible; disconnect sends nothing", async () => {
    const c = await mount({ states: pinStates(), slots: 3 });
    await type(c.el, input(c.el, "PIN"), SAME_KEYS);
    slotTabs(c.el)[1].click();
    await settle(c.el);
    expect(slotTabs(c.el)[0].getAttribute("aria-selected")).toBe("true");
    expect(hold(c.el)).toBeTruthy();
    c.el.remove();
    await settle(c.el);
    expect(pinCalls(c)).toHaveLength(0);
  });

  it("a config change does not send a held PIN either", async () => {
    const c = await mount({ states: pinStates(), slots: 3 });
    await type(c.el, input(c.el, "PIN"), SAME_KEYS);
    c.el.setConfig({ type: "custom:keymaster-lock-card", config_entry_id: "other" });
    await settle(c.el);
    expect(pinCalls(c)).toHaveLength(0);
  });

  it("requestLeave refuses, with the message visible, for a held or duplicate PIN", async () => {
    const c = await mount({ states: pinStates(), slots: 3 });
    expect(await c.el.requestLeave()).toBe(true);
    await type(c.el, input(c.el, "PIN"), SAME_KEYS);
    expect(await c.el.requestLeave()).toBe(false);
    expect(hold(c.el)).toBeTruthy();
    await type(c.el, input(c.el, "PIN"), DUP);
    expect(await c.el.requestLeave()).toBe(false);
    expect(q(c.el, ".err")!.textContent).toContain("already uses this PIN");
    expect(pinCalls(c)).toHaveLength(0);
    await type(c.el, input(c.el, "PIN"), "9999");
    expect(await c.el.requestLeave()).toBe(true);
  });

  it("checks two drafts flushed together against each other", async () => {
    const c = await mount({ slots: 3 });
    const mk = (id: string) => c.el as unknown as {
      _drafts: Record<string, string>;
      _draftInfo: Map<string, { kind: string; slot: number }>;
      _flushDrafts(o: { refuseInvalid: boolean; alert: boolean }): boolean;
    };
    const el = mk("x");
    el._drafts = { "text.s1_pin": "5555", "text.s2_pin": "5555" };
    el._draftInfo.set("text.s1_pin", { kind: "pin", slot: 1 });
    el._draftInfo.set("text.s2_pin", { kind: "pin", slot: 2 });
    expect(el._flushDrafts({ refuseInvalid: false, alert: false })).toBe(true);
    await settle(c.el);
    expect(pinCalls(c, "text.s1_pin")).toHaveLength(1);
    expect(pinCalls(c, "text.s2_pin")).toHaveLength(0);
  });

  it("does not block an unchanged PIN or clearing one, even when it clashes", async () => {
    const s = pinStates();
    s["text.s1_pin"] = { state: SAME_KEYS, attributes: { min: 0, max: 100, mode: "text" } };
    const c = await mount({ states: s, slots: 3 });
    const pin = input(c.el, "PIN");
    await type(c.el, pin, SAME_KEYS);
    await blur(c.el, pin);
    expect(pinCalls(c)).toHaveLength(0);
    expect(hold(c.el)).toBeNull();
    await type(c.el, pin, "");
    await blur(c.el, pin);
    expect(pinCalls(c)).toEqual([["text", "set_value", { entity_id: "text.s1_pin", value: "" }]]);
  });

  it("ignores redacted, empty and unavailable PINs on other slots", async () => {
    const s = baseStates(3);
    s["text.s2_pin"] = { state: "[REDACTED]", attributes: {} };
    s["text.s3_pin"] = { state: "unavailable", attributes: {} };
    const c = await mount({ states: s, slots: 3 });
    const pin = input(c.el, "PIN");
    await type(c.el, pin, "5555");
    await blur(c.el, pin);
    expect(pinCalls(c)).toHaveLength(1);
  });

  it("checks a PIN against another slot's PIN that was just sent", async () => {
    const c = await mount({ slots: 3 });
    await type(c.el, input(c.el, "PIN"), "5555");
    await blur(c.el, input(c.el, "PIN"));
    slotTabs(c.el)[1].click();
    await settle(c.el);
    await type(c.el, input(c.el, "PIN"), "5555"); // the state hasn't caught up yet
    await blur(c.el, input(c.el, "PIN"));
    expect(pinCalls(c, "text.s2_pin")).toHaveLength(0);
    expect(q(c.el, ".err")!.textContent).toContain("Slot 1 (Nate) already uses this PIN");
  });

  it("warns on the slot page about a saved clash, and clears live", async () => {
    const s = baseStates(3);
    s["text.s2_pin"] = { state: "4825", attributes: {} }; // same keys as 4826
    const c = await mount({ states: s, slots: 3 });
    expect(q(c.el, ".warn")!.textContent).toContain(
      "Uses the same keys as slot 2, so a keypad with two digits on each key can't tell them apart.",
    );
    await c.push({ "text.s2_pin": { state: "4826", attributes: {} } });
    expect(q(c.el, ".warn")!.textContent).toContain("Same PIN as slot 2. Change one of them.");
    await c.push({ "text.s2_pin": { state: "1111", attributes: {} } });
    expect(q(c.el, ".warn")).toBeNull();
    await c.push({ "text.s2_name": { state: "Sam", attributes: {} }, "text.s2_pin": { state: "4826", attributes: {} } });
    expect(q(c.el, ".warn")!.textContent).toContain("Same PIN as slot 2 (Sam).");
  });

  it("doesn't show the saved-clash warning next to a draft message", async () => {
    const s = baseStates(3);
    s["text.s2_pin"] = { state: "4825", attributes: {} };
    const c = await mount({ states: s, slots: 3 });
    await type(c.el, input(c.el, "PIN"), "4816");
    await blur(c.el, input(c.el, "PIN"));
    expect(hold(c.el)).toBeTruthy();
    expect(qa(c.el, ".warn")).toHaveLength(1);
  });

  it("marks clashing rows in the Settings table with text, and clears live", async () => {
    const s = baseStates(3);
    s["text.s2_pin"] = { state: "4826", attributes: {} };
    s["text.s3_pin"] = { state: "4825", attributes: {} };
    const c = await mount({ states: s, slots: 3 });
    await openSettings(c);
    const rows = qa(c.el, ".slots tbody tr");
    expect(rows[0].textContent).toContain("⚠ Same PIN as slot 2");
    expect(rows[0].textContent).toContain("⚠ Same keys as slot 3");
    expect(rows[1].textContent).toContain("⚠ Same PIN as slot 1");
    expect(rows[2].textContent).toContain("⚠ Same keys as slot 1");
    expect(c.el.shadowRoot!.innerHTML).not.toContain("4825");
    await c.push({ "text.s2_pin": { state: "1111", attributes: {} }, "text.s3_pin": { state: "3333", attributes: {} } });
    expect(qa(c.el, ".clash")).toHaveLength(0);
  });

  it("slots following a parent (unavailable PINs) cause no warnings", async () => {
    const s = baseStates(3);
    s["text.s2_pin"] = { state: "unavailable", attributes: {} };
    s["text.s3_pin"] = { state: "unavailable", attributes: {} };
    const c = await mount({ states: s, slots: 3 });
    expect(q(c.el, ".warn")).toBeNull();
    await openSettings(c);
    expect(qa(c.el, ".clash")).toHaveLength(0);
  });
});

describe("PIN generator", () => {
  const pinStates = (): Record<string, St> => {
    const s = baseStates(3);
    s["text.s2_pin"] = { state: "3715", attributes: { min: 0, max: 100, mode: "text" } };
    return s;
  };
  const gen = (el: KeymasterLockCard) => q<HTMLButtonElement>(el, 'button[aria-label="Generate PIN"]')!;
  const pinCalls = (c: Ctx) => c.callService.mock.calls.filter((a) => a[2]?.entity_id === "text.s1_pin");

  it("has a Generate button next to the eye, disabled when not writable", async () => {
    const c = await mount();
    expect(gen(c.el)).toBeTruthy();
    expect(gen(c.el).getAttribute("title")).toBe("Generate PIN");
    expect(gen(c.el).disabled).toBe(false);
    await c.push({ "text.s1_pin": { state: "unavailable", attributes: {} } });
    expect(gen(c.el).disabled).toBe(true);
  });

  it("fills the draft and shows it without calling the service", async () => {
    const c = await mount();
    gen(c.el).click();
    await settle(c.el);
    const pin = input(c.el, "PIN");
    expect(pin.type).toBe("text");
    expect(pin.value).toMatch(/^\d{4}$/); // follows the saved 4-digit PIN
    expect(pin.value).not.toBe(FAKE_PIN);
    expect(textOf(c.el)).toContain("New PIN, not saved yet.");
    expect(c.callService).not.toHaveBeenCalled();
    // blurring without typing does not save it
    await blur(c.el, pin);
    expect(c.callService).not.toHaveBeenCalled();
  });

  it("uses 5 digits when the slot has no saved PIN", async () => {
    const c = await mount();
    await c.el.updateComplete;
    qa(c.el, '[role="tab"]')[2].click();
    await settle(c.el);
    gen(c.el).click();
    await settle(c.el);
    expect(input(c.el, "PIN").value).toMatch(/^\d{5}$/);
  });

  it("follows the length of an existing PIN", async () => {
    const s = baseStates();
    s["text.s1_pin"] = { state: "123987", attributes: { min: 0, max: 100, mode: "text" } };
    const c = await mount({ states: s });
    gen(c.el).click();
    await settle(c.el);
    expect(input(c.el, "PIN").value).toMatch(/^\d{6}$/);
  });

  it("Save sends once through the normal path", async () => {
    const c = await mount();
    gen(c.el).click();
    await settle(c.el);
    const value = input(c.el, "PIN").value;
    button(c.el, "Save")!.click();
    button(c.el, "Save")?.click();
    await settle(c.el);
    expect(pinCalls(c)).toHaveLength(1);
    expect(pinCalls(c)[0][2].value).toBe(value);
  });

  it("Discard restores the saved value and sends nothing", async () => {
    const c = await mount();
    gen(c.el).click();
    await settle(c.el);
    button(c.el, "Discard")!.click();
    await settle(c.el);
    expect(input(c.el, "PIN").value).toBe(FAKE_PIN);
    expect(textOf(c.el)).not.toContain("not saved yet");
    expect(c.callService).not.toHaveBeenCalled();
  });

  it("typing turns it into an ordinary draft that saves on blur", async () => {
    const c = await mount();
    gen(c.el).click();
    await settle(c.el);
    const pin = input(c.el, "PIN");
    await type(c.el, pin, "70913");
    expect(q(c.el, ".gen")).toBeNull();
    await blur(c.el, pin);
    expect(pinCalls(c)).toHaveLength(1);
    expect(pinCalls(c)[0][2].value).toBe("70913");
  });

  it("an untouched generated PIN is dropped, not sent, on tab switch and when back", async () => {
    const c = await mount({ states: pinStates(), slots: 3 });
    gen(c.el).click();
    await settle(c.el);
    qa(c.el, '[role="tab"]')[2].click();
    await settle(c.el);
    expect(pinCalls(c)).toHaveLength(0);
    qa(c.el, '[role="tab"]')[1].click();
    await settle(c.el);
    expect(input(c.el, "PIN").value).toBe(FAKE_PIN);
    expect(q(c.el, ".gen")).toBeNull();
  });

  it("an untouched generated PIN is not sent on disconnect or leaving", async () => {
    const c = await mount();
    gen(c.el).click();
    await settle(c.el);
    expect(await c.el.requestLeave()).toBe(true);
    expect(pinCalls(c)).toHaveLength(0);
    gen(c.el).click();
    await settle(c.el);
    c.el.remove();
    await settle(c.el);
    expect(pinCalls(c)).toHaveLength(0);
  });

  it("Enter saves a generated PIN, and a typed-over one still flushes on tab switch", async () => {
    const c = await mount({ states: pinStates(), slots: 3 });
    gen(c.el).click();
    await settle(c.el);
    input(c.el, "PIN").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle(c.el);
    expect(pinCalls(c)).toHaveLength(1);
    await type(c.el, input(c.el, "PIN"), "70913");
    qa(c.el, '[role="tab"]')[2].click();
    await settle(c.el);
    expect(pinCalls(c)).toHaveLength(2);
    expect(pinCalls(c)[1][2].value).toBe("70913");
  });

  it("avoids the key sequences of other slots", async () => {
    const c = await mount({ states: pinStates(), slots: 3 });
    for (let i = 0; i < 40; i++) {
      gen(c.el).click();
      await settle(c.el);
      const v = input(c.el, "PIN").value;
      expect(keySequence(v)).not.toBe(keySequence("3715"));
      expect(v).not.toBe(FAKE_PIN);
    }
  });

  it("shows an error when none can be generated", async () => {
    const c = await mount();
    const spy = vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(((a: Uint32Array) => {
      a[0] = 0;
      return a;
    }) as never);
    gen(c.el).click();
    await settle(c.el);
    spy.mockRestore();
    expect(q(c.el, ".err")!.textContent).toContain("Couldn't generate a PIN");
    expect(c.callService).not.toHaveBeenCalled();
    expect(input(c.el, "PIN").value).toBe(FAKE_PIN);
  });
});
