// The ticked toolbar icon (src/background/icon.ts), drawn in a real browser canvas.
import { buildSync } from "esbuild";
import { expect, test } from "@playwright/test";

const bundle = buildSync({
  entryPoints: ["src/background/icon.ts"],
  bundle: true,
  format: "iife",
  globalName: "ScruticIcon",
  write: false,
  target: "chrome116",
}).outputFiles[0]?.text ?? "";

test("draws a green tick in the corner, with a transparent gap, and keeps the logo", async ({ page }) => {
  await page.setContent("<!doctype html><html><body></body></html>");
  await page.addScriptTag({ content: bundle });
  const px = await page.evaluate(async () => {
    const w = window as unknown as { ScruticIcon: { drawTickedIcon: (b: ImageBitmap, s: number) => OffscreenCanvas } };
    // A stand-in logo: solid orange.
    const logo = new OffscreenCanvas(32, 32);
    const lctx = logo.getContext("2d");
    if (!lctx) throw new Error("no context");
    lctx.fillStyle = "#f0a73a";
    lctx.fillRect(0, 0, 32, 32);
    const canvas = w.ScruticIcon.drawTickedIcon(await createImageBitmap(logo), 32);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no context");
    const at = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
    return { logo: at(4, 4), dot: at(25, 29), gap: at(17, 25) };
  });
  expect(px.logo).toEqual([240, 167, 58, 255]);
  expect(px.dot).toEqual([30, 142, 62, 255]);
  expect(px.gap[3]).toBeLessThan(80);
});
