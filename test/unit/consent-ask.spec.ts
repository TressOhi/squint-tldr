// Picking out what a cookie banner asked for (src/core/documents/consent-ask.ts).
import { expect, test } from "@playwright/test";
import { describeConsentAsk, readConsentAsk } from "../../src/core/documents/consent-ask";

// The wording of Google's consent dialog, which uses the standard IAB TCF text.
const GOOGLE = `Welcome. This site asks for consent to use your data.
  Personalised advertising and content, advertising and content measurement, audience research and services development.
  Store and/or access information on a device. Learn more.
  Your personal data will be processed and information from your device (cookies, unique identifiers and other device data)
  may be stored by, accessed by and shared with 211 partners, or used specifically by this site.`;

test("reads Google's consent dialog", () => {
  const ask = readConsentAsk(GOOGLE);
  expect(ask).toEqual({
    partners: 211,
    purposes: ["personalised ads", "ad measurement", "personalised content", "analytics", "storing data on your device"],
  });
  expect(describeConsentAsk(ask)).toBe(
    "It wanted to share your data with 211 partners for personalised ads, ad measurement, personalised content, analytics and storing data on your device.",
  );
});

test("reads a small banner without a partner count", () => {
  const ask = readConsentAsk("We use cookies for analytics and advertising cookies to show you relevant offers.");
  expect(ask).toEqual({ purposes: ["personalised ads", "analytics"] });
  expect(describeConsentAsk(ask)).toBe("It asked to use your data for personalised ads and analytics.");
});

test("reads large and formatted partner counts", () => {
  expect(readConsentAsk("We and our 1,482 vendors use cookies").partners).toBe(1482);
  expect(readConsentAsk("shared with 836 third-party vendors").partners).toBe(836);
});

test("says nothing when the banner says nothing specific", () => {
  const ask = readConsentAsk("This website uses cookies to give you the best experience.");
  expect(ask).toEqual({ purposes: [] });
  expect(describeConsentAsk(ask)).toBeNull();
});
