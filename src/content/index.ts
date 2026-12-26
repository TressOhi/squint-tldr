// Content script, injected into every page and frame. Watches for a cookie banner for a
// short while after load, rejects it, reports back to the background worker, then stops.
import type { ContentMessage } from "../platform/messages";
import { getSettings } from "../platform/storage";
import { looksLikePolicyPage } from "../core/documents/policy-page";
import { rejectWithAi } from "./banner-ai";
import { findBanners, rejectAndConfirm } from "./reject";
import { watch } from "./watch";

const WATCH_MS = 20_000;
const DELAY_MS = 400;
/** How long a banner must resist the built-in rules before the AI helper is asked. */
const AI_AFTER_MS = 4_000;
const CONSENT_FRAME_HOST = /privacy-mgmt\.com|sourcepoint|consensu\.org|trustarc|cookiebot|consent|cmp\./i;

const isTopFrame = window === window.top;

void main();

async function main(): Promise<void> {
  if (isTopFrame && looksLikePolicyPage(location.pathname, document.title)) send({ type: "policy-page" });

  const consentFrame = !isTopFrame && CONSENT_FRAME_HOST.test(location.hostname);
  if (!isTopFrame && !consentFrame) return;

  const { autoReject, aiBanners, pausedSites } = await getSettings();
  const site = topSite();
  if (!autoReject || pausedSites.includes(site)) return;

  // Keep watching for the whole window even after a rejection: some sites show the banner again
  // once their scripts finish loading (the first one was shown before they could save the
  // choice). Reject it again if so, but report only once.
  let reported = false;
  let stuckSince = 0;
  let aiTried = false;
  watch({
    root: document.documentElement,
    delayMs: DELAY_MS,
    timeoutMs: WATCH_MS,
    attempt: async () => {
      let outcome = await rejectAndConfirm(document, { consentFrame });
      // A banner the rules can't refuse: once it has stayed a few seconds, ask the AI helper (once
      // per page, top frame only, and only if the user turned it on).
      if (!outcome && aiBanners && isTopFrame && !aiTried && findBanners(document).length > 0) {
        // The page may not change again, so wait here rather than for the next mutation.
        stuckSince ||= Date.now();
        await new Promise((r) => setTimeout(r, Math.max(0, stuckSince + AI_AFTER_MS - Date.now())));
        if (findBanners(document).length > 0) {
          aiTried = true;
          outcome = await rejectAndConfirm(document, { consentFrame }) ?? (await rejectWithAi(document, site));
        }
      }
      if (outcome && !reported) {
        reported = true;
        send({ type: "cookie-result", site, ...outcome });
      }
      return false;
    },
  });
}

function send(msg: ContentMessage): void {
  chrome.runtime.sendMessage(msg).catch(() => {
    // The background worker may be restarting; a missed badge update is harmless.
  });
}

/** The top page's site, even from inside a cross-origin consent iframe. */
function topSite(): string {
  const origins = location.ancestorOrigins;
  const top = origins.length > 0 ? origins[origins.length - 1] : location.href;
  try {
    return new URL(top ?? location.href).hostname.replace(/^www\./, "");
  } catch {
    return location.hostname.replace(/^www\./, "");
  }
}
