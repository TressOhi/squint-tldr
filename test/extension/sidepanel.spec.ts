// The side panel: scanning by link with each protocol, caching, cancelling, errors.
import type { BrowserContext, Page } from "@playwright/test";
import { autoOpenedSettings, expect, fakeProvider, pageErrors, pageUrl, providerFor, servePolicy, test, useProvider } from "./fixtures";
import type { ProviderInfo } from "../../src/core/llm/providers";

async function openPanel(context: BrowserContext, extensionId: string): Promise<Page> {
  const panel = await context.newPage();
  await panel.goto(pageUrl(extensionId, "sidepanel"));
  return panel;
}

async function connected(context: BrowserContext, extensionId: string, provider: ProviderInfo, model: string): Promise<Page> {
  const panel = await openPanel(context, extensionId);
  await useProvider(panel, provider, { apiKey: "test-key", model, baseUrl: "" });
  await expect(panel.locator("#no-key")).toBeHidden();
  return panel;
}

async function scanLink(panel: Page, link: string): Promise<void> {
  await panel.getByLabel("Link to a policy").fill(link);
  await panel.locator("#link-submit").click();
}

test("renders and asks to connect a model", async ({ context, extensionId }) => {
  const panel = await openPanel(context, extensionId);
  const errors = pageErrors(panel);
  await expect(panel.getByRole("button", { name: "Scan this page" })).toBeVisible();
  await expect(panel.locator("#no-key")).toBeVisible();
  // Regression: component CSS once overrode [hidden] and showed the spinner while idle.
  await expect(panel.locator("#status")).toBeHidden();
  await expect(panel.locator("#error")).toBeHidden();
  expect(errors).toEqual([]);
});

test("the site switch shows off, not just greyed out, when auto-reject is off everywhere", async ({ context, extensionId }) => {
  const panel = await openPanel(context, extensionId);
  await panel.evaluate(() => chrome.storage.local.set({ autoReject: false }));
  await expect(panel.getByRole("switch", { name: /Auto-reject on/ })).not.toBeChecked();
  await expect(panel.getByRole("switch", { name: /Auto-reject on/ })).toBeDisabled();
});

test("anthropic-messages: bare domain, one call per double click, cache, then Clear result", async ({ context, extensionId }) => {
  const provider = providerFor("anthropic-messages");
  const model = provider.defaultModel ?? "test-model";
  const fake = await fakeProvider(context, provider, { models: [model], delayMs: 300 });
  const policy = await servePolicy(context);
  const panel = await connected(context, extensionId, provider, model);
  const errors = pageErrors(panel);

  // No "https://", and a double submit while the first is still in flight.
  await panel.getByLabel("Link to a policy").fill("policy.scrutic.test/privacy");
  await panel.locator("#link-submit").dblclick();
  await panel.getByLabel("Link to a policy").press("Enter");
  await expect(panel.locator(".flag-title")).toHaveText("Sells your data", { timeout: 10_000 });
  await expect(panel.locator(".verdict")).toHaveText("High risk");
  expect(fake.scans).toBe(1);
  expect(fake.bodies[0]?.model).toBe(model);
  // The cost line appears only when the provider data has a price for the model.
  await expect(panel.locator(".footnote")).toContainText(provider.prices?.[model] ? "on your key" : `with ${model}`);

  // Scanning the same link again is served from the cache: no download, no API call.
  await panel.locator("#link-submit").click();
  await expect(panel.locator(".flag-title")).toBeVisible();
  expect([fake.scans, policy.count]).toEqual([1, 1]);

  // Clear result hides it and forgets it, so it doesn't come back.
  await panel.getByRole("button", { name: "Clear result" }).click();
  await expect(panel.locator("#result")).toBeHidden();
  await expect.poll(() => panel.evaluate(async () => Object.keys((await chrome.storage.local.get("scanCache")).scanCache ?? {}))).toEqual([]);
  await panel.waitForTimeout(500);
  await expect(panel.locator("#result")).toBeHidden();
  expect(errors).toEqual([]);
});

test("openai-chat: falls back to a prompted schema when JSON-schema output is refused", async ({ context, extensionId }) => {
  const provider = providerFor("openai-chat");
  const fake = await fakeProvider(context, provider, { models: ["test-model"], rejectJsonSchema: true });
  await servePolicy(context);
  const panel = await connected(context, extensionId, provider, "test-model");
  const errors = pageErrors(panel);

  await scanLink(panel, "https://policy.scrutic.test/privacy");
  await expect(panel.locator(".flag-title")).toHaveText("Sells your data", { timeout: 10_000 });
  // First try asked for strict JSON-schema output; the retry put the schema in the prompt.
  expect(fake.scans).toBe(2);
  expect(fake.bodies[0]).toHaveProperty("response_format");
  expect(fake.bodies[1]).not.toHaveProperty("response_format");
  expect(JSON.stringify(fake.bodies[1]?.messages)).toContain("JSON Schema");
  await expect(panel.locator(".footnote")).toContainText(`with test-model (${provider.name})`);
  await expect(panel.locator(".footnote")).not.toContainText("$");
  expect(errors).toEqual([]);
});

