package io.sentinelchart.perpview;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.net.URI;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

public final class AlertNotificationHelper {
    public static final String CHANNEL_ID = "sentinel_alerts_high";
    public static final String CHANNEL_NAME = "Sentinel Price & SMC Alerts";
    private static final String LEGACY_MONITOR_CHANNEL_ID = "sentinel_bg_monitor_low";
    private static final int LEGACY_MONITOR_NOTIF_ID = 4409;
    public static final String ALERTS_PREFS = "sentinel_alerts_prefs";
    public static final String AUTH_PREFS = "sentinel_auth_store";
    public static final String AUTH_TOKEN_KEY = "jwt_token";
    public static final String API_BASE_URL_KEY = "api_base_url";
    public static final String DEFAULT_API_BASE_URL = "";
    public static final String BG_SYNC_ENABLED_KEY = "bg_sync_enabled";
    public static final String BG_CLIENT_ID_KEY = "bg_sse_client_id";
    public static final String LAST_POLL_ISO_KEY = "last_poll_iso";
    public static final String LAST_POLL_AT_MS_KEY = "last_poll_at_ms";
    public static final String LAST_POLL_HTTP_CODE_KEY = "last_poll_http_code";
    public static final String LAST_POLL_ERROR_KEY = "last_poll_error";
    public static final String LAST_POLL_DELIVERED_KEY = "last_poll_delivered";
    private static final String SEEN_IDS_KEY = "seen_alert_log_ids";
    private static final int MAX_SEEN_IDS = 200;
    private static final int ACCENT_COLOR_CYAN = 0xFF00E5FF;
    private static volatile Bitmap cachedLargeIcon = null;
    private static volatile boolean appInForeground = false;

    private AlertNotificationHelper() {}

    public static void setAppInForeground(boolean inForeground) {
        appInForeground = inForeground;
    }

    public static boolean isAppInForeground() {
        return appInForeground;
    }

    public static boolean isFcmConfigured(Context ctx) {
        if (ctx == null) return false;
        try {
            int appIdRes = ctx.getResources().getIdentifier(
                "google_app_id",
                "string",
                ctx.getPackageName()
            );
            if (appIdRes == 0) return false;
            Class<?> firebaseAppClass = Class.forName("com.google.firebase.FirebaseApp");
            Object apps = firebaseAppClass.getMethod("getApps", Context.class).invoke(null, ctx);
            return (apps instanceof java.util.List<?>) && !((java.util.List<?>) apps).isEmpty();
        } catch (Throwable ignored) {
            return false;
        }
    }

    /**
     * Prevents in-app alerts from popping OS push notifications and avoids duplicate
     * local notifications when FCM already delivered the alert on Android.
     */
    public static boolean shouldSkipLocalNotificationForLog(Context ctx, JSONObject logItem) {
        if (isAppInForeground()) {
            return true;
        }
        if (logItem == null) {
            return false;
        }
        String message = logItem.optString("message", "");
        if (message.startsWith("[TEST]")) {
            return true;
        }
        if (logItem.has("pushRequested") && !logItem.optBoolean("pushRequested", true)) {
            return true;
        }
        JSONArray delivered = logItem.optJSONArray("deliveredChannels");
        if (delivered != null) {
            boolean onlyInApp = delivered.length() > 0;
            for (int i = 0; i < delivered.length(); i++) {
                String ch = delivered.optString(i, "");
                if ("fcm".equals(ch)) {
                    return true;
                }
                if (!"in_app".equals(ch)) {
                    onlyInApp = false;
                }
            }
            if (!logItem.has("pushRequested") && onlyInApp) {
                return true;
            }
        }
        return false;
    }

    public static long parseIsoToEpochMs(String iso) {
        if (iso == null) return -1L;
        String clean = iso.trim();
        if (clean.isEmpty()) return -1L;

        // Normalize "+00:00" suffix and microsecond/nanosecond precision to 3-digit milliseconds
        if (clean.endsWith("+00:00")) {
            clean = clean.substring(0, clean.length() - 6) + "Z";
        }
        int dotIdx = clean.indexOf('.');
        if (dotIdx > 0 && clean.endsWith("Z")) {
            String frac = clean.substring(dotIdx + 1, clean.length() - 1);
            if (frac.length() > 3) {
                clean = clean.substring(0, dotIdx + 1) + frac.substring(0, 3) + "Z";
            } else if (frac.length() == 1) {
                clean = clean.substring(0, dotIdx + 1) + frac + "00Z";
            } else if (frac.length() == 2) {
                clean = clean.substring(0, dotIdx + 1) + frac + "0Z";
            }
        }

        String[] patterns = new String[] {
            "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
            "yyyy-MM-dd'T'HH:mm:ss'Z'",
            "yyyy-MM-dd HH:mm:ss.SSS",
            "yyyy-MM-dd HH:mm:ss"
        };
        for (String pattern : patterns) {
            try {
                SimpleDateFormat fmt = new SimpleDateFormat(pattern, Locale.US);
                fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
                Date parsed = fmt.parse(clean);
                if (parsed != null) return parsed.getTime();
            } catch (Throwable ignored) {
                // try next pattern
            }
        }
        return -1L;
    }

