import { useState } from 'react';
import { sortOfflineCopies } from '../../shared/offline.ts';
import { useT } from '../i18n.tsx';
import { useOffline } from '../offline/context.tsx';
import { VideoCard } from './VideoCard.tsx';

/** Accent- and case-insensitive. */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Library, New and Practice while offline: the videos stored on this device (OFF-3). */
export function OfflineLibrary() {
  const t = useT();
  const { copies } = useOffline();
  const [q, setQ] = useState('');
  const words = fold(q).split(/\s+/).filter(Boolean);
  const list = sortOfflineCopies(
    copies.map((c) => ({ ...c, title: c.card.title, practicePosition: c.card.practicePosition })),
  ).filter((c) => words.every((w) => fold(c.title).includes(w)));
  return (
    <div data-testid="offline-library">
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t('offline.search')}
        aria-label={t('offline.search')}
        data-testid="offline-search"
        style={{ width: '100%', marginBottom: 12 }}
      />
      {list.length === 0 ? (
        <p className="muted">{copies.length === 0 ? t('offline.empty') : t('library.empty')}</p>
      ) : (
        <div className="grid">
          {list.map((c) => (
            <VideoCard
              key={c.id}
              video={c.card}
              selecting={false}
              selected={false}
              onToggle={() => undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}
