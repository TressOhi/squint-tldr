// Checks the manifest against the Chrome Web Store's limits, which are only enforced on upload.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import manifest from "../../static/manifest.json" with { type: "json" };
import pkg from "../../package.json" with { type: "json" };

test("fits the Web Store's length limits", () => {
  expect(manifest.name.length).toBeLessThanOrEqual(75);
  expect(manifest.short_name.length).toBeLessThanOrEqual(12);
  expect(manifest.description.length).toBeLessThanOrEqual(132);
});

test("has the same version as package.json", () => {
  expect(manifest.version).toMatch(/^\d+(\.\d+){0,3}$/);
  expect(manifest.version).toBe(pkg.version);
});

test("every icon it names exists", () => {
  const paths = [...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon)];
  for (const path of paths) expect(existsSync(join("static", path)), path).toBe(true);
  expect(manifest.icons).toHaveProperty("128");
});

test("pages load no remote code", () => {
  for (const page of ["sidepanel", "settings"]) {
    const html = readFileSync(join("static", "pages", `${page}.html`), "utf8");
    expect(html, page).not.toMatch(/<script[^>]+src=["']?(https?:)?\/\//i);
  }
});
