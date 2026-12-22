// `node scripts/started-by.ts <pid>`: prints that process and the ones above it. `npm run verify` records them in
// DL_STARTED_BY before its first check, so its browser tests, which come last, know when the session that started it
// ended meanwhile (scripts/e2e.ts).
import { ancestors } from './lib/browser-lock.ts';

const pid = Number(process.argv[2]);
if (!Number.isInteger(pid)) throw new Error('Usage: node scripts/started-by.ts <pid>');
console.log([pid, ...(ancestors(pid) ?? [])].join(' '));
