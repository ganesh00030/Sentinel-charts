package io.sentinelchart.perpview

import android.app.ActivityManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.Display
import android.view.WindowManager
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.Locale

/**
 * Native Kotlin enhancements for Sentinel Chart Terminal's Capacitor Android shell.
 * Keeps zero-reinstall live web updates via Capacitor server.url while unlocking
 * trading-grade native display, refresh-rate, wake, diagnostics, cache-refresh, and haptic APIs.
 */
@CapacitorPlugin(name = "SentinelTerminalEnhancements")
class SentinelTerminalEnhancementsPlugin : Plugin() {

    @PluginMethod
    fun setKeepScreenOn(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        val currentActivity = activity
        if (currentActivity == null) {
            call.resolve(JSObject().put("enabled", false))
            return
        }
        currentActivity.runOnUiThread {
            try {
                if (enabled) {
                    currentActivity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    currentActivity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
                call.resolve(JSObject().put("enabled", enabled))
            } catch (_: Throwable) {
                call.resolve(JSObject().put("enabled", false))
            }
        }
    }

    @PluginMethod
    fun setPreferredRefreshRate(call: PluginCall) {
        val highRefresh = call.getBoolean("highRefresh", true) ?: true
        val currentActivity = activity
        if (currentActivity == null) {
            call.resolve(JSObject().put("applied", false).put("refreshRateHz", 60.0))
            return
        }
        currentActivity.runOnUiThread {
            try {
                val activeDisplay = resolveActiveDisplay(currentActivity)
                if (activeDisplay == null) {
                    call.resolve(JSObject().put("applied", false).put("refreshRateHz", 60.0))
                    return@runOnUiThread
                }

                val currentMode = activeDisplay.mode
                var targetMode: Display.Mode? = null
                if (highRefresh) {
                    val candidates = activeDisplay.supportedModes.filter {
                        it.physicalWidth == currentMode.physicalWidth &&
                            it.physicalHeight == currentMode.physicalHeight
                    }
                    targetMode = candidates.maxByOrNull { it.refreshRate } ?: currentMode
                }

                val attrs = currentActivity.window.attributes
                attrs.preferredDisplayModeId = targetMode?.modeId ?: 0
                currentActivity.window.attributes = attrs

                val hz = (targetMode?.refreshRate ?: currentMode.refreshRate).toDouble()
                call.resolve(JSObject().put("applied", true).put("refreshRateHz", hz))
            } catch (_: Throwable) {
                call.resolve(JSObject().put("applied", false).put("refreshRateHz", 60.0))
            }
        }
    }

    @PluginMethod
    fun getDevicePerformanceInfo(call: PluginCall) {
        val ctx = context
        if (ctx == null) {
            call.reject("Android context unavailable.")
            return
        }
        try {
            val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val memInfo = ActivityManager.MemoryInfo()
            am?.getMemoryInfo(memInfo)

            val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
            val powerSaveMode = pm?.isPowerSaveMode ?: false
            val refreshRateHz = resolveActiveDisplay(activity)?.refreshRate?.toDouble() ?: 60.0

            val result = JSObject()
                .put("totalRamMb", memInfo.totalMem / (1024L * 1024L))
                .put("availableRamMb", memInfo.availMem / (1024L * 1024L))
                .put("isLowRamDevice", am?.isLowRamDevice ?: false)
                .put("isPowerSaveMode", powerSaveMode)
                .put("refreshRateHz", refreshRateHz)
                .put("sdkInt", Build.VERSION.SDK_INT)
                .put("networkType", resolveNetworkType(ctx))
            call.resolve(result)
        } catch (err: Throwable) {
            call.reject("Failed to read device performance info: ${err.message}")
        }
    }

    @PluginMethod
    fun getRuntimeServerInfo(call: PluginCall) {
        val serverUrl = bridge?.serverUrl?.trim().orEmpty()
        val isLiveRemote = serverUrl.startsWith("https://", ignoreCase = true) ||
            serverUrl.startsWith("http://", ignoreCase = true)
        val result = JSObject()
            .put("liveServerUrl", serverUrl)
            .put("isLiveRemote", isLiveRemote)
        call.resolve(result)
    }

    @PluginMethod
    fun clearWebCacheAndReload(call: PluginCall) {
        val currentActivity = activity
        val webView = bridge?.webView
        if (currentActivity == null || webView == null) {
            call.resolve(JSObject().put("reloaded", false))
            return
        }
        currentActivity.runOnUiThread {
            try {
                // Clears HTTP asset cache only — preserves localStorage, IndexedDB, and login cookies.
                webView.clearCache(true)
                val targetUrl = bridge?.serverUrl?.trim().orEmpty()
                if (targetUrl.isNotEmpty()) {
                    webView.loadUrl(targetUrl)
                } else {
                    webView.reload()
                }
                call.resolve(JSObject().put("reloaded", true))
            } catch (_: Throwable) {
                call.resolve(JSObject().put("reloaded", false))
            }
        }
    }

    @Suppress("DEPRECATION")
    @PluginMethod
    fun performTradeHaptic(call: PluginCall) {
        val pattern = call.getString("pattern", "tick")?.trim()?.lowercase(Locale.US) ?: "tick"
        val ctx = context
        if (ctx == null) {
            call.resolve(JSObject().put("performed", false))
            return
        }
        try {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val manager = ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                manager?.defaultVibrator
            } else {
                ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            if (vibrator == null || !vibrator.hasVibrator()) {
                call.resolve(JSObject().put("performed", false))
                return
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val effect = when (pattern) {
                    "order_fill" -> VibrationEffect.createWaveform(longArrayOf(0, 18, 45, 28), -1)
                    "alert" -> VibrationEffect.createWaveform(longArrayOf(0, 35, 60, 35, 60, 50), -1)
                    "error" -> VibrationEffect.createWaveform(longArrayOf(0, 60, 40, 80), -1)
                    else -> {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
                        } else {
                            VibrationEffect.createOneShot(8, 70)
                        }
                    }
                }
                vibrator.vibrate(effect)
            } else {
                val durationMs = when (pattern) {
                    "order_fill" -> 35L
                    "alert" -> 70L
                    "error" -> 90L
                    else -> 8L
                }
                vibrator.vibrate(durationMs)
            }
            call.resolve(JSObject().put("performed", true))
        } catch (_: Throwable) {
            call.resolve(JSObject().put("performed", false))
        }
    }

    @Suppress("DEPRECATION")
    private fun resolveActiveDisplay(currentActivity: android.app.Activity?): Display? {
        if (currentActivity == null) return null
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                currentActivity.display
            } else {
                currentActivity.windowManager.defaultDisplay
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun resolveNetworkType(ctx: Context): String {
        return try {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return "unknown"
            val network = cm.activeNetwork ?: return "none"
            val caps = cm.getNetworkCapabilities(network) ?: return "none"
            when {
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
                else -> "other"
            }
        } catch (_: Throwable) {
            "unknown"
        }
    }
}
