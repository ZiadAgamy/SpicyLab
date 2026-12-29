import { APP_VERSION } from "./version";

/** Where the app looks for the published version. Plain HTTPS, read only. */
export const UPDATE_MANIFEST =
  "https://raw.githubusercontent.com/ZiadAgamy/SpicyLab/main/version.json";

/** The project's own release page: where every platform can always go. */
export const releasePage = (version: string) =>
  `https://github.com/ZiadAgamy/SpicyLab/releases/tag/v${version.replace(/^v/i, "")}`;

export type Platform = "windows" | "macos" | "linux";

/**
 * How this build takes an update. "replace" means the app downloads the new
 * binary and swaps itself for it; "page" means it can only open the download
 * page, because on that system nothing has been proved to survive the swap.
 */
export type UpdateMode = "replace" | "page";

export type UpdateEntry = {
  url?: string;
  install?: UpdateMode;
};

export type UpdateManifest = {
  version: string;
  notes?: string;
  platforms?: Partial<Record<Platform, UpdateEntry>>;
};

/** What the app is offering: where to get it, and how it would be installed. */
export type UpdateOffer = {
  version: string;
  notes?: string;
  url: string;
  mode: UpdateMode;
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

/** Which build of the app this is, read off the webview's own user agent. */
export function platformFrom(userAgent: string): Platform {
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Mac OS X|Macintosh/i.test(userAgent)) return "macos";
  return "linux";
}

export function currentPlatform(): Platform {
  return platformFrom(navigator.userAgent);
}

/**
 * The manifest entry for one platform, or null when it names nothing for it.
 *
 * Only Linux may replace its own binary: every other platform is handed the
 * download page however version.json words it, so a mistake in that file can
 * never write a foreign build over the app on a machine that cannot recover.
 */
export function offerFor(
  manifest: UpdateManifest | null | undefined,
  platform: Platform,
): UpdateOffer | null {
  if (!manifest || typeof manifest.version !== "string") return null;
  const entry = manifest.platforms?.[platform];
  const url = entry?.url;
  if (typeof url !== "string" || url.length === 0) return null;
  const mode: UpdateMode =
    platform === "linux" && entry?.install === "replace" ? "replace" : "page";
  return { version: manifest.version, notes: manifest.notes, url, mode };
}

/**
 * Ask the published manifest whether there is a newer build. Every failure is
 * quiet: no network, a slow answer, a broken file all mean "nothing to offer",
 * so start-up never waits on this.
 */
export async function checkForUpdate(timeoutMs = 5000): Promise<UpdateOffer | null> {
  const stop = new AbortController();
  const timer = window.setTimeout(() => stop.abort(), timeoutMs);
  try {
    const response = await fetch(`${UPDATE_MANIFEST}?t=${Date.now()}`, {
      signal: stop.signal,
      cache: "no-store",
    });
    if (!response.ok) return null;
    const body = (await response.json()) as UpdateManifest;
    if (!body || typeof body.version !== "string") return null;
    if (!isNewer(body.version)) return null;
    const skipped = window.localStorage.getItem(SKIPPED_KEY);
    if (skipped === body.version.replace(/^v/i, "")) return null;
    return offerFor(body, currentPlatform());
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}
