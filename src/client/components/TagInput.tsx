import { useEffect, useState } from 'react';
import type { Tag } from '../../shared/types.ts';
import { api } from '../api.ts';
import { useT } from '../i18n.tsx';

/** Tags with suggestions as you type (ORG-5). */
export function TagInput({
  tags,
  onChange,
}: {
  tags: string[];
  onChange: (tags: string[]) => void;
}) {
  const t = useT();
  const [text, setText] = useState('');
  const [suggestions, setSuggestions] = useState<Tag[]>([]);

  useEffect(() => {
    if (!text.trim()) {
      setSuggestions([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      api
        .suggestTags(text)
        .then(
          (s) =>
            alive &&
            setSuggestions(
              s.filter((x) => !tags.some((y) => y.toLowerCase() === x.name.toLowerCase())),
            ),
        )
        .catch(() => undefined);
    }, 120);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [text, tags]);

  const add = (name: string) => {
    const clean = name.trim();
    if (clean && !tags.some((x) => x.toLowerCase() === clean.toLowerCase()))
      onChange([...tags, clean]);
    setText('');
    setSuggestions([]);
  };

  return (
    <div className="tag-input" data-testid="tag-input">
      <div className="row" style={{ marginBottom: 6 }}>
        {tags.map((tag) => (
          <span key={tag} className="chip on">
            {tag}
            <button
              type="button"
              className="link"
              aria-label={`${t('common.remove')} ${tag}`}
              onClick={() => onChange(tags.filter((x) => x !== tag))}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <input
        value={text}
        placeholder={t('video.tagsPlaceholder')}
        aria-label={t('video.tags')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            add(text);
          }
        }}
      />
      {suggestions.length > 0 && (
        <div className="suggestions" data-testid="tag-suggestions">
          {suggestions.map((s) => (
            <button key={s.id} type="button" onClick={() => add(s.name)}>
              {s.name} <span className="muted">({s.count})</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
