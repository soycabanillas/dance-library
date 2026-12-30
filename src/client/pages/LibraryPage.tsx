import { useCallback, useEffect, useRef, useState } from 'react';
import type { CategoryGroup, SortKey, Tag, VideoCard as Card } from '../../shared/types.ts';
import { api, ApiError } from '../api.ts';
import { EMPTY_FILTERS, Filters, type FilterState } from '../components/Filters.tsx';
import { OfflineLibrary } from '../components/OfflineLibrary.tsx';
import { VideoCard } from '../components/VideoCard.tsx';
import { useInterval, useReconnect, useToast, withPicturesOf } from '../hooks.ts';
import { useT } from '../i18n.tsx';
import { useOffline } from '../offline/context.tsx';

interface ViewState {
  q: string;
  sort: SortKey;
  dir: 'asc' | 'desc' | '';
  filters: FilterState;
  showFilters: boolean;
}

const PAGE = 120;

function loadState(view: string): ViewState {
  try {
    const s = sessionStorage.getItem(`library:${view}`);
    if (s) return { ...defaults(), ...(JSON.parse(s) as Partial<ViewState>) };
  } catch {
    // ignore
  }
  return defaults();
}
function defaults(): ViewState {
  return {
    q: '',
    sort: 'added',
    dir: '',
    filters: EMPTY_FILTERS,
    showFilters: window.innerWidth >= 1024,
  };
}

/** `null` for a video that was deleted for good; any other error is thrown. */
function gone(e: unknown): null {
  if (e instanceof ApiError && e.status === 404) return null;
  throw e;
}

