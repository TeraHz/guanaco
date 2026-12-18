import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import { LanguagePreference, Project, Task, ThemeMode, User } from '../types/vikunja';
import { formatDateDisplay, isOverdue, normalizeVikunjaDate } from '../utils/dates';
import { canWriteProject, canWriteTask } from '../utils/permissions';
import { normalizeHexColor } from '../utils/colors';
import { t } from '../i18n';

export const WIDGET_SCOPE_TODAY = 'today';
export const WIDGET_SCOPE_ACTIVE = 'active';
export const WIDGET_SCOPE_ALL = 'all';
export const WIDGET_SCOPE_MY_TASKS = 'my_tasks';
export const WIDGET_SCOPE_PROJECT_PREFIX = 'project:';

export interface WidgetSnapshotProject {
  id: number;
  title: string;
  hexColor?: string;
  isWritable: boolean;
  isFavorite: boolean;
}

export interface WidgetSnapshotTask {
  id: number;
  title: string;
  projectId: number;
  projectTitle?: string;
  projectColor?: string;
  dueLabel?: string;
  dueDateMs: number | null;
  isOverdue: boolean;
  isDueToday: boolean;
  priority: number;
  isAssignedToMe: boolean;
  canDone: boolean;
  position: number;
}

export interface WidgetSnapshotStrings {
  todayOverdue: string;
  activeList: string;
  allTasks: string;
  myOpenTasks: string;
  addTaskHint: string;
  emptyTasks: string;
  emptyToday: string;
  openToLoad: string;
  overduePrefix: string;
  configTitle: string;
}

export interface AndroidWidgetSnapshot {
  hasSession: boolean;
  isLocalMode: boolean;
  themeMode: ThemeMode;
  activeProjectId: number | null;
  projects: WidgetSnapshotProject[];
  tasks: WidgetSnapshotTask[];
  strings: WidgetSnapshotStrings;
}

export interface WidgetLaunchAction {
  action: 'quick_add' | 'open_task' | 'open_scope' | string;
  taskId?: number;
  projectId?: number;
  scope?: string;
}

export interface DrainedAndroidWidgetActions {
  completedTaskIds: number[];
  launchAction: WidgetLaunchAction | null;
}

export interface WidgetSnapshotInputState {
  hasSession: boolean;
  isLocalMode: boolean;
  themeMode: ThemeMode;
  languagePreference?: LanguagePreference;
  selectedProjectId: number | null;
  projects: Project[];
  tasks: Task[];
  currentUser: User | null;
  now?: Date;
}

function isLocalSameCalendarDay(d1: Date, d2: Date): boolean {
  return (
    d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate()
  );
}

/**
 * Pure builder turning Guanaco store state into the JSON snapshot rendered by Android home-screen widgets.
 */
