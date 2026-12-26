// Finds a cookie banner in a document and picks the most private option.
// Runs as-is in tests against fixture pages; the one extension API (for closed shadow roots) is
// optional.
//
// Order: known consent tools first (precise selectors), then any banner-shaped element whose
// buttons say "Reject all" or similar. It never clicks anything that accepts.
import { CMPS, type Cmp } from "./cmps";
import rejectPhrases from "./data/reject-phrases.json" with { type: "json" };
import { readConsentAsk, type ConsentAsk } from "../core/documents/consent-ask";
import { isAcceptLabel, isSaveLabel, isSettingsLabel } from "../core/consent/labels";

export interface RejectOutcome {
  cmp: string;
  method: "reject_all" | "settings" | "ai";
  switched: number;
  /** What the banner asked for, when its text said (rejectAndConfirm only). */
  asked?: ConsentAsk;
}

export interface ConfirmOptions extends RejectOptions {
  /** How long to wait for the banner to go after a click. */
  confirmMs?: number;
  /** Clicks to try before giving up on a banner that stays. */
  tries?: number;
}

/**
 * Rejects the banner and makes sure it actually went. Sites that render the banner before their
 * scripts load show a button that ignores clicks for a moment, so a click alone isn't proof:
 * if the clicked button is still showing after `confirmMs`, click again, up to `tries` times.
 * Returns null if the banner never went, so it isn't reported as handled.
 */
export async function rejectAndConfirm(doc: Document, opts: ConfirmOptions = {}): Promise<RejectOutcome | null> {
  const { confirmMs = 1500, tries = 4 } = opts;
  let asked: ConsentAsk | undefined;
  for (let i = 0; i < tries; i++) {
    lastClicked = null;
    lastBannerText = "";
    const found = await tryReject(doc, opts);
    if (!found) return null;
    // Read on the first try, from the text noted just before the click.
    asked ??= readConsentAsk(lastBannerText);
    const outcome = asked.partners || asked.purposes.length > 0 ? { ...found, asked } : found;
    // A consent iframe is removed when the banner closes, and this script with it, so it can't
    // wait to see; report straight away.
    if (opts.consentFrame) return outcome;
    const clicked = lastClicked as HTMLElement | null;
    if (!clicked || (await gone(clicked, confirmMs))) return outcome;
  }
  return null;
}

/** Waits up to `ms` for `el` to leave the page or stop showing. */
async function gone(el: HTMLElement, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await sleep(100);
    if (!el.isConnected || !isVisible(el)) return true;
  }
  return false;
}

export interface RejectOptions {
  /** True when running inside a consent iframe: the whole frame counts as the banner. */
  consentFrame?: boolean;
  /** How long to wait for a preferences panel to open. */
  settleMs?: number;
}

// Whole-label patterns (regex fragments), grouped by language. Add new phrasings there.
const REJECT_PHRASES = Object.values(rejectPhrases).flat();
export const REJECT_LABEL = new RegExp(`^(${REJECT_PHRASES.join("|")})[.!]?$`, "iu");
const ACCEPTS = /\b(accept|agree|allow all|got it|okay)\b|^ok$/i;
const STILL_REJECTS = /without|do not|don't|necessary|essential|required/i;
const BANNER_WORDS = /cookie|consent|gdpr|tracking technolog|trackers|datenschutz/i;

export function isRejectLabel(label: string): boolean {
  const text = label.replace(/\s+/g, " ").trim();
  if (!text || text.length > 60 || !REJECT_LABEL.test(text)) return false;
  return !ACCEPTS.test(text) || STILL_REJECTS.test(text);
}

