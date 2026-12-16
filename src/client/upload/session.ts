// The page's one upload queue (PHN-2). It lives outside the Upload page, so uploads go on while you look at other
// pages of the app. While it works it keeps the screen on (Screen Wake Lock, where supported), and a reconnect or the
// page becoming visible again retries at once instead of waiting for the next backoff step.
import { uploadTransport } from '../api.ts';
import { UploadQueue } from './queue.ts';

let queue: UploadQueue | null = null;
let lock: WakeLockSentinel | null = null;
let locking = false;

async function syncWakeLock(q: UploadQueue): Promise<void> {
  const want = q.busy() && document.visibilityState === 'visible';
  if (want && !lock && !locking && 'wakeLock' in navigator) {
    locking = true;
    try {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => {
        lock = null;
      });
    } catch {
      lock = null; // Not allowed (low battery, no user gesture yet): the page still works.
    } finally {
      locking = false;
    }
  } else if (!want && lock) {
    const l = lock;
    lock = null;
    await l.release().catch(() => undefined);
  }
}

export function uploadQueue(): UploadQueue {
  if (queue) return queue;
  const q = new UploadQueue(uploadTransport);
  queue = q;
  window.addEventListener('online', () => q.nudge());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') q.nudge();
    void syncWakeLock(q);
  });
  window.addEventListener('beforeunload', (ev) => {
    if (q.busy()) ev.preventDefault();
  });
  q.subscribe(() => void syncWakeLock(q));
  return q;
}
