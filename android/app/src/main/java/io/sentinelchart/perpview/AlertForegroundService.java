package io.sentinelchart.perpview;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.IBinder;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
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
 * Persistent 24/7 dataSync Foreground Service for Android.
 * Holds an active Server-Sent Events (/api/market/stream?requireAuth=1) connection authenticated via
 * Authorization Bearer header to receive real-time alert_triggered events in < 1 second
 * even when the WebView activity is paused or Doze/ColorOS background throttling is active,
 * paired with a 45-second REST catch-up poll and ConnectivityManager NetworkCallback for instant
 * Wi-Fi <-> Mobile Data handover recovery.
 */
public class AlertForegroundService extends Service {
    private static final int FOREGROUND_NOTIF_ID = 4409;
    private static final long REST_CATCHUP_INTERVAL_SEC = 45L;
    private static final int SSE_CONNECT_TIMEOUT_MS = 20_000;
    private static final int SSE_READ_TIMEOUT_MS = 75_000;
    private static final long[] RECONNECT_BACKOFF_MS = new long[] { 3_000L, 6_000L, 15_000L, 30_000L };

    private static volatile boolean running = false;

    private final AtomicBoolean workerStarted = new AtomicBoolean(false);
    private volatile boolean stopped = false;
    private volatile HttpURLConnection activeSseConn = null;
    private volatile String activeSseToken = null;
    private volatile String activeSseBaseUrl = null;
    private volatile boolean authErrorFrameDetected = false;
    private volatile boolean networkCallbackInitialSeen = false;
    private ConnectivityManager.NetworkCallback networkCallback = null;
    private Thread sseThread = null;
    private ScheduledExecutorService catchUpExecutor = null;

    public static boolean isRunning() {
        return running;
    }

    /**
     * Starts the foreground monitor safely ONLY from foreground/user-active contexts.
     * Never throws if Android 12–16 blocks background FGS start.
     */
    public static void startSafely(Context ctx) {
        if (ctx == null) return;
        Context appCtx = ctx.getApplicationContext();
        if (
            !AlertPollJobService.hasCredentials(appCtx) ||
            !AlertNotificationHelper.isBackgroundSyncEnabled(appCtx) ||
            !AlertNotificationHelper.areNotificationsEnabled(appCtx)
        ) {
            return;
        }
        try {
            Intent intent = new Intent(appCtx, AlertForegroundService.class);
            ContextCompat.startForegroundService(appCtx, intent);
        } catch (Throwable ignored) {
            // Android 12–16 may throw ForegroundServiceStartNotAllowedException outside foreground;
            // JobScheduler + AlarmManager backups handle polling cleanly.
        }
    }

    public static void stop(Context ctx) {
        running = false;
        if (ctx == null) return;
        try {
            Context appCtx = ctx.getApplicationContext();
            appCtx.stopService(new Intent(appCtx, AlertForegroundService.class));
        } catch (Throwable ignored) {
            // Non-fatal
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

    @Override
    public void onCreate() {
        super.onCreate();
        Context appCtx = getApplicationContext();
        AlertNotificationHelper.ensureChannel(appCtx);
        AlertNotificationHelper.ensureMonitorChannel(appCtx);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Context appCtx = getApplicationContext();
        Notification monitorNotification =
            AlertNotificationHelper.buildForegroundMonitorNotification(appCtx);

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    FOREGROUND_NOTIF_ID,
                    monitorNotification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                );
            } else {
                startForeground(FOREGROUND_NOTIF_ID, monitorNotification);
            }
        } catch (Throwable err) {
            running = false;
            stopSelf(startId);
            return START_NOT_STICKY;
        }

        if (
            !AlertPollJobService.hasCredentials(appCtx) ||
            !AlertNotificationHelper.isBackgroundSyncEnabled(appCtx) ||
            !AlertNotificationHelper.areNotificationsEnabled(appCtx)
        ) {
            running = false;
            teardownWorkers(appCtx);
            stopSelf(startId);
            return START_NOT_STICKY;
        }

