// The Tailscale CLI (PHN-1, ADR 0010): read-only `status --json` and `serve status --json`. Never changes Tailscale.
import { accessSync, constants } from 'node:fs';
import type { TailscaleCli } from './types.ts';
import { findTool, run } from './process.ts';

/** Where the CLI lives: PATH and Homebrew (findTool), the standalone app's launcher, the App Store app's bundle. */
const CANDIDATES = [
  '/usr/local/bin/tailscale',
  '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
];

function locate(paths: string[]): string | null {
  for (const p of paths) {
    try {
      accessSync(p, constants.X_OK);
      return p;
    } catch {
      // keep looking
    }
  }
  return null;
}

export class TailscaleCommand implements TailscaleCli {
  private readonly paths: string[] | undefined;
  /** `paths` replaces the usual places to look (tests). */
  constructor(opts: { paths?: string[] } = {}) {
    this.paths = opts.paths;
  }

  async status(): Promise<{ status: unknown; serve: unknown } | null> {
    const bin = locate(
      this.paths ?? [findTool('tailscale', process.env.DL_TAILSCALE), ...CANDIDATES],
    );
    if (!bin) return null;
    const json = async (args: string[]): Promise<unknown> => {
      try {
        const { stdout } = await run(bin, args, { timeoutMs: 10_000 });
        return JSON.parse(stdout) as unknown;
      } catch {
        return null;
      }
    };
    return {
      status: await json(['status', '--json']),
      serve: await json(['serve', 'status', '--json']),
    };
  }
}
