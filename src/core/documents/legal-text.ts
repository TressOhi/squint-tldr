// Decides, without the model, whether a text is plausibly a privacy policy, terms or similar
// legal document, so scanning an ordinary page answers at once instead of spending a model call.
// It only needs to rule out the obvious: the model still makes the final call, and the user can
// always scan anyway.
import { looksLikePolicyPage } from "./policy-page";

// Things policies and terms say, one pattern per idea, so repeating one phrase doesn't add up.
// Deliberately missing: "privacy policy", "terms of use" and "cookies", which every footer and
// cookie banner says too.
const SIGNALS: readonly RegExp[] = [
  /\bpersonal (data|information)\b/i,
  /\bthird[- ]part(y|ies)\b/i,
  /\bwe (may )?(collect|process|use|share|disclose|retain|store)\b/i,
  /\b(by (using|accessing)|you (agree|acknowledge|consent))\b/i,
  /\b(these|this) (terms|agreement|policy|notice|statement)\b/i,
  /\bgoverning law\b|\bjurisdiction\b/i,
  /\bliabilit(y|ies)\b|\bliable\b/i,
  /\bindemnif(y|ication)\b|\bwarrant(y|ies)\b/i,
  /\barbitration\b|\bclass action\b|\bdispute(s)? (resolution|will be)\b/i,
  /\bterminat(e|ion)\b/i,
  /\b(gdpr|ccpa|cpra|data protection|data controller|data processor)\b/i,
  /\bopt[- ]?out\b|\bwithdraw (your )?consent\b/i,
  /\bretention\b|\bretain\b/i,
  /\byour rights\b|\bright to (access|erasure|delete|deletion|object|rectif)/i,
  /\blicen[cs]e\b|\bintellectual property\b/i,
  /\b(shall|hereby|herein|thereof|pursuant to|notwithstanding)\b/i,
  /\b(subscription|auto(matic)?[- ]?renew(al)?|refund)s?\b/i,
];

/** Distinct signals a document must show; fewer when its address or title already says "policy". */
const NEEDED = 6;
const NEEDED_WITH_HINT = 3;

export interface LegalTextCheck {
  likely: boolean;
  /** How many distinct signals were found, for tests and tuning. */
  signals: number;
}

export function checkLegalText(text: string, { url = "", title = "" }: { url?: string; title?: string } = {}): LegalTextCheck {
  let path = "";
  try {
    path = url ? new URL(url).pathname : "";
  } catch {
    // Not a URL (pasted text has none); rely on the text.
  }
  const hint = looksLikePolicyPage(path, title);
  const signals = SIGNALS.filter((re) => re.test(text)).length;
  return { likely: signals >= (hint ? NEEDED_WITH_HINT : NEEDED), signals };
}
