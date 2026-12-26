// The toolbar icon with a small green tick in the corner, shown on tabs where a cookie banner was
// rejected. Drawn rather than shipped as PNGs so it stays in step with the logo. A text badge
// can't do this: Chrome draws badges as a block sized for text, which swamps a 16px icon.

const GREEN = "#1e8e3e";

/** Draws `base` (the logo) with the tick, at `size` pixels square. */
export function drawTickedIcon(base: ImageBitmap, size: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.drawImage(base, 0, 0, size, size);

  const r = size * 0.22;
  const cx = size - r;
  const cy = size - r;

  // Cut a transparent ring around the dot so it reads on any toolbar colour.
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  ctx.arc(cx, cy, r + Math.max(1, size / 16), 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = "source-over";

  ctx.fillStyle = GREEN;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "#fff";
  ctx.lineWidth = Math.max(1.2, size / 14);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.45, cy + r * 0.02);
  ctx.lineTo(cx - r * 0.1, cy + r * 0.37);
  ctx.lineTo(cx + r * 0.48, cy - r * 0.33);
  ctx.stroke();
  return canvas;
}

let cached: Promise<Record<string, ImageData>> | undefined;

/** The ticked icon at the sizes Chrome uses in the toolbar, built once per worker. */
export function tickedIcon(): Promise<Record<string, ImageData>> {
  cached ??= Promise.all(
    [16, 32].map(async (size) => {
      const blob = await (await fetch(chrome.runtime.getURL(`icons/${size}.png`))).blob();
      const canvas = drawTickedIcon(await createImageBitmap(blob), size);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      return [String(size), ctx.getImageData(0, 0, size, size)] as const;
    }),
  ).then(Object.fromEntries);
  return cached;
}
