// Runs the real cookie rejecter against fixture banners in Chromium. Each fixture records
// which buttons were clicked, so we can assert it chose the private option and nothing else.
import { buildSync } from "esbuild";
import { expect, test, type Page } from "@playwright/test";

const bundle = buildSync({
  entryPoints: ["src/content/reject.ts"],
  bundle: true,
  format: "iife",
  globalName: "ScruticReject",
  write: false,
  target: "chrome116",
}).outputFiles[0]?.text ?? "";

interface Outcome {
  cmp: string;
  method: string;
  switched: number;
}

const RECORD_CLICKS = `<script>
  window.clicked = [];
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-id]");
    if (t) window.clicked.push(t.dataset.id);
  }, true);
</script>`;

async function run(page: Page, html: string): Promise<{ outcome: Outcome | null; clicked: string[] }> {
  await page.setContent(`<!doctype html><html><body>${RECORD_CLICKS}${html}</body></html>`);
  await page.addScriptTag({ content: bundle });
  return page.evaluate(async () => {
    const w = window as unknown as {
      ScruticReject: { tryReject: (d: Document, o: { settleMs: number }) => Promise<Outcome | null> };
      clicked: string[];
    };
    const outcome = await w.ScruticReject.tryReject(document, { settleMs: 50 });
    return { outcome, clicked: w.clicked };
  });
}

const banner = (inner: string, attrs = 'id="cookie-banner"') =>
  `<div ${attrs} style="position:fixed;bottom:0;left:0;right:0;padding:16px;background:#eee">
     We use cookies to improve your experience and for advertising. ${inner}
   </div>`;

test("OneTrust: clicks Reject All", async ({ page }) => {
  const { outcome, clicked } = await run(page, `
    <div id="onetrust-banner-sdk"><p>We use cookies.</p>
      <button id="onetrust-accept-btn-handler" data-id="accept">Accept All Cookies</button>
      <button id="onetrust-reject-all-handler" data-id="reject">Reject All</button>
    </div>`);
  expect(outcome).toEqual({ cmp: "OneTrust", method: "reject_all", switched: 0 });
  expect(clicked).toEqual(["reject"]);
});

test("OneTrust without a reject button: opens settings, switches categories off, saves", async ({ page }) => {
  const { outcome, clicked } = await run(page, `
    <div id="onetrust-banner-sdk"><p>We use cookies.</p>
      <button id="onetrust-accept-btn-handler" data-id="accept">Accept All Cookies</button>
      <button id="onetrust-pc-btn-handler" data-id="settings"
        onclick="document.getElementById('onetrust-pc-sdk').style.display='block'">Cookie Settings</button>
    </div>
    <div id="onetrust-pc-sdk" style="display:none">
      <label>Strictly necessary <input type="checkbox" checked disabled data-id="necessary"></label>
      <label>Performance <input type="checkbox" checked data-id="performance"></label>
      <label>Targeting <input type="checkbox" checked data-id="targeting"></label>
      <label>Functional <input type="checkbox" data-id="functional"></label>
      <button id="accept-recommended-btn-handler" data-id="allow-all">Allow All</button>
      <button class="save-preference-btn-handler" data-id="save">Confirm My Choices</button>
    </div>`);
  expect(outcome).toEqual({ cmp: "OneTrust", method: "settings", switched: 2 });
  expect(clicked).toEqual(["settings", "performance", "targeting", "save"]);
  expect(await page.isChecked("[data-id=necessary]")).toBe(true);
});

test("Cookiebot: clicks Deny", async ({ page }) => {
  const { outcome, clicked } = await run(page, `
    <div id="CybotCookiebotDialog"><p>This website uses cookies.</p>
      <button id="CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll" data-id="accept">Allow all</button>
      <button id="CybotCookiebotDialogBodyButtonDecline" data-id="deny">Deny</button>
    </div>`);
  expect(outcome?.cmp).toBe("Cookiebot");
  expect(clicked).toEqual(["deny"]);
});

test("Usercentrics inside a shadow root", async ({ page }) => {
  const { outcome, clicked } = await run(page, `
    <div id="usercentrics-root"></div>
    <script>
      const root = document.getElementById("usercentrics-root").attachShadow({ mode: "open" });
      root.innerHTML = '<div data-testid="uc-default-banner">We use cookies.' +
        '<button data-testid="uc-accept-all-button" data-id="accept">Accept All</button>' +
        '<button data-testid="uc-deny-all-button" data-id="deny">Deny</button></div>';
      root.addEventListener("click", (e) => { const t = e.target.closest("[data-id]"); if (t) window.clicked.push(t.dataset.id); }, true);
    </script>`);
  expect(outcome?.cmp).toBe("Usercentrics");
  expect(clicked).toEqual(["deny"]);
});

