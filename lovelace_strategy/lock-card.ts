import { LitElement, PropertyValues, css, html, nothing, svg } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { live } from "lit/directives/live.js";

import { DOMAIN } from "./const";
import {
  HomeAssistant,
  KeymasterViewMetadataResponse,
  LovelaceCardHelpers,
} from "./ha_type_stubs";
import {
  DAY_NAMES,
  LockEntities,
  RegistryEntry,
  SlotEntities,
  StateLike,
  StateMap,
  Validation,
  dateRangeIssue,
  dayHoursIssue,
  hiddenActiveLimits,
  isOn,
  isUsable,
  limitVisibility,
  lockOffline,
  noDaysAllowed,
  resolveEntities,
  tabLabel,
  timeForInput,
  usesIssue,
  validateCount,
  validateName,
  validatePin,
  validateTime,
  valueOf,
} from "./lock-card-model";
import { KeymasterLockCardConfig } from "./types";
import { formatInZone, isValidTimeZone, isoToZonedLocal, zonedLocalToIso } from "./zoned-time";

export const REMASK_TIMEOUT_MS = 30_000;
/** How long an accepted value stays on screen while waiting for the state update. */
const SETTLE_TIMEOUT_MS = 4_000;

// Inline icons: ha-icon may not be defined when the card runs in a custom panel
// that was opened before Lovelace loaded.
const EYE_PATH =
  "M12,9A3,3 0 0,0 9,12A3,3 0 0,0 12,15A3,3 0 0,0 15,12A3,3 0 0,0 12,9M12,17A5,5 0 0,1 7,12A5,5 0 0,1 12,7A5,5 0 0,1 17,12A5,5 0 0,1 12,17M12,4.5C7,4.5 2.73,7.61 1,12C2.73,16.39 7,19.5 12,19.5C17,19.5 21.27,16.39 23,12C21.27,7.61 17,4.5 12,4.5Z";
