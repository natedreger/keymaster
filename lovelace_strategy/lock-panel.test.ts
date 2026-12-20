import { afterEach, describe, expect, it, vi } from "vitest";

import { HomeAssistant } from "./ha_type_stubs";
import { KeymasterLockCard } from "./lock-card";
import { KeymasterPanel } from "./lock-panel";

if (!customElements.get("keymaster-panel")) {
  customElements.define("keymaster-panel", KeymasterPanel);
}
if (!customElements.get("keymaster-lock-card")) {
  customElements.define("keymaster-lock-card", KeymasterLockCard);
}

const LOCKS = [
  { entry_id: "e2", lock_name: "Side Gate" },
  { entry_id: "e1", lock_name: "Back Door" },
];

function makeHass(callWS: unknown): HomeAssistant {
  return {
    config: { time_zone: "UTC" },
    states: {},
    callService: vi.fn(),
    callWS,
  } as unknown as HomeAssistant;
}

async function settle(el: KeymasterPanel) {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
    await el.updateComplete;
    await new Promise((r) => setTimeout(r, 0));
  }
}

async function mount(
  callWS: unknown,
  narrow = false,
): Promise<{ el: KeymasterPanel; callWS: ReturnType<typeof vi.fn> }> {
  const ws = callWS as ReturnType<typeof vi.fn>;
  const el = document.createElement("keymaster-panel") as KeymasterPanel;
  el.narrow = narrow;
  el.hass = makeHass(ws);
  document.body.appendChild(el);
  await settle(el);
  return { el, callWS: ws };
}

const root = (el: KeymasterPanel) => el.shadowRoot!;
// The lock card's own load needs entity data; give it a never-ending call so
// these tests only look at the panel.
const cardWS = (locks: unknown) =>
  vi.fn((msg: { type: string }) =>
    msg.type === "keymaster/list_locks"
      ? Promise.resolve(locks)
      : new Promise(() => undefined),
  );

afterEach(() => {
  document.body.innerHTML = "";
});

