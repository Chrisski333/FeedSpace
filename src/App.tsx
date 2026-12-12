import { useEffect, useRef } from 'react';
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Shell } from './components/Shell';
import { ComposerHost } from './components/Composer';
import { Lightbox } from './components/Lightbox';
import { MiniPlayer } from './components/MiniPlayer';
import { Toasts } from './components/ui';
import { useSettings } from './state/settings';
import { useUi } from './state/ui';
import { AccountFeedPage, HomePage } from './pages/Home';
import { FeedsPage, MixEditorPage } from './pages/Feeds';
import { InteractionsPage, ThreadPage } from './pages/Post';
import { FollowListPage, ProfilePage, TagPage } from './pages/Profile';
import { NotificationsPage } from './pages/Notifications';
import { ExplorePage, SearchPage } from './pages/Search';
import { ConversationPage, MessagesPage } from './pages/Messages';
import { BookmarksPage, ListPage, ListsPage } from './pages/Lists';
import { ArticlePage, RssFeedPage, RssAccountPage, RssPage } from './pages/Rss';
import { AccountsPage, AddAccountPage, MiAuthCallbackPage, OAuthCallbackPage } from './pages/Accounts';
import { SettingsPage } from './pages/Settings';
import { AboutPage, ModerationPage, NotFoundPage, SharePage } from './pages/Misc';
import { LivePage } from './pages/Live';
import { ColumnsPage } from './pages/Columns';
import { CollectionPage } from './pages/Collections';
import { StarterPackPage } from './pages/StarterPacks';
import { PixelfedCollectionPage } from './pages/Pixelfed';
import { NotificationRequestsPage, ScheduledPostsPage } from './pages/MastodonTools';
import { UpdateNotice } from './components/UpdateNotice';
import { ReportsPage } from './pages/Reports';
import { ErrorBoundary } from './components/ErrorBoundary';
import { desktop, notify } from './lib/desktop';
import { useUnreadMessages, useUnreadNotifications } from './lib/hooks';
import { requestFeedRefresh } from './lib/feedEvents';
import { refreshInstanceLimits } from './lib/refreshLimits';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, refetchOnWindowFocus: false, retry: 1 },
  },
});

/** Server-Fähigkeiten einmal pro Start aktualisieren (z. B. nach Mastodon-Updates) */
function useRefreshServerInfo() {
  useEffect(() => {
    const t = setTimeout(() => refreshInstanceLimits(), 5000);
    return () => clearTimeout(t);
  }, []);
}

/** Farbschema, Schriftgröße und Bewegungsreduktion anwenden */
function useAppearance() {
  useRefreshServerInfo();
  const theme = useSettings((s) => s.theme);
  const fontScale = useSettings((s) => s.fontScale);
  const reduceMotion = useSettings((s) => s.reduceMotion);
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const t = theme === 'system' ? (dark ? 'dim' : 'light') : theme;
      root.dataset.theme = t;
      const meta = document.querySelector('meta[name="theme-color"]');
      meta?.setAttribute('content', t === 'light' ? '#ffffff' : t === 'dim' ? '#1e1422' : '#0b060d');
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => {
    document.documentElement.style.setProperty('--fs', `${15 * fontScale}px`);
  }, [fontScale]);
  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', reduceMotion);
  }, [reduceMotion]);
}

/** Tastenkürzel wie bei Mastodon: n = neuer Beitrag, / = Suche */
function useShortcuts() {
  const openComposer = useUi((s) => s.openComposer);
  const navigate = useNavigate();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input,textarea,select,[contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (useUi.getState().composer || useUi.getState().lightbox) return;
      if (e.key === 'n') {
        e.preventDefault();
        openComposer();
      }
      if (e.key === '/') {
        e.preventDefault();
        navigate('/search');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openComposer, navigate]);
}

