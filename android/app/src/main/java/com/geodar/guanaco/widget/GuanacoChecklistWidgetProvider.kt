package com.geodar.guanaco.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import com.geodar.guanaco.R

class GuanacoChecklistWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        for (appWidgetId in appWidgetIds) {
            updateChecklistWidget(context, appWidgetManager, appWidgetId)
        }
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
        updateChecklistWidget(context, appWidgetManager, appWidgetId)
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        super.onDeleted(context, appWidgetIds)
        for (id in appWidgetIds) {
            WidgetRepository.deleteWidgetScope(context, id)
        }
    }

    companion object {
        private fun immutableFlags(): Int {
            var flags = PendingIntent.FLAG_UPDATE_CURRENT
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags = flags or PendingIntent.FLAG_IMMUTABLE
            }
            return flags
        }

        private fun mutableTemplateFlags(): Int {
            var flags = PendingIntent.FLAG_UPDATE_CURRENT
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                flags = flags or PendingIntent.FLAG_MUTABLE
            }
            return flags
        }

        fun resolveEffectiveDark(context: Context, themeMode: String): Boolean {
            return when (themeMode) {
                "oled", "dark" -> true
                "light" -> false
                else -> {
                    val uiMode = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
                    uiMode == Configuration.UI_MODE_NIGHT_YES
                }
            }
        }

        fun resolveCardBackgroundRes(themeMode: String): Int {
            return when (themeMode) {
                "oled" -> R.drawable.widget_card_background_oled
                "dark" -> R.drawable.widget_card_background_dark
                "light" -> R.drawable.widget_card_background_light
                else -> R.drawable.widget_card_background
            }
        }

        fun updateChecklistWidget(
            context: Context,
            appWidgetManager: AppWidgetManager,
            appWidgetId: Int
        ) {
            val resolved = WidgetRepository.resolveWidgetList(context, appWidgetId)
            val isDark = resolveEffectiveDark(context, resolved.themeMode)
            val primaryTextColor = if (isDark) Color.WHITE else Color.parseColor("#1C1C1E")
            val secondaryTextColor = if (isDark) Color.parseColor("#A1A1AA") else Color.parseColor("#6C6C70")
            val dividerColor = when (resolved.themeMode) {
                "oled" -> Color.parseColor("#1F1F23")
                "dark" -> Color.parseColor("#2C2C2E")
                "light" -> Color.parseColor("#EFEFF4")
                else -> if (isDark) Color.parseColor("#2C2C2E") else Color.parseColor("#EFEFF4")
            }

            val views = RemoteViews(context.packageName, R.layout.widget_checklist)
            views.setInt(R.id.widget_root, "setBackgroundResource", resolveCardBackgroundRes(resolved.themeMode))
            views.setInt(R.id.widget_header_divider, "setBackgroundColor", dividerColor)
            views.setInt(R.id.widget_header_dot, "setColorFilter", resolved.accentColorInt)

            views.setTextViewText(R.id.widget_header_title, resolved.title)
            views.setTextColor(R.id.widget_header_title, primaryTextColor)

            views.setTextViewText(R.id.widget_header_count, resolved.tasks.size.toString())
            views.setViewVisibility(
                R.id.widget_header_count,
                if (resolved.hasSession) View.VISIBLE else View.GONE
            )

            views.setViewVisibility(
                R.id.widget_header_add_btn,
                if (resolved.hasSession && resolved.canAdd) View.VISIBLE else View.GONE
            )

            views.setTextViewText(R.id.widget_empty_title, resolved.emptyMessage)
            views.setTextColor(R.id.widget_empty_title, secondaryTextColor)

            if (resolved.emptyActionLabel.isNotBlank()) {
                views.setTextViewText(R.id.widget_empty_action, "+ ${resolved.emptyActionLabel}")
                views.setViewVisibility(R.id.widget_empty_action, View.VISIBLE)
            } else {
                views.setViewVisibility(R.id.widget_empty_action, View.GONE)
            }

            // Header tap -> open Guanaco to this widget's scope / list
            val openScopeIntent = WidgetUpdater.buildMainActivityIntent(
                context = context,
                action = WidgetUpdater.ACTION_OPEN_SCOPE,
                projectId = resolved.targetProjectId,
                scope = resolved.scope
            )
            val openScopePi = PendingIntent.getActivity(
                context,
                appWidgetId * 10 + 1,
                openScopeIntent,
                immutableFlags()
            )
            views.setOnClickPendingIntent(R.id.widget_header_title_tap, openScopePi)

            // '+' button & empty state tap -> open Guanaco with QuickAddBar focused
            val quickAddAction = if (resolved.hasSession && resolved.canAdd) {
                WidgetUpdater.ACTION_QUICK_ADD
            } else {
                WidgetUpdater.ACTION_OPEN_SCOPE
            }
            val addIntent = WidgetUpdater.buildMainActivityIntent(
                context = context,
                action = quickAddAction,
                projectId = resolved.targetProjectId,
                scope = resolved.scope
            )
            val addPi = PendingIntent.getActivity(
                context,
                appWidgetId * 10 + 2,
                addIntent,
                immutableFlags()
            )
            views.setOnClickPendingIntent(R.id.widget_header_add_btn, addPi)
            views.setOnClickPendingIntent(R.id.widget_empty_view, addPi)

            // Scrollable ListView adapter with per-widget unique URI so multiple widgets stay independent
            val serviceIntent = Intent(context, GuanacoChecklistWidgetService::class.java).apply {
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
                data = Uri.parse("guanaco://checklist-service/$appWidgetId")
            }
            @Suppress("DEPRECATION")
            views.setRemoteAdapter(R.id.widget_task_list, serviceIntent)
            views.setEmptyView(R.id.widget_task_list, R.id.widget_empty_view)

            // Row click template -> WidgetActionActivity (Theme.NoDisplay) handles both instant check-off and task open
            val rowTemplateIntent = Intent(context, WidgetActionActivity::class.java).apply {
                data = Uri.parse("guanaco://checklist-row-template/$appWidgetId")
            }
            val rowTemplatePi = PendingIntent.getActivity(
                context,
                appWidgetId * 10 + 3,
                rowTemplateIntent,
                mutableTemplateFlags()
            )
            views.setPendingIntentTemplate(R.id.widget_task_list, rowTemplatePi)

            appWidgetManager.updateAppWidget(appWidgetId, views)
        }
    }
}
