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
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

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

        @Override
        public void load() {
            Context ctx = getContext();
            AlertNotificationHelper.ensureChannel(ctx);
            AlertNotificationHelper.clearLegacyMonitorNotification(ctx);
        }

        @PluginMethod
        public void isFcmConfigured(PluginCall call) {
            boolean configured = false;
            try {
                Context ctx = getContext();
                if (ctx != null) {
                    int appIdRes = ctx.getResources().getIdentifier(
                        "google_app_id",
                        "string",
                        ctx.getPackageName()
                    );
                    if (appIdRes != 0) {
                        Class<?> firebaseAppClass = Class.forName("com.google.firebase.FirebaseApp");
                        Object apps = firebaseAppClass.getMethod("getApps", Context.class).invoke(null, ctx);
                        if (apps instanceof java.util.List<?> && !((java.util.List<?>) apps).isEmpty()) {
                            configured = true;
                        }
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

        private static String sanitizeWavFilename(String rawName) {
            String base = rawName != null ? rawName.trim() : "";
            base = base.replaceAll("[^a-zA-Z0-9._-]", "_");
            while (base.startsWith(".")) {
                base = base.substring(1);
            }
            if (base.isEmpty()) {
                base = "sentinel-chime-" + System.currentTimeMillis() + ".wav";
            }
            if (!base.toLowerCase().endsWith(".wav")) {
                base = base + ".wav";
            }
            if (base.length() > 96) {
                base = base.substring(0, 91) + ".wav";
            }
            return base;
        }

        @PluginMethod
        public void saveNotificationSoundFile(PluginCall call) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                && getPermissionState(STORAGE_ALIAS) != PermissionState.GRANTED) {
                requestPermissionForAlias(STORAGE_ALIAS, call, "saveNotificationSoundStorageCallback");
                return;
            }
            performSaveNotificationSoundFile(call);
        }

        @PermissionCallback
        private void saveNotificationSoundStorageCallback(PluginCall call) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                && getPermissionState(STORAGE_ALIAS) != PermissionState.GRANTED) {
                call.reject("Storage permission denied. Allow storage permission to save notification tone.");
                return;
            }
            performSaveNotificationSoundFile(call);
        }

        @SuppressWarnings("deprecation")
        private void performSaveNotificationSoundFile(PluginCall call) {
            Context ctx = getContext();
            if (ctx == null) {
                call.reject("Android context unavailable.");
                return;
            }
            String base64Wav = call.getString("base64Wav", "");
            if (base64Wav == null || base64Wav.trim().isEmpty()) {
                call.reject("Audio tone payload is empty.");
                return;
            }
            byte[] wavBytes;
            try {
                wavBytes = Base64.decode(base64Wav.trim(), Base64.DEFAULT);
            } catch (Throwable decodeErr) {
                call.reject("Invalid audio tone payload.");
                return;
            }
            if (wavBytes == null || wavBytes.length < 44 || wavBytes.length > MAX_SNAPSHOT_BYTES) {
                call.reject("Audio tone data size is invalid.");
                return;
            }
            String filename = sanitizeWavFilename(call.getString("filename", "sentinel-chime.wav"));
            String title = call.getString("title", "Sentinel Alert Chime");
            if (title == null || title.trim().isEmpty()) {
                title = filename;
            }

            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = ctx.getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Audio.Media.DISPLAY_NAME, filename);
                    values.put(MediaStore.Audio.Media.TITLE, title.trim());
                    values.put(MediaStore.Audio.Media.MIME_TYPE, "audio/wav");
                    values.put(MediaStore.Audio.Media.IS_NOTIFICATION, 1);
                    values.put(MediaStore.Audio.Media.IS_MUSIC, 0);
                    values.put(
                        MediaStore.Audio.Media.RELATIVE_PATH,
                        Environment.DIRECTORY_NOTIFICATIONS + File.separator + "Sentinel Chart"
                    );
                    values.put(MediaStore.Audio.Media.IS_PENDING, 1);

                    Uri collection = MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                    Uri itemUri = resolver.insert(collection, values);
                    if (itemUri == null) {
                        call.reject("Could not create Android Notifications audio entry.");
                        return;
                    }
                    try (OutputStream out = resolver.openOutputStream(itemUri)) {
                        if (out == null) {
                            resolver.delete(itemUri, null, null);
                            call.reject("Could not open audio output stream.");
                            return;
                        }
                        out.write(wavBytes);
                        out.flush();
                    } catch (Throwable writeErr) {
                        resolver.delete(itemUri, null, null);
                        throw writeErr;
                    }
                    values.clear();
                    values.put(MediaStore.Audio.Media.IS_PENDING, 0);
                    resolver.update(itemUri, values, null, null);

                    JSObject result = new JSObject();
                    result.put("saved", true);
                    result.put("uri", itemUri.toString());
                    result.put("location", "Notifications/Sentinel Chart/" + filename);
                    call.resolve(result);
                    return;
                }

                File notifDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_NOTIFICATIONS);
                File appNotifDir = new File(notifDir, "Sentinel Chart");
                if (!appNotifDir.exists() && !appNotifDir.mkdirs()) {
                    call.reject("Could not create Notifications/Sentinel Chart directory.");
                    return;
                }
                File outFile = new File(appNotifDir, filename);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(wavBytes);
                    fos.flush();
                }
                MediaScannerConnection.scanFile(
                    ctx.getApplicationContext(),
                    new String[] { outFile.getAbsolutePath() },
                    new String[] { "audio/wav" },
                    null
                );

                JSObject result = new JSObject();
                result.put("saved", true);
                result.put("uri", Uri.fromFile(outFile).toString());
                result.put("location", "Notifications/Sentinel Chart/" + filename);
                call.resolve(result);
            } catch (Throwable err) {
                call.reject("Failed to save notification tone: " + err.getMessage());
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
    }
}
