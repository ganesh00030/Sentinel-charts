package io.sentinelchart.perpview;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Restores Android background alert polling automatically after device reboot or app update.
 */
public class AlertBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (
            Intent.ACTION_BOOT_COMPLETED.equals(action) ||
            Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
        ) {
            Context appCtx = context.getApplicationContext();
            AlertNotificationHelper.ensureChannel(appCtx);
            AlertNotificationHelper.clearLegacyMonitorNotification(appCtx);
            AlertPollJobService.schedule(appCtx);
            AlertPollJobService.scheduleImmediateCatchUp(appCtx);
            BackgroundAlertStreamManager.startOrRefresh(appCtx);
        }
    }
}
