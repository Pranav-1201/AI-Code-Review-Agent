/**
 * Draws the images made from favicon.svg: favicon.ico, apple-touch-icon.png and
 * og-image.png. Run it after a change of the mark, the name or the sentence:
 *
 *   node scripts/brand.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const file = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const read = (path) => readFileSync(file(path), "utf-8");
const font = (name) =>
  `data:font/woff2;base64,${readFileSync(file(`src/assets/fonts/${name}-latin.woff2`)).toString("base64")}`;

const NAME = read("src/lib/routes.ts").match(/SITE_NAME = "(.+)"/)[1];
const SENTENCE = "Security, code quality and dependencies of a public repository, in one report you can share.";
const mark = read("public/favicon.svg");

const browser = await chromium.launch();
async function draw(width, height, html) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<style>body{margin:0}svg{display:block}</style>${html}`);
  await page.evaluate(() => document.fonts.ready);
  const image = await page.screenshot({ omitBackground: true });
  await page.close();
  return image;
}
const icon = (size, svg = mark) => draw(size, size, svg.replace("<svg ", `<svg width="${size}" height="${size}" `));

// iOS rounds the corners itself and paints a transparent one black.
writeFileSync(file("public/apple-touch-icon.png"), await icon(180, mark.replace(' rx="14"', "")));

// An .ico is a list of images. Browsers have read PNG ones since 2007.
const sizes = [16, 32, 48];
const images = await Promise.all(sizes.map((size) => icon(size)));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let offset = head.length;
images.forEach((image, i) => {
  const at = 6 + 16 * i;
  head.writeUInt8(sizes[i], at);
  head.writeUInt8(sizes[i], at + 1);
  head.writeUInt16LE(1, at + 4);
  head.writeUInt16LE(32, at + 6);
  head.writeUInt32LE(image.length, at + 8);
  head.writeUInt32LE(offset, at + 12);
  offset += image.length;
});
writeFileSync(file("public/favicon.ico"), Buffer.concat([head, ...images]));

writeFileSync(file("public/og-image.png"), await draw(1200, 630, `
  <style>
    @font-face { font-family: Display; src: url(${font("bricolage-grotesque")}); font-weight: 200 800 }
    @font-face { font-family: Text; src: url(${font("instrument-sans")}); font-weight: 400 700 }
    main { box-sizing: border-box; height: 630px; padding: 96px; background: #101D36; color: #F4EBDD;
           display: flex; flex-direction: column; justify-content: space-between }
    h1 { font: 700 104px/1 Display; margin: 0; letter-spacing: -2px }
    p { font: 400 40px/1.35 Text; margin: 28px 0 0; color: #BAC1D0; max-width: 900px }
  </style>
  <main>${mark.replace("<svg ", '<svg width="120" height="120" style="margin:-22px" ').replace('fill="#101D36"', 'fill="none"')}
  <div><h1>${NAME}</h1><p>${SENTENCE}</p></div></main>`));
await browser.close();
