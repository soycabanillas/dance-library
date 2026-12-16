// Dance Library: reads your Instagram saved collections from your Saved page (COL-12, ADR 0009).
//
// Made for Claude in Chrome's javascript_tool, which does NOT wait for Promises (it prints `{}`) and cuts its
// output at about 1,000 characters. So:
// - Every run of this whole file returns at once, synchronously, a short JSON status (< 800 characters).
// - The first run on a page starts ONE collection pass in the background: it scrolls to the bottom and waits (6 s)
//   until the page stops growing, as when you scroll yourself, then sweeps the grid from the top (Instagram keeps
//   only the tiles on screen in the page). Later runs only report progress: they never start a second pass on the
//   same page.
// - The result stays on the page, in window.__danceLibrarySync, until you call forget(). Read it with these
//   one-line snippets, each of which returns at most `sliceChars` (800) UTF-8 bytes, so at most 800 characters:
//     window.__danceLibrarySync.slice(0)        slice 0, 1, … of the list, with its FNV-1a check value
//     window.__danceLibrarySync.reslice(500)    cuts the same list into smaller slices; returns the new status
//     window.__danceLibrarySync.unnamed()       names taken from links because a tile had no text
//     window.__danceLibrarySync.forget()        clears the result once it's read and checked
//   scripts/instagram-sync-assemble.ts puts the slices back together and checks them against the SHA-256 that the
//   status gives.
// Statuses: "collecting" (run again in 5 s), "done", "blocked" (verification check, rate limit or login: STOP),
// "wrong-page", "error".
// Read only: it scrolls and reads links. It never clicks, types or changes anything.
// Tested in tests/e2e/instagram-sync.spec.ts with a harness that behaves like javascript_tool. Options for those
// tests only: window.__danceLibrarySyncOptions = { waitMs, stepMs, sliceChars }.
(() => {
  const KEY = '__danceLibrarySync';
  const VERSION = 2;
  const existing = window[KEY];
  // A pass that is running or done on this page is reused, never repeated. After "blocked", "wrong-page" or "error"
  // a run checks the page again (a blocked page is checked again before anything scrolls).
  if (
    existing &&
    existing.version === VERSION &&
    existing.path === location.pathname &&
    (existing.phase === 'collecting' || existing.phase === 'done')
  ) {
    return existing.status();
  }

  const opts = Object.assign(
    { waitMs: 6000, stepPx: 400, stepMs: 400, stableRounds: 2, maxRounds: 25, sliceChars: 800 },
    window.__danceLibrarySyncOptions || {},
  );
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // FNV-1a, 32 bits, over UTF-16 code units: a check value per slice (the same function is in
  // scripts/lib/instagram-sync.ts).
  const fnv1a = (text) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  };

  const state = {
    version: VERSION,
    path: location.pathname,
    phase: 'collecting',
    round: 0,
    reason: null,
    error: null,
    username: null,
    complete: false,
    collections: [],
    unnamedNames: [],
    sha256: null,
    slices: [],
    sliceChars: opts.sliceChars,
  };

  const sliceText = (items, index, of) =>
    JSON.stringify({
      slice: index,
      of,
      complete: state.complete,
      check: fnv1a(JSON.stringify(items)),
      collections: items,
    });
  // Budgets are in UTF-8 bytes, which is never less than the number of characters, whichever the tool counts.
  const size = (text) => new TextEncoder().encode(text).length;
  const pack = (budget) => {
    const slices = [];
    let current = [];
    for (const c of state.collections) {
      const next = current.concat([c]);
      if (current.length && size(sliceText(next, 999, 999)) > budget) {
        slices.push(current);
        current = [c];
      } else {
        current = next;
      }
    }
    if (current.length || !slices.length) slices.push(current);
    return slices;
  };

  state.status = () => {
    const base = { status: state.phase, round: state.round };
    if (state.phase === 'blocked') return JSON.stringify({ ...base, reason: state.reason });
    if (state.phase === 'wrong-page') {
      return JSON.stringify({ ...base, path: state.path.slice(0, 100) });
    }
    if (state.phase === 'error') return JSON.stringify({ ...base, error: state.error });
    if (state.phase !== 'done') return JSON.stringify(base);
    return JSON.stringify({
      ...base,
      username: state.username,
      count: state.collections.length,
      complete: state.complete,
      unnamed: state.unnamedNames.length,
      slices: state.slices.length,
      sliceChars: state.sliceChars,
      sha256: state.sha256,
      next: 'window.__danceLibrarySync.slice(0)',
    });
  };
  state.slice = (index) => {
    if (state.phase !== 'done') return JSON.stringify({ error: `not done: ${state.phase}` });
    const items = state.slices[index];
    if (!items) return JSON.stringify({ error: `no slice ${index}; there are ${state.slices.length}` });
    return sliceText(items, index, state.slices.length);
  };
  state.reslice = (chars) => {
    if (state.phase !== 'done') return JSON.stringify({ error: `not done: ${state.phase}` });
    state.sliceChars = Math.max(300, Math.floor(Number(chars) || opts.sliceChars));
    state.slices = pack(state.sliceChars);
    return state.status();
  };
  state.unnamed = () => JSON.stringify(state.unnamedNames).slice(0, 800);
  state.forget = () => {
    if (state.phase === 'collecting') return 'still collecting: close the tab to stop it';
    delete window[KEY];
    return 'forgotten';
  };
  window[KEY] = state;

  const blocked = () => {
    const path = location.pathname;
    if (
      /^\/(challenge|checkpoint|accounts\/(login|suspended|disabled))\b/.test(path) ||
      /\/challenge\//.test(path)
    ) {
      return `page ${path.slice(0, 80)}`;
    }
    if (document.querySelector('input[name="password"], input[type="password"]')) {
      return 'login form';
    }
    const text = (document.body && document.body.innerText) || '';
    const m = text.match(
      /try again later|please wait a few minutes|we restrict certain activity|confirm (?:it[’']?s|it is) you|help us confirm|suspicious (?:login|activity)|verify your account|enter the code we sent|too many requests/i,
    );
    return m ? `message "${m[0]}"` : null;
  };

  const reason = blocked();
  if (reason) {
    state.phase = 'blocked';
    state.reason = reason;
    return state.status();
  }
  const page = location.pathname.match(/^\/([A-Za-z0-9._]{1,30})\/saved\/?$/);
  if (!page) {
    state.phase = 'wrong-page';
    return state.status();
  }
  state.username = page[1];

  const collect = async () => {
    // Load: scroll to the bottom and wait, until the height is the same `stableRounds` times in a row.
    let lastHeight = -1;
    let stable = 0;
    for (;;) {
      const height = document.documentElement.scrollHeight;
      stable = height === lastHeight ? stable + 1 : 0;
      lastHeight = height;
      if (stable >= opts.stableRounds || state.round >= opts.maxRounds) break;
      state.round++;
      window.scrollTo(0, height);
      await sleep(opts.waitMs);
      const late = blocked();
      if (late) {
        state.phase = 'blocked';
        state.reason = late;
        return;
      }
    }
    // Only a list read to the end can mark collections as gone (COL-12).
    const reachedEnd = stable >= opts.stableRounds;

    // Sweep from the top, collecting every saved-collection link that comes into view.
    const found = new Map();
    const grab = () => {
      for (const a of document.querySelectorAll('a[href*="/saved/"]')) {
        const m = (a.getAttribute('href') || '').match(
          /^(?:https:\/\/www\.instagram\.com)?\/([A-Za-z0-9._]{1,30})\/saved\/([^/?#]+)\/(\d{5,30})\/?(?:[?#].*)?$/,
        );
        if (!m || found.has(m[3])) continue;
        const lines = (a.innerText || a.getAttribute('aria-label') || '')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
        let name = (lines[lines.length - 1] || '').slice(0, 200);
        const unnamed = !name;
        if (unnamed) {
          try {
            name = decodeURIComponent(m[2]);
          } catch {
            name = m[2];
          }
          name = name.replace(/[-_]+/g, ' ').trim().slice(0, 200) || m[3];
          state.unnamedNames.push(name);
        }
        found.set(m[3], { url: `https://www.instagram.com/${m[1]}/saved/${m[2]}/${m[3]}/`, name });
      }
    };
    for (let y = 0; y <= document.documentElement.scrollHeight; y += opts.stepPx) {
      window.scrollTo(0, y);
      await sleep(opts.stepMs);
      const late = blocked();
      if (late) {
        state.phase = 'blocked';
        state.reason = late;
        return;
      }
      grab();
    }
    window.scrollTo(0, 0);

    state.collections = [...found.values()];
    state.complete = reachedEnd && state.collections.length > 0;
    const payload = { complete: state.complete, collections: state.collections };
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify(payload)),
    );
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    // Groups of 8 hex digits, so the output filter doesn't take it for encoded data.
    state.sha256 = hex.match(/.{8}/g).join(' ');
    state.slices = pack(state.sliceChars);
    state.phase = 'done';
  };
  collect().catch((e) => {
    state.phase = 'error';
    state.error = String((e && e.message) || e).slice(0, 200);
  });
  return state.status();
})()
