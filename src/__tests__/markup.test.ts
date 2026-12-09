import { describe, expect, it } from 'vitest';
import { markdownToHtml, mfmToHtml } from '../lib/markup';

describe('Markup', () => {
  it('wandelt Markdown sicher in HTML um', () => {
    const html = markdownToHtml('**fett** und [Link](https://example.org)\n\n<script>alert(1)</script>');
    expect(html).toContain('<strong>fett</strong>');
    expect(html).toContain('href="https://example.org"');
    expect(html).not.toContain('<script');
  });

  it('versteht Lemmy-Spoiler', () => {
    expect(markdownToHtml(':::spoiler Lösung\nGeheim\n:::')).toContain('<details>');
  });

  it('wandelt MFM mit Erwähnungen, Hashtags, Effekten und Emojis um', () => {
    const r = mfmToHtml('Hallo @alice@misskey.io und @bob! $[shake **Wow**] #Fediverse :blob:\nhttps://example.org/x', {
      host: 'example.social',
      emojis: [{ shortcode: 'blob', url: 'https://x/blob.png' }],
    });
    expect(r.html).toContain('class="mention"');
    expect(r.mentions.map((m) => m.acct)).toEqual(['alice@misskey.io', 'bob@example.social']);
    expect(r.tags[0].name).toBe('Fediverse');
    expect(r.html).toContain('<b>Wow</b>');
    expect(r.html).not.toContain('$[');
    expect(r.html).toContain('class="emoji"');
    expect(r.html).toContain('href="https://example.org/x"');
  });
});
