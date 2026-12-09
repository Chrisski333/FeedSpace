import type { UPost } from '../api/types';

export const enc = encodeURIComponent;

export function postPath(post: Pick<UPost, 'protocol' | 'sourceId' | 'id' | 'key'>): string {
  if (post.protocol === 'rss') return `/article/${enc(post.key)}`;
  return `/post/${post.sourceId}/${enc(post.id)}`;
}

export function profilePath(accountId: string, actor: string): string {
  return `/profile/${accountId}/${enc(actor)}`;
}

export function tagPath(accountId: string, tag: string): string {
  return `/tag/${accountId}/${enc(tag.replace(/^#/, ''))}`;
}

export function feedPath(accountId: string, feedId: string): string {
  return `/feed/${accountId}/${enc(feedId)}`;
}
