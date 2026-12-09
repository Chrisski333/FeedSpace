import { describe, expect, it } from 'vitest';
import { graphemeLength, mastodonLength, splitIntoThread, tokenAtCursor } from '../lib/text';
import { detectEmbed, directMediaType } from '../lib/embeds';
import { shortTime } from '../lib/time';

describe('Textwerkzeuge', () => {
  it('zählt Grapheme wie Bluesky', () => {
    expect(graphemeLength('👨‍👩‍👧 ä')).toBe(3);
  });

  it('zählt URLs und Fediverse-Handles wie Mastodon', () => {
    expect(mastodonLength('https://example.com/ein/sehr/langer/pfad/der/viele/zeichen/hat')).toBe(23);
    expect(mastodonLength('hallo @alice@mastodon.social')).toBe('hallo @alice'.length);
  });

  it('teilt lange Texte in einen nummerierten Thread', () => {
    const text = Array.from({ length: 120 }, (_, i) => `Wort${i}`).join(' ');
    const parts = splitIntoThread(text, 300);
    expect(parts.length).toBeGreaterThan(1);
    parts.forEach((p, i) => {
      expect(graphemeLength(p)).toBeLessThanOrEqual(300);
      expect(p.endsWith(`(${i + 1}/${parts.length})`)).toBe(true);
    });
    expect(splitIntoThread('kurz', 300)).toEqual(['kurz']);
  });

  it('erkennt Erwähnungen und Hashtags am Cursor', () => {
    expect(tokenAtCursor('Hallo @ali', 10)).toEqual({ kind: '@', query: 'ali', start: 6 });
    expect(tokenAtCursor('#fedi', 5)).toEqual({ kind: '#', query: 'fedi', start: 0 });
    expect(tokenAtCursor('mail@test', 9)).toBeNull();
  });
});

describe('Einbettungen', () => {
  it('erkennt Video- und Audio-Plattformen', () => {
    expect(detectEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m5s')?.embedUrl).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&playsinline=1&start=65');
    expect(detectEmbed('https://youtu.be/dQw4w9WgXcQ')?.provider).toBe('YouTube');
    expect(detectEmbed('https://www.youtube.com/shorts/abcdefghijk')?.aspect).toBeCloseTo(9 / 16);
    expect(detectEmbed('https://vimeo.com/123456')?.embedUrl).toContain('player.vimeo.com/video/123456');
    expect(detectEmbed('https://open.spotify.com/track/abc')?.height).toBe(152);
    expect(detectEmbed('https://tube.example/w/9c9de5e8-0a1e-484a-b099-e80766180a6d')?.provider).toBe('PeerTube');
    expect(detectEmbed('https://example.com/artikel')).toBeUndefined();
  });

  it('erkennt direkte Mediendateien', () => {
    expect(directMediaType('https://media.tenor.com/x/y.gif')).toBe('image');
    expect(directMediaType('https://x.org/a.MP3')).toBe('audio');
    expect(directMediaType('https://x.org/page')).toBeUndefined();
  });

  it('formatiert relative Zeiten', () => {
    const now = Date.parse('2026-11-24T12:00:00Z');
    expect(shortTime('2026-11-24T11:59:30Z', now)).toBe('30 s');
    expect(shortTime('2026-11-24T11:15:00Z', now)).toBe('45 Min.');
    expect(shortTime('2026-11-24T07:00:00Z', now)).toBe('5 Std.');
  });
});
