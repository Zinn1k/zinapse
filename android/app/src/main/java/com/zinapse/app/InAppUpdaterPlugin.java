package com.zinapse.app;

import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "InAppUpdater")
public class InAppUpdaterPlugin extends Plugin {
    private static final String PREFS_NAME = "zinapse_updater_prefs";
    private static final String KEY_PENDING_APK_PATH = "pending_apk_path";
    private static final String KEY_PENDING_APK_SHA256 = "pending_apk_sha256";
    private static final String TAG = "InAppUpdater";

    private static final String TRUSTED_GITHUB_HOST = "github.com";
    private static final String TRUSTED_GITHUB_PREFIX = "/Zinn1k/zinapse/releases/";
    private static final String[] TRUSTED_REDIRECT_HOSTS = {
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "github-releases.githubusercontent.com"
    };

    private static final String[] INSTALLER_PACKAGES = {
        "com.android.packageinstaller",
        "com.google.android.packageinstaller",
        "com.miui.packageinstaller",
        "com.samsung.android.packageinstaller"
    };

    private File pendingApkFile = null;
    private String pendingApkSha256 = null;
    private final ExecutorService downloadExecutor = Executors.newSingleThreadExecutor();
    private final java.util.concurrent.atomic.AtomicBoolean isDownloading = new java.util.concurrent.atomic.AtomicBoolean(false);