describe("keymaster-panel", () => {
  it("shows a loading state first", async () => {
    const { el } = await mount(vi.fn(() => new Promise(() => undefined)));
    expect(root(el).querySelector('[role="status"]')!.textContent).toContain("Loading");
  });

  it("with one lock shows the card directly, no selector", async () => {
    const { el, callWS } = await mount(cardWS([LOCKS[0]]));
    expect(callWS).toHaveBeenCalledWith({ type: "keymaster/list_locks" });
    expect(root(el).querySelector("select")).toBeNull();
    expect(root(el).querySelector("keymaster-lock-card")).toBeTruthy();
  });

  it("with several locks shows a labelled selector sorted by name", async () => {
    const { el } = await mount(cardWS(LOCKS));
    const select = root(el).querySelector("select")!;
    expect(root(el).querySelector('label[for="lock-select"]')).toBeTruthy();
    expect([...select.options].map((o) => o.textContent!.trim())).toEqual([
      "Back Door",
      "Side Gate",
    ]);
    expect(select.value).toBe("e1");
  });

  it("creates the card once per lock and only updates hass afterwards", async () => {
    const { el, callWS } = await mount(cardWS(LOCKS));
    const card = root(el).querySelector("keymaster-lock-card") as KeymasterLockCard;
    const setConfig = vi.spyOn(card, "setConfig");
    const hass2 = makeHass(callWS);
    el.hass = hass2;
    await settle(el);
    expect(root(el).querySelector("keymaster-lock-card")).toBe(card);
    expect(card.hass).toBe(hass2);
    expect(setConfig).not.toHaveBeenCalled();
  });

  it("switching locks builds a fresh card for the new lock", async () => {
    const { el } = await mount(cardWS(LOCKS));
    const first = root(el).querySelector("keymaster-lock-card")!;
    const select = root(el).querySelector("select")!;
    select.value = "e2";
    select.dispatchEvent(new Event("change"));
    await settle(el);
    const second = root(el).querySelector("keymaster-lock-card")!;
    expect(second).not.toBe(first);
    expect(
      (second as unknown as { _config: { config_entry_id: string } })._config.config_entry_id,
    ).toBe("e2");
  });

  it("shows a plain {code,message} rejection with Retry, and Retry reloads", async () => {
    const callWS = vi
      .fn()
      .mockRejectedValueOnce({ code: "not_found", message: "Nope, no list" })
      .mockImplementation(cardWS([LOCKS[0]]));
    const { el } = await mount(callWS);
    expect(root(el).querySelector('[role="alert"]')!.textContent).toContain("Nope, no list");
    root(el).querySelector<HTMLButtonElement>("button.btn")!.click();
    await settle(el);
    expect(root(el).querySelector("keymaster-lock-card")).toBeTruthy();
  });

  it("shows an empty state when there are no locks", async () => {
    const { el } = await mount(cardWS([]));
    expect(root(el).textContent).toContain("No locks set up yet");
    expect(root(el).querySelector("keymaster-lock-card")).toBeNull();
  });

  it("loads the lock list only once across hass updates", async () => {
    const { el, callWS } = await mount(cardWS(LOCKS));
    el.hass = makeHass(callWS);
    await settle(el);
    expect(callWS.mock.calls.filter((c) => c[0].type === "keymaster/list_locks")).toHaveLength(1);
  });

  it("narrow: menu button fires a bubbling composed hass-toggle-menu", async () => {
    const { el } = await mount(cardWS(LOCKS), true);
    const seen = vi.fn();
    document.body.addEventListener("hass-toggle-menu", (e) => seen(e));
    root(el).querySelector<HTMLButtonElement>("button.menu")!.click();
    expect(seen).toHaveBeenCalledTimes(1);
    const ev = seen.mock.calls[0][0] as Event;
    expect(ev.bubbles && ev.composed).toBe(true);
  });

  it("wide: no menu button, title shown", async () => {
    const { el } = await mount(cardWS(LOCKS), false);
    expect(root(el).querySelector("button.menu")).toBeNull();
    expect(root(el).querySelector("h1")!.textContent).toBe("Keymaster");
  });

  it("refreshes the lock list on a config change without recreating the card or losing the selection", async () => {
    let locks = LOCKS;
    const callWS = vi.fn((msg: { type: string }) =>
      msg.type === "keymaster/list_locks" ? Promise.resolve(locks) : new Promise(() => undefined),
    );
    const { el } = await mount(callWS);
    const select = root(el).querySelector("select")!;
    select.value = "e2";
    select.dispatchEvent(new Event("change"));
    await settle(el);
    const card = root(el).querySelector("keymaster-lock-card")!;
    locks = [
      { entry_id: "e2", lock_name: "Renamed Gate" },
      { entry_id: "e1", lock_name: "Back Door" },
    ];
    card.dispatchEvent(
      new CustomEvent("keymaster-lock-config-changed", { bubbles: true, composed: true }),
    );
    await settle(el);
    expect(root(el).querySelector("keymaster-lock-card")).toBe(card);
    expect(root(el).querySelector("select")!.value).toBe("e2");
    expect([...root(el).querySelector("select")!.options].map((o) => o.textContent!.trim())).toEqual([
      "Back Door",
      "Renamed Gate",
    ]);
    expect(root(el).querySelector('[role="status"]')).toBeNull();
  });

  it("ignores a failing refresh and keeps what is shown", async () => {
    let fail = false;
    const callWS = vi.fn((msg: { type: string }) =>
      msg.type === "keymaster/list_locks"
        ? fail
          ? Promise.reject(new Error("down"))
          : Promise.resolve(LOCKS)
        : new Promise(() => undefined),
    );
    const { el } = await mount(callWS);
    fail = true;
    root(el)
      .querySelector("keymaster-lock-card")!
      .dispatchEvent(new CustomEvent("keymaster-lock-config-changed", { bubbles: true, composed: true }));
    await settle(el);
    expect(root(el).querySelector("select")).toBeTruthy();
    expect(root(el).querySelector('[role="alert"]')).toBeNull();
  });

  it("asks the card before switching locks: Stay restores the picker, otherwise it carries on", async () => {
    const { el } = await mount(cardWS(LOCKS));
    const card = root(el).querySelector("keymaster-lock-card") as KeymasterLockCard;
    const leave = vi.spyOn(card, "requestLeave").mockResolvedValueOnce(false);
    const select = root(el).querySelector("select")!;
    select.value = "e2";
    select.dispatchEvent(new Event("change"));
    await settle(el);
    expect(leave).toHaveBeenCalled();
    expect(root(el).querySelector("select")!.value).toBe("e1");
    expect(root(el).querySelector("keymaster-lock-card")).toBe(card);

    leave.mockResolvedValueOnce(true);
    select.value = "e2";
    select.dispatchEvent(new Event("change"));
    await settle(el);
    expect(root(el).querySelector("select")!.value).toBe("e2");
    expect(root(el).querySelector("keymaster-lock-card")).not.toBe(card);
  });
});