test("unknown banner: finds Reject all by its label", async ({ page }) => {
  const { outcome, clicked } = await run(page, banner(`
    <button data-id="accept">Accept all</button>
    <button data-id="reject">Reject all</button>`));
  expect(outcome?.cmp).toBe("generic");
  expect(clicked).toEqual(["reject"]);
});

test("unknown banner in German", async ({ page }) => {
  const { clicked } = await run(page, banner(`
    <button data-id="accept">Alle akzeptieren</button>
    <button data-id="reject">Alle ablehnen</button>`));
  expect(clicked).toEqual(["reject"]);
});

test("accept-only banner: never accepts", async ({ page }) => {
  const { outcome, clicked } = await run(page, banner(`<button data-id="accept">Accept</button><button data-id="ok">Got it</button>`));
  expect(outcome).toBeNull();
  expect(clicked).toEqual([]);
});

test("banner with only Accept and Manage: opens settings, switches off, saves", async ({ page }) => {
  const { outcome, clicked } = await run(page, banner(`
    <button data-id="accept">Accept</button>
    <button data-id="settings" onclick="document.querySelector('#prefs').hidden = false">Manage preferences</button>
    <div id="prefs" hidden>
      <label>Strictly necessary <input type="checkbox" checked disabled data-id="necessary"></label>
      <label>Analytics <input type="checkbox" checked data-id="analytics"></label>
      <label>Advertising <input type="checkbox" checked data-id="ads"></label>
      <button data-id="accept-all">Accept all</button>
      <button data-id="save">Save preferences</button>
    </div>`));
  expect(outcome).toEqual({ cmp: "generic", method: "settings", switched: 2 });
  expect(clicked).toEqual(["settings", "analytics", "ads", "save"]);
});

test("settings that offer Reject all: rejects there", async ({ page }) => {
  const { outcome, clicked } = await run(page, banner(`
    <button data-id="accept">Accept</button>
    <button data-id="settings" onclick="document.querySelector('#prefs').hidden = false">Cookie settings</button>
    <div id="prefs" hidden><button data-id="reject">Reject all</button><button data-id="save">Save</button></div>`));
  expect(outcome).toEqual({ cmp: "generic", method: "reject_all", switched: 0 });
  expect(clicked).toEqual(["settings", "reject"]);
});

test("settings with no save button: switches nothing", async ({ page }) => {
  const { outcome, clicked } = await run(page, banner(`
    <button data-id="accept">Accept</button>
    <button data-id="settings" onclick="document.querySelector('#prefs').hidden = false">Manage preferences</button>
    <div id="prefs" hidden><label>Analytics <input type="checkbox" checked data-id="analytics"></label></div>`));
  expect(outcome).toBeNull();
  expect(clicked).toEqual(["settings"]);
});

test("never follows a reject link that leaves the page", async ({ page }) => {
  const { outcome, clicked } = await run(page, banner(`<a href="https://example.com/opt-out" data-id="link">Reject all</a>`));
  expect(outcome).toBeNull();
  expect(clicked).toEqual([]);
});

// Web apps often render the banner deep inside their own markup, with generated class names and
// no cookie-ish id, class or role, and label the button without the word "cookies".
test("app-style banner nested in the page: clicks Reject non-essential", async ({ page }) => {
  const { outcome, clicked } = await run(page, `
    <div id="root"><div class="x1"><div class="x2">
      <div class="a8f" style="position:fixed;bottom:16px;left:16px;right:16px;padding:16px;background:#222;color:#fff">
        <div class="b2c"><h2>We use cookies</h2>
          <p>We use cookies to help this site function, understand service usage, and support marketing efforts.</p></div>
        <div class="c7d">
          <button data-id="manage">Manage Cookies</button>
          <button data-id="reject">Reject non-essential</button>
          <button data-id="accept">Accept all</button>
        </div>
      </div>
    </div></div></div>`);
  expect(outcome).toEqual({ cmp: "generic", method: "reject_all", switched: 0 });
  expect(clicked).toEqual(["reject"]);
});

