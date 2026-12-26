import { Capacitor } from "@capacitor/core";
import { InAppUpdater } from "../plugins/inAppUpdater";

export interface UpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  currentVersionCode: number | null;
  latestVersion: string;
  versionCode: number | null;
  releaseName: string;
  releaseNotes: string;
  downloadUrl: string;
  releasePageUrl: string;
  fileSizeBytes: number | null;
  apkSha256: string | null;
  isMandatory?: boolean;
  publishedAt: string;
}

export interface CurrentAppVersion {
  versionName: string;
  versionCode: number;
  isNative: boolean;
}

export interface CheckAppUpdateOptions {
  maxAgeMs?: number;
  includeWeb?: boolean;
}

export interface ParsedReleaseMetadata {
  versionCode: number | null;
  sha256: string | null;
}

export const APP_CURRENT_VERSION = "1.2.1";
const GITHUB_REPO = "Zinn1k/zinapse";
export const UPDATE_AVAILABLE_EVENT = "zinapse_update_available";

interface UpdateCheckCacheEntry {
  checkedAt: number;
  result: UpdateInfo | null;
}

let updateCheckCache: UpdateCheckCacheEntry | null = null;

export function clearUpdateCheckCache(): void {
  updateCheckCache = null;
}

export function notifyUpdateAvailable(info: UpdateInfo | null): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(UPDATE_AVAILABLE_EVENT, { detail: info }));
  }
}

function parseVersion(v: string): number[] {
  return v
    .replace(/^v/i, "")
    .trim()
    .split(/[.-]/)
    .map((num) => parseInt(num, 10) || 0);
}

export function isNewerVersion(latest: string, current: string): boolean {
  const l = parseVersion(latest);
  const c = parseVersion(current);

  const len = Math.max(l.length, c.length);
  for (let i = 0; i < len; i++) {
    const lPart = l[i] ?? 0;
    const cPart = c[i] ?? 0;
    if (lPart > cPart) return true;
    if (lPart < cPart) return false;
  }
  return false;
}

/**
 * Extracts versionCode and SHA-256 checksum embedded by CI in GitHub Release body.
 */
export function parseReleaseMetadata(body: string): ParsedReleaseMetadata {
  if (!body) return { versionCode: null, sha256: null };

  const codeMatch = body.match(/versionCode\s*[:=]\s*(\d+)/i);
  const shaMatch = body.match(/SHA-?256\s*[:=]\s*`?([0-9a-fA-F]{64})`?/i);

  const versionCode = codeMatch ? parseInt(codeMatch[1], 10) : null;
  const sha256 = shaMatch ? shaMatch[1].toLowerCase() : null;

  return {
    versionCode: Number.isFinite(versionCode) && (versionCode ?? 0) > 0 ? versionCode : null,
    sha256,
  };
}

/**
 * Converts release body markdown into clean user-facing bullet items,
 * stripping CI metadata lines (versionCode / SHA-256 / full changelog URLs).
 */
export function parseReleaseNotes(body: string): string[] {
  if (!body) return [];

  return body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      if (/^#{1,6}\s/.test(line)) return false;
      if (/^versionCode\s*[:=]/i.test(line)) return false;
      if (/^SHA-?256\s*[:=]/i.test(line)) return false;
      if (/^\*\*Full Changelog\*\*/i.test(line)) return false;
      if (/^-{3,}$/.test(line)) return false;
      return true;
    })
    .map((line) => line.replace(/^[-*•]\s+/, "").trim())
    .filter(Boolean)
    .slice(0, 8);
}

/**
 * Reads the real installed Android APK version via InAppUpdaterPlugin.
 * Falls back to the JS constant on web browsers.
 */
export async function getCurrentAppVersion(): Promise<CurrentAppVersion> {
  if (typeof window !== "undefined" && Capacitor.isNativePlatform()) {
    try {
      const info = await InAppUpdater.getAppInfo();
      return {
        versionName: info.versionName || APP_CURRENT_VERSION,
        versionCode: Number(info.versionCode) || 0,
        isNative: true,
      };
    } catch {
      // Older APK installed without InAppUpdaterPlugin yet
      return {
        versionName: "1.1.0",
        versionCode: 2,
        isNative: true,
      };
    }
  }

  return {
    versionName: APP_CURRENT_VERSION,
    versionCode: 0,
    isNative: false,
  };
}

export async function checkForAppUpdates(
  options: CheckAppUpdateOptions = {}
): Promise<UpdateInfo | null> {
  const isNative = typeof window !== "undefined" && Capacitor.isNativePlatform();
  if (!isNative && !options.includeWeb) {
    return null;
  }

  const maxAgeMs =
    typeof options.maxAgeMs === "number" && options.maxAgeMs > 0 ? options.maxAgeMs : 0;

  if (maxAgeMs > 0 && updateCheckCache && Date.now() - updateCheckCache.checkedAt < maxAgeMs) {
    return updateCheckCache.result;
  }

  try {
    const current = await getCurrentAppVersion();

    const res = await fetch(
      `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
      {
        headers: {
          Accept: "application/vnd.github.v3+json",
        },
        cache: "no-store",
      }
    );

    if (!res.ok) {
      if (maxAgeMs > 0) {
        updateCheckCache = { checkedAt: Date.now(), result: null };
      }
      return null;
    }

    interface GhAsset {
      name: string;
      size?: number;
      browser_download_url: string;
    }

    interface GhRelease {
      tag_name: string;
      name?: string;
      body?: string;
      published_at?: string;
      html_url: string;
      assets?: GhAsset[];
    }

    const data: GhRelease = await res.json();
    const rawTag = data.tag_name || "";
    const cleanTag = rawTag.replace(/^v/i, "").trim();
    const body = data.body || "";
    const meta = parseReleaseMetadata(body);

    const hasUpdate =
      isNative && current.versionCode > 0 && meta.versionCode !== null
        ? meta.versionCode > current.versionCode
        : isNewerVersion(cleanTag, current.versionName);

    const apkAsset = data.assets?.find((a) => a.name.toLowerCase().endsWith(".apk"));
    const downloadUrl = apkAsset?.browser_download_url || data.html_url;

    const info: UpdateInfo = {
      hasUpdate,
      currentVersion: current.versionName,
      currentVersionCode: current.versionCode > 0 ? current.versionCode : null,
      latestVersion: cleanTag,
      versionCode: meta.versionCode,
      releaseName: data.name || rawTag,
      releaseNotes: body,
      downloadUrl,
      releasePageUrl: data.html_url,
      fileSizeBytes: typeof apkAsset?.size === "number" ? apkAsset.size : null,
      apkSha256: meta.sha256,
      isMandatory: false,
      publishedAt: data.published_at || new Date().toISOString(),
    };

    if (maxAgeMs > 0) {
      updateCheckCache = { checkedAt: Date.now(), result: info };
    }

    return info;
  } catch (err) {
    console.warn("Failed to check for updates:", err);
    return null;
  }
}
