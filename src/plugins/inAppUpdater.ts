import { registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";

export interface DownloadProgressEvent {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

export interface InstalledAppInfo {
  packageName: string;
  versionName: string;
  versionCode: number;
}

export type InstallStatus =
  | "installing"
  | "permission_required"
  | "install_failed"
  | "invalid_apk"
  | "version_not_newer"
  | "not_found";

export interface InAppUpdaterPlugin {
  getAppInfo(): Promise<InstalledAppInfo>;
  canInstallPackages(): Promise<{ allowed: boolean }>;
  openInstallPermissionSettings(): Promise<void>;
  openInBrowser(options: { url: string }): Promise<void>;
  downloadAndInstall(options: {
    url: string;
    versionName?: string;
    sha256?: string | null;
  }): Promise<{ status: InstallStatus }>;
  installPendingApk(options?: { sha256?: string | null }): Promise<{ status: InstallStatus }>;
  addListener(
    eventName: "downloadProgress",
    listenerFunc: (event: DownloadProgressEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "permissionRequired",
    listenerFunc: () => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "installStarted",
    listenerFunc: (event: { apkName?: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "installError",
    listenerFunc: (event: { message: string }) => void
  ): Promise<PluginListenerHandle>;
}

export const InAppUpdater = registerPlugin<InAppUpdaterPlugin>("InAppUpdater");
