import { html, nothing } from "lit";
import { live } from "lit/directives/live.js";

import {
  ConfigField,
  FormValues,
  fieldLabel,
  missingSelectMessage,
  selectValueMissing,
  unsupportedFields,
} from "./config-form";

/** Renders one Configuration field. Styles come from the lock card. */
export function renderConfigField(
  field: ConfigField,
  values: FormValues,
  problem: string | undefined,
  disabled: boolean,
  onChange: (name: string, value: unknown) => void,
) {
  const label = fieldLabel(field.name);
  const id = `cfg-${field.name}`;
  const err = problem ? html`<div class="err" id="${id}-err" role="alert">${problem}</div>` : nothing;
  const invalid = problem ? "true" : "false";
  const describedBy = problem ? `${id}-err` : undefined;
  const value = values[field.name];

  if (field.kind === "boolean") {
    const on = value === true;
    return html`<div class="field">
      <button
        type="button"
        role="switch"
        class="sw row-sw"
        aria-checked=${on ? "true" : "false"}
        ?disabled=${disabled}
        @click=${() => onChange(field.name, !on)}
      >
        <span class="sw-label">${label}</span
        ><span class="track ${on ? "on" : ""}" aria-hidden="true"
          ><span class="thumb"></span
        ></span>
      </button>
    </div>`;
  }

  if (field.kind === "select") {
    const missing = selectValueMissing(field, values);
    const options = missing
      ? [{ value, label: `${String(value)} (not available)` }, ...field.options]
      : field.options;
    const index = value === undefined ? -1 : options.findIndex((o) => o.value === value);
    return html`<div class="field">
      <label class="lbl" for=${id}>${label}</label>
      <select
        class="input"
        id=${id}
        aria-invalid=${missing ? "true" : invalid}
        aria-describedby=${describedBy ?? (missing ? `${id}-miss` : undefined) ?? nothing}
        .value=${live(String(index))}
        ?disabled=${disabled}
        @change=${(e: Event) => {
          const i = Number((e.target as HTMLSelectElement).value);
          if (options[i]) {
            onChange(field.name, options[i].value);
          }
        }}
      >
        ${index === -1 ? html`<option value="-1" disabled>Choose…</option>` : nothing}
        ${options.map(
          (o, i) =>
            html`<option value=${String(i)} ?selected=${i === index}>${o.label}</option>`,
        )}
      </select>
      ${missing
        ? html`<div class="err" id="${id}-miss" role="alert">
            ${missingSelectMessage(label, value)}
          </div>`
        : nothing}
      ${err}
    </div>`;
  }

  if (field.kind === "unsupported") {
    return nothing;
  }

  const isInt = field.kind === "integer";
  return html`<div class="field">
    <label class="lbl" for=${id}>${label}</label>
    <input
      class="input"
      id=${id}
      type=${isInt ? "number" : "text"}
      inputmode=${isInt ? "numeric" : nothing}
      min=${isInt && field.min !== undefined ? String(field.min) : nothing}
      max=${isInt && field.max !== undefined ? String(field.max) : nothing}
      autocomplete="off"
      aria-invalid=${invalid}
      aria-describedby=${describedBy ?? nothing}
      .value=${live(String(value ?? ""))}
      ?disabled=${disabled}
      @input=${(e: Event) => onChange(field.name, (e.target as HTMLInputElement).value)}
    />
    ${err}
  </div>`;
}

export function renderUnsupportedNote(fields: ConfigField[]) {
  const names = unsupportedFields(fields);
  return names.length
    ? html`<div class="warn" role="note">
        This card can't edit: ${names.join(", ")}. They are kept as they are when you save. To
        change them, use
        <a href="/config/integrations/integration/keymaster">the Keymaster integration page</a>.
      </div>`
    : nothing;
}