export function buildAndroidWidgetSnapshot(input: WidgetSnapshotInputState): AndroidWidgetSnapshot {
  const now = input.now ? new Date(input.now.getTime()) : new Date();
  const nowMs = now.getTime();
  const safeProjects = Array.isArray(input.projects) ? input.projects : [];
  const safeTasks = Array.isArray(input.tasks) ? input.tasks : [];

  const activePositiveProjects = safeProjects.filter(
    (p) => p && typeof p.id === 'number' && p.id > 0 && !p.is_saved_filter && !p.is_archived
  );
  const archivedProjectIds = new Set<number>(
    safeProjects
      .filter((p) => p && typeof p.id === 'number' && p.id > 0 && p.is_archived)
      .map((p) => p.id)
  );

  const projectMap = new Map<number, Project>();
  for (const p of activePositiveProjects) {
    projectMap.set(p.id, p);
  }

  const snapshotProjects: WidgetSnapshotProject[] = [...activePositiveProjects]
    .sort((a, b) => {
      if (Boolean(a.is_favorite) !== Boolean(b.is_favorite)) {
        return a.is_favorite ? -1 : 1;
      }
      return (a.title || '').localeCompare(b.title || '');
    })
    .map((p) => {
      const hex = normalizeHexColor(p.hex_color, true);
      return {
        id: p.id,
        title: (p.title || '').trim(),
        ...(hex ? { hexColor: hex } : {}),
        isWritable: input.isLocalMode || canWriteProject(p),
        isFavorite: Boolean(p.is_favorite),
      };
    })
    .filter((p) => p.title.length > 0);

  const currentUser = input.currentUser;
  const currentUsernameLower = currentUser?.username?.trim().toLowerCase() || '';

  const openTasks = safeTasks.filter(
    (task) =>
      task &&
      typeof task.id === 'number' &&
      task.id !== 0 &&
      !task.done &&
      typeof task.title === 'string' &&
      task.title.trim().length > 0 &&
      !archivedProjectIds.has(task.project_id)
  );

  const snapshotTasks: WidgetSnapshotTask[] = openTasks.map((task) => {
    const proj = projectMap.get(task.project_id);
    const normDue = normalizeVikunjaDate(task.due_date);
    let dueDateMs: number | null = null;
    let taskIsOverdue = false;
    let taskIsDueToday = false;
    let dueLabel: string | undefined;

    if (normDue) {
      const dueDateObj = new Date(normDue);
      dueDateMs = dueDateObj.getTime();
      taskIsOverdue = isOverdue(normDue, nowMs);
      taskIsDueToday = isLocalSameCalendarDay(dueDateObj, now);
      const formatted = formatDateDisplay(normDue, {
        includeTime: taskIsDueToday,
        now,
      });
      if (formatted) {
        dueLabel = formatted;
      }
    }

    const isAssignedToMe = Boolean(
      currentUser &&
        Array.isArray(task.assignees) &&
        task.assignees.some(
          (u) =>
            u &&
            ((currentUser.id > 0 && u.id === currentUser.id) ||
              (currentUsernameLower &&
                typeof u.username === 'string' &&
                u.username.trim().toLowerCase() === currentUsernameLower))
        )
    );

    const projHex = proj ? normalizeHexColor(proj.hex_color, true) : undefined;

    return {
      id: task.id,
      title: task.title.trim(),
      projectId: task.project_id,
      ...(proj?.title ? { projectTitle: proj.title } : {}),
      ...(projHex ? { projectColor: projHex } : {}),
      ...(dueLabel ? { dueLabel } : {}),
      dueDateMs,
      isOverdue: taskIsOverdue,
      isDueToday: taskIsDueToday,
      priority: typeof task.priority === 'number' ? task.priority : 0,
      isAssignedToMe,
      canDone: input.isLocalMode || canWriteTask(task, safeProjects),
      position: typeof task.position === 'number' ? task.position : 0,
    };
  });

  const strings: WidgetSnapshotStrings = {
    todayOverdue: t('widget.todayOverdue'),
    activeList: t('widget.activeList'),
    allTasks: t('widget.allTasks'),
    myOpenTasks: t('widget.myOpenTasks'),
    addTaskHint: t('widget.addTaskHint'),
    emptyTasks: t('widget.emptyTasks'),
    emptyToday: t('widget.emptyToday'),
    openToLoad: t('widget.openToLoad'),
    overduePrefix: t('widget.overduePrefix'),
    configTitle: t('widget.configTitle'),
  };

  return {
    hasSession: Boolean(input.hasSession),
    isLocalMode: Boolean(input.isLocalMode),
    themeMode: input.themeMode || 'system',
    activeProjectId:
      typeof input.selectedProjectId === 'number' && input.selectedProjectId > 0
        ? input.selectedProjectId
        : null,
    projects: snapshotProjects,
    tasks: snapshotTasks,
    strings,
  };
}

let lastSentSnapshotJson: string | null = null;
let widgetSyncTimer: ReturnType<typeof setTimeout> | null = null;

export function __resetAndroidWidgetStateForTesting(): void {
  if (widgetSyncTimer) {
    clearTimeout(widgetSyncTimer);
    widgetSyncTimer = null;
  }
  lastSentSnapshotJson = null;
}

