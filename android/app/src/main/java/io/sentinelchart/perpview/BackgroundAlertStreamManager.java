package io.sentinelchart.perpview;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import androidx.annotation.NonNull;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

/**
 * Silent process-level background alert monitor for Android (ZERO persistent notification).
 *
 * Keeps a lightweight authenticated Server-Sent Events (/api/market/stream?requireAuth=1)
 * connection alive while the app process is permitted to run in the background (with
 * Background Activity / Unrestricted Battery enabled), paired with a 5-minute REST catch-up
 * check and ConnectivityManager NetworkCallback for instant Wi-Fi <-> Mobile Data handover.
 *
 * If Android Doze suspends or reclaims the process, AlertPollAlarmReceiver (5m Doze-aware
 * wakeup) and AlertPollJobService (JobScheduler watchdog) continue delivering alerts silently
 * and automatically revive this stream on wakeup without ever showing an ongoing notification.
 */
public final class BackgroundAlertStreamManager {
    private static final long REST_CATCHUP_INTERVAL_SEC = 300L;
    private static final int SSE_CONNECT_TIMEOUT_MS = 20_000;
    private static final int SSE_READ_TIMEOUT_MS = 75_000;
    private static final long[] RECONNECT_BACKOFF_MS = new long[] { 3_000L, 6_000L, 15_000L, 30_000L };

    private static final Object LOCK = new Object();
    private static final AtomicBoolean WORKER_STARTED = new AtomicBoolean(false);
    private static volatile boolean running = false;
    private static volatile boolean stopped = true;
    private static volatile HttpURLConnection activeSseConn = null;
    private static volatile String activeSseToken = null;
    private static volatile String activeSseBaseUrl = null;
    private static volatile boolean authErrorFrameDetected = false;
    private static volatile boolean networkCallbackInitialSeen = false;
    private static ConnectivityManager.NetworkCallback networkCallback = null;
    private static Thread sseThread = null;
    private static ScheduledExecutorService catchUpExecutor = null;

    private BackgroundAlertStreamManager() {}

    public static boolean isRunning() {
        return running && WORKER_STARTED.get() && sseThread != null && sseThread.isAlive();
    }

    public static void startOrRefresh(Context ctx) {
        if (ctx == null) return;
        final Context appCtx = ctx.getApplicationContext();
        AlertNotificationHelper.clearLegacyMonitorNotification(appCtx);

        if (
            !AlertPollJobService.hasCredentials(appCtx) ||
            !AlertNotificationHelper.isBackgroundSyncEnabled(appCtx) ||
            !AlertNotificationHelper.areNotificationsEnabled(appCtx)
        ) {
            stop(appCtx);
            return;
        }

        synchronized (LOCK) {
            boolean workersHealthy =
                WORKER_STARTED.get() &&
                !stopped &&
                sseThread != null &&
                sseThread.isAlive() &&
                catchUpExecutor != null &&
                !catchUpExecutor.isShutdown() &&
                !catchUpExecutor.isTerminated();

            if (workersHealthy) {
                SharedPreferences authPrefs =
                    appCtx.getSharedPreferences(AlertNotificationHelper.AUTH_PREFS, Context.MODE_PRIVATE);
                String currentToken = authPrefs.getString(AlertNotificationHelper.AUTH_TOKEN_KEY, null);
                String trimmedToken = currentToken != null ? currentToken.trim() : "";
                String currentBase = AlertNotificationHelper.getEffectiveApiBaseUrl(appCtx);

                boolean credsChanged =
                    !trimmedToken.equals(activeSseToken != null ? activeSseToken : "") ||
                    !currentBase.equals(activeSseBaseUrl != null ? activeSseBaseUrl : "");

                if (credsChanged) {
                    kickSseReconnectAndPoll(appCtx);
                }
                return;
            }

            teardownLocked(appCtx);
            stopped = false;
            running = true;
            WORKER_STARTED.set(true);

            catchUpExecutor = Executors.newSingleThreadScheduledExecutor();
            catchUpExecutor.scheduleWithFixedDelay(
                () -> {
                    if (stopped) return;
                    if (
                        !AlertPollJobService.hasCredentials(appCtx) ||
                        !AlertNotificationHelper.isBackgroundSyncEnabled(appCtx) ||
                        !AlertNotificationHelper.areNotificationsEnabled(appCtx)
                    ) {
                        stop(appCtx);
                        return;
                    }
                    AlertPollJobService.pollAlertLogsSync(
                        appCtx,
                        15_000,
                        15_000,
                        () -> stopped
                    );
                },
                2L,
                REST_CATCHUP_INTERVAL_SEC,
                TimeUnit.SECONDS
            );

            registerNetworkCallbackLocked(appCtx);

            sseThread = new Thread(
                () -> runSseLoop(appCtx),
                "SentinelSilentAlertSse"
            );
            sseThread.setDaemon(true);
            sseThread.start();
        }
    }

