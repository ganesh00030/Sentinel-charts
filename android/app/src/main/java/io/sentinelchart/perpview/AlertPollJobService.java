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
 * Background Android JobScheduler poller that checks the user's backend alert logs
 * even when no google-services.json / FCM cloud push project is bundled, and fires native
 * Android notifications for newly triggered alerts.
 *
 * Coordinates with BackgroundAlertStreamManager (silent live SSE + 5m REST, zero ongoing
 * notification), a 15-minute persisted periodic JobScheduler watchdog, a 5m fast chained job,
 * an immediate catch-up job, and AlertPollAlarmReceiver (5m Doze-aware wakeup).
 */
public class AlertPollJobService extends JobService {
    private static final int JOB_ID_PERIODIC = 4401;
    private static final int JOB_ID_FAST = 4402;
    private static final int JOB_ID_CATCHUP = 4404;
    private static final long PERIODIC_INTERVAL_MS = 15L * 60L * 1000L;
    private static final long FAST_MIN_LATENCY_MS = 5L * 60L * 1000L;
    private static final long FAST_MAX_DEADLINE_MS = 6L * 60L * 1000L;
    private static final long CLOCK_SKEW_OVERLAP_MS = 15_000L;
    private static final int JOB_CONNECT_TIMEOUT_MS = 25_000;
    private static final int JOB_READ_TIMEOUT_MS = 25_000;
    private static final Object POLL_LOCK = new Object();
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile boolean cancelled = false;

    public enum PollOutcome {
        OK,
        NOTIFICATIONS_DISABLED,
        NO_CREDENTIALS,
        AUTH_EXPIRED,
        NETWORK_ERROR
    }

    public interface CancelCheck {
        boolean isCancelled();
    }

    public static boolean hasCredentials(Context ctx) {
        if (ctx == null) return false;
        SharedPreferences authPrefs =
            ctx.getSharedPreferences(AlertNotificationHelper.AUTH_PREFS, Context.MODE_PRIVATE);
        String token = authPrefs.getString(AlertNotificationHelper.AUTH_TOKEN_KEY, null);
        String baseUrl = AlertNotificationHelper.getEffectiveApiBaseUrl(ctx);
        return token != null && !token.trim().isEmpty() && baseUrl != null && !baseUrl.trim().isEmpty();
    }

    public static void schedule(Context ctx) {
        if (ctx == null || !hasCredentials(ctx) || !AlertNotificationHelper.isBackgroundSyncEnabled(ctx)) {
            return;
        }
        AlertPollAlarmReceiver.scheduleNext(ctx);

        JobScheduler scheduler = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler == null) return;

        ComponentName component = new ComponentName(ctx, AlertPollJobService.class);

        if (scheduler.getPendingJob(JOB_ID_PERIODIC) == null) {
            JobInfo periodicJob = new JobInfo.Builder(JOB_ID_PERIODIC, component)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(PERIODIC_INTERVAL_MS)
                .setPersisted(true)
                .build();
            try {
                scheduler.schedule(periodicJob);
            } catch (Throwable ignored) {
                // Ignore restricted background scheduling errors on certain OEMs
            }
        }

