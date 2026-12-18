import { useState } from 'react';
import type { CategoryGroup, CategoryValue } from '../../shared/types.ts';
import { api } from '../api.ts';
import { useLoad, useToast } from '../hooks.ts';
import { useT } from '../i18n.tsx';

/** Manage category groups and values (ORG-2, ORG-3) and tags (ORG-4). */
export function CategoriesPage() {
  const t = useT();
  const cats = useLoad(() => api.categories(), []);
  const tags = useLoad(() => api.tags(), []);
  const [toast, showToast] = useToast();
  const [newGroup, setNewGroup] = useState('');
  const [selectedTags, setSelectedTags] = useState<number[]>([]);

  const run = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    }
    await Promise.all([cats.reload(), tags.reload()]);
  };

  if (!cats.data || !tags.data) return <p className="muted">{t('common.loading')}</p>;
  const groups = cats.data;
  const moveGroup = (i: number, d: number) => {
    const ids = groups.map((g) => g.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    void run(api.reorderGroups(ids));
  };

  return (
    <div data-testid="categories-page" style={{ maxWidth: 900 }}>
      <h1>{t('cats.title')}</h1>
      {groups.map((g, i) => (
        <GroupPanel
          key={g.id}
          group={g}
          first={i === 0}
          last={i === groups.length - 1}
          onMove={(d) => moveGroup(i, d)}
          run={run}
        />
      ))}
      <div className="row panel">
        <input
          value={newGroup}
          onChange={(e) => setNewGroup(e.target.value)}
          placeholder={t('cats.groupName')}
          data-testid="new-group-name"
        />
        <button
          type="button"
          disabled={!newGroup.trim()}
          data-testid="add-group"
          onClick={() => {
            void run(api.createGroup(newGroup.trim()));
            setNewGroup('');
          }}
        >
          {t('cats.addGroup')}
        </button>
      </div>

      <h1 style={{ marginTop: 24 }}>{t('tags.title')}</h1>
      <div className="panel" data-testid="tags-panel">
        {tags.data.length === 0 ? (
          <p className="muted">{t('tags.empty')}</p>
        ) : (
          <>
            <div className="row" style={{ marginBottom: 8 }}>
              <button
                type="button"
                disabled={selectedTags.length < 1}
                onClick={() => {
                  const into = window.prompt(t('tags.mergePrompt'));
                  if (into?.trim()) {
                    void run(api.mergeTags(selectedTags, into.trim()));
                    setSelectedTags([]);
                  }
                }}
              >
                {t('tags.mergeSelected')}
              </button>
            </div>
            <ul className="list">
              {tags.data.map((tag) => (
                <li key={tag.id} data-testid="tag-row">
                  <input
                    type="checkbox"
                    checked={selectedTags.includes(tag.id)}
                    onChange={(e) =>
                      setSelectedTags((s) =>
                        e.target.checked ? [...s, tag.id] : s.filter((x) => x !== tag.id),
                      )
                    }
                    aria-label={tag.name}
                  />
                  <span className="grow">{tag.name}</span>
                  <span className="muted">{t('cats.videos', { count: tag.count })}</span>
                  <button
                    type="button"
                    onClick={() => {
                      const name = window.prompt(
                        t('tags.renamePrompt', { name: tag.name }),
                        tag.name,
                      );
                      if (name?.trim() && name.trim() !== tag.name)
                        void run(api.renameTag(tag.id, name.trim()));
                    }}
                  >
                    {t('common.rename')}
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={() =>
                      window.confirm(t('common.confirm')) && void run(api.deleteTag(tag.id))
                    }
                  >
                    {t('common.delete')}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function GroupPanel({
  group,
  first,
  last,
  onMove,
  run,
}: {
  group: CategoryGroup;
  first: boolean;
  last: boolean;
  onMove: (d: number) => void;
  run: (p: Promise<unknown>) => Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState('');
  const [parent, setParent] = useState<number | null>(null);
  const siblings = (v: CategoryValue) => group.values.filter((x) => x.parentId === v.parentId);
  const moveValue = (v: CategoryValue, d: number) => {
    const list = siblings(v).map((x) => x.id);
    const i = list.indexOf(v.id);
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    void run(api.reorderValues(list));
  };
  const depth = (v: CategoryValue) => v.path.split(' › ').length - 1;

  return (
    <div className="panel" data-testid="group" data-group={group.name}>
      <div className="row">
        <h2 style={{ margin: 0 }}>{group.name}</h2>
        <span className="spacer" />
        <button
          type="button"
          onClick={() => onMove(-1)}
          disabled={first}
          aria-label={t('common.up')}
        >
          ↑
        </button>
        <button
          type="button"
          onClick={() => onMove(1)}
          disabled={last}
          aria-label={t('common.down')}
        >
          ↓
        </button>
        <button
          type="button"
          onClick={() => {
            const n = window.prompt(t('cats.groupName'), group.name);
            if (n?.trim()) void run(api.renameGroup(group.id, n.trim()));
          }}
        >
          {t('common.rename')}
        </button>
        <button
          type="button"
          className="danger"
          onClick={() =>
            window.confirm(t('cats.deleteGroupConfirm', { name: group.name })) &&
            void run(api.deleteGroup(group.id))
          }
        >
          {t('common.delete')}
        </button>
      </div>
      <ul className="list">
        {group.values.map((v) => (
          <li key={v.id} data-testid="value-row" data-value={v.path}>
            <span
              className="grow"
              style={{
                paddingLeft:
                  depth(v) * 18 /* design-allow: 18px of indent for each level of the tree */,
              }}
            >
              {v.name}
            </span>
            <span className="muted">{t('cats.videos', { count: v.count })}</span>
            <button type="button" onClick={() => moveValue(v, -1)} aria-label={t('common.up')}>
              ↑
            </button>
            <button type="button" onClick={() => moveValue(v, 1)} aria-label={t('common.down')}>
              ↓
            </button>
            <button
              type="button"
              onClick={() => {
                const n = window.prompt(t('cats.valueName'), v.name);
                if (n?.trim()) void run(api.updateValue(v.id, { name: n.trim() }));
              }}
            >
              {t('common.rename')}
            </button>
            <select
              aria-label={t('cats.mergeInto')}
              value=""
              onChange={(e) => {
                const into = Number(e.target.value);
                if (into && window.confirm(t('common.confirm')))
                  void run(api.mergeValue(v.id, into));
              }}
            >
              <option value="">{t('cats.mergeInto')}</option>
              {group.values
                .filter((x) => x.id !== v.id)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.path}
                  </option>
                ))}
            </select>
            <button
              type="button"
              className="danger"
              onClick={() =>
                window.confirm(t('cats.deleteValueConfirm', { name: v.name })) &&
                void run(api.deleteValue(v.id))
              }
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <div className="row" style={{ marginTop: 8 }}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('cats.valueName')}
          data-testid="new-value-name"
        />
        <select
          value={parent ?? ''}
          onChange={(e) => setParent(e.target.value ? Number(e.target.value) : null)}
          aria-label={t('cats.parent')}
        >
          <option value="">{t('cats.noParent')}</option>
          {group.values.map((x) => (
            <option key={x.id} value={x.id}>
              {x.path}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!name.trim()}
          data-testid="add-value"
          onClick={() => {
            void run(api.createValue(group.id, name.trim(), parent));
            setName('');
          }}
        >
          {t('cats.addValue')}
        </button>
      </div>
    </div>
  );
}