export async function tryReject(doc: Document, opts: RejectOptions = {}): Promise<RejectOutcome | null> {
  for (const cmp of CMPS) {
    const outcome = await tryCmp(doc, cmp, opts.settleMs ?? 700);
    if (outcome) return outcome;
  }

  if (opts.consentFrame) {
    const btn = findRejectButton(doc.body);
    if (!btn) return null;
    noteBanner(doc.body);
    click(btn);
    return { cmp: doc.location.hostname, method: "reject_all", switched: 0 };
  }

  for (const banner of findBanners(doc)) {
    const btn = findRejectButton(banner);
    if (btn) {
      noteBanner(banner);
      click(btn);
      return { cmp: "generic", method: "reject_all", switched: 0 };
    }
  }

  const btn = findOverlayRejectButton(doc);
  if (btn) {
    click(btn);
    return { cmp: "generic", method: "reject_all", switched: 0 };
  }

  for (const banner of findBanners(doc)) {
    const outcome = await rejectViaGenericSettings(doc, banner, opts.settleMs ?? 700);
    if (outcome) return outcome;
  }
  return null;
}

/**
 * For banners with no reject button, only "Accept" and "Manage settings": open the settings,
 * then reject there if it offers that, otherwise switch every optional toggle off and save.
 * A banner already showing its settings (toggles and a save button) goes straight to that step.
 */
async function rejectViaGenericSettings(doc: Document, banner: Element, settleMs: number): Promise<RejectOutcome | null> {
  const here = switchOffAndSave(banner);
  if (here) return here;

  const open = firstClickable(banner, isSettingsLabel);
  if (!open) return null;
  noteBanner(banner);
  click(open);
  await sleep(settleMs);

  // The settings may open in the same box or in a new one.
  const panels = [...(banner.isConnected ? [banner] : []), ...findBanners(doc).filter((b) => b !== banner)];
  for (const panel of panels) {
    const reject = findRejectButton(panel);
    if (reject) {
      click(reject);
      return { cmp: "generic", method: "reject_all", switched: 0 };
    }
  }
  for (const panel of panels) {
    const outcome = switchOffAndSave(panel);
    if (outcome) return outcome;
  }
  return null;
}

/** A settings screen: switch on toggles off, then press its save button. Null if it has no save. */
function switchOffAndSave(panel: Element): RejectOutcome | null {
  const save = firstClickable(panel, isSaveLabel);
  const boxes = toggles(panel);
  if (!save || boxes.length === 0) return null;
  let switched = 0;
  for (const t of boxes) if (t.on && !t.locked && switchOff(t.el)) switched++;
  click(save);
  return { cmp: "generic", method: "settings", switched };
}

export interface Toggle {
  el: HTMLElement;
  label: string;
  on: boolean;
  locked: boolean;
}

const TOGGLE_SELECTOR = "input[type=checkbox], [role=switch], [role=checkbox]";

/** Consent toggles in a panel. Sites often hide the real checkbox behind a drawn slider, so a
 * toggle counts if it or its label is showing. */
export function toggles(scope: ParentNode): Toggle[] {
  return [...scope.querySelectorAll<HTMLElement>(TOGGLE_SELECTOR)].flatMap((el) => {
    const shown = isVisible(el) || [...((el as HTMLInputElement).labels ?? [])].some(isVisible) || (el.parentElement && isVisible(el.parentElement));
    if (!shown) return [];
    const on = el instanceof HTMLInputElement ? el.checked : el.getAttribute("aria-checked") === "true";
    const locked = (el instanceof HTMLInputElement && el.disabled) || el.getAttribute("aria-disabled") === "true";
    return [{ el, label: toggleLabel(el), on, locked }];
  });
}

function isOn(el: HTMLElement): boolean {
  return el instanceof HTMLInputElement ? el.checked : el.getAttribute("aria-checked") === "true";
}

/** Clicks a toggle that is on, and checks it went off (trying its label if the input ignores it). */
export function switchOff(el: HTMLElement): boolean {
  if (!isOn(el)) return false;
  el.click();
  if (isOn(el) && el instanceof HTMLInputElement) el.labels?.[0]?.click();
  return !isOn(el);
}

