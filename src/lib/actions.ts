import type { UPost, UProfile, ReportReason } from '../api/types';
import { getClient } from '../api/registry';
import { useOverrides } from '../state/overrides';
import { errorMessage, toast } from '../state/ui';
import { useRss } from '../state/rss';

const patch = (key: string, o: Parameters<ReturnType<typeof useOverrides.getState>['patch']>[1]) => useOverrides.getState().patch(key, o);

async function optimistic(apply: () => void, revert: () => void, run: () => Promise<void>) {
  apply();
  try {
    await run();
  } catch (e) {
    revert();
    toast(errorMessage(e), 'error');
  }
}

export function toggleLike(post: UPost) {
  if (post.protocol === 'rss') return toggleSavedRss(post);
  const client = getClient(post.sourceId);
  const was = !!post.viewer.liked;
  const n = post.counts.likes;
  return optimistic(
    () => patch(post.key, { viewer: { liked: !was }, counts: { likes: Math.max(0, n + (was ? -1 : 1)) } }),
    () => patch(post.key, { viewer: { liked: was }, counts: { likes: n } }),
    async () => {
      if (was) {
        await client.unlike(post);
        patch(post.key, { viewer: { likeRef: undefined } });
      } else {
        const ref = await client.like(post);
        patch(post.key, { viewer: { likeRef: ref } });
      }
    },
  );
}

/** Up-/Downvote (Lemmy, PieFed, PeerTube). dir: 1 = hoch, -1 = runter, 0 = zurücknehmen */
export function vote(post: UPost, dir: 1 | -1) {
  const client = getClient(post.sourceId);
  const wasUp = !!post.viewer.liked;
  const wasDown = !!post.viewer.disliked;
  const likes = post.counts.likes;
  const dislikes = post.counts.dislikes ?? 0;
  const up = dir === 1 ? !wasUp : false;
  const down = dir === -1 ? !wasDown : false;
  const nextLikes = Math.max(0, likes + (up ? 1 : 0) - (wasUp ? 1 : 0));
  const nextDislikes = Math.max(0, dislikes + (down ? 1 : 0) - (wasDown ? 1 : 0));
  return optimistic(
    () => patch(post.key, { viewer: { liked: up, disliked: down }, counts: { likes: nextLikes, dislikes: nextDislikes } }),
    () => patch(post.key, { viewer: { liked: wasUp, disliked: wasDown }, counts: { likes, dislikes } }),
    async () => {
      if (down) {
        if (!client.dislike) throw new Error('Downvotes werden hier nicht unterstützt.');
        await client.dislike(post, true);
      } else if (up) {
        await client.like(post);
      } else if (wasDown && client.dislike) {
        await client.dislike(post, false);
      } else {
        await client.unlike(post);
      }
    },
  );
}

export function toggleRepost(post: UPost) {
  const client = getClient(post.sourceId);
  const was = !!post.viewer.reposted;
  const n = post.counts.reposts;
  return optimistic(
    () => patch(post.key, { viewer: { reposted: !was }, counts: { reposts: Math.max(0, n + (was ? -1 : 1)) } }),
    () => patch(post.key, { viewer: { reposted: was }, counts: { reposts: n } }),
    async () => {
      if (was) {
        await client.unrepost(post);
        patch(post.key, { viewer: { repostRef: undefined } });
      } else {
        const ref = await client.repost(post);
        patch(post.key, { viewer: { repostRef: ref } });
        toast(post.protocol === 'atproto' ? 'Repostet' : 'Geteilt', 'success');
      }
    },
  );
}

export function toggleBookmark(post: UPost) {
  if (post.protocol === 'rss') return toggleSavedRss(post);
  const client = getClient(post.sourceId);
  const was = !!post.viewer.bookmarked;
  return optimistic(
    () => patch(post.key, { viewer: { bookmarked: !was } }),
    () => patch(post.key, { viewer: { bookmarked: was } }),
    async () => {
      if (was) await client.unbookmark(post);
      else await client.bookmark(post);
      toast(was ? 'Lesezeichen entfernt' : 'Als Lesezeichen gespeichert', 'success');
    },
  );
}

export function toggleSavedRss(post: UPost) {
  const saved = !!useRss.getState().saved[post.key];
  useRss.getState().toggleSaved(post.key);
  rememberRssPost(post);
  toast(saved ? 'Aus „Gespeichert“ entfernt' : 'Artikel gespeichert', 'success');
}

export async function deletePost(post: UPost) {
  try {
    await getClient(post.sourceId).deletePost(post);
    patch(post.key, { deleted: true });
    toast('Beitrag gelöscht', 'success');
  } catch (e) {
    toast(errorMessage(e), 'error');
  }
}

export async function pinPost(post: UPost) {
  const client = getClient(post.sourceId);
  const pin = !post.viewer.pinned;
  try {
    await client.pinPost?.(post, pin);
    patch(post.key, { viewer: { pinned: pin } });
    toast(pin ? 'Am Profil angepinnt' : 'Nicht mehr angepinnt', 'success');
  } catch (e) {
    toast(errorMessage(e), 'error');
  }
}

