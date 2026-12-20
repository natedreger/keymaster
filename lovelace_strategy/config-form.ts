/**
 * Pure helpers for the Configuration form of the Settings tab. The form is
 * whatever Home Assistant's own reconfigure flow returns (serialized
 * voluptuous), so everything here is generic over `data_schema`.
 */

export type FieldKind = "string" | "integer" | "boolean" | "select" | "unsupported";

export interface FieldOption {
  value: unknown;
  label: string;
}

export interface ConfigField {
  name: string;
  kind: FieldKind;
  /** The type HA reported (kept for the "unsupported" note). */
  rawType: string;
  required: boolean;
  hasDefault: boolean;
  default?: unknown;
  options: FieldOption[];
  min?: number;
  max?: number;
}

/**
 * Values as edited: integers are kept as the text typed so "12x" can be told
 * apart from 12; everything else holds its real type.
 */
export type FormValues = Record<string, unknown>;

/** The keys Keymaster's reconfigure form uses (const.py), with friendly labels. */
export const FIELD_LABELS: Record<string, string> = {
  lockname: "Lock name",
  lock_entity_id: "Physical lock",
  parent: "Parent lock",
  slots: "Number of code slots",
  start_from: "First code slot",
  sensorname: "Door sensor",
  alarm_level_or_user_code_entity_id: "Alarm level / user code sensor",
  alarm_type_or_access_control_entity_id: "Alarm type / access control sensor",
  notify_script: "Notification script",
  advanced_date_range: "Date range limits",
  advanced_day_of_week: "Weekly schedule limits",
  hide_pins: "Hide PINs",
  skip_pin_reads: "Skip reading PINs from the lock",
  akuvox_non_paginated_user_list: "Akuvox: user list is one page",
};

export function fieldLabel(name: string): string {
  return FIELD_LABELS[name] ?? name;
}

/** Friendly text for the backend's error keys (strings.json "error"). */
const ERROR_TEXT: Record<string, string> = {
  same_name: "That name is already used by another lock.",
};

export function errorText(key: unknown): string {
  return typeof key === "string" && ERROR_TEXT[key]
    ? ERROR_TEXT[key]
    : "That value isn't accepted.";
}

const NONE = "(none)";

function optionLabel(value: unknown, label: unknown): string {
  const text = typeof label === "string" ? label : String(value);
  return text === NONE ? "None" : text;
}

function parseOptions(raw: unknown): FieldOption[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.map((o): FieldOption => {
    if (Array.isArray(o)) {
      return { value: o[0], label: optionLabel(o[0], o[1] ?? o[0]) };
    }
    return { value: o, label: optionLabel(o, o) };
  });
}

/** Read HA's serialized schema. Unknown shapes become "unsupported" fields. */
export function parseSchema(schema: unknown): ConfigField[] {
  if (!Array.isArray(schema)) {
    return [];
  }
  const fields: ConfigField[] = [];
  for (const item of schema) {
    if (!item || typeof item !== "object" || typeof (item as { name?: unknown }).name !== "string") {
      continue;
    }
    const f = item as Record<string, unknown>;
    const rawType = typeof f.type === "string" ? f.type : "";
    let kind: FieldKind = "unsupported";
    if (rawType === "string" && !Array.isArray(f.options)) {
      kind = "string";
    } else if (rawType === "integer") {
      kind = "integer";
    } else if (rawType === "boolean") {
      kind = "boolean";
    } else if (rawType === "select" && Array.isArray(f.options)) {
      kind = "select";
    }
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    fields.push({
      name: f.name as string,
      kind,
      rawType,
      required: f.required === true,
      hasDefault: "default" in f,
      default: f.default,
      options: kind === "select" ? parseOptions(f.options) : [],
      min: num(f.valueMin),
      max: num(f.valueMax),
    });
  }
  return fields;
}