        scheduleFastChain(ctx, scheduler, component, false);
    }

    public static void scheduleImmediateCatchUp(Context ctx) {
        if (ctx == null || !hasCredentials(ctx) || !AlertNotificationHelper.isBackgroundSyncEnabled(ctx)) {
            return;
        }
        JobScheduler scheduler = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler == null) return;
        ComponentName component = new ComponentName(ctx, AlertPollJobService.class);
        JobInfo catchupJob = new JobInfo.Builder(JOB_ID_CATCHUP, component)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setMinimumLatency(0L)
            .setOverrideDeadline(60_000L)
            .build();
        try {
            scheduler.schedule(catchupJob);
        } catch (Throwable ignored) {
            // Non-fatal
        }
    }

    private static void scheduleFastChain(
        Context ctx,
        JobScheduler scheduler,
        ComponentName component,
        boolean replaceExisting
    ) {
        if (!hasCredentials(ctx) || !AlertNotificationHelper.isBackgroundSyncEnabled(ctx)) return;
        if (!replaceExisting && scheduler.getPendingJob(JOB_ID_FAST) != null) return;

        JobInfo fastJob = new JobInfo.Builder(JOB_ID_FAST, component)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setMinimumLatency(FAST_MIN_LATENCY_MS)
            .setOverrideDeadline(FAST_MAX_DEADLINE_MS)
            .build();
        try {
            scheduler.schedule(fastJob);
        } catch (Throwable ignored) {
            // Fall back to periodic watchdog job + AlarmManager receiver
        }
    }

    public static void cancel(Context ctx) {
        if (ctx == null) return;
        BackgroundAlertStreamManager.stop(ctx);
        AlertPollAlarmReceiver.cancel(ctx);
        JobScheduler scheduler = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler != null) {
            try {
                scheduler.cancel(JOB_ID_PERIODIC);
                scheduler.cancel(JOB_ID_FAST);
                scheduler.cancel(JOB_ID_CATCHUP);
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
                pollAlertLogsSync(
                    appCtx,
                    JOB_CONNECT_TIMEOUT_MS,
                    JOB_READ_TIMEOUT_MS,
                    () -> cancelled
                );
            } finally {
                if (
                    !cancelled &&
                    hasCredentials(appCtx) &&
                    AlertNotificationHelper.isBackgroundSyncEnabled(appCtx)
                ) {
                    AlertPollAlarmReceiver.scheduleNext(appCtx);
                    BackgroundAlertStreamManager.startOrRefresh(appCtx);
                    JobScheduler scheduler =
                        (JobScheduler) appCtx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
                    if (scheduler != null) {
                        scheduleFastChain(
                            appCtx,
                            scheduler,
                            new ComponentName(appCtx, AlertPollJobService.class),
                            true
                        );
                    }
                }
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

    public static PollOutcome pollAlertLogsSync(
        Context ctx,
        int connectTimeoutMs,
        int readTimeoutMs,
        CancelCheck cancelCheck
    ) {
        synchronized (POLL_LOCK) {
            if (ctx == null) return PollOutcome.NO_CREDENTIALS;
            if (cancelCheck != null && cancelCheck.isCancelled()) return PollOutcome.NETWORK_ERROR;
            if (!AlertNotificationHelper.areNotificationsEnabled(ctx)) {
                AlertNotificationHelper.recordPollOutcome(ctx, 0, 0, "Notification permission off");
                return PollOutcome.NOTIFICATIONS_DISABLED;
            }

            SharedPreferences authPrefs =
                ctx.getSharedPreferences(AlertNotificationHelper.AUTH_PREFS, Context.MODE_PRIVATE);
            String token = authPrefs.getString(AlertNotificationHelper.AUTH_TOKEN_KEY, null);
            String baseUrl = AlertNotificationHelper.getEffectiveApiBaseUrl(ctx);
            if (
                token == null ||
                token.trim().isEmpty() ||
                baseUrl == null ||
                baseUrl.trim().isEmpty() ||
                !AlertNotificationHelper.isAllowedHttpsApiBaseUrl(baseUrl)
            ) {
                return PollOutcome.NO_CREDENTIALS;
            }

            final int maxResponseChars = 1024 * 1024;
            String endpoint = baseUrl + "/api/user/alerts/logs?limit=15";
            HttpURLConnection conn = null;
            try {
                URL url = new URL(endpoint);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(connectTimeoutMs);
                conn.setReadTimeout(readTimeoutMs);
                conn.setRequestProperty("Authorization", "Bearer " + token.trim());
                conn.setRequestProperty("Accept", "application/json");

                int code = conn.getResponseCode();
                if (code == 401 || code == 403) {
                    AlertNotificationHelper.recordPollOutcome(
                        ctx,
                        code,
                        0,
                        "Session expired (" + code + ") — open Sentinel to refresh"
                    );
                    return PollOutcome.AUTH_EXPIRED;
                }
                if (code < 200 || code >= 300) {
                    AlertNotificationHelper.recordPollOutcome(ctx, code, 0, "HTTP " + code);
                    return PollOutcome.NETWORK_ERROR;
                }

                long serverDateMs = conn.getHeaderFieldDate("Date", 0L);

                StringBuilder sb = new StringBuilder();
                try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
                )) {
                    char[] buf = new char[4096];
                    int total = 0;
                    int read;
                    while ((read = reader.read(buf)) != -1) {
                        total += read;
                        if (total > maxResponseChars) {
                            AlertNotificationHelper.recordPollOutcome(
                                ctx,
                                code,
                                0,
                                "Alert logs response too large"
                            );
                            return PollOutcome.NETWORK_ERROR;
                        }
                        sb.append(buf, 0, read);
                    }
                }

                JSONObject json = new JSONObject(sb.toString());
                JSONArray logs = json.optJSONArray("logs");

                SharedPreferences alertPrefs =
                    ctx.getSharedPreferences(AlertNotificationHelper.ALERTS_PREFS, Context.MODE_PRIVATE);
                String lastIso = alertPrefs.getString(AlertNotificationHelper.LAST_POLL_ISO_KEY, null);

                if (logs == null || logs.length() == 0) {
                    if (lastIso == null || lastIso.trim().isEmpty()) {
                        long baselineMs = serverDateMs > 0L
                            ? Math.max(0L, serverDateMs - CLOCK_SKEW_OVERLAP_MS)
                            : Math.max(0L, System.currentTimeMillis() - 60_000L);
                        alertPrefs
                            .edit()
                            .putString(
                                AlertNotificationHelper.LAST_POLL_ISO_KEY,
                                AlertNotificationHelper.epochMsToUtcIso(baselineMs)
                            )
                            .commit();
                    }
                    AlertNotificationHelper.recordPollOutcome(ctx, code, 0, "");
                    return PollOutcome.OK;
                }

                String newestIso = lastIso;
                // First poll on a fresh session: anchor watermark from server logs / server clock.
                // Mark older historical items seen silently, but STILL deliver any real alert that
                // triggered within the last 2 minutes so cold-start delays never swallow fresh alerts.
                if (lastIso == null || lastIso.trim().isEmpty()) {
                    long serverNowMs = serverDateMs > 0L ? serverDateMs : System.currentTimeMillis();
                    long recentCutoffMs = Math.max(0L, serverNowMs - 120_000L);
                    int initialDelivered = 0;
                    for (int i = logs.length() - 1; i >= 0; i--) {
                        if (cancelCheck != null && cancelCheck.isCancelled()) break;
                        JSONObject item = logs.optJSONObject(i);
                        if (item == null) continue;
                        String id = item.optString("id", "");
                        String triggeredAt = item.optString("triggeredAt", "");
                        if (
                            !triggeredAt.isEmpty() &&
                            AlertNotificationHelper.isNewerIso(triggeredAt, newestIso)
                        ) {
                            newestIso = triggeredAt;
                        }
                        long triggeredMs = AlertNotificationHelper.parseIsoToEpochMs(triggeredAt);
                        String message = item.optString("message", "");
                        boolean isRecentFreshAlert =
                            triggeredMs > 0L &&
                            triggeredMs >= recentCutoffMs &&
                            !AlertNotificationHelper.shouldSkipLocalNotificationForLog(ctx, item);
                        if (isRecentFreshAlert) {
                            String symbol = item.optString("symbol", "ALERT");
                            String note = item.optString("note", "");
                            String title = "SENTINEL Alert · " + symbol;
                            String body = (!note.isEmpty() && !"null".equalsIgnoreCase(note))
                                ? (message + "\nNote: " + note)
                                : message;
                            if (AlertNotificationHelper.showNotification(ctx, id, title, body, symbol)) {
                                initialDelivered += 1;
                            }
                        } else if (!id.isEmpty()) {
                            AlertNotificationHelper.markSeenAndCheckDuplicate(ctx, id);
                        }
                    }
                    if (newestIso == null || newestIso.trim().isEmpty()) {
                        long baselineMs = serverDateMs > 0L
                            ? Math.max(0L, serverDateMs - CLOCK_SKEW_OVERLAP_MS)
                            : Math.max(0L, System.currentTimeMillis() - 60_000L);
                        newestIso = AlertNotificationHelper.epochMsToUtcIso(baselineMs);
                    }
                    alertPrefs
                        .edit()
                        .putString(AlertNotificationHelper.LAST_POLL_ISO_KEY, newestIso)
                        .commit();
                    AlertNotificationHelper.recordPollOutcome(ctx, code, initialDelivered, "");
                    return PollOutcome.OK;
                }

                int deliveredCount = 0;
                // Iterate oldest-to-newest for clean notification ordering.
                // Include a 15s skew overlap window; markSeenAndCheckDuplicate prevents duplicates.
                for (int i = logs.length() - 1; i >= 0; i--) {
                    if (cancelCheck != null && cancelCheck.isCancelled()) break;
                    JSONObject item = logs.optJSONObject(i);
                    if (item == null) continue;
                    String triggeredAt = item.optString("triggeredAt", "");
                    if (
                        triggeredAt.isEmpty() ||
                        !AlertNotificationHelper.isWithinSkewWindowOrNewer(
                            triggeredAt,
                            lastIso,
                            CLOCK_SKEW_OVERLAP_MS
                        )
                    ) {
                        continue;
                    }
                    if (AlertNotificationHelper.isNewerIso(triggeredAt, newestIso)) {
                        newestIso = triggeredAt;
                    }

                    String id = item.optString("id", "");
                    if (AlertNotificationHelper.shouldSkipLocalNotificationForLog(ctx, item)) {
                        if (!id.isEmpty()) {
                            AlertNotificationHelper.markSeenAndCheckDuplicate(ctx, id);
                        }
                        continue;
                    }

                    String message = item.optString("message", "");
                    String symbol = item.optString("symbol", "ALERT");
                    String note = item.optString("note", "");

                    String title = "SENTINEL Alert · " + symbol;
                    String body = (!note.isEmpty() && !"null".equalsIgnoreCase(note))
                        ? (message + "\nNote: " + note)
                        : message;
                    if (AlertNotificationHelper.showNotification(ctx, id, title, body, symbol)) {
                        deliveredCount += 1;
                    }
                }

                if (newestIso != null && !newestIso.equals(lastIso)) {
                    alertPrefs
                        .edit()
                        .putString(AlertNotificationHelper.LAST_POLL_ISO_KEY, newestIso)
                        .commit();
                }
                AlertNotificationHelper.recordPollOutcome(ctx, code, deliveredCount, "");
                return PollOutcome.OK;
            } catch (Throwable err) {
                String msg = err.getClass().getSimpleName();
                if (err.getMessage() != null && !err.getMessage().trim().isEmpty()) {
                    msg = msg + ": " + err.getMessage().trim();
                }
                AlertNotificationHelper.recordPollOutcome(ctx, 0, 0, msg);
                return PollOutcome.NETWORK_ERROR;
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }
    }
}
