import { useEffect, useRef, useState } from 'react';
import type { MessageKey } from '../shared/i18n/index.ts';
import type { Locale, Settings } from '../shared/types.ts';
import { api } from './api.ts';
import { useInterval, useLoad } from './hooks.ts';
import { I18nProvider, useI18n } from './i18n.tsx';
import { OfflineProvider, useOffline } from './offline/context.tsx';
import { AddPage } from './pages/AddPage.tsx';
import { CategoriesPage } from './pages/CategoriesPage.tsx';
import { CollectionPage } from './pages/CollectionPage.tsx';
import { CollectionsPage } from './pages/CollectionsPage.tsx';
import { ClipEditorPage } from './pages/ClipEditorPage.tsx';
import { DiagnosticsPage } from './pages/DiagnosticsPage.tsx';
import { InboxPage } from './pages/InboxPage.tsx';
import { LibraryPage } from './pages/LibraryPage.tsx';
import { OfflinePage } from './pages/OfflinePage.tsx';
import { PracticePage } from './pages/PracticePage.tsx';
import { QueuePage } from './pages/QueuePage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { TrashPage } from './pages/TrashPage.tsx';
import { UploadPage } from './pages/UploadPage.tsx';
import { VideoPage } from './pages/VideoPage.tsx';
import { href, useRoute, type Route } from './router.ts';

const NAV: { path: string; key: MessageKey }[] = [
  { path: '/', key: 'nav.library' },
  { path: '/new', key: 'nav.new' },
  { path: '/practice', key: 'nav.practice' },
  { path: '/add', key: 'nav.add' },
  { path: '/upload', key: 'nav.upload' },
  { path: '/offline', key: 'nav.offline' },
  { path: '/collections', key: 'nav.collections' },
  { path: '/queue', key: 'nav.queue' },
  { path: '/inbox', key: 'nav.inbox' },
  { path: '/trash', key: 'nav.trash' },
  { path: '/categories', key: 'nav.categories' },
  { path: '/settings', key: 'nav.settings' },
  { path: '/diagnostics', key: 'nav.diagnostics' },
];

const SETTINGS_KEY = 'dl.settings';

/** The last settings seen, so the app opens offline in your language (OFF-3). */
function cachedLocale(): Locale | null {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as Settings | null;
    return s?.locale ?? null;
  } catch {
    return null;
  }
}

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [noSettings, setNoSettings] = useState(false);
  const keep = (s: Settings) => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    setSettings(s);
  };
  useEffect(() => {
    api.settings().then(keep, () => setNoSettings(true));
  }, []);
  const locale: Locale = settings?.locale ?? cachedLocale() ?? 'en';
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return (
    <I18nProvider locale={locale}>
      <OfflineProvider>
        <Shell ready={!!settings || noSettings} onSettings={keep} />
      </OfflineProvider>
    </I18nProvider>
  );
}

function Shell({ ready, onSettings }: { ready: boolean; onSettings: (s: Settings) => void }) {
  const { t, locale } = useI18n();
  const route = useRoute();
  const offline = useOffline();
  const backup = useLoad(() => api.backup(), []);
  useInterval(() => void backup.reload(), 60_000);
  // The top bar's height changes with the width, the language and its notices: what sticks under it reads it.
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = header.current!;
    const observer = new ResizeObserver(() =>
      document.documentElement.style.setProperty('--header-h', `${el.offsetHeight}px`),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const switchLanguage = (lang: Locale) =>
    void api.updateSettings({ language: lang }).then(onSettings);

  return (
    <>
      <header className="app-header" ref={header}>
        <a className="brand" href={href('/')}>
          {t('app.name')}
        </a>
        <nav className="app-nav" aria-label={t('nav.menu')}>
          {NAV.map((n) => (
            <a
              key={n.path}
              href={href(n.path)}
              className={isCurrent(route, n.path) ? 'current' : ''}
              data-nav={n.path}
            >
              {t(n.key)}
            </a>
          ))}
        </nav>
        {offline.sync.running && (
          <a className="sync-pill" href={href('/offline')} data-testid="sync-indicator">
            ⟳ {t('offline.syncing', { done: offline.sync.done, total: offline.sync.total })}
          </a>
        )}
        {backup.data?.warning && !offline.offline && (
          <a className="backup-pill" href={href('/settings')} data-testid="backup-pill">
            ⚠ {t('header.backupWarning')}
          </a>
        )}
        <div className="lang-switch row" role="group" aria-label={t('settings.language')}>
          {(['en', 'es'] as const).map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={locale === l}
              onClick={() => switchLanguage(l)}
              data-testid={`lang-${l}`}
            >
              {l.toUpperCase()}
            </button>
          ))}
        </div>
      </header>
      {offline.offline && (
        <div className="offline-banner" role="status" data-testid="offline-banner">
          {t('offline.banner')}
        </div>
      )}
      <main>
        {ready ? (
          <Page route={route} onSettings={onSettings} />
        ) : (
          <p className="muted">{t('common.loading')}</p>
        )}
      </main>
    </>
  );
}

function isCurrent(route: Route, path: string): boolean {
  if (path === '/') return route.path === '/';
  return route.path === path || route.path.startsWith(`${path}/`);
}

function Page({ route, onSettings }: { route: Route; onSettings: (s: Settings) => void }) {
  const [first, second, third] = route.segments;
  switch (first) {
    case undefined:
      return <LibraryPage key="all" view="all" />;
    case 'new':
      return <LibraryPage key="new" view="new" />;
    case 'video':
      if (!second) return <LibraryPage key="all" view="all" />;
      if (third === 'clips') return <ClipEditorPage key={second} id={second} />;
      return <VideoPage key={second} id={second} practice={route.query.get('practice') === '1'} />;
    case 'practice':
      return <PracticePage />;
    case 'add':
      return <AddPage />;
    case 'upload':
      return <UploadPage />;
    case 'collections': {
      const n = Number(second);
      if (second && Number.isInteger(n) && n > 0) return <CollectionPage key={n} id={n} />;
      return <CollectionsPage />;
    }
    case 'queue':
      return <QueuePage />;
    case 'inbox':
      return <InboxPage />;
    case 'trash':
      return <TrashPage />;
    case 'categories':
      return <CategoriesPage />;
    case 'settings':
      return <SettingsPage onSettings={onSettings} />;
    case 'diagnostics':
      return <DiagnosticsPage />;
    case 'offline':
      return <OfflinePage />;
    default:
      return <NotFound />;
  }
}

function NotFound() {
  const { t } = useI18n();
  return (
    <p>
      {t('video.notFound')} <a href={href('/')}>{t('nav.library')}</a>
    </p>
  );
}
