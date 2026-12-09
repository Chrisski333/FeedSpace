/**
 * FeedSpace-Iconset
 * ---------------------
 * Eigenes Iconset im 24×24-Raster. Linienstärke 1.9 px, runde Enden und Ecken,
 * 2 px Innenabstand. Gefüllte Varianten (`*-fill`) markieren aktive Zustände.
 * Kleine „Orbit“-Punkte sind das wiederkehrende Gestaltungsmerkmal der Marke.
 *
 * Die Icons werden von `scripts/build-icons.mjs` zusätzlich als einzelne
 * SVG-Dateien und als Übersichtsblatt nach `public/icons/set/` exportiert.
 */

const F = 'fill="currentColor" stroke="none"';

/** Zahnrad programmatisch erzeugen (gleichmäßige Zähne) */
function gear(): string {
  const cx = 12;
  const cy = 12;
  const teeth = 8;
  const rOuter = 9;
  const rInner = 7;
  const pts: string[] = [];
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const w = (Math.PI / teeth) * 0.55;
    const seq = [
      [rInner, a - w * 1.35],
      [rOuter, a - w * 0.75],
      [rOuter, a + w * 0.75],
      [rInner, a + w * 1.35],
    ];
    for (const [r, ang] of seq) pts.push(`${(cx + r * Math.cos(ang)).toFixed(2)} ${(cy + r * Math.sin(ang)).toFixed(2)}`);
  }
  return `<path d="M${pts.join('L')}Z"/><circle cx="12" cy="12" r="3"/>`;
}

/**
 * Stilisierte Spiralgalaxie (Symbol für „Alles“): zwei logarithmisch aufgeweitete
 * Spiralarme auf einer geneigten Scheibe mit leuchtendem Kern.
 */
function spiralGalaxy(): string {
  const tilt = (-28 * Math.PI) / 180;
  const flatten = 0.6;
  const arms: string[] = [];
  for (const offset of [0, Math.PI]) {
    const pts: string[] = [];
    const n = 30;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const th = offset + t * Math.PI * 1.3;
      const r = 1.9 + 8 * Math.pow(t, 1.25);
      const x = r * Math.cos(th);
      const y = r * Math.sin(th) * flatten;
      const px = 12 + x * Math.cos(tilt) - y * Math.sin(tilt);
      const py = 12 + x * Math.sin(tilt) + y * Math.cos(tilt);
      pts.push(`${px.toFixed(2)} ${py.toFixed(2)}`);
    }
    arms.push(`<path d="M${pts.join('L')}"/>`);
  }
  return (
    arms.join('') +
    `<ellipse ${F} cx="12" cy="12" rx="2.6" ry="1.7" transform="rotate(-28 12 12)"/>`
  );
}

export const GALAXY_PATHS = spiralGalaxy();

