import { describe, expect, it, vi } from "vitest";

import {
  buildSubmission,
  errorText,
  initialValues,
  isDirty,
  parseSchema,
  selectValueMissing,
  unsupportedFields,
  validateForm,
} from "./config-form";
import { ConfigFlowSession } from "./config-flow-session";
import { HomeAssistant } from "./ha_type_stubs";
import { activeText, lastUsedText, syncText, validateMinutes } from "./lock-card-model";
import { badgeEntities, notifyScript, notifyWarning, timerText } from "./lock-settings-model";

describe("badgeEntities", () => {
  it("matches the Lock, Door and Battery badges by name and ignores keymaster ones", () => {
    expect(
      badgeEntities([
        { entity: "text.lock_name", name: "Lock Name" },
        { entity: "lock.front", name: "Lock" },
        { entity: "binary_sensor.d", name: "Door" },
        { entity: "sensor.b", name: "Battery" },
      ]),
    ).toEqual({ lock: "lock.front", door: "binary_sensor.d", battery: "sensor.b" });
    expect(badgeEntities(undefined)).toEqual({});
  });
});

describe("notify script", () => {
  it("resolves the chosen script, the (none) fallback and unknown", () => {
    expect(notifyScript({ notify_script: "script.abc", lockname: "X" })).toEqual({
      entityId: "script.abc",
      chosen: true,
    });
    expect(notifyScript({ notify_script: "(none)", lockname: "Front Door" })).toEqual({
      entityId: "script.keymaster_front_door_manual_notify",
      chosen: false,
    });
    expect(notifyScript(undefined)).toBeUndefined();
    expect(notifyScript({ lockname: "x" })).toBeUndefined();
  });
  it("warns only when the script is not in the states", () => {
    const s = { entityId: "script.abc", chosen: true };
    expect(notifyWarning(s, {})).toContain("script.abc");
    expect(notifyWarning(s, { "script.abc": { state: "off", attributes: {} } })).toBeUndefined();
    expect(notifyWarning(undefined, {})).toBeUndefined();
  });
});

describe("timerText", () => {
  it("handles not running, unavailable and a timestamp in the zone", () => {
    const st = (state: string) => ({ entity_id: "x", state, attributes: {} }) as never;
    expect(timerText(st("unknown"), "UTC")).toBe("Not running");
    expect(timerText(st("unavailable"), "UTC")).toBe("—");
    expect(timerText(st("2026-06-01T16:30:00+00:00"), "America/Chicago")).toMatch(/11:30/);
  });
});

describe("shared slot text and minutes", () => {
  it("formats active and sync", () => {
    const st = (state: string) => ({ entity_id: "x", state, attributes: {} }) as never;
    expect(activeText(st("on"))).toBe("Yes");
    expect(activeText(st("off"))).toBe("No");
    expect(activeText(undefined)).toBe("—");
    expect(syncText(undefined)).toBe("—");
    expect(lastUsedText(undefined, "UTC")).toBeTruthy();
  });
  it("validates minutes 1-1440", () => {
    expect(validateMinutes("1", undefined).ok).toBe(true);
    expect(validateMinutes("1440", undefined).ok).toBe(true);
    expect(validateMinutes("0", undefined).ok).toBe(false);
    expect(validateMinutes("1441", undefined).ok).toBe(false);
    expect(validateMinutes("1.5", undefined).ok).toBe(false);
  });
});

const SCHEMA = [
  { name: "lockname", type: "string", required: true, default: "Door" },
  { name: "slots", type: "integer", required: true, default: 4, valueMin: 1 },
  { name: "hide_pins", type: "boolean", default: true },
  { name: "parent", type: "select", default: "(none)", options: [["(none)", "(none)"], ["lock.a", "A"]] },
  { name: "weird", type: "float", required: false },
];

describe("config form", () => {
  const fields = parseSchema(SCHEMA);
  it("parses kinds, labels (None) and unsupported fields", () => {
    expect(fields.map((f) => f.kind)).toEqual(["string", "integer", "boolean", "select", "unsupported"]);
    expect(fields[3].options[0].label).toBe("None");
    expect(unsupportedFields(fields)).toEqual(["weird"]);
  });
  it("submits every field with its real type", () => {
    const v = initialValues(fields);
    expect(buildSubmission(fields, v, v)).toEqual({
      lockname: "Door",
      slots: 4,
      hide_pins: true,
      parent: "(none)",
    });
    expect(isDirty(v, v)).toBe(false);
    expect(isDirty({ ...v, slots: "5" }, v)).toBe(true);
  });
  it("validates integers and missing selects", () => {
    const v = { ...initialValues(fields), slots: "0", parent: "lock.gone" };
    const errs = validateForm(fields, v);
    expect(errs.slots).toBeTruthy();
    expect(errs.parent).toContain("isn't available");
    expect(selectValueMissing(fields[3], v)).toBe(true);
    expect(validateForm(fields, { ...v, slots: "abc" }).slots).toBe("Enter a whole number.");
  });
  it("has friendly backend errors", () => {
    expect(errorText("same_name")).toContain("already used");
    expect(errorText("other")).toBe("That value isn't accepted.");
  });
});

describe("ConfigFlowSession", () => {
  function make(post: (path: string) => Promise<unknown>) {
    const callApi = vi.fn(async (method: string, path: string) => {
      if (method === "DELETE") {
        return {};
      }
      return post(path);
    });
    const hass = { callApi } as unknown as HomeAssistant;
    let n = 0;
    const s = new ConfigFlowSession(() => hass, () => "e1", () => void n++);
    return { s, callApi };
  }
  const form = { type: "form", flow_id: "f1", data_schema: SCHEMA };

  it("loads, saves and records the known configuration", async () => {
    const { s, callApi } = make(async (path) =>
      path.endsWith("/f1") ? { type: "abort", reason: "reconfigure_successful" } : form,
    );
    await s.start();
    expect(s.phase).toBe("ready");
    expect(s.known).toMatchObject({ lockname: "Door", slots: 4 });
    s.setValue("slots", "6");
    expect(s.dirty).toBe(true);
    expect(await s.save()).toBe("saved");
    expect(s.known).toMatchObject({ slots: 6 });
    expect(s.dirty).toBe(false);
    expect(callApi.mock.calls.some((c) => c[0] === "DELETE")).toBe(false);
  });

  it("does not post an invalid form", async () => {
    const { s, callApi } = make(async () => form);
    await s.start();
    s.setValue("slots", "0");
    expect(await s.save()).toBe("invalid");
    expect(callApi.mock.calls.filter((c) => c[0] === "POST")).toHaveLength(1);
  });

  it("abandon deletes the open flow and forgets edits", async () => {
    const { s, callApi } = make(async () => form);
    await s.start();
    s.setValue("slots", "9");
    s.abandon();
    expect(callApi).toHaveBeenCalledWith("DELETE", "config/config_entries/flow/f1");
    expect(s.dirty).toBe(false);
    expect(s.phase).toBe("idle");
  });
});
