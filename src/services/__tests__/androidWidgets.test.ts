import { NativeModules, Platform } from 'react-native';
import {
  buildAndroidWidgetSnapshot,
  pushAndroidWidgetSnapshotNow,
  clearAndroidWidgetData,
  drainPendingAndroidWidgetActions,
  __resetAndroidWidgetStateForTesting,
} from '../androidWidgets';
import { setActiveLanguagePreference } from '../../i18n';

describe('Android Home-Screen Widgets Snapshot & Bridge Service', () => {
  const originalOS = Platform.OS;

  beforeEach(() => {
    __resetAndroidWidgetStateForTesting();
    setActiveLanguagePreference('en');
    (Platform as any).OS = 'android';
    (NativeModules as any).GuanacoWidgets = {
      updateWidgetSnapshot: jest.fn().mockResolvedValue(true),
      clearWidgetData: jest.fn().mockResolvedValue(true),
      drainPendingWidgetActions: jest.fn().mockResolvedValue({
        completedTaskIds: [101, 102],
        launchAction: {
          action: 'quick_add',
          projectId: 2,
          scope: 'project:2',
        },
      }),
    };
  });

  afterEach(() => {
    __resetAndroidWidgetStateForTesting();
    setActiveLanguagePreference('en');
    (Platform as any).OS = originalOS;
    delete (NativeModules as any).GuanacoWidgets;
  });

  it('builds localized snapshot filtering done and archived-list tasks, sorting favorites first, and computing overdue/today/read-only flags', () => {
    const fixedNow = new Date('2026-12-18T14:00:00.000Z');
    const overdueIso = new Date(fixedNow.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const todayLaterIso = new Date(fixedNow.getTime() + 60 * 60 * 1000).toISOString();

    const snap = buildAndroidWidgetSnapshot({
      hasSession: true,
      isLocalMode: false,
      themeMode: 'oled',
      selectedProjectId: 2,
      currentUser: { id: 7, username: 'terahz' },
      now: fixedNow,
      projects: [
        { id: 1, title: 'Work', hex_color: '#0A84FF', is_favorite: false, max_permission: 0 },
        { id: 2, title: 'Groceries', hex_color: '30D158', is_favorite: true, max_permission: 2 },
        { id: 3, title: 'Old Archived', is_archived: true, max_permission: 2 },
        { id: -5, title: 'Saved Filter', is_saved_filter: true },
      ],
      tasks: [
        {
          id: 10,
          title: 'Buy oat milk',
          done: false,
          priority: 3,
          project_id: 2,
          due_date: todayLaterIso,
          assignees: [{ id: 7, username: 'terahz' }],
        },
        {
          id: 11,
          title: 'Read-only review',
          done: false,
          priority: 4,
          project_id: 1,
          due_date: overdueIso,
        },
        {
          id: 12,
          title: 'Already done item',
          done: true,
          priority: 1,
          project_id: 2,
        },
        {
          id: 13,
          title: 'Hidden archived task',
          done: false,
          priority: 1,
          project_id: 3,
        },
      ],
    });

    expect(snap.hasSession).toBe(true);
    expect(snap.themeMode).toBe('oled');
    expect(snap.activeProjectId).toBe(2);
    // Favorites sorted ahead of non-favorites; archived and saved filters excluded from project picker
    expect(snap.projects).toEqual([
      {
        id: 2,
        title: 'Groceries',
        hexColor: '#30D158',
        isWritable: true,
        isFavorite: true,
      },
      {
        id: 1,
        title: 'Work',
        hexColor: '#0A84FF',
        isWritable: false,
        isFavorite: false,
      },
    ]);

    expect(snap.tasks).toHaveLength(2);
    const groceryTask = snap.tasks.find((t) => t.id === 10)!;
    expect(groceryTask.canDone).toBe(true);
    expect(groceryTask.isAssignedToMe).toBe(true);
    expect(groceryTask.isOverdue).toBe(false);

    const readOnlyTask = snap.tasks.find((t) => t.id === 11)!;
    expect(readOnlyTask.canDone).toBe(false);
    expect(readOnlyTask.isOverdue).toBe(true);
    expect(snap.strings.todayOverdue).toBe('Today & Overdue');

    // Bulgarian localization check
    setActiveLanguagePreference('bg');
    const bgSnap = buildAndroidWidgetSnapshot({
      hasSession: true,
      isLocalMode: true,
      themeMode: 'dark',
      selectedProjectId: null,
      currentUser: null,
      projects: [],
      tasks: [],
      now: fixedNow,
    });
    expect(bgSnap.strings.todayOverdue).toBe('За днес и просрочени');
    expect(bgSnap.strings.addTaskHint).toBe('Добави задача…');
  });

  it('deduplicates identical snapshot pushes, drains queued widget check-offs & launch intents, and clears data on logout', async () => {
    const fixedNow = new Date('2026-12-18T14:00:00.000Z');
    const state = {
      hasSession: true,
      isLocalMode: true,
      themeMode: 'dark' as const,
      selectedProjectId: 1,
      currentUser: null,
      projects: [{ id: 1, title: 'Groceries' }],
      tasks: [{ id: 101, title: 'Apples', done: false, priority: 0, project_id: 1 }],
      now: fixedNow,
    };

    const firstSent = await pushAndroidWidgetSnapshotNow(state);
    const duplicateSent = await pushAndroidWidgetSnapshotNow(state);
    expect(firstSent).toBe(true);
    expect(duplicateSent).toBe(false);
    expect((NativeModules as any).GuanacoWidgets.updateWidgetSnapshot).toHaveBeenCalledTimes(1);

    const drained = await drainPendingAndroidWidgetActions();
    expect(drained).toEqual({
      completedTaskIds: [101, 102],
      launchAction: {
        action: 'quick_add',
        projectId: 2,
        scope: 'project:2',
      },
    });

    await clearAndroidWidgetData();
    expect((NativeModules as any).GuanacoWidgets.clearWidgetData).toHaveBeenCalledTimes(1);
  });
});
