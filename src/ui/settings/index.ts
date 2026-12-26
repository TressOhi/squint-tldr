// Settings page: which AI provider and model scans use, cookie options, privacy.
// Everything provider-specific comes from the provider data; this page only renders it.
import { chooseModels, createClient, type ModelOption } from "../../core/llm";
import { findProvider, PROVIDERS, type Connection, type ProviderInfo } from "../../core/llm/providers";
import { el, mustGet } from "../dom";
import { activeConnection, clearBannerRoutes, connectionFor, getSettings, saveConnection, setSettings } from "../../platform/storage";

const ui = {
  provider: mustGet("provider", HTMLSelectElement),
  providerNote: mustGet("provider-note"),
  form: mustGet("connect-form", HTMLFormElement),
  endpointField: mustGet("endpoint-field"),
  baseUrl: mustGet("base-url", HTMLInputElement),
  keyField: mustGet("key-field"),
  keyLabel: mustGet("key-label"),
  key: mustGet("api-key", HTMLInputElement),
  connect: mustGet("connect", HTMLButtonElement),
  statusRow: mustGet("status-row"),
  status: mustGet("key-status"),
  remove: mustGet("remove-key", HTMLButtonElement),
  keyHelp: mustGet("key-help"),
  keyLink: mustGet("key-link", HTMLAnchorElement),
  modelField: mustGet("model-field"),
  model: mustGet("model", HTMLSelectElement),
  showAllRow: mustGet("show-all-row"),
  showAll: mustGet("show-all", HTMLInputElement),
  showAllText: mustGet("show-all-text"),
  autoReject: mustGet("auto-reject", HTMLInputElement),
  aiBanners: mustGet("ai-banners", HTMLInputElement),
  aiBannersNeedsModel: mustGet("ai-banners-needs-model"),
  clearRoutes: mustGet("clear-routes", HTMLButtonElement),
  paused: mustGet("paused", HTMLUListElement),
  noPaused: mustGet("no-paused"),
  clearCache: mustGet("clear-cache", HTMLButtonElement),
};

ui.provider.append(...PROVIDERS.map((p) => el("option", { value: p.id }, p.name)));

function setStatus(text: string, tone: "ok" | "bad" | "" = ""): void {
  ui.statusRow.hidden = !text && ui.remove.hidden;
  ui.status.textContent = text;
  ui.status.className = `small ${tone || "muted"}`;
}

const selectedProvider = (): ProviderInfo | undefined => findProvider(ui.provider.value);

// ---------- provider and connection ----------

async function renderProvider(): Promise<void> {
  const provider = selectedProvider();
  ui.providerNote.hidden = !provider?.note;
  ui.providerNote.textContent = provider?.note ?? "";
  ui.form.hidden = !provider;
  ui.keyHelp.hidden = !provider?.keyUrl;
  ui.modelField.hidden = true;
  ui.showAll.checked = false;
  listed = null;
  if (!provider) {
    setStatus("");
    return;
  }

  const conn = connectionFor(await getSettings(), provider);
  const editableEndpoint = provider.local === true || !provider.baseUrl;
  ui.endpointField.hidden = !editableEndpoint;
  ui.baseUrl.value = conn.baseUrl;
  ui.baseUrl.placeholder = provider.baseUrl || "https://your-server.example/v1";

  ui.keyField.hidden = provider.key === "none";
  ui.keyLabel.textContent = provider.key === "optional" ? "API key (if your server needs one)" : "API key";
  ui.key.value = "";
  ui.key.placeholder = conn.apiKey ? `Saved (…${conn.apiKey.slice(-4)})` : (provider.keyPlaceholder ?? "");
  ui.remove.hidden = !conn.apiKey;
  // "No key yet?" only helps until there is one.
  ui.keyHelp.hidden = !provider.keyUrl || !!conn.apiKey;
  if (provider.keyUrl) {
    ui.keyLink.href = provider.keyUrl;
    ui.keyLink.textContent = new URL(provider.keyUrl).hostname;
  }

  if (conn.model) {
    renderModels([{ id: conn.model, label: conn.model }], conn.model);
    setStatus(`Using ${conn.model}.`);
    // Fill in the full list quietly; listing models is free.
    void listModels(provider, conn).then((models) => {
      if (models && selectedProvider() === provider) renderModels(models, conn.model);
    });
  } else {
    setStatus(conn.apiKey ? "A key is saved. Save and test to choose a model." : "");
  }
}

/** The last full list from the provider, so "Show all models" can redraw without asking again. */
let listed: { models: readonly ModelOption[]; provider: ProviderInfo } | null = null;

/** Offers the models that suit scans, recommended first; the rest only with "Show all models". */
function renderModels(models: readonly ModelOption[], selected: string): void {
  const provider = selectedProvider();
  if (!provider) return;
  listed = { models, provider };
  const { suitable, hidden } = chooseModels(models, provider);
  const shown = ui.showAll.checked ? [...suitable, ...hidden] : suitable;
  // Never drop the model in use, even if it's one we'd hide.
  const current = models.find((m) => m.id === selected) ?? { id: selected, label: selected };
  const options = !selected || shown.some((m) => m.id === selected) ? shown : [current, ...shown];

  ui.model.replaceChildren(...options.map((m) => el("option", { value: m.id }, modelLabel(m, provider))));
  ui.model.value = selected;
  ui.modelField.hidden = options.length === 0;
  ui.showAllRow.hidden = hidden.length === 0;
  ui.showAllText.textContent = `Show all models (${hidden.length} more that may not work for scans)`;
}

