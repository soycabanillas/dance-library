// Facts about the device the app runs on.

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** True when the app is opened on the Mac itself (localhost), false at the phone address (PHN-1). */
export function onTheMac(): boolean {
  return LOCAL.has(window.location.hostname);
}
