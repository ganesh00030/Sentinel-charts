package io.sentinelchart.perpview;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Lightweight background Android JobScheduler poller that checks the user's backend alert logs
 * even when no google-services.json / FCM cloud push project is bundled, and fires native
 * Android notifications for newly triggered alerts.
 */
public class AlertPollJobService extends JobService {
    private static final int JOB_ID = 4401;
    private static final long POLL_INTERVAL_MS = 15L * 60L * 1000L;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile boolean cancelled = false;

    public static void schedule(Context ctx) {
        if (ctx == null) return;
        JobScheduler scheduler = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler == null) return;
        if (scheduler.getPendingJob(JOB_ID) != null) return;

        ComponentName component = new ComponentName(ctx, AlertPollJobService.class);
        JobInfo job = new JobInfo.Builder(JOB_ID, component)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(POLL_INTERVAL_MS)
            .setPersisted(true)
            .build();
        try {
            scheduler.schedule(job);
        } catch (Throwable ignored) {
            // Ignore restricted background scheduling errors on certain OEMs
        }
    }

    public static void cancel(Context ctx) {
        if (ctx == null) return;
        JobScheduler scheduler = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler != null) {
            try {
                scheduler.cancel(JOB_ID);
            } catch (Throwable ignored) {
                // ignore
            }
        }
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        cancelled = false;
        final Context appCtx = getApplicationContext();
        executor.execute(() -> {
            try {
                pollAlertLogs(appCtx);
            } finally {
                jobFinished(params, false);
            }
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        cancelled = true;
        return true;
    }

    @Override
    public void onDestroy() {
        executor.shutdownNow();
        super.onDestroy();
    }

    private void pollAlertLogs(Context ctx) {
        if (cancelled || !AlertNotificationHelper.areNotificationsEnabled(ctx)) return;

        SharedPreferences authPrefs =
            ctx.getSharedPreferences(AlertNotificationHelper.AUTH_PREFS, Context.MODE_PRIVATE);
        String token = authPrefs.getString(AlertNotificationHelper.AUTH_TOKEN_KEY, null);
        String baseUrl = authPrefs.getString(AlertNotificationHelper.API_BASE_URL_KEY, null);
        if (token == null || token.trim().isEmpty() || baseUrl == null || baseUrl.trim().isEmpty()) {
            return;
        }

        String endpoint = baseUrl.trim().replaceAll("/+$", "") + "/api/user/alerts/logs?limit=15";
        HttpURLConnection conn = null;
        try {
            URL url = new URL(endpoint);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10_000);
            conn.setReadTimeout(10_000);
            conn.setRequestProperty("Authorization", "Bearer " + token.trim());
            conn.setRequestProperty("Accept", "application/json");

            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) return;

            StringBuilder sb = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
            )) {
                String line;
                while ((line = reader.readLine()) != null) {
                    sb.append(line);
                }
            }

            JSONObject json = new JSONObject(sb.toString());
            JSONArray logs = json.optJSONArray("logs");
            if (logs == null || logs.length() == 0) return;

            SharedPreferences alertPrefs =
                ctx.getSharedPreferences(AlertNotificationHelper.ALERTS_PREFS, Context.MODE_PRIVATE);
            String lastIso = alertPrefs.getString(AlertNotificationHelper.LAST_POLL_ISO_KEY, null);

            String newestIso = lastIso;
            // First background poll: watermark newest log without flooding old alerts
            if (lastIso == null || lastIso.isEmpty()) {
                for (int i = 0; i < logs.length(); i++) {
                    JSONObject item = logs.optJSONObject(i);
                    if (item == null) continue;
                    String triggeredAt = item.optString("triggeredAt", "");
                    if (!triggeredAt.isEmpty() && (newestIso == null || triggeredAt.compareTo(newestIso) > 0)) {
                        newestIso = triggeredAt;
                    }
                }
                if (newestIso != null) {
                    alertPrefs.edit().putString(AlertNotificationHelper.LAST_POLL_ISO_KEY, newestIso).apply();
                }
                return;
            }

            // Iterate oldest-to-newest for clean notification ordering
            for (int i = logs.length() - 1; i >= 0; i--) {
                if (cancelled) break;
                JSONObject item = logs.optJSONObject(i);
                if (item == null) continue;
                String triggeredAt = item.optString("triggeredAt", "");
                if (triggeredAt.isEmpty() || triggeredAt.compareTo(lastIso) <= 0) {
                    continue;
                }
                if (newestIso == null || triggeredAt.compareTo(newestIso) > 0) {
                    newestIso = triggeredAt;
                }

                String id = item.optString("id", "");
                String symbol = item.optString("symbol", "ALERT");
                String message = item.optString("message", "");
                String note = item.optString("note", "");
                if (message.startsWith("[TEST]")) continue;

                String title = "SENTINEL Alert · " + symbol;
                String body = (!note.isEmpty() && !"null".equalsIgnoreCase(note))
                    ? (message + "\nNote: " + note)
                    : message;
                AlertNotificationHelper.showNotification(ctx, id, title, body, symbol);
            }

            if (newestIso != null && !newestIso.equals(lastIso)) {
                alertPrefs.edit().putString(AlertNotificationHelper.LAST_POLL_ISO_KEY, newestIso).apply();
            }
        } catch (Throwable ignored) {
            // Silent network failure; next periodic job will catch up
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }
}