    public static String epochMsToUtcIso(long epochMs) {
        SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
        return fmt.format(new Date(Math.max(0L, epochMs)));
    }

    public static String nowUtcIso() {
        return epochMsToUtcIso(System.currentTimeMillis());
    }

    public static boolean isNewerIso(String candidateIso, String baselineIso) {
        if (candidateIso == null || candidateIso.trim().isEmpty()) return false;
        if (baselineIso == null || baselineIso.trim().isEmpty()) return true;
        long candMs = parseIsoToEpochMs(candidateIso);
        long baseMs = parseIsoToEpochMs(baselineIso);
        if (candMs > 0 && baseMs > 0) {
            return candMs > baseMs;
        }
        return candidateIso.trim().compareTo(baselineIso.trim()) > 0;
    }

    public static boolean isWithinSkewWindowOrNewer(
        String candidateIso,
        String baselineIso,
        long skewToleranceMs
    ) {
        if (candidateIso == null || candidateIso.trim().isEmpty()) return false;
        if (baselineIso == null || baselineIso.trim().isEmpty()) return true;
        long candMs = parseIsoToEpochMs(candidateIso);
        long baseMs = parseIsoToEpochMs(baselineIso);
        if (candMs > 0 && baseMs > 0) {
            return candMs >= Math.max(0L, baseMs - Math.max(0L, skewToleranceMs));
        }
        return candidateIso.trim().compareTo(baselineIso.trim()) >= 0;
    }

