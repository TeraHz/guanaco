package com.geodar.guanaco.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.ImageView
import android.widget.ListView
import android.widget.TextView
import com.geodar.guanaco.R

private data class ConfigOption(
    val scope: String,
    val title: String,
    val dotColor: Int
)

class GuanacoWidgetConfigureActivity : Activity() {

    private var appWidgetId: Int = AppWidgetManager.INVALID_APPWIDGET_ID

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Default to CANCELED if user backs out without picking an option
        setResult(RESULT_CANCELED)

        appWidgetId = intent?.extras?.getInt(
            AppWidgetManager.EXTRA_APPWIDGET_ID,
            AppWidgetManager.INVALID_APPWIDGET_ID
        ) ?: AppWidgetManager.INVALID_APPWIDGET_ID

        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish()
            return
        }

        setContentView(R.layout.activity_widget_configure)

        val snapshot = WidgetRepository.loadSnapshot(applicationContext)
        val s = snapshot.strings
        val currentScope = WidgetRepository.getWidgetScope(applicationContext, appWidgetId)

        val titleView = findViewById<TextView>(R.id.config_title)
        val localizedHeader = s?.configTitle?.takeIf { it.isNotBlank() }
            ?: getString(R.string.widget_config_title)
        titleView.text = localizedHeader

        val options = ArrayList<ConfigOption>()
        options.add(
            ConfigOption(
                scope = WidgetRepository.SCOPE_TODAY,
                title = s?.todayOverdue?.takeIf { it.isNotBlank() }
                    ?: getString(R.string.widget_today_overdue),
                dotColor = Color.parseColor("#FF9F0A")
            )
        )
        options.add(
            ConfigOption(
                scope = WidgetRepository.SCOPE_ACTIVE,
                title = s?.activeList?.takeIf { it.isNotBlank() }
                    ?: getString(R.string.widget_active_list),
                dotColor = Color.parseColor("#0A84FF")
            )
        )
        options.add(
            ConfigOption(
                scope = WidgetRepository.SCOPE_ALL,
                title = s?.allTasks?.takeIf { it.isNotBlank() }
                    ?: getString(R.string.widget_all_tasks),
                dotColor = Color.parseColor("#5E5CE6")
            )
        )
        if (!snapshot.isLocalMode && snapshot.hasSession) {
            options.add(
                ConfigOption(
                    scope = WidgetRepository.SCOPE_MY_TASKS,
                    title = s?.myOpenTasks?.takeIf { it.isNotBlank() }
                        ?: getString(R.string.widget_my_open_tasks),
                    dotColor = Color.parseColor("#30D158")
                )
            )
        }

        val defaultListDot = Color.parseColor("#0A84FF")
        for (proj in snapshot.projects) {
            options.add(
                ConfigOption(
                    scope = "${WidgetRepository.SCOPE_PROJECT_PREFIX}${proj.id}",
                    title = if (proj.isFavorite) "★ ${proj.title}" else proj.title,
                    dotColor = WidgetRepository.parseColorSafe(proj.hexColor, defaultListDot)
                )
            )
        }

        val listView = findViewById<ListView>(R.id.config_list_view)
        val inflater = LayoutInflater.from(this)
        listView.adapter = object : BaseAdapter() {
            override fun getCount(): Int = options.size
            override fun getItem(position: Int): Any = options[position]
            override fun getItemId(position: Int): Long = position.toLong()

            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                val view = convertView ?: inflater.inflate(R.layout.item_widget_config_option, parent, false)
                val opt = options[position]
                val dot = view.findViewById<ImageView>(R.id.config_option_dot)
                val label = view.findViewById<TextView>(R.id.config_option_title)
                val check = view.findViewById<TextView>(R.id.config_option_check)

                dot.setColorFilter(opt.dotColor)
                label.text = opt.title
                check.visibility = if (opt.scope == currentScope) View.VISIBLE else View.GONE
                return view
            }
        }

        listView.setOnItemClickListener { _, _, position, _ ->
            val chosen = options[position]
            val cleanTitle = chosen.title.removePrefix("★ ")
            WidgetRepository.setWidgetScope(applicationContext, appWidgetId, chosen.scope, cleanTitle)

            val manager = AppWidgetManager.getInstance(applicationContext)
            if (manager != null) {
                @Suppress("DEPRECATION")
                manager.notifyAppWidgetViewDataChanged(appWidgetId, R.id.widget_task_list)
                GuanacoChecklistWidgetProvider.updateChecklistWidget(applicationContext, manager, appWidgetId)
            }

            val resultValue = Intent().apply {
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
            }
            setResult(RESULT_OK, resultValue)
            finish()
        }

        findViewById<View>(R.id.config_cancel_btn).setOnClickListener {
            finish()
        }
    }
}
