// Remove on the Offline page (OFF-5.4 … OFF-5.7, OFF-5.10).
import { keptReason, type OfflineCopy } from '../../shared/offline.ts';
import { api, ApiError } from '../api.ts';
import { removeCopy } from './store.ts';

/**
 * Turns Keep offline off on the Mac, then deletes this device's copy unless the Mac still has devices keep the video
 * (the practice list). The Mac's answer at this moment decides, not the reason the copy stored: that one is as old
 * as the last sync. A video the Mac doesn't know has no mark to turn off, and its copy goes. A Mac that doesn't
 * answer, or fails, leaves the copy where it is. Returns whether the copy was deleted.
 */
export async function removeFromDevice(copy: OfflineCopy): Promise<boolean> {
  try {
    await api.setKeepOffline(copy.id, false);
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
  }
  const list = await api.offline();
  // A Mac before 1.7.0 doesn't say which videos it knows: the stored reason decides, as it did then.
  const stays = list.unwanted ? keptReason(list, copy.id) !== null : copy.reason !== 'marked';
  if (!stays) await removeCopy(copy);
  return !stays;
}
