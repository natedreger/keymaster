import { LitElement, PropertyValues, css, html, nothing, svg } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { live } from "lit/directives/live.js";

import { renderConfigField, renderUnsupportedNote } from "./config-form-view";
import { ConfigFlowSession } from "./config-flow-session";
import { DOMAIN } from "./const";
import {
  HomeAssistant,
  KeymasterViewMetadataResponse,
  LovelaceCardHelpers,
} from "./ha_type_stubs";
import {
  DAY_NAMES,
  DEFAULT_GENERATED_PIN_LENGTH,
  LockEntities,
  RegistryEntry,
  SlotEntities,
  StateLike,
  StateMap,
  Validation,
  activeText,
  dateRangeIssue,
  dayHoursIssue,
  generatePin,
  hiddenActiveLimits,
  isOn,
  isUsable,
  lastUsedText,
  limitVisibility,
  lockOffline,
  noDaysAllowed,
  pinClashes,
  resolveEntities,
  syncStatus,
  tabLabel,
  timeForInput,
  usesIssue,
  validateCount,
  validateMinutes,
  validateName,
  validatePin,
  validateTime,
  valueOf,
} from "./lock-card-model";
import {
  BadgeEntities,
  badgeEntities,
  notifyScript,
  notifyWarning,
  statusEntityIds,
  statusTiles,
} from "./lock-settings-model";
import { KeymasterLockCardConfig } from "./types";
import { isValidTimeZone, isoToZonedLocal, zonedLocalToIso } from "./zoned-time";

export const REMASK_TIMEOUT_MS = 30_000;
/** How long an accepted value stays on screen while waiting for the state update. */
const SETTLE_TIMEOUT_MS = 4_000;
/** Fired (bubbling, composed) after the lock's configuration was saved. */
export const CONFIG_CHANGED_EVENT = "keymaster-lock-config-changed";
/** Waits before each try at reloading the lock after a save; tests shorten these. */
export const reloadTiming = { delaysMs: [1_000, 2_000, 4_000, 8_000] };
/** The Settings tab's id in the tab order and in drafts (slot numbers start at 1). */
const SETTINGS_TAB = -1;
const GEAR_PATH =
  "M12,15.5A3.5,3.5 0 0,1 8.5,12A3.5,3.5 0 0,1 12,8.5A3.5,3.5 0 0,1 15.5,12A3.5,3.5 0 0,1 12,15.5M19.43,12.97C19.47,12.65 19.5,12.33 19.5,12C19.5,11.67 19.47,11.34 19.43,11L21.54,9.37C21.73,9.22 21.78,8.95 21.66,8.73L19.66,5.27C19.54,5.05 19.27,4.96 19.05,5.05L16.56,6.05C16.04,5.66 15.5,5.32 14.87,5.07L14.5,2.42C14.46,2.18 14.25,2 14,2H10C9.75,2 9.54,2.18 9.5,2.42L9.13,5.07C8.5,5.32 7.96,5.66 7.44,6.05L4.95,5.05C4.73,4.96 4.46,5.05 4.34,5.27L2.34,8.73C2.21,8.95 2.27,9.22 2.46,9.37L4.57,11C4.53,11.34 4.5,11.67 4.5,12C4.5,12.33 4.53,12.65 4.57,12.97L2.46,14.63C2.27,14.78 2.21,15.05 2.34,15.27L4.34,18.73C4.46,18.95 4.73,19.03 4.95,18.95L7.44,17.94C7.96,18.34 8.5,18.68 9.13,18.93L9.5,21.58C9.54,21.82 9.75,22 10,22H14C14.25,22 14.46,21.82 14.5,21.58L14.87,18.93C15.5,18.67 16.04,18.34 16.56,17.94L19.05,18.95C19.27,19.03 19.54,18.95 19.66,18.73L21.66,15.27C21.78,15.05 21.73,14.78 21.54,14.63L19.43,12.97Z";

// Inline icons: ha-icon may not be defined when the card runs in a custom panel
// that was opened before Lovelace loaded.
const EYE_PATH =
  "M12,9A3,3 0 0,0 9,12A3,3 0 0,0 12,15A3,3 0 0,0 15,12A3,3 0 0,0 12,9M12,17A5,5 0 0,1 7,12A5,5 0 0,1 12,7A5,5 0 0,1 17,12A5,5 0 0,1 12,17M12,4.5C7,4.5 2.73,7.61 1,12C2.73,16.39 7,19.5 12,19.5C17,19.5 21.27,16.39 23,12C21.27,7.61 17,4.5 12,4.5Z";
const EYE_OFF_PATH =
  "M11.83,9L15,12.16C15,12.11 15,12.05 15,12A3,3 0 0,0 12,9C11.94,9 11.89,9 11.83,9M7.53,9.8L9.08,11.35C9.03,11.56 9,11.77 9,12A3,3 0 0,0 12,15C12.22,15 12.44,14.97 12.65,14.92L14.2,16.47C13.53,16.8 12.79,17 12,17A5,5 0 0,1 7,12C7,11.21 7.2,10.47 7.53,9.8M2,4.27L4.28,6.55L4.73,7C3.08,8.3 1.78,10 1,12C2.73,16.39 7,19.5 12,19.5C13.55,19.5 15.03,19.2 16.38,18.66L16.81,19.08L19.73,22L21,20.73L3.27,3M12,7A5,5 0 0,1 17,12C17,12.64 16.87,13.26 16.64,13.82L19.57,16.75C21.07,15.5 22.27,13.86 23,12C21.27,7.61 17,4.5 12,4.5C10.6,4.5 9.26,4.75 8,5.2L10.17,7.35C10.74,7.13 11.35,7 12,7Z";
const DICE_PATH =
  "M5,3H19A2,2 0 0,1 21,5V19A2,2 0 0,1 19,21H5A2,2 0 0,1 3,19V5A2,2 0 0,1 5,3M7.5,6A1.5,1.5 0 0,0 6,7.5A1.5,1.5 0 0,0 7.5,9A1.5,1.5 0 0,0 9,7.5A1.5,1.5 0 0,0 7.5,6M16.5,15A1.5,1.5 0 0,0 15,16.5A1.5,1.5 0 0,0 16.5,18A1.5,1.5 0 0,0 18,16.5A1.5,1.5 0 0,0 16.5,15M12,10.5A1.5,1.5 0 0,0 10.5,12A1.5,1.5 0 0,0 12,13.5A1.5,1.5 0 0,0 13.5,12A1.5,1.5 0 0,0 12,10.5M16.5,6A1.5,1.5 0 0,0 15,7.5A1.5,1.5 0 0,0 16.5,9A1.5,1.5 0 0,0 18,7.5A1.5,1.5 0 0,0 16.5,6M7.5,15A1.5,1.5 0 0,0 6,16.5A1.5,1.5 0 0,0 7.5,18A1.5,1.5 0 0,0 9,16.5A1.5,1.5 0 0,0 7.5,15Z";
function diceIcon() {
  return html`<svg class="eye" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
    ${svg`<path fill="currentColor" d=${DICE_PATH}></path>`}
  </svg>`;
}
function gearIcon() {
  return html`<svg class="gear" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    ${svg`<path fill="currentColor" d=${GEAR_PATH}></path>`}
  </svg>`;
}
function eyeIcon(off: boolean) {
  return html`<svg class="eye" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
    ${svg`<path fill="currentColor" d=${off ? EYE_OFF_PATH : EYE_PATH}></path>`}
  </svg>`;
}

/** HA's callWS rejects with a plain {code, message} object, not an Error. */
export function errorMessage(err: unknown): string {
  if (typeof err === "string") {
    return err;
  }
  if (err && typeof err === "object") {
    const m = (err as { message?: unknown }).message;
    if (typeof m === "string") {
      return m;
    }
  }
  return "";
}
const SAVE_FAILED = "Couldn't save that change. The current value was restored.";

type Status = "idle" | "loading" | "error" | "ready";

interface FieldSpec {
  validate(raw: string, state: StateLike | undefined, tz: string): Validation;
  same(value: string, state: StateLike | undefined): boolean;
  call(value: string): [string, string, Record<string, unknown>];
}

const FIELD_SPECS: Record<string, FieldSpec> = {
  name: {
    validate: (raw, st) => validateName(raw, st),
    same: (v, st) => v === valueOf(st),
    call: (v) => ["text", "set_value", { value: v }],
  },
  pin: {
    validate: (raw, st) => validatePin(raw, st),
    same: (v, st) => v === valueOf(st),
    call: (v) => ["text", "set_value", { value: v }],
  },
  count: {
    validate: (raw, st) => validateCount(raw, st),
    same: (v, st) => v === String(Number(valueOf(st))),
    call: (v) => ["number", "set_value", { value: Number(v) }],
  },
  minutes: {
    validate: (raw, st) => validateMinutes(raw, st),
    same: (v, st) => v === String(Number(valueOf(st))),
    call: (v) => ["number", "set_value", { value: Number(v) }],
  },
  time: {
    validate: (raw) => validateTime(raw),
    same: (v, st) => v === valueOf(st),
    call: (v) => ["time", "set_value", { time: v }],
  },
  datetime: {
    validate: (raw, _st, tz) => {
      if (!raw) {
        return { ok: false, error: "Enter a date and time." };
      }
      const r = zonedLocalToIso(raw, tz);
      if (r.ok) {
        return { ok: true, value: r.iso };
      }
      return {
        ok: false,
        error:
          r.reason === "nonexistent"
            ? "That time doesn't exist because the clocks change then. Pick another."
            : "Enter a valid date and time.",
      };
    },
    same: (v, st) => Date.parse(v) === Date.parse(valueOf(st)),
    call: (v) => ["datetime", "set_value", { datetime: v }],
  },
};

/**
 * keymaster-lock-card: one lock, one code slot at a time, with limits in
 * collapsed sections. Front-end only; talks to HA through normal services.
 */
export class KeymasterLockCard extends LitElement {
  static properties = {
    hass: { attribute: false },
    _config: { state: true },
    _status: { state: true },
    _loadError: { state: true },
    _selected: { state: true },
    _drafts: { state: true },
    _errors: { state: true },
    _busy: { state: true },
    _revealed: { state: true },
    _confirmReset: { state: true },
    _confirmLockReset: { state: true },
    _resetAck: { state: true },
    _view: { state: true },
    _leaveTarget: { state: true },
    _cfgOpen: { state: true },
    _refreshError: { state: true },
    _childVersion: { state: true },
    _flowVersion: { state: true },
    _failedSlots: { state: true },
    _held: { state: true },
  };

  static getStubConfig(): Record<string, unknown> {
    // The card picker cannot know which lock to use; "Front Door" is a
    // placeholder the user replaces (the card shows a clear error until then).
    return { type: "custom:keymaster-lock-card", lock_name: "Front Door" };
  }

