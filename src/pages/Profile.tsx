import { ScrollChips } from '../lib/hscroll';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UProfile, UProfileDetails } from '../api/types';
import type { AuthorFeedFilter } from '../api/client';
import { apiFamily, getClient, isMastodon } from '../api/registry';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { errorMessage, toast, useUi } from '../state/ui';
import { compactNumber } from '../lib/time';
import { profilePath } from '../lib/routes';
import { networkOf } from '../lib/sources';
import { copyText } from '../lib/actions';
import { useTitle } from '../lib/hooks';
import { FeedView } from '../components/Feed';
import { RichText, DisplayName } from '../components/RichText';
import { Avatar, Empty, ErrorBox, LoadMore, Loading, Modal, PageHeader, SettingRow, Switch, Tabs, useConfirm, useMenu, type MenuItem } from '../components/ui';
import { ReportDialog } from '../components/ReportDialog';
import { AddToCollectionDialog, ProfileCollections } from './Collections';
import { ProfileStarterPacks } from './StarterPacks';
import { isPixelfed, ProfilePixelfedCollections } from './Pixelfed';
import { authorDomain } from '../lib/domains';
import { hasDomainBlocks } from '../lib/mastoFeatures';
import { accountDomain, blockDomainVia, isDomainMuted, toggleDomainMute } from '../lib/domainActions';

export function ProfileRow({ profile, right }: { profile: UProfile; right?: React.ReactNode }) {
  return (
    <Link to={profilePath(profile.sourceId, profile.handle)} className="person">
      <Avatar src={profile.avatar} name={profile.displayName} size={44} />
      <div className="who">
        <div className="name">
          <DisplayName name={profile.displayName} emojis={profile.emojis} verified={profile.verified} />
        </div>
        <div className="handle">
          @{profile.handle}
          {profile.relationship?.followedBy && <span className="follows-you" style={{ marginLeft: 6 }}>Folgt dir</span>}
        </div>
        {profile.description.text && <div className="bio">{profile.description.text}</div>}
      </div>
      {right}
    </Link>
  );
}

