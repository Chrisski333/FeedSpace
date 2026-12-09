#!/usr/bin/env node
/**
 * Erzeugt aus dem FeedSpace-Iconset (src/icons/iconset.ts):
 *  - public/icons/set/<name>.svg     einzelne SVG-Dateien
 *  - public/icons/set/index.html     Übersichtsblatt
 *  - public/icon.svg / icon-maskable.svg / favicon.svg   App-Icon
 *  - public/icons/*.png              Rastergrafiken für Fenster, Benachrichtigungen und Favicon (via Playwright)
 *  - build/icon.png                  1024-px-Programmicon für die Desktop-Installer
 *
 * Aufruf: npm run icons
 */
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { ICONS } = await import(join(root, 'src/icons/iconset.ts'));

const setDir = join(root, 'public/icons/set');
await mkdir(setDir, { recursive: true });

const wrap = (inner, size = 24) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>\n`;

const names = Object.keys(ICONS).sort();
for (const name of names) await writeFile(join(setDir, `${name}.svg`), wrap(ICONS[name]));

// ---------------------------------------------------------------------------
// App-Icon
// ---------------------------------------------------------------------------

/**
 * FeedSpace-App-Icon: weißes „F“ und Feed-Symbol (Viertelkreise wie beim RSS-Zeichen)
 * auf einem violetten Verlauf. Die Formen stammen aus der Vorlage
 * „FeedSpace – Icon“ (Koordinatensystem 600 000 × 600 000), hier auf 512 px skaliert.
 * @param {{ maskable?: boolean }} opts – maskierbar: randlos, Inhalt in der Sicherheitszone (80 %)
 */
function appIcon({ maskable = false } = {}) {
  const S = 512 / 600000;
  const k = maskable ? 0.8 : 1;
  const offset = maskable ? (512 * (1 - k)) / 2 : 0;
  const bg = maskable ? '<rect width="512" height="512" fill="url(#bg)"/>' : '<rect width="512" height="512" rx="85.3" fill="url(#bg)"/>';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" gradientUnits="userSpaceOnUse" x1="63.6" y1="86.3" x2="448.3" y2="425.8">
      <stop offset="0" stop-color="#660066"/>
      <stop offset="1" stop-color="#990099"/>
    </linearGradient>
  </defs>
  ${bg}
  <g fill="#fff" transform="translate(${offset} ${offset}) scale(${S * k})">
    <polygon points="399941.3,275058.7 499941.3,275058.7 499941.3,325058.7 399941.3,325058.7 399941.3,425058.7 349941.3,425058.7 349941.3,175058.7 549941.3,175058.7 549941.3,225058.7 399941.3,225058.7"/>
    <path d="M299925.5 175058.7l15.8 0.2 -15.8 0 0 50000c-110449.7,8.6 -199984.2,89548.2 -199984.2,199999.8l-50000 0c0,-138071.2 111921.7,-250000 249984.2,-250000z"/>
    <path d="M149941.3 425058.7c0,-82842.7 67157.2,-150000 150000,-150000l0 50000c-55228.5,0 -100000,44771.5 -100000,100000l-50000 0z"/>
    <path d="M249941.3 425058.7c0,-27614.3 22385.8,-50000 50000,-50000l0 50000 -50000 0z"/>
  </g>
</svg>
`;
}

await writeFile(join(root, 'public/icon.svg'), appIcon());
await writeFile(join(root, 'public/icon-maskable.svg'), appIcon({ maskable: true }));
await writeFile(join(root, 'public/favicon.svg'), appIcon());

// ---------------------------------------------------------------------------
// Übersichtsblatt
// ---------------------------------------------------------------------------

const cells = names
  .map((n) => `<figure><div class="ic">${wrap(ICONS[n], 28)}</div><figcaption>${n}</figcaption></figure>`)
  .join('\n');
const sheet = `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>FeedSpace Iconset</title>
<style>
  :root { --fg:#0b1530; --bg:#fff; --muted:#5b6785; --line:#e3e8f4; }
  @media (prefers-color-scheme: dark) { :root { --fg:#e8edfb; --bg:#0b1020; --muted:#8a96b8; --line:#1e2742; } }
  body { margin:0; font: 14px/1.4 system-ui, sans-serif; background:var(--bg); color:var(--fg); }
  header { display:flex; gap:16px; align-items:center; padding:24px; border-bottom:1px solid var(--line); }
  header img { width:64px; height:64px; }
  h1 { margin:0; font-size:22px; } p { margin:4px 0 0; color:var(--muted); }
  main { display:grid; grid-template-columns:repeat(auto-fill,minmax(112px,1fr)); gap:8px; padding:16px; }
  figure { margin:0; padding:16px 8px 10px; border:1px solid var(--line); border-radius:12px; text-align:center; }
  .ic { color:var(--fg); } .ic svg { display:block; margin:0 auto 8px; }
  figcaption { font-size:11px; color:var(--muted); word-break:break-all; }
</style></head>
<body><header><img src="../../icon.svg" alt=""><div><h1>FeedSpace Iconset</h1><p>${names.length} Icons · 24 px Raster · 1,9 px Linie · runde Enden</p></div></header>
<main>${cells}</main></body></html>
`;
await writeFile(join(setDir, 'index.html'), sheet);

// ---------------------------------------------------------------------------
// PNGs rendern
// ---------------------------------------------------------------------------

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  try {
    // global installiertes Playwright (z. B. über NODE_PATH)
    const { createRequire } = await import('node:module');
    ({ chromium } = createRequire(import.meta.url)('playwright'));
  } catch {
    /* nicht verfügbar */
  }
}
if (!chromium) {
  console.warn('Playwright nicht verfügbar – PNG-Icons werden übersprungen.');
}
if (chromium) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const render = async (svgFile, size, out) => {
    const svg = await readFile(join(root, 'public', svgFile), 'utf8');
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<html><body style="margin:0;background:transparent">${svg.replace('width="512" height="512"', `width="${size}" height="${size}"`)}</body></html>`,
    );
    const target = out.startsWith('build/') ? join(root, out) : join(root, 'public/icons', out);
    await page.screenshot({ path: target, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  };
  // Programm-Icon für die Desktop-Installer (Windows .ico, macOS .icns und Linux werden daraus erzeugt)
  await mkdir(join(root, 'build'), { recursive: true });
  await render('icon.svg', 1024, 'build/icon.png');
  await render('icon.svg', 512, 'icon-512.png');
  await render('icon.svg', 192, 'icon-192.png');
  await render('icon-maskable.svg', 512, 'maskable-512.png');
  await render('icon-maskable.svg', 192, 'maskable-192.png');
  await render('icon-maskable.svg', 180, 'apple-touch-icon.png');
  await render('icon.svg', 32, 'favicon-32.png');
  await browser.close();
}

console.log(`✓ ${names.length} Icons exportiert, App-Icon erzeugt.`);
