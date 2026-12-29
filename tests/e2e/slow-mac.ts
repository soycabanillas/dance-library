// A Mac that answers slowly, or whose app isn't running: a small proxy in front of the test server. Playwright's
// `page.route` never sees the requests a service worker makes, so the tests of slow answers, of a download under way
// and of a stopped app open the app through this.
import { createServer, request as ask } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface SlowMac {
  /** Where the app opens: another port of this Mac, so the browser starts there with nothing stored. */
  url: string;
  /** From now on, requests whose path matches wait until the returned function is called. */
  hold(path: RegExp): () => void;
  /** The same, but the first half of the answer is sent at once. */
  holdHalfway(path: RegExp): () => void;
  /** The Mac's app stops: every answer is the empty 502 page of the phone address (`tailscale serve`). */
  stopApp(): void;
  close(): Promise<void>;
}

export async function slowMac(mac: string): Promise<SlowMac> {
  const holds = new Set<{ path: RegExp; halfway: boolean; released: Promise<void> }>();
  const add = (path: RegExp, halfway: boolean) => {
    let release = () => {};
    const hold = { path, halfway, released: new Promise<void>((r) => (release = r)) };
    holds.add(hold);
    return () => {
      holds.delete(hold);
      release();
    };
  };
  let stopped = false;
  const server = createServer((req, res) => {
    if (stopped) return void res.writeHead(502).end();
    const url = new URL(req.url!, mac);
    const hold = [...holds].find((h) => h.path.test(url.pathname));
    const pass = async () => {
      if (hold && !hold.halfway) await hold.released;
      const headers = { ...req.headers, host: url.host };
      const forward = ask(url, { method: req.method, headers }, (answer) => {
        res.writeHead(answer.statusCode!, answer.headers);
        if (!hold?.halfway) return void answer.pipe(res);
        const chunks: Buffer[] = [];
        answer.on('data', (c: Buffer) => chunks.push(c));
        answer.on('end', () => {
          const body = Buffer.concat(chunks);
          const half = Math.floor(body.length / 2);
          res.write(body.subarray(0, half));
          void hold.released.then(() => res.end(body.subarray(half)));
        });
      });
      forward.on('error', () => res.destroy());
      req.pipe(forward);
    };
    void pass();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    hold: (path) => add(path, false),
    holdHalfway: (path) => add(path, true),
    stopApp: () => void (stopped = true),
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