export function ProfilePage() {
  const { accountId = '', actor = '' } = useParams();
  const handle = decodeURIComponent(actor);
  const account = useAccounts((s) => s.accounts.find((a) => a.id === accountId));
  const allAccounts = useAccounts((s) => s.accounts);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const openComposer = useUi((s) => s.openComposer);
  const menu = useMenu();
  const { confirm, node: confirmNode } = useConfirm();
  const [tab, setTab] = useState<AuthorFeedFilter | 'grid' | 'collections' | 'starterpacks' | 'pfcollections'>('posts');
  const [collectionPicker, setCollectionPicker] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [listPicker, setListPicker] = useState(false);
  const q = useQuery({ queryKey: ['profile', accountId, handle], queryFn: () => getClient(accountId).getProfile(handle), enabled: !!account });
  const p = q.data;
  useTitle(p ? `${p.displayName} (@${p.handle})` : 'Profil');
  const client = account ? getClient(accountId) : undefined;
  const grid = client?.features.mediaGrid;

  const sources = useMemo(
    () =>
      p && tab !== 'grid' && tab !== 'collections' && tab !== 'starterpacks' && tab !== 'pfcollections'
        ? [{ key: `profile:${accountId}:${p.id}:${tab}`, fetch: (c?: string) => getClient(accountId).getAuthorFeed(p.id, tab, c) }]
        : [],
    [p, tab, accountId],
  );

  if (!account || !client) return <PageHeader back title="Konto nicht gefunden" />;

  const refresh = () => qc.invalidateQueries({ queryKey: ['profile', accountId, handle] });
  const run = async (fn: () => Promise<void>, msg: string) => {
    try {
      await fn();
      toast(msg, 'success');
      refresh();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  const rel = p?.relationship;
  const otherSame = allAccounts.filter((a) => a.id !== accountId && a.protocol === account.protocol);

  const profileServer = p && account.protocol === 'activitypub' && !p.isSelf && apiFamily(account) !== 'lemmy' ? authorDomain(p) : undefined;
  const serverDomain = profileServer && profileServer !== accountDomain(account.server) ? profileServer : undefined;
  const openMenu = (e: React.MouseEvent<HTMLElement>) => {
    if (!p) return;
    menu.open(e, [
      { icon: 'link', label: 'Profil-Link kopieren', onClick: () => copyText(p.url ?? '') },
      { icon: 'external', label: 'Im Browser öffnen', href: p.url },
      { icon: 'at', label: 'Erwähnen', onClick: () => openComposer({ mention: p.handle, accountIds: [accountId] }), hidden: p.isSelf },
      { icon: 'chat', label: 'Direktnachricht', onClick: () => startDm(), hidden: p.isSelf },
      { icon: 'list', label: 'Zu Liste hinzufügen …', onClick: () => setListPicker(true), hidden: p.isSelf },
      {
        icon: 'users',
        label: 'In Collection empfehlen …',
        onClick: () => setCollectionPicker(true),
        // Mastodon 4.6+: nur Konten, die der Aufnahme zugestimmt haben
        hidden: p.isSelf || !client.features.collections || !p.featureApproval || p.featureApproval === 'denied',
      },
      { icon: 'bell', label: rel?.notifying ? 'Keine Benachrichtigung bei Beiträgen' : 'Bei neuen Beiträgen benachrichtigen', hidden: p.isSelf || !rel?.following || !isMastodon(client), onClick: () => isMastodon(client) && run(() => client.setNotify(p, !rel?.notifying), 'Gespeichert') },
      { separator: true, label: '' },
      { icon: 'mute', label: rel?.muting ? 'Stummschaltung aufheben' : 'Stummschalten', hidden: p.isSelf, onClick: () => run(() => client.mute(p, !rel?.muting), rel?.muting ? 'Nicht mehr stummgeschaltet' : 'Stummgeschaltet') },
      {
        icon: 'block',
        label: rel?.blocking ? 'Blockierung aufheben' : 'Blockieren',
        danger: !rel?.blocking,
        hidden: p.isSelf,
        onClick: async () => {
          if (rel?.blocking || (await confirm(`@${p.handle} blockieren?`, 'Blockieren', true))) run(() => client.block(p, !rel?.blocking), rel?.blocking ? 'Blockierung aufgehoben' : 'Blockiert');
        },
      },
      { icon: 'flag', label: 'Konto melden', hidden: p.isSelf, onClick: () => setReporting(true) },
      ...(serverDomain
        ? ([
            { separator: true, label: '' },
            { icon: 'server', label: isDomainMuted(serverDomain) ? `${serverDomain} nicht mehr stummschalten` : `Server ${serverDomain} stummschalten`, onClick: () => toggleDomainMute(serverDomain) },
            {
              icon: 'block',
              label: `Server ${serverDomain} blockieren …`,
              danger: true,
              hidden: !client.blockDomain || !hasDomainBlocks(account),
              onClick: async () => {
                if (await confirm(`Den ganzen Server ${serverDomain} blockieren? Du siehst nichts mehr von dort, und Follower von diesem Server werden entfernt.`, 'Server blockieren', true))
                  blockDomainVia(accountId, serverDomain);
              },
            },
          ] as MenuItem[])
        : []),
      ...(otherSame.length
        ? [
            { separator: true, label: '' },
            { header: true, label: 'Mit anderem Konto ansehen' },
            ...otherSame.map((a) => ({ icon: 'user-switch', label: `@${a.handle}`, onClick: () => navigate(profilePath(a.id, p.handle)) })),
          ]
        : []),
    ]);
  };

  const startDm = async () => {
    if (!p) return;
    if (client.features.directMessages === 'chat' && client.startConversation) {
      try {
        const id = await client.startConversation(p);
        navigate(`/messages/${accountId}/${encodeURIComponent(id)}`);
      } catch (e) {
        toast(errorMessage(e), 'error');
      }
    } else {
      openComposer({ mention: p.handle, visibility: 'direct', accountIds: [accountId] });
    }
  };

  const tabs = [
    ...(grid ? [{ id: 'grid', label: 'Raster' }] : []),
    { id: 'posts', label: 'Beiträge' },
    { id: 'replies', label: 'Antworten' },
    { id: 'media', label: 'Medien' },
    ...(client.features.likesTab && p?.isSelf ? [{ id: 'likes', label: 'Likes' }] : []),
    ...(client.features.collections ? [{ id: 'collections', label: 'Collections' }] : []),
    ...(apiFamily(account) === 'bsky' ? [{ id: 'starterpacks', label: 'Starterpacks' }] : []),
    ...(isPixelfed(account) ? [{ id: 'pfcollections', label: 'Sammlungen' }] : []),
  ];

  return (
    <>
      <PageHeader
        back
        title={p ? <DisplayName name={p.displayName} emojis={p.emojis} verified={p.verified} /> : 'Profil'}
        subtitle={p?.postsCount !== undefined ? `${compactNumber(p.postsCount)} Beiträge` : undefined}
      />
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {p && (
        <>
          <div className="profile-banner">{p.banner && <img src={p.banner} alt="" referrerPolicy="no-referrer" />}</div>
          <div className="profile-top">
            <div className="profile-avatar-row">
              <button onClick={() => p.avatar && useUi.getState().openLightbox([{ type: 'image', url: p.avatar }], 0)} aria-label="Profilbild vergrößern">
                <Avatar src={p.avatar} name={p.displayName} size={90} />
              </button>
              <div className="buttons">
                <button className="icon-btn" style={{ border: '1px solid var(--line-strong)' }} onClick={openMenu} aria-label="Weitere Optionen">
                  <Icon name="more" />
                </button>
                {!p.isSelf && client.features.directMessages !== 'none' && (
                  <button className="icon-btn" style={{ border: '1px solid var(--line-strong)' }} onClick={startDm} aria-label="Nachricht">
                    <Icon name="chat" />
                  </button>
                )}
                {p.isSelf ? (
                  <button className="btn outline" onClick={() => setEditing(true)}>
                    Profil bearbeiten
                  </button>
                ) : rel?.blocking ? (
                  <button className="btn danger" onClick={() => run(() => client.block(p, false), 'Blockierung aufgehoben')}>
                    Blockiert
                  </button>
                ) : client.features.followUsers === false ? null : (
                  <button
                    className={`btn ${rel?.following || rel?.requested ? 'outline' : 'primary'}`}
                    onClick={() =>
                      rel?.following || rel?.requested
                        ? run(() => client.unfollow(p), 'Entfolgt')
                        : run(() => client.follow(p), p.locked ? 'Folgeanfrage gesendet' : 'Du folgst jetzt @' + p.handle)
                    }
                  >
                    {rel?.following ? (
                      <>
                        <Icon name="check" size={16} /> Folge ich
                      </>
                    ) : rel?.requested ? (
                      'Angefragt'
                    ) : rel?.followedBy ? (
                      'Zurückfolgen'
                    ) : (
                      <>
                        <Icon name="plus" size={16} /> Folgen
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
            <h2 className="profile-name">
              <DisplayName name={p.displayName} emojis={p.emojis} verified={p.verified} />
            </h2>
            <div className="profile-handle">
              @{p.handle}
              {p.locked && <Icon name="lock" size={14} />}
              {p.bot && <span className="follows-you">Bot</span>}
              {rel?.followedBy && <span className="follows-you">Folgt dir</span>}
              {rel?.muting && <span className="follows-you">Stummgeschaltet</span>}
            </div>
            {p.invalidHandle && (
              <div className="small muted mt">
                <Icon name="warning" size={14} /> Der Server konnte dieses Handle nicht bestätigen – es ist nur auf {client.account.server} eindeutig.
              </div>
            )}
            <div className="profile-stats">
              <Link to={`${profilePath(accountId, p.handle)}/followers`}>
                <strong>{compactNumber(p.followersCount)}</strong> Follower
              </Link>
              <Link to={`${profilePath(accountId, p.handle)}/following`}>
                <strong>{compactNumber(p.followingCount)}</strong> folgt
              </Link>
              <span>
                <strong>{compactNumber(p.postsCount)}</strong> Beiträge
              </span>
            </div>
            {(p.description.text || p.description.html) && <RichText content={p.description} accountId={accountId} />}
            {!!p.fields?.length && (
              <div className="profile-fields">
                {p.fields.map((f, i) => (
                  <div key={i} className={`profile-field${f.verifiedAt ? ' verified' : ''}`}>
                    <div className="k">{f.name}</div>
                    <div className="v rich html" dangerouslySetInnerHTML={{ __html: f.value }} />
                  </div>
                ))}
              </div>
            )}
            {p.createdAt && <div className="small muted mt">Dabei seit {new Date(p.createdAt).toLocaleDateString('de', { month: 'long', year: 'numeric' })}</div>}
            {rel?.note && <div className="small muted mt">Notiz: {rel.note}</div>}
          </div>
          <div className="page-header" style={{ top: 'var(--header-h)' }}>
            <Tabs tabs={tabs} active={tab} onChange={(t) => setTab(t as typeof tab)} fill />
          </div>
          {rel?.blockedBy ? (
            <Empty title="Du wurdest blockiert" icon="block" />
          ) : tab === 'grid' ? (
            <PhotoGrid accountId={accountId} actorId={p.id} />
          ) : tab === 'pfcollections' ? (
            <ProfilePixelfedCollections accountId={accountId} actorId={p.id} isSelf={p.isSelf} />
          ) : tab === 'starterpacks' ? (
            <ProfileStarterPacks accountId={accountId} actorId={p.id} isSelf={p.isSelf} />
          ) : tab === 'collections' ? (
            <ProfileCollections accountId={accountId} actorId={p.id} isSelf={p.isSelf} />
          ) : (
            <FeedView sources={sources} signature={sources[0]?.key ?? ''} emptyTitle="Noch keine Beiträge" />
          )}
          {reporting && <ReportDialog sourceId={accountId} target={{ profile: p }} onClose={() => setReporting(false)} />}
          {editing && <EditProfile accountId={accountId} profile={p} onClose={() => (setEditing(false), refresh())} />}
          {collectionPicker && <AddToCollectionDialog accountId={accountId} profile={p} onClose={() => setCollectionPicker(false)} />}
          {listPicker && <ListPicker accountId={accountId} profile={p} onClose={() => setListPicker(false)} />}
        </>
      )}
      {menu.node}
      {confirmNode}
    </>
  );
}

/** Pixelfed-typisches Fotoraster */
function PhotoGrid({ accountId, actorId }: { accountId: string; actorId: string }) {
  const navigate = useNavigate();
  const q = useInfiniteQuery({
    queryKey: ['grid', accountId, actorId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => getClient(accountId).getAuthorFeed(actorId, 'media', pageParam),
    getNextPageParam: (l) => l.cursor,
  });
  const posts = q.data?.pages.flatMap((p) => p.items).filter((p) => p.media.length || p.card?.image) ?? [];
  return (
    <>
      <div className="photo-grid">
        {posts.map((p) => {
          const m = p.media[0];
          const thumb = m ? (m.previewUrl ?? (m.type === 'image' ? m.url : undefined)) : p.card?.image;
          const video = m ? m.type === 'video' || m.type === 'gifv' : !!p.card?.embedUrl;
          return (
            <button key={p.key} onClick={() => navigate(`/post/${accountId}/${encodeURIComponent(p.id)}`)} aria-label={m?.alt || p.card?.title || 'Beitrag öffnen'}>
              {thumb ? (
                <img src={thumb} alt={m?.alt ?? ''} loading="lazy" referrerPolicy="no-referrer" style={p.sensitive ? { filter: 'blur(18px)' } : undefined} />
              ) : (
                <span className="grid-placeholder">
                  <Icon name={video ? 'video' : 'image'} size={28} />
                </span>
              )}
              {p.media.length > 1 && <Icon name="layers" className="multi" size={20} />}
              {video && <Icon name="play" className="multi" size={20} />}
            </button>
          );
        })}
      </div>
      <LoadMore onLoad={() => q.fetchNextPage()} loading={q.isFetching} done={!q.hasNextPage} error={q.error} />
    </>
  );
}

function EditProfile({ accountId, profile, onClose }: { accountId: string; profile: UProfile; onClose: () => void }) {
  const client = getClient(accountId);
  // Mastodon: ausführliche Bearbeitung über /api/v1/profile (Felder, Bildbeschreibungen, Sichtbarkeit)
  if (client.getProfileDetails) return <EditProfileDetailed accountId={accountId} profile={profile} onClose={onClose} />;
  return <EditProfileSimple accountId={accountId} profile={profile} onClose={onClose} />;
}

function EditProfileSimple({ accountId, profile, onClose }: { accountId: string; profile: UProfile; onClose: () => void }) {
  const client = getClient(accountId);
  const [name, setName] = useState(profile.displayName);
  const [bio, setBio] = useState(profile.description.text);
  const [avatar, setAvatar] = useState<File>();
  const [banner, setBanner] = useState<File>();
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title="Profil bearbeiten"
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await client.updateProfile({ displayName: name, description: bio, avatar, banner });
              toast('Profil gespeichert', 'success');
              onClose();
            } catch (e) {
              toast(errorMessage(e), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          Speichern
        </button>
      }
    >
      <div className="modal-body">
        <ImagePickers profile={profile} avatar={avatar} banner={banner} setAvatar={setAvatar} setBanner={setBanner} />
        <div className="field mt">
          <label htmlFor="pf-name">Anzeigename</label>
          <input id="pf-name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={64} />
        </div>
        <div className="field">
          <label htmlFor="pf-bio">Beschreibung</label>
          <textarea id="pf-bio" className="textarea" value={bio} onChange={(e) => setBio(e.target.value)} rows={5} />
        </div>
      </div>
    </Modal>
  );
}

function ImagePickers({ profile, avatar, banner, setAvatar, setBanner }: { profile: UProfile; avatar?: File; banner?: File; setAvatar: (f?: File) => void; setBanner: (f?: File) => void }) {
  return (
    <>
      <div className="profile-banner" style={{ borderRadius: 12 }}>
        {(banner || profile.banner) && <img src={banner ? URL.createObjectURL(banner) : profile.banner} alt="" />}
      </div>
      <div className="row mt">
        <Avatar src={avatar ? URL.createObjectURL(avatar) : profile.avatar} size={64} />
        <label className="btn sm outline">
          <Icon name="camera" size={16} /> Profilbild
          <input type="file" accept="image/*" hidden onChange={(e) => setAvatar(e.target.files?.[0])} />
        </label>
        <label className="btn sm outline">
          <Icon name="image" size={16} /> Banner
          <input type="file" accept="image/*" hidden onChange={(e) => setBanner(e.target.files?.[0])} />
        </label>
      </div>
    </>
  );
}

function EditProfileDetailed({ accountId, profile, onClose }: { accountId: string; profile: UProfile; onClose: () => void }) {
  const client = getClient(accountId);
  const limits = client.account.limits?.profileLimits;
  const q = useQuery({ queryKey: ['profileDetails', accountId], queryFn: () => client.getProfileDetails!(), staleTime: 0 });
  const [d, setD] = useState<UProfileDetails | null>(null);
  const [avatar, setAvatar] = useState<File>();
  const [banner, setBanner] = useState<File>();
  const [busy, setBusy] = useState(false);
  const v = d ?? q.data;
  const set = (patch: Partial<UProfileDetails>) => setD({ ...(v as UProfileDetails), ...patch });
  const maxFields = limits?.maxFields ?? 4;
  return (
    <Modal
      title="Profil bearbeiten"
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy || !v}
          onClick={async () => {
            if (!v) return;
            setBusy(true);
            try {
              await client.updateProfileDetails!({ ...v, fields: v.fields.filter((f) => f.name.trim() || f.value.trim()), avatarFile: avatar, bannerFile: banner });
              toast('Profil gespeichert', 'success');
              onClose();
            } catch (e) {
              toast(errorMessage(e), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          Speichern
        </button>
      }
    >
      <div className="modal-body">
        {q.isLoading && <Loading />}
        {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
        {v && (
          <>
            <ImagePickers profile={profile} avatar={avatar} banner={banner} setAvatar={setAvatar} setBanner={setBanner} />
            <div className="field mt">
              <label htmlFor="pf-avatar-alt">Beschreibung des Profilbilds</label>
              <input id="pf-avatar-alt" className="input" value={v.avatarAlt ?? ''} maxLength={limits?.maxImageDescription} onChange={(e) => set({ avatarAlt: e.target.value })} placeholder="Für Menschen, die das Bild nicht sehen können" />
            </div>
            <div className="field">
              <label htmlFor="pf-banner-alt">Beschreibung des Banners</label>
              <input id="pf-banner-alt" className="input" value={v.bannerAlt ?? ''} maxLength={limits?.maxImageDescription} onChange={(e) => set({ bannerAlt: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="pf-name">Anzeigename</label>
              <input id="pf-name" className="input" value={v.displayName} maxLength={limits?.maxDisplayName ?? 30} onChange={(e) => set({ displayName: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="pf-bio">Beschreibung</label>
              <textarea id="pf-bio" className="textarea" value={v.note} maxLength={limits?.maxNote ?? 500} onChange={(e) => set({ note: e.target.value })} rows={5} />
            </div>
            <div className="field-label">Zusatzfelder</div>
            {Array.from({ length: Math.max(maxFields, v.fields.length) }).map((_, i) => {
              const f = v.fields[i] ?? { name: '', value: '' };
              const upd = (patch: Partial<{ name: string; value: string }>) => {
                const fields = [...v.fields];
                while (fields.length <= i) fields.push({ name: '', value: '' });
                fields[i] = { ...f, ...patch };
                set({ fields });
              };
              return (
                <div key={i} className="row mt" style={{ gap: 8 }}>
                  <input className="input" style={{ flex: 1 }} value={f.name} maxLength={limits?.fieldName} onChange={(e) => upd({ name: e.target.value })} placeholder="Bezeichnung" aria-label={`Feld ${i + 1}: Bezeichnung`} />
                  <input className="input" style={{ flex: 2 }} value={f.value} maxLength={limits?.fieldValue} onChange={(e) => upd({ value: e.target.value })} placeholder="Inhalt, z. B. Website" aria-label={`Feld ${i + 1}: Inhalt`} />
                </div>
              );
            })}
            <div className="mt" />
            <SettingRow title="Folgeanfragen bestätigen" desc="Neue Follower müssen von dir angenommen werden">
              <Switch checked={v.locked} onChange={(x) => set({ locked: x })} label="Folgeanfragen bestätigen" />
            </SettingRow>
            <SettingRow title="Automatisiertes Konto" desc="Als Bot kennzeichnen">
              <Switch checked={v.bot} onChange={(x) => set({ bot: x })} label="Bot" />
            </SettingRow>
            <SettingRow title="Auffindbar" desc="Im Profilverzeichnis und in Empfehlungen zeigen; erlaubt anderen, dich in Collections aufzunehmen">
              <Switch checked={v.discoverable} onChange={(x) => set({ discoverable: x })} label="Auffindbar" />
            </SettingRow>
            <SettingRow title="Öffentliche Beiträge durchsuchbar" desc="Andere können deine öffentlichen Beiträge in der Suche finden">
              <Switch checked={v.indexable} onChange={(x) => set({ indexable: x })} label="Durchsuchbar" />
            </SettingRow>
            <SettingRow title="Follower und Gefolgte verbergen">
              <Switch checked={v.hideCollections} onChange={(x) => set({ hideCollections: x })} label="Follower verbergen" />
            </SettingRow>
          </>
        )}
      </div>
    </Modal>
  );
}

function ListPicker({ accountId, profile, onClose }: { accountId: string; profile: UProfile; onClose: () => void }) {
  const client = getClient(accountId);
  const lists = useQuery({ queryKey: ['lists', accountId], queryFn: () => client.getLists() });
  return (
    <Modal title="Zu Liste hinzufügen" size="sm" onClose={onClose}>
      {lists.isLoading && <Loading />}
      {lists.error && <ErrorBox error={lists.error} />}
      {lists.data?.filter((l) => l.purpose !== 'moderation').length === 0 && <Empty title="Keine Listen" icon="list" />}
      {lists.data
        ?.filter((l) => l.purpose !== 'moderation')
        .map((l) => (
          <div key={l.id} className="feed-row">
            <span className="feed-tile">
              <Icon name="list" />
            </span>
            <div className="who">
              <div className="t">{l.name}</div>
            </div>
            <button
              className="btn sm outline"
              onClick={async () => {
                try {
                  await client.addToList(l.id, profile);
                  toast(`Zu „${l.name}“ hinzugefügt`, 'success');
                } catch (e) {
                  toast(errorMessage(e), 'error');
                }
              }}
            >
              Hinzufügen
            </button>
            <button
              className="btn sm ghost"
              onClick={async () => {
                try {
                  await client.removeFromList(l.id, profile);
                  toast(`Aus „${l.name}“ entfernt`, 'success');
                } catch (e) {
                  toast(errorMessage(e), 'error');
                }
              }}
            >
              Entfernen
            </button>
          </div>
        ))}
    </Modal>
  );
}

export function FollowListPage({ kind }: { kind: 'followers' | 'following' }) {
  const { accountId = '', actor = '' } = useParams();
  const handle = decodeURIComponent(actor);
  useTitle(kind === 'followers' ? 'Follower' : 'Folgt');
  const q = useInfiniteQuery({
    queryKey: ['follows', kind, accountId, handle],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => (kind === 'followers' ? getClient(accountId).getFollowers(handle, pageParam) : getClient(accountId).getFollowing(handle, pageParam)),
    getNextPageParam: (l) => l.cursor,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <PageHeader back title={kind === 'followers' ? 'Follower' : 'Folgt'} subtitle={`@${handle}`} />
      {items.map((p) => (
        <ProfileRow key={p.id} profile={p} />
      ))}
      {!q.isLoading && !items.length && !q.error && <Empty title="Niemand hier" icon="users" />}
      <LoadMore onLoad={() => q.fetchNextPage()} loading={q.isFetching} done={!q.hasNextPage} error={q.error} />
    </>
  );
}

/** Hashtag-Seite inkl. Folgen (Mastodon) */
export function TagPage() {
  const { accountId = '', tag = '' } = useParams();
  const name = decodeURIComponent(tag);
  const navigate = useNavigate();
  const accounts = useAccounts((s) => s.accounts);
  const account = accounts.find((a) => a.id === accountId);
  useTitle(`#${name}`);
  const client = account ? getClient(accountId) : undefined;
  const info = useQuery({
    queryKey: ['tagInfo', accountId, name],
    queryFn: () => (client && isMastodon(client) ? client.getHashtagInfo(name) : Promise.resolve(null)),
    enabled: !!client && isMastodon(client),
  });
  const sources = useMemo(() => [{ key: `tag:${accountId}:${name}`, fetch: (c?: string) => getClient(accountId).getHashtagFeed(name, c) }], [accountId, name]);
  if (!account || !client) return <PageHeader back title={`#${name}`} />;
  return (
    <>
      <PageHeader
        back
        title={`#${name}`}
        subtitle={info.data?.uses ? `${compactNumber(info.data.uses)} Beiträge in den letzten Tagen` : `über @${account.handle}`}
        right={
          client.features.hashtagsFollow &&
          info.data && (
            <button
              className={`btn sm ${info.data.following ? 'outline' : 'primary'}`}
              onClick={async () => {
                await client.followHashtag!(name, !info.data!.following);
                info.refetch();
              }}
            >
              {info.data.following ? 'Folge ich' : 'Folgen'}
            </button>
          )
        }
      >
        {accounts.length > 1 && (
          <ScrollChips>
            {accounts.map((a) => (
              <button key={a.id} className={`chip${a.id === accountId ? ' active' : ''}`} onClick={() => navigate(`/tag/${a.id}/${encodeURIComponent(name)}`, { replace: true })}>
                <Avatar src={a.avatar} size={18} network={networkOf(a)} /> @{a.handle}
              </button>
            ))}
          </ScrollChips>
        )}
      </PageHeader>
      <FeedView sources={sources} signature={`${accountId}|${name}`} emptyTitle={`Keine Beiträge mit #${name}`} />
    </>
  );
}

