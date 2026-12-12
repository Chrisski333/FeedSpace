import { createContext, memo, useContext, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import type { UPost } from '../api/types';
import { Icon } from '../icons/Icon';
import { usePost } from '../state/overrides';
import { useSettings } from '../state/settings';
import { useUi } from '../state/ui';
import { useAccounts } from '../state/accounts';
import { isRssRead, useRss } from '../state/rss';
import { apiFamily, getClient } from '../api/registry';
import { authorDomain } from '../lib/domains';
import { accountDomain, blockDomainVia, isDomainMuted, toggleDomainMute } from '../lib/domainActions';
import { isFutureDated } from '../lib/futureItems';
import { InteractionSettingsDialog } from './InteractionSettings';
import { AddToPixelfedCollectionDialog, isPixelfed } from '../pages/Pixelfed';
import { hasDomainBlocks } from '../lib/mastoFeatures';
import { compactNumber, fullTime, shortTime } from '../lib/time';
import { feedPath, postPath, profilePath } from '../lib/routes';
import { useSourceInfo } from '../lib/sources';
import {
  copyText,
  banFromCommunity,
  deletePost,
  feedFeedback,
  externalTranslateUrl,
  moderate,
  muteThread,
  pinPost,
  rememberRssPost,
  sharePost,
  toggleBookmark,
  toggleLike,
  toggleRepost,
  vote,
  votePoll,
} from '../lib/actions';
import { Avatar, useConfirm, useMenu, usePrompt, type MenuItem } from './ui';
import { DisplayName, RichText } from './RichText';
import { MediaGrid } from './Media';
import { LinkCard, Poll, QuoteCard } from './Embeds';
import { ReportDialog } from './ReportDialog';
import { CollectionCard } from '../pages/Collections';

const VIS_ICON: Record<string, { icon: string; label: string }> = {
  public: { icon: 'globe', label: 'Öffentlich' },
  unlisted: { icon: 'unlock', label: 'Nicht gelistet' },
  private: { icon: 'lock', label: 'Nur Follower' },
  direct: { icon: 'at', label: 'Nur Erwähnte' },
};

export interface PostCardProps {
  post: UPost;
  focus?: boolean;
  /** Linie zum nächsten Beitrag (Thread) */
  threadBelow?: boolean;
  threadAbove?: boolean;
  /** Quelle (Konto/Feed) farbig markieren – im gemeinsamen Feed */
  showSource?: boolean;
  hideReplyContext?: boolean;
  /** Bei Antworten den Vorgänger darüber zeigen (Standard: in Feeds ja, in Threads nein) */
  showParents?: boolean;
}

/** Position eines Beitrags in einem Thread desselben Verfassers („2/5“), von der Thread-Ansicht gesetzt */
export const ThreadPositionContext = createContext<Map<string, { index: number; total: number }> | null>(null);

export const PostCard = memo(function PostCard(props: PostCardProps) {
  const post = usePost(props.post);
  const showParentsSetting = useSettings((s) => s.showReplyParents);
  if (post.hidden && !post.deleted) return null;
  const withParents = (props.showParents ?? (!props.hideReplyContext && !props.threadAbove && !props.focus)) && showParentsSetting;
  if (withParents && post.isReply && !post.deleted && post.protocol !== 'rss') return <ReplyGroup {...props} post={post} />;
  if (post.deleted) {
    return (
      <div className="post" style={{ cursor: 'default' }}>
        <div className="muted small" style={{ padding: '8px 0 12px' }}>
          <Icon name="trash" size={16} /> Dieser Beitrag wurde gelöscht.
        </div>
      </div>
    );
  }
  return <PostCardInner {...props} post={post} />;
});

/**
 * Antwort mit Kontext wie bei Bluesky: Thread-Anfang (falls abweichend), „Thread ansehen“
 * bei Lücken, direkter Vorgänger – verbunden durch eine Linie – und darunter die Antwort.
 * Bluesky, Spark und Misskey liefern den Vorgänger mit; sonst wird er nachgeladen.
 */
function ReplyGroup(props: PostCardProps) {
  const { post } = props;
  const parentId = post.replyTo?.id;
  const lazy = useQuery({
    queryKey: ['post', post.sourceId, parentId],
    queryFn: () => getClient(post.sourceId).getPost(parentId!),
    enabled: !post.parent && !!parentId,
    staleTime: 10 * 60_000,
    retry: false,
  });
  const parent = post.parent ?? lazy.data;
  if (!parent) return <PostCardInner {...props} />;
  const root = post.root && 'id' in post.root ? post.root : undefined;
  const parentPost = 'id' in parent ? parent : undefined;
  // Zwischen Thread-Anfang und Vorgänger liegen weitere Beiträge
  const gap = !!root && !!parentPost && parentPost.replyTo?.id !== root.id;
  return (
    <div className="reply-group">
      {root && <PostCard post={root} threadBelow showParents={false} hideReplyContext showSource={props.showSource} />}
      {gap && (
        <Link className="thread-gap" to={postPath(post)} onClick={(e) => e.stopPropagation()}>
          <span className="dots" aria-hidden>
            ⋮
          </span>
          Thread ansehen
        </Link>
      )}
      {parentPost ? (
        <PostCard post={parentPost} threadAbove={!!root} threadBelow showParents={false} hideReplyContext={!!root} showSource={props.showSource} />
      ) : (
        <div className="post parent-missing">
          <div className="post-gutter">
            <span className="avatar-placeholder" />
            <span className="thread-line" />
          </div>
          <div className="post-body muted small">{'reason' in parent ? parent.reason : 'Beitrag nicht verfügbar'}</div>
        </div>
      )}
      <PostCardInner {...props} threadAbove hideReplyContext />
    </div>
  );
}

function PostCardInner({ post, focus, threadBelow, threadAbove, showSource, hideReplyContext }: PostCardProps) {
  const threadPos = useContext(ThreadPositionContext)?.get(post.key);
  const navigate = useNavigate();
  const settings = useSettings();
  const openComposer = useUi((s) => s.openComposer);
  const source = useSourceInfo(post.sourceId);
  const accounts = useAccounts((s) => s.accounts);
  const rssRead = useRss((s) => (post.protocol === 'rss' ? isRssRead(s.read, post) : false));
  const rssSaved = useRss((s) => (post.protocol === 'rss' ? !!s.saved[post.key] : false));
  const markRead = useRss((s) => s.markRead);
  const [cwOpen, setCwOpen] = useState(settings.expandContentWarnings);
  const [expanded, setExpanded] = useState(false);
  const [translation, setTranslation] = useState<{ html: string; detected?: string } | null>(null);
  const [reporting, setReporting] = useState(false);
  const [gating, setGating] = useState(false);
  const [pfCollecting, setPfCollecting] = useState(false);
  const qc = useQueryClient();
  const menu = useMenu();
  const { confirm, node: confirmNode } = useConfirm();
  const { ask: prompt, node: promptNode } = usePrompt();

  const isRss = post.protocol === 'rss';
  const client = !isRss ? safeClient(post.sourceId) : undefined;
  const features = client?.features;
  const off = (a: NonNullable<UPost['disabledActions']>[number]) => !!post.disabledActions?.includes(a);
  const accountId = post.sourceId;
  const authorLink = isRss ? (post.author.url ?? '#') : profilePath(accountId, post.author.handle);
  const isBsky = !!client && apiFamily(client.account) === 'bsky';
  const canHideReply =
    isBsky && post.isReply && !post.isOwn && !!client?.hideReply && !!post.replyRoot?.id.startsWith(`at://${client.account.userId}/`);
  const authorServer = !isRss && post.protocol === 'activitypub' && !post.isOwn && client && apiFamily(client.account) !== 'lemmy' ? authorDomain(post.author) : undefined;
  const domain = authorServer && authorServer !== accountDomain(client!.account.server) ? authorServer : undefined;

  const open = () => {
    if (focus) return;
    const sel = window.getSelection();
    if (sel && sel.toString().length > 0) return;
    if (isRss) {
      rememberRssPost(post);
      markRead(post.key);
      if (!settings.openRssInReader && post.url) {
        window.open(post.url, '_blank', 'noopener');
        return;
      }
    }
    navigate(postPath(post));
  };

  // ---- Menüs ----
  const repostMenu = (e: React.MouseEvent<HTMLElement>) => {
    const items: MenuItem[] = [
      { icon: 'repost', label: post.viewer.reposted ? (post.protocol === 'atproto' ? 'Repost rückgängig' : 'Nicht mehr teilen') : post.protocol === 'atproto' ? 'Reposten' : 'Teilen (Boost)', onClick: () => toggleRepost(post) },
      { icon: 'quote', label: 'Zitieren', onClick: () => openComposer({ quote: post }), hidden: off('quote') || !features?.quotes },
      { icon: 'quote', label: 'Mit Link zitieren', onClick: () => openComposer({ quote: post }), hidden: off('quote') || !!features?.quotes || post.protocol === 'atproto' },
    ];
    menu.open(e, items);
  };

  const otherAccounts = accounts.filter((a) => a.id !== post.sourceId && a.protocol === post.protocol);

  const moreMenu = (e: React.MouseEvent<HTMLElement>) => {
    const link = post.url ?? post.canonical;
    let items: MenuItem[];
    if (isRss) {
      items = [
        { icon: 'reader', label: 'Im Reader öffnen', onClick: () => (rememberRssPost(post), navigate(postPath(post))) },
        { icon: 'external', label: 'Im Browser öffnen', href: link },
        { icon: 'compose', label: 'In einem Beitrag teilen', onClick: () => openComposer({ text: `${post.title ?? ''}\n${link}`.trim() }) },
        { icon: 'share', label: 'Teilen …', onClick: () => sharePost(post) },
        { icon: 'copy', label: 'Link kopieren', onClick: () => copyText(link) },
        { separator: true, label: '' },
        { icon: rssRead ? 'eye' : 'check', label: rssRead ? 'Als ungelesen markieren' : 'Als gelesen markieren', onClick: () => markRead(post.key, !rssRead) },
        { icon: rssSaved ? 'bookmark-fill' : 'bookmark', label: rssSaved ? 'Nicht mehr merken' : 'Merken', onClick: () => toggleBookmark(post) },
        { icon: 'translate', label: 'Übersetzen', href: externalTranslateUrl(post.content.text.slice(0, 4000), settings.translateTo) },
      ];
    } else {
      items = [
        { icon: 'translate', label: 'Übersetzen', onClick: () => translate(), hidden: !client?.translate || !features?.translation },
        { icon: 'translate', label: 'Übersetzen (extern)', href: externalTranslateUrl(post.content.text, settings.translateTo), hidden: !!features?.translation },
        { icon: 'plus', label: 'Mehr davon zeigen', onClick: () => feedFeedback(post, true), hidden: !post.feedFeedback || !client?.sendFeedFeedback },
        { icon: 'eye-off', label: 'Weniger davon zeigen', onClick: () => feedFeedback(post, false), hidden: !post.feedFeedback || !client?.sendFeedFeedback },
        { icon: 'copy', label: 'Text kopieren', onClick: () => copyText(post.content.text, 'Text kopiert') },
        { icon: 'link', label: 'Link kopieren', onClick: () => copyText(link) },
        { icon: 'share', label: 'Teilen …', onClick: () => sharePost(post) },
        { icon: 'external', label: 'Im Browser öffnen', href: link },
        { separator: true, label: '' },
        { icon: 'heart', label: 'Gefällt …', onClick: () => navigate(`${postPath(post)}/likes`) },
        { icon: 'repost', label: 'Geteilt von …', onClick: () => navigate(`${postPath(post)}/reposts`) },
        { icon: 'quote', label: 'Zitate', onClick: () => navigate(`${postPath(post)}/quotes`), hidden: !client?.getQuotes },
        { separator: true, label: '' },
        { icon: 'pin', label: post.viewer.pinned ? 'Vom Profil lösen' : 'Am Profil anpinnen', onClick: () => pinPost(post), hidden: !post.isOwn || !client?.pinPost },
        { icon: 'edit', label: 'Bearbeiten', onClick: () => openComposer({ editOf: post }), hidden: !post.isOwn || !features?.edit },
        { icon: 'mute', label: post.viewer.threadMuted ? 'Unterhaltung nicht mehr stummschalten' : 'Unterhaltung stummschalten', onClick: () => muteThread(post), hidden: !client?.muteThread },
        { icon: 'layers', label: 'Zu Sammlung hinzufügen …', onClick: () => setPfCollecting(true), hidden: !post.isOwn || !client || !isPixelfed(client.account) || !post.media.length },
        { icon: 'sliders', label: 'Wer darf antworten/zitieren …', onClick: () => setGating(true), hidden: !post.isOwn || !isBsky || !client?.setInteractionSettings },
        {
          icon: post.hiddenByAuthor ? 'eye' : 'eye-off',
          label: post.hiddenByAuthor ? 'Antwort wieder einblenden' : 'Antwort ausblenden',
          hidden: !canHideReply,
          onClick: async () => {
            try {
              await client!.hideReply!(post, !post.hiddenByAuthor);
              useUi.getState().toast(post.hiddenByAuthor ? 'Antwort wird wieder angezeigt' : 'Antwort ausgeblendet', 'success');
              qc.invalidateQueries({ queryKey: ['thread', accountId] });
            } catch (err) {
              useUi.getState().toast(err instanceof Error ? err.message : 'Fehlgeschlagen', 'error');
            }
          },
        },
        ...(domain
          ? ([
              { icon: 'server', label: isDomainMuted(domain) ? `${domain} nicht mehr stummschalten` : `Server ${domain} stummschalten`, onClick: () => toggleDomainMute(domain) },
              {
                icon: 'block',
                label: `Server ${domain} blockieren …`,
                danger: true,
                hidden: !client?.blockDomain || !hasDomainBlocks(client.account),
                onClick: async () => {
                  if (await confirm(`Den ganzen Server ${domain} für @${client!.account.handle} blockieren? Du siehst nichts mehr von dort, und Follower von diesem Server werden entfernt.`, 'Server blockieren', true))
                    blockDomainVia(accountId, domain);
                },
              },
            ] as MenuItem[])
          : []),
        {
          icon: 'trash',
          label: 'Löschen',
          danger: true,
          hidden: !post.isOwn,
          onClick: async () => {
            if (await confirm('Diesen Beitrag wirklich löschen? Das kann nicht rückgängig gemacht werden.', 'Löschen', true)) deletePost(post);
          },
        },
        { icon: 'flag', label: 'Beitrag melden', onClick: () => setReporting(true), hidden: post.isOwn },
        ...(client?.canModerate?.(post) ? moderationItems() : []),
        ...(otherAccounts.length
          ? [
              { separator: true, label: '' } as MenuItem,
              { header: true, label: 'Mit anderem Konto öffnen' } as MenuItem,
              ...otherAccounts.map((a) => ({
                icon: 'user-switch',
                label: `@${a.handle}`,
                onClick: () => navigate(`/post/${a.id}/${encodeURIComponent(post.protocol === 'atproto' ? post.id : (post.url ?? post.canonical))}`),
              })),
            ]
          : []),
      ];
    }
    menu.open(e, items);
  };

  /** Moderationsbefehle für Communities, die das Konto moderiert (Lemmy, PieFed) */
  const moderationItems = (): MenuItem[] => {
    const m = post.moderation ?? {};
    const isComment = post.isReply;
    return [
      { separator: true, label: '' },
      { header: true, label: `Moderation · ${post.community?.title ?? ''}` },
      {
        icon: m.removed ? 'refresh' : 'trash',
        label: m.removed ? 'Wiederherstellen' : 'Entfernen …',
        danger: !m.removed,
        onClick: async () => {
          if (m.removed) return moderate(post, 'restore');
          const reason = await prompt('Beitrag entfernen', 'Begründung (wird im Moderationsprotokoll angezeigt)');
          if (reason !== null) moderate(post, 'remove', reason);
        },
      },
      {
        icon: m.locked ? 'unlock' : 'lock',
        label: m.locked ? 'Entsperren' : 'Sperren (keine neuen Kommentare)',
        onClick: () => moderate(post, m.locked ? 'unlock' : 'lock'),
        hidden: isComment && client?.account.software !== 'piefed',
      },
      { icon: 'pin', label: m.featured ? 'In Community lösen' : 'In Community anheften', onClick: () => moderate(post, m.featured ? 'unfeature' : 'feature'), hidden: isComment },
      {
        icon: 'block',
        label: `@${post.author.handle.split('@')[0]} aus Community verbannen …`,
        danger: true,
        hidden: post.isOwn,
        onClick: async () => {
          const reason = await prompt('Aus Community verbannen', 'Begründung');
          if (reason === null) return;
          const days = await prompt('Dauer der Verbannung', 'Tage (leer lassen = dauerhaft)');
          if (days === null) return;
          banFromCommunity(post, reason, Number(days) > 0 ? Number(days) : undefined);
        },
      },
    ];
  };

  const translate = async () => {
    try {
      const t = await client!.translate!(post, settings.translateTo);
      setTranslation(t);
    } catch (e) {
      useUi.getState().toast(e instanceof Error ? e.message : 'Übersetzung fehlgeschlagen', 'error');
    }
  };

  const sensitiveMedia = !!post.sensitive || !!post.contentWarning;
  const longText = !focus && post.content.text.length > 700;

  const body = (
    <>
      {post.title && (
        <div className="post-title">
          {isRss && !rssRead && !focus && <span className="unread-dot" aria-label="ungelesen" />}
          {post.title}
        </div>
      )}
      {post.contentWarning && post.protocol === 'activitypub' ? (
        <div className="cw-box">
          <button
            className="cw-toggle"
            onClick={(e) => {
              e.stopPropagation();
              setCwOpen(!cwOpen);
            }}
          >
            <Icon name="cw" size={20} />
            <span className="label">{post.contentWarning}</span>
            <span className="action">{cwOpen ? 'Weniger' : 'Mehr anzeigen'}</span>
          </button>
          {cwOpen && (
            <div className="cw-content">
              <RichText content={post.content} accountId={accountId} />
              <Attachments post={post} sensitive={false} />
            </div>
          )}
        </div>
      ) : (
        <>
          {(post.content.text || post.content.html) && (
            <RichText content={isRss && !focus ? { text: post.content.text } : post.content} accountId={accountId} clamp={(longText && !expanded) || (isRss && !focus)} />
          )}
          {longText && !expanded && !isRss && (
            <button
              className="show-more"
              onClick={(e) => {
                e.stopPropagation();
                setExpanded(true);
              }}
            >
              Mehr anzeigen
            </button>
          )}
          <Attachments post={post} sensitive={sensitiveMedia} />
        </>
      )}
      {translation && (
        <div className="translated">
          <div className="meta">
            <Icon name="translate" size={14} /> Übersetzt{translation.detected ? ` aus ${translation.detected.toUpperCase()}` : ''}
          </div>
          <div className="rich html" dangerouslySetInnerHTML={{ __html: translation.html }} />
        </div>
      )}
      {post.threadgate && (
        <div className="gate-note">
          <Icon name="lock" size={14} /> {post.threadgate}
        </div>
      )}
    </>
  );

  const actions = (
    <div className="actions" onClick={(e) => e.stopPropagation()}>
      {isRss ? (
        <>
          <button className="action reply" onClick={() => openComposer({ text: `${post.title ?? ''}\n${post.url ?? ''}`.trim() })} aria-label="In einem Beitrag teilen">
            <Icon name="compose" />
          </button>
          <button className={`action bookmark${rssSaved ? ' on' : ''}`} onClick={() => toggleBookmark(post)} aria-label="Merken">
            <Icon name={rssSaved ? 'bookmark-fill' : 'bookmark'} />
          </button>
          <button className="action like" onClick={() => markRead(post.key, !rssRead)} aria-label={rssRead ? 'Als ungelesen markieren' : 'Als gelesen markieren'} title={rssRead ? 'Gelesen' : 'Ungelesen'}>
            <Icon name={rssRead ? 'check-circle' : 'eye'} />
          </button>
          <button className="action" onClick={() => sharePost(post)} aria-label="Teilen">
            <Icon name="share" />
          </button>
          <button className="action" onClick={moreMenu} aria-label="Mehr">
            <Icon name="more" />
          </button>
        </>
      ) : (
        <>
          <button
            className="action reply"
            onClick={() => openComposer({ replyTo: post })}
            disabled={post.viewer.replyDisabled || off('reply')}
            aria-label="Antworten"
          >
            <Icon name="reply" />
            {post.counts.replies > 0 && compactNumber(post.counts.replies)}
          </button>
          {features?.reposts !== false && !off('repost') && (
            <button
              className={`action repost${post.viewer.reposted ? ' on' : ''}`}
              onClick={repostMenu}
              disabled={post.visibility === 'private' || post.visibility === 'direct'}
              aria-label="Reposten oder zitieren"
            >
              <Icon name="repost" />
              {post.counts.reposts + (post.counts.quotes ?? 0) > 0 && compactNumber(post.counts.reposts + (post.counts.quotes ?? 0))}
            </button>
          )}
          {features?.votes && !off('like') ? (
            <>
              <button className={`action upvote${post.viewer.liked ? ' on' : ''}`} onClick={() => vote(post, 1)} aria-label={post.viewer.liked ? 'Upvote zurücknehmen' : 'Upvote'}>
                <Icon name={post.viewer.liked ? 'upvote-fill' : 'upvote'} />
                {post.counts.likes > 0 && compactNumber(post.counts.likes)}
              </button>
              {client?.dislike && (
                <button className={`action downvote${post.viewer.disliked ? ' on' : ''}`} onClick={() => vote(post, -1)} aria-label={post.viewer.disliked ? 'Downvote zurücknehmen' : 'Downvote'}>
                  <Icon name={post.viewer.disliked ? 'downvote-fill' : 'downvote'} />
                  {(post.counts.dislikes ?? 0) > 0 && compactNumber(post.counts.dislikes ?? 0)}
                </button>
              )}
            </>
          ) : (
            !off('like') && (
              <button className={`action like${post.viewer.liked ? ' on' : ''}`} onClick={() => toggleLike(post)} aria-label={post.viewer.liked ? 'Gefällt mir nicht mehr' : 'Gefällt mir'}>
                <Icon name={post.viewer.liked ? 'heart-fill' : 'heart'} />
                {post.counts.likes > 0 && compactNumber(post.counts.likes)}
              </button>
            )
          )}
          {!!post.counts.views && (
            <span className="action static" title="Aufrufe">
              <Icon name="eye" />
              {compactNumber(post.counts.views)}
            </span>
          )}
          {features?.bookmarks && !off('bookmark') && (
            <button className={`action bookmark${post.viewer.bookmarked ? ' on' : ''}`} onClick={() => toggleBookmark(post)} aria-label="Lesezeichen">
              <Icon name={post.viewer.bookmarked ? 'bookmark-fill' : 'bookmark'} />
            </button>
          )}
          <button className="action" onClick={moreMenu} aria-label="Weitere Optionen">
            <Icon name="more" />
          </button>
        </>
      )}
    </div>
  );

  const context = (
    <>
      {post.repostedBy && (
        <div className="post-context">
          <Icon name="repost" />
          <Link to={profilePath(accountId, post.repostedBy.handle)} onClick={(e) => e.stopPropagation()}>
            <DisplayName name={post.repostedBy.displayName} emojis={post.repostedBy.emojis} /> {post.protocol === 'atproto' ? 'hat repostet' : 'hat geteilt'}
          </Link>
        </div>
      )}
      {post.community && !post.repostedBy ? (
        <div className="post-context">
          <Icon name={post.pinned ? 'pin' : 'community'} />
          <Link to={feedPath(accountId, `community:${post.community.id}`)} onClick={(e) => e.stopPropagation()} title={`!${post.community.name}`}>
            {post.community.title}
          </Link>
        </div>
      ) : (
        post.reason &&
        !post.repostedBy && (
          <div className="post-context">
            <Icon name={post.pinned ? 'pin' : isRss ? 'folder' : 'info'} />
            {post.reason}
          </div>
        )
      )}
      {(post.moderation?.removed || post.moderation?.locked) && (
        <div className="post-context">
          <Icon name={post.moderation.removed ? 'trash' : 'lock'} />
          {post.moderation.removed ? 'Von der Moderation entfernt' : 'Gesperrt – keine neuen Kommentare'}
        </div>
      )}
      {post.isReply && !hideReplyContext && !threadAbove && post.replyTo && (
        <div className="post-context">
          <Icon name="reply" />
          Antwort an {post.replyTo.handle ? `@${post.replyTo.handle}` : 'einen Beitrag'}
        </div>
      )}
    </>
  );

  if (focus) {
    const vis = post.visibility ? VIS_ICON[post.visibility] : undefined;
    return (
      <article className="post focus" aria-label={`Beitrag von ${post.author.displayName}`}>
        {context}
        <div className="focus-head">
          <Link to={authorLink} onClick={(e) => e.stopPropagation()}>
            <Avatar src={post.author.avatar} name={post.author.displayName} size={48} />
          </Link>
          <div className="who">
            <Link to={authorLink} className="name">
              <DisplayName name={post.author.displayName} emojis={post.author.emojis} verified={post.author.verified} />
            </Link>
            <span className="handle">@{post.author.handle}</span>
          </div>
          {threadPos && (
            <span className="thread-pos" title={`Teil ${threadPos.index} von ${threadPos.total} dieses Threads`}>
              {threadPos.index}/{threadPos.total}
            </span>
          )}
          {source && showSource !== false && (
            <span className="src-dot" title={`Über ${source.name}`} style={{ width: 10, height: 10, borderRadius: '50%', background: source.color }} />
          )}
        </div>
        {body}
        <div className="post-meta-line">
          <span title={post.createdAt}>{fullTime(post.createdAt)}</span>
          {post.editedAt && <span>· bearbeitet {shortTime(post.editedAt)}</span>}
          {vis && (
            <span className="row" style={{ gap: 4 }}>
              · <Icon name={vis.icon} size={14} /> {vis.label}
            </span>
          )}
          {post.language && <span>· {post.language.toUpperCase()}</span>}
          {post.application && <span>· via {post.application}</span>}
          {source && <span>· über {source.sub}</span>}
        </div>
        {!isRss && (post.counts.likes > 0 || post.counts.reposts > 0 || (post.counts.quotes ?? 0) > 0) && (
          <div className="post-stats">
            {post.counts.reposts > 0 && (
              <Link to={`${postPath(post)}/reposts`}>
                <strong>{compactNumber(post.counts.reposts)}</strong> {post.protocol === 'atproto' ? 'Reposts' : 'Boosts'}
              </Link>
            )}
            {(post.counts.quotes ?? 0) > 0 && (
              <Link to={`${postPath(post)}/quotes`}>
                <strong>{compactNumber(post.counts.quotes)}</strong> Zitate
              </Link>
            )}
            {post.counts.likes > 0 && (
              <Link to={`${postPath(post)}/likes`}>
                <strong>{compactNumber(post.counts.likes)}</strong> {post.protocol === 'atproto' ? 'Likes' : 'Favoriten'}
              </Link>
            )}
          </div>
        )}
        {actions}
        {menu.node}
        {confirmNode}
        {promptNode}
        {reporting && <ReportDialog sourceId={post.sourceId} target={{ post }} onClose={() => setReporting(false)} />}
        {gating && <InteractionSettingsDialog post={post} onClose={() => setGating(false)} />}
        {pfCollecting && <AddToPixelfedCollectionDialog post={post} onClose={() => setPfCollecting(false)} />}
      </article>
    );
  }

  return (
    <article
      className={`post${isRss && !rssRead ? ' unread' : ''}${isRss && rssRead ? ' is-read' : ''}${threadBelow ? ' chained' : ''}`}
      onClick={open}
      aria-label={`Beitrag von ${post.author.displayName}`}
    >
      {threadAbove && <span className="thread-line-top" />}
      {showSource && source && <span className="source-stripe" style={{ background: source.color }} title={`Über ${source.name}`} />}
      <div className="post-gutter">
        <Link to={authorLink} onClick={(e) => e.stopPropagation()} target={isRss ? '_blank' : undefined} aria-label={post.author.displayName}>
          <Avatar src={post.author.avatar} name={post.author.displayName} size={46} network={showSource ? source?.network : undefined} square={isRss} />
        </Link>
        {threadBelow && <span className="thread-line" />}
      </div>
      <div className="post-body">
        {context}
        <div className="post-head">
          <Link to={authorLink} className="name" onClick={(e) => e.stopPropagation()} target={isRss ? '_blank' : undefined}>
            <DisplayName name={post.author.displayName} emojis={post.author.emojis} verified={post.author.verified} />
          </Link>
          {!isRss && <span className="handle">@{post.author.handle}</span>}
          {isRss && post.author.handle && <span className="handle">{post.author.handle}</span>}
          <span className="sep">·</span>
          <time className="time" dateTime={post.createdAt} title={isFutureDated(post.createdAt) ? `Vordatiert auf ${fullTime(post.createdAt)}` : fullTime(post.createdAt)}>
            {isFutureDated(post.createdAt) ? `vordatiert · ${fullTime(post.createdAt)}` : shortTime(post.createdAt)}
          </time>
          {post.visibility && post.visibility !== 'public' && (
            <span className="vis" title={VIS_ICON[post.visibility]?.label}>
              <Icon name={VIS_ICON[post.visibility]?.icon ?? 'globe'} size={14} />
            </span>
          )}
          {post.editedAt && <span className="time" title="bearbeitet">✎</span>}
          {threadPos && (
            <span className="thread-pos" title={`Teil ${threadPos.index} von ${threadPos.total} dieses Threads`}>
              {threadPos.index}/{threadPos.total}
            </span>
          )}
        </div>
        {body}
        {actions}
      </div>
      {menu.node}
      {confirmNode}
      {promptNode}
      {reporting && <ReportDialog sourceId={post.sourceId} target={{ post }} onClose={() => setReporting(false)} />}
        {gating && <InteractionSettingsDialog post={post} onClose={() => setGating(false)} />}
        {pfCollecting && <AddToPixelfedCollectionDialog post={post} onClose={() => setPfCollecting(false)} />}
    </article>
  );
}

function Attachments({ post, sensitive }: { post: UPost; sensitive: boolean }) {
  const pixel = post.protocol === 'activitypub' && safeClient(post.sourceId)?.features.mediaGrid;
  const client = post.protocol !== 'rss' ? safeClient(post.sourceId) : undefined;
  return (
    <>
      {post.media.length > 0 && (
        <MediaGrid
          media={post.media}
          sensitive={sensitive}
          reason={post.contentWarning}
          pixel={pixel}
          audioMeta={{ title: post.title ?? post.content.text.slice(0, 80), subtitle: post.author.displayName, artwork: post.author.avatar, link: post.url }}
        />
      )}
      {post.card && !post.collections?.some((c) => c.url === post.card!.url) && <LinkCard card={post.card} />}
      {post.collections?.map((c) => <CollectionCard key={c.id} c={c} />)}
      {post.poll && <Poll poll={post.poll} canVote={!post.isOwn && !!client?.votePoll} onVote={(c) => votePoll(post, c)} />}
      {post.quote && <QuoteCard quote={post.quote} />}
    </>
  );
}

function safeClient(id: string) {
  try {
    return getClient(id);
  } catch {
    return undefined;
  }
}