function toggleLabel(el: HTMLElement): string {
  const own = el.getAttribute("aria-label") ?? (el instanceof HTMLInputElement ? el.labels?.[0]?.innerText : "") ?? "";
  if (own.trim()) return tidy(own);
  const by = el.getAttribute("aria-labelledby");
  const labelled = by ? el.ownerDocument.getElementById(by)?.innerText : "";
  if (labelled?.trim()) return tidy(labelled);
  // Otherwise the text of the row it sits in.
  for (let p = el.parentElement, i = 0; p && i < 4; p = p.parentElement, i++) {
    const text = tidy(p.innerText);
    if (text) return text;
  }
  return "";
}

const tidy = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, 80);

export interface Clickable {
  el: HTMLElement;
  label: string;
}

/**
 * Visible things in `scope` a person could press, with their labels, in document order: real
 * buttons and in-page links first, then short text elements the page made clickable.
 */
export function* clickables(scope: ParentNode, { textButtons = true } = {}): Generator<Clickable> {
  for (const el of scope.querySelectorAll<HTMLElement>(BUTTON_SELECTOR)) {
    if (!isVisible(el)) continue;
    if (el instanceof HTMLAnchorElement && !isInPageLink(el)) continue;
    const label = tidy(el instanceof HTMLInputElement ? el.value : el.innerText || el.getAttribute("aria-label") || "");
    if (label) yield { el, label };
  }
  if (!textButtons) return;
  for (const el of scope.querySelectorAll<HTMLElement>(TEXT_SELECTOR)) {
    if (el.closest(BUTTON_SELECTOR) || el.querySelector(BUTTON_SELECTOR) || el.querySelector(TOGGLE_SELECTOR)) continue;
    const label = tidy(el.innerText);
    if (!label || label.length > 40 || !isVisible(el) || !looksClickable(el)) continue;
    yield { el, label };
  }
}

function firstClickable(scope: ParentNode, test: (label: string) => boolean): HTMLElement | null {
  for (const { el, label } of clickables(scope)) if (test(label) && !isAcceptLabel(label)) return el;
  return null;
}

/**
 * For banners the selectors miss (no telling id, class or role, nested deep inside an app's
 * markup): start from any button labelled "Reject…" and accept it only if it sits in a fixed or
 * sticky overlay whose text is about cookies. The overlay check keeps us away from ordinary
 * "Decline" buttons in page content.
 */
function findOverlayRejectButton(doc: Document): HTMLElement | null {
  for (const root of [doc.body, ...openShadowRoots(doc)]) {
    for (const btn of rejectButtons(root)) {
      // "Reject optional cookies" says what it's about by itself.
      let aboutCookies = BANNER_WORDS.test(btn.innerText);
      let overlay = false;
      for (let el = displayParent(btn); el && el !== doc.body; el = displayParent(el)) {
        if (!aboutCookies) {
          const text = (el instanceof HTMLElement ? el.innerText : "") || el.textContent || "";
          if (text.length > 6000) break;
          aboutCookies = BANNER_WORDS.test(text) || BANNER_WORDS.test(el.localName);
        }
        overlay ||= isOverlay(el) || hostsOverlay(el);
        if (aboutCookies && overlay) {
          noteBanner(el);
          return btn;
        }
      }
    }
  }
  return null;
}

/**
 * The parent as the page is displayed: an element placed into a web component's <slot> is shown
 * inside that component's shadow root, so go to the slot rather than the light-DOM parent, and
 * from the top of a shadow root to its host. (For closed shadow roots the browser hides the slot,
 * so this falls back to the light-DOM parent, and hostsOverlay looks inside instead.)
 */
const displayParent = (el: Element): Element | null =>
  el.assignedSlot ?? el.parentElement ?? ((el.parentNode as ShadowRoot | null)?.host ?? null);

const OVERLAY_SELECTOR = "[role=dialog],[role=alertdialog],[aria-modal=true],dialog";

