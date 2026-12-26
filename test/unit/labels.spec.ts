import { expect, test } from "@playwright/test";
import { isRejectLabel } from "../../src/content/reject";

const REJECTS = [
  "Reject all", "Reject All Cookies", "Decline", "Deny", "Refuse all", "Disagree", "Only necessary",
  "Use necessary cookies only", "Accept only necessary", "Necessary cookies only", "Continue without accepting",
  "Do not consent", "Reject non-essential cookies", "Alle ablehnen", "Tout refuser", "Rechazar todo",
  "Rifiuta tutto", "  Reject\n all  ", "Reject non-essential", "Reject optional", "Decline non-essential cookies",
  "Reject unnecessary cookies", "Nur essenzielle Cookies akzeptieren", "Nur notwendige Cookies zulassen",
  "Alle Cookies ablehnen", "Weiter ohne Einwilligung", "Accetta solo i necessari", "Solo cookie tecnici",
  "Rifiuta tutti i cookie", "Accepter uniquement les cookies nécessaires", "Refuser tous les cookies",
];
const NOT_REJECTS = [
  "Accept all", "Accept", "Agree", "Allow all", "Got it", "OK", "Okay", "Manage preferences", "Cookie settings",
  "Strictly necessary cookies", "Necessary", "Learn more", "Accept all and reject later", "No thanks",
  "Reject all — and accept marketing", "", "Ich akzeptiere alle", "Einwilligung speichern",
  "Individuelle Datenschutz-Präferenzen", "Accetta tutto", "Tout accepter",
];

for (const label of REJECTS) {
  test(`rejects: ${JSON.stringify(label)}`, () => {
    expect(isRejectLabel(label)).toBe(true);
  });
}
for (const label of NOT_REJECTS) {
  test(`leaves alone: ${JSON.stringify(label)}`, () => {
    expect(isRejectLabel(label)).toBe(false);
  });
}
