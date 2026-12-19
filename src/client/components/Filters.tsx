import type { CategoryGroup, Tag, VideoKind } from '../../shared/types.ts';
import { useT } from '../i18n.tsx';

export interface FilterState {
  values: number[];
  uncategorized: number[];
  tags: string[];
  kind: VideoKind | '';
}

export const EMPTY_FILTERS: FilterState = { values: [], uncategorized: [], tags: [], kind: '' };

const toggle = <T,>(list: T[], v: T) =>
  list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

/** Filter chips per group, each group's Uncategorized, tags, and kind (BRW-2, ORG-3). */
export function Filters({
  groups,
  tags,
  value,
  onChange,
}: {
  groups: CategoryGroup[];
  tags: Tag[];
  value: FilterState;
  onChange: (f: FilterState) => void;
}) {
  const t = useT();
  return (
    <div data-testid="filters">
      {groups.map((g) => (
        <div className="filter-group" key={g.id} data-testid={`filter-group-${g.id}`}>
          <h3>{g.name}</h3>
          {g.values.map((v) => (
            <button
              key={v.id}
              type="button"
              className={`chip${value.values.includes(v.id) ? ' on' : ''}`}
              aria-pressed={value.values.includes(v.id)}
              onClick={() => onChange({ ...value, values: toggle(value.values, v.id) })}
              style={{
                marginLeft: v.parentId
                  ? 14
                  : 2 /* design-allow: a child value: the chip's 2px and 12px of indent */,
              }}
            >
              {v.name} <span className="count">{v.count}</span>
            </button>
          ))}
          <button
            type="button"
            className={`chip${value.uncategorized.includes(g.id) ? ' on' : ''}`}
            aria-pressed={value.uncategorized.includes(g.id)}
            onClick={() => onChange({ ...value, uncategorized: toggle(value.uncategorized, g.id) })}
          >
            {t('library.uncategorized')} <span className="count">{g.uncategorizedCount}</span>
          </button>
        </div>
      ))}
      {tags.length > 0 && (
        <div className="filter-group">
          <h3>{t('library.tags')}</h3>
          {tags.map((tag) => (
            <button
              key={tag.id}
              type="button"
              className={`chip${value.tags.includes(tag.name) ? ' on' : ''}`}
              aria-pressed={value.tags.includes(tag.name)}
              onClick={() => onChange({ ...value, tags: toggle(value.tags, tag.name) })}
            >
              {tag.name} <span className="count">{tag.count}</span>
            </button>
          ))}
        </div>
      )}
      <div className="filter-group">
        <h3>{t('library.kind')}</h3>
        <select
          value={value.kind}
          aria-label={t('library.kind')}
          onChange={(e) => onChange({ ...value, kind: e.target.value as VideoKind | '' })}
        >
          <option value="">{t('library.kind.all')}</option>
          <option value="local">{t('library.kind.local')}</option>
          <option value="linked">{t('library.kind.linked')}</option>
        </select>
      </div>
    </div>
  );
}
