import { useEffect, useRef, useState } from 'react';
import { formatDuration } from '../../shared/format.ts';
import type {
  AddMode,
  CategoryGroup,
  CollectionAccount,
  CollectionDetail,
  CollectionItem,
  Prefill,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import { CategoryPicker } from '../components/CategoryPicker.tsx';
import {
  InstagramStopBanner,
  SITE_LABEL,
  collectionName,
  isRefreshing,
  refreshText,
} from '../components/CollectionBits.tsx';
import { useInterval, useLoad, useToast } from '../hooks.ts';
import { useI18n, useT } from '../i18n.tsx';
import { href, navigate } from '../router.ts';

type Filter = 'all' | 'not-in-library';

/**
 * One collection (COL-4…COL-8, COL-11): items with their status against the library, "new since last visit",
 * download or add as link (one, selection, all not in library), pre-fill, teacher links and preview.
 */
export function CollectionPage({ id }: { id: number }) {
  const { t, locale } = useI18n();
  const [detail, setDetail] = useState<CollectionDetail | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const items = useLoad(() => api.collectionItems(id, filter), [id, filter]);
  const overview = useLoad(() => api.collections(), [id]);
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [preview, setPreview] = useState<CollectionItem | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, showToast] = useToast();

  useEffect(() => {
    let live = true;
    api
      .visitCollection(id)
      .then((d) => {
        if (!live) return;
        setDetail(d);
        setPrefill(d.prefill);
        void items.reload();
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const page = items.data;
  const busyList =
    (detail !== null && isRefreshing(detail)) ||
    (page?.items.some((i) => i.status === 'queued') ?? false) ||
    page?.refreshStatus === 'queued' ||
    page?.refreshStatus === 'running';
  const reloadAll = async () => {
    const [d] = await Promise.all([api.collection(id), items.reload(), overview.reload()]);
    setDetail(d);
  };
  useInterval(() => void reloadAll(), 1500, busyList);

  if (error) return <p className="error">{error}</p>;
  if (!detail || !prefill) return <p className="muted">{t('common.loading')}</p>;
  const fmt = (iso: string) => new Date(iso).toLocaleString(locale);
  const browser = overview.data?.signIn.browser ?? 'chrome';
  const name = collectionName(detail, t);
  const status = refreshText(
    {
      ...detail,
      ...(page
        ? {
            refreshStatus: page.refreshStatus,
            refreshError: page.refreshError,
            lastRefreshedAt: page.lastRefreshedAt,
          }
        : {}),
    },
    t,
    fmt,
    browser,
  );
  const stopped = detail.site === 'instagram' ? (overview.data?.instagramStop ?? null) : null;

  const savePrefill = (next: Prefill) => {
    setPrefill(next);
    // Remember (or forget) right away when the box is or was ticked (COL-7).
    if (next.remember || prefill.remember) {
      void api.updateCollection(id, { prefill: next }).then(setDetail);
    }
  };
  const act = async (mode: AddMode, target: { itemIds: number[] } | { all: true }) => {
    setBusy(true);
    try {
      const r = await api.collectionAct(id, { mode, prefill, ...target });
      showToast(t('col.result', { ...r }));
      setSelected(new Set());
      await reloadAll();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => {
    try {
      await api.refreshCollection(id);
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    }
    await reloadAll();
  };
  const rename = async () => {
    if (renaming === null) return;
    setDetail(await api.updateCollection(id, { name: renaming.trim() || null }));
    setRenaming(null);
  };
  const remove = async () => {
    if (!window.confirm(t('col.removeConfirm'))) return;
    await api.removeCollection(id);
    navigate('/collections');
  };
  const toggle = (itemId: number) => {
    const next = new Set(selected);
    if (next.has(itemId)) next.delete(itemId);
    else next.add(itemId);
    setSelected(next);
  };
  const counts = page?.counts ?? {
    all: detail.itemCount,
    notInLibrary: detail.notInLibraryCount,
    new: 0,
  };

  return (
    <div className="collection-page" data-testid="collection-page" data-id={id}>
      <a href={href('/collections')}>← {t('col.back')}</a>
      <div className="row collection-head">
        {renaming === null ? (
          <h1 data-testid="collection-title" style={{ margin: 0 }}>
            {name}
          </h1>
        ) : (
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void rename();
            }}
          >
            <input
              value={renaming}
              onChange={(e) => setRenaming(e.target.value)}
              aria-label={t('common.name')}
              autoFocus
            />
            <button type="submit">{t('common.save')}</button>
            <button type="button" onClick={() => setRenaming(null)}>
              {t('common.cancel')}
            </button>
          </form>
        )}
        {t(`col.kind.${detail.kind}`) !== name && (
          <span className="muted">{t(`col.kind.${detail.kind}`)}</span>
        )}
        {detail.goneAt && (
          <span className="badge gone" data-testid="collection-gone">
            {t('col.gone')}
          </span>
        )}
        <span className="spacer" />
        <a href={detail.webUrl} target="_blank" rel="noopener noreferrer">
          {t('col.open', { site: SITE_LABEL[detail.site] })} ↗
        </a>
      </div>
      <div className="row toolbar">
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={busyList || stopped !== null}
          data-testid="collection-refresh"
        >
          {t('col.refresh')}
        </button>
        <span
          className={
            [
              'error',
              'partial',
              'signed-out',
              'not-allowed',
              'challenge',
              'rate-limited',
              'stopped',
            ].includes(page?.refreshStatus ?? detail.refreshStatus)
              ? 'error'
              : 'muted'
          }
          data-testid="refresh-status"
          data-status={page?.refreshStatus ?? detail.refreshStatus}
        >
          {status}
        </span>
        <span className="spacer" />
        {renaming === null && (
          <button type="button" onClick={() => setRenaming(name)}>
            {t('common.rename')}
          </button>
        )}
        <button type="button" onClick={() => void remove()} data-testid="collection-remove">
          {t('col.remove')}
        </button>
      </div>
      {detail.goneAt && (
        <p className="muted" data-testid="collection-gone-help">
          {t('col.goneHelp')}
        </p>
      )}
      <InstagramStopBanner
        stop={stopped}
        browser={browser}
        onResumed={(m) => {
          showToast(m);
          void reloadAll();
        }}
      />

      <details className="panel" open={prefill.remember || undefined} data-testid="prefill">
        <summary>{t('col.prefill.title')}</summary>
        <p className="muted" style={{ fontSize: '0.85rem' }}>
          {t('col.prefill.help')}
        </p>
        <label className="row">
          <input
            type="checkbox"
            checked={prefill.addTag}
            onChange={(e) => savePrefill({ ...prefill, addTag: e.target.checked })}
            data-testid="prefill-tag"
          />
          {t('col.prefill.addTag', { name })}
        </label>
        <PrefillValues
          valueIds={prefill.valueIds}
          onChange={(valueIds) => savePrefill({ ...prefill, valueIds })}
        />
        <label className="row">
          <input
            type="checkbox"
            checked={prefill.remember}
            onChange={(e) => savePrefill({ ...prefill, remember: e.target.checked })}
            data-testid="prefill-remember"
          />
          {t('col.prefill.remember')}
        </label>
      </details>

      <AccountsPanel collectionId={id} onChanged={showToast} />

      <div className="row toolbar">
        <div className="row" role="group">
          <button
            type="button"
            className={`chip${filter === 'all' ? ' on' : ''}`}
            aria-pressed={filter === 'all'}
            onClick={() => setFilter('all')}
            data-testid="filter-all"
          >
            {t('col.filter.all', { n: counts.all })}
          </button>
          <button
            type="button"
            className={`chip${filter === 'not-in-library' ? ' on' : ''}`}
            aria-pressed={filter === 'not-in-library'}
            onClick={() => setFilter('not-in-library')}
            data-testid="filter-not-in-library"
          >
            {t('col.filter.notInLibrary', { n: counts.notInLibrary })}
          </button>
        </div>
        {counts.new > 0 && (
          <span className="badge new" data-testid="new-count">
            {t('col.newSince', { n: counts.new })}
          </span>
        )}
        <span className="spacer" />
        <label className="row">
          <input
            type="checkbox"
            checked={selecting}
            onChange={(e) => {
              setSelecting(e.target.checked);
              setSelected(new Set());
            }}
            data-testid="select-mode"
          />
          {t('col.select')}
        </label>
      </div>
      {counts.notInLibrary > 0 && (
        <div className="row">
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void act('download', { all: true })}
            data-testid="download-all"
          >
            {t('col.downloadAll', { n: counts.notInLibrary })}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void act('link', { all: true })}
            data-testid="link-all"
          >
            {t('col.linkAll', { n: counts.notInLibrary })}
          </button>
        </div>
      )}

      {!page ? (
        <p className="muted">{t('common.loading')}</p>
      ) : page.items.length === 0 ? (
        <p className="muted" data-testid="collection-empty">
          {filter === 'all' ? t('col.empty') : t('col.emptyFilter')}
        </p>
      ) : (
        <div className="grid collection-grid">
          {page.items.map((i) => (
            <ItemCard
              key={i.id}
              item={i}
              selecting={selecting}
              selected={selected.has(i.id)}
              busy={busy}
              onToggle={toggle}
              onAct={(mode) => void act(mode, { itemIds: [i.id] })}
              onPreview={() => setPreview(i)}
            />
          ))}
        </div>
      )}

      {selecting && selected.size > 0 && (
        <div className="bulk-bar" data-testid="collection-bulk">
          <span>{t('col.selected', { n: selected.size })}</span>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void act('download', { itemIds: [...selected] })}
            data-testid="download-selected"
          >
            {t('col.downloadSelected')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void act('link', { itemIds: [...selected] })}
            data-testid="link-selected"
          >
            {t('col.linkSelected')}
          </button>
          <button type="button" onClick={() => setSelected(new Set())}>
            {t('col.clearSelection')}
          </button>
        </div>
      )}
      {selecting && selected.size === 0 && page && page.items.length > 0 && (
        <button type="button" onClick={() => setSelected(new Set(page.items.map((i) => i.id)))}>
          {t('col.selectShown')}
        </button>
      )}

      {preview && preview.preview.kind === 'embed' && (
        <div
          className="overlay"
          role="dialog"
          aria-modal="true"
          aria-label={preview.title}
          data-testid="preview-dialog"
          onClick={() => setPreview(null)}
        >
          <div className="overlay-box" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <strong className="grow">{preview.title}</strong>
              <button type="button" onClick={() => setPreview(null)} data-testid="preview-close">
                {t('common.close')}
              </button>
            </div>
            <div className="embed">
              <iframe
                src={preview.preview.url}
                title={preview.title}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                referrerPolicy="strict-origin-when-cross-origin"
                data-testid="preview-frame"
              />
            </div>
          </div>
        </div>
      )}
      {toast && (
        <div className="toast" data-testid="toast">
          {toast}
        </div>
      )}
    </div>
  );
}

function ItemCard({
  item,
  selecting,
  selected,
  busy,
  onToggle,
  onAct,
  onPreview,
}: {
  item: CollectionItem;
  selecting: boolean;
  selected: boolean;
  busy: boolean;
  onToggle: (id: number) => void;
  onAct: (mode: AddMode) => void;
  onPreview: () => void;
}) {
  const t = useT();
  const [thumbFailed, setThumbFailed] = useState(false);
  const thumb = (
    <>
      {!thumbFailed ? (
        <img src={item.thumbUrl} alt="" loading="lazy" onError={() => setThumbFailed(true)} />
      ) : (
        <div className="placeholder">{t('col.preview')}</div>
      )}
      <div className="badges">
        <span className={`badge status-${item.status}`} data-testid="item-status">
          {t(`col.status.${item.status}`)}
        </span>
        {item.isNew && (
          <span className="badge new" data-testid="item-new">
            {t('col.badge.new')}
          </span>
        )}
        {item.part !== null && item.partCount !== null && (
          <span className="badge" title={t('col.part', { part: item.part, count: item.partCount })}>
            {item.part}/{item.partCount}
          </span>
        )}
      </div>
      {item.durationMs !== null && (
        <span className="duration">{formatDuration(item.durationMs)}</span>
      )}
    </>
  );
  return (
    <div
      className={`card coll-item${selected ? ' selected' : ''}`}
      data-testid="collection-item"
      data-key={item.key}
      data-status={item.status}
    >
      {selecting && (
        <input
          className="select-box"
          type="checkbox"
          checked={selected}
          aria-label={item.title}
          onChange={() => onToggle(item.id)}
        />
      )}
      {item.preview.kind === 'embed' ? (
        <button
          type="button"
          className="thumb"
          onClick={onPreview}
          aria-label={`${t('col.preview')}: ${item.title}`}
          data-testid="item-preview"
        >
          {thumb}
        </button>
      ) : (
        <a
          className="thumb"
          href={item.preview.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${t('col.openPost')}: ${item.title}`}
          data-testid="item-open"
        >
          {thumb}
        </a>
      )}
      <div className="meta">
        <span className="title" title={item.title}>
          {item.title}
        </span>
      </div>
      {item.author && <div className="muted item-author">{item.author}</div>}
      {item.error && (
        <div className="error item-error" title={item.error}>
          {item.error}
        </div>
      )}
      <div className="item-actions">
        {(item.status === 'not-in-library' || item.status === 'linked') && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAct('download')}
            data-testid="item-download"
          >
            {t('col.download')}
          </button>
        )}
        {item.status === 'not-in-library' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAct('link')}
            data-testid="item-link"
          >
            {t('col.addLink')}
          </button>
        )}
        {item.videoId && (
          <a href={href(`/video/${item.videoId}`)} data-testid="item-video">
            {t('nav.library')} →
          </a>
        )}
      </div>
    </div>
  );
}

/** Category values to pre-fill (COL-7), behind a toggle so the page stays short on a phone. */
function PrefillValues({
  valueIds,
  onChange,
}: {
  valueIds: number[];
  onChange: (ids: number[]) => void;
}) {
  const groups = useLoad(() => api.categories(), []);
  if (!groups.data) return null;
  return <CategoryPicker groups={groups.data} selected={valueIds} onChange={onChange} />;
}

/** Accounts of the collection and their teacher links (COL-8). */
function AccountsPanel({
  collectionId,
  onChanged,
}: {
  collectionId: number;
  onChanged: (m: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const accounts = useLoad(
    () => (open ? api.collectionAccounts(collectionId) : Promise.resolve(null)),
    [collectionId, open],
  );
  const groups = useLoad(() => (open ? api.categories() : Promise.resolve(null)), [open]);
  const teacherGroup: CategoryGroup | undefined = groups.data?.find((g) => g.key === 'teacher');
  return (
    <details
      className="panel"
      data-testid="accounts-panel"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{t('col.accounts.title')}</summary>
      <p className="muted" style={{ fontSize: '0.85rem' }}>
        {t('col.accounts.help')}
      </p>
      {accounts.data && accounts.data.length === 0 && (
        <p className="muted">{t('col.accounts.none')}</p>
      )}
      <ul className="list">
        {accounts.data?.map((a) => (
          <AccountRow
            key={a.accountKey}
            account={a}
            teachers={teacherGroup}
            onDone={(m) => {
              onChanged(m);
              void accounts.reload();
              void groups.reload();
            }}
          />
        ))}
      </ul>
    </details>
  );
}

function AccountRow({
  account,
  teachers,
  onDone,
}: {
  account: CollectionAccount;
  teachers: CategoryGroup | undefined;
  onDone: (message: string) => void;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [valueId, setValueId] = useState<number | null>(null);
  const [newName, setNewName] = useState('');
  const [applyExisting, setApplyExisting] = useState(true);
  const [matching, setMatching] = useState<number | null>(null);
  const loaded = useRef(false);
  useEffect(() => {
    if (!editing || loaded.current) return;
    loaded.current = true;
    void api
      .accountMatching(account.accountKey, account.site, account.name)
      .then((r) => setMatching(r.count));
  }, [editing, account]);

  const save = async () => {
    const r = await api.linkAccount({
      accountKey: account.accountKey,
      site: account.site,
      accountName: account.name,
      ...(valueId !== null ? { valueId } : { newTeacher: newName.trim() }),
      applyExisting: applyExisting && (matching ?? 0) > 0,
    });
    setEditing(false);
    onDone(t('col.accounts.done', { n: r.applied }));
  };

  return (
    <li data-testid="account-row" data-key={account.accountKey}>
      <span className="grow">
        <strong>{account.name}</strong>{' '}
        <span className="muted">{t('col.accounts.here', { n: account.itemCount })}</span>
        {account.link && (
          <div data-testid="account-teacher">
            {t('col.accounts.linked', { teacher: account.link.valuePath })}
          </div>
        )}
        {editing && (
          <div className="account-form">
            <label className="field">
              <span>{t('col.accounts.choose')}</span>
              <select
                value={valueId ?? ''}
                onChange={(e) => setValueId(e.target.value ? Number(e.target.value) : null)}
                data-testid="account-teacher-select"
              >
                <option value="">{t('col.accounts.chooseNone')}</option>
                {teachers?.values.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
            {valueId === null && (
              <label className="field">
                <span>{t('col.accounts.newTeacher')}</span>
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  data-testid="account-teacher-name"
                />
              </label>
            )}
            {matching !== null && matching > 0 && (
              <label className="row">
                <input
                  type="checkbox"
                  checked={applyExisting}
                  onChange={(e) => setApplyExisting(e.target.checked)}
                  data-testid="account-apply-existing"
                />
                {t('col.accounts.applyExisting', { n: matching })}
              </label>
            )}
            <div className="row">
              <button
                type="button"
                className="primary"
                disabled={valueId === null && !newName.trim()}
                onClick={() => void save()}
                data-testid="account-save"
              >
                {t('common.save')}
              </button>
              <button type="button" onClick={() => setEditing(false)}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        )}
      </span>
      {!editing &&
        (account.link ? (
          <button
            type="button"
            onClick={() =>
              void api.unlinkAccount(account.accountKey).then(() => onDone(t('common.saved')))
            }
            data-testid="account-unlink"
          >
            {t('col.accounts.unlink')}
          </button>
        ) : (
          <button type="button" onClick={() => setEditing(true)} data-testid="account-link">
            {t('col.accounts.link')}
          </button>
        ))}
    </li>
  );
}