    private void setPendingApk(File file, String sha256) {
        String validSha = normalizeSha256(sha256);
        this.pendingApkFile = file;
        this.pendingApkSha256 = validSha;
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            SharedPreferences.Editor editor = prefs.edit();
            if (file != null) {
                editor.putString(KEY_PENDING_APK_PATH, file.getAbsolutePath());
                if (validSha != null) {
                    editor.putString(KEY_PENDING_APK_SHA256, validSha);
                } else {
                    editor.remove(KEY_PENDING_APK_SHA256);
                }
            } else {
                editor.remove(KEY_PENDING_APK_PATH);
                editor.remove(KEY_PENDING_APK_SHA256);
            }
            editor.apply();
        } catch (Exception ignored) {}
    }

    private String getPendingApkSha256() {
        if (pendingApkSha256 != null) {
            return pendingApkSha256;
        }
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String savedSha = normalizeSha256(prefs.getString(KEY_PENDING_APK_SHA256, null));
            if (savedSha != null) {
                pendingApkSha256 = savedSha;
                return savedSha;
            }
        } catch (Exception ignored) {}
        return null;
    }

    private File getPendingApkFile() {
        if (pendingApkFile != null && pendingApkFile.exists()) {
            return pendingApkFile;
        }
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String savedPath = prefs.getString(KEY_PENDING_APK_PATH, null);
            if (savedPath != null) {
                File f = new File(savedPath);
                if (f.exists()) {
                    pendingApkFile = f;
                    return f;
                } else {
                    prefs.edit().remove(KEY_PENDING_APK_PATH).remove(KEY_PENDING_APK_SHA256).apply();
                }
            }
        } catch (Exception ignored) {}
        return null;
    }

    private void clearPendingApk() {
        setPendingApk(null, null);
    }

    private long getCurrentVersionCode() {
        try {
            PackageInfo pInfo = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return pInfo.getLongVersionCode();
            } else {
                return pInfo.versionCode;
            }
        } catch (Exception e) {
            return 0;
        }
    }

    private long getApkVersionCode(PackageInfo pInfo) {
        if (pInfo == null) return -1;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return pInfo.getLongVersionCode();
        } else {
            return pInfo.versionCode;
        }
    }

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            String pkgName = ctx.getPackageName();
            PackageInfo pInfo = ctx.getPackageManager().getPackageInfo(pkgName, 0);
            long versionCode = getApkVersionCode(pInfo);
            String versionName = pInfo.versionName != null ? pInfo.versionName : "1.0.0";

            JSObject ret = new JSObject();
            ret.put("packageName", pkgName);
            ret.put("versionName", versionName);
            ret.put("versionCode", versionCode);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to read app package info: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void canInstallPackages(PluginCall call) {
        boolean allowed = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            allowed = getContext().getPackageManager().canRequestPackageInstalls();
        }
        JSObject ret = new JSObject();
        ret.put("allowed", allowed);
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Context ctx = getContext();
            if (ctx == null) {
                if (call != null) call.reject("Context is null");
                return;
            }
            boolean launched = false;
            try {
                Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                launched = true;
            } catch (Exception ignored) {}

            if (!launched) {
                try {
                    Intent genericIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                    genericIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(genericIntent);
                    launched = true;
                } catch (Exception ignored) {}
            }

            if (!launched) {
                try {
                    Intent secIntent = new Intent(Settings.ACTION_SECURITY_SETTINGS);
                    secIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(secIntent);
                    launched = true;
                } catch (Exception e) {
                    if (call != null) {
                        call.reject("Failed to open unknown app sources settings: " + e.getMessage(), e);
                        return;
                    }
                }
            }
        }
        if (call != null) {
            call.resolve();
        }
    }

    @PluginMethod
    public void installPendingApk(PluginCall call) {
        File updatesDir = new File(getContext().getCacheDir(), "updates");
        File apkFile = getPendingApkFile();
        if (apkFile == null || !apkFile.exists()) {
            apkFile = new File(updatesDir, "zinapse_update.apk");
        }

        String callSha = normalizeSha256(call.getString("sha256"));
        String expectedSha = callSha != null ? callSha : getPendingApkSha256();

        if (apkFile.exists() && apkFile.length() > 512 * 1024) {
            if (expectedSha != null && !verifyFileSha256(apkFile, expectedSha)) {
                deleteQuietly(apkFile);
                clearPendingApk();
                JSObject res = new JSObject();
                res.put("status", "invalid_apk");
                call.resolve(res);
                return;
            }

            PackageInfo pInfo = getContext().getPackageManager().getPackageArchiveInfo(apkFile.getAbsolutePath(), 0);
            if (pInfo == null || !getContext().getPackageName().equals(pInfo.packageName)) {
                deleteQuietly(apkFile);
                clearPendingApk();
                JSObject res = new JSObject();
                res.put("status", "invalid_apk");
                call.resolve(res);
                return;
            }

            long currentVersion = getCurrentVersionCode();
            long newVersion = getApkVersionCode(pInfo);
            if (newVersion <= currentVersion) {
                clearPendingApk();
                JSObject res = new JSObject();
                res.put("status", "version_not_newer");
                call.resolve(res);
                return;
            }

            boolean canInstall = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                canInstall = getContext().getPackageManager().canRequestPackageInstalls();
            }

            if (canInstall) {
                if (triggerInstallIntent(apkFile)) {
                    clearPendingApk();
                    JSObject res = new JSObject();
                    res.put("status", "installing");
                    call.resolve(res);
                } else {
                    setPendingApk(apkFile, expectedSha);
                    JSObject res = new JSObject();
                    res.put("status", "install_failed");
                    call.resolve(res);
                }
            } else {
                setPendingApk(apkFile, expectedSha);
                notifyListeners("permissionRequired", new JSObject());
                openInstallPermissionSettings(null);
                JSObject res = new JSObject();
                res.put("status", "permission_required");
                call.resolve(res);
            }
        } else {
            clearPendingApk();
            JSObject res = new JSObject();
            res.put("status", "not_found");
            call.resolve(res);
        }
    }

    private boolean isTrustedInitialUrl(URL url) {
        if (url == null || !"https".equalsIgnoreCase(url.getProtocol())) return false;
        String host = url.getHost();
        if (host == null || !host.toLowerCase(Locale.ROOT).equals(TRUSTED_GITHUB_HOST)) return false;
        String path = url.getPath();
        return path != null && !path.contains("..") && path.startsWith(TRUSTED_GITHUB_PREFIX);
    }

    private boolean isTrustedRedirectUrl(URL url) {
        if (url == null || !"https".equalsIgnoreCase(url.getProtocol())) return false;
        String host = url.getHost();
        if (host == null) return false;
        String lower = host.toLowerCase(Locale.ROOT);
        for (String allowed : TRUSTED_REDIRECT_HOSTS) {
            if (lower.equals(allowed)) {
                String path = url.getPath();
                if (path != null && path.contains("..")) return false;
                if (lower.equals(TRUSTED_GITHUB_HOST)) {
                    return path != null && path.startsWith(TRUSTED_GITHUB_PREFIX);
                }
                return true;
            }
        }
        return false;
    }

    private static String normalizeSha256(String rawSha256) {
        if (rawSha256 == null) return null;
        String normalized = rawSha256.trim().toLowerCase(Locale.ROOT);
        if (!normalized.matches("^[0-9a-f]{64}$")) {
            return null;
        }
        return normalized;
    }

    private boolean verifyFileSha256(File file, String expectedSha256) {
        String normalizedExpected = normalizeSha256(expectedSha256);
        if (file == null || !file.exists() || normalizedExpected == null) {
            return false;
        }
        try {
            String actual = computeFileSha256(file);
            return normalizedExpected.equals(actual);
        } catch (Exception e) {
            return false;
        }
    }

    private static String computeFileSha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        FileInputStream input = new FileInputStream(file);
        try {
            byte[] buffer = new byte[8192];
            int bytesRead;
            while ((bytesRead = input.read(buffer)) != -1) {
                digest.update(buffer, 0, bytesRead);
            }
        } finally {
            try {
                input.close();
            } catch (Exception ignored) {}
        }
        return toHexLower(digest.digest());
    }

    private static String toHexLower(byte[] bytes) {
        StringBuilder hex = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            hex.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        }
        return hex.toString();
    }

    private static void deleteQuietly(File file) {
        if (file == null || !file.exists()) return;
        try {
            file.delete();
        } catch (Exception ignored) {}
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("URL is required");
            return;
        }

        if (!url.toLowerCase(Locale.ROOT).startsWith("https://")) {
            call.reject("Only secure HTTPS download URLs are permitted");
            return;
        }

        final String expectedSha256 = normalizeSha256(call.getString("sha256"));

        if (!isDownloading.compareAndSet(false, true)) {
            call.reject("Download is already in progress");
            return;
        }

        Context ctx = getContext();
        if (ctx == null) {
            isDownloading.set(false);
            call.reject("Context is not available");
            return;
        }

        downloadExecutor.execute(() -> {
            File updatesDir = new File(ctx.getCacheDir(), "updates");
            if (!updatesDir.exists()) {
                updatesDir.mkdirs();
            }

            File tempApkFile = new File(updatesDir, "zinapse_update.tmp");
            File finalApkFile = new File(updatesDir, "zinapse_update.apk");
            HttpURLConnection conn = null;
            InputStream in = null;
            FileOutputStream out = null;

            try {
                String targetUrl = url;
                int redirects = 0;

                while (redirects < 5) {
                    URL downloadUrl = new URL(targetUrl);
                    String host = downloadUrl.getHost();
                    if (!targetUrl.toLowerCase(Locale.ROOT).startsWith("https://")) {
                        call.reject("Insecure redirect to HTTP is not permitted");
                        return;
                    }
                    boolean trusted = redirects == 0
                        ? isTrustedInitialUrl(downloadUrl)
                        : isTrustedRedirectUrl(downloadUrl);
                    if (!trusted) {
                        call.reject("Untrusted download domain or path: " + host);
                        return;
                    }

                    conn = (HttpURLConnection) downloadUrl.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("User-Agent", "zinapse-updater/1.0");
                    conn.connect();

                    int responseCode = conn.getResponseCode();
                    if (responseCode == HttpURLConnection.HTTP_MOVED_PERM
                            || responseCode == HttpURLConnection.HTTP_MOVED_TEMP
                            || responseCode == HttpURLConnection.HTTP_SEE_OTHER
                            || responseCode == 307
                            || responseCode == 308) {
                        String location = conn.getHeaderField("Location");
                        if (location != null && !location.isEmpty()) {
                            URL base = new URL(targetUrl);
                            targetUrl = new URL(base, location).toExternalForm();
                            conn.disconnect();
                            redirects++;
                            continue;
                        }
                    }

                    if (responseCode < 200 || responseCode >= 300) {
                        call.reject("HTTP download failed with response code: " + responseCode);
                        return;
                    }
                    break;
                }

                if (redirects >= 5) {
                    call.reject("Too many redirects while downloading update");
                    return;
                }

                long totalBytes = conn.getContentLengthLong();
                in = conn.getInputStream();
                out = new FileOutputStream(tempApkFile);

                byte[] buffer = new byte[8192];
                long downloadedBytes = 0;
                long lastProgressNotifyTime = 0;
                int lastPercent = -1;
                int bytesRead;

                while ((bytesRead = in.read(buffer)) != -1) {
                    out.write(buffer, 0, bytesRead);
                    downloadedBytes += bytesRead;

                    long now = System.currentTimeMillis();
                    int percent = totalBytes > 0 ? (int) ((downloadedBytes * 100) / totalBytes) : -1;

                    if (now - lastProgressNotifyTime >= 100 || percent != lastPercent) {
                        lastProgressNotifyTime = now;
                        lastPercent = percent;

                        JSObject progressData = new JSObject();
                        progressData.put("percent", percent >= 0 ? percent : 0);
                        progressData.put("downloadedBytes", downloadedBytes);
                        progressData.put("totalBytes", totalBytes);
                        notifyListeners("downloadProgress", progressData);
                    }
                }

                out.flush();
                out.close();
                out = null;
                in.close();
                in = null;

                if (!tempApkFile.exists() || tempApkFile.length() == 0) {
                    call.reject("Downloaded APK file is empty or missing");
                    return;
                }

                if (finalApkFile.exists()) {
                    try {
                        finalApkFile.delete();
                    } catch (Exception ignored) {}
                }
                if (!tempApkFile.renameTo(finalApkFile)) {
                    call.reject("Failed to finalize downloaded APK file");
                    return;
                }

                if (expectedSha256 != null) {
                    String actualSha256;
                    try {
                        actualSha256 = computeFileSha256(finalApkFile);
                    } catch (Exception hashError) {
                        deleteQuietly(finalApkFile);
                        deleteQuietly(tempApkFile);
                        call.reject("APK checksum verification failed: " + hashError.getMessage(), hashError);
                        return;
                    }
                    if (!expectedSha256.equals(actualSha256)) {
                        Log.w(TAG, "APK checksum mismatch");
                        deleteQuietly(finalApkFile);
                        deleteQuietly(tempApkFile);
                        call.reject("APK checksum mismatch: integrity verification failed");
                        return;
                    }
                    Log.i(TAG, "APK SHA-256 verified");
                }

                PackageInfo pkgInfo = getContext().getPackageManager().getPackageArchiveInfo(finalApkFile.getAbsolutePath(), 0);
                if (pkgInfo == null || !getContext().getPackageName().equals(pkgInfo.packageName)) {
                    finalApkFile.delete();
                    call.reject("Downloaded file is not a valid APK for " + getContext().getPackageName());
                    return;
                }

                long currentVersionCode = getCurrentVersionCode();
                long newVersionCode = getApkVersionCode(pkgInfo);
                if (newVersionCode <= currentVersionCode) {
                    finalApkFile.delete();
                    call.reject("Downloaded APK version (" + newVersionCode + ") is not newer than current installed version (" + currentVersionCode + ")");
                    return;
                }

                boolean canInstall = true;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    canInstall = getContext().getPackageManager().canRequestPackageInstalls();
                }

                if (canInstall) {
                    if (triggerInstallIntent(finalApkFile)) {
                        clearPendingApk();
                        JSObject res = new JSObject();
                        res.put("status", "installing");
                        call.resolve(res);
                    } else {
                        setPendingApk(finalApkFile, expectedSha256);
                        JSObject res = new JSObject();
                        res.put("status", "install_failed");
                        call.resolve(res);
                    }
                } else {
                    setPendingApk(finalApkFile, expectedSha256);
                    notifyListeners("permissionRequired", new JSObject());
                    openInstallPermissionSettings(null);
                    JSObject res = new JSObject();
                    res.put("status", "permission_required");
                    call.resolve(res);
                }
            } catch (Exception e) {
                if (tempApkFile.exists()) {
                    try {
                        tempApkFile.delete();
                    } catch (Exception ignored) {}
                }
                call.reject("Download failed: " + e.getMessage(), e);
            } finally {
                isDownloading.set(false);
                if (in != null) {
                    try { in.close(); } catch (Exception ignored) {}
                }
                if (out != null) {
                    try { out.close(); } catch (Exception ignored) {}
                }
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                }
            }
        });
    }

    private boolean triggerInstallIntent(File apkFile) {
        try {
            Context context = getContext();
            Uri apkUri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apkFile);
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            installIntent.setClipData(ClipData.newRawUri("", apkUri));

            for (String installerPackage : INSTALLER_PACKAGES) {
                try {
                    context.grantUriPermission(installerPackage, apkUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (Exception ignored) {}
            }

            try {
                android.content.pm.PackageManager pm = context.getPackageManager();
                java.util.List<android.content.pm.ResolveInfo> resolveInfoList = pm.queryIntentActivities(installIntent, android.content.pm.PackageManager.MATCH_DEFAULT_ONLY);
                for (android.content.pm.ResolveInfo resolveInfo : resolveInfoList) {
                    if (resolveInfo.activityInfo != null && resolveInfo.activityInfo.packageName != null) {
                        context.grantUriPermission(resolveInfo.activityInfo.packageName, apkUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    }
                }
            } catch (Exception ignored) {}

            JSObject startData = new JSObject();
            startData.put("apkName", apkFile.getName());
            notifyListeners("installStarted", startData);

            context.startActivity(installIntent);
            return true;
        } catch (Exception e) {
            JSObject errorData = new JSObject();
            errorData.put("message", e.getMessage() != null ? e.getMessage() : "Не удалось запустить установщик Android");
            notifyListeners("installError", errorData);
            return false;
        }
    }

    @PluginMethod
    public void openInBrowser(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.toLowerCase(Locale.ROOT).startsWith("https://")) {
            call.reject("Only HTTPS URLs are permitted");
            return;
        }
        try {
            URL target = new URL(url);
            if (!isTrustedRedirectUrl(target)) {
                call.reject("Untrusted domain or path: " + target.getHost());
                return;
            }
            Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(browserIntent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Не удалось открыть браузер: " + e.getMessage(), e);
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        File apkFile = getPendingApkFile();
        if (apkFile != null && apkFile.exists()) {
            boolean canInstall = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                canInstall = getContext().getPackageManager().canRequestPackageInstalls();
            }
            if (canInstall) {
                String expectedSha = getPendingApkSha256();
                if (expectedSha != null && !verifyFileSha256(apkFile, expectedSha)) {
                    deleteQuietly(apkFile);
                    clearPendingApk();
                    JSObject errorData = new JSObject();
                    errorData.put("message", "APK checksum verification failed before deferred install");
                    notifyListeners("installError", errorData);
                    return;
                }
                PackageInfo pInfo = getContext().getPackageManager().getPackageArchiveInfo(apkFile.getAbsolutePath(), 0);
                if (pInfo != null && getContext().getPackageName().equals(pInfo.packageName)) {
                    long currentVersion = getCurrentVersionCode();
                    long newVersion = getApkVersionCode(pInfo);
                    if (newVersion > currentVersion) {
                        if (triggerInstallIntent(apkFile)) {
                            clearPendingApk();
                        }
                        return;
                    }
                }
                clearPendingApk();
            }
        }
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        downloadExecutor.shutdownNow();
    }
}