    public static void stop(Context ctx) {
        Context appCtx = ctx != null ? ctx.getApplicationContext() : null;
        synchronized (LOCK) {
            running = false;
            teardownLocked(appCtx);
        }
    }

    private static String getOrCreateClientId(Context ctx) {
        SharedPreferences prefs =
            ctx.getSharedPreferences(AlertNotificationHelper.AUTH_PREFS, Context.MODE_PRIVATE);
        String existing = prefs.getString(AlertNotificationHelper.BG_CLIENT_ID_KEY, null);
        if (existing != null && existing.matches("^[a-zA-Z0-9_-]{8,64}$")) {
            return existing;
        }
        String fresh = "android_bg_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        prefs.edit().putString(AlertNotificationHelper.BG_CLIENT_ID_KEY, fresh).apply();
        return fresh;
    }

    private static void registerNetworkCallbackLocked(final Context appCtx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        unregisterNetworkCallbackLocked(appCtx);
        try {
            ConnectivityManager cm =
                (ConnectivityManager) appCtx.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            networkCallbackInitialSeen = false;
            ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(@NonNull Network network) {
                    if (stopped) return;
                    if (!networkCallbackInitialSeen) {
                        networkCallbackInitialSeen = true;
                        return;
                    }
                    kickSseReconnectAndPoll(appCtx);
                }

                @Override
                public void onLost(@NonNull Network network) {
                    if (stopped) return;
                    disconnectActiveSseAsync();
                }
            };
            cm.registerDefaultNetworkCallback(cb);
            networkCallback = cb;
        } catch (Throwable ignored) {
            networkCallback = null;
        }
    }

    private static void unregisterNetworkCallbackLocked(Context appCtx) {
        ConnectivityManager.NetworkCallback cb = networkCallback;
        networkCallback = null;
        if (cb == null || appCtx == null) return;
        try {
            ConnectivityManager cm =
                (ConnectivityManager) appCtx.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                cm.unregisterNetworkCallback(cb);
            }
        } catch (Throwable ignored) {
            // Non-fatal
        }
    }

    private static void disconnectActiveSseAsync() {
        final HttpURLConnection connToClose = activeSseConn;
        activeSseConn = null;
        if (connToClose != null) {
            Thread closer = new Thread(() -> {
                try {
                    connToClose.disconnect();
                } catch (Throwable ignored) {
                    // ignore
                }
            }, "SentinelSseCloser");
            closer.setDaemon(true);
            closer.start();
        }
    }

    private static void kickSseReconnectAndPoll(final Context appCtx) {
        if (stopped) return;
        disconnectActiveSseAsync();
        Thread t = sseThread;
        if (t != null && t.isAlive()) {
            t.interrupt();
        }
        ScheduledExecutorService exec = catchUpExecutor;
        if (exec != null && !exec.isShutdown()) {
            try {
                exec.execute(() -> {
                    if (!stopped) {
                        AlertPollJobService.pollAlertLogsSync(appCtx, 12_000, 12_000, () -> stopped);
                    }
                });
            } catch (Throwable ignored) {
                // Non-fatal
            }
        }
    }

    private static void teardownLocked(Context appCtx) {
        stopped = true;
        WORKER_STARTED.set(false);
        activeSseToken = null;
        activeSseBaseUrl = null;
        unregisterNetworkCallbackLocked(appCtx);
        disconnectActiveSseAsync();
        if (sseThread != null) {
            sseThread.interrupt();
            sseThread = null;
        }
        if (catchUpExecutor != null) {
            catchUpExecutor.shutdownNow();
            catchUpExecutor = null;
        }
    }

    private static void runSseLoop(Context appCtx) {
        int backoffIdx = 0;
        String clientId = getOrCreateClientId(appCtx);

        try {
            while (!stopped) {
                if (
                    !AlertPollJobService.hasCredentials(appCtx) ||
                    !AlertNotificationHelper.isBackgroundSyncEnabled(appCtx) ||
                    !AlertNotificationHelper.areNotificationsEnabled(appCtx)
                ) {
                    break;
                }

                SharedPreferences authPrefs =
                    appCtx.getSharedPreferences(AlertNotificationHelper.AUTH_PREFS, Context.MODE_PRIVATE);
                String token = authPrefs.getString(AlertNotificationHelper.AUTH_TOKEN_KEY, null);
                String baseUrl = AlertNotificationHelper.getEffectiveApiBaseUrl(appCtx);
                if (
                    token == null ||
                    token.trim().isEmpty() ||
                    baseUrl == null ||
                    baseUrl.trim().isEmpty()
                ) {
                    break;
                }

                String trimmedToken = token.trim();
                String cleanBase = baseUrl.trim().replaceAll("/+$", "");
                if (!AlertNotificationHelper.isAllowedHttpsApiBaseUrl(cleanBase)) {
                    break;
                }
                activeSseToken = trimmedToken;
                activeSseBaseUrl = cleanBase;
                authErrorFrameDetected = false;

                HttpURLConnection conn = null;
                boolean receivedAnyData = false;
                int httpCode = 0;

                try {
                    String streamUrl =
                        cleanBase +
                        "/api/market/stream?clientId=" +
                        URLEncoder.encode(clientId, "UTF-8") +
                        "&requireAuth=1";

                    conn = (HttpURLConnection) new URL(streamUrl).openConnection();
                    activeSseConn = conn;
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(SSE_CONNECT_TIMEOUT_MS);
                    conn.setReadTimeout(SSE_READ_TIMEOUT_MS);
                    conn.setRequestProperty("Authorization", "Bearer " + trimmedToken);
                    conn.setRequestProperty("Accept", "text/event-stream");
                    conn.setRequestProperty("Cache-Control", "no-cache");
                    conn.setUseCaches(false);

                    httpCode = conn.getResponseCode();
                    if (httpCode >= 200 && httpCode < 300) {
                        backoffIdx = 0;
                        StringBuilder dataBuffer = new StringBuilder();
                        try (BufferedReader reader = new BufferedReader(
                            new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
                        )) {
                            String line;
                            while (!stopped && !authErrorFrameDetected && (line = reader.readLine()) != null) {
                                receivedAnyData = true;
                                if (line.isEmpty()) {
                                    if (dataBuffer.length() > 0) {
                                        handleSseFrame(appCtx, dataBuffer.toString());
                                        dataBuffer.setLength(0);
                                    }
                                    continue;
                                }
                                if (line.startsWith(":")) {
                                    continue;
                                }
                                if (line.startsWith("data:")) {
                                    if (dataBuffer.length() > 0) {
                                        dataBuffer.append('\n');
                                    }
                                    dataBuffer.append(line.substring(5).trim());
                                }
                            }
                        }
                        if (authErrorFrameDetected) {
                            httpCode = 401;
                        }
                    } else if (httpCode == 401 || httpCode == 403) {
                        AlertNotificationHelper.recordPollOutcome(
                            appCtx,
                            httpCode,
                            0,
                            "Session expired (" + httpCode + ") — open Sentinel to refresh"
                        );
                    } else {
                        AlertNotificationHelper.recordPollOutcome(
                            appCtx,
                            httpCode,
                            0,
                            "Stream HTTP " + httpCode
                        );
                    }
                } catch (Throwable err) {
                    if (authErrorFrameDetected) {
                        httpCode = 401;
                    } else if (!stopped) {
                        String msg = err.getClass().getSimpleName();
                        if (err.getMessage() != null && !err.getMessage().trim().isEmpty()) {
                            msg = msg + ": " + err.getMessage().trim();
                        }
                        AlertNotificationHelper.recordPollOutcome(appCtx, httpCode, 0, msg);
                    }
                } finally {
                    if (activeSseConn == conn) {
                        activeSseConn = null;
                    }
                    if (conn != null) {
                        try {
                            conn.disconnect();
                        } catch (Throwable ignored) {
                            // ignore
                        }
                    }
                }

                if (stopped) break;

                boolean wokenImmediately = Thread.interrupted();

                if (receivedAnyData && httpCode != 401 && httpCode != 403) {
                    AlertPollJobService.pollAlertLogsSync(appCtx, 10_000, 10_000, () -> stopped);
                }

                if (wokenImmediately) {
                    backoffIdx = 0;
                    continue;
                }

                long waitMs = (httpCode == 401 || httpCode == 403)
                    ? 60_000L
                    : RECONNECT_BACKOFF_MS[Math.min(backoffIdx, RECONNECT_BACKOFF_MS.length - 1)];
                backoffIdx = Math.min(backoffIdx + 1, RECONNECT_BACKOFF_MS.length - 1);

                try {
                    Thread.sleep(waitMs);
                } catch (InterruptedException interrupted) {
                    if (stopped) break;
                    backoffIdx = 0;
                }
            }
        } finally {
            if (Thread.currentThread() == sseThread) {
                running = false;
                WORKER_STARTED.set(false);
            }
        }
    }

    private static void handleSseFrame(Context appCtx, String rawJson) {
        if (rawJson == null || rawJson.trim().isEmpty()) return;
        try {
            JSONObject msg = new JSONObject(rawJson);
            String type = msg.optString("type", "");
            if ("error".equals(type)) {
                String errMsg = msg.optString("message", "");
                String lower = errMsg.toLowerCase(Locale.US);
                if (lower.contains("auth") || lower.contains("token")) {
                    authErrorFrameDetected = true;
                    AlertNotificationHelper.recordPollOutcome(
                        appCtx,
                        401,
                        0,
                        "Session expired (401) — open Sentinel to refresh"
                    );
                    disconnectActiveSseAsync();
                }
                return;
            }
            if (!"alert_triggered".equals(type)) {
                return;
            }
            JSONObject log = msg.optJSONObject("log");
            if (log == null) return;

            String id = log.optString("id", "");
            String symbol = log.optString("symbol", "ALERT");
            String message = log.optString("message", "");
            String note = log.optString("note", "");
            String triggeredAt = log.optString("triggeredAt", "");

            if (message.startsWith("[TEST]")) {
                return;
            }

            if (!triggeredAt.isEmpty()) {
                AlertNotificationHelper.seedLastPollIsoIfEmpty(appCtx, triggeredAt);
            }

            if (AlertNotificationHelper.shouldSkipLocalNotificationForLog(appCtx, log)) {
                if (!id.isEmpty()) {
                    AlertNotificationHelper.markSeenAndCheckDuplicate(appCtx, id);
                }
                return;
            }

            String title = "SENTINEL Alert · " + symbol;
            String body = (!note.isEmpty() && !"null".equalsIgnoreCase(note))
                ? (message + "\nNote: " + note)
                : message;
            boolean shown = AlertNotificationHelper.showNotification(appCtx, id, title, body, symbol);
            if (shown) {
                AlertNotificationHelper.recordPollOutcome(appCtx, 200, 1, "");
            }
        } catch (Throwable ignored) {
            // Ignore malformed SSE payload frames
        }
    }
}
