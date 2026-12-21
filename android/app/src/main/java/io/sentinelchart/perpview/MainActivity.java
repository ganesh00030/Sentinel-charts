package io.sentinelchart.perpview;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SentinelDevicePlugin.class);
        super.onCreate(savedInstanceState);
        Context appCtx = getApplicationContext();
        AlertNotificationHelper.ensureChannel(appCtx);
        AlertNotificationHelper.clearLegacyMonitorNotification(appCtx);
        try {
            AlertPollJobService.schedule(appCtx);
            BackgroundAlertStreamManager.startOrRefresh(appCtx);
        } catch (Throwable ignored) {
            // Non-fatal
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        AlertNotificationHelper.setAppInForeground(true);
        Context appCtx = getApplicationContext();
        AlertNotificationHelper.clearLegacyMonitorNotification(appCtx);
        try {
            if (
                AlertPollJobService.hasCredentials(appCtx) &&
                AlertNotificationHelper.isBackgroundSyncEnabled(appCtx)
            ) {
                AlertPollJobService.schedule(appCtx);
                BackgroundAlertStreamManager.startOrRefresh(appCtx);
            }
        } catch (Throwable ignored) {
            // Non-fatal
        }
    }

    @Override
    public void onPause() {
        AlertNotificationHelper.setAppInForeground(false);
        Context appCtx = getApplicationContext();
        try {
            if (
                AlertPollJobService.hasCredentials(appCtx) &&
                AlertNotificationHelper.isBackgroundSyncEnabled(appCtx)
            ) {
                AlertPollJobService.schedule(appCtx);
                BackgroundAlertStreamManager.startOrRefresh(appCtx);
            }
        } catch (Throwable ignored) {
            // Non-fatal
        }
        super.onPause();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }

    @Override
    public void onStop() {
        super.onStop();
        Context appCtx = getApplicationContext();
        try {
            if (
                AlertPollJobService.hasCredentials(appCtx) &&
                AlertNotificationHelper.isBackgroundSyncEnabled(appCtx)
            ) {
                AlertPollJobService.schedule(appCtx);
            }
        } catch (Throwable ignored) {
            // Non-fatal
        }
    }

    @Override
    public void onDestroy() {
        AlertNotificationHelper.setAppInForeground(false);
        super.onDestroy();
    }

    @CapacitorPlugin(
        name = "SentinelDevice",
        permissions = {
            @Permission(
                strings = { Manifest.permission.POST_NOTIFICATIONS },
                alias = SentinelDevicePlugin.NOTIFICATIONS_ALIAS
            ),
            @Permission(
                strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE },
                alias = SentinelDevicePlugin.STORAGE_ALIAS
            )
        }
    )
    public static class SentinelDevicePlugin extends Plugin {
        static final String NOTIFICATIONS_ALIAS = "notifications";
        static final String STORAGE_ALIAS = "storage";
        private static final String AUTH_PREFS = AlertNotificationHelper.AUTH_PREFS;
        private static final String AUTH_TOKEN_KEY = AlertNotificationHelper.AUTH_TOKEN_KEY;
        private static final String API_BASE_URL_KEY = AlertNotificationHelper.API_BASE_URL_KEY;
        private static final int MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024;
        private static final long MAX_APK_BYTES = 200L * 1024L * 1024L;
        private static final ExecutorService UPDATE_DOWNLOAD_EXECUTOR = Executors.newSingleThreadExecutor();
        private static final AtomicBoolean UPDATE_DOWNLOAD_IN_FLIGHT = new AtomicBoolean(false);

        @Override
        public void load() {
            Context ctx = getContext();
            AlertNotificationHelper.ensureChannel(ctx);
            AlertNotificationHelper.clearLegacyMonitorNotification(ctx);
        }

        @PluginMethod
        public void isFcmConfigured(PluginCall call) {
            boolean configured = AlertNotificationHelper.isFcmConfigured(getContext());
            JSObject result = new JSObject();
            result.put("configured", configured);
            call.resolve(result);
        }

        @PluginMethod
        public void checkNotificationPermission(PluginCall call) {
            resolveNotificationPermissionState(call);
        }

        @PluginMethod
        public void requestNotificationPermission(PluginCall call) {
            Context ctx = getContext();
            AlertNotificationHelper.ensureChannel(ctx);
            AlertNotificationHelper.clearLegacyMonitorNotification(ctx);
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || getPermissionState(NOTIFICATIONS_ALIAS) == PermissionState.GRANTED) {
                if (ctx != null) {
                    BackgroundAlertStreamManager.startOrRefresh(ctx.getApplicationContext());
                }
                resolveNotificationPermissionState(call);
                return;
            }
            requestPermissionForAlias(NOTIFICATIONS_ALIAS, call, "notificationsPermissionCallback");
        }

        @PermissionCallback
        private void notificationsPermissionCallback(PluginCall call) {
            Context ctx = getContext();
            if (ctx != null && AlertNotificationHelper.areNotificationsEnabled(ctx)) {
                Context appCtx = ctx.getApplicationContext();
                AlertPollJobService.schedule(appCtx);
                BackgroundAlertStreamManager.startOrRefresh(appCtx);
            }
            resolveNotificationPermissionState(call);
        }

        private void resolveNotificationPermissionState(PluginCall call) {
            Context ctx = getContext();
            boolean enabled = AlertNotificationHelper.areNotificationsEnabled(ctx);
            String state = enabled ? "granted" : "prompt";
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !enabled) {
                PermissionState capState = getPermissionState(NOTIFICATIONS_ALIAS);
                if (capState == PermissionState.DENIED) {
                    state = "denied";
                }
            }
            JSObject result = new JSObject();
            result.put("granted", enabled);
            result.put("enabled", enabled);
            result.put("state", state);
            call.resolve(result);
        }

        @PluginMethod
        public void showAlertNotification(PluginCall call) {
            Context ctx = getContext();
            String id = call.getString("id", "");
            String title = call.getString("title", "SENTINEL Alert");
            String body = call.getString("body", "");
            String symbol = call.getString("symbol", "");
            String triggeredAt = call.getString("triggeredAt", "");
            AlertNotificationHelper.seedLastPollIsoIfEmpty(ctx, triggeredAt);
            boolean shown = AlertNotificationHelper.showNotification(ctx, id, title, body, symbol);
            JSObject result = new JSObject();
            result.put("shown", shown);
            call.resolve(result);
        }

        @PluginMethod
        public void configureBackgroundAlertSync(PluginCall call) {
            boolean configured = false;
            try {
                Context ctx = getContext();
                if (ctx != null) {
                    Context appCtx = ctx.getApplicationContext();
                    String apiBaseUrl = call.getString("apiBaseUrl", "");
                    String token = call.getString("token", null);
                    boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
                    SharedPreferences prefs = ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE);
                    SharedPreferences.Editor editor = prefs.edit();
                    if (apiBaseUrl != null && !apiBaseUrl.trim().isEmpty()) {
                        editor.putString(API_BASE_URL_KEY, apiBaseUrl.trim().replaceAll("/+$", ""));
                    }
                    if (token != null && !token.trim().isEmpty()) {
                        editor.putString(AUTH_TOKEN_KEY, token.trim());
                    }
                    editor.putBoolean(AlertNotificationHelper.BG_SYNC_ENABLED_KEY, enabled);
                    editor.commit();

                    if (enabled && AlertPollJobService.hasCredentials(appCtx)) {
                        AlertPollJobService.schedule(appCtx);
                        BackgroundAlertStreamManager.startOrRefresh(appCtx);
                        configured = true;
                    } else if (!enabled) {
                        AlertPollJobService.cancel(appCtx);
                    }
                }
            } catch (Throwable ignored) {
                configured = false;
            }
            JSObject result = new JSObject();
            result.put("configured", configured);
            call.resolve(result);
        }

        @PluginMethod
        public void getBackgroundAlertDiagnostics(PluginCall call) {
            JSObject result = new JSObject();
            try {
                Context ctx = getContext();
                if (ctx != null) {
                    SharedPreferences alertPrefs =
                        ctx.getSharedPreferences(AlertNotificationHelper.ALERTS_PREFS, Context.MODE_PRIVATE);
                    result.put("hasCredentials", AlertPollJobService.hasCredentials(ctx));
                    result.put("notificationsEnabled", AlertNotificationHelper.areNotificationsEnabled(ctx));
                    result.put("ignoringBatteryOptimizations", AlertNotificationHelper.isIgnoringBatteryOptimizations(ctx));
                    result.put("foregroundServiceActive", BackgroundAlertStreamManager.isRunning());
                    result.put("exactAlarmAllowed", AlertNotificationHelper.canScheduleExactAlarms(ctx));
                    result.put("lastPollAtMs", alertPrefs.getLong(AlertNotificationHelper.LAST_POLL_AT_MS_KEY, 0L));
                    result.put("lastPollHttpCode", alertPrefs.getInt(AlertNotificationHelper.LAST_POLL_HTTP_CODE_KEY, 0));
                    result.put("lastPollError", alertPrefs.getString(AlertNotificationHelper.LAST_POLL_ERROR_KEY, ""));
                    result.put("lastPollDelivered", alertPrefs.getInt(AlertNotificationHelper.LAST_POLL_DELIVERED_KEY, 0));
                }
            } catch (Throwable ignored) {
                result.put("hasCredentials", false);
            }
            call.resolve(result);
        }

        @PluginMethod
        public void openBatteryOptimizationSettings(PluginCall call) {
            boolean opened = false;
            try {
                Context ctx = getContext();
                Activity activity = getActivity();
                if (ctx != null && activity != null) {
                    if (
                        Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                        !AlertNotificationHelper.isIgnoringBatteryOptimizations(ctx)
                    ) {
                        try {
                            Intent reqIntent = new Intent(
                                Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                Uri.parse("package:" + ctx.getPackageName())
                            );
                            activity.startActivity(reqIntent);
                            opened = true;
                        } catch (Throwable ignored) {
                            // Fall through to battery optimization list or app info
                        }
                    }
                    if (!opened && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        try {
                            Intent listIntent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                            activity.startActivity(listIntent);
                            opened = true;
                        } catch (Throwable ignored) {
                            // Fall through to app details
                        }
                    }
                    if (!opened) {
                        Intent appInfoIntent = new Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:" + ctx.getPackageName())
                        );
                        activity.startActivity(appInfoIntent);
                        opened = true;
                    }
                }
            } catch (Throwable ignored) {
                opened = false;
            }
            JSObject result = new JSObject();
            result.put("opened", opened);
            call.resolve(result);
        }

        @PluginMethod
        public void openExactAlarmSettings(PluginCall call) {
            boolean opened = false;
            try {
                Context ctx = getContext();
                Activity activity = getActivity();
                if (ctx != null && activity != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        try {
                            Intent alarmIntent = new Intent(
                                Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                                Uri.parse("package:" + ctx.getPackageName())
                            );
                            activity.startActivity(alarmIntent);
                            opened = true;
                        } catch (Throwable ignored) {
                            // Fall through to app info
                        }
                    }
                    if (!opened) {
                        Intent appInfoIntent = new Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:" + ctx.getPackageName())
                        );
                        activity.startActivity(appInfoIntent);
                        opened = true;
                    }
                }
            } catch (Throwable ignored) {
                opened = false;
            }
            JSObject result = new JSObject();
            result.put("opened", opened);
            call.resolve(result);
        }

        @PluginMethod
        public void saveAuthToken(PluginCall call) {
            boolean saved = false;
            try {
                Context ctx = getContext();
                String token = call.getString("token");
                if (ctx != null) {
                    Context appCtx = ctx.getApplicationContext();
                    SharedPreferences prefs = ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE);
                    SharedPreferences.Editor editor = prefs.edit();
                    if (token == null || token.trim().isEmpty()) {
                        editor.remove(AUTH_TOKEN_KEY);
                        AlertPollJobService.cancel(appCtx);
                    } else {
                        editor.putString(AUTH_TOKEN_KEY, token.trim());
                        String existingUrl = prefs.getString(API_BASE_URL_KEY, null);
                        if (
                            (existingUrl == null || existingUrl.trim().isEmpty()) &&
                            !AlertNotificationHelper.DEFAULT_API_BASE_URL.isEmpty()
                        ) {
                            editor.putString(API_BASE_URL_KEY, AlertNotificationHelper.DEFAULT_API_BASE_URL);
                        }
                    }
                    saved = editor.commit();
                    if (saved && token != null && !token.trim().isEmpty()) {
                        if (AlertNotificationHelper.isBackgroundSyncEnabled(appCtx)) {
                            AlertPollJobService.schedule(appCtx);
                            BackgroundAlertStreamManager.startOrRefresh(appCtx);
                        }
                    }
                }
            } catch (Throwable ignored) {
                saved = false;
            }
            JSObject result = new JSObject();
            result.put("saved", saved);
            call.resolve(result);
        }

        @PluginMethod
        public void getAuthToken(PluginCall call) {
            String token = null;
            try {
                Context ctx = getContext();
                if (ctx != null) {
                    SharedPreferences prefs = ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE);
                    String raw = prefs.getString(AUTH_TOKEN_KEY, null);
                    if (raw != null && !raw.trim().isEmpty()) {
                        token = raw.trim();
                    }
                }
            } catch (Throwable ignored) {
                token = null;
            }
            JSObject result = new JSObject();
            result.put("token", token);
            call.resolve(result);
        }

        @PluginMethod
        public void clearAuthToken(PluginCall call) {
            boolean cleared = false;
            try {
                Context ctx = getContext();
                if (ctx != null) {
                    SharedPreferences prefs = ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE);
                    cleared = prefs.edit().remove(AUTH_TOKEN_KEY).commit();
                    AlertPollJobService.cancel(ctx.getApplicationContext());
                }
            } catch (Throwable ignored) {
                cleared = false;
            }
            JSObject result = new JSObject();
            result.put("cleared", cleared);
            call.resolve(result);
        }

        private static byte[] decodePngDataUrl(String dataUrl) {
            if (dataUrl == null || dataUrl.isEmpty()) return null;
            String trimmed = dataUrl.trim();
            if (!trimmed.startsWith("data:image/")) return null;
            int commaIdx = trimmed.indexOf(',');
            if (commaIdx <= 0 || commaIdx >= trimmed.length() - 1) return null;
            String header = trimmed.substring(0, commaIdx).toLowerCase();
            if (!header.contains(";base64")) return null;
            String b64 = trimmed.substring(commaIdx + 1);
            byte[] decoded = Base64.decode(b64, Base64.DEFAULT);
            if (decoded == null || decoded.length == 0 || decoded.length > MAX_SNAPSHOT_BYTES) {
                return null;
            }
            return decoded;
        }

        private static String sanitizePngFilename(String rawName) {
            String base = rawName != null ? rawName.trim() : "";
            base = base.replaceAll("[^a-zA-Z0-9._-]", "_");
            while (base.startsWith(".")) {
                base = base.substring(1);
            }
            if (base.isEmpty()) {
                base = "sentinel-chart-" + System.currentTimeMillis() + ".png";
            }
            if (!base.toLowerCase().endsWith(".png")) {
                base = base + ".png";
            }
            if (base.length() > 96) {
                base = base.substring(0, 92) + ".png";
            }
            return base;
        }

        @PluginMethod
        public void saveSnapshotToGallery(PluginCall call) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                && getPermissionState(STORAGE_ALIAS) != PermissionState.GRANTED) {
                requestPermissionForAlias(STORAGE_ALIAS, call, "saveSnapshotStorageCallback");
                return;
            }
            performSaveSnapshotToGallery(call);
        }

        @PermissionCallback
        private void saveSnapshotStorageCallback(PluginCall call) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                && getPermissionState(STORAGE_ALIAS) != PermissionState.GRANTED) {
                call.reject("Storage permission denied. Allow storage permission to save to Gallery.");
                return;
            }
            performSaveSnapshotToGallery(call);
        }

        @SuppressWarnings("deprecation")
        private void performSaveSnapshotToGallery(PluginCall call) {
            Context ctx = getContext();
            if (ctx == null) {
                call.reject("Android context unavailable.");
                return;
            }
            byte[] pngBytes = decodePngDataUrl(call.getString("dataUrl", ""));
            if (pngBytes == null) {
                call.reject("Snapshot image data is empty or invalid.");
                return;
            }
            String filename = sanitizePngFilename(call.getString("filename", "sentinel-chart.png"));

            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = ctx.getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Images.Media.DISPLAY_NAME, filename);
                    values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                    values.put(
                        MediaStore.Images.Media.RELATIVE_PATH,
                        Environment.DIRECTORY_PICTURES + File.separator + "Sentinel Chart"
                    );
                    values.put(MediaStore.Images.Media.IS_PENDING, 1);

                    Uri collection = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                    Uri itemUri = resolver.insert(collection, values);
                    if (itemUri == null) {
                        call.reject("Could not create MediaStore gallery entry.");
                        return;
                    }
                    try (OutputStream out = resolver.openOutputStream(itemUri)) {
                        if (out == null) {
                            resolver.delete(itemUri, null, null);
                            call.reject("Could not open gallery output stream.");
                            return;
                        }
                        out.write(pngBytes);
                        out.flush();
                    } catch (Throwable writeErr) {
                        resolver.delete(itemUri, null, null);
                        throw writeErr;
                    }
                    values.clear();
                    values.put(MediaStore.Images.Media.IS_PENDING, 0);
                    resolver.update(itemUri, values, null, null);

                    JSObject result = new JSObject();
                    result.put("saved", true);
                    result.put("uri", itemUri.toString());
                    result.put("location", "Pictures/Sentinel Chart");
                    call.resolve(result);
                    return;
                }

                File picturesDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES);
                File appPicturesDir = new File(picturesDir, "Sentinel Chart");
                if (!appPicturesDir.exists() && !appPicturesDir.mkdirs()) {
                    call.reject("Could not create Pictures/Sentinel Chart directory.");
                    return;
                }
                File outFile = new File(appPicturesDir, filename);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(pngBytes);
                    fos.flush();
                }
                MediaScannerConnection.scanFile(
                    ctx.getApplicationContext(),
                    new String[] { outFile.getAbsolutePath() },
                    new String[] { "image/png" },
                    null
                );

                JSObject result = new JSObject();
                result.put("saved", true);
                result.put("uri", Uri.fromFile(outFile).toString());
                result.put("location", "Pictures/Sentinel Chart");
                call.resolve(result);
            } catch (Throwable err) {
                call.reject("Failed to save snapshot to Gallery: " + err.getMessage());
            }
        }

        private static String sanitizeJsonFilename(String rawName) {
            String base = rawName != null ? rawName.trim() : "";
            base = base.replaceAll("[^a-zA-Z0-9._-]", "_");
            while (base.startsWith(".")) {
                base = base.substring(1);
            }
            if (base.isEmpty()) {
                base = "sentinel-backup-" + System.currentTimeMillis() + ".json";
            }
            if (!base.toLowerCase().endsWith(".json")) {
                base = base + ".json";
            }
            if (base.length() > 96) {
                base = base.substring(0, 91) + ".json";
            }
            return base;
        }

        @PluginMethod
        public void saveJsonBackupFile(PluginCall call) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                && getPermissionState(STORAGE_ALIAS) != PermissionState.GRANTED) {
                requestPermissionForAlias(STORAGE_ALIAS, call, "saveJsonBackupStorageCallback");
                return;
            }
            performSaveJsonBackupFile(call);
        }

        @PermissionCallback
        private void saveJsonBackupStorageCallback(PluginCall call) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                && getPermissionState(STORAGE_ALIAS) != PermissionState.GRANTED) {
                call.reject("Storage permission denied. Allow storage permission to save JSON backup.");
                return;
            }
            performSaveJsonBackupFile(call);
        }

        @SuppressWarnings("deprecation")
        private void performSaveJsonBackupFile(PluginCall call) {
            Context ctx = getContext();
            if (ctx == null) {
                call.reject("Android context unavailable.");
                return;
            }
            String jsonText = call.getString("jsonText", "");
            if (jsonText == null || jsonText.trim().isEmpty()) {
                call.reject("JSON backup payload is empty.");
                return;
            }
            byte[] jsonBytes = jsonText.getBytes(StandardCharsets.UTF_8);
            if (jsonBytes.length > MAX_SNAPSHOT_BYTES) {
                call.reject("JSON backup file exceeds maximum size.");
                return;
            }
            String filename = sanitizeJsonFilename(call.getString("filename", "sentinel-backup.json"));

            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = ctx.getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, filename);
                    values.put(MediaStore.Downloads.MIME_TYPE, "application/json");
                    values.put(
                        MediaStore.Downloads.RELATIVE_PATH,
                        Environment.DIRECTORY_DOWNLOADS + File.separator + "Sentinel Chart"
                    );
                    values.put(MediaStore.Downloads.IS_PENDING, 1);

                    Uri collection = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                    Uri itemUri = resolver.insert(collection, values);
                    if (itemUri == null) {
                        call.reject("Could not create Android Downloads entry.");
                        return;
                    }
                    try (OutputStream out = resolver.openOutputStream(itemUri)) {
                        if (out == null) {
                            resolver.delete(itemUri, null, null);
                            call.reject("Could not open Downloads output stream.");
                            return;
                        }
                        out.write(jsonBytes);
                        out.flush();
                    } catch (Throwable writeErr) {
                        resolver.delete(itemUri, null, null);
                        throw writeErr;
                    }
                    values.clear();
                    values.put(MediaStore.Downloads.IS_PENDING, 0);
                    resolver.update(itemUri, values, null, null);

                    JSObject result = new JSObject();
                    result.put("saved", true);
                    result.put("uri", itemUri.toString());
                    result.put("location", "Downloads/Sentinel Chart/" + filename);
                    call.resolve(result);
                    return;
                }

                File downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                File appDownloadsDir = new File(downloadsDir, "Sentinel Chart");
                if (!appDownloadsDir.exists() && !appDownloadsDir.mkdirs()) {
                    call.reject("Could not create Downloads/Sentinel Chart directory.");
                    return;
                }
                File outFile = new File(appDownloadsDir, filename);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(jsonBytes);
                    fos.flush();
                }
                MediaScannerConnection.scanFile(
                    ctx.getApplicationContext(),
                    new String[] { outFile.getAbsolutePath() },
                    new String[] { "application/json" },
                    null
                );

                JSObject result = new JSObject();
                result.put("saved", true);
                result.put("uri", Uri.fromFile(outFile).toString());
                result.put("location", "Downloads/Sentinel Chart/" + filename);
                call.resolve(result);
            } catch (Throwable err) {
                call.reject("Failed to save JSON backup: " + err.getMessage());
            }
        }

        @PluginMethod
        public void shareSnapshotImage(PluginCall call) {
            Context ctx = getContext();
            Activity activity = getActivity();
            if (ctx == null || activity == null) {
                call.reject("Android activity unavailable for sharing.");
                return;
            }
            byte[] pngBytes = decodePngDataUrl(call.getString("dataUrl", ""));
            if (pngBytes == null) {
                call.reject("Snapshot image data is empty or invalid.");
                return;
            }
            String filename = sanitizePngFilename(call.getString("filename", "sentinel-chart.png"));
            String title = call.getString("title", "Sentinel Chart Snapshot");
            String text = call.getString("text", "");

            try {
                File snapshotsDir = new File(ctx.getCacheDir(), "snapshots");
                if (!snapshotsDir.exists() && !snapshotsDir.mkdirs()) {
                    call.reject("Could not prepare snapshot cache folder.");
                    return;
                }
                long cutoffMs = System.currentTimeMillis() - 3600_000L;
                File[] existingFiles = snapshotsDir.listFiles();
                if (existingFiles != null) {
                    for (File f : existingFiles) {
                        if (f.isFile() && f.lastModified() < cutoffMs) {
                            //noinspection ResultOfMethodCallIgnored
                            f.delete();
                        }
                    }
                }

                File outFile = new File(snapshotsDir, filename);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(pngBytes);
                    fos.flush();
                }

                Uri contentUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    outFile
                );

                Intent shareIntent = new Intent(Intent.ACTION_SEND);
                shareIntent.setType("image/png");
                shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                if (title != null && !title.trim().isEmpty()) {
                    shareIntent.putExtra(Intent.EXTRA_SUBJECT, title.trim());
                }
                if (text != null && !text.trim().isEmpty()) {
                    shareIntent.putExtra(Intent.EXTRA_TEXT, text.trim());
                }
                shareIntent.setClipData(ClipData.newUri(ctx.getContentResolver(), filename, contentUri));
                shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                Intent chooser = Intent.createChooser(
                    shareIntent,
                    title != null && !title.trim().isEmpty() ? title.trim() : "Share Chart Snapshot"
                );
                chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                activity.runOnUiThread(() -> {
                    try {
                        activity.startActivity(chooser);
                        JSObject result = new JSObject();
                        result.put("shared", true);
                        call.resolve(result);
                    } catch (Throwable launchErr) {
                        call.reject("No app available to share image: " + launchErr.getMessage());
                    }
                });
            } catch (Throwable err) {
                call.reject("Failed to share snapshot: " + err.getMessage());
            }
        }

        @PluginMethod
        public void copySnapshotImage(PluginCall call) {
            Context ctx = getContext();
            Activity activity = getActivity();
            if (ctx == null || activity == null) {
                call.reject("Android activity unavailable for clipboard copy.");
                return;
            }
            byte[] pngBytes = decodePngDataUrl(call.getString("dataUrl", ""));
            if (pngBytes == null) {
                call.reject("Snapshot image data is empty or invalid.");
                return;
            }
            String filename = sanitizePngFilename(call.getString("filename", "sentinel-pnl.png"));

            try {
                File snapshotsDir = new File(ctx.getCacheDir(), "snapshots");
                if (!snapshotsDir.exists() && !snapshotsDir.mkdirs()) {
                    call.reject("Could not prepare snapshot cache folder.");
                    return;
                }
                long cutoffMs = System.currentTimeMillis() - 3600_000L;
                File[] existingFiles = snapshotsDir.listFiles();
                if (existingFiles != null) {
                    for (File f : existingFiles) {
                        if (f.isFile() && f.lastModified() < cutoffMs) {
                            //noinspection ResultOfMethodCallIgnored
                            f.delete();
                        }
                    }
                }

                File outFile = new File(snapshotsDir, filename);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(pngBytes);
                    fos.flush();
                }

                Uri contentUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    outFile
                );

                activity.runOnUiThread(() -> {
                    try {
                        ClipboardManager clipboard =
                            (ClipboardManager) ctx.getSystemService(Context.CLIPBOARD_SERVICE);
                        if (clipboard == null) {
                            call.reject("Android clipboard service unavailable.");
                            return;
                        }
                        ClipData clip = ClipData.newUri(
                            ctx.getContentResolver(),
                            "Sentinel Snapshot",
                            contentUri
                        );
                        clipboard.setPrimaryClip(clip);
                        JSObject result = new JSObject();
                        result.put("copied", true);
                        call.resolve(result);
                    } catch (Throwable clipErr) {
                        call.reject("Failed to copy image to clipboard: " + clipErr.getMessage());
                    }
                });
            } catch (Throwable err) {
                call.reject("Failed to copy snapshot image: " + err.getMessage());
            }
        }

        @SuppressWarnings("deprecation")
        @PluginMethod
        public void tickHaptic(PluginCall call) {
            boolean performed = false;
            try {
                Context ctx = getContext();
                if (ctx != null) {
                    Vibrator vibrator;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        VibratorManager manager = (VibratorManager) ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                        vibrator = manager != null ? manager.getDefaultVibrator() : null;
                    } else {
                        vibrator = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
                    }
                    if (vibrator != null && vibrator.hasVibrator()) {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK));
                            performed = true;
                        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            vibrator.vibrate(VibrationEffect.createOneShot(4, 40));
                            performed = true;
                        } else {
                            vibrator.vibrate(4);
                            performed = true;
                        }
                    }
                }
            } catch (Throwable ignored) {
                performed = false;
            }
            JSObject result = new JSObject();
            result.put("performed", performed);
            call.resolve(result);
        }

        @SuppressWarnings("deprecation")
        @PluginMethod
        public void getAppVersion(PluginCall call) {
            JSObject result = new JSObject();
            try {
                Context ctx = getContext();
                if (ctx == null) {
                    call.reject("Android context unavailable.");
                    return;
                }
                String pkg = ctx.getPackageName();
                PackageInfo info = ctx.getPackageManager().getPackageInfo(pkg, 0);
                long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : (long) info.versionCode;
                result.put("versionName", info.versionName != null ? info.versionName : "1.0.0");
                result.put("versionCode", versionCode);
                result.put("packageName", pkg);
                call.resolve(result);
            } catch (Throwable err) {
                call.reject("Unable to read installed app version: " + err.getMessage());
            }
        }

        @PluginMethod
        public void canInstallPackages(PluginCall call) {
            Context ctx = getContext();
            boolean allowed = false;
            if (ctx != null) {
                allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                    || ctx.getPackageManager().canRequestPackageInstalls();
            }
            JSObject result = new JSObject();
            result.put("allowed", allowed);
            call.resolve(result);
        }

        @PluginMethod
        public void openInstallUnknownAppsSettings(PluginCall call) {
            boolean opened = false;
            try {
                Context ctx = getContext();
                Activity activity = getActivity();
                if (ctx != null && activity != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        try {
                            Intent intent = new Intent(
                                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + ctx.getPackageName())
                            );
                            activity.startActivity(intent);
                            opened = true;
                        } catch (Throwable ignored) {
                            // Fall through to app details
                        }
                    }
                    if (!opened) {
                        Intent fallback = new Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:" + ctx.getPackageName())
                        );
                        activity.startActivity(fallback);
                        opened = true;
                    }
                }
            } catch (Throwable ignored) {
                opened = false;
            }
            JSObject result = new JSObject();
            result.put("opened", opened);
            call.resolve(result);
        }

        private static boolean isAllowedApkDownloadUrl(String rawUrl) {
            if (rawUrl == null || rawUrl.trim().isEmpty()) {
                return false;
            }
            try {
                URL parsed = new URL(rawUrl.trim());
                if (!"https".equalsIgnoreCase(parsed.getProtocol())) {
                    return false;
                }
                String host = parsed.getHost();
                if (host == null || host.isEmpty()) {
                    return false;
                }
                String normalizedHost = host.toLowerCase(Locale.US);
                return normalizedHost.equals("github.com")
                    || normalizedHost.equals("api.github.com")
                    || normalizedHost.equals("githubusercontent.com")
                    || normalizedHost.endsWith(".githubusercontent.com");
            } catch (Throwable ignored) {
                return false;
            }
        }

        private static String sanitizeApkFilename(String rawFilename) {
            String base = rawFilename == null ? "" : rawFilename.trim();
            int slashIdx = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
            if (slashIdx >= 0 && slashIdx + 1 < base.length()) {
                base = base.substring(slashIdx + 1);
            }
            base = base.replaceAll("[^a-zA-Z0-9._-]", "-");
            if (base.isEmpty() || base.equals(".") || base.equals("..")) {
                base = "sentinel-update.apk";
            }
            if (!base.toLowerCase(Locale.US).endsWith(".apk")) {
                base = base + ".apk";
            }
            return base;
        }

        private void emitApkProgress(int progressPct, long downloadedBytes, long totalBytes, String stage) {
            JSObject ev = new JSObject();
            ev.put("progressPct", progressPct);
            ev.put("downloadedBytes", downloadedBytes);
            ev.put("totalBytes", totalBytes);
            ev.put("stage", stage);
            notifyListeners("apkDownloadProgress", ev);
        }

        @PluginMethod
        public void downloadAndInstallApk(PluginCall call) {
            Context ctx = getContext();
            Activity activity = getActivity();
            if (ctx == null || activity == null) {
                call.reject("Android activity unavailable for app update.");
                return;
            }

            String rawUrl = call.getString("url", "");
            if (!isAllowedApkDownloadUrl(rawUrl)) {
                call.reject("Update URL must be a valid HTTPS GitHub Release download URL.");
                return;
            }

            String filename = sanitizeApkFilename(call.getString("filename", "sentinel-update.apk"));
            if (!UPDATE_DOWNLOAD_IN_FLIGHT.compareAndSet(false, true)) {
                call.reject("An APK update download is already in progress.");
                return;
            }

            Context appCtx = ctx.getApplicationContext();
            UPDATE_DOWNLOAD_EXECUTOR.execute(() -> {
                HttpURLConnection conn = null;
                File tempFile = null;
                try {
                    File updatesDir = new File(appCtx.getCacheDir(), "updates");
                    if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                        call.reject("Could not create update download cache directory.");
                        return;
                    }
                    File[] oldFiles = updatesDir.listFiles();
                    if (oldFiles != null) {
                        for (File f : oldFiles) {
                            if (f.isFile()) {
                                //noinspection ResultOfMethodCallIgnored
                                f.delete();
                            }
                        }
                    }

                    tempFile = new File(updatesDir, filename + ".part");
                    File outFile = new File(updatesDir, filename);

                    emitApkProgress(0, 0L, 0L, "connecting");

                    URL currentUrl = new URL(rawUrl.trim());
                    int redirects = 0;
                    while (true) {
                        if (!isAllowedApkDownloadUrl(currentUrl.toString())) {
                            call.reject("Blocked redirect to untrusted download host.");
                            return;
                        }
                        conn = (HttpURLConnection) currentUrl.openConnection();
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(30000);
                        conn.setRequestProperty("Accept", "application/octet-stream,application/vnd.android.package-archive,*/*");
                        conn.setRequestProperty("User-Agent", "SentinelChartTerminal-AndroidUpdater");

                        int code = conn.getResponseCode();
                        if (code == HttpURLConnection.HTTP_MOVED_PERM
                            || code == HttpURLConnection.HTTP_MOVED_TEMP
                            || code == HttpURLConnection.HTTP_SEE_OTHER
                            || code == 307
                            || code == 308) {
                            String location = conn.getHeaderField("Location");
                            conn.disconnect();
                            conn = null;
                            if (location == null || location.trim().isEmpty()) {
                                call.reject("GitHub Release redirect URL missing.");
                                return;
                            }
                            if (++redirects > 6) {
                                call.reject("Too many redirects while downloading APK.");
                                return;
                            }
                            currentUrl = new URL(currentUrl, location.trim());
                            continue;
                        }
                        if (code < 200 || code >= 300) {
                            call.reject("APK download failed with HTTP " + code + ".");
                            return;
                        }
                        break;
                    }

                    long totalBytes = conn.getContentLengthLong();
                    if (totalBytes > MAX_APK_BYTES) {
                        call.reject("Update APK exceeds 200 MB safety limit.");
                        return;
                    }

                    long downloadedBytes = 0L;
                    int lastReportedPct = -1;
                    long lastReportMs = 0L;
                    byte[] headerMagic = new byte[4];
                    int headerRead = 0;

                    try (
                        InputStream in = new BufferedInputStream(conn.getInputStream(), 32 * 1024);
                        FileOutputStream fos = new FileOutputStream(tempFile)
                    ) {
                        byte[] buf = new byte[32 * 1024];
                        int read;
                        while ((read = in.read(buf)) != -1) {
                            if (headerRead < 4) {
                                int toCopy = Math.min(4 - headerRead, read);
                                System.arraycopy(buf, 0, headerMagic, headerRead, toCopy);
                                headerRead += toCopy;
                            }
                            downloadedBytes += read;
                            if (downloadedBytes > MAX_APK_BYTES) {
                                call.reject("Downloaded APK exceeds 200 MB safety limit.");
                                return;
                            }
                            fos.write(buf, 0, read);

                            long nowMs = System.currentTimeMillis();
                            int pct = totalBytes > 0
                                ? (int) Math.min(100L, Math.round((downloadedBytes * 100.0) / totalBytes))
                                : -1;
                            if (pct != lastReportedPct && (nowMs - lastReportMs >= 140L || pct == 100)) {
                                lastReportedPct = pct;
                                lastReportMs = nowMs;
                                emitApkProgress(pct, downloadedBytes, totalBytes, "downloading");
                            }
                        }
                        fos.flush();
                    }

                    // Verify ZIP/APK signature (PK\x03\x04) and sensible size
                    if (
                        downloadedBytes < 100 * 1024L
                            || headerRead < 4
                            || headerMagic[0] != 0x50
                            || headerMagic[1] != 0x4B
                            || headerMagic[2] != 0x03
                            || headerMagic[3] != 0x04
                    ) {
                        call.reject("Downloaded file is not a valid Android APK archive.");
                        return;
                    }

                    if (outFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        outFile.delete();
                    }
                    if (!tempFile.renameTo(outFile)) {
                        call.reject("Could not finalize downloaded APK file.");
                        return;
                    }
                    tempFile = null;

                    emitApkProgress(100, downloadedBytes, downloadedBytes, "ready");

                    boolean canInstall = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                        || appCtx.getPackageManager().canRequestPackageInstalls();
                    if (!canInstall) {
                        activity.runOnUiThread(() -> {
                            try {
                                Intent permIntent = new Intent(
                                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:" + appCtx.getPackageName())
                                );
                                activity.startActivity(permIntent);
                            } catch (Throwable ignored) {
                                // Best effort
                            }
                            JSObject result = new JSObject();
                            result.put("installed", false);
                            result.put("permissionRequired", true);
                            result.put("downloaded", true);
                            result.put("filename", filename);
                            call.resolve(result);
                        });
                        return;
                    }

                    Uri contentUri = FileProvider.getUriForFile(
                        appCtx,
                        appCtx.getPackageName() + ".fileprovider",
                        outFile
                    );
                    Intent installIntent = new Intent(Intent.ACTION_VIEW);
                    installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
                    installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);

                    activity.runOnUiThread(() -> {
                        try {
                            activity.startActivity(installIntent);
                            JSObject result = new JSObject();
                            result.put("installed", true);
                            result.put("permissionRequired", false);
                            result.put("downloaded", true);
                            result.put("filename", filename);
                            call.resolve(result);
                        } catch (Throwable launchErr) {
                            call.reject("Unable to open Android APK installer: " + launchErr.getMessage());
                        }
                    });
                } catch (Throwable err) {
                    call.reject("Failed to download APK update: " + err.getMessage());
                } finally {
                    if (conn != null) {
                        try {
                            conn.disconnect();
                        } catch (Throwable ignored) {
                            // Non-fatal
                        }
                    }
                    if (tempFile != null && tempFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        tempFile.delete();
                    }
                    UPDATE_DOWNLOAD_IN_FLIGHT.set(false);
                }
            });
        }
    }
}