  hass?: HomeAssistant;
  private _config?: KeymasterLockCardConfig;
  private _status: Status = "idle";
  private _loadError = "";
  private _meta?: KeymasterViewMetadataResponse;
  private _lock?: LockEntities;
  private _relevantIds: string[] = [];
  private _loadId = 0;
  private _selected = 0;
  private _drafts: Record<string, string> = {};
  private _errors: Record<string, string> = {};
  private _busy: Record<string, boolean> = {};
  private _revealed = false;
  private _confirmReset = false;
  private _confirmLockReset = false;
  /** The "I understand" tick of the Reset lock panel; cleared every time it opens. */
  private _resetAck = false;
  /** Which tab is showing: a code slot (the default) or Settings. */
  private _view: "slot" | "settings" = "slot";
  /** Set while the "unsaved configuration" prompt waits for an answer. */
  private _leaveTarget?: "settings" | number | "exit";
  /** Resolves requestLeave() once the user has answered the unsaved-configuration prompt. */
  private _leaveDone?: (ok: boolean) => void;
  private _cfgOpen = true;
  private _refreshError = "";
  private _badges: BadgeEntities = {};
  private _reloadId = 0;
  private _flow = new ConfigFlowSession(
    () => this.hass,
    () => this._meta?.config_entry_id,
    // A reactive counter, not a bare requestUpdate(): shouldUpdate would skip a
    // render batched with a plain hass update.
    () => {
      this._flowVersion++;
    },
  );
  private _childVersion = 0;
  private _flowVersion = 0;
  /** Slots whose background save (started by leaving the slot) failed. */
  private _failedSlots: number[] = [];
  /** Which field kind and slot each draft belongs to, recorded when typed. */
  private _draftInfo = new Map<string, { kind: string; slot: number }>();
  /**
   * PIN fields whose draft was generated and not yet touched (entity id → the
   * generated value). It counts only while the draft still equals that value,
   * so typing, Discard or a send ends it without any cleanup.
   */
  private _generated = new Map<string, string>();
  /** PIN fields held back for a same-keys warning (entity id → message, no PIN text). */
  private _held: Record<string, string> = {};
  /** Same-keys PINs the user chose to save anyway (entity id → exact value approved). */
  private _approved = new Map<string, string>();
  /** PINs just sent, so other slots are checked against them before the state catches up. */
  private _pinSent = new Map<string, { value: string; at: number }>();
  private _childEls = new Map<number, HTMLElement>();
  private _childErrors = new Map<number, string>();
  private _childLoading = new Set<number>();
  private _remaskTimer?: ReturnType<typeof setTimeout>;
  private _settle = new Map<
    string,
    { from: string | undefined; timer: ReturnType<typeof setTimeout> }
  >();

  /* ---------------------------- card API ---------------------------- */

  public setConfig(config: KeymasterLockCardConfig): void {
    if (!config || typeof config !== "object") {
      throw new Error("Invalid configuration");
    }
    const { config_entry_id, lock_name } = config;
    if (!config_entry_id && !lock_name) {
      throw new Error("Either `config_entry_id` or `lock_name` must be provided");
    }
    if (config_entry_id && lock_name) {
      throw new Error("Provide only one of `config_entry_id` or `lock_name`, not both");
    }
    for (const key of ["show_uses", "show_date_range", "show_weekly_schedule"] as const) {
      if (config[key] !== undefined && typeof config[key] !== "boolean") {
        throw new Error(`\`${key}\` must be true or false`);
      }
    }
    this._config = { ...config };
    this._resetForConfig();
  }

  public getCardSize(): number {
    return 10;
  }

  public getGridOptions(): Record<string, unknown> {
    return { columns: 12, min_columns: 6, rows: "auto" };
  }

  public connectedCallback(): void {
    super.connectedCallback();
    // A re-attached card on Settings starts its configuration flow again.
    this._flowVersion++;
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._remask();
    // Unsaved configuration can only be dropped here: never submitted on its own.
    this._flow.abandon();
    this._leaveTarget = undefined;
    this._leaveDone?.(false);
    this._leaveDone = undefined;
    this._reloadId++;
    // Navigating away (panel lock switch, sidebar) must not lose typed values.
    // Invalid drafts can only be dropped here.
    this._flushDrafts({ refuseInvalid: false, alert: false });
    this._drafts = {};
    this._draftInfo.clear();
    this._generated.clear();
    this._clearPinHolds();
    for (const { timer } of this._settle.values()) {
      clearTimeout(timer);
    }
    this._settle.clear();
  }

  /* ----------------------------- loading ----------------------------- */

  private _resetForConfig(): void {
    // Send what the user typed before dropping it (to the original entities).
    this._flushDrafts({ refuseInvalid: false, alert: false });
    this._loadId++;
    this._reloadId++;
    this._flow.abandon();
    this._view = "slot";
    this._closeLeave(false);
    this._confirmLockReset = false;
    this._refreshError = "";
    this._badges = {};
    this._failedSlots = [];
    this._draftInfo.clear();
    this._generated.clear();
    this._status = "idle";
    this._loadError = "";
    this._meta = undefined;
    this._lock = undefined;
    this._relevantIds = [];
    this._clearPinHolds();
    this._pinSent.clear();
    this._drafts = {};
    this._errors = {};
    this._confirmReset = false;
    this._childEls = new Map();
    this._childErrors = new Map();
    this._childLoading = new Set();
    this._remask();
    this._childVersion++;
  }

  private async _load(): Promise<void> {
    const hass = this.hass;
    const config = this._config;
    if (!hass || !config) {
      return;
    }
    const id = ++this._loadId;
    this._status = "loading";
    try {
      const ident = config.config_entry_id
        ? { config_entry_id: config.config_entry_id }
        : { lock_name: config.lock_name };
      const meta = await hass.callWS<KeymasterViewMetadataResponse>({
        type: `${DOMAIN}/get_view_metadata`,
        ...ident,
      });
      const registry = await hass.callWS<RegistryEntry[]>({
        type: "config/entity_registry/list",
      });
      if (id !== this._loadId) {
        return; // config changed while loading; ignore stale result
      }
      const { lock, ids } = this._buildLock(meta, registry);
      this._meta = meta;
      this._lock = lock;
      this._badges = badgeEntities(meta.badges);
      this._relevantIds = ids;
      if (!lock.slots.has(this._selected)) {
        this._selected = meta.slot_start;
      }
      this._status = "ready";
    } catch (err) {
      if (id !== this._loadId) {
        return;
      }
      const msg = errorMessage(err);
      this._loadError = msg || "Could not load this lock.";
      this._status = "error";
    }
  }

  /** Map the registry to entities and list every entity this card renders. */
  private _buildLock(
    meta: KeymasterViewMetadataResponse,
    registry: RegistryEntry[],
  ): { lock: LockEntities; ids: string[] } {
    const lock = resolveEntities(registry, meta.config_entry_id, meta.slot_start, meta.slot_count);
    const ids: string[] = [
      lock.connected,
      lock.autolockEnabled,
      lock.autolockDay,
      lock.autolockNight,
      lock.retryLock,
      lock.lockNotifications,
      lock.doorNotifications,
      lock.autolockTimer,
      lock.parentName,
      lock.resetLock,
      ...statusEntityIds(lock, badgeEntities(meta.badges)),
    ].filter((x): x is string => !!x);
    for (const s of lock.slots.values()) {
      for (const v of Object.values(s)) {
        if (typeof v === "string" && v.includes(".")) {
          ids.push(v);
        }
      }
      for (const d of s.days) {
        ids.push(...Object.values(d).filter((x): x is string => !!x));
      }
    }
    return { lock, ids: [...new Set(ids)] };
  }

  private _retry(): void {
    this._status = "idle";
  }

  /** What the card's entities and metadata look like, to tell whether a reload changed anything. */
  private _signature(
    meta: KeymasterViewMetadataResponse,
    ids: string[],
  ): string {
    return JSON.stringify([
      meta.title,
      meta.slot_start,
      meta.slot_count,
      meta.badges,
      [...ids].sort(),
    ]);
  }

  /** Put freshly loaded data on screen. Drafts are left alone. */
  private _swapIn(meta: KeymasterViewMetadataResponse, registry: RegistryEntry[]): void {
    const { lock, ids } = this._buildLock(meta, registry);
    this._meta = meta;
    this._lock = lock;
    this._badges = badgeEntities(meta.badges);
    this._relevantIds = ids;
    if (!lock.slots.has(this._selected)) {
      // Slots shrank (or moved): fall back to the first one that is left.
      this._selected = [...lock.slots.keys()][0] ?? meta.slot_start;
    }
    this._childEls = new Map();
    this._childErrors = new Map();
    this._childLoading = new Set();
    this._childVersion++;
  }

  /**
   * After Configuration was saved Home Assistant reloads the lock, so the
   * entities come and go for a moment (and new ones, such as added slots, appear
   * a little later). Fetch metadata and registry again by entry id: swap them in
   * as soon as the lock is connected, then keep checking through the remaining
   * delays and swap again, silently, if anything changed. The loading state is
   * never shown and typed drafts are never touched.
   */
  private async _refreshAfterSave(): Promise<void> {
    const entryId = this._meta?.config_entry_id;
    if (!entryId) {
      return;
    }
    const id = ++this._reloadId;
    const loadId = this._loadId;
    this._refreshError = "";
    const stale = () => id !== this._reloadId || loadId !== this._loadId || !this.isConnected;
    let fallback: { meta: KeymasterViewMetadataResponse; registry: RegistryEntry[] } | undefined;
    let applied = false;
    let current = this._meta ? this._signature(this._meta, this._relevantIds) : "";
    for (const wait of reloadTiming.delaysMs) {
      await new Promise((r) => setTimeout(r, wait));
      const hass = this.hass;
      if (stale() || !hass) {
        return;
      }
      try {
        const meta = await hass.callWS<KeymasterViewMetadataResponse>({
          type: `${DOMAIN}/get_view_metadata`,
          config_entry_id: entryId,
        });
        const registry = await hass.callWS<RegistryEntry[]>({
          type: "config/entity_registry/list",
        });
        if (stale()) {
          return;
        }
        fallback = { meta, registry };
        const ready = resolveEntities(
          registry,
          meta.config_entry_id,
          meta.slot_start,
          meta.slot_count,
        ).connected;
        if (!ready) {
          continue;
        }
        const next = this._signature(meta, this._buildLock(meta, registry).ids);
        if (!applied || next !== current) {
          this._swapIn(meta, registry);
          current = next;
          applied = true;
        }
      } catch {
        // Entry not found yet, or the reload is still running: try again.
      }
    }
    if (stale()) {
      return;
    }
    if (!applied) {
      if (!fallback) {
        this._refreshError =
          "Saved, but this card couldn't refresh. Reload the page to see the latest.";
        return;
      }
      this._swapIn(fallback.meta, fallback.registry);
    }
    // Fresh defaults for the form, now that the new configuration is live.
    if (this._view === "settings" && !this._flow.dirty && !this._flow.saving) {
      void this._flow.start({ silent: true, keepEdits: true });
    }
  }

  protected shouldUpdate(changed: PropertyValues): boolean {
    if (changed.has("hass") && this.hass) {
      for (const el of this._childEls.values()) {
        (el as HTMLElement & { hass?: HomeAssistant }).hass = this.hass;
      }
    }
    // For plain hass updates, re-render only if something this card shows changed.
    if (changed.size === 1 && changed.has("hass") && this._status === "ready") {
      const old = changed.get("hass") as HomeAssistant | undefined;
      const now = this.hass;
      if (old && now) {
        const script = this._flow.known ? notifyScript(this._flow.known)?.entityId : undefined;
        const stateChanged = (script ? [...this._relevantIds, script] : this._relevantIds).some(
          (id) => old.states[id] !== now.states[id],
        );
        const other =
          old.user?.is_admin !== now.user?.is_admin ||
          old.config?.time_zone !== now.config?.time_zone;
        if (!stateChanged && !other) {
          return false;
        }
      }
    }
    return true;
  }

