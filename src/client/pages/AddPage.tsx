import { useState } from 'react';
import type { AddMode, AddResultItem } from '../../shared/types.ts';
import { api } from '../api.ts';
import { useT } from '../i18n.tsx';
import { href } from '../router.ts';

/** Paste links: download or link only (ADD-1, ADD-2, LNK-1). */
export function AddPage() {
  const t = useT();
  const [text, setText] = useState('');
  const [mode, setMode] = useState<AddMode>('download');
  const [results, setResults] = useState<AddResultItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.add(text, mode);
      setResults(r.results);
      setText('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="add-page" style={{ maxWidth: 800 }}>
      <h1>{t('add.title')}</h1>
      <p className="muted">{t('add.help')}</p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={t('add.placeholder')}
        aria-label={t('add.title')}
        data-testid="add-links"
        rows={6}
      />
      <fieldset className="panel" style={{ marginTop: 10 }}>
        <legend>{t('add.mode')}</legend>
        <label className="row">
          <input
            type="radio"
            name="mode"
            checked={mode === 'download'}
            onChange={() => setMode('download')}
            data-testid="mode-download"
          />
          {t('add.mode.download')}
        </label>
        <label className="row">
          <input
            type="radio"
            name="mode"
            checked={mode === 'link'}
            onChange={() => setMode('link')}
            data-testid="mode-link"
          />
          {t('add.mode.link')}
        </label>
      </fieldset>
      <button
        type="button"
        className="primary"
        disabled={!text.trim() || busy}
        onClick={() => void submit()}
        data-testid="add-submit"
      >
        {t('add.submit')}
      </button>
      {error && <p className="error">{error}</p>}
      {results && (
        <ul className="list panel" style={{ marginTop: 12 }} data-testid="add-results">
          {results.map((r, i) => (
            <li key={i} data-status={r.status}>
              <code className="grow">{r.input}</code>
              {r.status === 'queued' && <span className="ok">{t('add.result.queued')}</span>}
              {r.status === 'invalid' && <span className="error">{t('add.result.invalid')}</span>}
              {r.status === 'duplicate' &&
                (r.videoId ? (
                  <a href={href(`/video/${r.videoId}`)}>
                    {t('add.result.duplicate', { title: r.title ?? '' })}
                  </a>
                ) : (
                  <span className="muted">{t('add.result.duplicate', { title: '' })}</span>
                ))}
            </li>
          ))}
        </ul>
      )}
      <p className="muted" style={{ marginTop: 16 }}>
        {t('add.phoneHelp')} <a href={href('/inbox')}>{t('nav.inbox')}</a>
      </p>
    </div>
  );
}
