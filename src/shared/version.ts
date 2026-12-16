// Which version is running (MAC-3): what the build records, what `/api/version` answers, and how the app on a
// device compares with the one on the Mac.

export interface VersionInfo {
  /** `package.json` version, e.g. `1.1.0`. */
  version: string;
  /** 7-character commit the app was built from, or null when unknown (no build, or no git). */
  commit: string | null;
  /** ISO time of the build, or null when unknown. */
  builtAt: string | null;
}

/** The file `npm run build` writes next to the app's files. */
export const BUILD_INFO_FILE = 'build-info.json';

const COMMIT = /^[0-9a-f]{7}$/;

/**
 * Reads a `build-info.json` as written by the build. Anything missing or malformed becomes null, so a broken file
 * never stops the app.
 */
export function parseBuildInfo(raw: unknown): {
  version: string | null;
  commit: string | null;
  builtAt: string | null;
} {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const version = typeof o.version === 'string' && o.version ? o.version : null;
  const commit = typeof o.commit === 'string' && COMMIT.test(o.commit) ? o.commit : null;
  const builtAt =
    typeof o.builtAt === 'string' && !Number.isNaN(Date.parse(o.builtAt)) ? o.builtAt : null;
  return { version, commit, builtAt };
}

/**
 * True when the app on this device is another build than the Mac's: another version, or the same version from
 * another commit. An unknown commit on either side compares by version only.
 */
export function versionsDiffer(
  mac: Pick<VersionInfo, 'version' | 'commit'>,
  device: Pick<VersionInfo, 'version' | 'commit'>,
): boolean {
  if (mac.version !== device.version) return true;
  return mac.commit !== null && device.commit !== null && mac.commit !== device.commit;
}

/** "1.1.0 (abc1234)", or just the version when the commit is unknown. */
export function formatVersion(v: Pick<VersionInfo, 'version' | 'commit'>): string {
  return v.commit ? `${v.version} (${v.commit})` : v.version;
}
