// App trash rules (CLP-4, BAK-6). Pure.

export const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function daysLeft(trashedAt: string, now: Date): number {
  const age = now.getTime() - new Date(trashedAt).getTime();
  return Math.max(0, TRASH_DAYS - Math.floor(age / DAY_MS));
}

export function isExpired(trashedAt: string, now: Date): boolean {
  return now.getTime() - new Date(trashedAt).getTime() >= TRASH_DAYS * DAY_MS;
}