  protected willUpdate(changed: PropertyValues): void {
    if (this.hass && this._config && this._status === "idle") {
      void this._load();
    }
    if (changed.has("hass") && this.hass) {
      // Drop drafts whose accepted value has now shown up in the real state.
      for (const [id, entry] of this._settle) {
        if (this.hass.states[id]?.state !== entry.from) {
          this._endSettle(id);
        }
      }
    }
    if (this._status === "ready" && this._lock && this._meta && this._config) {
      if (this._onSettings) {
        // Started when Settings is first shown, never on card load, and only for admins.
        if (this.isConnected && this._isAdmin && this._flow.phase === "idle" && this.hass?.callApi) {
          void this._flow.start();
        }
      } else if (this._lock.isChild) {
        void this._ensureChild(this._selected);
      }
    }
  }

  /* ----------------------------- helpers ----------------------------- */

  private get _states(): StateMap {
    return (this.hass?.states ?? {}) as unknown as StateMap;
  }

  private _syncText(slot: SlotEntities): string {
    return syncStatus(slot, this._states, new Date(), this._tz).text;
  }

  private _syncTitle(slot: SlotEntities): string {
    const { raw } = syncStatus(slot, this._states, new Date(), this._tz);
    return raw ? `Sync sensor: ${raw}` : "Sync sensor: none";
  }

  private get _tz(): string {
    const tz = this.hass?.config?.time_zone;
    return isValidTimeZone(tz) ? (tz as string) : "UTC";
  }

  private get _isAdmin(): boolean {
    return Boolean(this.hass?.user?.is_admin);
  }

  /** Settings is showing: chosen, or the only tab there is (a lock with no slots). */
  private get _onSettings(): boolean {
    return this._view === "settings" || (this._status === "ready" && !this._lock?.slots.size);
  }

  /** What drafts and failures are filed under: a slot number, or SETTINGS_TAB. */
  private get _tabId(): number {
    return this._onSettings ? SETTINGS_TAB : this._selected;
  }

  private _st(id: string | undefined): StateLike | undefined {
    return id ? (this.hass?.states[id] as unknown as StateLike | undefined) : undefined;
  }

  private _writable(id: string | undefined): boolean {
    const s = this._st(id);
    return !!s && s.state !== "unavailable" && !this._busy[id!];
  }

  private _setError(id: string, msg?: string): void {
    const next = { ...this._errors };
    if (msg) {
      next[id] = msg;
    } else {
      delete next[id];
    }
    this._errors = next;
  }

  private _setDraft(id: string, value?: string): void {
    const next = { ...this._drafts };
    if (value === undefined) {
      delete next[id];
    } else {
      next[id] = value;
    }
    this._drafts = next;
  }

  private _endSettle(id: string): void {
    const entry = this._settle.get(id);
    if (entry) {
      clearTimeout(entry.timer);
      this._settle.delete(id);
      this._setDraft(id);
    }
  }

  private _remask(): void {
    if (this._remaskTimer !== undefined) {
      clearTimeout(this._remaskTimer);
      this._remaskTimer = undefined;
    }
    this._revealed = false;
  }

  private _toggleReveal(pinState: StateLike | undefined): void {
    const hidden = pinState?.attributes?.mode === "password";
    if (hidden && !this._isAdmin) {
      return;
    }
    if (this._revealed) {
      this._remask();
      return;
    }
    this._reveal();
  }

  private _reveal(): void {
    if (this._remaskTimer !== undefined) {
      clearTimeout(this._remaskTimer);
    }
    this._revealed = true;
    this._remaskTimer = setTimeout(() => this._remask(), REMASK_TIMEOUT_MS);
  }

  private _isGenerated(id: string | undefined): boolean {
    return !!id && this._generated.has(id) && this._drafts[id] === this._generated.get(id);
  }

  /**
   * Put a freshly generated PIN in the field's draft and show it. Nothing is
   * sent: the user chooses Save or Discard. The length follows an existing
   * all-digit saved PIN of 4+ digits, since some locks want same-length codes.
   */
  private _generatePin(slot: SlotEntities): void {
    const id = slot.pin;
    if (!id || !this._writable(id) || this._settle.has(id)) {
      return;
    }
    const saved = this._effectivePin(slot);
    const length = /^\d{4,}$/.test(saved) ? saved.length : DEFAULT_GENERATED_PIN_LENGTH;
    const others = this._otherPins(slot.slot).map((o) => o.pin);
    const pin = generatePin(length, [...others, saved]);
    if (pin === undefined) {
      this._setError(id, "Couldn't generate a PIN. Try again, or type one.");
      return;
    }
    this._draftInfo.set(id, { kind: "pin", slot: this._tabId });
    this._clearPinHold(id);
    this._setError(id);
    this._generated.set(id, pin);
    this._setDraft(id, pin);
    this._reveal();
  }

  /** Call a service; on rejection show an inline error and report false. */
  private async _service(
    domain: string,
    service: string,
    entityId: string,
    data: Record<string, unknown> = {},
  ): Promise<boolean> {
    if (!this.hass) {
      return false;
    }
    this._busy = { ...this._busy, [entityId]: true };
    this._setError(entityId);
    try {
      await this.hass.callService(domain, service, { entity_id: entityId, ...data });
      return true;
    } catch {
      // Deliberately generic: error text from services could echo a PIN.
      this._setError(entityId, SAVE_FAILED);
      return false;
    } finally {
      const next = { ...this._busy };
      delete next[entityId];
      this._busy = next;
    }
  }

  private _toggle(entityId: string | undefined): void {
    const s = this._st(entityId);
    if (!entityId || !s || s.state === "unavailable" || this._busy[entityId]) {
      return;
    }
    void this._service("switch", s.state === "on" ? "turn_off" : "turn_on", entityId);
  }

  private _setSwitch(entityId: string | undefined, on: boolean): void {
    const s = this._st(entityId);
    if (!entityId || !s || s.state === "unavailable" || this._busy[entityId]) {
      return;
    }
    if ((s.state === "on") === on) {
      return;
    }
    void this._service("switch", on ? "turn_on" : "turn_off", entityId);
  }

  private _onInput(entityId: string, kind: string, ev: Event): void {
    const pending = this._settle.get(entityId);
    if (pending) {
      clearTimeout(pending.timer);
      this._settle.delete(entityId);
    }
    this._generated.delete(entityId); // typing makes it an ordinary draft again
    this._draftInfo.set(entityId, { kind, slot: this._tabId });
    this._clearPinHold(entityId); // editing withdraws any warning and approval
    this._setDraft(entityId, (ev.target as HTMLInputElement).value);
    this._setError(entityId);
  }

  private _onKey(entityId: string, kind: string, ev: KeyboardEvent): void {
    if (ev.key === "Enter") {
      ev.preventDefault();
      void this._commit(entityId, kind);
    } else if (ev.key === "Escape") {
      this._setDraft(entityId);
      this._draftInfo.delete(entityId);
      this._clearPinHold(entityId);
      this._setError(entityId);
    }
  }

  /**
   * Decide what to do with a draft. "skip" means leave it alone (nothing typed,
   * or a send for it is already in flight or accepted), so a value is never
   * sent twice.
   */
  private _judge(
    entityId: string,
    kind: string,
    accepted: Array<{ slot: number; pin: string }> = [],
  ):
    | { act: "skip" }
    | { act: "drop" }
    | { act: "same" }
    | { act: "invalid"; error: string }
    | { act: "duplicate"; error: string }
    | { act: "held"; message: string }
    | { act: "send"; value: string; spec: FieldSpec } {
    const raw = this._drafts[entityId];
    if (raw === undefined || this._busy[entityId] || this._settle.has(entityId)) {
      return { act: "skip" };
    }
    const state = this._st(entityId);
    const spec = FIELD_SPECS[kind];
    if (!state || state.state === "unavailable" || !spec) {
      return { act: "drop" };
    }
    const result = spec.validate(raw, state, this._tz);
    if (!result.ok) {
      return { act: "invalid", error: result.error };
    }
    if (spec.same(result.value, state)) {
      return { act: "same" };
    }
    if (kind === "pin") {
      const block = this._pinBlock(entityId, result.value, accepted);
      if (block) {
        return block;
      }
    }
    return { act: "send", value: result.value, spec };
  }

  /* ----------------------- duplicate and same-key PINs ----------------------- */

  private _slotOfPin(pinId: string): SlotEntities | undefined {
    for (const s of this._lock?.slots.values() ?? []) {
      if (s.pin === pinId) {
        return s;
      }
    }
    return undefined;
  }

  /** A slot's PIN as the lock will have it: one just sent, else the state. */
  private _effectivePin(slot: SlotEntities): string {
    const sent = slot.pin ? this._pinSent.get(slot.pin) : undefined;
    if (sent && Date.now() - sent.at < SETTLE_TIMEOUT_MS) {
      return sent.value;
    }
    return valueOf(this._st(slot.pin)).trim();
  }

  private _otherPins(
    ownSlot: number,
    accepted: Array<{ slot: number; pin: string }> = [],
  ): Array<{ slot: number; pin: string }> {
    const out: Array<{ slot: number; pin: string }> = [];
    for (const s of this._lock?.slots.values() ?? []) {
      if (s.slot === ownSlot || !s.pin) {
        continue;
      }
      const early = accepted.find((a) => a.slot === s.slot);
      out.push({ slot: s.slot, pin: early ? early.pin : this._effectivePin(s) });
    }
    return out;
  }

  private _slotRef(n: number, lower = false): string {
    const s = this._lock?.slots.get(n);
    const name = s ? valueOf(this._st(s.name)).trim() : "";
    const base = `${lower ? "slot" : "Slot"} ${n}`;
    return name ? `${base} (${name})` : base;
  }

  private _refList(slots: number[], lower = false): string {
    const refs = slots.map((n) => this._slotRef(n, lower));
    return refs.length > 1 ? `${refs.slice(0, -1).join(", ")} and ${refs[refs.length - 1]}` : refs[0];
  }

  /** Whether a PIN about to be saved clashes with another slot. Never includes PIN text. */
  private _pinBlock(
    entityId: string,
    value: string,
    accepted: Array<{ slot: number; pin: string }>,
  ): { act: "duplicate"; error: string } | { act: "held"; message: string } | undefined {
    const own = this._slotOfPin(entityId);
    if (!own) {
      return undefined;
    }
    const { exact, sameKeys } = pinClashes(value, own.slot, this._otherPins(own.slot, accepted));
    if (exact.length) {
      return {
        act: "duplicate",
        error: `${this._refList(exact)} already ${exact.length > 1 ? "use" : "uses"} this PIN. Choose a different one.`,
      };
    }
    if (sameKeys.length && this._approved.get(entityId) !== value) {
      return {
        act: "held",
        message: `${this._refList(sameKeys)} ${sameKeys.length > 1 ? "use" : "uses"} the same keys. Your keypad can't tell these PINs apart if it has two digits on each key (1/2, 3/4, 5/6, 7/8, 9/0).`,
      };
    }
    return undefined;
  }

  private _hold(id: string, message: string): void {
    if (this._held[id] !== message) {
      this._held = { ...this._held, [id]: message };
    }
  }

  private _clearPinHold(id: string): void {
    this._approved.delete(id);
    if (id in this._held) {
      const next = { ...this._held };
      delete next[id];
      this._held = next;
    }
  }

