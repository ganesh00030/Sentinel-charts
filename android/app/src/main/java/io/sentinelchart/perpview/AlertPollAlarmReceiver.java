package io.sentinelchart.perpview;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Doze-resilient AlarmManager background alert wakeup (ZERO persistent notification).
 * Uses setExactAndAllowWhileIdle every 5m when permitted (Android <12 or SCHEDULE_EXACT_ALARM
 * granted), falling back to setAndAllowWhileIdle every 5m so ColorOS/OxygenOS/Android 12+
 * deliver Sentinel price and SMC alerts reliably in background without a status-bar monitor card.
 */
public class AlertPollAlarmReceiver extends BroadcastReceiver {
    private static final int ALARM_REQUEST_CODE = 4403;
    private static final long ALARM_INTERVAL_EXACT_MS = 5L * 60L * 1000L;
    private static final long ALARM_INTERVAL_FALLBACK_MS = 5L * 60L * 1000L;
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    private static PendingIntent buildPendingIntent(Context ctx, int flags) {
        Intent intent = new Intent(ctx, AlertPollAlarmReceiver.class);
        intent.setAction("io.sentinelchart.perpview.ACTION_ALARM_POLL");
        int effectiveFlags = flags;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            effectiveFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(ctx, ALARM_REQUEST_CODE, intent, effectiveFlags);
    }

    public static void scheduleNext(Context ctx) {
        if (
            ctx == null ||
            !AlertPollJobService.hasCredentials(ctx) ||
            !AlertNotificationHelper.isBackgroundSyncEnabled(ctx)
        ) {
            return;
        }
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;

        PendingIntent pi = buildPendingIntent(ctx, PendingIntent.FLAG_UPDATE_CURRENT);
        boolean canExact =
            Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms();
        long intervalMs = canExact ? ALARM_INTERVAL_EXACT_MS : ALARM_INTERVAL_FALLBACK_MS;
        long triggerAtElapsed = SystemClock.elapsedRealtime() + intervalMs;

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (canExact) {
                    am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtElapsed, pi);
                } else {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtElapsed, pi);
                }
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtElapsed, pi);
            } else {
                am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtElapsed, pi);
            }
        } catch (Throwable ignored) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtElapsed, pi);
                } else {
                    am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtElapsed, pi);
                }
            } catch (Throwable ignoredAgain) {
                // Non-fatal
            }
        }
    }

    public static void cancel(Context ctx) {
        if (ctx == null) return;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        try {
            PendingIntent pi = buildPendingIntent(ctx, PendingIntent.FLAG_NO_CREATE);
            if (pi != null) {
                am.cancel(pi);
                pi.cancel();
            }
        } catch (Throwable ignored) {
            // ignore
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null) return;
        final Context appCtx = context.getApplicationContext();
        if (
            !AlertPollJobService.hasCredentials(appCtx) ||
            !AlertNotificationHelper.isBackgroundSyncEnabled(appCtx)
        ) {
            cancel(appCtx);
            return;
        }

        final PendingResult pendingResult = goAsync();
        EXECUTOR.execute(() -> {
            PowerManager.WakeLock wakeLock = null;
            try {
                try {
                    PowerManager pm = (PowerManager) appCtx.getSystemService(Context.POWER_SERVICE);
                    if (pm != null) {
                        wakeLock = pm.newWakeLock(
                            PowerManager.PARTIAL_WAKE_LOCK,
                            "sentinel:AlertPollAlarmWakeLock"
                        );
                        wakeLock.setReferenceCounted(false);
                        wakeLock.acquire(9_000L);
                    }
                } catch (Throwable ignored) {
                    wakeLock = null;
                }

                // Keep under Android's 10s BroadcastReceiver limit; hand off to JobService (25s timeout) on cold starts.
                AlertPollJobService.PollOutcome outcome =
                    AlertPollJobService.pollAlertLogsSync(appCtx, 7_500, 7_500, () -> false);
                if (outcome == AlertPollJobService.PollOutcome.NETWORK_ERROR) {
                    AlertPollJobService.scheduleImmediateCatchUp(appCtx);
                }
            } finally {
                if (
                    AlertPollJobService.hasCredentials(appCtx) &&
                    AlertNotificationHelper.isBackgroundSyncEnabled(appCtx)
                ) {
                    AlertNotificationHelper.clearLegacyMonitorNotification(appCtx);
                    AlertPollJobService.schedule(appCtx);
                    BackgroundAlertStreamManager.startOrRefresh(appCtx);
                }
                if (wakeLock != null && wakeLock.isHeld()) {
                    try {
                        wakeLock.release();
                    } catch (Throwable ignored) {
                        // ignore
                    }
                }
                pendingResult.finish();
            }
        });
    }
}
