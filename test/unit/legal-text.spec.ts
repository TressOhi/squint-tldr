// The quick check that spares a model call on pages that obviously aren't policies.
import { expect, test } from "@playwright/test";
import { checkLegalText } from "../../src/core/documents/legal-text";
import { POLICY_TEXT } from "../extension/fixtures";

const FOOTER = "About us · Careers · Privacy Policy · Terms of Use · Cookies · Do Not Sell My Personal Information";

const ORDINARY: Record<string, string> = {
  recipe:
    "Easy banana bread. Preheat the oven to 180°C. Mash three ripe bananas, stir in melted butter, sugar, an egg and " +
    "vanilla, then fold in the flour and baking soda. Bake for an hour until a skewer comes out clean. " + FOOTER,
  "product page":
    "Trailblazer 2 hiking boots. Waterproof leather upper, grippy rubber sole, 2-year warranty. Free delivery and " +
    "free returns within 30 days. Add to basket. Customers also bought: wool socks, gaiters. " + FOOTER,
  "news article":
    "The city council voted on Tuesday to extend the cycle lane along the river. Residents said the change would make " +
    "commuting safer, while some shop owners worried about parking. Work begins in March. " + FOOTER,
  "search results": "Results for 'best laptops 2026'. 1. Lightweight models for students. 2. Gaming laptops under $1000. " + FOOTER,
};

const TERMS =
  "Welcome to Example. By using our services you agree to these Terms. We may terminate your account at any time. " +
  "To the fullest extent permitted by law, Example shall not be liable for any indirect damages. You grant us a " +
  "worldwide licence to the content you post. These Terms are governed by the laws of England and Wales. Your " +
  "subscription renews automatically unless you cancel. Any dispute will be resolved by binding arbitration.";

const PRIVACY =
  "This privacy notice explains how we collect and use your personal data. We share information with third parties " +
  "such as payment processors. Under the GDPR you have the right to access and delete your data. We retain your " +
  "information for as long as your account is open. You can opt out of marketing emails at any time.";

for (const [name, text] of Object.entries(ORDINARY)) {
  test(`not a policy: ${name}`, () => {
    expect(checkLegalText(text, { url: "https://example.com/some/page", title: "Example" }).likely).toBe(false);
  });
}

test("terms of service", () => { expect(checkLegalText(TERMS).likely).toBe(true); });
test("privacy policy", () => { expect(checkLegalText(PRIVACY).likely).toBe(true); });

test("a short policy counts when its address says it's a policy", () => {
  expect(checkLegalText(POLICY_TEXT).likely).toBe(false);
  expect(checkLegalText(POLICY_TEXT, { url: "https://acme.example/privacy" }).likely).toBe(true);
  expect(checkLegalText(POLICY_TEXT, { title: "Acme Privacy Policy" }).likely).toBe(true);
});

test("repeating one phrase doesn't add up", () => {
  expect(checkLegalText("personal data ".repeat(200)).signals).toBe(1);
});
