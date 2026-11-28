package io.sentinelchart.perpview;

import android.content.Context;
import android.os.Bundle;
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
    }
}