// Sites built from web components can put the banner inside a component that is
// itself inside another component's shadow root.
test("banner in a nested shadow root: clicks Reject Optional Cookies", async ({ page }) => {
  const { outcome, clicked } = await run(page, `
    <app-shell></app-shell>
    <script>
      const outer = document.querySelector("app-shell").attachShadow({ mode: "open" });
      outer.innerHTML = '<main>Front page</main><cookie-banner-x style="position:fixed;bottom:0;left:0;right:0"></cookie-banner-x>';
      const inner = outer.querySelector("cookie-banner-x").attachShadow({ mode: "open" });
      inner.innerHTML = '<section><p>We use cookies to improve your experience and to show you relevant ads.</p>' +
        '<button id="accept">Accept All</button><button id="reject">Reject Optional Cookies</button></section>';
      for (const b of inner.querySelectorAll("button")) b.addEventListener("click", () => window.clicked.push(b.id));
    </script>`);
  expect(outcome).toEqual({ cmp: "generic", method: "reject_all", switched: 0 });
  expect(clicked).toEqual(["reject"]);
});

// The buttons are ordinary page elements placed into a web component's slots; the
// component's shadow root draws the fixed box and the "We use cookies" text around them.
test("buttons slotted into a component that draws the banner: clicks Reject Optional Cookies", async ({ page }) => {
  const { outcome, clicked } = await run(page, `
    <consent-modal>
      <button slot="primary-button" data-id="accept">Accept All</button>
      <button slot="secondary-button" data-id="reject"><span><span>Reject Optional Cookies</span></span></button>
    </consent-modal>
    <script>
      document.querySelector("consent-modal").attachShadow({ mode: "open" }).innerHTML =
        '<div style="position:fixed;bottom:0;left:0;right:0;padding:16px;background:#fff">' +
        '<p>We use cookies to keep our services running and to show you relevant ads.</p>' +
        '<slot name="secondary-button"></slot><slot name="primary-button"></slot></div>';
    </script>`);
  expect(outcome).toEqual({ cmp: "generic", method: "reject_all", switched: 0 });
  expect(clicked).toEqual(["reject"]);
});

// "Reject all" is bold text wired up as a button by the site's script.
test("a Reject all that is clickable text, not a button", async ({ page }) => {
  const { outcome, clicked } = await run(page, `
    <div id="modal-cookies" style="position:fixed;inset:20% 20%;background:#fff;padding:20px">
      <p><strong>Cookies Policy</strong></p><p>We use our own cookies, as well as those of third parties.</p>
      <span class="button" style="cursor:pointer" data-action="click->cookie-manager#acceptAll" data-id="accept">Accept all</span>
      <strong style="cursor:pointer" data-action="click->cookie-manager#rejectAll" data-id="reject">Reject all</strong>
      <strong style="cursor:pointer" data-action="click->cookie-manager#configure" data-id="manage">Manage Settings</strong>
    </div>`);
  expect(outcome).toEqual({ cmp: "generic", method: "reject_all", switched: 0 });
  expect(clicked).toEqual(["reject"]);
});

test("text that only says Reject all, but isn't clickable, is left alone", async ({ page }) => {
  const { outcome, clicked } = await run(page, banner(`<p data-id="text">Reject all</p><button data-id="accept">Accept</button>`));
  expect(outcome).toBeNull();
  expect(clicked).toEqual([]);
});

// Google Funding Choices with "Do not consent" switched off by the site: the private route is
// Manage options, then switch off the legitimate-interest toggles Google turns on, then confirm.
test("Google Funding Choices without Do not consent: Manage options, switch off, confirm", async ({ page }) => {
  const { outcome, clicked } = await run(page, `
    <div class="fc-consent-root" style="position:fixed;inset:10%;background:#fff">
      <div class="fc-dialog-container">
        <p>This site asks for consent to use your data. Your personal data may be shared with 211 partners.</p>
        <button class="fc-cta-manage-options" data-id="manage"
          onclick="document.querySelector('.fc-preferences').hidden = false">Manage options</button>
        <button class="fc-cta-consent" data-id="consent">Consent</button>
        <div class="fc-preferences" hidden>
          <label>Personalised advertising <input type="checkbox" class="fc-preference-consent" data-id="ads-consent"></label>
          <label>Legitimate interest <input type="checkbox" class="fc-preference-legitimate-interest" checked data-id="ads-li"></label>
          <label>Measurement <input type="checkbox" class="fc-preference-consent" data-id="measure-consent"></label>
          <label>Legitimate interest <input type="checkbox" class="fc-preference-legitimate-interest" checked data-id="measure-li"></label>
          <button class="fc-confirm-choices" data-id="confirm">Confirm choices</button>
        </div>
      </div>
    </div>
    <label>Remember me on this site <input type="checkbox" checked data-id="unrelated"></label>`);
  expect(outcome).toEqual({ cmp: "Google Funding Choices", method: "settings", switched: 2 });
  expect(clicked).toEqual(["manage", "ads-li", "measure-li", "confirm"]);
  expect(await page.isChecked("[data-id=unrelated]")).toBe(true);
});