        stopped = false;
        running = true;
        startOrRefreshWorkers(appCtx);
        return START_STICKY;
    }

    private synchronized void startOrRefreshWorkers(final Context appCtx) {
        boolean workersHealthy =
            workerStarted.get() &&
            sseThread != null &&
            sseThread.isAlive() &&
            catchUpExecutor != null &&
            !catchUpExecutor.isShutdown() &&
            !catchUpExecutor.isTerminated();

        if (workersHealthy) {
            // If credentials or API base URL changed (e.g. token refresh / re-login), immediately cycle SSE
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

        // Clean any dead/stale worker handles before starting fresh
        teardownWorkers(appCtx);
        stopped = false;
        workerStarted.set(true);

        catchUpExecutor = Executors.newSingleThreadScheduledExecutor();
        catchUpExecutor.scheduleWithFixedDelay(
            () -> {
                if (stopped) return;
                if (
                    !AlertPollJobService.hasCredentials(appCtx) ||
                    !AlertNotificationHelper.isBackgroundSyncEnabled(appCtx)
                ) {
                    stopped = true;
                    running = false;
                    stopSelf();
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

        registerNetworkCallback(appCtx);

        sseThread = new Thread(
            () -> runSseLoop(appCtx),
            "SentinelAlertSseMonitor"
        );
        sseThread.setDaemon(true);
        sseThread.start();
    }

    private void registerNetworkCallback(final Context appCtx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        unregisterNetworkCallback(appCtx);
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
                    // Network restored or handed over (Wi-Fi <-> Mobile Data / Doze wakeup):
                    // break any half-open TCP socket immediately and run a quick catch-up poll.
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

    private void unregisterNetworkCallback(Context appCtx) {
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

    private void disconnectActiveSseAsync() {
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

    private void kickSseReconnectAndPoll(final Context appCtx) {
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

    private void runSseLoop(Context appCtx) {
        int backoffIdx = 0;
        String clientId = getOrCreateClientId(appCtx);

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
                                // Keepalive comment frame; nothing to dispatch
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

            // Clear interrupted flag if we were woken by credential refresh or network handover
            boolean wokenImmediately = Thread.interrupted();

            if (receivedAnyData && httpCode != 401 && httpCode != 403) {
                // Run a quick catch-up REST poll right after an active stream drops so nothing triggered during reconnect is missed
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
    }

    private void handleSseFrame(Context appCtx, String rawJson) {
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

    private synchronized void teardownWorkers(Context appCtx) {
        stopped = true;
        workerStarted.set(false);
        activeSseToken = null;
        activeSseBaseUrl = null;
        unregisterNetworkCallback(appCtx);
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

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        Context appCtx = getApplicationContext();
        if (
            AlertPollJobService.hasCredentials(appCtx) &&
            AlertNotificationHelper.isBackgroundSyncEnabled(appCtx)
        ) {
            AlertPollJobService.schedule(appCtx);
            AlertPollAlarmReceiver.scheduleNext(appCtx);
        }
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        // Android 15/16 (API 35+) enforces a 6h cumulative dataSync foreground quota per 24h.
        // Hand off cleanly to JobScheduler + AlarmManager and reset worker state so subsequent restarts work.
        Context appCtx = getApplicationContext();
        running = false;
        teardownWorkers(appCtx);
        if (
            AlertPollJobService.hasCredentials(appCtx) &&
            AlertNotificationHelper.isBackgroundSyncEnabled(appCtx)
        ) {
            AlertPollJobService.schedule(appCtx);
            AlertPollAlarmReceiver.scheduleNext(appCtx);
            AlertPollJobService.scheduleImmediateCatchUp(appCtx);
        }
        stopSelf(startId);
    }

    @Override
    public void onDestroy() {
        running = false;
        teardownWorkers(getApplicationContext());
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