const EYE_OFF_PATH =
  "M11.83,9L15,12.16C15,12.11 15,12.05 15,12A3,3 0 0,0 12,9C11.94,9 11.89,9 11.83,9M7.53,9.8L9.08,11.35C9.03,11.56 9,11.77 9,12A3,3 0 0,0 12,15C12.22,15 12.44,14.97 12.65,14.92L14.2,16.47C13.53,16.8 12.79,17 12,17A5,5 0 0,1 7,12C7,11.21 7.2,10.47 7.53,9.8M2,4.27L4.28,6.55L4.73,7C3.08,8.3 1.78,10 1,12C2.73,16.39 7,19.5 12,19.5C13.55,19.5 15.03,19.2 16.38,18.66L16.81,19.08L19.73,22L21,20.73L3.27,3M12,7A5,5 0 0,1 17,12C17,12.64 16.87,13.26 16.64,13.82L19.57,16.75C21.07,15.5 22.27,13.86 23,12C21.27,7.61 17,4.5 12,4.5C10.6,4.5 9.26,4.75 8,5.2L10.17,7.35C10.74,7.13 11.35,7 12,7Z";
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
    _childVersion: { state: true },
    _failedSlots: { state: true },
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
  private _childVersion = 0;
  /** Slots whose background save (started by leaving the slot) failed. */
  private _failedSlots: number[] = [];
  /** Which field kind and slot each draft belongs to, recorded when typed. */
  private _draftInfo = new Map<string, { kind: string; slot: number }>();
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

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._remask();
    // Navigating away (panel lock switch, sidebar) must not lose typed values.
    // Invalid drafts can only be dropped here.
    this._flushDrafts({ refuseInvalid: false, alert: false });
    this._drafts = {};
    this._draftInfo.clear();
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
    this._failedSlots = [];
    this._draftInfo.clear();
    this._status = "idle";
    this._loadError = "";
    this._meta = undefined;
    this._lock = undefined;
    this._relevantIds = [];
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
      const lock = resolveEntities(
        registry,
        meta.config_entry_id,
        meta.slot_start,
        meta.slot_count,
      );
      const ids: string[] = lock.connected ? [lock.connected] : [];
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
      this._meta = meta;
      this._lock = lock;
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

  private _retry(): void {
    this._status = "idle";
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
        const stateChanged = this._relevantIds.some(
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
    if (
      this._status === "ready" &&
      this._lock?.isChild &&
      this._meta &&
      this._config
    ) {
      void this._ensureChild(this._selected);
    }
  }

  /* ----------------------------- helpers ----------------------------- */

  private get _states(): StateMap {
    return (this.hass?.states ?? {}) as unknown as StateMap;
  }

  private get _tz(): string {
    const tz = this.hass?.config?.time_zone;
    return isValidTimeZone(tz) ? (tz as string) : "UTC";
  }

  private get _isAdmin(): boolean {
    return Boolean(this.hass?.user?.is_admin);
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
    this._revealed = true;
    this._remaskTimer = setTimeout(() => this._remask(), REMASK_TIMEOUT_MS);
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
    this._draftInfo.set(entityId, { kind, slot: this._selected });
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
  ):
    | { act: "skip" }
    | { act: "drop" }
    | { act: "same" }
    | { act: "invalid"; error: string }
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
    return { act: "send", value: result.value, spec };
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
    if (j.act === "same") {
      this._setDraft(entityId);
      this._setError(entityId);
      return;
    }
    const slot = this._draftInfo.get(entityId)?.slot ?? this._selected;
    const gen = this._loadId;
    const [domain, service, data] = j.spec.call(j.value);
    const ok = await this._service(domain, service, entityId, data);
    if (!ok) {
      this._setDraft(entityId); // restore the real value
      // The user may have switched slots while this was in flight.
      if (gen === this._loadId && this._selected !== slot) {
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
    const sends: Array<{ id: string; slot: number; value: string; spec: FieldSpec }> = [];
    const errors: Record<string, string> = {};
    for (const id of Object.keys(this._drafts)) {
      const info = this._draftInfo.get(id);
      if (!info) {
        continue;
      }
      const j = this._judge(id, info.kind);
      if (j.act === "invalid") {
        errors[id] = j.error;
      } else if (j.act === "send") {
        sends.push({ id, slot: info.slot, value: j.value, spec: j.spec });
      }
    }
    if (opts.refuseInvalid && Object.keys(errors).length) {
      this._errors = { ...this._errors, ...errors };
      return false;
    }
    const gen = this._loadId;
    for (const { id, slot, value, spec } of sends) {
      const [domain, service, data] = spec.call(value);
      void this._service(domain, service, id, data).then((ok) => {
        if (!ok && opts.alert && gen === this._loadId && this._selected !== slot) {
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

  private async _pressReset(entityId: string | undefined): Promise<void> {
    if (!entityId) {
      return;
    }
    await this._service("button", "press", entityId);
    this._confirmReset = false;
  }

  /** Returns false when the switch was refused because a draft is invalid. */
  private _selectSlot(slot: number): boolean {
    if (slot === this._selected) {
      return true;
    }
    // Valid edits are sent to their own entities first; an invalid one keeps
    // the user here with its inline error rather than being silently dropped.
    if (!this._flushDrafts({ refuseInvalid: true, alert: true })) {
      return false;
    }
    // Nothing in progress may follow the user into another slot.
    this._selected = slot;
    this._failedSlots = this._failedSlots.filter((n) => n !== slot);
    this._drafts = {};
    this._draftInfo.clear();
    this._errors = {};
    this._confirmReset = false;
    for (const { timer } of this._settle.values()) {
      clearTimeout(timer);
    }
    this._settle.clear();
    this._remask();
    return true;
  }

  private async _focusInvalid(): Promise<void> {
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>('.input[aria-invalid="true"]')?.focus();
  }

  private async _onTabKey(ev: KeyboardEvent): Promise<void> {
    const slots = [...(this._lock?.slots.keys() ?? [])];
    const i = slots.indexOf(this._selected);
    let next = i;
    switch (ev.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = (i + 1) % slots.length;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = (i - 1 + slots.length) % slots.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = slots.length - 1;
        break;
      default:
        return;
    }
    ev.preventDefault();
    this._selectSlot(slots[next]); // if refused, focus stays on the current tab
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
            <div>
              ${`Couldn't save your change to ${this._failedSlots.length === 1 ? "slot" : "slots"} ${this._failedSlots.join(", ")}. Open it to check and try again.`}
            </div>
            <button class="btn" type="button" @click=${() => (this._failedSlots = [])}>
              Dismiss
            </button>
          </div>`
        : nothing}
      ${this._renderTabs(lock)}
      ${slot
        ? html`<div
            class="panel"
            role="tabpanel"
            id="panel"
            aria-labelledby="tab-${slot.slot}"
            tabindex="0"
          >
            ${keyed(slot.slot, lock.isChild ? this._renderChild(slot) : this._renderSlot(slot))}
          </div>`
        : html`<div class="note">This lock has no code slots.</div>`}
    `;
  }

  private _renderTabs(lock: LockEntities) {
    return html`<div class="tabs" role="tablist" aria-label="Code slots" @keydown=${this._onTabKey}>
      ${[...lock.slots.values()].map((s) => {
        const label = tabLabel(s, this._states);
        const enabled = isOn(this._st(s.enabled));
        const hasName = label !== String(s.slot);
        const hasPin = !!valueOf(this._st(s.pin));
        const cue = enabled ? "on" : hasName || hasPin ? "off" : "empty";
        const cueText = enabled ? "enabled" : cue === "off" ? "disabled" : "empty";
        const selected = s.slot === this._selected;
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
            if (!this._selectSlot(s.slot)) {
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

  /** "Not saved yet" while a typed value is unsent, "Saving…" while it is on its way. */
  private _saveState(id: string | undefined) {
    if (!id || this._errors[id]) {
      return nothing;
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
      autocomplete=${attrs.masked ? "new-password" : "off"}
      .value=${live(shown)}
      ?disabled=${!this._writable(id)}
      @input=${(e: Event) => this._onInput(id, kind, e)}
      @blur=${() => void this._commit(id, kind)}
      @keydown=${(e: KeyboardEvent) => this._onKey(id, kind, e)}
    />`;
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
    const synced = valueOf(this._st(slot.synced));
    const pinState = this._st(slot.pin);
    const pinHidden = pinState?.attributes?.mode === "password";
    const canReveal = !pinHidden || this._isAdmin;
    const pinValue = valueOf(pinState);
    const nameValue = valueOf(this._st(slot.name));
    const lastUsedText = !lastUsed
      ? "—"
      : lastUsed.state === "unavailable"
        ? "—"
        : lastUsed.state === "unknown"
          ? "Never"
          : formatInZone(lastUsed.state, this._tz, this.hass?.locale?.language) || "—";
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
                  </button>`
                : nothing}
            </div>
            <div class="hint">Digits only, at least 4. Leave empty to clear the code.</div>
            ${this._saveState(slot.pin)}${this._fieldError(slot.pin)}
          </div>
        </div>
        <div class="switches">
          ${slot.enabled ? this._switch("Enabled", slot.enabled) : nothing}
          ${slot.notifications ? this._switch("Notifications", slot.notifications) : nothing}
        </div>
        ${this._fieldError(slot.enabled, slot.notifications)}
        <dl class="facts">
          <div><dt>Active now</dt><dd>${isUsable(active) ? (active.state === "on" ? "Yes" : "No") : "—"}</dd></div>
          <div><dt>Last used</dt><dd>${lastUsedText}</dd></div>
          <div><dt>Sync</dt><dd>${synced || "—"}</dd></div>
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
              @click=${() => void this._pressReset(slot.reset)}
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
    .confirm {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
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
    }
  `;
}
