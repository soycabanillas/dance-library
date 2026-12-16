import { useState } from 'react';
import { parseCollectionUrl } from '../../shared/collection-url.ts';
import type { CollectionSite, CollectionSummary } from '../../shared/types.ts';
import { api } from '../api.ts';
import {
  InstagramStopBanner,
  SITE_LABEL,
  SignInPanel,
  collectionName,
  isRefreshing,
  refreshText,
} from '../components/CollectionBits.tsx';
import { useInterval, useLoad, useToast } from '../hooks.ts';
import { useI18n } from '../i18n.tsx';
import { href, navigate } from '../router.ts';

/** Your YouTube and Instagram collections (COL-2, COL-3, COL-9), sign-in (COL-1), Instagram stop (COL-10). */
export function CollectionsPage() {
  const { t, locale } = useI18n();
  const { data, reload, setData } = useLoad(() => api.collections(), []);
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, showToast] = useToast();
  const active = !!data && (data.discovering || data.collections.some(isRefreshing));
  useInterval(() => void reload(), 1500, active);
  if (!data) return <p className="muted">{t('common.loading')}</p>;
  const fmt = (iso: string) => new Date(iso).toLocaleString(locale);

  const add = async () => {
    setError(null);
    if (!parseCollectionUrl(url)) {
      setError(t('col.pasteInvalid'));
      return;
    }
    setBusy(true);
    try {
      const r = await api.addCollection(url);
      setUrl('');
      navigate(`/collections/${r.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const discover = async () => {
    await api.discoverYouTube();
    await reload();
  };

  const section = (site: CollectionSite) => {
    const list = data.collections.filter((c) => c.site === site);
    return (
      <section className="panel" data-testid={`collections-${site}`}>
        <div className="row">
          <h2 style={{ margin: 0 }}>{SITE_LABEL[site]}</h2>
          <span className="spacer" />
          {site === 'youtube' && (
            <button
              type="button"
              disabled={data.discovering}
              onClick={() => void discover()}
              data-testid="find-playlists"
            >
              {data.discovering ? t('col.finding') : t('col.findPlaylists')}
            </button>
          )}
        </div>
        {list.length === 0 ? (
          <p className="muted">{t('col.none')}</p>
        ) : (
          <ul className="collection-list">
            {list.map((c) => (
              <CollectionRow key={c.id} c={c} fmt={fmt} browser={data.signIn.browser} />
            ))}
          </ul>
        )}
      </section>
    );
  };

  return (
    <div data-testid="collections-page" className="collections-page">
      <h1>{t('col.title')}</h1>
      <p className="muted">{t('col.help')}</p>
      <InstagramStopBanner
        stop={data.instagramStop}
        browser={data.signIn.browser}
        onResumed={(m) => {
          showToast(m);
          void reload();
        }}
      />
      <SignInPanel status={data.signIn} onChange={(s) => setData({ ...data, signIn: s })} />
      <form
        className="panel"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <label className="field">
          <span>{t('col.paste')}</span>
          <div className="row">
            <input
              type="url"
              inputMode="url"
              className="grow"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…"
              data-testid="collection-url"
            />
            <button
              type="submit"
              className="primary"
              disabled={!url.trim() || busy}
              data-testid="collection-add"
            >
              {t('common.add')}
            </button>
          </div>
        </label>
        <p className="muted" style={{ margin: '6px 0 0', fontSize: '0.85rem' }}>
          {t('col.pasteHelp')}
        </p>
        {error && (
          <p className="error" data-testid="collection-add-error">
            {error}
          </p>
        )}
      </form>
      {section('youtube')}
      {section('instagram')}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function CollectionRow({
  c,
  fmt,
  browser,
}: {
  c: CollectionSummary;
  fmt: (iso: string) => string;
  browser: Parameters<typeof refreshText>[3];
}) {
  const { t } = useI18n();
  const status = refreshText(c, t, fmt, browser);
  const bad = !['ok', 'never', 'queued', 'running'].includes(c.refreshStatus);
  return (
    <li data-testid="collection-row" data-id={c.id} data-kind={c.kind}>
      <a href={href(`/collections/${c.id}`)} className="collection-link">
        <span className="collection-name">{collectionName(c, t)}</span>
        {t(`col.kind.${c.kind}`) !== collectionName(c, t) && (
          <span className="muted collection-kind">{t(`col.kind.${c.kind}`)}</span>
        )}
        {c.goneAt && (
          <span className="badge gone" title={t('col.goneHelp')} data-testid="collection-gone">
            {t('col.gone')}
          </span>
        )}
      </a>
      <span className="collection-counts">
        {c.lastRefreshedAt !== null && <span>{t('col.count', { n: c.itemCount })}</span>}
        {c.notInLibraryCount > 0 && (
          <span className="muted">{t('col.notInLibraryCount', { n: c.notInLibraryCount })}</span>
        )}
        {c.newCount > 0 && (
          <span className="badge new">{t('col.newCount', { n: c.newCount })}</span>
        )}
      </span>
      {status && (
        <span
          className={`collection-status ${bad ? 'error' : 'muted'}`}
          data-testid="refresh-status"
        >
          {status}
        </span>
      )}
    </li>
  );
}
