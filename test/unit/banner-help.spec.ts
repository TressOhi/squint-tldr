// The AI banner helper's safety check and route memory (src/core/consent/banner-help.ts), and the
// label rules it relies on (src/core/consent/labels.ts).
import { expect, test } from "@playwright/test";
import { bannerInstruction, checkPlan, planFromStep, type BannerSnapshot } from "../../src/core/consent/banner-help";
import { isAcceptLabel, isSaveLabel, isSettingsLabel } from "../../src/core/consent/labels";

const SNAPSHOT: BannerSnapshot = {
  site: "news.example",
  text: "We and our 300 partners use cookies.",
  controls: [
    { id: 0, kind: "toggle", label: "Necessary", on: true, locked: true },
    { id: 1, kind: "toggle", label: "Advertising", on: true },
    { id: 2, kind: "toggle", label: "Analytics", on: false },
    { id: 3, kind: "button", label: "Accept all" },
    { id: 4, kind: "button", label: "Save choices" },
    { id: 5, kind: "button", label: "Consent" },
  ],
};

test("keeps a safe plan as is", () => {
  const { switchOff, click } = checkPlan(SNAPSHOT, { switch_off: [1], click: 4 });
  expect(switchOff.map((c) => c.label)).toEqual(["Advertising"]);
  expect(click?.label).toBe("Save choices");
});

test("never clicks a button that accepts, whatever the model says", () => {
  expect(checkPlan(SNAPSHOT, { switch_off: [], click: 3 }).click).toBeNull();
  expect(checkPlan(SNAPSHOT, { switch_off: [], click: 5 }).click).toBeNull();
});

test("never switches anything on, or touches locked toggles, or clicks a toggle as a button", () => {
  const { switchOff, click } = checkPlan(SNAPSHOT, { switch_off: [0, 2, 4, 99, 1, 1], click: 1 });
  expect(switchOff.map((c) => c.id)).toEqual([1]);
  expect(click).toBeNull();
});

test("replays a remembered step by label, and gives up when the labels changed", () => {
  expect(planFromStep(SNAPSHOT, { off: ["Advertising"], click: "Save choices" })).toEqual({ switch_off: [1], click: 4 });
  expect(planFromStep(SNAPSHOT, { off: [], click: "Reject all" })).toBeNull();
});

test("describes the controls to the model", () => {
  expect(bannerInstruction(SNAPSHOT)).toContain('0: toggle "Necessary" (on, locked)');
  expect(bannerInstruction(SNAPSHOT)).toContain('4: button "Save choices"');
});

test("accept labels", () => {
  for (const label of ["Accept", "Accept all cookies", "I agree", "Allow all", "Consent", "OK", "Got it", "Yes, I'm happy", "Accept all cookies (not recommended)"]) {
    expect(isAcceptLabel(label), label).toBe(true);
  }
  for (const label of ["Reject all", "Accept only necessary", "Continue without accepting", "Allow selection", "Do not consent", "Manage options"]) {
    expect(isAcceptLabel(label), label).toBe(false);
  }
});

test("settings and save labels", () => {
  expect(isSettingsLabel("Manage options")).toBe(true);
  expect(isSettingsLabel("Cookie settings")).toBe(true);
  expect(isSettingsLabel("Customise")).toBe(true);
  expect(isSettingsLabel("Accept all")).toBe(false);
  expect(isSaveLabel("Save preferences")).toBe(true);
  expect(isSaveLabel("Confirm choices")).toBe(true);
  expect(isSaveLabel("Allow selection")).toBe(true);
  expect(isSaveLabel("Accept all")).toBe(false);
  expect(isSaveLabel("Save and accept all")).toBe(false);
});
