package com.geodar.guanaco.widget

import android.content.Context
import android.graphics.Color
import org.json.JSONArray
import org.json.JSONObject

data class WidgetProject(
    val id: Long,
    val title: String,
    val hexColor: String?,
    val isWritable: Boolean,
    val isFavorite: Boolean
)

data class WidgetTask(
    val id: Long,
    val title: String,
    val projectId: Long,
    val projectTitle: String?,
    val projectColor: String?,
    val dueLabel: String?,
    val dueDateMs: Long?,
    val isOverdue: Boolean,
    val isDueToday: Boolean,
    val priority: Int,
    val isAssignedToMe: Boolean,
    val canDone: Boolean,
    val position: Double
)

data class WidgetStrings(
    val todayOverdue: String,
    val activeList: String,
    val allTasks: String,
    val myOpenTasks: String,
    val addTaskHint: String,
    val emptyTasks: String,
    val emptyToday: String,
    val openToLoad: String,
    val overduePrefix: String,
    val configTitle: String
)

data class WidgetSnapshot(
    val hasSession: Boolean,
    val isLocalMode: Boolean,
    val themeMode: String,
    val activeProjectId: Long?,
    val projects: List<WidgetProject>,
    val tasks: List<WidgetTask>,
    val strings: WidgetStrings?
)

data class ResolvedWidgetList(
    val scope: String,
    val title: String,
    val accentColorInt: Int,
    val targetProjectId: Long?,
    val canAdd: Boolean,
    val showProjectInMeta: Boolean,
    val tasks: List<WidgetTask>,
    val emptyMessage: String,
    val emptyActionLabel: String,
    val themeMode: String,
    val hasSession: Boolean
)

data class PendingLaunchAction(
    val action: String,
    val taskId: Long?,
    val projectId: Long?,
    val scope: String?
)

data class DrainedWidgetActions(
    val completedTaskIds: List<Long>,
    val launchAction: PendingLaunchAction?
)

object WidgetRepository {
    const val PREFS_NAME = "guanaco_widgets"
    private const val KEY_SNAPSHOT_JSON = "snapshot_json"
    private const val KEY_OPTIMISTIC_COMPLETED = "optimistic_completed_ids"
    private const val KEY_PENDING_TOGGLES = "pending_toggle_ids"
    private const val KEY_SCOPE_PREFIX = "widget_scope_"
    private const val KEY_SCOPE_TITLE_PREFIX = "widget_scope_title_"

    const val SCOPE_TODAY = "today"
    const val SCOPE_ACTIVE = "active"
    const val SCOPE_ALL = "all"
    const val SCOPE_MY_TASKS = "my_tasks"
    const val SCOPE_PROJECT_PREFIX = "project:"

    private val lock = Any()

    @Volatile
    private var pendingLaunchAction: PendingLaunchAction? = null

    fun stageLaunchAction(
        action: String,
        taskId: Long? = null,
        projectId: Long? = null,
        scope: String? = null
    ) {
        synchronized(lock) {
            pendingLaunchAction = PendingLaunchAction(
                action = action,
                taskId = taskId,
                projectId = projectId,
                scope = scope
            )
        }
    }

