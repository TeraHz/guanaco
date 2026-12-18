package com.geodar.guanaco.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import com.geodar.guanaco.R

class GuanacoQuickAddWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        for (appWidgetId in appWidgetIds) {
            updateQuickAddWidget(context, appWidgetManager, appWidgetId)
        }
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
        updateQuickAddWidget(context, appWidgetManager, appWidgetId, newOptions)
    }

    companion object {
        fun updateQuickAddWidget(
            context: Context,
            appWidgetManager: AppWidgetManager,
            appWidgetId: Int,
            optionsOverride: Bundle? = null
        ) {
            val snapshot = WidgetRepository.loadSnapshot(context)
            val isDark = GuanacoChecklistWidgetProvider.resolveEffectiveDark(context, snapshot.themeMode)
            val hintColor = if (isDark) Color.parseColor("#A1A1AA") else Color.parseColor("#6C6C70")
            val hintText = snapshot.strings?.addTaskHint?.takeIf { it.isNotBlank() }
                ?: context.getString(R.string.widget_add_task_hint)

            val opts = optionsOverride ?: appWidgetManager.getAppWidgetOptions(appWidgetId)
            val minWidthDp = opts?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 140) ?: 140
            val isCompact1x1 = minWidthDp in 1..109

            val views = RemoteViews(context.packageName, R.layout.widget_quick_add)
            views.setInt(
                R.id.widget_quick_add_root,
                "setBackgroundResource",
                GuanacoChecklistWidgetProvider.resolveCardBackgroundRes(snapshot.themeMode)
            )
            views.setTextViewText(R.id.widget_quick_add_label, hintText)
            views.setTextColor(R.id.widget_quick_add_label, hintColor)
            views.setViewVisibility(
                R.id.widget_quick_add_label,
                if (isCompact1x1) View.GONE else View.VISIBLE
            )

            val launchIntent = WidgetUpdater.buildMainActivityIntent(
                context = context,
                action = WidgetUpdater.ACTION_QUICK_ADD
            )
            var flags = PendingIntent.FLAG_UPDATE_CURRENT
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags = flags or PendingIntent.FLAG_IMMUTABLE
            }
            val pi = PendingIntent.getActivity(context, 900000 + appWidgetId, launchIntent, flags)
            views.setOnClickPendingIntent(R.id.widget_quick_add_root, pi)

            appWidgetManager.updateAppWidget(appWidgetId, views)
        }
    }
}
