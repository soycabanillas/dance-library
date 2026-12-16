// The build of the app running in this browser (MAC-3), compiled in by vite.config.ts.
import type { VersionInfo } from '../shared/version.ts';

declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string | null;

export const DEVICE_BUILD: Pick<VersionInfo, 'version' | 'commit'> = {
  version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'unknown',
  commit: typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__ : null,
};