export async function muteThread(post: UPost) {
  const client = getClient(post.sourceId);
  const mute = !post.viewer.threadMuted;
  try {
    await client.muteThread?.(post, mute);
    patch(post.key, { viewer: { threadMuted: mute } });
    toast(mute ? 'Unterhaltung stummgeschaltet' : 'Stummschaltung aufgehoben', 'success');
  } catch (e) {
    toast(errorMessage(e), 'error');
  }
}

export async function votePoll(post: UPost, choices: number[]) {
  const client = getClient(post.sourceId);
  try {
    const poll = await client.votePoll?.(post, choices);
    if (poll) patch(post.key, { poll });
  } catch (e) {
    toast(errorMessage(e), 'error');
  }
}

export async function report(sourceId: string, target: { post?: UPost; profile?: UProfile }, reason: ReportReason, comment: string) {
  await getClient(sourceId).report(target, reason, comment);
  toast('Meldung gesendet. Danke!', 'success');
}

export async function copyText(text: string, msg = 'Link kopiert') {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg, 'success');
  } catch {
    toast('Kopieren nicht möglich', 'error');
  }
}

export async function sharePost(post: UPost) {
  const url = post.url ?? post.canonical;
  if (navigator.share) {
    try {
      await navigator.share({ title: post.title ?? `Beitrag von ${post.author.displayName}`, url });
      return;
    } catch {
      /* abgebrochen */
    }
  }
  await copyText(url);
}

export function externalTranslateUrl(text: string, lang = 'de') {
  return `https://translate.google.com/?sl=auto&tl=${lang}&text=${encodeURIComponent(text)}&op=translate`;
}

/** RSS-Artikel für die Reader-Ansicht zwischenspeichern */
const rssPostCache = new Map<string, UPost>();
export function rememberRssPost(post: UPost) {
  rssPostCache.set(post.key, post);
  try {
    const saved = useRss.getState().saved;
    if (saved[post.key]) {
      const store = JSON.parse(localStorage.getItem('fs.rss.savedItems') ?? '{}');
      store[post.key] = post;
      localStorage.setItem('fs.rss.savedItems', JSON.stringify(store));
    }
  } catch {
    /* ignorieren */
  }
}
export function cachedRssPost(key: string): UPost | undefined {
  if (rssPostCache.has(key)) return rssPostCache.get(key);
  try {
    const store = JSON.parse(localStorage.getItem('fs.rss.savedItems') ?? '{}');
    return store[key];
  } catch {
    return undefined;
  }
}
export function savedRssPosts(): UPost[] {
  try {
    const saved = useRss.getState().saved;
    const store: Record<string, UPost> = JSON.parse(localStorage.getItem('fs.rss.savedItems') ?? '{}');
    return Object.values(store)
      .filter((p) => saved[p.key])
      .sort((a, b) => (saved[b.key] ?? 0) - (saved[a.key] ?? 0));
  } catch {
    return [];
  }
}

/** Rückmeldung an einen Custom Feed (Bluesky/Skylight): mehr oder weniger Beiträge wie diesen */
export async function feedFeedback(post: UPost, more: boolean) {
  try {
    await getClient(post.sourceId).sendFeedFeedback!(post, more);
    if (!more) patch(post.key, { hidden: true });
    toast(more ? 'Der Feed zeigt dir mehr Beiträge wie diesen.' : 'Der Feed zeigt dir weniger Beiträge wie diesen.', 'success');
  } catch (e) {
    toast(errorMessage(e), 'error');
  }
}

/** Moderation (Lemmy/PieFed): Aktion ausführen, Zustand lokal übernehmen, Rückmeldung zeigen */
export async function moderate(post: UPost, action: 'remove' | 'restore' | 'lock' | 'unlock' | 'feature' | 'unfeature', reason?: string) {
  const client = getClient(post.sourceId);
  try {
    switch (action) {
      case 'remove':
      case 'restore':
        await client.modRemove!(post, action === 'remove', reason);
        patch(post.key, { moderation: { removed: action === 'remove' } });
        toast(action === 'remove' ? 'Beitrag entfernt' : 'Beitrag wiederhergestellt', 'success');
        break;
      case 'lock':
      case 'unlock':
        await client.modLock!(post, action === 'lock');
        patch(post.key, { moderation: { locked: action === 'lock' } });
        toast(action === 'lock' ? 'Gesperrt – keine neuen Kommentare' : 'Entsperrt', 'success');
        break;
      case 'feature':
      case 'unfeature':
        await client.modFeature!(post, action === 'feature');
        patch(post.key, { moderation: { featured: action === 'feature' }, viewer: { pinned: action === 'feature' } });
        toast(action === 'feature' ? 'In der Community angeheftet' : 'Nicht mehr angeheftet', 'success');
        break;
    }
  } catch (e) {
    toast(errorMessage(e), 'error');
  }
}

export async function banFromCommunity(post: UPost, reason: string, days?: number) {
  try {
    await getClient(post.sourceId).modBanAuthor!(post, true, reason, days);
    toast(`@${post.author.handle} wurde aus ${post.community?.title ?? 'der Community'} verbannt`, 'success');
  } catch (e) {
    toast(errorMessage(e), 'error');
  }
}
