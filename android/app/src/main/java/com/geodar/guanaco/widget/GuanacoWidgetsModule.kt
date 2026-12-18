package com.geodar.guanaco.widget

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.lang.ref.WeakReference

class GuanacoWidgetsModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    init {
        activeInstanceRef = WeakReference(this)
    }

    override fun getName(): String = NAME

    override fun invalidate() {
        val current = activeInstanceRef?.get()
        if (current === this) {
            activeInstanceRef = null
        }
        super.invalidate()
    }

    @ReactMethod
    fun addListener(@Suppress("UNUSED_PARAMETER") eventName: String) {
        // Required for React Native NativeEventEmitter compatibility
    }

    @ReactMethod
    fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Int) {
        // Required for React Native NativeEventEmitter compatibility
    }

    @ReactMethod
    fun updateWidgetSnapshot(snapshotJson: String, promise: Promise) {
        try {
            WidgetRepository.saveSnapshotJson(reactContext.applicationContext, snapshotJson)
            WidgetUpdater.refreshAllWidgets(reactContext.applicationContext)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("WIDGET_SNAPSHOT_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun clearWidgetData(promise: Promise) {
        try {
            WidgetRepository.clearAllWidgetData(reactContext.applicationContext)
            WidgetUpdater.refreshAllWidgets(reactContext.applicationContext)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("WIDGET_CLEAR_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun drainPendingWidgetActions(promise: Promise) {
        try {
            val drained = WidgetRepository.drainPendingActions(reactContext.applicationContext)
            val result = Arguments.createMap()

            val idsArray = Arguments.createArray()
            for (id in drained.completedTaskIds) {
                idsArray.pushDouble(id.toDouble())
            }
            result.putArray("completedTaskIds", idsArray)

            val launch = drained.launchAction
            if (launch != null) {
                val launchMap = Arguments.createMap().apply {
                    putString("action", launch.action)
                    if (launch.taskId != null && launch.taskId != 0L) {
                        putDouble("taskId", launch.taskId.toDouble())
                    }
                    if (launch.projectId != null && launch.projectId > 0L) {
                        putDouble("projectId", launch.projectId.toDouble())
                    }
                    if (!launch.scope.isNullOrBlank()) {
                        putString("scope", launch.scope)
                    }
                }
                result.putMap("launchAction", launchMap)
            } else {
                result.putNull("launchAction")
            }

            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("WIDGET_DRAIN_ERROR", e.message, e)
        }
    }

    private fun emitPendingActionsSignal() {
        if (!reactContext.hasActiveReactInstance()) return
        try {
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(EVENT_WIDGET_ACTIONS_PENDING, Arguments.createMap())
        } catch (_: Exception) {
        }
    }

    companion object {
        const val NAME = "GuanacoWidgets"
        const val EVENT_WIDGET_ACTIONS_PENDING = "onGuanacoWidgetActionsPending"

        @Volatile
        private var activeInstanceRef: WeakReference<GuanacoWidgetsModule>? = null

        fun notifyPendingActionsFromNative() {
            activeInstanceRef?.get()?.emitPendingActionsSignal()
        }
    }
}