function isOverlay(el: Element): boolean {
  const { position } = getComputedStyle(el);
  return position === "fixed" || position === "sticky" || el.matches(OVERLAY_SELECTOR);
}

/** A web component whose shadow root draws a dialog or a fixed box around its slotted content. */
function hostsOverlay(el: Element): boolean {
  const shadow = shadowRootOf(el);
  if (!shadow) return false;
  if (shadow.querySelector(OVERLAY_SELECTOR)) return true;
  // The box is usually the shadow root's top element or just inside it. (":scope" selectors
  // match nothing on a shadow root, so walk the children.)
  const near = [...shadow.children].flatMap((child) => [child, ...child.children]).slice(0, 50);
  return near.some(isOverlay);
}

async function tryCmp(doc: Document, cmp: Cmp, settleMs: number): Promise<RejectOutcome | null> {
  const root: ParentNode | null | undefined = cmp.shadowHost ? doc.querySelector(cmp.shadowHost)?.shadowRoot : doc;
  if (!root) return null;
  const container = root.querySelector(cmp.detect);
  if (!container || !isVisible(container)) return null;
  noteBanner(container);

  const direct = firstVisible(root, cmp.reject) ?? findRejectButton(container);
  if (direct) {
    click(direct);
    return { cmp: cmp.name, method: "reject_all", switched: 0 };
  }
  if (cmp.settings && cmp.save) return rejectViaSettings(root, cmp, cmp.settings, cmp.save, settleMs);
  return null;
}

/** Opens "manage preferences", switches off every optional category and saves. */
async function rejectViaSettings(
  root: ParentNode,
  cmp: Cmp,
  settings: string,
  save: string[],
  settleMs: number,
): Promise<RejectOutcome | null> {
  const open = firstVisible(root, [settings]);
  if (!open) return null;
  click(open);
  await sleep(settleMs);

  const panel = (cmp.panel ? root.querySelector(cmp.panel) : null) ?? root;
  const panelReject = firstVisible(panel, cmp.reject) ?? findRejectButton(panel);
  if (panelReject) {
    click(panelReject);
    return { cmp: cmp.name, method: "reject_all", switched: 0 };
  }

  let switched = 0;
  for (const box of panel.querySelectorAll<HTMLInputElement>("input[type=checkbox]:checked:not(:disabled)")) {
    box.click();
    if (!box.checked) switched++;
  }
  for (const sw of panel.querySelectorAll<HTMLElement>("[role=switch][aria-checked=true]:not([aria-disabled=true])")) {
    sw.click();
    if (sw.getAttribute("aria-checked") !== "true") switched++;
  }
  const saveBtn = firstVisible(panel, save);
  if (!saveBtn) return null;
  click(saveBtn);
  return { cmp: cmp.name, method: "settings", switched };
}

const BANNER_SELECTOR = [
  "[role=dialog]", "[role=alertdialog]", "[aria-modal=true]", "[aria-label*=cookie i]", "[aria-label*=consent i]",
  "[id*=cookie i]", "[class*=cookie i]", "[id*=consent i]", "[class*=consent i]", "[id*=gdpr i]", "[class*=gdpr i]",
].join(",");

export function findBanners(doc: Document): Element[] {
  const found = new Set<Element>();
  for (const root of [doc, ...openShadowRoots(doc)]) {
    for (const el of root.querySelectorAll(BANNER_SELECTOR)) found.add(el);
  }
  // Fixed or sticky boxes at the top level are often banners too.
  for (const el of doc.body.children) {
    const { position } = getComputedStyle(el);
    if (position === "fixed" || position === "sticky") found.add(el);
  }
  return [...found].filter((el) => {
    if (!isVisible(el)) return false;
    const text = el instanceof HTMLElement ? el.innerText : el.textContent;
    return text.length > 20 && text.length < 6000 && BANNER_WORDS.test(text);
  });
}

