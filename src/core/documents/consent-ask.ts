// Reads a cookie banner's text and picks out what it was asking for: how many partners would get
// your data, and for what. No model involved; it only reports what the banner itself says.

export interface ConsentAsk {
  /** "shared with 211 partners" → 211. */
  partners?: number;
  /** Plain-language uses, in a fixed order, e.g. "personalised ads". */
  purposes: string[];
}

// Banner wording (much of it standard IAB TCF text) → how we say it. Order is the display order.
const PURPOSES: readonly [RegExp, string][] = [
  [/personali[sz]ed (advertising|ads)|ad personali[sz]ation|targeted (advertising|ads)|advertising cookies|marketing cookies/i, "personalised ads"],
  [/(advertising|ad) (and content )?measurement|measure (ad|advertising)/i, "ad measurement"],
  [/personali[sz]ed (content|(advertising|ads) and content)|content personali[sz]ation/i, "personalised content"],
  [/audience (research|insights)|analytics|statistic|measure (the )?(use|traffic|usage)|performance cookies/i, "analytics"],
  [/(store|access)( and\/or (store|access))? information on (a|your) device|stored? (on|in) your (device|browser)/i, "storing data on your device"],
  [/precise (geo)?location/i, "precise location"],
  [/scan (your )?device characteristics|device fingerprint/i, "device fingerprinting"],
  [/social media/i, "social media"],
];

const PARTNERS = /\b(\d{1,3}(?:[,.]\d{3})*|\d+)\s+(?:(?:third[- ]party|advertising|ad tech)\s+)?(?:partners|vendors|third parties|companies)\b/i;

export function readConsentAsk(text: string): ConsentAsk {
  const flat = text.replace(/\s+/g, " ");
  const count = PARTNERS.exec(flat)?.[1];
  const partners = count ? Number(count.replace(/[,.]/g, "")) : undefined;
  return {
    ...(partners && partners > 0 && partners < 100_000 && { partners }),
    purposes: PURPOSES.filter(([re]) => re.test(flat)).map(([, label]) => label),
  };
}

/** "211 partners for personalised ads, ad measurement and analytics", or null if nothing was found. */
export function describeConsentAsk(ask: ConsentAsk | undefined): string | null {
  if (!ask || (!ask.partners && ask.purposes.length === 0)) return null;
  const list = ask.purposes.length > 1 ? `${ask.purposes.slice(0, -1).join(", ")} and ${ask.purposes.at(-1) ?? ""}` : (ask.purposes[0] ?? "");
  if (ask.partners && list) return `It wanted to share your data with ${ask.partners} partners for ${list}.`;
  if (ask.partners) return `It wanted to share your data with ${ask.partners} partners.`;
  return `It asked to use your data for ${list}.`;
}
