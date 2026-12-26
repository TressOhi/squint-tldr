// Background worker: opens the side panel, records per-tab cookie results, sets the badge.
import { isContentMessage, type BannerHelpReply } from "../platform/messages";
import { askBannerHelp } from "./banner-help";
import { activeConnection, getSettings, tabKey, type CookieResult } from "../platform/storage";
import { tickedIcon } from "./icon";

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((err: unknown) => {
  console.error("Scrutic: couldn't set side panel behaviour", err);
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason !== "install") return;
  void getSettings().then((settings) => {
    if (!activeConnection(settings)) void chrome.runtime.openOptionsPage();
  });
});

chrome.runtime.onMessage.addListener((msg: unknown, sender, sendResponse: (reply: BannerHelpReply) => void) => {
  const tabId = sender.tab?.id;
  if (tabId === undefined || !isContentMessage(msg)) return;

  if (msg.type === "banner-help") {
    void askBannerHelp(msg.snapshot).then((plan) => {
      sendResponse({ plan });
    });
    return true; // answers asynchronously
  }

  if (msg.type === "cookie-result") {
    const cookie: CookieResult = {
      cmp: msg.cmp, method: msg.method, switched: msg.switched, site: msg.site, at: Date.now(),
      ...(msg.asked && { asked: msg.asked }),
    };
    void chrome.storage.session.set({ [tabKey(tabId)]: { cookie } });
    void showRejected(tabId);
    return;
  }

  // policy-page: hint that a scan is available, unless the cookie tick is already showing.
  void chrome.storage.session.get(tabKey(tabId)).then((stored) => {
    if (stored[tabKey(tabId)]) return;
    void setBadge(tabId, "TLDR", "#c27c0e", "Scrutic: this looks like a policy page. Click to scan it.");
  });
});

/** A small tick drawn into the icon; the "TLDR" badge, if showing, gives way to it. */
async function showRejected(tabId: number): Promise<void> {
  const title = "Scrutic: cookie banner rejected";
  try {
    const imageData = await tickedIcon();
    await Promise.all([
      chrome.action.setIcon({ tabId, imageData }),
      chrome.action.setBadgeText({ tabId, text: "" }),
      chrome.action.setTitle({ tabId, title }),
    ]);
  } catch {
    // Drawing failed, or the tab closed. Fall back to a badge (harmless if the tab is gone).
    await setBadge(tabId, "✓", "#1e8e3e", title);
  }
}

async function setBadge(tabId: number, text: string, color: string, title: string): Promise<void> {
  try {
    await Promise.all([
      chrome.action.setBadgeBackgroundColor({ tabId, color }),
      chrome.action.setBadgeText({ tabId, text }),
      chrome.action.setTitle({ tabId, title }),
    ]);
  } catch {
    // The tab closed before we got here.
  }
}

// Every load, including a reload (which reports no url), starts with a clean slate. Chrome
// clears the per-tab badge and title itself; put the plain icon back too, in case it doesn't.
const PLAIN_ICON = { 16: "/icons/16.png", 32: "/icons/32.png" };
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status !== "loading") return;
  void chrome.storage.session.remove(tabKey(tabId));
  chrome.action.setIcon({ tabId, path: PLAIN_ICON }).catch(() => undefined);
});
chrome.tabs.onRemoved.addListener((tabId) => void chrome.storage.session.remove(tabKey(tabId)));
