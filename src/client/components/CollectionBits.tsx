// Small pieces shared by the Collections pages and the Queue page (COL-1, COL-9, COL-10).
import { useState } from 'react';
import type { Translate } from '../../shared/i18n/index.ts';
import type {
  CollectionSite,
  CollectionSummary,
  InstagramStop,
  SignInBrowser,
  SignInStatus,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import { useI18n } from '../i18n.tsx';

export const BROWSER_LABEL: Record<SignInBrowser, string> = {
  chrome: 'Chrome',
  brave: 'Brave',
  edge: 'Edge',
  chromium: 'Chromium',
  vivaldi: 'Vivaldi',
  firefox: 'Firefox',
  safari: 'Safari',
};

export const SITE_LABEL: Record<CollectionSite, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
};

const DEFAULT_NAMES: Partial<Record<CollectionSummary['kind'], string>> = {
  liked: 'Liked videos',
  watchlater: 'Watch later',
  saved: 'Saved',
};

/** Liked videos, Watch later and Saved are shown in your language unless you renamed them. */
export function collectionName(c: Pick<CollectionSummary, 'kind' | 'name'>, t: Translate): string {
  if (DEFAULT_NAMES[c.kind] === c.name) return t(`col.kind.${c.kind}` as 'col.kind.liked');
  return c.name;
}

/** Refresh status line (COL-9) in the user's language; null when there is nothing to say. */
export function refreshText(
  c: Pick<CollectionSummary, 'site' | 'refreshStatus' | 'refreshError' | 'lastRefreshedAt'>,
  t: Translate,
  fmt: (iso: string) => string,
  browser: SignInBrowser,
): string {
  const error = c.refreshError ?? '';
  switch (c.refreshStatus) {
    case 'ok':
      return c.lastRefreshedAt ? t('col.refresh.ok', { when: fmt(c.lastRefreshedAt) }) : '';
    case 'signed-out':
      return t('col.refresh.signed-out', {
        site: SITE_LABEL[c.site],
        browser: BROWSER_LABEL[browser],
      });
    case 'not-allowed':
      return t('col.refresh.not-allowed', { browser: BROWSER_LABEL[browser] });
    case 'partial':
      return t('col.refresh.partial', { error });
    case 'error':
      return t('col.refresh.error', { error });
    default:
      return t(`col.refresh.${c.refreshStatus}`);
  }
}

export const isRefreshing = (c: Pick<CollectionSummary, 'refreshStatus'>) =>
  c.refreshStatus === 'queued' || c.refreshStatus === 'running';

/** Banner shown while Instagram work is stopped (COL-10), with Resume. */
export function InstagramStopBanner({
  stop,
  browser,
  onResumed,
}: {
  stop: InstagramStop | null;
  browser: SignInBrowser;
  onResumed: (message: string) => void;
}) {
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  if (!stop) return null;
  const resume = async () => {
    setBusy(true);
    try {
      const r = await api.resumeInstagram();
      onResumed(t('ig.resumed', { n: r.resumed }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="warning ig-stop" role="alert" data-testid="ig-stop" data-kind={stop.kind}>
      <strong>{t('ig.stop.title')}</strong>
      <p>{t(`ig.stop.${stop.kind}`, { browser: BROWSER_LABEL[browser] })}</p>
      <p className="muted">
        {t('ig.stop.since', { when: new Date(stop.at).toLocaleString(locale) })}
      </p>
      <p className="muted">
        <code>{stop.message}</code>
      </p>
      <button
        type="button"
        className="primary"
        disabled={busy}
        onClick={() => void resume()}
        data-testid="ig-resume"
      >
        {t('ig.resume')}
      </button>
    </div>
  );
}

/** Which browser sign-in is used and its state per site (COL-1). */
export function SignInPanel({
  status,
  onChange,
}: {
  status: SignInStatus;
  onChange: (s: SignInStatus) => void;
}) {
  const { t, locale } = useI18n();
  return (
    <div className="panel signin" data-testid="signin-panel">
      <h2 style={{ marginTop: 0 }}>{t('col.signin.title')}</h2>
      <p className="muted">
        {t('col.signin.help', { browser: BROWSER_LABEL[status.browser], profile: status.profile })}
      </p>
      <div className="row">
        {(['youtube', 'instagram'] as const).map((site) => (
          <span
            key={site}
            className={`chip signin-${status.sites[site]}`}
            data-testid={`signin-${site}`}
            data-state={status.sites[site]}
          >
            {SITE_LABEL[site]}: {t(`col.signin.${status.sites[site]}`)}
          </span>
        ))}
        <span className="spacer" />
        {status.inMemory && status.forgetAt && (
          <span className="muted">
            {t('col.signin.inMemory', {
              when: new Date(status.forgetAt).toLocaleTimeString(locale, {
                hour: '2-digit',
                minute: '2-digit',
              }),
            })}
          </span>
        )}
        <button
          type="button"
          onClick={() => void api.forgetSignIn().then(onChange)}
          data-testid="signin-forget"
        >
          {t('col.signin.forget')}
        </button>
      </div>
    </div>
  );
}
