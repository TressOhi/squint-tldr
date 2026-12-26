// The content script rejects cookie banners on real page loads.
import type { BrowserContext } from "@playwright/test";
import { autoOpenedSettings, expect, fakeProvider, pageUrl, providerFor, test, useProvider } from "./fixtures";

const PAGE = `<!doctype html><html><head><title>Shop</title></head><body>
  <h1>Welcome</h1>
  <div id="cookie-consent" style="position:fixed;bottom:0;left:0;right:0;padding:16px;background:#eee">
    We use cookies for analytics and advertising.
    <button id="accept" onclick="document.title='accepted'">Accept all</button>
    <button id="reject" onclick="document.title='rejected'; this.parentElement.remove()">Reject all</button>
  </div>
</body></html>`;

test("rejects a cookie banner on page load, and marks the toolbar icon rather than adding a badge", async ({ context }) => {
  await context.route("https://shop.scrutic.test/**", (route) => route.fulfill({ contentType: "text/html", body: PAGE }));
  const page = await context.newPage();
  await page.goto("https://shop.scrutic.test/");
  await expect(page).toHaveTitle("rejected", { timeout: 10_000 });

  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const action = () => worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "https://shop.scrutic.test/*" });
    const tabId = tab?.id ?? -1;
    return { title: await chrome.action.getTitle({ tabId }), badge: await chrome.action.getBadgeText({ tabId }) };
  });
  // The badge stays empty only when the ticked icon was drawn and set (the fallback is a badge).
  await expect.poll(action).toEqual({ title: "Scrutic: cookie banner rejected", badge: "" });
});

test("does nothing on a paused site", async ({ context, extensionId }) => {
  await context.route("https://paused.scrutic.test/**", (route) => route.fulfill({ contentType: "text/html", body: PAGE }));
  const settings = await autoOpenedSettings(context, extensionId);
  await settings.evaluate(() => chrome.storage.local.set({ pausedSites: ["paused.scrutic.test"] }));

  const page = await context.newPage();
  await page.goto("https://paused.scrutic.test/");
  await page.waitForTimeout(2000);
  await expect(page).toHaveTitle("Shop");
});

// A banner inside a closed shadow root: page scripts can't see in, but the extension
// can (chrome.dom.openOrClosedShadowRoot).
const CLOSED_PAGE = `<!doctype html><html><head><title>Front page</title></head><body>
  <h1>Front page</h1>
  <consent-modal>
    <button slot="primary-button" onclick="document.title='accepted'">Accept All</button>
    <button slot="secondary-button" onclick="document.title='rejected'"><span>Reject Optional Cookies</span></button>
  </consent-modal>
  <script>
    document.querySelector("consent-modal").attachShadow({ mode: "closed" }).innerHTML =
      '<div style="position:fixed;bottom:0;left:0;right:0;padding:16px;background:#fff">' +
      '<p>We use cookies to keep our services running and to show you relevant ads.</p>' +
      '<slot name="secondary-button"></slot><slot name="primary-button"></slot></div>';
  </script>
</body></html>`;

test("rejects a banner drawn by a closed web component", async ({ context }) => {
  await context.route("https://components.scrutic.test/**", (route) => route.fulfill({ contentType: "text/html", body: CLOSED_PAGE }));
  const page = await context.newPage();
  await page.goto("https://components.scrutic.test/");
  await expect(page).toHaveTitle("rejected", { timeout: 10_000 });
});

// Sites that show the banner before their scripts load, then show it again once they have,
// because the first rejection couldn't be saved.
const COMES_BACK = `<!doctype html><html><head><title>App</title></head><body>
  <h1>App</h1>
  <script>
    let shown = 0;
    function showBanner() {
      shown++;
      const b = document.createElement("div");
      b.id = "cookie-consent";
      b.style.cssText = "position:fixed;bottom:0;left:0;right:0;padding:16px;background:#eee";
      b.innerHTML = 'We use cookies for analytics and advertising. <button>Accept all</button> <button class="reject">Reject all</button>';
      b.querySelector(".reject").onclick = () => { b.remove(); document.title = "rejected " + shown; };
      document.body.append(b);
    }
    showBanner();
    setTimeout(showBanner, 3500); // the app has loaded and shows it again
  </script>
</body></html>`;

test("rejects a banner again when the site shows it a second time", async ({ context }) => {
  await context.route("https://app.scrutic.test/**", (route) => route.fulfill({ contentType: "text/html", body: COMES_BACK }));
  const page = await context.newPage();
  await page.goto("https://app.scrutic.test/");
  await expect(page).toHaveTitle("rejected 1", { timeout: 10_000 });
  await expect(page).toHaveTitle("rejected 2", { timeout: 10_000 });
  await expect(page.locator("#cookie-consent")).toHaveCount(0);
});

