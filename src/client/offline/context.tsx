// Offline state for the whole app (OFF-2 … OFF-5): whether the Mac answers, this device's copies, the sync, and the
// browser's install prompt.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { OfflineCopy } from '../../shared/offline.ts';
import { checkConnection, isOffline, onConnection } from './connection.ts';
import {
  askPersistent,
  deviceKeepsCopies,
  listCopies,
  offlineSupported,
  removeAllCopies,
  setDeviceKeepsCopies,
} from './store.ts';
import { offlineSync, type SyncStatus } from './sync.ts';

const SYNC_EVERY_MS = 10 * 60 * 1000;

/** Chrome's install prompt (not in the DOM types). */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
}

export interface OfflineState {
  supported: boolean;
  offline: boolean;
  deviceOn: boolean;
  copies: OfflineCopy[];
  /** IDs of videos stored on this device, for the Offline badge. */
  stored: Set<string>;
  sync: SyncStatus;
  canInstall: boolean;
  install: () => Promise<void>;
  setDeviceOn: (on: boolean) => Promise<void>;
  syncNow: () => void;
  removeAll: () => Promise<void>;
  reload: () => Promise<void>;
}

const Ctx = createContext<OfflineState | null>(null);

export function useOffline(): OfflineState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useOffline outside OfflineProvider');
  return v;
}

export function OfflineProvider({ children }: { children: ReactNode }) {
  const [offline, setOffline] = useState(isOffline());
  const [deviceOn, setDeviceOnState] = useState(deviceKeepsCopies());
  const [copies, setCopies] = useState<OfflineCopy[]>([]);
  const [sync, setSync] = useState<SyncStatus>(offlineSync.status);
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);

  const reload = useCallback(async () => {
    setCopies(await listCopies().catch(() => []));
  }, []);

  const syncNow = useCallback(() => {
    if (!deviceKeepsCopies() || isOffline()) return;
    void offlineSync.run().then(reload);
  }, [reload]);

  useEffect(() => {
    void reload();
    const offSync = offlineSync.subscribe((s) => {
      setSync(s);
      // Show each finished copy as soon as it's stored.
      if (!s.running || s.current === null) void reload();
    });
    const offConn = onConnection((o) => {
      setOffline(o);
      if (!o) syncNow();
    });
    // Each time the app opens, until the browser agrees: at the phone address the switch is on without a touch
    // (OFF-5.2). The Offline page reads the answer when the copies are read again.
    if (deviceKeepsCopies()) void askPersistent().then(reload);
    // Opening the app while connected syncs (OFF-4).
    void checkConnection().then((ok) => ok && syncNow());
    const timer = setInterval(syncNow, SYNC_EVERY_MS);
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPrompt);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => {
      offSync();
      offConn();
      clearInterval(timer);
      window.removeEventListener('beforeinstallprompt', onPrompt);
    };
  }, [reload, syncNow]);

  const value = useMemo<OfflineState>(
    () => ({
      supported: offlineSupported(),
      offline,
      deviceOn,
      copies,
      stored: new Set(copies.map((c) => c.id)),
      sync,
      canInstall: !!prompt,
      install: async () => {
        await prompt?.prompt();
        setPrompt(null);
      },
      setDeviceOn: async (on) => {
        setDeviceKeepsCopies(on);
        setDeviceOnState(on);
        if (on) {
          await askPersistent();
          syncNow();
        } else {
          await removeAllCopies();
          await reload();
        }
      },
      syncNow,
      removeAll: async () => {
        setDeviceKeepsCopies(false);
        setDeviceOnState(false);
        await removeAllCopies();
        await reload();
      },
      reload,
    }),
    [offline, deviceOn, copies, sync, prompt, syncNow, reload],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
