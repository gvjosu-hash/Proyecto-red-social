// Genera los PNG de la PWA a partir de public/icons/icon.svg (usa Playwright/Chromium).
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import { readFileSync } from "node:fs";

const svg = readFileSync(new URL("../public/icons/icon.svg", import.meta.url), "utf8");
const out = (f) => new URL(`../public/icons/${f}`, import.meta.url).pathname;

const browser = await chromium.launch();
const page = await browser.newPage();
async function render(size, file, { maskable = false } = {}) {
  await page.setViewportSize({ width: size, height: size });
  const inner = maskable ? svg.replace('rx="112"', 'rx="0"') : svg;
  const pad = maskable ? size * 0.1 : 0;
  await page.setContent(
    `<html><body style="margin:0;background:${maskable ? "#e3271a" : "transparent"}">
      <div style="padding:${pad}px;width:${size - pad * 2}px;height:${size - pad * 2}px">${inner.replace("<svg ", '<svg width="100%" height="100%" ')}</div>
    </body></html>`,
  );
  await page.screenshot({ path: out(file), omitBackground: !maskable });
}
await render(192, "icon-192.png");
await render(512, "icon-512.png");
await render(512, "icon-maskable-512.png", { maskable: true });
await render(180, "apple-touch-icon.png", { maskable: true });
await browser.close();
console.log("Íconos generados");
