/**
 * Time-zone helpers: convert between an instant (ISO string) and the
 * wall-clock value of a `datetime-local` input in a *named* time zone
 * (the Home Assistant zone, not the browser's).
 */

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

/** True if the runtime knows this IANA zone. */
export function isValidTimeZone(timeZone: string | undefined): boolean {
  if (!timeZone) {
    return false;
  }
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

function wallParts(
  ms: number,
  timeZone: string,
): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  const parts: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(ms))) {
    if (p.type !== "literal") {
      parts[p.type] = Number(p.value);
    }
  }
  return {
    y: parts.year,
    mo: parts.month,
    d: parts.day,
    h: parts.hour % 24,
    mi: parts.minute,
    s: parts.second,
  };
}

function pad(n: number, len = 2): string {
  return String(n).padStart(len, "0");
}

/** Wall-clock "YYYY-MM-DDTHH:mm" of an instant in a zone, or "" if invalid. */
export function isoToZonedLocal(
  iso: string | undefined,
  timeZone: string,
): string {
  if (!iso) {
    return "";
  }
  const ms = Date.parse(iso);
  if (Number.isNaN(ms) || !isValidTimeZone(timeZone)) {
    return "";
  }
  const p = wallParts(ms, timeZone);
  return `${pad(p.y, 4)}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}

/** Offset (ms) of a zone from UTC at an instant. */
function offsetAt(ms: number, timeZone: string): number {
  const p = wallParts(ms, timeZone);
  const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

export type ZonedResult =
  | { ok: true; iso: string }
  | { ok: false; reason: "invalid" | "nonexistent" };

/**
 * Interpret "YYYY-MM-DDTHH:mm" as wall-clock time in `timeZone`.
 * Ambiguous times (clocks go back) resolve to the first occurrence;
 * times skipped by a clock change are rejected.
 */
export function zonedLocalToIso(
  local: string,
  timeZone: string,
): ZonedResult {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(
    local,
  );
  if (!m || !isValidTimeZone(timeZone)) {
    return { ok: false, reason: "invalid" };
  }
  const [y, mo, d, h, mi] = m.slice(1, 6).map(Number);
  const s = m[6] ? Number(m[6]) : 0;
  const wallUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  if (Number.isNaN(wallUtc)) {
    return { ok: false, reason: "invalid" };
  }
  const offsets = new Set([
    offsetAt(wallUtc - 86_400_000, timeZone),
    offsetAt(wallUtc + 86_400_000, timeZone),
  ]);
  const candidates: number[] = [];
  for (const off of offsets) {
    const instant = wallUtc - off;
    if (offsetAt(instant, timeZone) === off) {
      candidates.push(instant);
    }
  }
  if (candidates.length === 0) {
    return { ok: false, reason: "nonexistent" };
  }
  const chosen = Math.min(...candidates);
  return { ok: true, iso: new Date(chosen).toISOString().replace(".000Z", "Z") };
}

/** Human-readable date/time of an ISO instant in a zone. */
export function formatInZone(
  iso: string,
  timeZone: string | undefined,
  locale?: string,
): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    return "";
  }
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      ...(isValidTimeZone(timeZone) ? { timeZone } : {}),
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}
