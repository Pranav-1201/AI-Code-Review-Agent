/**
 * The scans this browser started, newest first.
 *
 * The server has no list of all scans. An id cannot be guessed, so keeping it
 * here is what makes "My scans" mine. Clearing the site's data forgets them;
 * the report links keep working.
 */
const KEY = "my-scans";
/** The server accepts this many ids in one request. */
const MAX = 100;
const SCAN_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function myScanIds(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => SCAN_ID.test(id)).slice(0, MAX) : [];
  } catch {
    // Storage is blocked, or something else wrote to it.
    return [];
  }
}

function save(ids: string[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids.slice(0, MAX)));
  } catch {
    // Storage is blocked or full. The scan still runs and its link works.
  }
}

export const rememberScan = (id: string) =>
  save([id, ...myScanIds().filter((other) => other !== id)]);

export const forgetScan = (id: string) => save(myScanIds().filter((other) => other !== id));
