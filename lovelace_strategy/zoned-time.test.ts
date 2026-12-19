import { describe, expect, it } from "vitest";

import { isValidTimeZone, isoToZonedLocal, zonedLocalToIso } from "./zoned-time";

const NY = "America/New_York";

describe("zoned-time", () => {
  it("validates zone names", () => {
    expect(isValidTimeZone(NY)).toBe(true);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
  });

  it("shows an instant as wall-clock time in the given zone, not the browser's", () => {
    expect(isoToZonedLocal("2026-01-15T17:30:00+00:00", NY)).toBe("2026-01-15T12:30");
    expect(isoToZonedLocal("2026-07-15T16:30:00+00:00", NY)).toBe("2026-07-15T12:30");
    expect(isoToZonedLocal("2026-07-15T16:30:00Z", "Asia/Kolkata")).toBe("2026-07-15T22:00");
    expect(isoToZonedLocal("garbage", NY)).toBe("");
    expect(isoToZonedLocal("", NY)).toBe("");
  });

  it("converts wall-clock time to the right instant in winter and summer", () => {
    expect(zonedLocalToIso("2026-01-15T12:30", NY)).toEqual({ ok: true, iso: "2026-01-15T17:30:00Z" });
    expect(zonedLocalToIso("2026-07-15T12:30", NY)).toEqual({ ok: true, iso: "2026-07-15T16:30:00Z" });
  });

  it("rejects a time skipped by the spring-forward change", () => {
    // 2026-03-08 02:30 does not exist in New York
    expect(zonedLocalToIso("2026-03-08T02:30", NY)).toEqual({ ok: false, reason: "nonexistent" });
    expect(zonedLocalToIso("2026-03-08T03:30", NY)).toEqual({ ok: true, iso: "2026-03-08T07:30:00Z" });
    expect(zonedLocalToIso("2026-03-08T01:30", NY)).toEqual({ ok: true, iso: "2026-03-08T06:30:00Z" });
  });

  it("takes the first occurrence of a repeated hour on fall-back", () => {
    // 2026-11-01 01:30 happens twice; first is EDT (UTC-4)
    expect(zonedLocalToIso("2026-11-01T01:30", NY)).toEqual({ ok: true, iso: "2026-11-01T05:30:00Z" });
    expect(zonedLocalToIso("2026-11-01T02:30", NY)).toEqual({ ok: true, iso: "2026-11-01T07:30:00Z" });
  });

  it("round-trips", () => {
    const r = zonedLocalToIso("2026-10-31T23:45", "Europe/Berlin");
    expect(r.ok && isoToZonedLocal(r.iso, "Europe/Berlin")).toBe("2026-10-31T23:45");
  });

  it("rejects malformed input", () => {
    expect(zonedLocalToIso("", NY)).toEqual({ ok: false, reason: "invalid" });
    expect(zonedLocalToIso("2026-01-15", NY)).toEqual({ ok: false, reason: "invalid" });
    expect(zonedLocalToIso("2026-01-15T12:30", "Nope")).toEqual({ ok: false, reason: "invalid" });
  });
});
