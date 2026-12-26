// Drives the AI banner helper from the page: describes the banner to the model one screen at a
// time, does what checkPlan() allows, and remembers a route that worked for next time.
import { checkPlan, planFromStep, type BannerPlan, type BannerSnapshot, type RouteStep } from "../core/consent/banner-help";
import { readConsentAsk } from "../core/documents/consent-ask";
import type { BannerHelpReply, ContentMessage } from "../platform/messages";
import { getBannerRoute, putBannerRoute } from "../platform/storage";
import { clickables, click, findBanners, isVisible, switchOff, toggles, type RejectOutcome } from "./reject";

const MAX_SCREENS = 4;
const MAX_CONTROLS = 60;
const SETTLE_MS = 900;

interface Screen {
  snapshot: BannerSnapshot;
  elements: Map<number, HTMLElement>;
}

/** Describes the first visible banner, numbering its controls. */
export function describeBanner(doc: Document, site: string): Screen | null {
  const banner = findBanners(doc)[0];
  if (!banner) return null;
  const elements = new Map<number, HTMLElement>();
  const controls: BannerSnapshot["controls"] = [];
  for (const t of toggles(banner)) {
    if (controls.length >= MAX_CONTROLS) break;
    elements.set(controls.length, t.el);
    controls.push({ id: controls.length, kind: "toggle", label: t.label, on: t.on, ...(t.locked && { locked: true }) });
  }
  const seen = new Set<string>();
  for (const { el, label } of clickables(banner)) {
    if (controls.length >= MAX_CONTROLS) break;
    // Nested clickable text repeats its parent's label; one is enough.
    if (seen.has(label)) continue;
    seen.add(label);
    elements.set(controls.length, el);
    controls.push({ id: controls.length, kind: "button", label });
  }
  if (!controls.some((c) => c.kind === "button")) return null;
  const text = (banner instanceof HTMLElement ? banner.innerText : banner.textContent).slice(0, 4000);
  return { snapshot: { site, text, controls }, elements };
}

type Ask = (snapshot: BannerSnapshot) => Promise<BannerPlan | null>;

const askBackground: Ask = async (snapshot) => {
  try {
    const msg: ContentMessage = { type: "banner-help", snapshot };
    const reply = await chrome.runtime.sendMessage<ContentMessage, BannerHelpReply | undefined>(msg);
    return reply?.plan ?? null;
  } catch {
    return null;
  }
};

/**
 * Works through the banner with the model's help (or a remembered route). Returns an outcome once
 * the banner has gone, or null if it couldn't be refused.
 */
export async function rejectWithAi(doc: Document, site: string, ask: Ask = askBackground): Promise<RejectOutcome | null> {
  const remembered = await getBannerRoute(site).catch(() => null);
  const outcome = remembered ? await walk(doc, site, () => Promise.resolve(null), remembered) : null;
  return outcome ?? walk(doc, site, ask, null);
}

async function walk(doc: Document, site: string, ask: Ask, route: RouteStep[] | null): Promise<RejectOutcome | null> {
  const steps: RouteStep[] = [];
  let switched = 0;
  let asked: RejectOutcome["asked"];
  for (let i = 0; i < MAX_SCREENS; i++) {
    const screen = describeBanner(doc, site);
    if (!screen) break; // the banner has gone
    asked ??= readConsentAsk(screen.snapshot.text);

    const remembered = route?.[i];
    const plan = remembered ? planFromStep(screen.snapshot, remembered) : route ? null : await ask(screen.snapshot);
    if (!plan) return null;
    const checked = checkPlan(screen.snapshot, plan);
    if (!checked.click) return null;

    for (const t of checked.switchOff) {
      const el = screen.elements.get(t.id);
      if (el && switchOff(el)) switched++;
    }
    const button = screen.elements.get(checked.click.id);
    if (!button) return null;
    click(button);
    steps.push({ off: checked.switchOff.map((t) => t.label), click: checked.click.label });
    await waitToSettle(button);
  }
  if (describeBanner(doc, site) || steps.length === 0) return null;

  if (!route) await putBannerRoute(site, steps).catch(() => undefined);
  const outcome: RejectOutcome = { cmp: "AI helper", method: "ai", switched };
  if (asked && (asked.partners || asked.purposes.length > 0)) outcome.asked = asked;
  return outcome;
}

async function waitToSettle(clicked: HTMLElement): Promise<void> {
  const until = Date.now() + SETTLE_MS;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 100));
    if (!clicked.isConnected || !isVisible(clicked)) break;
  }
  await new Promise((r) => setTimeout(r, 200));
}
