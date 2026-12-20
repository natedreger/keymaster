import { LitElement, PropertyValues, css, html, nothing, svg } from "lit";

import { HomeAssistant } from "./ha_type_stubs";
import { KeymasterLockCard, errorMessage } from "./lock-card";

interface LockInfo {
  entry_id: string;
  lock_name: string;
}

const MENU_PATH = "M3,6H21V8H3V6M3,11H21V13H3V11M3,16H21V18H3V16Z";

/**
 * Sidebar panel ("keymaster-panel"): lists the locks and shows the
 * keymaster-lock-card for the chosen one. The card is created once per lock
 * and only gets new hass objects afterwards, so typing is never lost.
 */
export class KeymasterPanel extends LitElement {
  static properties = {
    hass: { attribute: false },
    narrow: { type: Boolean },
    route: { attribute: false },
    panel: { attribute: false },
    _status: { state: true },
    _error: { state: true },
    _locks: { state: true },
    _selectedId: { state: true },
  };

  public hass?: HomeAssistant;
  public narrow = false;
  public route?: unknown;
  public panel?: unknown;

  private _status: "idle" | "loading" | "ready" | "error" = "idle";
  private _error = "";
  private _locks: LockInfo[] = [];
  private _selectedId = "";
  private _loadId = 0;
  private _pickId = 0;
  private _card?: KeymasterLockCard;
  private _cardFor = "";

  protected willUpdate(changed: PropertyValues): void {
    if (this.hass && this._status === "idle") {
      void this._load();
    }
    if (changed.has("hass") && this._card && this.hass) {
      this._card.hass = this.hass;
    }
    this._syncCard();
  }

  /**
   * Re-read the lock list (names may have changed in Configuration) without
   * touching the card or the selection. Errors are ignored.
   */
  private async _refreshLocks(): Promise<void> {
    if (!this.hass || this._status !== "ready") {
      return;
    }
    const id = ++this._loadId;
    try {
      const locks = await this.hass.callWS<LockInfo[]>({
        type: "keymaster/list_locks",
      });
      if (id !== this._loadId) {
        return;
      }
      this._locks = [...locks].sort((a, b) =>
        a.lock_name.localeCompare(b.lock_name, undefined, {
          sensitivity: "base",
        }),
      );
      if (!this._locks.some((l) => l.entry_id === this._selectedId)) {
        this._selectedId = this._locks[0]?.entry_id ?? "";
      }
    } catch {
      // Keep what is shown.
    }
  }

  private async _load(): Promise<void> {
    const id = ++this._loadId;
    this._status = "loading";
    try {
      const locks = await this.hass!.callWS<LockInfo[]>({
        type: "keymaster/list_locks",
      });
      if (id !== this._loadId) {
        return;
      }
      this._locks = [...locks].sort((a, b) =>
        a.lock_name.localeCompare(b.lock_name, undefined, {
          sensitivity: "base",
        }),
      );
      if (!this._locks.some((l) => l.entry_id === this._selectedId)) {
        this._selectedId = this._locks[0]?.entry_id ?? "";
      }
      this._status = "ready";
    } catch (err) {
      if (id !== this._loadId) {
        return;
      }
      this._error = errorMessage(err) || "Could not load your locks.";
      this._status = "error";
    }
  }

  private _retry(): void {
    this._status = "idle";
  }

  /** Create the card for the selected lock once; never call setConfig again. */
  private _syncCard(): void {
    if (this._status !== "ready" || !this._selectedId) {
      this._card = undefined;
      this._cardFor = "";
      return;
    }
    if (this._card && this._cardFor === this._selectedId) {
      return;
    }
    const card = document.createElement(
      "keymaster-lock-card",
    ) as KeymasterLockCard;
    card.setConfig({
      type: "custom:keymaster-lock-card",
      config_entry_id: this._selectedId,
    });
    if (this.hass) {
      card.hass = this.hass;
    }
    this._card = card;
    this._cardFor = this._selectedId;
  }