    public static boolean isIgnoringBatteryOptimizations(Context ctx) {
        if (ctx == null) return true;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            return pm == null || pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
        } catch (Throwable ignored) {
            return true;
        }
    }

    public static boolean canScheduleExactAlarms(Context ctx) {
        if (ctx == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            return am != null && am.canScheduleExactAlarms();
        } catch (Throwable ignored) {
            return false;
        }
    }

    public static boolean isBackgroundSyncEnabled(Context ctx) {
        if (ctx == null) return false;
        SharedPreferences prefs = ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE);
        return prefs.getBoolean(BG_SYNC_ENABLED_KEY, true);
    }

    public static void setBackgroundSyncEnabled(Context ctx, boolean enabled) {
        if (ctx == null) return;
        SharedPreferences prefs = ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(BG_SYNC_ENABLED_KEY, enabled).commit();
    }

    public static boolean isAllowedHttpsApiBaseUrl(String rawUrl) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty()) return false;
        try {
            URI uri = new URI(trimmed);
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            if (uri.getRawUserInfo() != null && !uri.getRawUserInfo().isEmpty()) return false;
            String host = uri.getHost();
            if (host == null || host.isEmpty()) return false;
            int port = uri.getPort();
            if (port != -1 && port != 443) return false;
            if (uri.getRawQuery() != null && !uri.getRawQuery().isEmpty()) return false;
            if (uri.getRawFragment() != null && !uri.getRawFragment().isEmpty()) return false;
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    public static String getEffectiveApiBaseUrl(Context ctx) {
        if (ctx != null) {
            try {
                SharedPreferences prefs = ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE);
                String stored = prefs.getString(API_BASE_URL_KEY, null);
                if (stored != null && !stored.trim().isEmpty()) {
                    String cleaned = stored.trim().replaceAll("/+$", "");
                    if (isAllowedHttpsApiBaseUrl(cleaned)) {
                        return cleaned;
                    }
                }
            } catch (Throwable ignored) {
                // Fall back to default URL
            }
        }
        return DEFAULT_API_BASE_URL;
    }

    public static synchronized void recordPollOutcome(
        Context ctx,
        int httpCode,
        int deliveredCount,
        String errorMsg
    ) {
        if (ctx == null) return;
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(ALERTS_PREFS, Context.MODE_PRIVATE);
            prefs.edit()
                .putLong(LAST_POLL_AT_MS_KEY, System.currentTimeMillis())
                .putInt(LAST_POLL_HTTP_CODE_KEY, httpCode)
                .putInt(LAST_POLL_DELIVERED_KEY, Math.max(0, deliveredCount))
                .putString(LAST_POLL_ERROR_KEY, errorMsg != null ? errorMsg : "")
                .apply();
        } catch (Throwable ignored) {
            // Non-fatal diagnostics
        }
    }

    public static void ensureChannel(Context ctx) {
        if (ctx == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager =
            (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        NotificationChannel existing = manager.getNotificationChannel(CHANNEL_ID);
        if (existing != null) return;

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            CHANNEL_NAME,
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Real-time price cross, candle close, and SMC Sentinel alerts");
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 180, 90, 240 });
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setShowBadge(true);

        Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        if (soundUri != null) {
            AudioAttributes audioAttrs = new AudioAttributes.Builder()
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .build();
            channel.setSound(soundUri, audioAttrs);
        }

        manager.createNotificationChannel(channel);
    }

    public static void clearLegacyMonitorNotification(Context ctx) {
        if (ctx == null) return;
        try {
            NotificationManager manager =
                (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) return;
            manager.cancel(LEGACY_MONITOR_NOTIF_ID);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                manager.deleteNotificationChannel(LEGACY_MONITOR_CHANNEL_ID);
            }
        } catch (Throwable ignored) {
            // Non-fatal cleanup
        }
    }

    public static boolean areNotificationsEnabled(Context ctx) {
        if (ctx == null) return false;
        NotificationManager manager =
            (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && !manager.areNotificationsEnabled()) {
            return false;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return (
                ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED
            );
        }
        return true;
    }

    public static synchronized boolean markSeenAndCheckDuplicate(Context ctx, String alertLogId) {
        if (ctx == null || alertLogId == null || alertLogId.trim().isEmpty()) {
            return false;
        }
        String cleanId = alertLogId.trim();
        SharedPreferences prefs = ctx.getSharedPreferences(ALERTS_PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(SEEN_IDS_KEY, "");
        List<String> list = new ArrayList<>();
        if (raw != null && !raw.isEmpty()) {
            for (String item : raw.split("\n")) {
                if (!item.isEmpty()) list.add(item);
            }
        }
        if (list.contains(cleanId)) {
            return true;
        }
        list.add(cleanId);
        while (list.size() > MAX_SEEN_IDS) {
            list.remove(0);
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < list.size(); i++) {
            if (i > 0) sb.append('\n');
            sb.append(list.get(i));
        }
        prefs.edit().putString(SEEN_IDS_KEY, sb.toString()).commit();
        return false;
    }

    public static synchronized void seedLastPollIsoIfEmpty(Context ctx, String newestIso) {
        if (ctx == null || newestIso == null || newestIso.trim().isEmpty()) return;
        SharedPreferences prefs = ctx.getSharedPreferences(ALERTS_PREFS, Context.MODE_PRIVATE);
        String existing = prefs.getString(LAST_POLL_ISO_KEY, null);
        if (isNewerIso(newestIso, existing)) {
            prefs.edit().putString(LAST_POLL_ISO_KEY, newestIso.trim()).apply();
        }
    }

    /**
     * Intentionally does NOT write an uncalibrated phone clock into LAST_POLL_ISO_KEY.
     * Instead, if LAST_POLL_ISO_KEY is empty, the first server poll seeds the baseline
     * from actual server log timestamps / HTTP Date header so phone-ahead clock skew never drops alerts.
     */
    public static void seedLastPollIsoNowIfEmpty(Context ctx) {
        // No-op: server-anchored watermark is established on first poll response.
    }

    public static boolean showNotification(
        Context ctx,
        String alertLogId,
        String title,
        String body,
        String symbol
    ) {
        if (ctx == null) return false;
        ensureChannel(ctx);
        if (!areNotificationsEnabled(ctx)) return false;

        if (alertLogId != null && !alertLogId.trim().isEmpty()) {
            if (markSeenAndCheckDuplicate(ctx, alertLogId)) {
                return false;
            }
        }

        NotificationManager manager =
            (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return false;

        String safeTitle =
            (title != null && !title.trim().isEmpty()) ? title.trim() : "SENTINEL Alert Triggered";
        String safeBody =
            (body != null && !body.trim().isEmpty()) ? body.trim() : "Price alert condition met.";

        Intent launchIntent = new Intent(ctx, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (symbol != null && !symbol.trim().isEmpty()) {
            launchIntent.putExtra("sentinel_symbol", symbol.trim());
        }

        int notifyId = (alertLogId != null && !alertLogId.trim().isEmpty())
            ? (alertLogId.trim().hashCode() & 0x7fffffff)
            : ((int) (System.currentTimeMillis() & 0x7fffffff));

        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(ctx, notifyId, launchIntent, pendingFlags);

        if (cachedLargeIcon == null) {
            try {
                cachedLargeIcon = BitmapFactory.decodeResource(ctx.getResources(), R.mipmap.ic_launcher);
            } catch (Throwable ignored) {
                cachedLargeIcon = null;
            }
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_sentinel)
            .setColor(ACCENT_COLOR_CYAN)
            .setContentTitle(safeTitle)
            .setContentText(safeBody)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(contentIntent);

        if (cachedLargeIcon != null) {
            builder.setLargeIcon(cachedLargeIcon);
        }

        manager.notify(notifyId, builder.build());
        return true;
    }
}