test("the side panel says what the rejected banner was asking for", async ({ context, extensionId }) => {
  const banner = `<!doctype html><html><head><title>News</title></head><body><h1>News</h1>
    <div id="consent" style="position:fixed;bottom:0;left:0;right:0;padding:16px;background:#eee">
      We and our 150 partners use cookies for personalised advertising and analytics.
      <button onclick="this.parentElement.remove()">Accept all</button>
      <button onclick="this.parentElement.remove(); document.title='rejected'">Reject all</button>
    </div></body></html>`;
  await context.route("https://news.scrutic.test/**", (route) => route.fulfill({ contentType: "text/html", body: banner }));
  const site = await context.newPage();
  await site.goto("https://news.scrutic.test/");
  await expect(site).toHaveTitle("rejected", { timeout: 10_000 });

  // Point the panel at the site's tab (a test page has no window for "active tab" to mean).
  const probe = await context.newPage();
  await probe.goto(pageUrl(extensionId, "sidepanel"));
  const tab = await probe.evaluate(async () => (await chrome.tabs.query({ url: "https://news.scrutic.test/*" }))[0]);
  const panel = await context.newPage();
  await panel.addInitScript((t) => { chrome.tabs.query = () => Promise.resolve([t]); }, tab);
  await panel.goto(pageUrl(extensionId, "sidepanel"));
  await expect(panel.locator("#cookie-title")).toHaveText("Cookie banner rejected");
  await expect(panel.locator("#cookie-detail")).toHaveText(
    "Chose “Reject all”. It wanted to share your data with 150 partners for personalised ads and analytics.",
  );
});

// ---------- the AI helper for banners the rules can't refuse ----------

const ODD_BANNER = `<!doctype html><html><head><title>Odd</title></head><body><h1>Odd</h1>
  <div id="cookie-consent" style="position:fixed;bottom:0;left:0;right:0;padding:16px;background:#eee">
    We and our 90 partners use cookies for personalised advertising.
    <button onclick="document.title='accepted'; this.parentElement.remove()">Accept all</button>
    <button onclick="document.title='minimal'; this.parentElement.remove()">Keep it minimal</button>
  </div></body></html>`;

async function withAiHelper(context: BrowserContext, extensionId: string, plan: { switch_off: number[]; click: number }) {
  const provider = providerFor("openai-chat");
  const fake = await fakeProvider(context, provider, { models: ["m1"], analysis: plan });
  const setup = await autoOpenedSettings(context, extensionId);
  await useProvider(setup, provider, { apiKey: "sk-test", model: "m1", baseUrl: "" });
  await setup.evaluate(() => chrome.storage.local.set({ aiBanners: true }));
  await context.route("https://odd.scrutic.test/**", (route) => route.fulfill({ contentType: "text/html", body: ODD_BANNER }));
  return fake;
}

test("the AI helper refuses a banner the rules don't know, then remembers the route", async ({ context, extensionId }) => {
  const fake = await withAiHelper(context, extensionId, { switch_off: [], click: 1 });
  const site = await context.newPage();
  await site.goto("https://odd.scrutic.test/");
  await expect(site).toHaveTitle("minimal", { timeout: 15_000 });
  expect(fake.scans).toBe(1);
  expect(JSON.stringify(fake.bodies[0])).toContain('1: button \\"Keep it minimal\\"');

  // Next visit: the remembered route, no model call.
  await site.reload();
  await expect(site).toHaveTitle("minimal", { timeout: 15_000 });
  expect(fake.scans).toBe(1);
});

test("the AI helper can't make Scrutic accept", async ({ context, extensionId }) => {
  const fake = await withAiHelper(context, extensionId, { switch_off: [], click: 0 });
  const site = await context.newPage();
  await site.goto("https://odd.scrutic.test/");
  await expect.poll(() => fake.scans, { timeout: 15_000 }).toBe(1);
  await site.waitForTimeout(1500);
  await expect(site).toHaveTitle("Odd");
});

test("the AI helper is off unless turned on", async ({ context, extensionId }) => {
  const provider = providerFor("openai-chat");
  const fake = await fakeProvider(context, provider, { models: ["m1"], analysis: { switch_off: [], click: 1 } });
  const setup = await autoOpenedSettings(context, extensionId);
  await useProvider(setup, provider, { apiKey: "sk-test", model: "m1", baseUrl: "" });
  await context.route("https://odd.scrutic.test/**", (route) => route.fulfill({ contentType: "text/html", body: ODD_BANNER }));
  const site = await context.newPage();
  await site.goto("https://odd.scrutic.test/");
  await site.waitForTimeout(6000);
  await expect(site).toHaveTitle("Odd");
  expect(fake.scans).toBe(0);
});