/** Library grid (BRW-1…BRW-4), New view (ADD-8), bulk edit (ORG-7). */
export function LibraryPage({ view }: { view: 'all' | 'new' }) {
  const t = useT();
  const [state, setState] = useState<ViewState>(() => loadState(view));
  const [items, setItems] = useState<Card[]>([]);
  const [total, setTotal] = useState(0);
  const [groups, setGroups] = useState<CategoryGroup[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toast, showToast] = useToast();
  const { offline, syncNow } = useOffline();
  const [debouncedQ, setDebouncedQ] = useState(state.q);
  const seq = useRef(0);

  useEffect(() => setState(loadState(view)), [view]);
  useEffect(() => {
    sessionStorage.setItem(`library:${view}`, JSON.stringify(state));
  }, [state, view]);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQ(state.q), 200);
    return () => clearTimeout(timer);
  }, [state.q]);

  const query = useCallback(
    (offset: number) =>
      api.videos({
        view,
        q: debouncedQ,
        sort: state.sort,
        ...(state.dir ? { dir: state.dir } : {}),
        values: state.filters.values,
        uncategorized: state.filters.uncategorized,
        tags: state.filters.tags,
        ...(state.filters.kind ? { kind: state.filters.kind } : {}),
        offset,
        limit: PAGE,
      }),
    [view, debouncedQ, state.sort, state.dir, state.filters],
  );

  const reload = useCallback(async () => {
    const n = ++seq.current;
    try {
      const [page, g, tg] = await Promise.all([query(0), api.categories(), api.tags()]);
      if (n !== seq.current) return;
      setItems(page.items);
      setTotal(page.total);
      setGroups(g);
      setTags(tg.filter((x) => x.count > 0));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [query]);

  useEffect(() => {
    void reload();
  }, [reload]);
  useReconnect(() => void reload());

  // Refresh while videos are still being downloaded or shrunk (SHR-4 status).
  const busy = items.some((v) => !['ready', 'linked', 'error'].includes(v.status));
  useInterval(() => void reload(), 2500, busy);

  /** Shows the pictures made since (SHR-4.5), in all the pages loaded so far; the grid stays where it is. */
  const showNewPictures = async () => {
    const n = seq.current;
    const offsets = Array.from({ length: Math.ceil(items.length / PAGE) }, (_, i) => i * PAGE);
    try {
      const pages = await Promise.all(offsets.map(query));
      const newer = new Map<string, Card | null>(
        pages.flatMap((p) => p.items).map((v) => [v.id, v]),
      );
      // The list may have moved since it was loaded: those are asked for one by one. `null`: it's gone.
      const moved = items.filter((v) => v.picturesComing && !newer.has(v.id));
      for (const { id } of moved) newer.set(id, await api.video(id).catch(gone));
      if (n !== seq.current) return;
      setItems((cur) =>
        cur.map((v) => {
          const answer = newer.get(v.id);
          return v.picturesComing && answer !== undefined ? withPicturesOf(v, answer) : v;
        }),
      );
    } catch {
      // The next one may answer.
    }
  };
  useInterval(
    () => void showNewPictures(),
    2500,
    !offline && !busy && items.some((v) => v.picturesComing),
  );

  const loadMore = async () => {
    const page = await query(items.length);
    setItems((cur) => [...cur, ...page.items]);
    setTotal(page.total);
  };

  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || items.length >= total) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void loadMore();
    });
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length, total]);

  const set = (p: Partial<ViewState>) => setState((s) => ({ ...s, ...p }));
  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const filtersActive =
    state.filters.values.length + state.filters.uncategorized.length + state.filters.tags.length >
      0 || !!state.filters.kind;

  const bulk = async (body: Parameters<typeof api.bulk>[0]) => {
    const r = await api.bulk(body);
    showToast(t('bulk.done', { count: r.updated }));
    if (body.trash) setSelected([]);
    await reload();
  };

  const allValues = groups.flatMap((g) =>
    g.values.map((v) => ({ ...v, label: `${g.name}: ${v.path}` })),
  );

  // Offline, the library is what this device keeps (OFF-3).
  if (offline) return <OfflineLibrary />;

  return (
    <div className={`library${state.showFilters ? ' with-filters' : ''}`}>
      {state.showFilters && (
        <aside className="filters open panel">
          <div className="row" style={{ marginBottom: 8 }}>
            <strong>{t('library.filters')}</strong>
            <span className="spacer" />
            {filtersActive && (
              <button
                type="button"
                className="link"
                onClick={() => set({ filters: EMPTY_FILTERS })}
              >
                {t('library.clearFilters')}
              </button>
            )}
          </div>
          <Filters
            groups={groups}
            tags={tags}
            value={state.filters}
            onChange={(filters) => set({ filters })}
          />
        </aside>
      )}
      <section>
        <h1>{view === 'new' ? t('library.newTitle') : t('library.title')}</h1>
        <div className="toolbar" style={{ marginBottom: 10 }}>
          <input
            type="search"
            value={state.q}
            placeholder={t('library.search')}
            aria-label={t('library.search')}
            data-testid="search"
            onChange={(e) => set({ q: e.target.value })}
          />
          <button
            type="button"
            aria-pressed={state.showFilters}
            onClick={() => set({ showFilters: !state.showFilters })}
            data-testid="toggle-filters"
          >
            {t('library.filters')}
            {filtersActive ? ' •' : ''}
          </button>
          <select
            value={state.sort}
            aria-label={t('library.sort')}
            data-testid="sort"
            onChange={(e) => set({ sort: e.target.value as SortKey, dir: '' })}
          >
            <option value="added">{t('library.sort.added')}</option>
            <option value="recorded">{t('library.sort.recorded')}</option>
            <option value="title">{t('library.sort.title')}</option>
            <option value="length">{t('library.sort.length')}</option>
          </select>
          <select
            value={state.dir || (state.sort === 'title' ? 'asc' : 'desc')}
            aria-label={t('library.sort')}
            data-testid="sort-dir"
            onChange={(e) => set({ dir: e.target.value as 'asc' | 'desc' })}
          >
            <option value="desc">{t('library.dir.desc')}</option>
            <option value="asc">{t('library.dir.asc')}</option>
          </select>
          <button
            type="button"
            aria-pressed={selecting}
            data-testid="select-mode"
            onClick={() => {
              setSelecting(!selecting);
              setSelected([]);
            }}
          >
            {t('library.select')}
          </button>
          <span className="muted" data-testid="count">
            {t('library.count', { count: total })}
          </span>
        </div>
        {error && <p className="error">{t('common.error', { message: error })}</p>}
        {items.length === 0 && !error ? (
          <p className="muted">{t('library.empty')}</p>
        ) : (
          <div className="grid" data-testid="grid">
            {items.map((v) => (
              <VideoCard
                key={v.id}
                video={v}
                selecting={selecting}
                selected={selected.includes(v.id)}
                onToggle={toggle}
              />
            ))}
          </div>
        )}
        <div ref={sentinel} />
        {items.length < total && (
          <p>
            <button type="button" onClick={() => void loadMore()}>
              {t('library.loadMore')}
            </button>
          </p>
        )}
        {selecting && (
          <div className="bulk-bar" data-testid="bulk-bar">
            <strong>{t('library.selected', { count: selected.length })}</strong>
            <button type="button" onClick={() => setSelected(items.map((v) => v.id))}>
              {t('library.selectAll')}
            </button>
            <select
              aria-label={t('bulk.addCategory')}
              data-testid="bulk-add-category"
              value=""
              disabled={!selected.length}
              onChange={(e) =>
                e.target.value && void bulk({ ids: selected, addValues: [Number(e.target.value)] })
              }
            >
              <option value="">{t('bulk.addCategory')}</option>
              {allValues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <select
              aria-label={t('bulk.removeCategory')}
              value=""
              disabled={!selected.length}
              onChange={(e) =>
                e.target.value &&
                void bulk({ ids: selected, removeValues: [Number(e.target.value)] })
              }
            >
              <option value="">{t('bulk.removeCategory')}</option>
              {allValues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <BulkTags
              disabled={!selected.length}
              onAdd={(names) => void bulk({ ids: selected, addTags: names })}
              onRemove={(names) => void bulk({ ids: selected, removeTags: names })}
            />
            <button
              type="button"
              disabled={!selected.length}
              data-testid="bulk-practice"
              onClick={() => void bulk({ ids: selected, addToPractice: true })}
            >
              {t('bulk.addToPractice')}
            </button>
            <button
              type="button"
              disabled={!selected.length}
              data-testid="bulk-keep-offline"
              onClick={() => void bulk({ ids: selected, keepOffline: true }).then(syncNow)}
            >
              {t('bulk.keepOffline')}
            </button>
            <button
              type="button"
              disabled={!selected.length}
              data-testid="bulk-no-offline"
              onClick={() => void bulk({ ids: selected, keepOffline: false }).then(syncNow)}
            >
              {t('bulk.dontKeepOffline')}
            </button>
            <button
              type="button"
              className="danger"
              disabled={!selected.length}
              data-testid="bulk-delete"
              onClick={() => {
                if (window.confirm(t('bulk.confirmDelete', { count: selected.length })))
                  void bulk({ ids: selected, trash: true });
              }}
            >
              {t('bulk.delete')}
            </button>
          </div>
        )}
      </section>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function BulkTags({
  disabled,
  onAdd,
  onRemove,
}: {
  disabled: boolean;
  onAdd: (n: string[]) => void;
  onRemove: (n: string[]) => void;
}) {
  const t = useT();
  const [text, setText] = useState('');
  const names = text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return (
    <span className="row">
      <input
        value={text}
        placeholder={t('bulk.tagsPlaceholder')}
        aria-label={t('bulk.addTags')}
        data-testid="bulk-tags"
        onChange={(e) => setText(e.target.value)}
        style={{ width: 150 }}
      />
      <button
        type="button"
        disabled={disabled || !names.length}
        data-testid="bulk-add-tags"
        onClick={() => {
          onAdd(names);
          setText('');
        }}
      >
        {t('bulk.addTags')}
      </button>
      <button
        type="button"
        disabled={disabled || !names.length}
        onClick={() => {
          onRemove(names);
          setText('');
        }}
      >
        {t('bulk.removeTags')}
      </button>
    </span>
  );
}
