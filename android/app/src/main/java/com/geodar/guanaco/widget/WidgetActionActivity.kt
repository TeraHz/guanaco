package com.geodar.guanaco.widget

import android.app.Activity
import android.os.Bundle

/**
 * Zero-UI (`Theme.NoDisplay`) activity handling `PendingIntentTemplate` row clicks from the Checklist Widget.
 * - For `ROW_ACTION_COMPLETE`: marks the task complete on disk, refreshes home-screen widgets in 0ms,
 *   notifies React Native if running, and finishes immediately inside `onCreate` with zero window draw.
 * - For `ROW_ACTION_OPEN_TASK`: forwards directly to `MainActivity` without hitting Android 12+ background
 *   trampoline restrictions.
 */
class WidgetActionActivity : Activity() {
    companion object {
        const val EXTRA_ROW_ACTION = "guanaco_row_action"
        const val ROW_ACTION_COMPLETE = "complete"
        const val ROW_ACTION_OPEN_TASK = "open_task"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val rowAction = intent?.getStringExtra(EXTRA_ROW_ACTION)
        val taskId = intent?.getLongExtra(WidgetUpdater.EXTRA_WIDGET_TASK_ID, 0L) ?: 0L
        val projectId = intent?.getLongExtra(WidgetUpdater.EXTRA_WIDGET_PROJECT_ID, 0L) ?: 0L
        val scope = intent?.getStringExtra(WidgetUpdater.EXTRA_WIDGET_SCOPE)

        when (rowAction) {
            ROW_ACTION_COMPLETE -> {
                if (taskId != 0L) {
                    WidgetRepository.recordTaskCompleted(applicationContext, taskId)
                    WidgetUpdater.refreshAllWidgets(applicationContext)
                    GuanacoWidgetsModule.notifyPendingActionsFromNative()
                }
            }

            ROW_ACTION_OPEN_TASK -> {
                val openIntent = WidgetUpdater.buildMainActivityIntent(
                    context = applicationContext,
                    action = WidgetUpdater.ACTION_OPEN_TASK,
                    taskId = taskId.takeIf { it != 0L },
                    projectId = projectId.takeIf { it > 0L },
                    scope = scope
                )
                startActivity(openIntent)
            }
        }

        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
        finish()
    }
}