/** The reject control in a banner or consent panel; text elements count, since the scope is known. */
export function findRejectButton(scope: ParentNode): HTMLElement | null {
  for (const el of rejectButtons(scope, { textButtons: true })) return el;
  return null;
}

const BUTTON_SELECTOR = "button, [role=button], input[type=button], input[type=submit], a";
/** Text elements some sites wire up as buttons (a <span> or <strong> with a click handler). */
const TEXT_SELECTOR = "span, strong, b, div, p, li, label";

/** Visible, clickable elements in `scope` whose label rejects cookies, in document order. */
function* rejectButtons(scope: ParentNode, { textButtons = false } = {}): Generator<HTMLElement> {
  for (const { el, label } of clickables(scope, { textButtons })) if (isRejectLabel(label)) yield el;
}

/** A text element the page treats as a button: pointer cursor, a click handler, or focusable. */
function looksClickable(el: HTMLElement): boolean {
  return (
    getComputedStyle(el).cursor === "pointer" ||
    el.hasAttribute("onclick") ||
    /\bclick\b/.test(el.dataset.action ?? "") ||
    el.tabIndex >= 0
  );
}

/** Links that navigate somewhere else are never clicked. */
function isInPageLink(a: HTMLAnchorElement): boolean {
  if (a.getAttribute("role") === "button") return true;
  const href = a.getAttribute("href");
  return !href || href.startsWith("#") || href.startsWith("javascript:");
}

/**
 * An element's shadow root. Closed ones are hidden from page scripts but not from extensions,
 * through chrome.dom; in tests (no extension APIs) only open ones are found.
 */
function shadowRootOf(el: Element): ShadowRoot | null {
  if (el.shadowRoot) return el.shadowRoot;
  if (!(el instanceof HTMLElement) || typeof chrome === "undefined" || !("dom" in chrome)) return null;
  return chrome.dom.openOrClosedShadowRoot(el);
}

const MAX_SHADOW_SCAN = 10_000;
/**
 * Every open shadow root in the page, including ones nested inside other components' shadow
 * roots (sites built from web components can put the banner several levels deep).
 */
function openShadowRoots(doc: Document): ShadowRoot[] {
  const roots: ShadowRoot[] = [];
  const queue: ParentNode[] = [doc.body];
  let scanned = 0;
  for (let root = queue.shift(); root && scanned < MAX_SHADOW_SCAN; root = queue.shift()) {
    for (const el of root.querySelectorAll("*")) {
      if (++scanned > MAX_SHADOW_SCAN) break;
      const shadow = shadowRootOf(el);
      if (shadow) {
        roots.push(shadow);
        queue.push(shadow);
      }
    }
  }
  return roots;
}

function firstVisible(root: ParentNode, selectors: readonly string[]): HTMLElement | null {
  for (const sel of selectors) {
    for (const el of root.querySelectorAll<HTMLElement>(sel)) if (isVisible(el)) return el;
  }
  return null;
}

export function isVisible(el: Element): boolean {
  if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/** The element the last click() went to, for rejectAndConfirm to watch. */
let lastClicked: HTMLElement | null = null;
/** The banner's text, noted before clicking (it may be gone after), for rejectAndConfirm. */
let lastBannerText = "";

export function noteBanner(el: Element): void {
  lastBannerText = (el instanceof HTMLElement ? el.innerText : el.textContent || "").slice(0, 8000);
}

/** Some consent tools listen for pointer or mouse events rather than "click". */
export function click(el: HTMLElement): void {
  lastClicked = el;
  const init = { bubbles: true, cancelable: true, composed: true };
  el.dispatchEvent(new PointerEvent("pointerdown", init));
  el.dispatchEvent(new MouseEvent("mousedown", init));
  el.dispatchEvent(new PointerEvent("pointerup", init));
  el.dispatchEvent(new MouseEvent("mouseup", init));
  el.click();
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