export const ICONS: Record<string, string> = {
  // Navigation
  home: '<path d="M3.5 10.5 12 3.6l8.5 6.9"/><path d="M5.6 9v10a1.5 1.5 0 0 0 1.5 1.5H10v-5.5h4v5.5h2.9a1.5 1.5 0 0 0 1.5-1.5V9"/>',
  'home-fill': `<path ${F} d="M12 2.6c.3 0 .5.1.7.3l8.6 7a1 1 0 0 1-1.3 1.6l-.6-.5v8.6A2.4 2.4 0 0 1 17 22h-2.6a.9.9 0 0 1-.9-.9v-5.2h-3v5.2a.9.9 0 0 1-.9.9H7a2.4 2.4 0 0 1-2.4-2.4V11l-.6.5a1 1 0 0 1-1.3-1.6l8.6-7c.2-.2.4-.3.7-.3Z"/>`,
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.4 15.4 5.1 5.1"/>',
  'search-fill': '<circle cx="10.5" cy="10.5" r="6.5" stroke-width="2.6"/><path d="m15.4 15.4 5.1 5.1" stroke-width="2.6"/>',
  bell: '<path d="M6 16.5V10.8a6 6 0 0 1 12 0v5.7l1.6 2H4.4Z"/><path d="M10 21.2h4"/>',
  'bell-fill': `<path ${F} d="M12 3.6a7 7 0 0 1 7 7.1v5.4l1.4 1.8a.9.9 0 0 1-.7 1.5H4.3a.9.9 0 0 1-.7-1.5L5 16.1v-5.4a7 7 0 0 1 7-7.1Z"/><path d="M10 21.4h4"/>`,
  chat: '<path d="M20.5 11.3c0 4.1-3.8 7.4-8.5 7.4-1.2 0-2.3-.2-3.3-.6l-4.4 1.6 1.2-3.6a6.9 6.9 0 0 1-2-4.8c0-4.1 3.8-7.4 8.5-7.4s8.5 3.3 8.5 7.4Z"/><circle cx="8.3" cy="11.3" r=".6" fill="currentColor"/><circle cx="12" cy="11.3" r=".6" fill="currentColor"/><circle cx="15.7" cy="11.3" r=".6" fill="currentColor"/>',
  'chat-fill': `<path ${F} d="M21.5 11.3c0 4.7-4.3 8.4-9.5 8.4-1.2 0-2.3-.2-3.3-.5l-4.6 1.7a.8.8 0 0 1-1-1l1.2-3.7A7.9 7.9 0 0 1 2.5 11.3C2.5 6.6 6.8 2.9 12 2.9s9.5 3.7 9.5 8.4Z"/>`,
  user: '<circle cx="12" cy="8" r="4.2"/><path d="M4.2 20.6c.9-3.8 4-6.1 7.8-6.1s6.9 2.3 7.8 6.1"/>',
  'user-fill': `<circle ${F} cx="12" cy="8" r="4.8"/><path ${F} d="M3.3 20.4c1-4.3 4.5-6.8 8.7-6.8s7.7 2.5 8.7 6.8a1 1 0 0 1-1 1.2H4.3a1 1 0 0 1-1-1.2Z"/>`,
  users: '<circle cx="9" cy="8.5" r="3.6"/><path d="M2.8 19.5c.7-3.3 3.2-5.2 6.2-5.2s5.5 1.9 6.2 5.2"/><path d="M15.5 5.2a3.6 3.6 0 0 1 0 6.6"/><path d="M17.6 14.6c1.8.7 3.1 2.4 3.6 4.9"/>',
  settings: gear(),
  'settings-fill': gear().replace('<path ', `<path fill="currentColor" fill-rule="evenodd" `).replace('<circle cx="12" cy="12" r="3"/>', '<circle cx="12" cy="12" r="3" fill="var(--bg, #fff)"/>'),
  compass: '<circle cx="12" cy="12" r="8.6"/><path d="m15.6 8.4-2 5.2-5.2 2 2-5.2Z"/>',
  'compass-fill': `<circle ${F} cx="12" cy="12" r="9.4"/><path d="m15.6 8.4-2 5.2-5.2 2 2-5.2Z" stroke="var(--bg, #fff)" fill="var(--bg, #fff)"/>`,
  menu: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
  'arrow-left': '<path d="M19.5 12h-15"/><path d="m10.5 5.5-6.5 6.5 6.5 6.5"/>',
  'arrow-right': '<path d="M4.5 12h15"/><path d="m13.5 5.5 6.5 6.5-6.5 6.5"/>',
  'arrow-up': '<path d="M12 19.5v-15"/><path d="m5.5 10.5 6.5-6.5 6.5 6.5"/>',
  'chevron-left': '<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>',
  'chevron-right': '<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
  'chevron-down': '<path d="m5.5 9.5 6.5 6.5 6.5-6.5"/>',
  'chevron-up': '<path d="m5.5 14.5 6.5-6.5 6.5 6.5"/>',
  external: '<path d="M13.5 4.5h6v6"/><path d="M19.5 4.5 11 13"/><path d="M17.5 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2h4"/>',

  // Beitragsaktionen
  reply: '<path d="M20 11.2c0 4-3.6 7.2-8 7.2-1.1 0-2.1-.2-3-.5L4.4 19.6l1.3-3.7A6.7 6.7 0 0 1 4 11.2C4 7.2 7.6 4 12 4s8 3.2 8 7.2Z"/>',
  repost: '<path d="M4.5 11V9.2A3.2 3.2 0 0 1 7.7 6H19"/><path d="m16 3 3 3-3 3"/><path d="M19.5 13v1.8a3.2 3.2 0 0 1-3.2 3.2H5"/><path d="m8 21-3-3 3-3"/>',
  heart: '<path d="M12 20.2S3.8 15.4 3.8 9.6a4.3 4.3 0 0 1 4.4-4.4c1.6 0 3 .8 3.8 2.1.8-1.3 2.2-2.1 3.8-2.1a4.3 4.3 0 0 1 4.4 4.4c0 5.8-8.2 10.6-8.2 10.6Z"/>',
  'heart-fill': `<path ${F} d="M12 21.1a1 1 0 0 1-.5-.1C11.1 20.8 2.8 15.9 2.8 9.6A5.3 5.3 0 0 1 8.2 4.2c1.5 0 2.9.6 3.8 1.6a5.2 5.2 0 0 1 3.8-1.6 5.3 5.3 0 0 1 5.4 5.4c0 6.3-8.3 11.2-8.7 11.4a1 1 0 0 1-.5.1Z"/>`,
  quote: '<path d="M4.5 12.5V9a2 2 0 0 1 2-2h3v5.5Zm0 0v.8c0 2.4 1.5 4.2 4 4.7"/><path d="M13.5 12.5V9a2 2 0 0 1 2-2h3v5.5Zm0 0v.8c0 2.4 1.5 4.2 4 4.7"/>',
  bookmark: '<path d="M6.8 3.5h10.4a1.3 1.3 0 0 1 1.3 1.3v15.6L12 16l-6.5 4.4V4.8a1.3 1.3 0 0 1 1.3-1.3Z"/>',
  'bookmark-fill': `<path ${F} d="M6.8 2.6h10.4a2.2 2.2 0 0 1 2.2 2.2v15.6a.9.9 0 0 1-1.4.7L12 17.1l-6 4a.9.9 0 0 1-1.4-.7V4.8a2.2 2.2 0 0 1 2.2-2.2Z"/>`,
  share: '<path d="M12 3.8v11.5"/><path d="m7.5 8.2 4.5-4.5 4.5 4.5"/><path d="M5 12.5v5.8A2.2 2.2 0 0 0 7.2 20.5h9.6a2.2 2.2 0 0 0 2.2-2.2v-5.8"/>',
  more: `<circle ${F} cx="5.5" cy="12" r="1.7"/><circle ${F} cx="12" cy="12" r="1.7"/><circle ${F} cx="18.5" cy="12" r="1.7"/>`,
  'more-vertical': `<circle ${F} cx="12" cy="5.5" r="1.7"/><circle ${F} cx="12" cy="12" r="1.7"/><circle ${F} cx="12" cy="18.5" r="1.7"/>`,
  send: '<path d="M20.5 3.5 10 14"/><path d="M20.5 3.5 14 20.5l-4-6.5-6.5-4Z"/>',
  compose: '<path d="M12.5 4.5H6.8a2.3 2.3 0 0 0-2.3 2.3v10.4a2.3 2.3 0 0 0 2.3 2.3h10.4a2.3 2.3 0 0 0 2.3-2.3v-5.7"/><path d="M17.6 3.6a1.9 1.9 0 0 1 2.8 2.8l-7.6 7.6-3.6.8.8-3.6Z"/>',
  edit: '<path d="M4.5 19.5h4l10.3-10.3a2.1 2.1 0 0 0-3-3L5.5 16.5Z"/><path d="m14 8 3 3"/>',
  trash: '<path d="M4.5 6.5h15"/><path d="M9.5 6.5V4.8a1.3 1.3 0 0 1 1.3-1.3h2.4a1.3 1.3 0 0 1 1.3 1.3v1.7"/><path d="M6.3 6.5 7.2 19a1.7 1.7 0 0 0 1.7 1.5h6.2a1.7 1.7 0 0 0 1.7-1.5l.9-12.5"/><path d="M10 10.5v6M14 10.5v6"/>',
  pin: '<path d="M9 3.5h6"/><path d="M10 3.5v5.2L7 12.8v1.4h10v-1.4l-3-4.1V3.5"/><path d="M12 14.2v6.3"/>',
  'pin-fill': `<path ${F} d="M9 2.6h6a.9.9 0 0 1 0 1.8h-.1v4l2.8 3.9a1 1 0 0 1 .2.5v1.4a.9.9 0 0 1-.9.9h-4.1v5.4a.9.9 0 0 1-1.8 0v-5.4H7a.9.9 0 0 1-.9-.9v-1.4a1 1 0 0 1 .2-.5l2.8-3.9v-4H9a.9.9 0 0 1 0-1.8Z"/>`,
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2.2"/><path d="M15.5 8.5V5.7a2.2 2.2 0 0 0-2.2-2.2H5.7a2.2 2.2 0 0 0-2.2 2.2v7.6a2.2 2.2 0 0 0 2.2 2.2h2.8"/>',
  link: '<path d="M10.2 13.8a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M13.8 10.2a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  translate: '<path d="M3.5 5.5h9"/><path d="M8 3.5v2"/><path d="M10.8 5.5c-.6 3.7-3 6.6-6.3 8"/><path d="M5.8 8.5c.9 2 2.6 3.6 4.7 4.6"/><path d="m12 20.5 4.2-9.5 4.3 9.5"/><path d="M13.4 17.5h5.7"/>',
  flag: '<path d="M5.5 21V4"/><path d="M5.5 4.5c4-2.2 7 2.2 13 0v9c-6 2.2-9-2.2-13 0"/>',
  mute: '<path d="M4 9.5h3.5L12.5 5v14l-5-4.5H4Z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
  volume: '<path d="M4 9.5h3.5L12.5 5v14l-5-4.5H4Z"/><path d="M16 9a4.2 4.2 0 0 1 0 6"/><path d="M18.6 6.5a8 8 0 0 1 0 11"/>',
  block: '<circle cx="12" cy="12" r="8.5"/><path d="m6 6 12 12"/>',
  eye: '<path d="M2.8 12S6.2 5.5 12 5.5 21.2 12 21.2 12 17.8 18.5 12 18.5 2.8 12 2.8 12Z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="M9.9 5.8A9 9 0 0 1 12 5.5c5.8 0 9.2 6.5 9.2 6.5a15.7 15.7 0 0 1-2.4 3.2"/><path d="M6.4 7.3A15 15 0 0 0 2.8 12s3.4 6.5 9.2 6.5a8.6 8.6 0 0 0 4.6-1.3"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="m3.5 3.5 17 17"/>',
  warning: '<path d="M10.3 4.4 2.9 17.3a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.4a2 2 0 0 0-3.4 0Z"/><path d="M12 9.5v4.5"/><circle cx="12" cy="17" r=".5" fill="currentColor"/>',
  info: '<circle cx="12" cy="12" r="8.6"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r=".5" fill="currentColor"/>',
  check: '<path d="m4.5 12.5 4.8 4.8L19.5 7"/>',
  'check-circle': '<circle cx="12" cy="12" r="8.6"/><path d="m8 12.3 2.8 2.8L16.2 9.6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  plus: '<path d="M12 4.5v15M4.5 12h15"/>',
  minus: '<path d="M4.5 12h15"/>',
  refresh: '<path d="M20 11.5A8 8 0 0 0 5.6 6.8L4 8.5"/><path d="M4 4v4.5h4.5"/><path d="M4 12.5a8 8 0 0 0 14.4 4.7l1.6-1.7"/><path d="M20 20v-4.5h-4.5"/>',
  filter: '<path d="M3.5 5h17l-6.5 8v6l-4 1.5V13Z"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  logout: '<path d="M14 4.5h3.3a2.2 2.2 0 0 1 2.2 2.2v10.6a2.2 2.2 0 0 1-2.2 2.2H14"/><path d="M10 16.5 5.5 12 10 7.5"/><path d="M5.5 12H15"/>',
  login: '<path d="M14 4.5h3.3a2.2 2.2 0 0 1 2.2 2.2v10.6a2.2 2.2 0 0 1-2.2 2.2H14"/><path d="M9.5 7.5 14 12l-4.5 4.5"/><path d="M14 12H4.5"/>',
  upload: '<path d="M12 15.5V4"/><path d="m7.5 8.5 4.5-4.5 4.5 4.5"/><path d="M4.5 15v3.3a2.2 2.2 0 0 0 2.2 2.2h10.6a2.2 2.2 0 0 0 2.2-2.2V15"/>',
  download: '<path d="M12 4v11.5"/><path d="m7.5 11 4.5 4.5 4.5-4.5"/><path d="M4.5 15v3.3a2.2 2.2 0 0 0 2.2 2.2h10.6a2.2 2.2 0 0 0 2.2-2.2V15"/>',
  clock: '<circle cx="12" cy="12" r="8.6"/><path d="M12 7.5V12l3 2"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.4"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  'user-plus': '<circle cx="10" cy="8" r="4"/><path d="M3 20.5c.8-3.6 3.6-5.8 7-5.8 1.6 0 3 .4 4.2 1.2"/><path d="M18.5 13.5v7M15 17h7"/>',
  'user-check': '<circle cx="10" cy="8" r="4"/><path d="M3 20.5c.8-3.6 3.6-5.8 7-5.8 1.6 0 3 .4 4.2 1.2"/><path d="m15 17.5 2.2 2.2 4.3-4.7"/>',
  'user-switch': '<circle cx="9" cy="8.5" r="3.6"/><path d="M2.8 19.5c.7-3.3 3.2-5.2 6.2-5.2 1.4 0 2.7.4 3.8 1.2"/><path d="M15 9.5h6l-2-2"/><path d="M21 14h-6l2 2"/>',

  // Inhalte & Medien
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.6"/><circle cx="9" cy="9.8" r="1.7"/><path d="m4 17.5 4.7-4.7a1.2 1.2 0 0 1 1.7 0l3.6 3.6 2-2a1.2 1.2 0 0 1 1.7 0l2.8 2.8"/>',
  video: '<rect x="2.5" y="6" width="13.5" height="12" rx="2.6"/><path d="m16 10.3 4.2-2.6a.8.8 0 0 1 1.3.7v7.2a.8.8 0 0 1-1.3.7L16 13.7"/>',
  gif: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M10 9.5H8.2a1.5 1.5 0 0 0-1.5 1.5v2a1.5 1.5 0 0 0 1.5 1.5H10V12.3H8.8"/><path d="M12.8 9.5v5"/><path d="M15.6 14.5v-5h2.7M15.6 12h2.2"/>',
  play: `<path ${F} d="M7.2 4.4v15.2a1.1 1.1 0 0 0 1.7.9l11.6-7.6a1.1 1.1 0 0 0 0-1.8L8.9 3.5a1.1 1.1 0 0 0-1.7.9Z"/>`,
  pause: `<rect ${F} x="5.5" y="4" width="4.6" height="16" rx="1.4"/><rect ${F} x="13.9" y="4" width="4.6" height="16" rx="1.4"/>`,
  'skip-back': '<path d="M12.5 7.5A6.5 6.5 0 1 1 6 14"/><path d="M12.5 4.5v6l-3-3Z"/>',
  'skip-forward': '<path d="M11.5 7.5A6.5 6.5 0 1 0 18 14"/><path d="M11.5 4.5v6l3-3Z"/>',
  fullscreen: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>',
  headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3.5" y="14" width="4.5" height="6.5" rx="1.8"/><rect x="16" y="14" width="4.5" height="6.5" rx="1.8"/>',
  mic: '<rect x="8.5" y="3" width="7" height="11.5" rx="3.5"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/>',
  camera: '<path d="M3.5 8.7a2.2 2.2 0 0 1 2.2-2.2h1.9l1.6-2.2h5.6l1.6 2.2h1.9a2.2 2.2 0 0 1 2.2 2.2v9.1a2.2 2.2 0 0 1-2.2 2.2H5.7a2.2 2.2 0 0 1-2.2-2.2Z"/><circle cx="12" cy="13" r="3.6"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
  poll: '<path d="M4.5 6.5h9M4.5 12h15M4.5 17.5h6"/><circle cx="17.5" cy="6.5" r="1.4" fill="currentColor"/>',
  emoji: '<circle cx="12" cy="12" r="8.6"/><path d="M8.4 14.2a4.4 4.4 0 0 0 7.2 0"/><circle cx="9.2" cy="9.8" r=".9" fill="currentColor"/><circle cx="14.8" cy="9.8" r=".9" fill="currentColor"/>',
  at: '<circle cx="12" cy="12" r="3.6"/><path d="M15.6 8.4v4.8a2.4 2.4 0 0 0 4.8 0V12a8.4 8.4 0 1 0-3.4 6.8"/>',
  hashtag: '<path d="M9.8 3.8 7.8 20.2M16.2 3.8l-2 16.4M4.5 8.8h16M3.5 15.2h16"/>',
  globe: '<circle cx="12" cy="12" r="8.6"/><path d="M3.4 12h17.2"/><path d="M12 3.4c2.3 2.3 3.5 5.2 3.5 8.6s-1.2 6.3-3.5 8.6c-2.3-2.3-3.5-5.2-3.5-8.6S9.7 5.7 12 3.4Z"/>',
  lock: '<rect x="4.8" y="10.5" width="14.4" height="10" rx="2.3"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7"/>',
  unlock: '<rect x="4.8" y="10.5" width="14.4" height="10" rx="2.3"/><path d="M8 10.5V7.8a4 4 0 0 1 7.7-1.6"/>',
  moon: '<path d="M19.8 14.6A8 8 0 0 1 9.4 4.2a8 8 0 1 0 10.4 10.4Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M5.5 18.5l1.4-1.4M17.1 6.9l1.4-1.4"/>',
  palette: '<path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.3 0 1.8-1 1.5-2-.4-1.4.3-2.6 1.8-2.6h1.6c2 0 3.6-1.6 3.6-3.6 0-4.8-3.9-8.8-8.5-8.8Z"/><circle cx="7.8" cy="11" r="1.1" fill="currentColor"/><circle cx="10.5" cy="7.5" r="1.1" fill="currentColor"/><circle cx="15" cy="8" r="1.1" fill="currentColor"/>',
  text: '<path d="M5 6.5V5h14v1.5"/><path d="M12 5v14.5M9.5 19.5h5"/>',
  star: '<path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8Z"/>',
  sparkle: '<path d="M12 3.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5Z"/><path d="M19 17v4M17 19h4"/>',
  trending: '<path d="m3.5 17.5 6-6 4 4 7-7"/><path d="M15 8.5h5.5V14"/>',
  inbox: '<path d="M3.5 13.5 6 5.8a1.8 1.8 0 0 1 1.7-1.3h8.6A1.8 1.8 0 0 1 18 5.8l2.5 7.7v4.8a2.2 2.2 0 0 1-2.2 2.2H5.7a2.2 2.2 0 0 1-2.2-2.2Z"/><path d="M3.5 13.5h5l1.2 2h4.6l1.2-2h5"/>',
  folder: '<path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v8.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/>',
  article: '<rect x="4" y="3.5" width="16" height="17" rx="2.4"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  reader: '<path d="M12 6.5c-2-1.6-5-2-8.5-1.6v13.4c3.5-.4 6.5 0 8.5 1.6 2-1.6 5-2 8.5-1.6V4.9c-3.5-.4-6.5 0-8.5 1.6Z"/><path d="M12 6.5v13.4"/>',
  rss: `<path d="M5 11a8 8 0 0 1 8 8"/><path d="M5 4.8A14.2 14.2 0 0 1 19.2 19"/><circle ${F} cx="6" cy="18" r="1.7"/>`,
  feed: '<path d="m12 3.6 8.4 4.4-8.4 4.4L3.6 8Z"/><path d="m3.6 12 8.4 4.4 8.4-4.4"/><path d="m3.6 16 8.4 4.4 8.4-4.4"/>',
  list: `<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle ${F} cx="4.8" cy="6.5" r="1.2"/><circle ${F} cx="4.8" cy="12" r="1.2"/><circle ${F} cx="4.8" cy="17.5" r="1.2"/>`,
  mix: '<path d="M4 6h3.5c4.5 0 4.5 12 9 12H20"/><path d="M4 18h3.5c4.5 0 4.5-12 9-12H20"/><path d="m17.5 3.5 2.5 2.5-2.5 2.5M17.5 15.5l2.5 2.5-2.5 2.5"/>',
  layers: '<rect x="3.5" y="9" width="11.5" height="11.5" rx="2.2"/><path d="M8.5 9V5.7a2.2 2.2 0 0 1 2.2-2.2h7.6a2.2 2.2 0 0 1 2.2 2.2v7.6a2.2 2.2 0 0 1-2.2 2.2H15"/>',
  cw: '<path d="M12 3.5 20 7v5.5c0 4.4-3.4 7.4-8 8.5-4.6-1.1-8-4.1-8-8.5V7Z"/><path d="M12 8.5v4"/><circle cx="12" cy="15.6" r=".5" fill="currentColor"/>',
  server: '<rect x="3.5" y="4" width="17" height="7" rx="2"/><rect x="3.5" y="13" width="17" height="7" rx="2"/><circle cx="7.5" cy="7.5" r=".6" fill="currentColor"/><circle cx="7.5" cy="16.5" r=".6" fill="currentColor"/>',
  key: '<circle cx="8" cy="15" r="4.5"/><path d="m11.2 11.8 8.8-8.8M16.5 6.5l2.5 2.5M14 9l2 2"/>',
  butterfly: '<path d="M12 8c-1.8-3.3-5.6-5.6-7.4-4.5C3 4.5 4.2 9.2 6 10.5c-2.8.8-2.6 4.6-.2 5.6 2.4 1 4.8-.8 6.2-3.8 1.4 3 3.8 4.8 6.2 3.8 2.4-1 2.6-4.8-.2-5.6 1.8-1.3 3-6 1.4-7C17.6 2.4 13.8 4.7 12 8Z"/>',
  mastodon: '<path d="M20 9.2c0-3.6-2.4-4.7-2.4-4.7C16.4 4 14.3 3.7 12 3.7h-.1c-2.3 0-4.4.3-5.6.8 0 0-2.4 1.1-2.4 4.7 0 4.3-.3 9.6 3.9 10.7 1.6.4 3 .5 4.1.4 2-.1 3.2-.7 3.2-.7l-.1-1.5s-1.4.5-3 .4c-1.6 0-3.3-.2-3.5-2.2 1.2.3 2.5.4 3.7.5 1.6 0 3.2-.1 4.7-.5 2.9-.7 3.1-3.7 3.2-6.4Z"/><path d="M8.2 13.5V9.6c0-1 .7-1.8 1.7-1.8s1.8.6 1.8 1.8v2.1-2.1c0-1.2.8-1.8 1.8-1.8s1.7.8 1.7 1.8v3.9"/>',
  pixelfed: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><path d="M10 16.5v-8h2.8a2.7 2.7 0 0 1 0 5.4H10"/>',
  misskey: '<path d="M4.5 17.5V8a1.6 1.6 0 0 1 2.9-.9L12 13.2l4.6-6.1a1.6 1.6 0 0 1 2.9.9v9.5"/><circle cx="12" cy="18.2" r="1.2" fill="currentColor" stroke="none"/>',
  lemmy: '<path d="M5 17.5c0-5.2 3.1-9 7-9s7 3.8 7 9"/><path d="M3.8 17.5h16.4"/><path d="M8.6 9.2 7 5.2M15.4 9.2 17 5.2"/><circle cx="9.6" cy="13.3" r=".9" fill="currentColor" stroke="none"/><circle cx="14.4" cy="13.3" r=".9" fill="currentColor" stroke="none"/><path d="M11 15.6h2"/>',
  peertube: '<path d="M6 4.5v6.8l5.4-3.4Z"/><path d="M6 12.7v6.8l5.4-3.4Z"/><path d="M12.6 8.6v6.8L18 12Z"/>',
  spark: '<path d="M13.2 3.5 6.5 13.2h4.8l-1 7.3 6.9-10h-4.9Z"/><path d="M19 4v2.6M17.7 5.3h2.6"/>',
  skylight: '<path d="M3.5 18.5h17"/><path d="M6.8 18.5a5.2 5.2 0 0 1 10.4 0"/><path d="M12 6.5v2.4M5.8 9.8l1.7 1.7M18.2 9.8l-1.7 1.7"/><path d="m10.8 14.6 2.6 1.6-2.6 1.6Z" fill="currentColor" stroke="none"/>',
  upvote: '<path d="M12 4.2 4.8 12H9v7.3a.7.7 0 0 0 .7.7h4.6a.7.7 0 0 0 .7-.7V12h4.2Z"/>',
  'upvote-fill': `<path ${F} d="M11.3 3.5a1 1 0 0 1 1.4 0l7.2 7.8a1 1 0 0 1-.7 1.7H16v6.3a1.7 1.7 0 0 1-1.7 1.7H9.7A1.7 1.7 0 0 1 8 19.3V13H5.1a1 1 0 0 1-.7-1.7Z"/>`,
  downvote: '<path d="M12 19.8 19.2 12H15V4.7a.7.7 0 0 0-.7-.7H9.7a.7.7 0 0 0-.7.7V12H4.8Z"/>',
  'downvote-fill': `<path ${F} d="M12.7 20.5a1 1 0 0 1-1.4 0l-7.2-7.8a1 1 0 0 1 .7-1.7H8V4.7A1.7 1.7 0 0 1 9.7 3h4.6A1.7 1.7 0 0 1 16 4.7V11h2.9a1 1 0 0 1 .7 1.7Z"/>`,
  community: '<circle cx="12" cy="8" r="3.2"/><circle cx="5.5" cy="10.5" r="2.3"/><circle cx="18.5" cy="10.5" r="2.3"/><path d="M6.5 19.5c.6-3.3 2.8-5.3 5.5-5.3s4.9 2 5.5 5.3"/><path d="M2.5 18c.3-1.9 1.4-3.1 3-3.4M21.5 18c-.3-1.9-1.4-3.1-3-3.4"/>',
  galaxy: GALAXY_PATHS,
  'galaxy-fill': GALAXY_PATHS.replace(/<path /g, '<path stroke-width="2.6" '),
  orbit: '<circle cx="12" cy="12" r="3"/><ellipse cx="12" cy="12" rx="9.2" ry="4" transform="rotate(-28 12 12)"/><circle cx="19.6" cy="7.6" r="1.2" fill="currentColor" stroke="none"/>',
};

export type IconName = keyof typeof ICONS;

export const ICON_NAMES = Object.keys(ICONS).sort();
