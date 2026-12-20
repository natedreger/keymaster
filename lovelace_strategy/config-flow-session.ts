/**
 * One Configuration form session, talking to Home Assistant's own reconfigure
 * flow over hass.callApi. It owns the flow's lifecycle: a flow that is started
 * is always deleted again unless it finished, including when its reply arrives
 * after the user has already left.
 */
import {
  ConfigField,
  FormValues,
  buildSubmission,
  errorText,
  initialValues,
  isDirty,
  parseSchema,
  validateForm,
} from "./config-form";
import { HomeAssistant } from "./ha_type_stubs";

const FLOW_PATH = "config/config_entries/flow";
export const SAVE_SUCCESS_REASON = "reconfigure_successful";

export type SessionPhase = "idle" | "loading" | "ready" | "error";
export type SaveResult = "saved" | "invalid" | "failed" | "stale";

interface FlowResult {
  type?: string;
  flow_id?: string;
  reason?: string;
  data_schema?: unknown;
  errors?: Record<string, unknown> | null;
}

export class ConfigFlowSession {
  phase: SessionPhase = "idle";
  fields: ConfigField[] = [];
  values: FormValues = {};
  initial: FormValues = {};
  fieldErrors: Record<string, string> = {};
  formError = "";
  loadError = "";
  saving = false;
  saved = false;
  /** Set once Save has been tried, so every problem is shown rather than only edited fields. */
  showErrors = false;
  /**
   * The configuration as last read from or written to Home Assistant, with real
   * types. Undefined whenever it isn't known, so nothing is ever guessed.
   */
  known?: Record<string, unknown>;

  private flowId?: string;
  private gen = 0;

  constructor(
    private readonly getHass: () => HomeAssistant | undefined,
    private readonly getEntryId: () => string | undefined,
    private readonly changed: () => void,
  ) {}

  get dirty(): boolean {
    return this.phase === "ready" && isDirty(this.values, this.initial);
  }

  /** True while an unfinished flow exists on the server. */
  get hasFlow(): boolean {
    return this.flowId !== undefined;
  }

  setValue(name: string, value: unknown): void {
    this.values = { ...this.values, [name]: value };
    this.saved = false;
    this.formError = "";
    if (this.fieldErrors[name]) {
      const next = { ...this.fieldErrors };
      delete next[name];
      this.fieldErrors = next;
    }
    this.changed();
  }

  /** Current problems: the server's, plus our own once Save was tried. */
  problems(): Record<string, string> {
    return this.showErrors
      ? { ...validateForm(this.fields, this.values), ...this.fieldErrors }
      : { ...this.fieldErrors };
  }

  /**
   * Start a flow. With `silent` the form stays on screen while it loads and any
   * failure is ignored (the next Save starts a flow itself). With `keepEdits`
   * what the user already changed is kept over the fresh defaults.
   */
  async start(opts: { silent?: boolean; keepEdits?: boolean } = {}): Promise<boolean> {
    const hass = this.getHass();
    const entryId = this.getEntryId();
    if (!hass?.callApi || !entryId) {
      return false;
    }
    const gen = ++this.gen;
    const stale = this.flowId;
    this.flowId = undefined;
    if (stale) {
      void this.deleteFlow(stale);
    }
    if (!opts.silent) {
      this.phase = "loading";
      this.known = undefined;
      this.loadError = "";
      this.changed();
    }
    let res: FlowResult;
    try {
      res = await hass.callApi<FlowResult>("POST", FLOW_PATH, {
        handler: "keymaster",
        entry_id: entryId,
        show_advanced_options: false,
      });
    } catch {
      if (gen === this.gen && !opts.silent) {
        this.fail("Couldn't load the configuration.");
      }
      return false;
    }
    if (gen !== this.gen) {
      // The user left (or the card changed) while this was in flight.
      await this.discard(res);
      return false;
    }
    const fields = res.type === "form" ? parseSchema(res.data_schema) : [];
    if (res.type !== "form" || !res.flow_id || fields.length === 0) {
      await this.discard(res);
      if (!opts.silent) {
        this.fail("Couldn't load the configuration.");
      }
      return false;
    }
    const fresh = initialValues(fields);
    const kept: FormValues = {};
    if (opts.keepEdits) {
      for (const f of fields) {
        if (f.name in this.values && this.values[f.name] !== this.initial[f.name]) {
          kept[f.name] = this.values[f.name];
        }
      }
    }
    this.flowId = res.flow_id;
    this.fields = fields;
    this.initial = fresh;
    this.values = { ...fresh, ...kept };
    this.known = buildSubmission(fields, fresh, fresh);
    this.phase = "ready";
    if (!opts.keepEdits) {
      this.fieldErrors = {};
      this.formError = "";
      this.showErrors = false;
      this.saved = false;
    }
    this.changed();
    return true;
  }

