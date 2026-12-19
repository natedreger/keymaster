import { LovelaceViewConfig } from "./ha_type_stubs";

/** Lock entry from keymaster/list_locks WebSocket API */
export interface KeymasterLockEntry {
  entry_id: string;
  lock_name: string;
}

export type ListLocksResponse = KeymasterLockEntry[];

export interface KeymasterDashboardStrategyConfig {
  type: "custom:keymaster";
}

/** View-level properties that can be overridden in the strategy config */
type ViewOverrides = Pick<
  LovelaceViewConfig,
  "icon" | "path" | "theme" | "title" | "visible"
>;

/** Which access limits the lock card (and the view strategy) should show. */
export interface KeymasterLimitOptions {
  /** Show "Number of uses" (default true). false hides it; stored setting is untouched. */
  show_uses?: boolean;
  /** Show "Date range" (default true). */
  show_date_range?: boolean;
  /** Show "Weekly schedule" (default true). */
  show_weekly_schedule?: boolean;
}

export interface KeymasterViewStrategyConfig
  extends ViewOverrides,
    KeymasterLimitOptions {
  /** Config entry ID - used internally by dashboard strategy for efficiency */
  config_entry_id?: string;
  /** Lock name - user-friendly option for manual view configuration */
  lock_name?: string;
  type: "custom:keymaster";
}

/** Configuration for the keymaster section strategy (single code slot) */
export interface KeymasterSectionStrategyConfig {
  /** Config entry ID - used internally by view strategy for efficiency */
  config_entry_id?: string;
  /** Lock name - user-friendly option for manual section configuration */
  lock_name?: string;
  /** Slot number - which code slot to generate */
  slot_num: number;
  type: "custom:keymaster";
}

/** Configuration for the custom:keymaster-lock-card Lovelace card */
export interface KeymasterLockCardConfig extends KeymasterLimitOptions {
  /** Config entry ID of the lock (use this or lock_name, not both) */
  config_entry_id?: string;
  /** Lock name (use this or config_entry_id, not both) */
  lock_name?: string;
  /** Optional heading override */
  title?: string;
  type: string;
}