function modelLabel(m: ModelOption, provider: ProviderInfo): string {
  const name = m.label === m.id ? m.id : `${m.label} (${m.id})`;
  return m.id === provider.defaultModel ? `${name}, recommended` : name;
}

ui.showAll.addEventListener("change", () => {
  if (listed && listed.provider === selectedProvider()) renderModels(listed.models, ui.model.value);
});

async function listModels(provider: ProviderInfo, conn: Connection): Promise<ModelOption[] | null> {
  try {
    return await (await createClient(provider, conn)).listModels();
  } catch {
    return null;
  }
}

ui.provider.addEventListener("change", () => {
  void setSettings({ provider: ui.provider.value }).then(renderProvider);
});

ui.form.addEventListener("submit", (e) => {
  e.preventDefault();
  void connect();
});

async function connect(): Promise<void> {
  const provider = selectedProvider();
  if (!provider) return;
  const saved = connectionFor(await getSettings(), provider);
  const conn: Connection = { ...saved, apiKey: ui.key.value.trim() || saved.apiKey, baseUrl: ui.baseUrl.value.trim() };
  if (provider.key === "required" && !conn.apiKey) {
    setStatus("Paste a key first.", "bad");
    return;
  }
  if (!provider.baseUrl && !conn.baseUrl) {
    setStatus("Enter the server address first.", "bad");
    return;
  }

  ui.connect.disabled = true;
  setStatus(`Checking with ${provider.name}…`);
  try {
    const models = await (await createClient(provider, conn)).listModels();
    if (models.length === 0) {
      setStatus(`${provider.name} didn't list any models.${provider.local ? " Download one first." : ""}`, "bad");
      return;
    }
    const { suitable } = chooseModels(models, provider);
    const ids = new Set(models.map((m) => m.id));
    const model = [conn.model, provider.defaultModel].find((m) => m && ids.has(m)) ?? suitable[0]?.id ?? models[0]?.id ?? "";
    await saveConnection(provider, { ...conn, model });
    await renderProvider();
    renderModels(models, model);
    setStatus(
      suitable.length > 0
        ? `Connected. ${suitable.length} model${suitable.length === 1 ? " suits" : "s suit"} policy scans.`
        : "Connected, but none of the listed models look suitable for policy scans.",
      suitable.length > 0 ? "ok" : "bad",
    );
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "That didn't work.", "bad");
  } finally {
    ui.connect.disabled = false;
  }
}

ui.model.addEventListener("change", () => {
  const provider = selectedProvider();
  if (!provider) return;
  void getSettings().then(async (s) => {
    await saveConnection(provider, { ...connectionFor(s, provider), model: ui.model.value });
    setStatus(`Using ${ui.model.value}.`, "ok");
  });
});

ui.remove.addEventListener("click", () => {
  const provider = selectedProvider();
  if (!provider) return;
  void getSettings().then(async (s) => {
    await saveConnection(provider, { ...connectionFor(s, provider), apiKey: "" });
    await renderProvider();
    setStatus("Key removed.");
  });
});

// ---------- cookies and privacy ----------

async function renderCookies(): Promise<void> {
  const s = await getSettings();
  ui.autoReject.checked = s.autoReject;
  const ready = activeConnection(s) !== null;
  ui.aiBanners.checked = s.aiBanners && ready;
  ui.aiBanners.disabled = !ready || !s.autoReject;
  ui.aiBannersNeedsModel.hidden = ready;
  ui.noPaused.hidden = s.pausedSites.length > 0;
  ui.paused.replaceChildren(
    ...s.pausedSites.map((site) =>
      el("li", {}, site, el("button", { class: "btn link", type: "button", onclick: () => void unpause(site) }, "Resume"))),
  );
}

ui.autoReject.addEventListener("change", () => void setSettings({ autoReject: ui.autoReject.checked }).then(renderCookies));
ui.aiBanners.addEventListener("change", () => void setSettings({ aiBanners: ui.aiBanners.checked }));
ui.clearRoutes.addEventListener("click", () => {
  void clearBannerRoutes().then(() => {
    ui.clearRoutes.textContent = "Forgotten";
    ui.clearRoutes.disabled = true;
  });
});
// Connecting or removing a model changes whether the AI helper can be turned on.
chrome.storage.onChanged.addListener((changes) => {
  if ("connections" in changes || "provider" in changes) void renderCookies();
});

async function unpause(site: string): Promise<void> {
  const { pausedSites } = await getSettings();
  await setSettings({ pausedSites: pausedSites.filter((s) => s !== site) });
  void renderCookies();
}

ui.clearCache.addEventListener("click", () => {
  void chrome.storage.local.remove("scanCache").then(() => {
    ui.clearCache.textContent = "Cleared";
    ui.clearCache.disabled = true;
  });
});

void getSettings().then((s) => {
  ui.provider.value = findProvider(s.provider) ? s.provider : "";
  void renderProvider();
  void renderCookies();
});