  private _toggleMenu(): void {
    this.dispatchEvent(
      new Event("hass-toggle-menu", { bubbles: true, composed: true }),
    );
  }

  private _select(ev: Event): void {
    const select = ev.target as HTMLSelectElement;
    const next = select.value;
    if (next === this._selectedId) {
      return;
    }
    // Unsaved configuration edits get the card's own Save / Discard / Stay prompt.
    const token = ++this._pickId;
    const card = this._card;
    void (card ? card.requestLeave() : Promise.resolve(true)).then((ok) => {
      if (token !== this._pickId) {
        return;
      }
      if (ok) {
        this._selectedId = next;
      } else {
        select.value = this._selectedId;
      }
    });
  }

  private _body() {
    if (this._status === "error") {
      return html`<div class="state" role="alert">
        <p>${this._error}</p>
        <button type="button" class="btn" @click=${() => this._retry()}>
          Retry
        </button>
      </div>`;
    }
    if (this._status !== "ready") {
      return html`<div class="state" role="status">Loading locks…</div>`;
    }
    if (!this._locks.length) {
      return html`<div class="state">No locks set up yet</div>`;
    }
    return html`${this._locks.length > 1
        ? html`<div class="picker">
            <label for="lock-select">Lock</label>
            <select
              id="lock-select"
              .value=${this._selectedId}
              @change=${(e: Event) => this._select(e)}
            >
              ${this._locks.map(
                (l) =>
                  html`<option
                    value=${l.entry_id}
                    ?selected=${l.entry_id === this._selectedId}
                  >
                    ${l.lock_name}
                  </option>`,
              )}
            </select>
          </div>`
        : nothing}
      ${this._card}`;
  }

  protected render() {
    return html`
      <div class="bar">
        ${this.narrow
          ? html`<button
              type="button"
              class="menu"
              aria-label="Open sidebar menu"
              @click=${() => this._toggleMenu()}
            >
              <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
                ${svg`<path fill="currentColor" d=${MENU_PATH}></path>`}
              </svg>
            </button>`
          : nothing}
        <h1>Keymaster</h1>
      </div>
      <main
        class="content"
        @keymaster-lock-config-changed=${() => void this._refreshLocks()}
        >${this._body()}</main
      >
    `;
  }

  static styles = css`
    :host {
      display: block;
      min-height: 100%;
      background: var(--primary-background-color);
      color: var(--primary-text-color);
      font-family: var(--paper-font-body1_-_font-family, inherit);
    }
    .bar {
      position: sticky;
      top: 0;
      z-index: 1;
      display: flex;
      align-items: center;
      gap: 8px;
      box-sizing: border-box;
      height: var(--header-height, 56px);
      padding: 0 12px;
      background: var(--app-header-background-color, var(--primary-color));
      color: var(--app-header-text-color, var(--text-primary-color, #fff));
    }
    .bar h1 {
      margin: 0;
      font-size: var(--ha-font-size-xl, 20px);
      font-weight: 400;
    }
    .menu {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      height: 40px;
      padding: 0;
      color: inherit;
      background: none;
      border: none;
      border-radius: 50%;
      cursor: pointer;
    }
    .menu:focus-visible {
      outline: 2px solid currentColor;
    }
    .content {
      box-sizing: border-box;
      max-width: 900px;
      margin: 0 auto;
      padding: 16px;
    }
    .picker {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 12px;
    }
    .picker select {
      flex: 1;
      min-width: 0;
      padding: 8px;
      font: inherit;
      color: var(--primary-text-color);
      background: var(--card-background-color, #fff);
      border: 1px solid var(--divider-color);
      border-radius: 8px;
    }
    .state {
      padding: 32px 0;
      text-align: center;
      color: var(--secondary-text-color);
    }
    .btn {
      padding: 8px 16px;
      font: inherit;
      color: var(--text-primary-color, #fff);
      background: var(--primary-color);
      border: none;
      border-radius: 8px;
      cursor: pointer;
    }
  `;
}