    fun getWidgetScope(context: Context, appWidgetId: Int): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString("$KEY_SCOPE_PREFIX$appWidgetId", SCOPE_TODAY) ?: SCOPE_TODAY
    }

    fun setWidgetScope(context: Context, appWidgetId: Int, scope: String, fallbackTitle: String? = null) {
        synchronized(lock) {
            val editor = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            editor.putString("$KEY_SCOPE_PREFIX$appWidgetId", scope)
            if (!fallbackTitle.isNullOrBlank()) {
                editor.putString("$KEY_SCOPE_TITLE_PREFIX$appWidgetId", fallbackTitle)
            } else {
                editor.remove("$KEY_SCOPE_TITLE_PREFIX$appWidgetId")
            }
            editor.commit()
        }
    }

    fun deleteWidgetScope(context: Context, appWidgetId: Int) {
        synchronized(lock) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .remove("$KEY_SCOPE_PREFIX$appWidgetId")
                .remove("$KEY_SCOPE_TITLE_PREFIX$appWidgetId")
                .apply()
        }
    }

    fun saveSnapshotJson(context: Context, snapshotJson: String) {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val pendingToggles = readLongSet(prefs.getString(KEY_PENDING_TOGGLES, null))
            // Keep optimistic exclusions only for toggles still waiting to be drained by JS
            val editor = prefs.edit()
            editor.putString(KEY_SNAPSHOT_JSON, snapshotJson)
            if (pendingToggles.isEmpty()) {
                editor.remove(KEY_OPTIMISTIC_COMPLETED)
            } else {
                editor.putString(KEY_OPTIMISTIC_COMPLETED, writeLongList(pendingToggles))
            }
            editor.commit()
        }
    }

    fun clearAllWidgetData(context: Context) {
        synchronized(lock) {
            pendingLaunchAction = null
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit()
                .remove(KEY_SNAPSHOT_JSON)
                .remove(KEY_OPTIMISTIC_COMPLETED)
                .remove(KEY_PENDING_TOGGLES)
                .commit()
        }
    }

    fun recordTaskCompleted(context: Context, taskId: Long) {
        if (taskId == 0L) return
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val optimistic = readLongSet(prefs.getString(KEY_OPTIMISTIC_COMPLETED, null)).toMutableSet()
            val pending = readLongList(prefs.getString(KEY_PENDING_TOGGLES, null)).toMutableList()
            optimistic.add(taskId)
            if (!pending.contains(taskId)) {
                pending.add(taskId)
            }
            prefs.edit()
                .putString(KEY_OPTIMISTIC_COMPLETED, writeLongList(optimistic))
                .putString(KEY_PENDING_TOGGLES, writeLongList(pending))
                .commit()
        }
    }

    fun drainPendingActions(context: Context): DrainedWidgetActions {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val pendingIds = readLongList(prefs.getString(KEY_PENDING_TOGGLES, null))
            if (pendingIds.isNotEmpty()) {
                prefs.edit().remove(KEY_PENDING_TOGGLES).commit()
            }
            val launch = pendingLaunchAction
            pendingLaunchAction = null
            return DrainedWidgetActions(
                completedTaskIds = pendingIds,
                launchAction = launch
            )
        }
    }

    fun hasPendingActions(context: Context): Boolean {
        synchronized(lock) {
            if (pendingLaunchAction != null) return true
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return readLongList(prefs.getString(KEY_PENDING_TOGGLES, null)).isNotEmpty()
        }
    }

    fun loadSnapshot(context: Context): WidgetSnapshot {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_SNAPSHOT_JSON, null)
        if (raw.isNullOrBlank()) {
            return WidgetSnapshot(
                hasSession = false,
                isLocalMode = false,
                themeMode = "system",
                activeProjectId = null,
                projects = emptyList(),
                tasks = emptyList(),
                strings = null
            )
        }
        return try {
            val root = JSONObject(raw)
            val hasSession = root.optBoolean("hasSession", false)
            val isLocalMode = root.optBoolean("isLocalMode", false)
            val themeMode = root.optString("themeMode", "system").ifBlank { "system" }
            val activeProjId = if (root.has("activeProjectId") && !root.isNull("activeProjectId")) {
                root.optLong("activeProjectId", 0L).takeIf { it != 0L }
            } else {
                null
            }

            val projectsArr = root.optJSONArray("projects") ?: JSONArray()
            val projects = ArrayList<WidgetProject>(projectsArr.length())
            for (i in 0 until projectsArr.length()) {
                val obj = projectsArr.optJSONObject(i) ?: continue
                val id = obj.optLong("id", 0L)
                val title = obj.optString("title", "").trim()
                if (id <= 0L || title.isEmpty()) continue
                projects.add(
                    WidgetProject(
                        id = id,
                        title = title,
                        hexColor = obj.optString("hexColor", "").takeIf { it.isNotBlank() },
                        isWritable = obj.optBoolean("isWritable", true),
                        isFavorite = obj.optBoolean("isFavorite", false)
                    )
                )
            }

            val tasksArr = root.optJSONArray("tasks") ?: JSONArray()
            val tasks = ArrayList<WidgetTask>(tasksArr.length())
            for (i in 0 until tasksArr.length()) {
                val obj = tasksArr.optJSONObject(i) ?: continue
                val id = obj.optLong("id", 0L)
                val title = obj.optString("title", "").trim()
                if (id == 0L || title.isEmpty()) continue
                val dueDateMs = if (obj.has("dueDateMs") && !obj.isNull("dueDateMs")) {
                    obj.optLong("dueDateMs", 0L).takeIf { it > 0L }
                } else {
                    null
                }
                tasks.add(
                    WidgetTask(
                        id = id,
                        title = title,
                        projectId = obj.optLong("projectId", 0L),
                        projectTitle = obj.optString("projectTitle", "").takeIf { it.isNotBlank() },
                        projectColor = obj.optString("projectColor", "").takeIf { it.isNotBlank() },
                        dueLabel = obj.optString("dueLabel", "").takeIf { it.isNotBlank() },
                        dueDateMs = dueDateMs,
                        isOverdue = obj.optBoolean("isOverdue", false),
                        isDueToday = obj.optBoolean("isDueToday", false),
                        priority = obj.optInt("priority", 0),
                        isAssignedToMe = obj.optBoolean("isAssignedToMe", false),
                        canDone = obj.optBoolean("canDone", true),
                        position = obj.optDouble("position", 0.0)
                    )
                )
            }

            val stringsObj = root.optJSONObject("strings")
            val strings = if (stringsObj != null) {
                WidgetStrings(
                    todayOverdue = stringsObj.optString("todayOverdue", ""),
                    activeList = stringsObj.optString("activeList", ""),
                    allTasks = stringsObj.optString("allTasks", ""),
                    myOpenTasks = stringsObj.optString("myOpenTasks", ""),
                    addTaskHint = stringsObj.optString("addTaskHint", ""),
                    emptyTasks = stringsObj.optString("emptyTasks", ""),
                    emptyToday = stringsObj.optString("emptyToday", ""),
                    openToLoad = stringsObj.optString("openToLoad", ""),
                    overduePrefix = stringsObj.optString("overduePrefix", ""),
                    configTitle = stringsObj.optString("configTitle", "")
                )
            } else {
                null
            }

            WidgetSnapshot(
                hasSession = hasSession,
                isLocalMode = isLocalMode,
                themeMode = themeMode,
                activeProjectId = activeProjId,
                projects = projects,
                tasks = tasks,
                strings = strings
            )
        } catch (_: Exception) {
            WidgetSnapshot(
                hasSession = false,
                isLocalMode = false,
                themeMode = "system",
                activeProjectId = null,
                projects = emptyList(),
                tasks = emptyList(),
                strings = null
            )
        }
    }

    fun resolveWidgetList(context: Context, appWidgetId: Int): ResolvedWidgetList {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val rawScope = getWidgetScope(context, appWidgetId)
        val savedTitle = prefs.getString("$KEY_SCOPE_TITLE_PREFIX$appWidgetId", null)
        val optimisticDone = readLongSet(prefs.getString(KEY_OPTIMISTIC_COMPLETED, null))
        val snapshot = loadSnapshot(context)
        val s = snapshot.strings

        val defaultAccent = Color.parseColor("#0A84FF")
        val todayAccent = Color.parseColor("#FF9F0A")
        val myTasksAccent = Color.parseColor("#30D158")

        val addTaskHint = s?.addTaskHint?.takeIf { it.isNotBlank() }
            ?: context.getString(com.geodar.guanaco.R.string.widget_add_task_hint)
        val openToLoad = s?.openToLoad?.takeIf { it.isNotBlank() }
            ?: context.getString(com.geodar.guanaco.R.string.widget_open_to_load)
        val emptyTasks = s?.emptyTasks?.takeIf { it.isNotBlank() }
            ?: context.getString(com.geodar.guanaco.R.string.widget_empty_tasks)
        val emptyToday = s?.emptyToday?.takeIf { it.isNotBlank() }
            ?: context.getString(com.geodar.guanaco.R.string.widget_empty_today)

        if (!snapshot.hasSession) {
            return ResolvedWidgetList(
                scope = rawScope,
                title = context.getString(com.geodar.guanaco.R.string.app_name),
                accentColorInt = defaultAccent,
                targetProjectId = null,
                canAdd = false,
                showProjectInMeta = false,
                tasks = emptyList(),
                emptyMessage = openToLoad,
                emptyActionLabel = "",
                themeMode = snapshot.themeMode,
                hasSession = false
            )
        }

        val liveTasks = snapshot.tasks.filter { !optimisticDone.contains(it.id) }
        val writableFallbackProject = snapshot.projects.firstOrNull { it.isWritable }

        return when {
            rawScope == SCOPE_TODAY -> {
                val filtered = liveTasks
                    .filter { it.isOverdue || it.isDueToday }
                    .sortedWith(
                        compareByDescending<WidgetTask> { it.isOverdue }
                            .thenBy { it.dueDateMs ?: Long.MAX_VALUE }
                            .thenByDescending { it.priority }
                    )
                ResolvedWidgetList(
                    scope = rawScope,
                    title = s?.todayOverdue?.takeIf { it.isNotBlank() }
                        ?: context.getString(com.geodar.guanaco.R.string.widget_today_overdue),
                    accentColorInt = todayAccent,
                    targetProjectId = snapshot.activeProjectId?.takeIf { it > 0L }
                        ?: writableFallbackProject?.id,
                    canAdd = writableFallbackProject != null || snapshot.isLocalMode,
                    showProjectInMeta = true,
                    tasks = filtered,
                    emptyMessage = emptyToday,
                    emptyActionLabel = addTaskHint,
                    themeMode = snapshot.themeMode,
                    hasSession = true
                )
            }

            rawScope == SCOPE_MY_TASKS -> {
                val filtered = liveTasks
                    .filter { it.isAssignedToMe }
                    .sortedWith(
                        compareByDescending<WidgetTask> { it.isOverdue }
                            .thenBy { it.dueDateMs ?: Long.MAX_VALUE }
                            .thenByDescending { it.priority }
                    )
                ResolvedWidgetList(
                    scope = rawScope,
                    title = s?.myOpenTasks?.takeIf { it.isNotBlank() }
                        ?: context.getString(com.geodar.guanaco.R.string.widget_my_open_tasks),
                    accentColorInt = myTasksAccent,
                    targetProjectId = writableFallbackProject?.id,
                    canAdd = writableFallbackProject != null || snapshot.isLocalMode,
                    showProjectInMeta = true,
                    tasks = filtered,
                    emptyMessage = emptyTasks,
                    emptyActionLabel = addTaskHint,
                    themeMode = snapshot.themeMode,
                    hasSession = true
                )
            }

            rawScope == SCOPE_ACTIVE -> {
                val activeId = snapshot.activeProjectId
                val activeProj = if (activeId != null && activeId > 0L) {
                    snapshot.projects.firstOrNull { it.id == activeId }
                } else {
                    null
                }
                if (activeProj != null) {
                    val filtered = liveTasks.filter { it.projectId == activeProj.id }
                    ResolvedWidgetList(
                        scope = rawScope,
                        title = activeProj.title,
                        accentColorInt = parseColorSafe(activeProj.hexColor, defaultAccent),
                        targetProjectId = activeProj.id,
                        canAdd = activeProj.isWritable || snapshot.isLocalMode,
                        showProjectInMeta = false,
                        tasks = filtered,
                        emptyMessage = emptyTasks,
                        emptyActionLabel = if (activeProj.isWritable || snapshot.isLocalMode) addTaskHint else "",
                        themeMode = snapshot.themeMode,
                        hasSession = true
                    )
                } else {
                    ResolvedWidgetList(
                        scope = rawScope,
                        title = s?.allTasks?.takeIf { it.isNotBlank() }
                            ?: context.getString(com.geodar.guanaco.R.string.widget_all_tasks),
                        accentColorInt = defaultAccent,
                        targetProjectId = writableFallbackProject?.id,
                        canAdd = writableFallbackProject != null || snapshot.isLocalMode,
                        showProjectInMeta = true,
                        tasks = liveTasks,
                        emptyMessage = emptyTasks,
                        emptyActionLabel = addTaskHint,
                        themeMode = snapshot.themeMode,
                        hasSession = true
                    )
                }
            }

            rawScope.startsWith(SCOPE_PROJECT_PREFIX) -> {
                val targetId = rawScope.removePrefix(SCOPE_PROJECT_PREFIX).toLongOrNull() ?: 0L
                val proj = snapshot.projects.firstOrNull { it.id == targetId }
                val filtered = liveTasks.filter { it.projectId == targetId }
                val canWrite = proj?.isWritable ?: false
                ResolvedWidgetList(
                    scope = rawScope,
                    title = proj?.title ?: savedTitle
                        ?: context.getString(com.geodar.guanaco.R.string.app_name),
                    accentColorInt = parseColorSafe(proj?.hexColor, defaultAccent),
                    targetProjectId = if (proj != null) proj.id else null,
                    canAdd = (proj != null && canWrite) || (proj != null && snapshot.isLocalMode),
                    showProjectInMeta = false,
                    tasks = filtered,
                    emptyMessage = emptyTasks,
                    emptyActionLabel = if (proj != null && (canWrite || snapshot.isLocalMode)) addTaskHint else "",
                    themeMode = snapshot.themeMode,
                    hasSession = true
                )
            }

            else -> {
                ResolvedWidgetList(
                    scope = SCOPE_ALL,
                    title = s?.allTasks?.takeIf { it.isNotBlank() }
                        ?: context.getString(com.geodar.guanaco.R.string.widget_all_tasks),
                    accentColorInt = defaultAccent,
                    targetProjectId = writableFallbackProject?.id,
                    canAdd = writableFallbackProject != null || snapshot.isLocalMode,
                    showProjectInMeta = true,
                    tasks = liveTasks,
                    emptyMessage = emptyTasks,
                    emptyActionLabel = addTaskHint,
                    themeMode = snapshot.themeMode,
                    hasSession = true
                )
            }
        }
    }

    fun parseColorSafe(hex: String?, fallback: Int): Int {
        if (hex.isNullOrBlank()) return fallback
        val normalized = if (hex.startsWith("#")) hex.trim() else "#${hex.trim()}"
        return try {
            Color.parseColor(normalized)
        } catch (_: Exception) {
            fallback
        }
    }

    private fun readLongList(raw: String?): List<Long> {
        if (raw.isNullOrBlank()) return emptyList()
        return try {
            val arr = JSONArray(raw)
            val list = ArrayList<Long>(arr.length())
            for (i in 0 until arr.length()) {
                val id = arr.optLong(i, 0L)
                if (id != 0L) list.add(id)
            }
            list
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun readLongSet(raw: String?): Set<Long> = readLongList(raw).toSet()

    private fun writeLongList(ids: Iterable<Long>): String {
        val arr = JSONArray()
        for (id in ids) {
            if (id != 0L) arr.put(id)
        }
        return arr.toString()
    }
}
