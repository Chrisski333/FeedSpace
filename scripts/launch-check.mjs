#!/usr/bin/env node
/**
 * Startet die fertig gepackte Desktop-App (aus release/) und prüft, dass das
 * Fenster erscheint und die Oberfläche lädt. Läuft im GitHub-Workflow auf
 * echtem Windows, macOS und Linux.
 *
 *   npm run dist && npm run launch-check
 */
import { _electron } from 'playwright-core';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const release = join(process.cwd(), 'release');

function findExecutable() {
  // Eigener Pfad, z. B. für eine nach /Applications installierte App
  if (process.env.FEEDSPACE_EXECUTABLE) return process.env.FEEDSPACE_EXECUTABLE;
  const dirs = existsSync(release) ? readdirSync(release) : [];
  if (process.platform === 'darwin') {
    for (const d of dirs.filter((x) => x.startsWith('mac'))) {
      const app = join(release, d, 'FeedSpace.app', 'Contents', 'MacOS', 'FeedSpace');
      if (existsSync(app) && !d.endsWith('-temp')) return app;
    }
  } else if (process.platform === 'win32') {
    // Passende Architektur wählen: x64 → win-unpacked, arm64 → win-arm64-unpacked
    const dir = process.arch === 'arm64' ? 'win-arm64-unpacked' : 'win-unpacked';
    const exe = join(release, dir, 'FeedSpace.exe');
    if (existsSync(exe)) return exe;
  } else {
    const exe = join(release, 'linux-unpacked', 'feedspace');
    if (existsSync(exe)) return exe;
  }
  throw new Error(`Keine gepackte App in ${release} gefunden (${dirs.join(', ')})`);
}

const executablePath = findExecutable();
const profile = mkdtempSync(join(tmpdir(), 'feedspace-check-'));
console.log(`Starte ${executablePath}`);
const args = process.platform === 'linux' ? ['--no-sandbox'] : [];
const started = Date.now();
const app = await _electron.launch({ executablePath, args, env: { ...process.env, FEEDSPACE_USER_DATA: profile, FEEDSPACE_DEBUG: '1' }, timeout: 60_000 });
let ok = false;
try {
  const win = await app.firstWindow({ timeout: 60_000 });
  await win.getByText('Willkommen bei FeedSpace').first().waitFor({ timeout: 60_000 });
  let info;
  for (let i = 0; i < 60; i++) {
    info = await app.evaluate(({ app, BrowserWindow }) => ({
      version: app.getVersion(),
      packaged: app.isPackaged,
      visible: BrowserWindow.getAllWindows()[0]?.isVisible(),
    }));
    if (info.visible) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!info.visible) throw new Error('Fenster ist nach 15 s nicht sichtbar');
  mkdirSync('test-results', { recursive: true });
  await win.screenshot({ path: `test-results/start-${process.platform}.png` });
  console.log(`✓ FeedSpace ${info.version} startet auf ${process.platform}/${process.arch} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  ok = true;
} finally {
  await app.close().catch(() => undefined);
  for (const f of ['main.log', join('logs', 'main.log')]) {
    const p = join(profile, f);
    if (existsSync(p)) console.log(`--- Protokoll ---\n${readFileSync(p, 'utf8')}`);
  }
  rmSync(profile, { recursive: true, force: true });
}
process.exit(ok ? 0 : 1);
