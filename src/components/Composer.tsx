import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { Account, ComposeDraft, ComposeMedia, ULinkCard, UProfile, Visibility } from '../api/types';
import { apiFamily, getClient, isMastodon } from '../api/registry';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { useSettings } from '../state/settings';
import { errorMessage, toast, useUi, type ComposerContext } from '../state/ui';
import { networkOf } from '../lib/sources';
import { extractFirstUrl, graphemeLength, mastodonLength, splitIntoThread, tokenAtCursor } from '../lib/text';
import { fetchLinkPreview } from '../lib/linkpreview';
import { EMOJI_GROUPS } from '../lib/emoji';
import { postPath } from '../lib/routes';
import { useDebounced } from '../lib/hooks';
import { Avatar, Modal, Spinner, useMenu } from './ui';
import { RichText } from './RichText';
import { LinkCard } from './Embeds';

const LANGS: [string, string][] = [
  ['de', 'Deutsch'],
  ['en', 'Englisch'],
  ['fr', 'Französisch'],
  ['es', 'Spanisch'],
  ['it', 'Italienisch'],
  ['nl', 'Niederländisch'],
  ['pl', 'Polnisch'],
  ['pt', 'Portugiesisch'],
  ['tr', 'Türkisch'],
  ['uk', 'Ukrainisch'],
  ['ru', 'Russisch'],
  ['ja', 'Japanisch'],
  ['zh', 'Chinesisch'],
  ['ar', 'Arabisch'],
];

const VISIBILITY: { id: Visibility; icon: string; label: string; desc: string }[] = [
  { id: 'public', icon: 'globe', label: 'Öffentlich', desc: 'Für alle sichtbar, in öffentlichen Timelines' },
  { id: 'unlisted', icon: 'unlock', label: 'Nicht gelistet', desc: 'Für alle sichtbar, aber nicht in Timelines' },
  { id: 'private', icon: 'lock', label: 'Nur Follower', desc: 'Nur für deine Follower sichtbar' },
  { id: 'direct', icon: 'at', label: 'Nur Erwähnte', desc: 'Private Nachricht an erwähnte Konten' },
];

const SELF_LABELS: { id: string; label: string }[] = [
  { id: 'sexual', label: 'Anzüglich' },
  { id: 'nudity', label: 'Nacktheit' },
  { id: 'porn', label: 'Pornografie' },
  { id: 'graphic-media', label: 'Drastische Inhalte' },
];

const DRAFT_KEY = 'fs.draft';

export function ComposerHost() {
  const ctx = useUi((s) => s.composer);
  const close = useUi((s) => s.closeComposer);
  if (!ctx) return null;
  return <Composer ctx={ctx} onClose={close} />;
}