/** The form as the server shows it. Integers become text; a missing boolean is off. */
export function initialValues(fields: ConfigField[]): FormValues {
  const values: FormValues = {};
  for (const f of fields) {
    if (f.kind === "integer") {
      values[f.name] = f.hasDefault && f.default !== null && f.default !== undefined ? String(f.default) : "";
    } else if (f.kind === "boolean") {
      values[f.name] = f.hasDefault ? f.default === true : false;
    } else if (f.kind === "string") {
      values[f.name] = f.hasDefault && typeof f.default === "string" ? f.default : "";
    } else if (f.hasDefault) {
      values[f.name] = f.default;
    }
  }
  return values;
}

/** Does the select's current value match one of its options? */
export function selectValueMissing(field: ConfigField, values: FormValues): boolean {
  if (field.kind !== "select") {
    return false;
  }
  const v = values[field.name];
  if (v === undefined) {
    return false; // nothing chosen yet: that is "required", not "missing"
  }
  return !field.options.some((o) => o.value === v);
}

export function missingSelectMessage(label: string, value: unknown): string {
  return `The saved ${label.toLowerCase()} “${String(value)}” isn't available any more. Pick another to save.`;
}

/** Per-field problems with the current values; empty means the form can be sent. */
export function validateForm(fields: ConfigField[], values: FormValues): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const v = values[f.name];
    if (f.kind === "integer") {
      const text = String(v ?? "").trim();
      if (text === "") {
        if (f.required || f.hasDefault) {
          errors[f.name] = "Enter a whole number.";
        }
        continue;
      }
      const n = Number(text);
      if (!/^-?\d+$/.test(text) || !Number.isSafeInteger(n)) {
        errors[f.name] = "Enter a whole number.";
      } else if (f.min !== undefined && n < f.min) {
        errors[f.name] = f.max !== undefined ? `Enter a number from ${f.min} to ${f.max}.` : `Enter a number of ${f.min} or more.`;
      } else if (f.max !== undefined && n > f.max) {
        errors[f.name] = f.min !== undefined ? `Enter a number from ${f.min} to ${f.max}.` : `Enter a number of ${f.max} or less.`;
      }
    } else if (f.kind === "string") {
      if (f.required && String(v ?? "").trim() === "") {
        errors[f.name] = "This is required.";
      }
    } else if (f.kind === "select") {
      if (v === undefined) {
        if (f.required) {
          errors[f.name] = "Choose an option.";
        }
      } else if (selectValueMissing(f, values)) {
        errors[f.name] = missingSelectMessage(fieldLabel(f.name), v);
      }
    } else if (f.kind === "unsupported") {
      if (!f.hasDefault && f.required) {
        errors[f.name] = "This field can't be edited here.";
      }
    }
  }
  return errors;
}

/**
 * Every schema field with its current value and its real type, because HA
 * replaces the whole entry with what is sent. Optional fields that have no value
 * and no default are left out. Call validateForm first.
 */
export function buildSubmission(
  fields: ConfigField[],
  values: FormValues,
  initial: FormValues,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = values[f.name];
    switch (f.kind) {
      case "integer": {
        const text = String(v ?? "").trim();
        if (text !== "") {
          out[f.name] = Number(text);
        }
        break;
      }
      case "boolean":
        out[f.name] = v === true;
        break;
      case "string": {
        const s = typeof v === "string" ? v : "";
        // Only tidy text the user changed; untouched values go back as they came.
        const edited = s !== initial[f.name];
        const sent = edited ? s.trim() : s;
        if (sent !== "" || f.hasDefault || f.required || edited) {
          out[f.name] = sent;
        }
        break;
      }
      default:
        if (v !== undefined) {
          out[f.name] = v;
        }
    }
  }
  return out;
}

export function isDirty(values: FormValues, initial: FormValues): boolean {
  const names = new Set([...Object.keys(values), ...Object.keys(initial)]);
  for (const n of names) {
    if (values[n] !== initial[n]) {
      return true;
    }
  }
  return false;
}

/** A form field names or labels that could not be shown for editing. */
export function unsupportedFields(fields: ConfigField[]): string[] {
  return fields.filter((f) => f.kind === "unsupported").map((f) => fieldLabel(f.name));
}