  private _clearPinHolds(): void {
    this._approved.clear();
    this._held = {};
  }

  private _notePinSent(id: string, kind: string, value: string): void {
    if (kind === "pin") {
      this._pinSent.set(id, { value, at: Date.now() });
    }
  }

  /** "Save anyway": send exactly the held value, once. */
  private _saveAnyway(id: string): void {
    const raw = this._drafts[id];
    if (raw === undefined || !this._held[id]) {
      return; // already sent, or withdrawn
    }
    this._approved.set(id, raw.trim());
    void this._commit(id, "pin");
  }

  private _discardPin(id: string): void {
    this._setDraft(id);
    this._draftInfo.delete(id);
    this._clearPinHold(id);
    this._setError(id);
    void this._focusPin();
  }

  private async _focusPin(): Promise<void> {
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>('.input[aria-label="PIN"]')?.focus();
  }

  /**
   * True when a slot PIN draft is held back or a duplicate: the messages are
   * shown and the caller must stay. Other drafts are not judged here.
   */
  private _hasBlockedPin(): boolean {
    let blocked = false;
    const accepted: Array<{ slot: number; pin: string }> = [];
    for (const id of Object.keys(this._drafts)) {
      const info = this._draftInfo.get(id);
      if (info?.kind !== "pin" || this._isGenerated(id)) {
        continue;
      }
      const j = this._judge(id, "pin", accepted);
      if (j.act === "duplicate") {
        this._setError(id, j.error);
        blocked = true;
      } else if (j.act === "held") {
        this._hold(id, j.message);
        blocked = true;
      } else if (j.act === "send") {
        const own = this._slotOfPin(id);
        if (own) {
          accepted.push({ slot: own.slot, pin: j.value });
        }
      }
    }
    return blocked;
  }

  /** Validate and send a draft. Called on blur or Enter. */
  private async _commit(entityId: string, kind: string): Promise<void> {
    const state = this._st(entityId);
    const j = this._judge(entityId, kind);
    if (j.act === "skip") {
      return;
    }
    if (j.act === "drop") {
      this._setDraft(entityId);
      return;
    }
    if (j.act === "invalid") {
      this._setError(entityId, j.error);
      return;
    }
    if (j.act === "duplicate") {
      this._clearPinHold(entityId);
      this._setError(entityId, j.error);
      return;
    }
    if (j.act === "held") {
      this._setError(entityId);
      this._hold(entityId, j.message);
      return;
    }
    if (j.act === "same") {
      this._clearPinHold(entityId);
      this._setDraft(entityId);
      this._setError(entityId);
      return;
    }
    this._clearPinHold(entityId);
    this._generated.delete(entityId);
    this._notePinSent(entityId, kind, j.value);
    const slot = this._draftInfo.get(entityId)?.slot ?? this._tabId;
    const gen = this._loadId;
    const [domain, service, data] = j.spec.call(j.value);
    const ok = await this._service(domain, service, entityId, data);
    if (!ok) {
      this._pinSent.delete(entityId);
      this._setDraft(entityId); // restore the real value
      // The user may have switched slots while this was in flight.
      if (gen === this._loadId && this._tabId !== slot) {
        this._noteFailedSlot(slot);
      }
      return;
    }
    // Keep showing the accepted value until the state catches up.
    const timer = setTimeout(() => this._endSettle(entityId), SETTLE_TIMEOUT_MS);
    this._settle.set(entityId, { from: this._st(entityId)?.state, timer });
    if (this._st(entityId)?.state !== state?.state) {
      this._endSettle(entityId);
    }
  }

  /**
   * Send every valid, changed draft that is not already sent or in flight.
   * With refuseInvalid, nothing is sent if any draft is invalid: the errors are
   * shown and false is returned so the caller can stay where it is.
   * Sends are fire-and-forget; _service marks the entity busy synchronously, so
   * a later blur, Enter or second flush cannot send the same value again.
   */
  private _flushDrafts(opts: { refuseInvalid: boolean; alert: boolean }): boolean {
    const sends: Array<{ id: string; kind: string; slot: number; value: string; spec: FieldSpec }> = [];
    const errors: Record<string, string> = {};
    const holds: Record<string, string> = {};
    // PINs accepted earlier in this pass, so two drafts are checked against each other.
    const accepted: Array<{ slot: number; pin: string }> = [];
    for (const id of Object.keys(this._drafts)) {
      const info = this._draftInfo.get(id);
      if (!info) {
        continue;
      }
      if (this._isGenerated(id)) {
        // Never sent without Save: an untouched generated PIN is dropped on leaving.
        this._generated.delete(id);
        this._setDraft(id);
        this._draftInfo.delete(id);
        continue;
      }
      const j = this._judge(id, info.kind, accepted);
      if (j.act === "invalid" || j.act === "duplicate") {
        errors[id] = j.error;
      } else if (j.act === "held") {
        holds[id] = j.message;
      } else if (j.act === "send") {
        sends.push({ id, kind: info.kind, slot: info.slot, value: j.value, spec: j.spec });
        const own = info.kind === "pin" ? this._slotOfPin(id) : undefined;
        if (own) {
          accepted.push({ slot: own.slot, pin: j.value });
        }
      }
    }
    // A duplicate or held PIN is never sent: it keeps the user here, or is dropped.
    if (opts.refuseInvalid && (Object.keys(errors).length || Object.keys(holds).length)) {
      this._errors = { ...this._errors, ...errors };
      for (const [id, message] of Object.entries(holds)) {
        this._hold(id, message);
      }
      return false;
    }
    const gen = this._loadId;
    for (const { id, kind, slot, value, spec } of sends) {
      const [domain, service, data] = spec.call(value);
      this._notePinSent(id, kind, value);
      void this._service(domain, service, id, data).then((ok) => {
        if (!ok) {
          this._pinSent.delete(id);
        }
        if (!ok && opts.alert && gen === this._loadId && this._tabId !== slot) {
          this._noteFailedSlot(slot);
        }
      });
    }
    return true;
  }

  private _noteFailedSlot(slot: number): void {
    if (!this._failedSlots.includes(slot)) {
      this._failedSlots = [...this._failedSlots, slot].sort((a, b) => a - b);
    }
  }

  private async _pressReset(entityId: string | undefined, which: "slot" | "lock"): Promise<void> {
    if (!entityId || this._busy[entityId]) {
      return; // no press, or one is already in flight (a double click)
    }
    if (which === "lock") {
      // Typed values must not be written after the reset and bring old data back.
      // (A draft already sent was sent by its blur, before this click, so the
      // reset that follows clears it.) Settle holds are dropped too.
      this._discardDrafts();
      if (await this._service("button", "press", entityId)) {
        this._confirmLockReset = false;
        this._resetAck = false;
      }
      return; // on failure the panel stays open with the field error
    }
    await this._service("button", "press", entityId);
    this._confirmReset = false;
  }

  private _discardDrafts(): void {
    for (const { timer } of this._settle.values()) {
      clearTimeout(timer);
    }
    this._settle.clear();
    this._drafts = {};
    this._draftInfo.clear();
    this._generated.clear();
    this._clearPinHolds();
    this._pinSent.clear();
    this._errors = {};
  }

  private async _openLockReset(): Promise<void> {
    this._resetAck = false;
    this._confirmLockReset = true;
    await this.updateComplete;
    const panel = this.renderRoot.querySelector<HTMLElement>(".reset-panel");
    panel?.scrollIntoView?.({ block: "nearest" });
    this.renderRoot.querySelector<HTMLElement>("#reset-cancel")?.focus();
  }

  private async _cancelLockReset(): Promise<void> {
    if (this._resetBusy()) {
      return;
    }
    this._confirmLockReset = false;
    this._resetAck = false;
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>("#reset-open")?.focus();
  }

  private _resetBusy(): boolean {
    const id = this._lock?.resetLock;
    return !!id && !!this._busy[id];
  }

  /**
   * Go to a tab ("settings" or a slot number). Returns false when it stayed:
   * an invalid draft keeps the user where it is with its error shown, and
   * unsaved configuration asks what to do first.
   */
  private _selectTab(target: "settings" | number, force = false): boolean {
    const leavingSettings = this._onSettings;
    const same = target === "settings" ? leavingSettings : !leavingSettings && target === this._selected;
    if (same) {
      return true;
    }
    // Valid edits are sent to their own entities first; an invalid one keeps
    // the user here with its inline error rather than being silently dropped.
    if (!this._flushDrafts({ refuseInvalid: true, alert: true })) {
      return false;
    }
    if (leavingSettings && !force) {
      if (this._flow.saving) {
        return false;
      }
      if (this._flow.dirty) {
        this._leaveDone?.(false);
        this._leaveDone = undefined;
        this._leaveTarget = target;
        void this._focusLeavePrompt();
        return false;
      }
    }
    // Nothing in progress may follow the user into another tab.
    this._closeLeave(false);
    if (leavingSettings) {
      this._flow.abandon();
    }
    this._view = target === "settings" ? "settings" : "slot";
    if (target !== "settings") {
      this._selected = target;
    }
    this._failedSlots = this._failedSlots.filter((n) => n !== (target === "settings" ? SETTINGS_TAB : target));
    this._drafts = {};
    this._draftInfo.clear();
    this._generated.clear();
    this._clearPinHolds();
    this._errors = {};
    this._confirmReset = false;
    this._confirmLockReset = false;
    for (const { timer } of this._settle.values()) {
      clearTimeout(timer);
    }
    this._settle.clear();
    this._remask();
    return true;
  }

  private async _focusLeavePrompt(): Promise<void> {
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>(".leave button")?.focus();
  }

  /**
   * For a host (the panel's lock picker) that is about to remove this card:
   * resolves true when it may go. With unsaved configuration edits the same
   * Save / Discard / Stay prompt is shown; Stay or a failed save resolves false.
   */
  public requestLeave(): Promise<boolean> {
    // A held or duplicate PIN would be dropped silently: stay with the message shown.
    if (this._hasBlockedPin()) {
      void this._focusInvalid();
      return Promise.resolve(false);
    }
    if (!this._onSettings || this._flow.saving) {
      return Promise.resolve(!this._flow.saving);
    }
    if (!this._flow.dirty) {
      return Promise.resolve(true);
    }
    this._leaveDone?.(false);
    this._leaveTarget = "exit";
    void this._focusLeavePrompt();
    return new Promise((resolve) => {
      this._leaveDone = resolve;
    });
  }

  private _closeLeave(ok: boolean): void {
    const done = this._leaveDone;
    this._leaveDone = undefined;
    this._leaveTarget = undefined;
    done?.(ok);
  }

  /** Answer the "unsaved configuration" prompt. */
  private async _answerLeave(answer: "save" | "discard" | "stay"): Promise<void> {
    const target = this._leaveTarget;
    if (target === undefined) {
      return;
    }
    if (answer === "stay") {
      this._closeLeave(false);
      return;
    }
    if (answer === "save" && !(await this._saveConfig())) {
      if (target === "exit") {
        this._closeLeave(false); // the form shows why; the host stays put
      }
      return; // tab switch: stay; the form shows why
    }
    if (this._leaveTarget !== target) {
      return;
    }
    if (target === "exit") {
      this._closeLeave(true);
    } else {
      this._selectTab(target, true);
    }
  }

