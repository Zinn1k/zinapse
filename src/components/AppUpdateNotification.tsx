"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import {
  ArrowUpCircle,
  Download,
  Sparkles,
  X,
  RefreshCw,
  Settings,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import {
  InAppUpdater,
  type DownloadProgressEvent,
} from "@/plugins/inAppUpdater";
import {
  checkForAppUpdates,
  parseReleaseNotes,
  UPDATE_AVAILABLE_EVENT,
  type UpdateInfo,
} from "@/lib/updater";

const AUTO_UPDATE_CHECK_TTL_MS = 15 * 60 * 1000;

type UpdateStatus =
  | "idle"
  | "downloading"
  | "permission_required"
  | "installing"
  | "error";

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 МБ";
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function describeUpdateDownloadError(raw: unknown): string {
  const message =
    raw instanceof Error ? raw.message : typeof raw === "string" ? raw : "";
  const signature = message.toLowerCase();

  if (/checksum|integrity/.test(signature)) {
    return "Файл обновления повреждён или не прошёл проверку SHA-256. Попробуйте скачать заново.";
  }
  if (/untrusted|insecure redirect|domain/.test(signature)) {
    return "Не удалось безопасно скачать обновление. Попробуйте открыть релиз в браузере.";
  }
  if (/not newer|version/.test(signature)) {
    return "Скачанный APK не новее установленной версии приложения.";
  }
  if (/not implemented|unimplemented|plugin/i.test(signature)) {
    return "В этой сборке APK ещё нет встроенного обновлятора. Скачайте новый APK один раз через браузер.";
  }
  return "Не удалось скачать обновление. Проверьте интернет и попробуйте ещё раз.";
}