function Composer({ ctx, onClose }: { ctx: ComposerContext; onClose: () => void }) {
  const allAccounts = useAccounts((s) => s.accounts);
  const settings = useSettings();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const menu = useMenu();

  // Konten, die für diesen Kontext in Frage kommen
  const eligible = useMemo(() => {
    if (ctx.editOf) return allAccounts.filter((a) => a.id === ctx.editOf!.sourceId);
    if (ctx.replyTo) {
      // Antworten nur mit Konten derselben Schnittstelle (z. B. Lemmy → Lemmy/PieFed)
      const src = allAccounts.find((a) => a.id === ctx.replyTo!.sourceId);
      return src ? allAccounts.filter((a) => apiFamily(a) === apiFamily(src)) : allAccounts.filter((a) => a.protocol === ctx.replyTo!.protocol);
    }
    if (ctx.visibility === 'direct') return allAccounts.filter((a) => getClient(a.id).features.visibility);
    return allAccounts;
  }, [allAccounts, ctx]);

  const initialSelection = () => {
    if (ctx.accountIds?.length) return ctx.accountIds;
    if (ctx.editOf) return [ctx.editOf.sourceId];
    if (ctx.replyTo) return eligible.some((a) => a.id === ctx.replyTo!.sourceId) ? [ctx.replyTo.sourceId] : eligible.slice(0, 1).map((a) => a.id);
    if (ctx.quote && eligible.some((a) => a.id === ctx.quote!.sourceId)) return [ctx.quote.sourceId];
    const def = settings.defaultComposeAccounts.filter((id) => eligible.some((a) => a.id === id));
    return def.length ? def : eligible.slice(0, 1).map((a) => a.id);
  };

  const savedDraft = !ctx.replyTo && !ctx.quote && !ctx.editOf && !ctx.text && !ctx.mention ? localStorage.getItem(DRAFT_KEY) : null;
  const [selected, setSelected] = useState<string[]>(initialSelection);
  const [text, setText] = useState(() => {
    if (ctx.text) return ctx.text;
    if (ctx.mention) return `@${ctx.mention} `;
    if (ctx.replyTo && ctx.replyTo.protocol === 'activitypub') {
      // Mastodon: Erwähnungen der Unterhaltung voranstellen
      const me = allAccounts.find((a) => a.id === ctx.replyTo!.sourceId);
      const handles = [ctx.replyTo.author.handle, ...(ctx.replyTo.content.mentions ?? []).map((m) => m.acct)]
        .map((h) => h.replace(/^@/, ''))
        .filter((h, i, arr) => arr.indexOf(h) === i && h !== me?.handle && h.split('@')[0] !== me?.handle.split('@')[0]);
      return handles.map((h) => `@${h}`).join(' ') + (handles.length ? ' ' : '');
    }
    return savedDraft ?? '';
  });
  const [media, setMedia] = useState<ComposeMedia[]>([]);
  const [cw, setCw] = useState<string | null>(ctx.replyTo?.contentWarning && ctx.replyTo.protocol === 'activitypub' ? ctx.replyTo.contentWarning : null);
  const [sensitive, setSensitive] = useState(false);
  const [selfLabels, setSelfLabels] = useState<string[]>([]);
  const [visibility, setVisibility] = useState<Visibility>(
    ctx.visibility ?? (ctx.replyTo?.visibility && ctx.replyTo.visibility !== 'public' ? ctx.replyTo.visibility : 'public'),
  );
  const [language, setLanguage] = useState(settings.postLanguage);
  const [poll, setPoll] = useState<ComposeDraft['poll'] | null>(null);
  const [threadgate, setThreadgate] = useState<string[]>(['everybody']);
  const [disableQuotes, setDisableQuotes] = useState(false);
  const [quotePolicy, setQuotePolicy] = useState<'public' | 'followers' | 'nobody'>('public');
  const [scheduledAt, setScheduledAt] = useState<string | null>(null);
  const [linkCard, setLinkCard] = useState<ULinkCard | null>(null);
  const [dismissedCard, setDismissedCard] = useState<string | null>(null);
  const [altEdit, setAltEdit] = useState<number | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [customEmojis, setCustomEmojis] = useState<{ shortcode: string; url: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string>('');
  const [suggest, setSuggest] = useState<{ items: (UProfile | string)[]; start: number; kind: '@' | '#'; index: number } | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const accounts = eligible.filter((a) => selected.includes(a.id));
  // Mastodon 5.0: Einstellung „Inhaltswarnung standardmäßig an“ übernehmen
  useEffect(() => {
    if (ctx.editOf || ctx.replyTo) return;
    let cancelled = false;
    Promise.all(
      accounts.map((a) => (getClient(a.id) as { getPostingDefaults?: () => Promise<{ cwField?: boolean }> }).getPostingDefaults?.().catch(() => undefined)),
    ).then((defs) => {
      if (!cancelled && defs.some((d) => d?.cwField)) setCw((c) => c ?? '');
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected.join()]);
  const hasBsky = accounts.some((a) => a.protocol === 'atproto');
  const hasBskyFamily = accounts.some((a) => apiFamily(a) === 'bsky');
  const clients = accounts.map((a) => getClient(a.id));
  const hasFedi = clients.some((c) => c.features.contentWarning || c.features.visibility);
  const maxMedia = Math.min(...clients.map((c) => c.features.maxMedia), clients.some((c) => c.features.maxMedia > 4) && !hasBsky ? 16 : 4);
  const canPoll = clients.some((c) => c.features.polls);
  const canSchedule = clients.length > 0 && clients.every((c) => c.features.scheduled);
  const needsTitle = !ctx.replyTo && !ctx.editOf && clients.some((c) => c.features.titleRequired);
  const lemmyClients = !ctx.replyTo && !ctx.editOf ? clients.filter((c) => c.features.communityRequired) : [];
  const [title, setTitle] = useState('');
  const [communities, setCommunities] = useState<Record<string, string>>({});
  const canQuotePolicy = clients.some((c) => c.account.protocol === 'activitypub' && c.features.quotes);

  // Bearbeiten: Quelltext laden
  useEffect(() => {
    const p = ctx.editOf;
    if (!p) return;
    const c = getClient(p.sourceId);
    if (isMastodon(c)) {
      c.getSource(p)
        .then((src) => {
          setText(src.text);
          if (src.spoiler) setCw(src.spoiler);
        })
        .catch(() => setText(p.content.text));
    } else setText(p.content.text);
    if (p.visibility) setVisibility(p.visibility);
    if (p.sensitive) setSensitive(true);
  }, [ctx.editOf]);

  // Entwurf sichern
  useEffect(() => {
    if (ctx.replyTo || ctx.quote || ctx.editOf) return;
    if (text.trim()) localStorage.setItem(DRAFT_KEY, text);
    else localStorage.removeItem(DRAFT_KEY);
  }, [text, ctx]);

  // Custom-Emojis der ersten Mastodon-Instanz
  useEffect(() => {
    if (!emojiOpen) return;
    const c = clients.find((x) => 'getCustomEmojis' in x) as { getCustomEmojis?: () => Promise<{ shortcode: string; url: string }[]> } | undefined;
    c?.getCustomEmojis?.().then(setCustomEmojis).catch(() => setCustomEmojis([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emojiOpen, selected.join()]);

  // Link-Vorschau für Bluesky
  const firstUrl = useDebounced(extractFirstUrl(text), 600);
  useEffect(() => {
    if (!(hasBskyFamily || lemmyClients.length) || !firstUrl || media.length || ctx.quote || firstUrl === dismissedCard) {
      setLinkCard(null);
      return;
    }
    let cancelled = false;
    fetchLinkPreview(firstUrl).then((card) => !cancelled && setLinkCard(card));
    return () => {
      cancelled = true;
    };
  }, [firstUrl, hasBskyFamily, lemmyClients.length, media.length, ctx.quote, dismissedCard]);

  // Autovervollständigung
  const updateSuggest = async (value: string, pos: number) => {
    const tok = tokenAtCursor(value, pos);
    if (!tok || tok.query.length < 1 || !accounts.length) {
      setSuggest(null);
      return;
    }
    try {
      const c = clients[0];
      if (tok.kind === '@') {
        const items = await c.typeahead(tok.query);
        setSuggest(items.length ? { items, start: tok.start, kind: '@', index: 0 } : null);
      } else if ('searchHashtags' in c && typeof c.searchHashtags === 'function') {
        const tags: string[] = await c.searchHashtags(tok.query);
        setSuggest(tags.length ? { items: tags, start: tok.start, kind: '#', index: 0 } : null);
      }
    } catch {
      setSuggest(null);
    }
  };

  const applySuggest = (item: UProfile | string) => {
    if (!suggest || !textRef.current) return;
    const pos = textRef.current.selectionStart;
    const insert = typeof item === 'string' ? `#${item} ` : `@${item.handle} `;
    const next = text.slice(0, suggest.start) + insert + text.slice(pos);
    setText(next);
    setSuggest(null);
    requestAnimationFrame(() => {
      const p = suggest.start + insert.length;
      textRef.current?.setSelectionRange(p, p);
      textRef.current?.focus();
    });
  };

  const insertAtCursor = (s: string) => {
    const el = textRef.current;
    if (!el) return setText(text + s);
    const start = el.selectionStart;
    const end = el.selectionEnd;
    setText(text.slice(0, start) + s + text.slice(end));
    requestAnimationFrame(() => {
      el.setSelectionRange(start + s.length, start + s.length);
      el.focus();
    });
  };

  // Medien hinzufügen
  const addFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    const next = [...media];
    for (const file of list) {
      const type: ComposeMedia['type'] = file.type === 'image/gif' ? 'gif' : file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'audio' : 'image';
      if (!['image', 'gif', 'video', 'audio'].includes(type)) continue;
      if (hasBsky && type === 'audio') {
        toast('Netzwerke im AT Protocol unterstützen keine Audio-Anhänge.', 'error');
        continue;
      }
      if (type !== 'video' && clients.some((c) => c.features.mediaRequired === 'video') && !ctx.replyTo) {
        toast('PeerTube und Skylight erwarten ein Video.', 'error');
        continue;
      }
      if (hasBsky && (type === 'video' ? next.length > 0 : next.some((m) => m.type === 'video'))) {
        toast('Bluesky erlaubt entweder bis zu 4 Bilder oder 1 Video.', 'error');
        continue;
      }
      if (next.length >= maxMedia) {
        toast(`Maximal ${maxMedia} Anhänge.`, 'error');
        break;
      }
      const previewUrl = URL.createObjectURL(file);
      const dims = await mediaDimensions(file, previewUrl, type);
      next.push({ file, alt: '', previewUrl, type, ...dims });
    }
    setMedia(next);
    if (next.length) setPoll(null);
  };

  useEffect(() => () => media.forEach((m) => URL.revokeObjectURL(m.previewUrl)), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Zeichenzählung je Konto
  const counters = accounts.map((a) => {
    const c = getClient(a.id);
    if (a.protocol === 'atproto' && a.software === 'spark') {
      const len = graphemeLength(text);
      return { a, len, max: c.features.maxChars, over: len > c.features.maxChars, parts: 1 };
    }
    if (a.protocol === 'atproto') {
      const len = graphemeLength(text);
      const parts = len > c.features.maxChars ? splitIntoThread(text, c.features.maxChars).length : 1;
      return { a, len, max: c.features.maxChars, over: false, parts };
    }
    const len = apiFamily(a) === 'mastodon' ? mastodonLength(text, a.limits?.charsPerUrl ?? 23) + (cw ? [...cw].length : 0) : [...text].length;
    return { a, len, max: c.features.maxChars, over: len > c.features.maxChars, parts: 1 };
  });
  const over = counters.some((c) => c.over);
  const missingAlt = settings.requireAltText && media.some((m) => (m.type === 'image' || m.type === 'gif') && !m.alt.trim());
  const empty = !text.trim() && !media.length && !ctx.quote;
  // Netzwerkspezifische Voraussetzungen (Titel, Community, Pflichtmedien)
  const issues: string[] = [];
  if (!ctx.replyTo && !ctx.editOf) {
    for (const c of clients) {
      const name = `@${c.account.handle}`;
      if (c.features.titleRequired && !title.trim()) issues.push(`${name}: Titel fehlt`);
      if (c.features.communityRequired && !communities[c.account.id]) issues.push(`${name}: Community auswählen`);
      if (c.features.mediaRequired === 'video' && !media.some((m) => m.type === 'video')) issues.push(`${name}: braucht ein Video`);
      if (c.features.mediaRequired === 'any' && !media.length) issues.push(`${name}: braucht ein Foto oder Video`);
    }
  }
  const emptyAllowed = !text.trim() && (!!title.trim() || media.length > 0);
  const canSend =
    !busy && accounts.length > 0 && !over && (!empty || emptyAllowed) && !missingAlt && issues.length === 0 && (!poll || poll.options.filter(Boolean).length >= 2);

  const submit = async () => {
    if (!canSend) return;
    setBusy(true);
    const draft: ComposeDraft = {
      text,
      media,
      contentWarning: cw ?? undefined,
      sensitive: sensitive || !!cw,
      selfLabels,
      visibility,
      language,
      poll: poll ?? undefined,
      replyTo: ctx.replyTo,
      quote: ctx.quote,
      threadgate,
      disableQuotes,
      quotePolicy: canQuotePolicy ? quotePolicy : undefined,
      linkCard: linkCard ?? undefined,
      scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : undefined,
      editOf: ctx.editOf,
      title: title.trim() || undefined,
      communities,
    };
    const failures: string[] = [];
    let firstPost: Awaited<ReturnType<ReturnType<typeof getClient>['publish']>>;
    for (const a of accounts) {
      setProgress(`Veröffentliche auf @${a.handle} …`);
      try {
        const p = await getClient(a.id).publish(draft);
        firstPost ??= p;
      } catch (e) {
        failures.push(`@${a.handle}: ${errorMessage(e)}`);
      }
    }
    setBusy(false);
    setProgress('');
    if (failures.length === accounts.length) {
      toast(failures.join('\n'), 'error');
      return;
    }
    if (failures.length) toast(`Teilweise fehlgeschlagen – ${failures.join('; ')}`, 'error');
    else toast(ctx.editOf ? 'Beitrag aktualisiert' : scheduledAt ? 'Beitrag geplant' : accounts.length > 1 ? `Auf ${accounts.length} Konten veröffentlicht` : 'Veröffentlicht', 'success');
    localStorage.removeItem(DRAFT_KEY);
    qc.invalidateQueries({ queryKey: ['thread'] });
    onClose();
    if (ctx.replyTo && firstPost) navigate(postPath(ctx.replyTo));
  };

  const visInfo = VISIBILITY.find((v) => v.id === visibility)!;
  const gateLabel = threadgate.includes('everybody') ? 'Alle dürfen antworten' : threadgate.length === 0 ? 'Niemand darf antworten' : 'Antworten eingeschränkt';

  const heading = ctx.editOf ? 'Beitrag bearbeiten' : ctx.replyTo ? 'Antworten' : ctx.quote ? 'Zitieren' : 'Neuer Beitrag';

  if (!allAccounts.length) {
    return (
      <Modal title={heading} onClose={onClose} size="sm">
        <div className="modal-body">
          <p>Füge zuerst ein Bluesky-, Mastodon- oder Pixelfed-Konto hinzu, um Beiträge zu verfassen.</p>
          <button
            className="btn primary"
            onClick={() => {
              onClose();
              navigate('/accounts/add');
            }}
          >
            Konto hinzufügen
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={heading}
      onClose={() => {
        if (busy) return;
        onClose();
      }}
      headerRight={
        <button className="btn primary" onClick={submit} disabled={!canSend} title="Strg+Enter">
          {busy ? <Spinner small /> : <Icon name="send" size={18} />}
          {ctx.editOf ? 'Speichern' : scheduledAt ? 'Planen' : ctx.replyTo ? 'Antworten' : 'Posten'}
        </button>
      }
    >
      <div
        className="composer"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
        }}
      >
        {/* Kontoauswahl: Crossposting auf mehrere Konten */}
        <div className="composer-accounts" role="group" aria-label="Konten auswählen">
          {eligible.map((a) => {
            const on = selected.includes(a.id);
            return (
              <button
                key={a.id}
                className={`acc-toggle${on ? ' on' : ''}`}
                onClick={() => setSelected(on ? selected.filter((x) => x !== a.id) : [...selected, a.id])}
                disabled={!!ctx.editOf}
                aria-pressed={on}
                title={`@${a.handle}`}
              >
                <Avatar src={a.avatar} name={a.displayName} size={24} network={networkOf(a)} />
                <span>@{a.handle}</span>
              </button>
            );
          })}
        </div>

        {(ctx.replyTo || ctx.quote) && (
          <div className="composer-reply">
            <Avatar src={(ctx.replyTo ?? ctx.quote)!.author.avatar} name={(ctx.replyTo ?? ctx.quote)!.author.displayName} size={32} />
            <div className="grow">
              <div>
                {ctx.replyTo ? 'Antwort an' : 'Zitat von'} <strong>@{(ctx.replyTo ?? ctx.quote)!.author.handle}</strong>
                {ctx.quote && hasFedi && ctx.quote.protocol !== 'activitypub' && <span className="small"> · wird auf Mastodon als Link angehängt</span>}
              </div>
              <RichText content={(ctx.replyTo ?? ctx.quote)!.content} accountId={(ctx.replyTo ?? ctx.quote)!.sourceId} />
            </div>
          </div>
        )}

        {needsTitle && (
          <div style={{ padding: '12px 16px 0' }}>
            <input
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Titel (für Lemmy/PieFed und PeerTube)"
              maxLength={200}
              aria-label="Titel"
              style={{ fontWeight: 650 }}
            />
          </div>
        )}
        {lemmyClients.map((c) => (
          <CommunityPicker key={c.account.id} accountId={c.account.id} handle={c.account.handle} value={communities[c.account.id]} onChange={(id) => setCommunities((m) => ({ ...m, [c.account.id]: id }))} />
        ))}
        <div className="composer-main">
          <Avatar src={accounts[0]?.avatar} name={accounts[0]?.displayName} size={42} />
          <div className="composer-text">
            {cw !== null && (
              <input className="cw-input" placeholder="Inhaltswarnung (z. B. Spoiler, Politik …)" value={cw} onChange={(e) => setCw(e.target.value)} aria-label="Inhaltswarnung" />
            )}
            <textarea
              ref={textRef}
              autoFocus
              value={text}
              placeholder={ctx.replyTo ? 'Schreibe deine Antwort' : 'Was gibt’s Neues?'}
              onChange={(e) => {
                setText(e.target.value);
                updateSuggest(e.target.value, e.target.selectionStart);
              }}
              onPaste={(e) => {
                const files = Array.from(e.clipboardData.files);
                if (files.length) {
                  e.preventDefault();
                  addFiles(files);
                }
              }}
              onKeyDown={(e) => {
                if (suggest) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSuggest({ ...suggest, index: (suggest.index + 1) % suggest.items.length });
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSuggest({ ...suggest, index: (suggest.index - 1 + suggest.items.length) % suggest.items.length });
                    return;
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    applySuggest(suggest.items[suggest.index]);
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setSuggest(null);
                    return;
                  }
                }
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit();
              }}
              rows={5}
              aria-label="Beitragstext"
            />
            {suggest && (
              <div className="typeahead">
                {suggest.items.map((it, i) => (
                  <button key={i} className={i === suggest.index ? 'on' : ''} onMouseDown={(e) => (e.preventDefault(), applySuggest(it))}>
                    {typeof it === 'string' ? (
                      <>
                        <Icon name="hashtag" size={18} /> {it}
                      </>
                    ) : (
                      <>
                        <Avatar src={it.avatar} name={it.displayName} size={28} />
                        <span className="grow ellipsis">
                          <strong>{it.displayName}</strong> <span className="muted">@{it.handle}</span>
                        </span>
                      </>
                    )}
                  </button>
                ))}
              </div>
            )}

            {media.length > 0 && (
              <div className="composer-media">
                {media.map((m, i) => (
                  <div className="item" key={m.previewUrl}>
                    {m.type === 'video' ? (
                      <video src={m.previewUrl} muted />
                    ) : m.type === 'audio' ? (
                      <div className="center-pad">
                        <Icon name="headphones" size={36} />
                      </div>
                    ) : (
                      <img src={m.previewUrl} alt={m.alt} />
                    )}
                    <div className="tools">
                      <button onClick={() => setMedia(media.filter((_, j) => j !== i))} aria-label="Entfernen">
                        <Icon name="close" size={14} />
                      </button>
                    </div>
                    <button className={`alt-btn${m.alt ? ' has' : ''}`} onClick={() => setAltEdit(i)}>
                      {m.alt ? '✓ ALT' : '+ ALT'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {linkCard && !media.length && (
              <div style={{ position: 'relative' }}>
                <LinkCard card={{ ...linkCard, embedUrl: undefined }} compact />
                <button
                  className="icon-btn sm"
                  style={{ position: 'absolute', top: 16, right: 6, background: 'var(--bg)' }}
                  onClick={() => setDismissedCard(linkCard.url)}
                  aria-label="Vorschau entfernen"
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
            )}
          </div>
        </div>

        {poll && (
          <div className="composer-options">
            <div className="poll-editor">
              {poll.options.map((o, i) => (
                <div className="row" key={i}>
                  <input
                    className="input"
                    value={o}
                    maxLength={clients[0]?.account.limits?.maxPollOptionChars ?? 50}
                    placeholder={`Option ${i + 1}`}
                    onChange={(e) => setPoll({ ...poll, options: poll.options.map((x, j) => (j === i ? e.target.value : x)) })}
                  />
                  {poll.options.length > 2 && (
                    <button className="icon-btn sm" onClick={() => setPoll({ ...poll, options: poll.options.filter((_, j) => j !== i) })} aria-label="Option entfernen">
                      <Icon name="minus" size={18} />
                    </button>
                  )}
                </div>
              ))}
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {poll.options.length < (clients[0]?.account.limits?.maxPollOptions ?? 4) && (
                  <button className="btn sm outline" onClick={() => setPoll({ ...poll, options: [...poll.options, ''] })}>
                    <Icon name="plus" size={16} /> Option
                  </button>
                )}
                <select className="select" style={{ width: 'auto' }} value={poll.expiresIn} onChange={(e) => setPoll({ ...poll, expiresIn: Number(e.target.value) })}>
                  <option value={300}>5 Minuten</option>
                  <option value={1800}>30 Minuten</option>
                  <option value={3600}>1 Stunde</option>
                  <option value={21600}>6 Stunden</option>
                  <option value={86400}>1 Tag</option>
                  <option value={259200}>3 Tage</option>
                  <option value={604800}>7 Tage</option>
                </select>
                <label className="row small">
                  <input type="checkbox" checked={poll.multiple} onChange={(e) => setPoll({ ...poll, multiple: e.target.checked })} /> Mehrfachauswahl
                </label>
                <label className="row small">
                  <input type="checkbox" checked={!!poll.hideTotals} onChange={(e) => setPoll({ ...poll, hideTotals: e.target.checked })} /> Ergebnisse bis zum Ende verbergen
                </label>
              </div>
            </div>
          </div>
        )}

        {scheduledAt !== null && (
          <div className="composer-options">
            <label className="row">
              <Icon name="clock" size={18} />
              <span className="small">Veröffentlichen am</span>
              <input
                type="datetime-local"
                className="input"
                style={{ width: 'auto' }}
                value={scheduledAt}
                min={new Date(Date.now() + 6 * 60_000).toISOString().slice(0, 16)}
                onChange={(e) => setScheduledAt(e.target.value)}
              />
              <button className="icon-btn sm" onClick={() => setScheduledAt(null)} aria-label="Planung entfernen">
                <Icon name="close" size={16} />
              </button>
            </label>
          </div>
        )}

        {emojiOpen && (
          <div className="emoji-panel">
            {customEmojis.map((e) => (
              <button key={e.shortcode} title={`:${e.shortcode}:`} onClick={() => insertAtCursor(`:${e.shortcode}: `)}>
                <img src={e.url} alt={e.shortcode} loading="lazy" />
              </button>
            ))}
            {EMOJI_GROUPS.flatMap((g) => g.emojis).map((e, i) => (
              <button key={i} onClick={() => insertAtCursor(e)}>
                {e}
              </button>
            ))}
          </div>
        )}

        <div className="composer-toolbar">
          <input
            ref={fileRef}
            type="file"
            hidden
            multiple
            accept={hasBsky ? 'image/*,video/mp4,video/webm,video/quicktime' : 'image/*,video/*,audio/*'}
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <button className="icon-btn" onClick={() => fileRef.current?.click()} disabled={media.length >= maxMedia || !!poll} aria-label="Medien hinzufügen" title="Bilder, Videos oder Audio">
            <Icon name="image" />
          </button>
          <button className={`icon-btn${emojiOpen ? ' on' : ''}`} onClick={() => setEmojiOpen(!emojiOpen)} aria-label="Emoji" title="Emoji">
            <Icon name="emoji" />
          </button>
          {canPoll && (
            <button
              className={`icon-btn${poll ? ' on' : ''}`}
              onClick={() => setPoll(poll ? null : { options: ['', ''], expiresIn: 86400, multiple: false })}
              disabled={media.length > 0}
              aria-label="Umfrage"
              title="Umfrage"
            >
              <Icon name="poll" />
            </button>
          )}
          {hasFedi && (
            <button className={`icon-btn${cw !== null ? ' on' : ''}`} onClick={() => setCw(cw === null ? '' : null)} aria-label="Inhaltswarnung" title="Inhaltswarnung (CW)">
              <Icon name="cw" />
            </button>
          )}
          {hasFedi && media.length > 0 && (
            <button className={`icon-btn${sensitive ? ' on' : ''}`} onClick={() => setSensitive(!sensitive)} aria-label="Medien als sensibel markieren" title="Medien als sensibel markieren">
              <Icon name="eye-off" />
            </button>
          )}
          {hasBsky && (
            <button
              className={`icon-btn${selfLabels.length ? ' on' : ''}`}
              onClick={(e) =>
                menu.open(e, [
                  { header: true, label: 'Inhaltslabel (Bluesky)' },
                  ...SELF_LABELS.map((l) => ({
                    icon: selfLabels.includes(l.id) ? 'check' : 'warning',
                    label: l.label,
                    onClick: () => setSelfLabels(selfLabels.includes(l.id) ? selfLabels.filter((x) => x !== l.id) : [l.id]),
                  })),
                  { icon: 'close', label: 'Kein Label', onClick: () => setSelfLabels([]) },
                ])
              }
              aria-label="Inhaltslabel"
              title="Inhaltslabel (Bluesky)"
            >
              <Icon name="flag" />
            </button>
          )}
          {hasFedi && !ctx.editOf && (
            <button
              className="icon-btn"
              onClick={(e) =>
                menu.open(
                  e,
                  VISIBILITY.map((v) => ({ icon: v.id === visibility ? 'check' : v.icon, label: `${v.label} – ${v.desc}`, onClick: () => setVisibility(v.id) })),
                )
              }
              aria-label={`Sichtbarkeit: ${visInfo.label}`}
              title={`Sichtbarkeit: ${visInfo.label}`}
            >
              <Icon name={visInfo.icon} />
            </button>
          )}
          {hasBsky && !ctx.replyTo && !ctx.editOf && (
            <button
              className={`icon-btn${!threadgate.includes('everybody') || disableQuotes ? ' on' : ''}`}
              onClick={(e) =>
                menu.open(e, [
                  { header: true, label: 'Wer darf antworten? (Bluesky)' },
                  { icon: threadgate.includes('everybody') ? 'check' : 'globe', label: 'Alle', onClick: () => setThreadgate(['everybody']) },
                  { icon: threadgate.length === 0 ? 'check' : 'block', label: 'Niemand', onClick: () => setThreadgate([]) },
                  ...(['mention', 'following', 'followers'] as const).map((g) => ({
                    icon: threadgate.includes(g) ? 'check' : g === 'mention' ? 'at' : 'users',
                    label: g === 'mention' ? 'Erwähnte Personen' : g === 'following' ? 'Personen, denen du folgst' : 'Deine Follower',
                    onClick: () => setThreadgate((tg) => (tg.includes(g) ? tg.filter((x) => x !== g) : [...tg.filter((x) => x !== 'everybody'), g])),
                  })),
                  { separator: true, label: '' },
                  { icon: disableQuotes ? 'check' : 'quote', label: 'Zitieren nicht erlauben', onClick: () => setDisableQuotes(!disableQuotes) },
                ])
              }
              aria-label={gateLabel}
              title={gateLabel}
            >
              <Icon name="users" />
            </button>
          )}
          {canQuotePolicy && !ctx.editOf && (
            <button
              className={`icon-btn${quotePolicy !== 'public' ? ' on' : ''}`}
              onClick={(e) =>
                menu.open(e, [
                  { header: true, label: 'Wer darf zitieren? (Mastodon)' },
                  { icon: quotePolicy === 'public' ? 'check' : 'globe', label: 'Alle', onClick: () => setQuotePolicy('public') },
                  { icon: quotePolicy === 'followers' ? 'check' : 'users', label: 'Nur Follower', onClick: () => setQuotePolicy('followers') },
                  { icon: quotePolicy === 'nobody' ? 'check' : 'block', label: 'Nur ich', onClick: () => setQuotePolicy('nobody') },
                ])
              }
              aria-label="Zitier-Einstellungen"
              title="Wer darf zitieren?"
            >
              <Icon name="quote" />
            </button>
          )}
          {canSchedule && !ctx.editOf && (
            <button
              className={`icon-btn${scheduledAt !== null ? ' on' : ''}`}
              onClick={() => setScheduledAt(scheduledAt === null ? new Date(Date.now() + 3600_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : null)}
              aria-label="Planen"
              title="Veröffentlichung planen"
            >
              <Icon name="clock" />
            </button>
          )}
          <select className="select" style={{ width: 'auto', padding: '4px 8px', fontSize: '.85rem' }} value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Sprache">
            {LANGS.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
          <span className="spacer" />
          <div className="counter" aria-live="polite">
            {counters.map((c) => (
              <span key={c.a.id} className={c.over ? 'over' : c.parts > 1 ? 'split' : ''} title={`@${c.a.handle}`}>
                {c.a.protocol === 'atproto' ? 'Bluesky' : c.a.server}: {c.len}/{c.max}
                {c.parts > 1 && ` → Thread (${c.parts})`}
              </span>
            ))}
          </div>
        </div>
        {(progress || missingAlt || !accounts.length || issues.length > 0) && (
          <div className="composer-options small muted">
            {progress}
            {missingAlt && 'Bitte füge allen Bildern einen Alternativtext hinzu.'}
            {!accounts.length && 'Bitte wähle mindestens ein Konto aus.'}
            {issues.length > 0 && (
              <span className="row" style={{ alignItems: 'flex-start' }}>
                <Icon name="info" size={16} /> {issues.join(' · ')}
              </span>
            )}
          </div>
        )}
      </div>
      {altEdit !== null && media[altEdit] && (
        <AltEditor
          media={media[altEdit]}
          onSave={(alt) => {
            setMedia(media.map((m, i) => (i === altEdit ? { ...m, alt } : m)));
            setAltEdit(null);
          }}
          onClose={() => setAltEdit(null)}
          max={hasBsky ? 2000 : 1500}
        />
      )}
      {menu.node}
    </Modal>
  );
}

function AltEditor({ media, onSave, onClose, max }: { media: ComposeMedia; onSave: (alt: string) => void; onClose: () => void; max: number }) {
  const [alt, setAlt] = useState(media.alt);
  return (
    <Modal
      title="Alternativtext"
      size="sm"
      onClose={onClose}
      footer={
        <button className="btn primary" onClick={() => onSave(alt.trim())}>
          Fertig
        </button>
      }
    >
      <div className="modal-body">
        {media.type === 'video' ? (
          <video src={media.previewUrl} controls style={{ width: '100%', borderRadius: 12, maxHeight: 260 }} />
        ) : (
          <img src={media.previewUrl} alt="" style={{ width: '100%', borderRadius: 12, maxHeight: 260, objectFit: 'contain', background: 'var(--bg-soft)' }} />
        )}
        <div className="field mt">
          <label htmlFor="alt-text">Beschreibe das Medium für Menschen, die es nicht sehen können</label>
          <textarea id="alt-text" className="textarea" value={alt} maxLength={max} onChange={(e) => setAlt(e.target.value)} autoFocus rows={4} />
          <span className="hint">
            {alt.length}/{max}
          </span>
        </div>
      </div>
    </Modal>
  );
}

async function mediaDimensions(file: File, url: string, type: ComposeMedia['type']): Promise<{ width?: number; height?: number }> {
  try {
    if (type === 'image' || type === 'gif') {
      const bmp = await createImageBitmap(file);
      return { width: bmp.width, height: bmp.height };
    }
    if (type === 'video') {
      return await new Promise((resolve) => {
        const v = document.createElement('video');
        v.preload = 'metadata';
        v.onloadedmetadata = () => resolve({ width: v.videoWidth, height: v.videoHeight });
        v.onerror = () => resolve({});
        v.src = url;
      });
    }
  } catch {
    /* ignorieren */
  }
  return {};
}

export type { Account };

/** Community-Auswahl für Lemmy/PieFed: abonnierte Communities und Suche */
function CommunityPicker({ accountId, handle, value, onChange }: { accountId: string; handle: string; value?: string; onChange: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [list, setList] = useState<{ id: string; name: string; title: string }[]>([]);
  const q = useDebounced(query, 350);
  useEffect(() => {
    let cancelled = false;
    getClient(accountId)
      .getCommunities?.(q || undefined)
      .then((r) => !cancelled && setList(r))
      .catch(() => !cancelled && setList([]));
    return () => {
      cancelled = true;
    };
  }, [accountId, q]);
  const selected = list.find((c) => c.id === value);
  return (
    <div className="row" style={{ padding: '10px 16px 0', flexWrap: 'wrap' }}>
      <Icon name="community" size={18} />
      <span className="small muted">Community für @{handle}:</span>
      <select className="select" style={{ width: 'auto', minWidth: 180, padding: '6px 10px' }} value={value ?? ''} onChange={(e) => onChange(e.target.value)} aria-label="Community">
        <option value="">– auswählen –</option>
        {selected === undefined && value && <option value={value}>Ausgewählt</option>}
        {list.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title} ({c.name})
          </option>
        ))}
      </select>
      <input className="input" style={{ width: 160, padding: '6px 10px' }} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Suchen …" aria-label="Community suchen" />
    </div>
  );
}
