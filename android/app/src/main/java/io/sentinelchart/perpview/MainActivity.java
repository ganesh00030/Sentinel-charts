package io.sentinelchart.perpview;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SentinelDevicePlugin.class);
        super.onCreate(savedInstanceState);
        AlertNotificationHelper.ensureChannel(getApplicationContext());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }

    @Override
    public void onStop() {
        super.onStop();
        try {
            AlertPollJobService.schedule(getApplicationContext());
        } catch (Throwable ignored) {
            // Non-fatal
        }
    }

    @CapacitorPlugin(
        name = "SentinelDevice",
        permissions = @Permission(
            strings = { Manifest.permission.POST_NOTIFICATIONS },
            alias = SentinelDevicePlugin.NOTIFICATIONS_ALIAS
        )
    )
    public static class SentinelDevicePlugin extends Plugin {
        static final String NOTIFICATIONS_ALIAS = "notifications";
        private static final String AUTH_PREFS = AlertNotificationHelper.AUTH_PREFS;
        private static final String AUTH_TOKEN_KEY = AlertNotificationHelper.AUTH_TOKEN_KEY;
        private static final String API_BASE_URL_KEY = AlertNotificationHelper.API_BASE_URL_KEY;

        @Override
        public void load() {
            AlertNotificationHelper.ensureChannel(getContext());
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
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || getPermissionState(NOTIFICATIONS_ALIAS) == PermissionState.GRANTED) {
                resolveNotificationPermissionState(call);
                return;
            }
            requestPermissionForAlias(NOTIFICATIONS_ALIAS, call, "notificationsPermissionCallback");
        }

        @PermissionCallback
        private void notificationsPermissionCallback(PluginCall call) {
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
                    editor.commit();

                    if (enabled && AlertPollJobService.hasCredentials(ctx)) {
                        AlertNotificationHelper.seedLastPollIsoNowIfEmpty(ctx.getApplicationContext());
                        AlertPollJobService.schedule(ctx.getApplicationContext());
                        configured = true;
                    } else if (!enabled) {
                        AlertPollJobService.cancel(ctx.getApplicationContext());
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
        public void saveAuthToken(PluginCall call) {
            boolean saved = false;
            try {
                Context ctx = getContext();
                String token = call.getString("token");
                if (ctx != null) {
                    SharedPreferences prefs = ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE);
                    SharedPreferences.Editor editor = prefs.edit();
                    if (token == null || token.trim().isEmpty()) {
                        editor.remove(AUTH_TOKEN_KEY);
                        AlertPollJobService.cancel(ctx.getApplicationContext());
                    } else {
                        editor.putString(AUTH_TOKEN_KEY, token.trim());
                    }
                    saved = editor.commit();
                    if (saved && token != null && !token.trim().isEmpty()) {
                        String existingUrl = prefs.getString(API_BASE_URL_KEY, null);
                        if (existingUrl != null && !existingUrl.trim().isEmpty()) {
                            AlertPollJobService.schedule(ctx.getApplicationContext());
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
