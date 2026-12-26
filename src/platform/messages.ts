// Messages from the content script to the background worker.
import type { BannerPlan, BannerSnapshot } from "../core/consent/banner-help";
import type { CookieResult } from "./storage";

export type ContentMessage =
  | ({ type: "cookie-result" } & Omit<CookieResult, "at">)
  | { type: "policy-page" }
  /** Asks the AI banner helper; answered with a BannerHelpReply. */
  | { type: "banner-help"; snapshot: BannerSnapshot };

export interface BannerHelpReply {
  plan: BannerPlan | null;
}

export function isContentMessage(value: unknown): value is ContentMessage {
  if (typeof value !== "object" || value === null || !("type" in value)) return false;
  return value.type === "cookie-result" || value.type === "policy-page" || value.type === "banner-help";
}