export function AppUpdateNotification() {
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [progress, setProgress] = useState<DownloadProgressEvent>({
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
  });
  const [dismissed, setDismissed] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const dismissedRef = useRef(dismissed);
  useEffect(() => {
    dismissedRef.current = dismissed;
  }, [dismissed]);

  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const checkUpdates = useCallback(async (force = false) => {
    const info = await checkForAppUpdates({
      maxAgeMs: force ? 0 : AUTO_UPDATE_CHECK_TTL_MS,
    });
    if (info && info.hasUpdate) {
      const dismissedVersion =
        typeof sessionStorage !== "undefined"
          ? sessionStorage.getItem("dismissed_update_version")
          : null;
      if (force || dismissedVersion !== info.latestVersion) {
        setUpdateInfo(info);
        if (force) setDismissed(false);
      }
    } else if (
      force &&
      statusRef.current !== "downloading" &&
      statusRef.current !== "installing"
    ) {
      setUpdateInfo(null);
    }
  }, []);

  useEffect(() => {
    let isMounted = true;
    const handles: PluginListenerHandle[] = [];

    const onUpdateAvailable = (event: Event) => {
      const detail = (event as CustomEvent<UpdateInfo | null>).detail ?? null;
      if (detail && detail.hasUpdate) {
        setUpdateInfo(detail);
        setDismissed(false);
        if (
          statusRef.current !== "downloading" &&
          statusRef.current !== "installing"
        ) {
          setStatus("idle");
          setErrorMessage(null);
        }
      } else if (
        statusRef.current !== "downloading" &&
        statusRef.current !== "installing"
      ) {
        setUpdateInfo(null);
      }
    };

    const onVisibilityChange = () => {
      if (
        document.visibilityState === "visible" &&
        !dismissedRef.current
      ) {
        void checkUpdates(false);
      }
    };

    window.addEventListener(UPDATE_AVAILABLE_EVENT, onUpdateAvailable);
    document.addEventListener("visibilitychange", onVisibilityChange);

    // Delayed initial check on native Android
    const timer = window.setTimeout(() => {
      void checkUpdates(false);
    }, 1800);

    const setupNativeListeners = async () => {
      if (!Capacitor.isNativePlatform()) return;
      try {
        const progressHandle = await InAppUpdater.addListener(
          "downloadProgress",
          (data: DownloadProgressEvent) => {
            if (!isMounted) return;
            setProgress(data);
            setStatus("downloading");
          }
        );
        if (isMounted) handles.push(progressHandle);
        else void progressHandle.remove();

        const permHandle = await InAppUpdater.addListener(
          "permissionRequired",
          () => {
            if (!isMounted) return;
            setStatus("permission_required");
          }
        );
        if (isMounted) handles.push(permHandle);
        else void permHandle.remove();

        const installStartHandle = await InAppUpdater.addListener(
          "installStarted",
          () => {
            if (!isMounted) return;
            setStatus("installing");
          }
        );
        if (isMounted) handles.push(installStartHandle);
        else void installStartHandle.remove();

        const installErrHandle = await InAppUpdater.addListener(
          "installError",
          (err) => {
            if (!isMounted) return;
            setStatus("error");
            const rawMessage = err?.message || "";
            setErrorMessage(
              /checksum|integrity/i.test(rawMessage)
                ? "Файл обновления повреждён или не прошёл проверку SHA-256. Скачайте обновление заново."
                : "Не удалось запустить установщик Android. Проверьте разрешения."
            );
          }
        );
        if (isMounted) handles.push(installErrHandle);
        else void installErrHandle.remove();
      } catch {
        // Older APK without InAppUpdaterPlugin yet
      }
    };

    void setupNativeListeners();

    return () => {
      isMounted = false;
      window.clearTimeout(timer);
      window.removeEventListener(UPDATE_AVAILABLE_EVENT, onUpdateAvailable);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      for (const h of handles) {
        try {
          void h.remove();
        } catch {
          // ignore
        }
      }
    };
  }, [checkUpdates]);

  const handleDismiss = useCallback(() => {
    setDismissed(true);
    if (updateInfo && typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(
        "dismissed_update_version",
        updateInfo.latestVersion
      );
    }
  }, [updateInfo]);

  const handleStartDownload = useCallback(async () => {
    if (!updateInfo) return;

    // On web, simply open the release / APK link
    if (!Capacitor.isNativePlatform()) {
      window.open(updateInfo.downloadUrl, "_blank");
      return;
    }

    try {
      setStatus("downloading");
      setErrorMessage(null);
      setProgress({ percent: 0, downloadedBytes: 0, totalBytes: updateInfo.fileSizeBytes ?? 0 });

      const res = await InAppUpdater.downloadAndInstall({
        url: updateInfo.downloadUrl,
        versionName: updateInfo.latestVersion,
        sha256: updateInfo.apkSha256 ?? undefined,
      });

      if (res.status === "permission_required") {
        setStatus("permission_required");
      } else if (res.status === "installing") {
        setStatus("installing");
      } else if (res.status === "install_failed") {
        setStatus("error");
        setErrorMessage(
          "Не удалось открыть системный установщик. Нажмите «Открыть в браузере» — установка пройдёт вручную."
        );
      } else if (res.status === "version_not_newer") {
        setStatus("error");
        setErrorMessage(
          "Скачанный файл не новее установленной версии. Обновите приложение вручную."
        );
      } else if (res.status === "invalid_apk") {
        setStatus("error");
        setErrorMessage(
          "Файл обновления повреждён или не принадлежит Zinapse. Попробуйте скачать заново."
        );
      } else if (res.status === "not_found") {
        setStatus("error");
        setErrorMessage(
          "Файл обновления не найден на устройстве. Попробуйте скачать заново."
        );
      }
    } catch (err) {
      setStatus("error");
      setErrorMessage(describeUpdateDownloadError(err));
    }
  }, [updateInfo]);

  const handleOpenSettings = useCallback(() => {
    InAppUpdater.openInstallPermissionSettings().catch(() => {});
  }, []);

  const handleRetryInstall = useCallback(async () => {
    try {
      const res = await InAppUpdater.installPendingApk({
        sha256: updateInfo?.apkSha256 ?? undefined,
      });
      if (res.status === "permission_required") {
        setStatus("permission_required");
      } else if (res.status === "installing") {
        setStatus("installing");
      } else if (res.status === "install_failed") {
        setStatus("error");
        setErrorMessage(
          "Не удалось открыть системный установщик. Нажмите «Открыть в браузере»."
        );
      } else {
        void handleStartDownload();
      }
    } catch {
      void handleStartDownload();
    }
  }, [handleStartDownload, updateInfo]);

  const handleOpenInBrowser = useCallback(() => {
    if (!updateInfo) return;
    if (Capacitor.isNativePlatform()) {
      InAppUpdater.openInBrowser({ url: updateInfo.downloadUrl }).catch(() => {
        window.open(updateInfo.releasePageUrl || updateInfo.downloadUrl, "_blank");
      });
    } else {
      window.open(updateInfo.downloadUrl, "_blank");
    }
  }, [updateInfo]);

  if (!updateInfo || !updateInfo.hasUpdate || dismissed) {
    return null;
  }

  const notes = parseReleaseNotes(updateInfo.releaseNotes);
  const displaySize = updateInfo.fileSizeBytes
    ? formatBytes(updateInfo.fileSizeBytes)
    : progress.totalBytes > 0
    ? formatBytes(progress.totalBytes)
    : null;
  const downloadedMB = formatBytes(progress.downloadedBytes);
  const totalMB = formatBytes(
    progress.totalBytes || updateInfo.fileSizeBytes || 0
  );

  return (
    <aside
      aria-label="Уведомление об обновлении Zinapse"
      className="fixed bottom-4 left-4 right-4 z-[60] mx-auto max-w-md animate-in slide-in-from-bottom-5 duration-300 sm:bottom-5 sm:left-auto sm:right-5"
    >
      <div className="surface-elevated relative overflow-hidden rounded-3xl border-brand/40 p-4 text-ink shadow-2xl shadow-indigo-500/20 backdrop-blur-xl">
        {/* Top accent line */}
        <div
          aria-hidden
          className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500"
        />

        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white shadow-md shadow-indigo-500/30">
              <Sparkles className="h-5 w-5 text-amber-200" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-sm font-extrabold tracking-tight text-ink">
                  Доступно обновление
                </h2>
                <span className="rounded-full border border-brand/25 bg-brand/10 px-2 py-0.5 font-mono text-[10px] font-bold text-brand">
                  v{updateInfo.latestVersion}
                </span>
                {displaySize && (
                  <span className="rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[10px] font-semibold text-ink-muted">
                    {displaySize}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-ink-muted">
                Новая версия Zinapse готова к установке
              </p>
            </div>
          </div>

          {!updateInfo.isMandatory &&
            (status === "idle" || status === "error") && (
              <button
                type="button"
                onClick={handleDismiss}
                aria-label="Закрыть уведомление"
                className="-mr-1 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-subtle transition hover:bg-surface-2 hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            )}
        </div>

        {/* Release notes */}
        {notes.length > 0 && (
          <div className="mt-3 max-h-28 space-y-1.5 overflow-y-auto rounded-2xl border border-line bg-surface-2/70 p-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-ink-subtle">
              Что нового в v{updateInfo.latestVersion}
            </p>
            <ul className="space-y-1">
              {notes.map((note, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-1.5 text-[11px] leading-relaxed text-ink-muted"
                >
                  <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-500" />
                  <span className="break-words">{note}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* States */}
        {status === "idle" && (
          <button
            type="button"
            onClick={handleStartDownload}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-2.5 text-sm font-bold text-white shadow-md shadow-indigo-600/25 transition hover:shadow-lg active:scale-[0.98]"
          >
            <ArrowUpCircle className="h-4 w-4" />
            <span>
              {Capacitor.isNativePlatform()
                ? "Скачать и обновить"
                : "Скачать APK"}
            </span>
          </button>
        )}

        {status === "downloading" && (
          <div className="mt-3 space-y-2">
            <div className="h-2.5 w-full overflow-hidden rounded-full border border-line bg-surface-2 p-0.5">
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-purple-500 transition-[width] duration-150"
                style={{
                  width: `${Math.min(100, Math.max(0, progress.percent))}%`,
                }}
              />
            </div>
            <div className="flex items-center justify-between text-xs font-medium text-ink-muted">
              <span className="flex items-center gap-1.5 text-brand">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                Загрузка… {progress.percent}%
              </span>
              <span className="tabular-nums">
                {downloadedMB} из {totalMB}
              </span>
            </div>
          </div>
        )}

        {status === "permission_required" && (
          <div className="mt-3 space-y-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
            <div className="flex items-start gap-2">
              <Settings className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <p className="leading-relaxed">
                Для завершения обновления разрешите установку из неизвестных источников для <strong>Zinapse</strong> в настройках Android.
              </p>
            </div>
            <button
              type="button"
              onClick={handleOpenSettings}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-amber-600 active:scale-[0.98]"
            >
              <Settings className="h-3.5 w-3.5" />
              <span>Открыть настройки</span>
            </button>
          </div>
        )}

        {status === "installing" && (
          <div className="mt-3 space-y-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-200">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              <p className="leading-relaxed">
                Файл загружен и проверен. Запуск системного установщика Android…
              </p>
            </div>
            <button
              type="button"
              onClick={handleRetryInstall}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.98]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Запустить установку повторно</span>
            </button>
          </div>
        )}

        {status === "error" && (
          <div className="mt-3 space-y-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-800 dark:text-rose-200">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
              <p className="break-words leading-relaxed">
                {errorMessage ||
                  "Не удалось скачать обновление. Проверьте интернет."}
              </p>
            </div>
            <button
              type="button"
              onClick={handleStartDownload}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-rose-700 active:scale-[0.98]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Попробовать снова</span>
            </button>
            <button
              type="button"
              onClick={handleOpenInBrowser}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink transition hover:bg-surface-2 active:scale-[0.98]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Открыть в браузере</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
