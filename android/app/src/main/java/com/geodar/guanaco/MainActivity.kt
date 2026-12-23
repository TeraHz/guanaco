package com.geodar.guanaco

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

import expo.modules.ReactActivityDelegateWrapper
import com.geodar.guanaco.widget.GuanacoWidgetsModule
import com.geodar.guanaco.widget.WidgetRepository
import com.geodar.guanaco.widget.WidgetUpdater

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // Set the theme to AppTheme BEFORE onCreate to support
    // coloring the background, status bar, and navigation bar.
    // This is required for expo-splash-screen.
    setTheme(R.style.AppTheme);
    super.onCreate(null)
    captureWidgetIntent(intent)
    captureShareIntent(intent)

    val appLockEnabled = getSharedPreferences("guanaco_security", Context.MODE_PRIVATE)
      .getBoolean("app_lock_enabled", false)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      setRecentsScreenshotEnabled(!appLockEnabled)
    } else if (appLockEnabled) {
      window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    } else {
      window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    val contentView = findViewById<View>(android.R.id.content)
    if (contentView != null) {
      ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, insets ->
        val imeInsets = insets.getInsets(WindowInsetsCompat.Type.ime())
        view.setPadding(
          view.paddingLeft,
          view.paddingTop,
          view.paddingRight,
          imeInsets.bottom
        )
        insets
      }

      ViewCompat.setWindowInsetsAnimationCallback(
        contentView,
        object : WindowInsetsAnimationCompat.Callback(DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
          override fun onProgress(
            insets: WindowInsetsCompat,
            runningAnimations: List<WindowInsetsAnimationCompat>
          ): WindowInsetsCompat {
            val imeInsets = insets.getInsets(WindowInsetsCompat.Type.ime())
            contentView.setPadding(
              contentView.paddingLeft,
              contentView.paddingTop,
              contentView.paddingRight,
              imeInsets.bottom
            )
            return insets
          }
        }
      )
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    captureWidgetIntent(intent)
    captureShareIntent(intent)
  }

  private fun safeTruncate(input: String?, maxLen: Int): String? {
    if (input == null) return null
    if (input.length <= maxLen) return input
    var end = maxLen
    if (end > 0 && Character.isHighSurrogate(input[end - 1])) {
      end -= 1
    }
    return input.substring(0, end)
  }

  private fun captureShareIntent(incoming: Intent?) {
    if (incoming == null) return
    if ((incoming.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return
    if (incoming.action != Intent.ACTION_SEND) return
    val mimeType = incoming.type ?: return
    if (!mimeType.startsWith("text/")) return

    val subject = safeTruncate(incoming.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString(), 500)
    val text = safeTruncate(incoming.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString(), 10000)

    // Clear extras so activity recreation never replays the same share twice
    incoming.removeExtra(Intent.EXTRA_SUBJECT)
    incoming.removeExtra(Intent.EXTRA_TEXT)

    if (subject.isNullOrBlank() && text.isNullOrBlank()) return
    GuanacoWidgetsModule.stageShareIntent(subject, text)
  }

  private fun captureWidgetIntent(incoming: Intent?) {
    if (incoming == null) return
    val widgetAction = incoming.getStringExtra(WidgetUpdater.EXTRA_WIDGET_ACTION)
    if (widgetAction.isNullOrBlank()) return

    val taskId = incoming.getLongExtra(WidgetUpdater.EXTRA_WIDGET_TASK_ID, 0L).takeIf { it != 0L }
    val projectId = incoming.getLongExtra(WidgetUpdater.EXTRA_WIDGET_PROJECT_ID, 0L).takeIf { it > 0L }
    val scope = incoming.getStringExtra(WidgetUpdater.EXTRA_WIDGET_SCOPE)

    // Clear extra so configuration changes / activity recreation never replay the same tap twice
    incoming.removeExtra(WidgetUpdater.EXTRA_WIDGET_ACTION)

    WidgetRepository.stageLaunchAction(
      action = widgetAction,
      taskId = taskId,
      projectId = projectId,
      scope = scope
    )
    GuanacoWidgetsModule.notifyPendingActionsFromNative()
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "main"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate {
    return ReactActivityDelegateWrapper(
          this,
          BuildConfig.IS_NEW_ARCHITECTURE_ENABLED,
          object : DefaultReactActivityDelegate(
              this,
              mainComponentName,
              fabricEnabled
          ){})
  }

  /**
    * Align the back button behavior with Android S
    * where moving root activities to background instead of finishing activities.
    * @see <a href="https://developer.android.com/reference/android/app/Activity#onBackPressed()">onBackPressed</a>
    */
  override fun invokeDefaultOnBackPressed() {
      if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.R) {
          if (!moveTaskToBack(false)) {
              // For non-root activities, use the default implementation to finish them.
              super.invokeDefaultOnBackPressed()
          }
          return
      }

      // Use the default back button implementation on Android S
      // because it's doing more than [Activity.moveTaskToBack] in fact.
      super.invokeDefaultOnBackPressed()
  }
}