test("Cancel stops a link that is still downloading", async ({ context, extensionId }) => {
  const provider = providerFor("openai-chat");
  await fakeProvider(context, provider, { models: ["test-model"] });
  await context.route("https://slow.scrutic.test/**", () => undefined); // never answers
  const panel = await connected(context, extensionId, provider, "test-model");

  await scanLink(panel, "https://slow.scrutic.test/terms");
  await expect(panel.locator("#status-text")).toHaveText("Fetching the page…");
  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(panel.locator("#status")).toBeHidden();
  await expect(panel.locator("#link-submit")).toBeEnabled();
  await expect(panel.locator("#error")).toBeHidden();
});

test("a link that isn't a web address shows an error", async ({ context, extensionId }) => {
  const provider = providerFor("openai-chat");
  const fake = await fakeProvider(context, provider, { models: ["test-model"] });
  const panel = await connected(context, extensionId, provider, "test-model");
  await scanLink(panel, "not a link");
  await expect(panel.locator("#error")).toHaveText("That doesn't look like a web address.");
  expect(fake.scans).toBe(0);
});

const ORDINARY_PAGE = `<!doctype html><html><head><title>Banana bread</title></head><body>
  <main><h1>Easy banana bread</h1><p>Mash three ripe bananas, stir in butter, sugar and an egg, fold in the flour and bake for an hour.</p>
  <p>It keeps for three days in a tin, and freezes well. Try adding walnuts or chocolate chips for a change.</p></main>
  <footer><a href="/about">About</a> <a href="/legal/privacy">Privacy Policy</a> <a href="/terms">Terms of Use</a> <a href="https://elsewhere.example/">Partners</a></footer>
</body></html>`;

test("an ordinary page gets an instant answer without a model call, and can be scanned anyway", async ({ context, extensionId }) => {
  const provider = providerFor("openai-chat");
  const fake = await fakeProvider(context, provider, { models: ["test-model"] });
  await context.route("https://recipes.scrutic.test/**", (route) => route.fulfill({ contentType: "text/html", body: ORDINARY_PAGE }));
  const panel = await connected(context, extensionId, provider, "test-model");
  const errors = pageErrors(panel);

  await scanLink(panel, "https://recipes.scrutic.test/banana-bread");
  await expect(panel.locator(".not-policy .flag-title")).toHaveText("This doesn't look like a policy or terms");
  expect(fake.scans).toBe(0);

  await panel.getByRole("button", { name: "Scan it anyway" }).click();
  await expect(panel.locator(".verdict")).toHaveText("High risk", { timeout: 10_000 });
  expect(fake.scans).toBe(1);
  // The fake's sample flag quotes text that isn't on this page, so the quote check drops it.
  await expect(panel.locator(".footnote")).toContainText("1 flag was dropped");
  expect(errors).toEqual([]);
});

test("scanning a page that isn't a policy offers the policies it links to", async ({ context, extensionId }) => {
  // Let the settings tab that opens on install appear first, so it can't take over a blank tab below.
  await autoOpenedSettings(context, extensionId);
  const provider = providerFor("openai-chat");
  const fake = await fakeProvider(context, provider, { models: ["test-model"] });
  await context.route("https://recipes.scrutic.test/**", (route) => route.fulfill({ contentType: "text/html", body: ORDINARY_PAGE }));
  await servePolicy(context, "https://recipes.scrutic.test/legal");

  const site = await context.newPage();
  await site.goto("https://recipes.scrutic.test/banana-bread");
  // The panel shows the active tab of its window; a test page has no window, so point it at the site.
  const panel = await context.newPage();
  const tab = await site.evaluate(() => location.href).then(async (url) => {
    const probe = await openPanel(context, extensionId);
    const t = await probe.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0], url);
    await probe.close();
    return t;
  });
  await panel.addInitScript((t) => {
    chrome.tabs.query = () => Promise.resolve([t]);
  }, tab);
  await panel.goto(pageUrl(extensionId, "sidepanel"));
  await useProvider(panel, provider, { apiKey: "test-key", model: "test-model", baseUrl: "" });

  await panel.getByRole("button", { name: "Scan this page" }).click();
  await expect(panel.locator(".policy-link")).toHaveText(["Scan “Privacy Policy”", "Scan “Terms of Use”"]);
  expect(fake.scans).toBe(0);

  await panel.getByRole("button", { name: "Scan “Privacy Policy”" }).click();
  await expect(panel.locator(".flag-title").first()).toHaveText("Sells your data", { timeout: 10_000 });
  await expect(panel.locator(".doc-meta")).toContainText("recipes.scrutic.test");
  expect(fake.scans).toBe(1);
});
