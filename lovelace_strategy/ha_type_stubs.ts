import {
  Connection,
  HassConfig,
  HassEntities,
  MessageBase,
} from "home-assistant-js-websocket";

export interface HassUser {
  id?: string;
  name?: string;
  is_admin?: boolean;
  is_owner?: boolean;
}

export interface HomeAssistant {
  config: HassConfig;
  connection: Connection;
  resources: object;
  states: HassEntities;
  user?: HassUser;
  locale?: { language?: string };
  callService(domain: string, service: string, data?: object): Promise<void>;
  callWS<T>(msg: MessageBase): Promise<T>;
  /** Home Assistant's REST helper (used for config flows). Paths have no leading "/api/". */
  callApi<T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    parameters?: Record<string, unknown>,
  ): Promise<T>;
}

/** Visibility condition for a view */
export interface LovelaceViewVisibility {
  user?: string;
}

export interface LovelaceViewConfig {
  badges?: Array<string | object>;
  cards?: object[];
  icon?: string;
  max_columns?: number;
  path?: string;
  sections?: (LovelaceSectionConfig | LovelaceStrategySectionConfig)[];
  strategy?: { type: string; [key: string]: unknown };
  theme?: string;
  title?: string;
  type?: string;
  visible?: boolean | LovelaceViewVisibility[];
}

/** Section configuration */
export interface LovelaceSectionConfig {
  type?: string;
  cards?: object[];
  title?: string;
  [key: string]: unknown;
}

/** Section configuration that uses a strategy */
export interface LovelaceStrategySectionConfig {
  strategy: {
    type: string;
    [key: string]: unknown;
  };
}

/** View metadata response from keymaster backend */
export interface KeymasterViewMetadataResponse {
  title: string;
  badges: object[];
  config_entry_id: string;
  slot_start: number;
  slot_count: number;
}

/** Section config used for child locks (rendered with HA's own card helpers) */
export interface LovelaceCardHelpers {
  createCardElement(config: object): HTMLElement | Promise<HTMLElement>;
}
