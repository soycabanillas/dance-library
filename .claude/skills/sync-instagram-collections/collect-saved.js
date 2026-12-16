// Dance Library: reads your Instagram saved collections from your Saved page (COL-12, ADR 0009).
//
// Run the whole file with Claude in Chrome's javascript_tool on https://www.instagram.com/<you>/saved/, again and
// again, until it returns a status other than "loading". Each run does one gentle step and returns a JSON string:
//   {"status":"loading", ...}     it scrolled to the bottom once and waited, so Instagram loads more collections,
//                                 as when you scroll yourself. Run it again.
//   {"status":"done", ...}        the page stopped growing: it swept the grid from the top (Instagram only keeps the
//                                 tiles on screen in the page) and returns "payload", ready for the app.
//   {"status":"blocked", ...}     a verification check, a "try again later" message or a login page. STOP.
//   {"status":"wrong-page", ...}  not a Saved page.
// Read only: it scrolls and reads links. It never clicks, types or changes anything.
// Tested against a synthetic page in tests/e2e/instagram-sync.spec.ts. Options for that test only:
// window.__danceLibrarySyncOptions = { waitMs, stepMs }.
(async () => {
  const opts = Object.assign(
    { waitMs: 6000, stepPx: 400, stepMs: 400, stableRounds: 2, maxRounds: 25 },
    window.__danceLibrarySyncOptions || {},
  );
  const state = (window.__danceLibrarySync =
    window.__danceLibrarySync || { rounds: 0, stable: 0, lastHeight: -1 });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const out = (result) => JSON.stringify(result);

  const blocked = () => {
    const path = location.pathname;
    if (
      /^\/(challenge|checkpoint|accounts\/(login|suspended|disabled))\b/.test(path) ||
      /\/challenge\//.test(path)
    ) {
      return `page ${path}`;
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
    delete window.__danceLibrarySync;
    return out({ status: 'blocked', reason });
  }
  const page = location.pathname.match(/^\/([A-Za-z0-9._]{1,30})\/saved\/?$/);
  if (!page) {
    delete window.__danceLibrarySync;
    return out({ status: 'wrong-page', path: location.pathname });
  }

  // Loading: scroll to the bottom and wait, until the page height is the same for `stableRounds` runs in a row.
  const height = document.documentElement.scrollHeight;
  state.stable = height === state.lastHeight ? state.stable + 1 : 0;
  state.lastHeight = height;
  if (state.stable < opts.stableRounds && state.rounds < opts.maxRounds) {
    state.rounds++;
    window.scrollTo(0, height);
    await sleep(opts.waitMs);
    const late = blocked();
    if (late) {
      delete window.__danceLibrarySync;
      return out({ status: 'blocked', reason: late });
    }
    return out({
      status: 'loading',
      round: state.rounds,
      height: document.documentElement.scrollHeight,
    });
  }

  // Done: sweep from the top, collecting every saved-collection link that comes into view.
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
      let name = lines[lines.length - 1] || '';
      const unnamed = !name;
      if (unnamed) {
        try {
          name = decodeURIComponent(m[2]);
        } catch {
          name = m[2];
        }
        name = name.replace(/[-_]+/g, ' ').trim();
      }
      found.set(m[3], {
        url: `https://www.instagram.com/${m[1]}/saved/${m[2]}/${m[3]}/`,
        name,
        unnamed,
      });
    }
  };
  for (let y = 0; y <= document.documentElement.scrollHeight; y += opts.stepPx) {
    window.scrollTo(0, y);
    await sleep(opts.stepMs);
    grab();
  }
  window.scrollTo(0, 0);
  const complete = state.stable >= opts.stableRounds;
  delete window.__danceLibrarySync;
  const list = [...found.values()];
  return out({
    status: 'done',
    username: page[1],
    count: list.length,
    unnamed: list.filter((c) => c.unnamed).map((c) => c.url),
    payload: {
      // Only a list read to the end can mark collections as gone (COL-12).
      complete: complete && list.length > 0,
      collections: list.map((c) => ({ url: c.url, name: c.name })),
    },
  });
})()
