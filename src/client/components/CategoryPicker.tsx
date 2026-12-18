import type { CategoryGroup } from '../../shared/types.ts';

/** Several values per group, nested values indented (ORG-2). */
export function CategoryPicker({
  groups,
  selected,
  onChange,
}: {
  groups: CategoryGroup[];
  selected: number[];
  onChange: (ids: number[]) => void;
}) {
  return (
    <div className="cat-picker" data-testid="category-picker">
      {groups.map((g) => (
        <div className="group" key={g.id}>
          <div className="muted" style={{ fontSize: '0.85rem' }}>
            {g.name}
          </div>
          {g.values.map((v) => {
            const on = selected.includes(v.id);
            return (
              <button
                key={v.id}
                type="button"
                className={`chip${on ? ' on' : ''}`}
                aria-pressed={on}
                style={{
                  marginLeft: v.parentId
                    ? 14
                    : 2 /* design-allow: a child value: the chip's 2px and 12px of indent */,
                }}
                onClick={() =>
                  onChange(on ? selected.filter((x) => x !== v.id) : [...selected, v.id])
                }
              >
                {v.name}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
