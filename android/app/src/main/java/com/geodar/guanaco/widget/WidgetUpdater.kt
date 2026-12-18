package com.geodar.guanaco.widget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.geodar.guanaco.MainActivity

object WidgetUpdater {
    const val EXTRA_WIDGET_ACTION = "guanaco_widget_action"
    const val EXTRA_WIDGET_TASK_ID = "guanaco_widget_task_id"
    const val EXTRA_WIDGET_PROJECT_ID = "guanaco_widget_project_id"
    const val EXTRA_WIDGET_SCOPE = "guanaco_widget_scope"

    const val ACTION_QUICK_ADD = "quick_add"
    const val ACTION_OPEN_TASK = "open_task"
    const val ACTION_OPEN_SCOPE = "open_scope"

    fun buildMainActivityIntent(
        context: Context,
        action: String,
        taskId: Long? = null,
        projectId: Long? = null,
        scope: String? = null
    ): Intent {
        return Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_CLEAR_TOP or
                Intent.FLAG_ACTIVITY_SINGLE_TOP
            data = Uri.parse(
                "guanaco://widget/$action?task=${taskId ?: 0L}&project=${projectId ?: 0L}&scope=${Uri.encode(scope ?: "")}"
            )
            putExtra(EXTRA_WIDGET_ACTION, action)
            if (taskId != null && taskId != 0L) {
                putExtra(EXTRA_WIDGET_TASK_ID, taskId)
            }
            if (projectId != null && projectId > 0L) {
                putExtra(EXTRA_WIDGET_PROJECT_ID, projectId)
            }
            if (!scope.isNullOrBlank()) {
                putExtra(EXTRA_WIDGET_SCOPE, scope)
            }
        }
    }

    fun refreshAllWidgets(context: Context) {
        val appContext = context.applicationContext
        val manager = AppWidgetManager.getInstance(appContext) ?: return

        val checklistComponent = ComponentName(appContext, GuanacoChecklistWidgetProvider::class.java)
        val checklistIds = manager.getAppWidgetIds(checklistComponent)
        if (checklistIds != null && checklistIds.isNotEmpty()) {
            @Suppress("DEPRECATION")
            manager.notifyAppWidgetViewDataChanged(checklistIds, com.geodar.guanaco.R.id.widget_task_list)
            for (widgetId in checklistIds) {
                GuanacoChecklistWidgetProvider.updateChecklistWidget(appContext, manager, widgetId)
            }
        }

        val quickAddComponent = ComponentName(appContext, GuanacoQuickAddWidgetProvider::class.java)
        val quickAddIds = manager.getAppWidgetIds(quickAddComponent)
        if (quickAddIds != null && quickAddIds.isNotEmpty()) {
            for (widgetId in quickAddIds) {
                GuanacoQuickAddWidgetProvider.updateQuickAddWidget(appContext, manager, widgetId)
            }
        }
    }
}