  /** Abandon the flow and forget everything typed. Never submits. */
  abandon(): void {
    this.gen++;
    const id = this.flowId;
    this.flowId = undefined;
    if (id) {
      void this.deleteFlow(id);
    }
    this.phase = "idle";
    this.fields = [];
    this.values = {};
    this.initial = {};
    this.fieldErrors = {};
    this.formError = "";
    this.loadError = "";
    this.saving = false;
    this.saved = false;
    this.showErrors = false;
    this.known = undefined;
    this.changed();
  }

  /** Go back to idle so the owner starts a fresh flow (the Retry button). */
  retry(): void {
    this.phase = "idle";
    this.changed();
  }

  async save(): Promise<SaveResult> {
    if (this.saving || this.phase !== "ready") {
      return "failed";
    }
    this.showErrors = true;
    this.formError = "";
    if (Object.keys(validateForm(this.fields, this.values)).length) {
      this.formError = "Fix the problems marked below to save.";
      this.changed();
      return "invalid";
    }
    this.saving = true;
    this.saved = false;
    this.changed();
    try {
      if (!this.flowId) {
        // The previous flow finished or failed; get a fresh one, keeping the edits.
        const started = await this.start({ silent: true, keepEdits: true });
        if (!started) {
          return this.failSave("Couldn't save the configuration. Your changes are still here.");
        }
      }
      const gen = this.gen;
      const flowId = this.flowId!;
      const payload = buildSubmission(this.fields, this.values, this.initial);
      let res: FlowResult;
      try {
        res = await this.getHass()!.callApi<FlowResult>("POST", `${FLOW_PATH}/${flowId}`, payload);
      } catch {
        if (gen !== this.gen) {
          return "stale";
        }
        // The flow may be gone now; the next Save starts a new one.
        this.flowId = undefined;
        void this.deleteFlow(flowId);
        return this.failSave("Couldn't save the configuration. Your changes are still here.");
      }
      if (gen !== this.gen) {
        await this.discard(res);
        this.saving = false;
        return "stale";
      }
      if (res.type === "abort" && res.reason === SAVE_SUCCESS_REASON) {
        this.flowId = undefined;
        this.saving = false;
        this.saved = true;
        this.fieldErrors = {};
        this.showErrors = false;
        this.initial = { ...this.values };
        this.known = payload;
        this.changed();
        return "saved";
      }
      if (res.type === "form") {
        // Rejected: keep what was typed, show the server's reasons.
        const errors: Record<string, string> = {};
        let base = "";
        for (const [k, v] of Object.entries(res.errors ?? {})) {
          if (k === "base" || !this.fields.some((f) => f.name === k)) {
            base = errorText(v);
          } else {
            errors[k] = errorText(v);
          }
        }
        const fields = parseSchema(res.data_schema);
        if (fields.length) {
          this.fields = fields;
        }
        if (res.flow_id) {
          this.flowId = res.flow_id;
        }
        this.fieldErrors = errors;
        this.saving = false;
        this.formError = base || "That wasn't accepted. Check the fields marked below.";
        this.changed();
        return "invalid";
      }
      await this.discard(res);
      return this.failSave("Couldn't save the configuration. Your changes are still here.");
    } finally {
      if (this.saving) {
        this.saving = false;
        this.changed();
      }
    }
  }

  private failSave(message: string): SaveResult {
    this.saving = false;
    this.formError = message;
    this.changed();
    return "failed";
  }

  private fail(message: string): void {
    this.phase = "error";
    this.loadError = message;
    this.changed();
  }

  /** Delete the flow behind a reply nobody will use (anything still open). */
  private async discard(res: FlowResult | undefined): Promise<void> {
    if (res?.flow_id && res.type !== "abort" && res.type !== "create_entry") {
      await this.deleteFlow(res.flow_id);
    }
  }

  private async deleteFlow(id: string): Promise<void> {
    try {
      await this.getHass()?.callApi("DELETE", `${FLOW_PATH}/${id}`);
    } catch {
      // Already gone, or the connection is down; nothing more to do.
    }
  }
}