// Google's own sites (AI Studio and others): "No thanks" isn't a reject label in general, but here
// the button's class says what it does.
test("Google's cookie bar: No thanks", async ({ page }) => {
  const { outcome, clicked } = await run(page, `
    <div class="glue-cookie-notification-bar visible" role="region" style="position:fixed;bottom:0;left:0;right:0">
      <p>Google AI Studio uses cookies to deliver and enhance the quality of its services and to analyze traffic.</p>
      <button class="glue-cookie-notification-bar__accept" data-id="accept">Agree</button>
      <button class="glue-cookie-notification-bar__reject" data-id="reject">No thanks</button>
    </div>`);
  expect(outcome).toEqual({ cmp: "Google", method: "reject_all", switched: 0 });
  expect(clicked).toEqual(["reject"]);
});

test("a Decline button in ordinary page content is left alone, even on a page about cookies", async ({ page }) => {
  const { outcome, clicked } = await run(page, `
    <main><h1>Our cookie policy</h1><p>This page explains how we use cookies.</p>
      <div><p>Invitation to the cookie tasting event</p><button data-id="decline">Decline</button></div>
    </main>`);
  expect(outcome).toBeNull();
  expect(clicked).toEqual([]);
});

test("ignores dialogs that aren't about cookies", async ({ page }) => {
  const { outcome, clicked } = await run(page, `
    <div role="dialog">Subscribe to our newsletter! Read our privacy policy.
      <button data-id="decline">Decline</button>
    </div>`);
  expect(outcome).toBeNull();
  expect(clicked).toEqual([]);
});

test("ignores hidden banners", async ({ page }) => {
  const { outcome } = await run(page, banner(`<button data-id="reject">Reject all</button>`, 'id="cookie-banner" hidden'));
  expect(outcome).toBeNull();
});

// ---------- confirming the banner actually went ----------

async function runConfirmed(page: Page, html: string): Promise<{ outcome: Outcome | null; clicked: string[] }> {
  await page.setContent(`<!doctype html><html><body>${RECORD_CLICKS}${html}</body></html>`);
  await page.addScriptTag({ content: bundle });
  return page.evaluate(async () => {
    const w = window as unknown as {
      ScruticReject: { rejectAndConfirm: (d: Document, o: object) => Promise<Outcome | null> };
      clicked: string[];
    };
    const outcome = await w.ScruticReject.rejectAndConfirm(document, { settleMs: 50, confirmMs: 300, tries: 4 });
    return { outcome, clicked: w.clicked };
  });
}

test("a banner that closes on the first click is reported once", async ({ page }) => {
  const { outcome, clicked } = await runConfirmed(page, banner(
    `<button data-id="reject" onclick="document.getElementById('cookie-banner').remove()">Reject all</button>`));
  expect(outcome).toEqual({ cmp: "generic", method: "reject_all", switched: 0 });
  expect(clicked).toEqual(["reject"]);
});

// Sites that render the banner before their scripts load: the button ignores clicks at first.
test("clicks again when the button ignored the first click, and reports only once it's gone", async ({ page }) => {
  const { outcome, clicked } = await runConfirmed(page, `${banner(`<button data-id="reject">Reject all</button>`)}
    <script>
      setTimeout(() => {
        document.querySelector("[data-id=reject]").onclick = () => document.getElementById("cookie-banner").remove();
      }, 450);
    </script>`);
  expect(outcome).toEqual({ cmp: "generic", method: "reject_all", switched: 0 });
  expect(clicked.length).toBeGreaterThan(1);
  expect(await page.locator("#cookie-banner").count()).toBe(0);
});

test("a banner that never goes isn't reported as handled", async ({ page }) => {
  const { outcome, clicked } = await runConfirmed(page, banner(`<button data-id="reject">Reject all</button>`));
  expect(outcome).toBeNull();
  expect(clicked).toEqual(["reject", "reject", "reject", "reject"]);
});