function getNativeWidgetsModule(): any {
  if (Platform.OS !== 'android') return null;
  return NativeModules?.GuanacoWidgets ?? null;
}

export async function pushAndroidWidgetSnapshotNow(
  input: WidgetSnapshotInputState
): Promise<boolean> {
  if (widgetSyncTimer) {
    clearTimeout(widgetSyncTimer);
    widgetSyncTimer = null;
  }
  const mod = getNativeWidgetsModule();
  if (!mod || typeof mod.updateWidgetSnapshot !== 'function') {
    return false;
  }
  const snapshot = buildAndroidWidgetSnapshot(input);
  const json = JSON.stringify(snapshot);
  if (json === lastSentSnapshotJson) {
    return false;
  }
  lastSentSnapshotJson = json;
  try {
    await mod.updateWidgetSnapshot(json);
    return true;
  } catch (_) {
    return false;
  }
}

export function scheduleAndroidWidgetSync(
  input: WidgetSnapshotInputState,
  debounceMs = 120
): void {
  const mod = getNativeWidgetsModule();
  if (!mod || typeof mod.updateWidgetSnapshot !== 'function') {
    return;
  }
  if (widgetSyncTimer) {
    clearTimeout(widgetSyncTimer);
  }
  if (debounceMs <= 0) {
    widgetSyncTimer = null;
    pushAndroidWidgetSnapshotNow(input).catch(() => {});
    return;
  }
  widgetSyncTimer = setTimeout(() => {
    widgetSyncTimer = null;
    pushAndroidWidgetSnapshotNow(input).catch(() => {});
  }, debounceMs);
}

export async function clearAndroidWidgetData(): Promise<void> {
  if (widgetSyncTimer) {
    clearTimeout(widgetSyncTimer);
    widgetSyncTimer = null;
  }
  lastSentSnapshotJson = null;
  const mod = getNativeWidgetsModule();
  if (!mod || typeof mod.clearWidgetData !== 'function') {
    return;
  }
  try {
    await mod.clearWidgetData();
  } catch (_) {}
}

export async function drainPendingAndroidWidgetActions(): Promise<DrainedAndroidWidgetActions> {
  const mod = getNativeWidgetsModule();
  if (!mod || typeof mod.drainPendingWidgetActions !== 'function') {
    return { completedTaskIds: [], launchAction: null };
  }
  try {
    const raw = await mod.drainPendingWidgetActions();
    const completedTaskIds: number[] = Array.isArray(raw?.completedTaskIds)
      ? raw.completedTaskIds
          .map((n: unknown) => (typeof n === 'number' ? Math.trunc(n) : NaN))
          .filter((n: number) => Number.isFinite(n) && n !== 0)
      : [];

    const rawLaunch = raw?.launchAction;
    const launchAction: WidgetLaunchAction | null =
      rawLaunch && typeof rawLaunch === 'object' && typeof rawLaunch.action === 'string'
        ? {
            action: rawLaunch.action,
            ...(typeof rawLaunch.taskId === 'number' && rawLaunch.taskId !== 0
              ? { taskId: Math.trunc(rawLaunch.taskId) }
              : {}),
            ...(typeof rawLaunch.projectId === 'number' && rawLaunch.projectId > 0
              ? { projectId: Math.trunc(rawLaunch.projectId) }
              : {}),
            ...(typeof rawLaunch.scope === 'string' && rawLaunch.scope
              ? { scope: rawLaunch.scope }
              : {}),
          }
        : null;

    return { completedTaskIds, launchAction };
  } catch (_) {
    return { completedTaskIds: [], launchAction: null };
  }
}

export function subscribeToAndroidWidgetEvents(onPendingActions: () => void): () => void {
  if (Platform.OS !== 'android') {
    return () => {};
  }
  const sub = DeviceEventEmitter.addListener('onGuanacoWidgetActionsPending', () => {
    onPendingActions();
  });
  return () => {
    sub.remove();
  };
}