  /** Save the Configuration form; on success announce it and reload the lock. */
  private async _saveConfig(): Promise<boolean> {
    const result = await this._flow.save();
    if (result !== "saved") {
      if (result === "invalid") {
        await this.updateComplete;
        this.renderRoot
          .querySelector<HTMLElement>('.cfg [aria-invalid="true"]')
          ?.focus();
      }
      return false;
    }
    const entryId = this._meta?.config_entry_id;
    // Names live in the config entry, so a panel's lock list can refresh right away.
    this.dispatchEvent(
      new CustomEvent(CONFIG_CHANGED_EVENT, {
        bubbles: true,
        composed: true,
        detail: { config_entry_id: entryId },
      }),
    );
    void this._refreshAfterSave();
    return true;
  }

  private async _focusInvalid(): Promise<void> {
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>('.input[aria-invalid="true"], .input[data-held]')?.focus();
  }

  private async _onTabKey(ev: KeyboardEvent): Promise<void> {
    // Settings comes first, then the code slots.
    const tabs: Array<"settings" | number> = ["settings", ...(this._lock?.slots.keys() ?? [])];
    const i = this._onSettings ? 0 : tabs.indexOf(this._selected);
    let next = i;
    switch (ev.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = (i + 1) % tabs.length;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = (i - 1 + tabs.length) % tabs.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    ev.preventDefault();
    if (!this._selectTab(tabs[next])) {
      // Refused: an invalid draft keeps its own focus below, and an unsaved
      // configuration prompt has already taken focus. Don't steal it back.
      return;
    }
    await this.updateComplete;
    this.renderRoot
      .querySelector<HTMLElement>('[role="tab"][tabindex="0"]')
      ?.focus();
  }

  /* ------------------------- child lock content ------------------------- */

  private async _ensureChild(slot: number): Promise<void> {
    if (
      this._childEls.has(slot) ||
      this._childLoading.has(slot) ||
      this._childErrors.has(slot) ||
      !this.hass ||
      !this._meta
    ) {
      return;
    }
    const id = this._loadId;
    this._childLoading.add(slot);
    try {
      const section = await this.hass.callWS<object>({
        type: `${DOMAIN}/get_section_config`,
        config_entry_id: this._meta.config_entry_id,
        slot_num: slot,
      });
      const win = window as unknown as { loadCardHelpers?: () => Promise<LovelaceCardHelpers> };
      if (!win.loadCardHelpers) {
        throw new Error("Home Assistant card helpers are not available");
      }
      const helpers = await win.loadCardHelpers();
      const el = await helpers.createCardElement(section);
      if (id !== this._loadId) {
        return;
      }
      (el as HTMLElement & { hass?: HomeAssistant }).hass = this.hass;
      this._childEls.set(slot, el);
    } catch (err) {
      if (id === this._loadId) {
        this._childErrors.set(
          slot,
          errorMessage(err) || "Could not load this slot.",
        );
      }
    } finally {
      if (id === this._loadId) {
        this._childLoading.delete(slot);
        this._childVersion++;
      }
    }
  }

  private _retryChild(slot: number): void {
    this._childErrors.delete(slot);
    this._childVersion++;
  }

  /* ------------------------------ render ------------------------------ */

  protected render() {
    if (!this._config) {
      return nothing;
    }
    return html`<ha-card>
      <div class="card">${this._renderBody()}</div>
    </ha-card>`;
  }

  private _renderBody() {
    if (!this.hass || this._status === "idle" || this._status === "loading") {
      return html`<div class="note" role="status">Loading lock…</div>`;
    }
    if (this._status === "error" || !this._lock || !this._meta) {
      return html`<div class="alert" role="alert">
        <div>Couldn't load this lock: ${this._loadError}</div>
        <button class="btn" type="button" @click=${() => this._retry()}>Retry</button>
      </div>`;
    }
    const lock = this._lock;
    const title = this._config?.title ?? this._meta.title;
    const slot = lock.slots.get(this._selected) ?? [...lock.slots.values()][0];
    const offline = lockOffline(lock, this._states);
    return html`
      <h2 class="title">${title}</h2>
      ${offline
        ? html`<div class="alert" role="alert">
            This lock is offline. Changes can't be made until it reconnects.
          </div>`
        : nothing}
      ${this._failedSlots.length
        ? html`<div class="alert" role="alert">
            <div>${this._failedText()}</div>
            <button class="btn" type="button" @click=${() => (this._failedSlots = [])}>
              Dismiss
            </button>
          </div>`
        : nothing}
      ${this._refreshError
        ? html`<div class="alert" role="alert">
            <div>${this._refreshError}</div>
            <button class="btn" type="button" @click=${() => void this._refreshAfterSave()}>
              Retry
            </button>
          </div>`
        : nothing}
      ${this._renderTabs(lock)}
      ${this._onSettings
        ? html`<div
            class="panel"
            role="tabpanel"
            id="panel"
            aria-labelledby="tab-settings"
            tabindex="0"
          >
            ${keyed("settings", this._renderSettings(lock, title))}
          </div>`
        : slot
          ? html`<div
              class="panel"
              role="tabpanel"
              id="panel"
              aria-labelledby="tab-${slot.slot}"
              tabindex="0"
            >
              ${keyed(slot.slot, lock.isChild ? this._renderChild(slot) : this._renderSlot(slot))}
            </div>`
          : nothing}
    `;
  }

  private _failedText(): string {
    const slots = this._failedSlots.filter((n) => n !== SETTINGS_TAB);
    const parts: string[] = [];
    if (this._failedSlots.includes(SETTINGS_TAB)) {
      parts.push("Settings");
    }
    if (slots.length) {
      parts.push(`${slots.length === 1 ? "slot" : "slots"} ${slots.join(", ")}`);
    }
    return `Couldn't save your change to ${parts.join(" and ")}. Open ${
      this._failedSlots.length === 1 ? "it" : "them"
    } to check and try again.`;
  }

  private _renderTabs(lock: LockEntities) {
    const onSettings = this._onSettings;
    return html`<div class="tabs" role="tablist" aria-label="Settings and code slots" @keydown=${this._onTabKey}>
      <button
        type="button"
        role="tab"
        id="tab-settings"
        class="tab settings-tab ${onSettings ? "selected" : ""}"
        aria-selected=${onSettings ? "true" : "false"}
        aria-controls="panel"
        tabindex=${onSettings ? "0" : "-1"}
        @click=${() => {
          if (!this._selectTab("settings")) {
            void this._focusInvalid();
          }
        }}
      >
        ${gearIcon()}
        <span class="tab-label">Settings</span>
      </button>
      ${[...lock.slots.values()].map((s) => {
        const label = tabLabel(s, this._states);
        const enabled = isOn(this._st(s.enabled));
        const hasName = label !== String(s.slot);
        const hasPin = !!valueOf(this._st(s.pin));
        const cue = enabled ? "on" : hasName || hasPin ? "off" : "empty";
        const cueText = enabled ? "enabled" : cue === "off" ? "disabled" : "empty";
        const selected = !onSettings && s.slot === this._selected;
        return html`<button
          type="button"
          role="tab"
          id="tab-${s.slot}"
          class="tab ${selected ? "selected" : ""}"
          aria-selected=${selected ? "true" : "false"}
          aria-controls="panel"
          aria-label="${label}, slot ${s.slot}, ${cueText}"
          tabindex=${selected ? "0" : "-1"}
          @click=${() => {
            if (!this._selectTab(s.slot)) {
              void this._focusInvalid();
            }
          }}
        >
          <span class="dot ${cue}" aria-hidden="true"></span>
          <span class="tab-label">${label}</span>
        </button>`;
      })}
    </div>`;
  }

  private _renderChild(slot: SlotEntities) {
    const err = this._childErrors.get(slot.slot);
    if (err) {
      return html`<div class="alert" role="alert">
        <div>Couldn't load this slot: ${err}</div>
        <button class="btn" type="button" @click=${() => this._retryChild(slot.slot)}>
          Retry
        </button>
      </div>`;
    }
    const el = this._childEls.get(slot.slot);
    return el ? html`${el}` : html`<div class="note" role="status">Loading slot…</div>`;
  }

  private _fieldError(...ids: (string | undefined)[]) {
    for (const id of ids) {
      const msg = id ? this._errors[id] : undefined;
      if (msg) {
        return html`<div class="err" role="alert">${msg}</div>`;
      }
    }
    return nothing;
  }

  /** The row under the field while a generated PIN waits for Save or Discard. */
  private _renderGenerated(slot: SlotEntities) {
    const id = slot.pin;
    if (!id || !this._isGenerated(id) || this._errors[id] || this._held[id]) {
      return nothing;
    }
    if (this._busy[id] || this._settle.has(id)) {
      return nothing;
    }
    return html`<div class="gen" role="status">
      <span class="gen-text">New PIN, not saved yet.</span>
      <span class="hold-actions">
        <button type="button" class="btn" @click=${() => void this._commit(id, "pin")}>Save</button>
        <button type="button" class="btn" @click=${() => this._discardPin(id)}>Discard</button>
      </span>
    </div>`;
  }

  /** "Not saved yet" while a typed value is unsent, "Saving…" while it is on its way. */
  private _saveState(id: string | undefined) {
    if (!id || this._errors[id] || this._held[id]) {
      return nothing;
    }
    if (this._isGenerated(id) && !this._busy[id] && !this._settle.has(id)) {
      return nothing; // the generated-PIN row says it
    }
    if (this._busy[id] || this._settle.has(id)) {
      return html`<div class="pending" role="status">Saving…</div>`;
    }
    const draft = this._drafts[id];
    const kind = this._draftInfo.get(id)?.kind;
    const state = this._st(id);
    if (draft === undefined || !kind || !state) {
      return nothing;
    }
    const r = FIELD_SPECS[kind].validate(draft, state, this._tz);
    if (r.ok && FIELD_SPECS[kind].same(r.value, state)) {
      return nothing;
    }
    return html`<div class="pending" role="status">Not saved yet</div>`;
  }

  private _switch(label: string, id: string | undefined, opts: { compact?: boolean } = {}) {
    const s = this._st(id);
    const on = isOn(s);
    const disabled = !this._writable(id);
    const track = html`<span class="track ${on ? "on" : ""}" aria-hidden="true"
      ><span class="thumb"></span
    ></span>`;
    if (opts.compact) {
      return html`<button
        type="button"
        role="switch"
        class="sw"
        aria-checked=${on ? "true" : "false"}
        aria-label=${label}
        ?disabled=${disabled}
        @click=${() => this._toggle(id)}
      >
        ${track}
      </button>`;
    }
    return html`<button
      type="button"
      role="switch"
      class="sw row-sw"
      aria-checked=${on ? "true" : "false"}
      ?disabled=${disabled}
      @click=${() => this._toggle(id)}
    >
      <span class="sw-label">${label}</span>${track}
    </button>`;
  }

  private _input(
    id: string | undefined,
    kind: string,
    label: string,
    attrs: { type: string; value: string; masked?: boolean },
  ) {
    if (!id) {
      return nothing;
    }
    const draft = this._drafts[id];
    const shown = draft !== undefined ? draft : attrs.value;
    const invalid = !!this._errors[id];
    return html`<input
      class="input"
      type=${attrs.type}
      aria-label=${label}
      aria-invalid=${invalid ? "true" : "false"}
      data-held=${this._held[id] ? "true" : nothing}
      autocomplete=${attrs.masked ? "new-password" : "off"}
      .value=${live(shown)}
      ?disabled=${!this._writable(id)}
      @input=${(e: Event) => this._onInput(id, kind, e)}
      @blur=${() => {
        // A generated PIN waits for Save or Discard; blurring alone must not send it.
        if (!this._isGenerated(id)) {
          void this._commit(id, kind);
        }
      }}
      @keydown=${(e: KeyboardEvent) => this._onKey(id, kind, e)}
    />`;
  }

  /** The same-keys warning with its two choices. The message never contains PIN text. */
  private _renderPinHold(slot: SlotEntities) {
    const id = slot.pin;
    const message = id ? this._held[id] : undefined;
    if (!id || !message) {
      return nothing;
    }
    return html`<div
      class="warn hold"
      role="status"
      @keydown=${(e: KeyboardEvent) => {
        if (e.key === "Escape") {
          this._discardPin(id);
        }
      }}
    >
      <div>⚠ ${message}</div>
      <div class="hold-actions">
        <button type="button" class="btn" @click=${() => this._saveAnyway(id)}>Save anyway</button>
        <button type="button" class="btn" @click=${() => this._discardPin(id)}>Discard</button>
      </div>
    </div>`;
  }

  /** The saved PIN clashes with another slot (shown when no draft message is). */
  private _renderSavedClash(slot: SlotEntities) {
    const id = slot.pin;
    if (!id || this._errors[id] || this._held[id]) {
      return nothing;
    }
    const { exact, sameKeys } = pinClashes(
      this._effectivePin(slot),
      slot.slot,
      this._otherPins(slot.slot),
    );
    return html`${exact.length
      ? this._warn(`Same PIN as ${this._refList(exact, true)}. Change one of them.`)
      : nothing}${sameKeys.length
      ? this._warn(
          `Uses the same keys as ${this._refList(sameKeys, true)}, so a keypad with two digits on each key can't tell them apart.`,
        )
      : nothing}`;
  }

  private _renderSlot(slot: SlotEntities) {
    const vis = limitVisibility(slot, this._config ?? ({} as KeymasterLockCardConfig));
    const hidden = hiddenActiveLimits(
      slot,
      this._config ?? ({} as KeymasterLockCardConfig),
      this._states,
    );
    const active = this._st(slot.active);
    const lastUsed = this._st(slot.lastUsed);
    const pinState = this._st(slot.pin);
    const pinHidden = pinState?.attributes?.mode === "password";
    const canReveal = !pinHidden || this._isAdmin;
    const pinValue = valueOf(pinState);
    const nameValue = valueOf(this._st(slot.name));
    return html`
      <div class="section">
        <div class="fields">
          <div class="field">
            <label class="lbl">Name</label>
            ${this._input(slot.name, "name", "Name", { type: "text", value: nameValue })}
            ${this._saveState(slot.name)}${this._fieldError(slot.name)}
          </div>
          <div class="field">
            <label class="lbl">PIN</label>
            <div class="pin">
              ${this._input(slot.pin, "pin", "PIN", {
                type: this._revealed ? "text" : "password",
                value: pinValue,
                masked: true,
              })}
              ${slot.pin && canReveal
                ? html`<button
                    type="button"
                    class="icon-btn"
                    aria-label=${this._revealed ? "Hide PIN" : "Show PIN"}
                    aria-pressed=${this._revealed ? "true" : "false"}
                    title=${this._revealed ? "Hide PIN" : "Show PIN"}
                    ?disabled=${!isUsable(pinState)}
                    @click=${() => this._toggleReveal(pinState)}
                  >
                    ${eyeIcon(this._revealed)}
                  </button>
                  <button
                    type="button"
                    class="icon-btn"
                    aria-label="Generate PIN"
                    title="Generate PIN"
                    ?disabled=${!this._writable(slot.pin) || this._settle.has(slot.pin)}
                    @click=${() => this._generatePin(slot)}
                  >
                    ${diceIcon()}
                  </button>`
                : nothing}
            </div>
            <div class="hint">Digits only, at least 4. Leave empty to clear the code.</div>
            ${this._renderGenerated(slot)}${this._saveState(slot.pin)}${this._fieldError(slot.pin)}${this._renderPinHold(slot)}${this._renderSavedClash(slot)}
          </div>
        </div>
        <div class="switches">
          ${slot.enabled ? this._switch("Enabled", slot.enabled) : nothing}
          ${slot.notifications ? this._switch("Notifications", slot.notifications) : nothing}
        </div>
        ${this._fieldError(slot.enabled, slot.notifications)}
        <dl class="facts">
          <div><dt>Active now</dt><dd>${activeText(active)}</dd></div>
          <div><dt>Last used</dt><dd>${lastUsedText(lastUsed, this._tz, this.hass?.locale?.language)}</dd></div>
          <div><dt>Sync</dt><dd title=${this._syncTitle(slot)}>${this._syncText(slot)}</dd></div>
        </dl>
      </div>
      ${vis.uses || vis.dateRange || vis.weekly || hidden.length
        ? html`<div class="section">
            ${vis.uses || vis.dateRange || vis.weekly
              ? html`<h3 class="h3">Limits</h3>`
              : nothing}
            ${hidden.length
              ? html`<div class="warn" role="note">
                  ⚠ Active but hidden on this card: ${hidden.join(", ")}. They still restrict
                  when this code works.
                </div>`
              : nothing}
            ${vis.uses ? this._renderUses(slot) : nothing}
            ${vis.dateRange ? this._renderDateRange(slot) : nothing}
            ${vis.weekly ? this._renderWeekly(slot) : nothing}
          </div>`
        : nothing}
      ${slot.reset ? this._renderReset(slot) : nothing}
    `;
  }

  /* ------------------------------- Settings -------------------------------- */

  private _renderSettings(lock: LockEntities, title: string) {
    const tiles = statusTiles(lock, this._badges, this._states, this._tz, this.hass?.locale?.language);
    const autolockOn = isOn(this._st(lock.autolockEnabled));
    const showAutolock = !!lock.autolockEnabled && !!this._st(lock.autolockEnabled);
    const warning = this._isAdmin
      ? notifyWarning(notifyScript(this._flow.known), this._states)
      : undefined;
    const hasNotif = !!(lock.lockNotifications || lock.doorNotifications);
    return html`
      ${this._leaveTarget !== undefined ? this._renderLeave() : nothing}
      ${tiles.length
        ? html`<div class="section">
            <h3 class="h3">Status</h3>
            <dl class="tiles">
              ${tiles.map(
                (t) =>
                  html`<div class="tile"><dt>${t.label}</dt><dd>${t.value}</dd></div>`,
              )}
            </dl>
          </div>`
        : nothing}
      ${showAutolock
        ? html`<div class="section">
            <h3 class="h3">Auto lock</h3>
            ${this._switch("Lock automatically", lock.autolockEnabled)}
            ${this._fieldError(lock.autolockEnabled)}
            ${autolockOn
              ? html`<div class="fields">
                  ${this._minutesField("Daytime delay (minutes)", lock.autolockDay)}
                  ${this._minutesField("Night delay (minutes)", lock.autolockNight)}
                </div>
                ${lock.retryLock && this._st(lock.retryLock)
                  ? html`${this._switch("Retry if the door was open", lock.retryLock)}${this._fieldError(
                      lock.retryLock,
                    )}`
                  : nothing}`
              : nothing}
          </div>`
        : nothing}
      ${hasNotif
        ? html`<div class="section">
            <h3 class="h3">Notifications</h3>
            <div class="switches">
              ${lock.lockNotifications && this._st(lock.lockNotifications)
                ? this._switch("Lock and unlock", lock.lockNotifications)
                : nothing}
              ${lock.doorNotifications && this._st(lock.doorNotifications)
                ? this._switch("Door open and close", lock.doorNotifications)
                : nothing}
            </div>
            ${this._fieldError(lock.lockNotifications, lock.doorNotifications)}
            ${this._warn(warning)}
          </div>`
        : warning
          ? html`<div class="section">${this._warn(warning)}</div>`
          : nothing}
      ${this._renderSlotTable(lock)}
      ${this._isAdmin ? this._renderConfiguration() : nothing}
      ${lock.resetLock ? this._renderLockReset(lock, title) : nothing}
    `;
  }

  private _minutesField(label: string, id: string | undefined) {
    const st = id ? this._st(id) : undefined;
    if (!id || !st) {
      return nothing;
    }
    // A state that isn't a number (unknown, unavailable) shows blank, not "0".
    const raw = st.state.trim();
    const n = raw === "" ? NaN : Number(raw);
    const attr = (k: string, fallback: number) => {
      const v = Number(st.attributes?.[k]);
      return Number.isFinite(v) ? v : fallback;
    };
    return html`<div class="field">
      <label class="lbl">${label}</label>
      ${this._input(id, "minutes", label, {
        type: "number",
        value: Number.isFinite(n) ? String(n) : "",
      })}
      <div class="hint">Whole minutes, ${attr("min", 1)} to ${attr("max", 1440)}.</div>
      ${this._saveState(id)}${this._fieldError(id)}
    </div>`;
  }

  /** Short, text-based marker for a slot whose PIN clashes with another. */
  private _tableClash(s: SlotEntities) {
    const { exact, sameKeys } = pinClashes(this._effectivePin(s), s.slot, this._otherPins(s.slot));
    const nums = (list: number[]) => list.join(", ");
    return html`${exact.length
      ? html`<div class="clash">⚠ Same PIN as slot ${nums(exact)}</div>`
      : nothing}${sameKeys.length
      ? html`<div class="clash">⚠ Same keys as slot ${nums(sameKeys)}</div>`
      : nothing}`;
  }

  private _renderSlotTable(lock: LockEntities) {
    const locale = this.hass?.locale?.language;
    const slots = [...lock.slots.values()];
    return html`<div class="section">
      <h3 class="h3">All code slots</h3>
      ${slots.length
        ? html`<table class="slots">
            <thead>
              <tr>
                <th scope="col">Slot</th>
                <th scope="col">Active</th>
                <th scope="col">Sync</th>
                <th scope="col">Last used</th>
              </tr>
            </thead>
            <tbody>
              ${slots.map((s) => {
                const label = tabLabel(s, this._states);
                return html`<tr>
                  <th scope="row">
                    <button
                      type="button"
                      class="link slot-link"
                      @click=${() => {
                        if (!this._selectTab(s.slot)) {
                          void this._focusInvalid();
                        }
                      }}
                    >
                      ${label === String(s.slot) ? `Slot ${s.slot}` : `${s.slot} ${label}`}
                    </button>
                    ${this._tableClash(s)}
                  </th>
                  <td data-label="Active">${activeText(this._st(s.active))}</td>
                  <td data-label="Sync" title=${this._syncTitle(s)}>${this._syncText(s)}</td>
                  <td data-label="Last used">
                    ${lastUsedText(this._st(s.lastUsed), this._tz, locale)}
                  </td>
                </tr>`;
              })}
            </tbody>
          </table>`
        : html`<div class="note">This lock has no code slots.</div>`}
    </div>`;
  }

  private _renderLeave() {
    return html`<div class="alert leave" role="alertdialog" aria-label="Unsaved configuration">
      <span>You have configuration changes that aren't saved.</span>
      <button type="button" class="btn" @click=${() => void this._answerLeave("save")}>
        Save
      </button>
      <button type="button" class="btn" @click=${() => void this._answerLeave("discard")}>
        Discard
      </button>
      <button type="button" class="btn" @click=${() => void this._answerLeave("stay")}>
        Stay
      </button>
    </div>`;
  }

  private _renderConfiguration() {
    const f = this._flow;
    const problems = f.problems();
    const disabled = f.saving;
    return html`<details
      class="section cfg"
      ?open=${this._cfgOpen}
      @toggle=${(e: Event) => (this._cfgOpen = (e.target as HTMLDetailsElement).open)}
    >
      <summary class="h3">Configuration</summary>
      ${f.phase === "error"
        ? html`<div class="alert" role="alert">
            <div>
              ${f.loadError || "Couldn't load the configuration."} You can also use
              <a href="/config/integrations/integration/keymaster">the Keymaster integration page</a>.
            </div>
            <button class="btn" type="button" @click=${() => f.retry()}>Retry</button>
          </div>`
        : f.phase !== "ready"
          ? html`<div class="note" role="status">Loading configuration…</div>`
          : html`<div class="fields">
                ${f.fields.map((field) =>
                  renderConfigField(field, f.values, problems[field.name], disabled, (n, v) =>
                    f.setValue(n, v),
                  ),
                )}
              </div>
              ${renderUnsupportedNote(f.fields)}
              ${f.formError ? html`<div class="err" role="alert">${f.formError}</div>` : nothing}
              <div class="cfg-actions">
                <button
                  type="button"
                  class="btn primary"
                  ?disabled=${disabled || !f.dirty}
                  @click=${() => void this._saveConfig()}
                >
                  Save configuration
                </button>
                ${f.saving
                  ? html`<span class="pending" role="status">Saving…</span>`
                  : f.dirty
                    ? html`<span class="pending" role="status">Not saved yet</span>`
                    : f.saved
                      ? html`<span class="pending" role="status">Saved</span>`
                      : nothing}
              </div>
              <div class="hint">Saving reloads this lock, which can take a few seconds.</div>`}
    </details>`;
  }

  private _renderLockReset(lock: LockEntities, title: string) {
    const writable = this._writable(lock.resetLock);
    const busy = this._resetBusy();
    const count = lock.slots.size;
    const names = [...lock.slots.values()]
      .map((sl) => valueOf(this._st(sl.name)).trim())
      .filter((n) => n !== "");
    const hasDoor = !!(lock.doorNotifications && this._st(lock.doorNotifications));
    return html`<div class="section reset">
      ${this._confirmLockReset
        ? html`<div
            class="reset-panel"
            role="alertdialog"
            aria-labelledby="reset-title"
            aria-describedby="reset-body"
            @keydown=${(e: KeyboardEvent) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                void this._cancelLockReset();
              }
            }}
          >
            <h3 class="reset-title" id="reset-title">
              <span aria-hidden="true">⚠</span> Reset ${title}?
            </h3>
            <div id="reset-body">
              <p>This can't be undone.</p>
              <ul>
                <li>
                  ${count === 1
                    ? "The code slot is cleared: name, PIN, schedule and limits."
                    : `All ${count} code slots are cleared: names, PINs, schedules and limits.`}
                </li>
                <li>PINs are removed from the lock itself, so those codes stop opening the door.</li>
                <li>Auto lock, its delays and retry are turned off or cleared.</li>
                <li>
                  ${hasDoor
                    ? "Lock and door notifications are turned off."
                    : "Lock notifications are turned off."}
                </li>
                <li>Locks that use this one as their parent lose the shared codes too.</li>
              </ul>
              ${names.length ? html`<p class="in-use">In use now: ${names.join(", ")}</p>` : nothing}
              <p>The lock's configuration is kept.</p>
            </div>
            <label class="ack">
              <input
                type="checkbox"
                .checked=${live(this._resetAck)}
                ?disabled=${busy}
                @change=${(e: Event) => (this._resetAck = (e.target as HTMLInputElement).checked)}
              />
              <span>I understand this clears every code on this lock</span>
            </label>
            <div class="reset-actions">
              <button
                type="button"
                class="btn danger"
                ?disabled=${!writable || !this._resetAck || busy}
                @click=${() => void this._pressReset(lock.resetLock, "lock")}
              >
                Reset lock
              </button>
              <button
                type="button"
                class="btn"
                id="reset-cancel"
                ?disabled=${busy}
                @click=${() => void this._cancelLockReset()}
              >
                Cancel
              </button>
            </div>
          </div>`
        : html`<button
            type="button"
            id="reset-open"
            class="btn danger-outline"
            ?disabled=${!writable}
            @click=${() => void this._openLockReset()}
          >
            Reset lock
          </button>`}
      ${this._fieldError(lock.resetLock)}
    </div>`;
  }

  private _warn(text: string | undefined) {
    return text ? html`<div class="warn" role="note">⚠ ${text}</div>` : nothing;
  }

  private _renderUses(slot: SlotEntities) {
    const on = isOn(this._st(slot.countEnabled));
    const count = this._st(slot.count);
    const n = valueOf(count);
    return html`<div class="limit">
      ${this._switch("Number of uses", slot.countEnabled)}
      ${this._fieldError(slot.countEnabled)}
      ${on
        ? html`<div class="limit-body">
            <label class="lbl">Uses remaining</label>
            ${this._input(slot.count, "count", "Uses remaining", {
              type: "number",
              value: n === "" ? "" : String(Number(n)),
            })}
            ${this._saveState(slot.count)}${this._fieldError(slot.count)}
            ${this._warn(usesIssue(this._st(slot.countEnabled), count))}
          </div>`
        : nothing}
    </div>`;
  }

  private _renderDateRange(slot: SlotEntities) {
    const on = isOn(this._st(slot.dateEnabled));
    const start = this._st(slot.dateStart);
    const end = this._st(slot.dateEnd);
    return html`<div class="limit">
      ${this._switch("Date range", slot.dateEnabled)}
      ${this._fieldError(slot.dateEnabled)}
      ${on
        ? html`<div class="limit-body two">
            <div class="field">
              <label class="lbl">Starts</label>
              ${this._input(slot.dateStart, "datetime", "Starts", {
                type: "datetime-local",
                value: isoToZonedLocal(valueOf(start), this._tz),
              })}
              ${this._saveState(slot.dateStart)}${this._fieldError(slot.dateStart)}
            </div>
            <div class="field">
              <label class="lbl">Ends</label>
              ${this._input(slot.dateEnd, "datetime", "Ends", {
                type: "datetime-local",
                value: isoToZonedLocal(valueOf(end), this._tz),
              })}
              ${this._saveState(slot.dateEnd)}${this._fieldError(slot.dateEnd)}
            </div>
            <div class="hint wide">Times are in ${this._tz}.</div>
            <div class="wide">
              ${this._warn(dateRangeIssue(this._st(slot.dateEnabled), start, end))}
            </div>
          </div>`
        : nothing}
    </div>`;
  }

  private _renderWeekly(slot: SlotEntities) {
    const on = isOn(this._st(slot.weekEnabled));
    return html`<div class="limit">
      ${this._switch("Weekly schedule", slot.weekEnabled)}
      ${this._fieldError(slot.weekEnabled)}
      ${on
        ? html`<div class="limit-body" role="list" aria-label="Weekly schedule">
            <div class="day head" aria-hidden="true">
              <span>Day</span><span>Allowed</span><span>Hours</span>
            </div>
            ${slot.days.map((d, i) => this._renderDay(slot, i))}
            ${noDaysAllowed(slot.days, this._states)
              ? this._warn("No days are allowed, so this code will never work.")
              : nothing}
          </div>`
        : nothing}
    </div>`;
  }

  private _renderDay(slot: SlotEntities, i: number) {
    const day = slot.days[i];
    if (!day.allowed) {
      return nothing;
    }
    const name = DAY_NAMES[i];
    const allowed = isOn(this._st(day.allowed));
    const limited = !!day.limitByTime && isOn(this._st(day.limitByTime));
    const issue = dayHoursIssue(day, this._states);
    const startS = this._st(day.start);
    const endS = this._st(day.end);
    let hours;
    let off = false;
    if (!allowed) {
      hours = html`<span class="muted">–</span>`;
      off = true;
    } else if (!limited) {
      hours = html`<span>All day</span>${day.limitByTime
        ? html`<button
            type="button"
            class="link"
            ?disabled=${!this._writable(day.limitByTime)}
            @click=${() => this._setSwitch(day.limitByTime, true)}
          >
            Limit hours
          </button>`
        : nothing}`;
    } else {
      const exclude =
        !!day.includeExclude && this._st(day.includeExclude)?.state === "off";
      hours = html`<div class="hours-edit">
        <div class="time-pair">
          ${this._input(day.start, "time", `${name} start time`, {
            type: "time",
            value: timeForInput(startS),
          })}
          <span aria-hidden="true">to</span>
          ${this._input(day.end, "time", `${name} end time`, {
            type: "time",
            value: timeForInput(endS),
          })}
        </div>
        ${day.includeExclude
          ? html`<select
              class="input"
              aria-label="${name}: how the hours apply"
              .value=${live(exclude ? "exclude" : "include")}
              ?disabled=${!this._writable(day.includeExclude)}
              @change=${(e: Event) =>
                this._setSwitch(
                  day.includeExclude,
                  (e.target as HTMLSelectElement).value === "include",
                )}
            >
              <option value="include">Only during these hours</option>
              <option value="exclude">Except during these hours</option>
            </select>`
          : nothing}
        <button
          type="button"
          class="link"
          ?disabled=${!this._writable(day.limitByTime)}
          @click=${() => this._setSwitch(day.limitByTime, false)}
        >
          All day
        </button>
      </div>`;
    }
    return html`<div class="day" role="listitem">
      <span class="day-name" title=${name}>${name.slice(0, 3)}</span>
      <span>${this._switch(`${name} allowed`, day.allowed, { compact: true })}</span>
      <div class="hours ${off ? "off" : ""}">${hours}</div>
      <div class="day-msg">
        ${this._saveState(day.start)}${this._saveState(day.end)}
        ${this._fieldError(day.allowed, day.limitByTime, day.includeExclude, day.start, day.end)}
        ${this._warn(issue)}
      </div>
    </div>`;
  }

  private _renderReset(slot: SlotEntities) {
    const disabled = !this._writable(slot.reset);
    return html`<div class="section reset">
      ${this._confirmReset
        ? html`<div class="confirm" role="alertdialog" aria-label="Confirm reset">
            <span>Reset slot ${slot.slot}? This clears its name, PIN and limits.</span>
            <button
              type="button"
              class="btn danger"
              ?disabled=${disabled}
              @click=${() => void this._pressReset(slot.reset, "slot")}
            >
              Yes, reset
            </button>
            <button type="button" class="btn" @click=${() => (this._confirmReset = false)}>
              Cancel
            </button>
          </div>`
        : html`<button
            type="button"
            class="btn danger-outline"
            ?disabled=${disabled}
            @click=${() => (this._confirmReset = true)}
          >
            Reset slot
          </button>`}
      ${this._fieldError(slot.reset)}
    </div>`;
  }

  static styles = css`
    :host {
      display: block;
      container-type: inline-size;
    }
    ha-card:not(:defined) {
      display: block;
      background: var(--ha-card-background, var(--card-background-color, #fff));
      border: 1px solid var(--ha-card-border-color, var(--divider-color, #e0e0e0));
      border-radius: var(--ha-card-border-radius, 12px);
      box-shadow: var(--ha-card-box-shadow, none);
    }
    .eye {
      display: block;
    }
    .card {
      padding: 16px;
      color: var(--primary-text-color);
      font-size: var(--ha-font-size-m, 14px);
    }
    .title {
      margin: 0 0 12px;
      font-size: var(--ha-font-size-xl, 20px);
      font-weight: 500;
    }
    .h3 {
      margin: 0 0 8px;
      font-size: var(--ha-font-size-m, 14px);
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--secondary-text-color);
    }
    .note {
      color: var(--secondary-text-color);
      padding: 8px 0;
    }
    .alert {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 12px;
      margin: 0 0 12px;
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid var(--error-color, #db4437);
      color: var(--primary-text-color);
      background: color-mix(in srgb, var(--error-color, #db4437) 12%, transparent);
    }
    .tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding-bottom: 12px;
      border-bottom: 1px solid var(--divider-color);
    }
    .tab {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-width: 44px;
      max-width: 9.5em;
      min-height: 36px;
      padding: 4px 12px;
      font: inherit;
      color: var(--primary-text-color);
      background: var(--secondary-background-color);
      border: 1px solid var(--divider-color);
      border-radius: 18px;
      cursor: pointer;
    }
    .tab.selected {
      color: var(--text-primary-color, #fff);
      background: var(--primary-color);
      border-color: var(--primary-color);
    }
    .tab:focus-visible,
    .btn:focus-visible,
    .link:focus-visible,
    .sw:focus-visible,
    .icon-btn:focus-visible {
      outline: 2px solid var(--primary-color);
      outline-offset: 2px;
    }
    .tab-label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .dot {
      flex: none;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      box-sizing: border-box;
    }
    .dot.on {
      background: var(--success-color, #43a047);
    }
    .dot.off {
      background: var(--disabled-text-color, #9e9e9e);
    }
    .dot.empty {
      border: 1.5px solid var(--secondary-text-color);
    }
    .tab.selected .dot.empty {
      border-color: currentColor;
    }
    .tab.selected .dot.on {
      background: #fff;
      box-shadow: 0 0 0 1.5px var(--success-color, #43a047);
    }
    .panel {
      padding-top: 12px;
    }
    .panel:focus {
      outline: none;
    }
    .section {
      padding: 4px 0 12px;
    }
    .section + .section {
      border-top: 1px solid var(--divider-color);
      padding-top: 12px;
    }
    .fields {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(13em, 1fr));
      gap: 12px;
    }
    .field {
      min-width: 0;
    }
    .lbl {
      display: block;
      margin-bottom: 4px;
      font-size: var(--ha-font-size-s, 12px);
      color: var(--secondary-text-color);
    }
    .input {
      box-sizing: border-box;
      width: 100%;
      min-width: 0;
      height: 38px;
      padding: 0 10px;
      font: inherit;
      color: var(--primary-text-color);
      background: var(--secondary-background-color);
      border: 1px solid var(--divider-color);
      border-radius: 6px;
      color-scheme: light dark;
    }
    .input:focus {
      outline: none;
      border-color: var(--primary-color);
    }
    .input[aria-invalid="true"] {
      border-color: var(--error-color, #db4437);
    }
    .input:disabled {
      opacity: 0.5;
    }
    .pin {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .icon-btn {
      flex: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 38px;
      height: 38px;
      padding: 0;
      color: var(--secondary-text-color);
      background: none;
      border: none;
      border-radius: 50%;
      cursor: pointer;
    }
    .icon-btn:disabled {
      opacity: 0.4;
      cursor: default;
    }
    .hint {
      margin-top: 4px;
      font-size: var(--ha-font-size-s, 12px);
      color: var(--secondary-text-color);
    }
    .pending {
      margin-top: 4px;
      font-size: var(--ha-font-size-s, 12px);
      font-style: italic;
      color: var(--secondary-text-color);
    }
    .err {
      margin-top: 4px;
      font-size: var(--ha-font-size-s, 12px);
      color: var(--error-color, #db4437);
    }
    .warn {
      margin-top: 8px;
      padding: 6px 10px;
      font-size: var(--ha-font-size-s, 12px);
      border-radius: 6px;
      color: var(--primary-text-color);
      background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, transparent);
      border-left: 3px solid var(--warning-color, #ffa600);
    }
    .gen {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 12px;
      margin-top: 6px;
      font-size: var(--ha-font-size-s, 12px);
      color: var(--secondary-text-color);
    }
    .gen .hold-actions {
      margin-top: 0;
    }
    .hold-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 6px;
    }
    .clash {
      margin-top: 2px;
      font-size: var(--ha-font-size-s, 12px);
      color: var(--primary-text-color);
      overflow-wrap: anywhere;
    }
    .switches {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(13em, 1fr));
      gap: 4px 24px;
      margin-top: 8px;
    }
    .sw {
      display: inline-flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 0;
      font: inherit;
      color: inherit;
      background: none;
      border: none;
      cursor: pointer;
    }
    .sw-label {
      text-align: left;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .row-sw {
      width: 100%;
      min-height: 40px;
    }
    .sw:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .track {
      flex: none;
      position: relative;
      width: 38px;
      height: 20px;
      border-radius: 10px;
      background: var(--switch-unchecked-track-color, var(--disabled-text-color, #9e9e9e));
      transition: background 0.15s;
    }
    .track.on {
      background: var(--switch-checked-track-color, var(--primary-color));
    }
    .thumb {
      position: absolute;
      top: 2px;
      left: 2px;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: var(--switch-unchecked-button-color, #fff);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.4);
      transition: transform 0.15s;
    }
    .track.on .thumb {
      transform: translateX(18px);
      background: var(--switch-checked-button-color, #fff);
    }
    .facts {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 24px;
      margin: 8px 0 0;
    }
    .facts div {
      display: flex;
      gap: 6px;
    }
    .facts dt {
      color: var(--secondary-text-color);
    }
    .facts dt::after {
      content: ":";
    }
    .facts dd {
      margin: 0;
    }
    .limit {
      padding: 2px 0 6px;
    }
    .limit + .limit {
      border-top: 1px dashed var(--divider-color);
      padding-top: 6px;
    }
    .limit-body {
      padding: 4px 0 8px 12px;
      border-left: 2px solid var(--divider-color);
    }
    .limit-body.two {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(13em, 1fr));
      gap: 12px;
    }
    .wide {
      grid-column: 1 / -1;
    }
    .day {
      display: grid;
      grid-template-columns: 3em 4.5em 1fr;
      align-items: center;
      gap: 4px 8px;
      padding: 6px 0;
      border-top: 1px solid var(--divider-color);
    }
    .day.head {
      padding: 0 0 4px;
      border-top: none;
      font-size: var(--ha-font-size-s, 12px);
      color: var(--secondary-text-color);
    }
    .day-name {
      font-weight: 500;
    }
    .hours {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 10px;
      min-width: 0;
    }
    .hours-edit {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 10px;
      min-width: 0;
      width: 100%;
    }
    .hours-edit select.input {
      width: auto;
      max-width: 100%;
    }
    .time-pair {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .time-pair .input {
      width: 8.5em;
    }
    .day-msg {
      grid-column: 1 / -1;
    }
    .day-msg:empty {
      display: none;
    }
    .muted {
      color: var(--secondary-text-color);
    }
    .link {
      padding: 2px 4px;
      font: inherit;
      color: var(--primary-color);
      background: none;
      border: none;
      cursor: pointer;
      text-decoration: underline;
    }
    .link:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .btn {
      min-height: 36px;
      padding: 0 14px;
      font: inherit;
      color: var(--primary-text-color);
      background: var(--secondary-background-color);
      border: 1px solid var(--divider-color);
      border-radius: 6px;
      cursor: pointer;
    }
    .btn:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .btn.danger {
      color: #fff;
      background: var(--error-color, #db4437);
      border-color: var(--error-color, #db4437);
    }
    .btn.danger-outline {
      color: var(--error-color, #db4437);
      border-color: var(--error-color, #db4437);
      background: transparent;
    }
    .reset {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
    }
    .reset-panel {
      align-self: stretch;
      box-sizing: border-box;
      width: 100%;
      text-align: left;
      padding: 12px;
      border: 1px solid var(--error-color, #db4437);
      border-radius: 8px;
      background: color-mix(in srgb, var(--error-color, #db4437) 8%, transparent);
      overflow-wrap: anywhere;
    }
    .reset-title {
      margin: 0 0 8px;
      font-size: var(--ha-font-size-l, 16px);
      font-weight: 600;
    }
    .reset-panel p {
      margin: 4px 0;
    }
    .reset-panel ul {
      margin: 4px 0;
      padding-left: 20px;
    }
    .ack {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      margin: 10px 0;
      text-align: left;
    }
    .ack input {
      flex: none;
      margin-top: 3px;
    }
    .reset-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .confirm {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
    }
    .tab.settings-tab {
      margin-right: 10px;
    }
    .gear {
      flex: none;
    }
    .tiles {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 130px), 1fr));
      gap: 8px;
      margin: 0;
    }
    .tile {
      min-width: 0;
      padding: 8px 10px;
      border: 1px solid var(--divider-color);
      border-radius: 8px;
      background: var(--secondary-background-color);
    }
    .tile dt {
      font-size: var(--ha-font-size-s, 12px);
      color: var(--secondary-text-color);
    }
    .tile dd {
      margin: 2px 0 0;
      overflow-wrap: anywhere;
    }
    .slots {
      width: 100%;
      border-collapse: collapse;
    }
    .slots th,
    .slots td {
      padding: 6px 8px 6px 0;
      text-align: left;
      font-weight: normal;
      overflow-wrap: anywhere;
    }
    .slots thead th {
      font-size: var(--ha-font-size-s, 12px);
      color: var(--secondary-text-color);
    }
    .slots tbody tr {
      border-top: 1px solid var(--divider-color);
    }
    .slot-link {
      text-align: left;
      overflow-wrap: anywhere;
    }
    .leave {
      position: sticky;
      top: 0;
    }
    .cfg > summary {
      cursor: pointer;
      margin-bottom: 8px;
    }
    .cfg-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 12px;
      margin-top: 12px;
    }
    .cfg-actions .pending {
      margin-top: 0;
    }
    .btn.primary {
      color: var(--text-primary-color, #fff);
      background: var(--primary-color);
      border-color: var(--primary-color);
    }
    .cfg select.input {
      max-width: 100%;
    }
    .cfg a {
      color: var(--primary-color);
    }
    .alert,
    .warn,
    .err,
    .hint,
    .note {
      overflow-wrap: anywhere;
    }
    @container (max-width: 440px) {
      .card {
        padding: 12px;
      }
      .day {
        grid-template-columns: 2.6em 4em 1fr;
      }
      .day.head span:nth-child(3) {
        display: none;
      }
      .hours {
        grid-column: 1 / -1;
        padding-left: 2px;
      }
      .hours.off {
        grid-column: auto;
        padding-left: 0;
      }
      .day.head {
        display: none;
      }
      .time-pair .input {
        width: 7.5em;
      }
      .limit-body {
        padding-left: 8px;
      }
      .slots thead {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
      }
      .slots,
      .slots tbody,
      .slots tr,
      .slots th,
      .slots td {
        display: block;
      }
      .slots tr {
        padding: 6px 0;
      }
      .slots td {
        display: flex;
        gap: 6px;
        padding: 2px 0;
      }
      .slots td::before {
        content: attr(data-label) ":";
        color: var(--secondary-text-color);
      }
    }
  `;
}
