import { APP_VERSION } from "./version";

/** Where the app looks for the published version. Plain HTTPS, read only. */
export const UPDATE_MANIFEST =
  "https://raw.githubusercontent.com/ZiadAgamy/spicylab/main/version.json";

/** Kept as a second place to look, so one unreachable host is not an outage. */
export const UPDATE_MANIFEST_FALLBACK =
  "https://gist.githubusercontent.com/ZiadAgamy/8a4bb5f95e46f4a2c500be22345e22f9/raw/update.json";

export type UpdateManifest = {
  version: string;
  notes?: string;
  url?: string;
};

/** The key that remembers which version he said no to. */
export const SKIPPED_KEY = "spicylab.update.skipped";

function parts(version: string): number[] {
  return version
    .replace(/^v/i, "")
    .split(/[.+-]/)
    .slice(0, 3)
    .map((piece) => Number.parseInt(piece, 10) || 0);
}

/** True when `candidate` is a later version than `current`. */
export function isNewer(candidate: string, current = APP_VERSION): boolean {
  const a = parts(candidate);
  const b = parts(current);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

/**
 * Ask the published manifest whether there is a newer build. Every failure is
 * quiet: no network, a slow answer, a broken file all mean "nothing to offer",
 * so start-up never waits on this.
 */
export async function checkForUpdate(timeoutMs = 5000): Promise<UpdateManifest | null> {
  const stop = new AbortController();
  const timer = window.setTimeout(() => stop.abort(), timeoutMs);
  try {
    let response: Response | null = null;
    for (const url of [UPDATE_MANIFEST, UPDATE_MANIFEST_FALLBACK]) {
      try {
        const attempt = await fetch(`${url}?t=${Date.now()}`, {
          signal: stop.signal,
          cache: "no-store",
        });
        if (attempt.ok) {
          response = attempt;
          break;
        }
      } catch {
        // try the next place
      }
    }
    if (!response) return null;
    const body = (await response.json()) as UpdateManifest;
    if (!body || typeof body.version !== "string") return null;
    if (!isNewer(body.version)) return null;
    const skipped = window.localStorage.getItem(SKIPPED_KEY);
    if (skipped === body.version.replace(/^v/i, "")) return null;
    return body;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}
