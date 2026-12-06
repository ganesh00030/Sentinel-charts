package io.sentinelchart.perpview;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SentinelDevicePlugin.class);
        super.onCreate(savedInstanceState);
    }

    @CapacitorPlugin(name = "SentinelDevice")
    public static class SentinelDevicePlugin extends Plugin {
        private static final String AUTH_PREFS = "sentinel_auth_store";
        private static final String AUTH_TOKEN_KEY = "jwt_token";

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
                    } else {
                        editor.putString(AUTH_TOKEN_KEY, token.trim());
                    }
                    saved = editor.commit();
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
