// `npm run dev`: API server on :4748 with the gitignored ./dev-library, plus Vite on :5173 (proxying /api and /media).
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const env = { ...process.env, NODE_ENV: 'development', DL_PORT: '4748' };
const children = [
  spawn(process.execPath, ['--watch-path=src', 'src/server/main.ts'], {
    cwd: root,
    env,
    stdio: 'inherit',
  }),
  spawn(join(root, 'node_modules/.bin/vite'), [], { cwd: root, env, stdio: 'inherit' }),
];
console.log('Dance Library dev: open http://127.0.0.1:5173');
const stop = () => {
  for (const c of children) c.kill('SIGTERM');
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
