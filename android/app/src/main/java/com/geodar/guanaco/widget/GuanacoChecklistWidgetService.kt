package com.geodar.guanaco.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.view.View
import android.widget.RemoteViews
import android.widget.RemoteViewsService
import com.geodar.guanaco.R

class GuanacoChecklistWidgetService : RemoteViewsService() {
    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory {
        val appWidgetId = intent.getIntExtra(
            AppWidgetManager.EXTRA_APPWIDGET_ID,
            AppWidgetManager.INVALID_APPWIDGET_ID
        )
        return ChecklistRemoteViewsFactory(applicationContext, appWidgetId)
    }
}

private class ChecklistRemoteViewsFactory(
    private val context: Context,
    private val appWidgetId: Int
) : RemoteViewsService.RemoteViewsFactory {

    private var tasks: List<WidgetTask> = emptyList()
    private var showProjectInMeta: Boolean = false
    private var scope: String = WidgetRepository.SCOPE_TODAY
    private var themeMode: String = "system"
    private var overduePrefix: String = ""

    override fun onCreate() {
        loadData()
    }

    override fun onDataSetChanged() {
        loadData()
    }

    private fun loadData() {
        val resolved = WidgetRepository.resolveWidgetList(context, appWidgetId)
        val snap = WidgetRepository.loadSnapshot(context)
        tasks = resolved.tasks.take(60)
        showProjectInMeta = resolved.showProjectInMeta
        scope = resolved.scope
        themeMode = resolved.themeMode
        overduePrefix = snap.strings?.overduePrefix?.takeIf { it.isNotBlank() }
            ?: context.getString(R.string.widget_overdue_prefix)
    }

    override fun onDestroy() {
        tasks = emptyList()
    }

    override fun getCount(): Int = tasks.size

    override fun getViewAt(position: Int): RemoteViews? {
        val currentTasks = tasks
        if (position < 0 || position >= currentTasks.size) return null
        val item = currentTasks[position]

        val isDark = GuanacoChecklistWidgetProvider.resolveEffectiveDark(context, themeMode)
        val titleColor = if (isDark) Color.WHITE else Color.parseColor("#1C1C1E")
        val secondaryColor = if (isDark) Color.parseColor("#A1A1AA") else Color.parseColor("#6C6C70")
        val overdueColor = if (isDark) Color.parseColor("#FF453A") else Color.parseColor("#D70015")
        val accentColor = if (isDark) Color.parseColor("#0A84FF") else Color.parseColor("#007AFF")
        val urgentColor = if (isDark) Color.parseColor("#FF9F0A") else Color.parseColor("#C93400")
        val checkTint = when {
            item.isOverdue -> overdueColor
            item.priority >= 4 -> urgentColor
            item.priority == 3 -> accentColor
            else -> secondaryColor
        }

        val row = RemoteViews(context.packageName, R.layout.widget_checklist_row)
        row.setTextViewText(R.id.widget_row_title, item.title)
        row.setTextColor(R.id.widget_row_title, titleColor)
        row.setInt(R.id.widget_row_check_icon, "setColorFilter", checkTint)

        val metaParts = ArrayList<String>(3)
        if (!item.dueLabel.isNullOrBlank()) {
            if (item.isOverdue) {
                metaParts.add("$overduePrefix · ${item.dueLabel}")
            } else {
                metaParts.add(item.dueLabel)
            }
        }
        if (item.priority > 0) {
            metaParts.add("!".repeat(item.priority.coerceIn(1, 5)))
        }
        if (showProjectInMeta && !item.projectTitle.isNullOrBlank()) {
            metaParts.add(item.projectTitle)
        }

        if (metaParts.isNotEmpty()) {
            row.setTextViewText(R.id.widget_row_meta, metaParts.joinToString(" · "))
            val metaColor = when {
                item.isOverdue -> overdueColor
                item.isDueToday -> accentColor
                item.priority >= 3 -> urgentColor
                else -> secondaryColor
            }
            row.setTextColor(R.id.widget_row_meta, metaColor)
            row.setViewVisibility(R.id.widget_row_meta, View.VISIBLE)
        } else {
            row.setViewVisibility(R.id.widget_row_meta, View.GONE)
        }

        if (item.canDone) {
            row.setViewVisibility(R.id.widget_row_check_btn, View.VISIBLE)
            val completeFillIn = Intent().apply {
                putExtra(WidgetActionActivity.EXTRA_ROW_ACTION, WidgetActionActivity.ROW_ACTION_COMPLETE)
                putExtra(WidgetUpdater.EXTRA_WIDGET_TASK_ID, item.id)
                putExtra(WidgetUpdater.EXTRA_WIDGET_PROJECT_ID, item.projectId)
                putExtra(WidgetUpdater.EXTRA_WIDGET_SCOPE, scope)
            }
            row.setOnClickFillInIntent(R.id.widget_row_check_btn, completeFillIn)
        } else {
            row.setViewVisibility(R.id.widget_row_check_btn, View.INVISIBLE)
        }

        val openTaskFillIn = Intent().apply {
            putExtra(WidgetActionActivity.EXTRA_ROW_ACTION, WidgetActionActivity.ROW_ACTION_OPEN_TASK)
            putExtra(WidgetUpdater.EXTRA_WIDGET_TASK_ID, item.id)
            putExtra(WidgetUpdater.EXTRA_WIDGET_PROJECT_ID, item.projectId)
            putExtra(WidgetUpdater.EXTRA_WIDGET_SCOPE, scope)
        }
        row.setOnClickFillInIntent(R.id.widget_row_body_tap, openTaskFillIn)

        return row
    }

    override fun getLoadingView(): RemoteViews? = null

    override fun getViewTypeCount(): Int = 1

    override fun getItemId(position: Int): Long {
        val currentTasks = tasks
        return if (position in currentTasks.indices) currentTasks[position].id else position.toLong()
    }

    override fun hasStableIds(): Boolean = true
}