/** Desktop: Menübefehle, Zähler im Dock/in der Taskleiste und Systembenachrichtigungen */
function DesktopIntegration() {
  const navigate = useNavigate();
  const openComposer = useUi((s) => s.openComposer);
  const notifications = useUnreadNotifications().total;
  const messages = useUnreadMessages();
  const enabled = useSettings((s) => s.desktopNotifications);
  const prev = useRef({ notifications: 0, messages: 0 });

  useEffect(() => {
    if (!desktop) return;
    return desktop.onMenu((cmd) => {
      if (cmd.type === 'navigate') navigate(cmd.path);
      else if (cmd.type === 'compose') openComposer();
      else requestFeedRefresh();
    });
  }, [navigate, openComposer]);

  // Tastenkürzel „.“ wie bei Mastodon: neue Beiträge laden
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '.' && !e.metaKey && !e.ctrlKey && !(e.target as HTMLElement).closest?.('input,textarea,select,[contenteditable]')) requestFeedRefresh();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    desktop?.setBadge(notifications + messages);
    if (enabled) {
      if (notifications > prev.current.notifications) {
        const n = notifications - prev.current.notifications;
        notify('FeedSpace', n === 1 ? 'Du hast eine neue Mitteilung.' : `Du hast ${n} neue Mitteilungen.`, () => navigate('/notifications'));
      }
      if (messages > prev.current.messages) notify('FeedSpace', 'Du hast eine neue Nachricht.', () => navigate('/messages'));
    }
    prev.current = { notifications, messages };
  }, [notifications, messages, enabled, navigate]);
  return null;
}

/** Fehler einer Seite abfangen; beim Seitenwechsel neu beginnen */
function RouteErrorBoundary({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  return <ErrorBoundary key={pathname}>{children}</ErrorBoundary>;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
    useUi.getState().setDrawer(false);
  }, [pathname]);
  return null;
}

function Shortcuts() {
  useShortcuts();
  return null;
}

export function App() {
  useAppearance();
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ScrollToTop />
        <Shortcuts />
        <DesktopIntegration />
        <Shell>
          <RouteErrorBoundary>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/columns" element={<ColumnsPage />} />
            <Route path="/collection/:accountId/:id" element={<CollectionPage />} />
            <Route path="/starterpack/:accountId/:uri" element={<StarterPackPage />} />
            <Route path="/scheduled/:accountId" element={<ScheduledPostsPage />} />
            <Route path="/notification-requests/:accountId" element={<NotificationRequestsPage />} />
            <Route path="/mix/:mixId" element={<HomePage />} />
            <Route path="/home/:accountId" element={<HomePage />} />
            <Route path="/home-rss/:rssAccountId" element={<HomePage />} />
            <Route path="/feed/:accountId/:feedId" element={<AccountFeedPage />} />
            <Route path="/feeds" element={<FeedsPage />} />
            <Route path="/feeds/new" element={<MixEditorPage />} />
            <Route path="/feeds/edit/:mixId" element={<MixEditorPage />} />
            <Route path="/post/:accountId/:postId" element={<ThreadPage />} />
            <Route path="/post/:accountId/:postId/likes" element={<InteractionsPage kind="likes" />} />
            <Route path="/post/:accountId/:postId/reposts" element={<InteractionsPage kind="reposts" />} />
            <Route path="/post/:accountId/:postId/quotes" element={<InteractionsPage kind="quotes" />} />
            <Route path="/profile/:accountId/:actor" element={<ProfilePage />} />
            <Route path="/profile/:accountId/:actor/followers" element={<FollowListPage kind="followers" />} />
            <Route path="/profile/:accountId/:actor/following" element={<FollowListPage kind="following" />} />
            <Route path="/tag/:accountId/:tag" element={<TagPage />} />
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/explore" element={<ExplorePage />} />
            <Route path="/messages" element={<MessagesPage />} />
            <Route path="/messages/:accountId/:convoId" element={<ConversationPage />} />
            <Route path="/lists" element={<ListsPage />} />
            <Route path="/lists/:accountId/:listId" element={<ListPage />} />
            <Route path="/bookmarks" element={<BookmarksPage />} />
            <Route path="/rss" element={<RssPage />} />
            <Route path="/rss-account/:rssAccountId" element={<RssAccountPage />} />
            <Route path="/pixelfed-collection/:accountId/:id" element={<PixelfedCollectionPage />} />
            <Route path="/rss/:feedId" element={<RssFeedPage />} />
            <Route path="/article/:key" element={<ArticlePage />} />
            <Route path="/accounts" element={<AccountsPage />} />
            <Route path="/accounts/add" element={<AddAccountPage />} />
            <Route path="/oauth/callback" element={<OAuthCallbackPage />} />
            <Route path="/miauth/callback" element={<MiAuthCallbackPage />} />
            <Route path="/moderation/:accountId" element={<ModerationPage />} />
            <Route path="/live/:accountId" element={<LivePage />} />
            <Route path="/reports/:accountId" element={<ReportsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/share" element={<SharePage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
          </RouteErrorBoundary>
        </Shell>
        <ErrorBoundary>
          <ComposerHost />
        </ErrorBoundary>
        <Lightbox />
        <MiniPlayer />
        <Toasts />
        <UpdateNotice />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
