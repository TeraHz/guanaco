import React, { useState, useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { safeHaptics } from '../utils/haptics';
import { useAppTheme } from '../utils/theme';
import { getLabelBadgeStyles, normalizeHexColor } from '../utils/colors';
import { normalizeVikunjaDate } from '../utils/dates';
import { getUserSuggestions } from '../utils/userSuggestions';
import { htmlToPlainText, serializeDescriptionForServer } from '../utils/htmlDescription';
import { canWriteTask } from '../utils/permissions';
import { Label, Project, Task, User, RepeatMode, TaskReminder, WeekStartDay } from '../types/vikunja';
import { TaskScheduleSection } from './TaskScheduleSection';
import { useTranslation } from '../i18n';

interface TaskDetailModalProps {
  visible: boolean;
  task: Task | null;
  availableLabels?: string[];
  labelDefinitions?: Label[];
  availableUsers?: User[];
  availableProjects?: Project[];
  allProjects?: Project[];
  defaultProjectId?: number;
  weekStartDay?: WeekStartDay;
  hideAssignees?: boolean;
  readOnly?: boolean;
  onClose: () => void;
  onSave: (taskId: number, updates: Partial<Task>) => void;
  onSaveDirty?: (taskId: number, dirtyUpdates: Partial<Task>) => void;
  onDelete: (taskId: number) => void;
  onCreateTask?: (taskData: Partial<Task>, initialSubtaskTitles?: string[]) => void;
  onMoveTask?: (taskId: number, newProjectId: number) => void;
  onAddSubtask?: (parentTaskId: number, title: string) => Task | null | void;
  onToggleSubtask?: (subtaskId: number) => void;
  onDeleteSubtask?: (parentTaskId: number, subtaskId: number) => void;
  onSelectSubtask?: (subtask: Task) => void;
  onDuplicateTask?: (taskId: number) => void;
  initialDraft?: { title: string; description: string } | null;
}

const PROGRESS_PRESETS = [0, 25, 50, 75, 100];

const COLOR_PRESETS = [
  '#0A84FF', // Blue
  '#30D158', // Green
  '#FF9F0A', // Orange
  '#FF453A', // Red
  '#BF5AF2', // Purple
  '#64D2FF', // Cyan
  '#FF375F', // Pink
];

/**
 * Converts Vikunja's `[0..1]` float (or legacy `>1` percentage) into a UI `[0..100]` integer
 * without misreading `0.01` (1%) vs `1.0` (100%).
 */
export function percentDoneToUiScale(raw?: number | null): number {
  if (raw === undefined || raw === null || !Number.isFinite(raw) || raw <= 0) return 0;
  if (raw <= 1) {
    return Math.round(raw * 100);
  }
  return Math.min(100, Math.round(raw));
}

/**
 * Converts UI `[0..100]` percentage back to Vikunja's `[0..1]` float scale.
 */
export function uiScaleToPercentDone(uiPct: number): number {
  if (!Number.isFinite(uiPct) || uiPct <= 0) return 0;
  return Math.max(0, Math.min(1, Number((uiPct / 100).toFixed(4))));
}

interface TaskFormSnapshot {
  title: string;
  description: string;
  done: boolean;
  priority: number;
  percentDone: number;
  color: string;
  repeatAfter: number;
  repeatMode: RepeatMode;
  dueDate: string | null;
  startDate: string | null;
  endDate: string | null;
  remindersJson: string;
  labelsSig: string;
  assigneesSig: string;
  projectId: number;
}

function serializeLabelsSig(items: Label[]): string {
  return (items || [])
    .map((l) => (l?.title || '').trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join('\0');
}

function serializeAssigneesSig(items: User[]): string {
  return (items || [])
    .map((u) => (u?.username || '').trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join('\0');
}

function serializeRemindersSig(items: TaskReminder[] | null | undefined): string {
  return JSON.stringify(
    (items || []).map((r) => ({
      reminder: normalizeVikunjaDate(r?.reminder ?? null),
      relative_to: r?.relative_to || '',
      relative_period: r?.relative_period ?? 0,
    }))
  );
}

export const TaskDetailModal: React.FC<TaskDetailModalProps> = ({
  visible,
  task,
  availableLabels = [],
  labelDefinitions = [],
  availableUsers = [],
  availableProjects = [],
  allProjects,
  defaultProjectId,
  weekStartDay = 1,
  hideAssignees = false,
  readOnly = false,
  onClose,
  onSave,
  onSaveDirty,
  onDelete,
  onCreateTask,
  onAddSubtask,
  onToggleSubtask,
  onDeleteSubtask,
  onSelectSubtask,
  onDuplicateTask,
  initialDraft,
}) => {
  const theme = useAppTheme();
  const { t } = useTranslation();
  const isReadOnly = Boolean(readOnly && task);

  const priorityLevels = [
    { value: 0, label: t('taskDetail.prioNone'), color: theme.colors.accent },
    { value: 1, label: t('taskDetail.prioLow'), color: theme.colors.accent },
    { value: 2, label: t('taskDetail.prioMedium'), color: theme.colors.warning },
    { value: 3, label: t('taskDetail.prioHigh'), color: theme.colors.danger },
    { value: 4, label: t('taskDetail.prioUrgent'), color: theme.isDark ? '#BF5AF2' : '#7E22CE' },
    { value: 5, label: t('taskDetail.prioCritical'), color: theme.isDark ? '#FF375F' : '#BE123C' },
  ];

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [done, setDone] = useState(false);
  const [priority, setPriority] = useState(0);
  const [percentDone, setPercentDone] = useState(0);
  const [color, setColor] = useState('');
  const [repeatAfter, setRepeatAfter] = useState<number | undefined>(0);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(RepeatMode.FromDueDate);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [startDate, setStartDate] = useState<string | null>(null);
  const [endDate, setEndDate] = useState<string | null>(null);
  const [reminders, setReminders] = useState<TaskReminder[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const [assignees, setAssignees] = useState<User[]>([]);
  const [projectId, setProjectId] = useState<number>(
    task?.project_id || defaultProjectId || availableProjects[0]?.id || 0
  );
  const [showProjectPicker, setShowProjectPicker] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [showWebDeleteConfirm, setShowWebDeleteConfirm] = useState(false);
  const [showWebDiscardConfirm, setShowWebDiscardConfirm] = useState(false);

  const [newAssigneeText, setNewAssigneeText] = useState('');
  const [newLabelText, setNewLabelText] = useState('');
  const [newSubtaskText, setNewSubtaskText] = useState('');
  const [draftSubtasks, setDraftSubtasks] = useState<string[]>([]);
  const [isDescriptionDirty, setIsDescriptionDirty] = useState(false);
  const rawOriginalDescriptionRef = useRef<string | undefined>(undefined);
  const initialTaskTitleRef = useRef<string>('');
  const initialSnapshotRef = useRef<TaskFormSnapshot | null>(null);
  const titleInputRef = useRef<TextInput>(null);
  const initializedRef = useRef<number | 'create' | null>(null);
  const lastAppliedDraftRef = useRef<{ title: string; description: string } | null>(null);

  useEffect(() => {
    if (visible && !task && !isReadOnly) {
      const timer = setTimeout(() => {
        titleInputRef.current?.focus();
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [visible, task, isReadOnly]);

  useEffect(() => {
    if (!visible) {
      initializedRef.current = null;
      lastAppliedDraftRef.current = null;
      initialSnapshotRef.current = null;
      setShowWebDiscardConfirm(false);
      return;
    }

    if (task) {
      // If same optimistic task resolved from negative tempId -> positive server ID while modal is open,
      // update our tracked ID WITHOUT wiping user's in-progress edits or initial snapshot!
      if (
        typeof initializedRef.current === 'number' &&
        initializedRef.current < 0 &&
        task.id > 0 &&
        task.title === initialTaskTitleRef.current
      ) {
        initializedRef.current = task.id;
        return;
      }

      if (initializedRef.current !== task.id) {
        initializedRef.current = task.id;
        const initTitle = task.title || '';
        const initDesc = htmlToPlainText(task.description || '');
        const initDone = Boolean(task.done);
        const initPriority = task.priority || 0;
        const initPercentDone = percentDoneToUiScale(task.percent_done);
        const effectiveColor = normalizeHexColor(task.hex_color || task.color, true) || '';
        const initRepeatAfter = task.repeat_after || 0;
        const initRepeatMode = (task.repeat_mode ?? RepeatMode.FromDueDate) as RepeatMode;
        const initDueDate = normalizeVikunjaDate(task.due_date);
        const initStartDate = normalizeVikunjaDate(task.start_date);
        const initEndDate = normalizeVikunjaDate(task.end_date);
        const initReminders = task.reminders ? [...task.reminders] : [];
        const initLabels = task.labels ? [...task.labels] : [];
        const initAssignees = task.assignees ? [...task.assignees] : [];

        initialTaskTitleRef.current = initTitle;
        rawOriginalDescriptionRef.current = task.description;
        initialSnapshotRef.current = {
          title: initTitle,
          description: initDesc,
          done: initDone,
          priority: initPriority,
          percentDone: initPercentDone,
          color: effectiveColor,
          repeatAfter: initRepeatAfter,
          repeatMode: initRepeatMode,
          dueDate: initDueDate,
          startDate: initStartDate,
          endDate: initEndDate,
          remindersJson: serializeRemindersSig(initReminders),
          labelsSig: serializeLabelsSig(initLabels),
          assigneesSig: serializeAssigneesSig(initAssignees),
          projectId: task.project_id,
        };

        setTitle(initTitle);
        setDescription(initDesc);
        setIsDescriptionDirty(false);
        setDone(initDone);
        setPriority(initPriority);
        setPercentDone(initPercentDone);
        setColor(effectiveColor);
        setRepeatAfter(initRepeatAfter);
        setRepeatMode(initRepeatMode);
        setDueDate(initDueDate);
        setStartDate(initStartDate);
        setEndDate(initEndDate);
        setReminders(initReminders);
        setLabels(initLabels);
        setAssignees(initAssignees);
        setProjectId(task.project_id);
        setNewAssigneeText('');
        setNewLabelText('');
        setNewSubtaskText('');
        setDraftSubtasks([]);
        setShowProjectPicker(false);
        setValidationError(null);
        setShowWebDeleteConfirm(false);
        setShowWebDiscardConfirm(false);
      }
    } else if (
      initializedRef.current !== 'create' ||
      (initialDraft && initialDraft !== lastAppliedDraftRef.current)
    ) {
      initializedRef.current = 'create';
      lastAppliedDraftRef.current = initialDraft ?? null;
      rawOriginalDescriptionRef.current = undefined;
      const fallbackPid =
        (defaultProjectId && defaultProjectId > 0 ? defaultProjectId : undefined) ||
        availableProjects[0]?.id ||
        0;
      const draftTitle = initialDraft?.title || '';
      const draftDesc = initialDraft?.description || '';
      initialSnapshotRef.current = {
        title: draftTitle,
        description: draftDesc,
        done: false,
        priority: 0,
        percentDone: 0,
        color: '',
        repeatAfter: 0,
        repeatMode: RepeatMode.FromDueDate,
        dueDate: null,
        startDate: null,
        endDate: null,
        remindersJson: serializeRemindersSig([]),
        labelsSig: '',
        assigneesSig: '',
        projectId: fallbackPid,
      };
      setTitle(draftTitle);
      setDescription(draftDesc);
      setIsDescriptionDirty(Boolean(draftDesc));
      setDone(false);
      setPriority(0);
      setPercentDone(0);
      setColor('');
      setRepeatAfter(0);
      setRepeatMode(RepeatMode.FromDueDate);
      setDueDate(null);
      setStartDate(null);
      setEndDate(null);
      setReminders([]);
      setLabels([]);
      setAssignees([]);
      setProjectId(fallbackPid);
      setNewAssigneeText('');
      setNewLabelText('');
      setNewSubtaskText('');
      setDraftSubtasks([]);
      setShowProjectPicker(false);
      setValidationError(null);
      setShowWebDeleteConfirm(false);
      setShowWebDiscardConfirm(false);
    } else if (
      initializedRef.current === 'create' &&
      projectId === 0 &&
      ((defaultProjectId && defaultProjectId > 0) || availableProjects.length > 0)
    ) {
      const hydratedPid =
        (defaultProjectId && defaultProjectId > 0 ? defaultProjectId : undefined) ||
        availableProjects[0]?.id ||
        0;
      if (hydratedPid > 0) {
        setProjectId(hydratedPid);
        if (initialSnapshotRef.current) {
          initialSnapshotRef.current.projectId = hydratedPid;
        }
      }
    }
  }, [task?.id, visible, defaultProjectId, availableProjects, initialDraft]);

  const hasUnsavedChanges = (): boolean => {
    if (isReadOnly) return false;
    const snap = initialSnapshotRef.current;
    if (!snap) return false;
    if (title !== snap.title) return true;
    if (description !== snap.description) return true;
    if (done !== snap.done) return true;
    if (priority !== snap.priority) return true;
    if (percentDone !== snap.percentDone) return true;
    if ((normalizeHexColor(color, true) || '') !== snap.color) return true;
    const effRepeatAfter = repeatAfter || 0;
    const isRepeatActive = effRepeatAfter > 0 || repeatMode === RepeatMode.Monthly;
    const wasRepeatActive = snap.repeatAfter > 0 || snap.repeatMode === RepeatMode.Monthly;
    if (effRepeatAfter !== snap.repeatAfter) return true;
    if (isRepeatActive !== wasRepeatActive) return true;
    if (isRepeatActive && repeatMode !== snap.repeatMode) return true;
    if (normalizeVikunjaDate(dueDate) !== snap.dueDate) return true;
    if (normalizeVikunjaDate(startDate) !== snap.startDate) return true;
    if (normalizeVikunjaDate(endDate) !== snap.endDate) return true;
    if (serializeRemindersSig(reminders) !== snap.remindersJson) return true;
    if (serializeLabelsSig(labels) !== snap.labelsSig) return true;
    if (serializeAssigneesSig(assignees) !== snap.assigneesSig) return true;
    if (projectId !== snap.projectId) return true;
    if (newAssigneeText.trim().length > 0) return true;
    if (newLabelText.trim().length > 0) return true;
    if (newSubtaskText.trim().length > 0) return true;
    if (!task && draftSubtasks.length > 0) return true;
    return false;
  };

  const handleRequestClose = () => {
    if (!hasUnsavedChanges()) {
      setShowWebDiscardConfirm(false);
      onClose();
      return;
    }

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        if (
          window.confirm(
            `${t('taskDetail.discardChangesTitle')}\n\n${t('taskDetail.discardChangesMessage')}`
          )
        ) {
          onClose();
        }
      } else {
        setShowWebDiscardConfirm(true);
      }
      return;
    }

    Alert.alert(
      t('taskDetail.discardChangesTitle'),
      t('taskDetail.discardChangesMessage'),
      [
        { text: t('taskDetail.keepEditing'), style: 'cancel' },
        {
          text: t('taskDetail.discardBtn'),
          style: 'destructive',
          onPress: onClose,
        },
      ]
    );
  };

  const resolveAssigneeUser = (userOrText: User | string): User | null => {
    if (
      typeof userOrText === 'object' &&
      userOrText !== null &&
      'username' in userOrText &&
      typeof userOrText.username === 'string'
    ) {
      return userOrText;
    }
    if (typeof userOrText !== 'string') return null;
    const trimmed = userOrText.trim().replace(/^@+/, '').trim();
    if (!trimmed) return null;
    const matched = availableUsers.find(
      (u) => u.username.toLowerCase() === trimmed.toLowerCase()
    );
    return (
      matched || {
        id: -Math.floor(Date.now() + Math.random() * 1000 + 1),
        username: trimmed,
      }
    );
  };

  const resolveLabelObj = (labelTitle: string): Label | null => {
    const cleaned = labelTitle.trim().replace(/^#+/, '').trim();
    if (!cleaned) return null;
    const matchedDef = labelDefinitions.find(
      (l) => l.title.toLowerCase() === cleaned.toLowerCase()
    );
    return (
      matchedDef || {
        id: -Math.floor(Date.now() + Math.random() * 1000 + 1),
        title: cleaned,
      }
    );
  };

  const handleSave = () => {
    if (isReadOnly) return;
    if (!title.trim()) {
      setValidationError(t('taskDetail.emptyTitleError'));
      return;
    }

    const normStart = normalizeVikunjaDate(startDate);
    const normEnd = normalizeVikunjaDate(endDate);
    if (normStart && normEnd && new Date(normEnd).getTime() < new Date(normStart).getTime()) {
      setValidationError(t('taskDetail.endBeforeStartError'));
      return;
    }

    if (!task && projectId <= 0 && availableProjects.length === 0) {
      if (!defaultProjectId || defaultProjectId <= 0) {
        setValidationError(t('taskDetail.createListFirstError'));
        return;
      }
    }

    setValidationError(null);
    safeHaptics.notification(Haptics.NotificationFeedbackType.Success);

    // Auto-commit any pending typed assignee or label text when tapping Save!
    let finalAssignees = [...assignees];
    if (newAssigneeText.trim()) {
      const pendingUser = resolveAssigneeUser(newAssigneeText);
      if (
        pendingUser &&
        !finalAssignees.some(
          (u) => u.username.toLowerCase() === pendingUser.username.toLowerCase()
        )
      ) {
        finalAssignees = [...finalAssignees, pendingUser];
      }
    }

    let finalLabels = [...labels];
    if (newLabelText.trim()) {
      const pendingLabel = resolveLabelObj(newLabelText);
      if (
        pendingLabel &&
        !finalLabels.some(
          (l) => l.title.toLowerCase() === pendingLabel.title.toLowerCase()
        )
      ) {
        finalLabels = [...finalLabels, pendingLabel];
      }
    }

    const resolvedPid =
      projectId > 0
        ? projectId
        : defaultProjectId && defaultProjectId > 0
        ? defaultProjectId
        : availableProjects[0]?.id || 1;

    const trimmedDescription = description.trim();
    const normalizedChosenColor = normalizeHexColor(color, true) || '';

    const pendingSubtaskTrimmed = newSubtaskText.trim();

    if (!task) {
      const initialSubtasks = pendingSubtaskTrimmed
        ? [...draftSubtasks, pendingSubtaskTrimmed]
        : [...draftSubtasks];
      const createPayload: Partial<Task> = {
        title: title.trim(),
        description: trimmedDescription || undefined,
        done,
        ...(done ? { done_at: new Date().toISOString() } : {}),
        priority,
        percent_done: uiScaleToPercentDone(percentDone),
        color: normalizedChosenColor || undefined,
        hex_color: normalizedChosenColor || undefined,
        repeat_after: repeatAfter,
        repeat_mode: repeatMode,
        due_date: normalizeVikunjaDate(dueDate),
        start_date: normStart,
        end_date: normEnd,
        reminders,
        project_id: resolvedPid,
        labels: finalLabels,
        assignees: finalAssignees,
      };
      if (initialSubtasks.length > 0) {
        onCreateTask?.(createPayload, initialSubtasks);
      } else {
        onCreateTask?.(createPayload);
      }
      onClose();
      return;
    }

    if (pendingSubtaskTrimmed && onAddSubtask) {
      onAddSubtask(task.id, pendingSubtaskTrimmed);
      setNewSubtaskText('');
    }

    const serializedDescription = serializeDescriptionForServer(
      description,
      rawOriginalDescriptionRef.current,
      isDescriptionDirty
    );

    const normDue = normalizeVikunjaDate(dueDate);
    const updatePayload: Partial<Task> = {
      title: title.trim(),
      description: serializedDescription,
      done,
      ...(done !== Boolean(task.done)
        ? { done_at: done ? new Date().toISOString() : null }
        : {}),
      priority,
      percent_done: uiScaleToPercentDone(percentDone),
      color: normalizedChosenColor,
      hex_color: normalizedChosenColor,
      repeat_after: repeatAfter,
      repeat_mode: repeatMode,
      due_date: normDue,
      start_date: normStart,
      end_date: normEnd,
      reminders,
      project_id: resolvedPid,
      labels: finalLabels,
      assignees: finalAssignees,
    };

    const snap = initialSnapshotRef.current;
    if (onSaveDirty && snap) {
      const dirtyUpdates: Partial<Task> = {};
      if (title !== snap.title) {
        dirtyUpdates.title = title.trim();
      }
      if (isDescriptionDirty && description !== snap.description) {
        dirtyUpdates.description = serializedDescription;
      }
      if (done !== snap.done) {
        dirtyUpdates.done = done;
        dirtyUpdates.done_at = done ? new Date().toISOString() : null;
      }
      if (priority !== snap.priority) {
        dirtyUpdates.priority = priority;
      }
      if (percentDone !== snap.percentDone) {
        dirtyUpdates.percent_done = uiScaleToPercentDone(percentDone);
      }
      if (normalizedChosenColor !== snap.color) {
        dirtyUpdates.color = normalizedChosenColor;
        dirtyUpdates.hex_color = normalizedChosenColor;
      }
      const effectiveRepeatAfter = repeatAfter || 0;
      const isRepeatActive = effectiveRepeatAfter > 0 || repeatMode === RepeatMode.Monthly;
      const wasRepeatActive = snap.repeatAfter > 0 || snap.repeatMode === RepeatMode.Monthly;
      if (
        effectiveRepeatAfter !== snap.repeatAfter ||
        isRepeatActive !== wasRepeatActive ||
        (isRepeatActive && repeatMode !== snap.repeatMode)
      ) {
        dirtyUpdates.repeat_after = repeatAfter;
        dirtyUpdates.repeat_mode = repeatMode;
      }
      if (normDue !== snap.dueDate) {
        dirtyUpdates.due_date = normDue;
      }
      if (normStart !== snap.startDate) {
        dirtyUpdates.start_date = normStart;
      }
      if (normEnd !== snap.endDate) {
        dirtyUpdates.end_date = normEnd;
      }
      if (serializeRemindersSig(reminders) !== snap.remindersJson) {
        dirtyUpdates.reminders = reminders;
      }
      if (resolvedPid !== snap.projectId) {
        dirtyUpdates.project_id = resolvedPid;
      }
      if (serializeLabelsSig(finalLabels) !== snap.labelsSig) {
        dirtyUpdates.labels = finalLabels;
      }
      if (serializeAssigneesSig(finalAssignees) !== snap.assigneesSig) {
        dirtyUpdates.assignees = finalAssignees;
      }

      if (Object.keys(dirtyUpdates).length > 0) {
        onSaveDirty(task.id, dirtyUpdates);
      }
      onClose();
      return;
    }

    onSave(task.id, updatePayload);
    onClose();
  };

  const handleAddSubtaskSubmit = () => {
    if (isReadOnly) return;
    const cleaned = newSubtaskText.trim();
    if (!cleaned) return;
    safeHaptics.selection();
    if (task) {
      onAddSubtask?.(task.id, cleaned);
    } else {
      setDraftSubtasks((prev) => [...prev, cleaned]);
    }
    setNewSubtaskText('');
  };

  const handleDuplicate = () => {
    if (isReadOnly || !task || !onDuplicateTask) return;
    safeHaptics.notification(Haptics.NotificationFeedbackType.Success);
    onDuplicateTask(task.id);
    onClose();
  };

  const performDeleteTask = () => {
    if (isReadOnly || !task) return;
    setShowWebDeleteConfirm(false);
    safeHaptics.notification(Haptics.NotificationFeedbackType.Warning);
    onDelete(task.id);
    onClose();
  };

  const handleDelete = () => {
    if (isReadOnly || !task) return;
    const message = t('taskDetail.deleteConfirmMessage', { title: task.title });

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        if (window.confirm(`${t('taskDetail.deleteConfirmTitle')}\n\n${message}`)) {
          performDeleteTask();
        }
      } else {
        setShowWebDeleteConfirm(true);
      }
      return;
    }

    Alert.alert(t('taskDetail.deleteConfirmTitle'), message, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: performDeleteTask,
      },
    ]);
  };

  const handleRemoveAssignee = (username: string) => {
    if (isReadOnly) return;
    safeHaptics.selection();
    setAssignees((prev) => prev.filter((u) => u.username !== username));
  };

  const handleAddAssignee = (userOrText?: User | string) => {
    if (isReadOnly) return;
    const resolved = resolveAssigneeUser(userOrText !== undefined ? userOrText : newAssigneeText);
    if (!resolved) return;

    if (assignees.some((u) => u.username.toLowerCase() === resolved.username.toLowerCase())) {
      setNewAssigneeText('');
      return;
    }

    safeHaptics.selection();
    setAssignees((prev) => [...prev, resolved]);
    setNewAssigneeText('');
  };

  const handleRemoveLabel = (labelTitle: string) => {
    if (isReadOnly) return;
    safeHaptics.selection();
    setLabels((prev) => prev.filter((l) => l.title !== labelTitle));
  };

  const handleAddLabel = (labelTitle?: string) => {
    if (isReadOnly) return;
    const resolved = resolveLabelObj(labelTitle !== undefined ? labelTitle : newLabelText);
    if (!resolved) return;

    if (labels.some((l) => l.title.toLowerCase() === resolved.title.toLowerCase())) {
      setNewLabelText('');
      return;
    }

    safeHaptics.selection();
    setLabels((prev) => [...prev, resolved]);
    setNewLabelText('');
  };

  const assigneeSuggestions = newAssigneeText.trim()
    ? getUserSuggestions(newAssigneeText.trim().replace(/^@/, ''), availableUsers).filter(
        (u) => !assignees.some((a) => a.username.toLowerCase() === u.username.toLowerCase())
      )
    : [];

  const selectedProjectObj = availableProjects.find((p) => p.id === projectId);
  const selectedProjectDotColor =
    normalizeHexColor(selectedProjectObj?.hex_color ?? undefined, true) || theme.colors.accent;
  const selectedRingColor = theme.colors.text;

  const secondarySurface = {
    backgroundColor: theme.colors.surfaceSecondary,
    borderColor: theme.colors.borderStrong,
  };

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleRequestClose}
    >
      <View style={[styles.modalBackdrop, { backgroundColor: theme.colors.background }]}>
        <SafeAreaView
          testID="task-detail-modal-root"
          style={[
            styles.modalRoot,
            {
              backgroundColor: theme.colors.background,
            },
          ]}
        >
          <KeyboardAvoidingView
            style={styles.keyboardView}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            {/* Header */}
            <View
              style={[
                styles.header,
                {
                  borderBottomColor: theme.colors.cardBorder,
                  backgroundColor: theme.colors.cardBackground,
                },
              ]}
            >
              <TouchableOpacity
                testID="task-detail-close-btn"
                onPress={handleRequestClose}
                style={styles.headerBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={isReadOnly ? t('common.close') : t('common.cancel')}
              >
                <Text style={[styles.cancelText, { color: theme.colors.textSecondary }]}>
                  {isReadOnly ? t('common.close') : t('common.cancel')}
                </Text>
              </TouchableOpacity>
              <Text style={[styles.headerTitle, { color: theme.colors.text }]}>
                {task ? t('taskDetail.titleEdit') : t('taskDetail.titleNew')}
              </Text>
              {isReadOnly ? (
                <View
                  testID="task-detail-readonly-badge"
                  style={[styles.readOnlyBadge, secondarySurface]}
                >
                  <Text style={[styles.readOnlyBadgeText, { color: theme.colors.textSecondary }]}>
                    {t('permissions.readOnlyBadge')}
                  </Text>
                </View>
              ) : (
                <TouchableOpacity
                  testID="task-detail-save-btn"
                  onPress={handleSave}
                  style={[styles.headerBtn, styles.saveBtn, { backgroundColor: theme.colors.accent }]}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel={t('taskDetail.saveA11y')}
                >
                  <Text style={styles.saveBtnText}>{t('common.save')}</Text>
                </TouchableOpacity>
              )}
            </View>

            {validationError ? (
              <View
                testID="task-detail-error-banner"
                style={[
                  styles.errorBanner,
                  {
                    borderLeftColor: theme.colors.danger,
                    backgroundColor: theme.isDark
                      ? 'rgba(255, 69, 58, 0.15)'
                      : 'rgba(215, 0, 21, 0.1)',
                  },
                ]}
                accessibilityRole="alert"
              >
                <Text style={[styles.errorText, { color: theme.colors.danger }]}>
                  {validationError}
                </Text>
              </View>
            ) : null}

            {showWebDiscardConfirm ? (
              <View
                testID="task-web-discard-confirm"
                style={[
                  styles.confirmBanner,
                  {
                    backgroundColor: theme.colors.cardBackground,
                    borderColor: theme.colors.danger,
                  },
                ]}
              >
                <Text style={[styles.confirmBannerText, { color: theme.colors.text }]}>
                  {t('taskDetail.discardChangesMessage')}
                </Text>
                <View style={styles.confirmBannerActions}>
                  <TouchableOpacity
                    testID="task-discard-cancel-btn"
                    style={[styles.confirmCancelBtn, secondarySurface]}
                    onPress={() => setShowWebDiscardConfirm(false)}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.confirmCancelBtnText, { color: theme.colors.text }]}>
                      {t('taskDetail.keepEditing')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    testID="task-discard-confirm-btn"
                    style={[styles.confirmDeleteBtn, { backgroundColor: theme.colors.danger }]}
                    onPress={() => {
                      setShowWebDiscardConfirm(false);
                      onClose();
                    }}
                    accessibilityRole="button"
                  >
                    <Text style={styles.confirmDeleteBtnText}>{t('taskDetail.discardBtn')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            {showWebDeleteConfirm && task ? (
              <View
                testID="task-web-delete-confirm"
                style={[
                  styles.confirmBanner,
                  {
                    backgroundColor: theme.colors.cardBackground,
                    borderColor: theme.colors.danger,
                  },
                ]}
              >
                <Text style={[styles.confirmBannerText, { color: theme.colors.text }]}>
                  {t('taskDetail.deleteWebConfirm', { title: task.title })}
                </Text>
                <View style={styles.confirmBannerActions}>
                  <TouchableOpacity
                    testID="task-confirm-cancel-btn"
                    style={[styles.confirmCancelBtn, secondarySurface]}
                    onPress={() => setShowWebDeleteConfirm(false)}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.confirmCancelBtnText, { color: theme.colors.text }]}>
                      {t('common.cancel')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    testID="task-confirm-delete-btn"
                    style={[styles.confirmDeleteBtn, { backgroundColor: theme.colors.danger }]}
                    onPress={performDeleteTask}
                    accessibilityRole="button"
                  >
                    <Text style={styles.confirmDeleteBtnText}>{t('common.delete')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            <ScrollView
              style={styles.scrollArea}
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="handled"
            >
              {/* Title & Done Checkbox */}
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: theme.colors.cardBackground,
                    borderColor: theme.colors.cardBorder,
                  },
                ]}
              >
                <View style={styles.titleRow}>
                  <TouchableOpacity
                    testID="task-detail-done-toggle"
                    style={[
                      styles.checkbox,
                      {
                        borderColor: done ? theme.colors.success : theme.colors.checkboxBorder,
                        backgroundColor: done
                          ? theme.colors.success
                          : theme.isDark
                          ? 'rgba(255, 255, 255, 0.03)'
                          : 'transparent',
                      },
                      isReadOnly && styles.controlReadOnly,
                    ]}
                    disabled={isReadOnly ? true : undefined}
                    onPress={() => {
                      if (isReadOnly) return;
                      safeHaptics.selection();
                      setDone(!done);
                    }}
                    accessibilityRole="checkbox"
                    accessibilityState={
                      isReadOnly ? { checked: done, disabled: true } : { checked: done }
                    }
                    accessibilityLabel={
                      done ? t('taskDetail.markIncompleteA11y') : t('taskDetail.markCompleteA11y')
                    }
                  >
                    {done && <Text style={styles.checkmark}>✓</Text>}
                  </TouchableOpacity>
                  <TextInput
                    ref={titleInputRef}
                    testID="task-detail-title-input"
                    style={[
                      styles.titleInput,
                      { color: done ? theme.colors.textSecondary : theme.colors.text },
                      done && styles.titleInputDone,
                    ]}
                    value={title}
                    onChangeText={(txt) => {
                      if (isReadOnly) return;
                      setTitle(txt);
                      if (validationError) setValidationError(null);
                    }}
                    editable={!isReadOnly}
                    placeholder={t('taskDetail.titlePlaceholder')}
                    placeholderTextColor={theme.colors.placeholder}
                    multiline
                    autoFocus={!isReadOnly && task === null}
                  />
                </View>
              </View>

              {/* List Picker */}
              {!isReadOnly && availableProjects && availableProjects.length > 0 && (
                <View
                  style={[
                    styles.sectionCard,
                    {
                      backgroundColor: theme.colors.cardBackground,
                      borderColor: theme.colors.cardBorder,
                    },
                  ]}
                >
                  <Text style={[styles.sectionLabel, { color: theme.colors.textSecondary }]}>
                    {t('taskDetail.listSection')}
                  </Text>
                  <TouchableOpacity
                    testID="task-project-picker-btn"
                    style={[styles.projectPickerBtn, secondarySurface]}
                    onPress={() => setShowProjectPicker(!showProjectPicker)}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                  >
                    <View
                      style={[
                        styles.projectColorDot,
                        { backgroundColor: selectedProjectDotColor },
                      ]}
                    />
                    <Text style={[styles.projectPickerText, { color: theme.colors.text }]}>
                      {selectedProjectObj?.title || t('taskDetail.selectList')}
                    </Text>
                    <Text style={[styles.projectPickerArrow, { color: theme.colors.textSecondary }]}>
                      {showProjectPicker ? '▲' : '▼'}
                    </Text>
                  </TouchableOpacity>

                  {showProjectPicker && (
                    <View
                      style={[
                        styles.projectDropdown,
                        {
                          backgroundColor: theme.colors.cardSecondary,
                          borderColor: theme.colors.borderStrong,
                        },
                      ]}
                    >
                      {availableProjects.map((proj) => {
                        const isSelected = proj.id === projectId;
                        const optDotColor =
                          normalizeHexColor(proj.hex_color ?? undefined, true) ||
                          theme.colors.accent;
                        return (
                          <TouchableOpacity
                            key={proj.id}
                            testID={`project-option-${proj.id}`}
                            style={[
                              styles.projectOption,
                              isSelected && {
                                backgroundColor: theme.colors.surfaceSecondary,
                              },
                            ]}
                            onPress={() => {
                              safeHaptics.selection();
                              setProjectId(proj.id);
                              setShowProjectPicker(false);
                            }}
                            activeOpacity={0.7}
                            accessibilityRole="button"
                            accessibilityState={{ selected: isSelected }}
                          >
                            <View
                              style={[
                                styles.projectColorDot,
                                { backgroundColor: optDotColor },
                              ]}
                            />
                            <Text
                              style={[
                                styles.projectOptionText,
                                { color: theme.colors.text },
                                isSelected && { fontWeight: '700' },
                              ]}
                            >
                              {proj.title}
                            </Text>
                            {isSelected && (
                              <Text
                                style={[
                                  styles.projectCheckmark,
                                  { color: theme.colors.accent },
                                ]}
                              >
                                ✓
                              </Text>
                            )}
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  )}
                </View>
              )}

              {/* Notes */}
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: theme.colors.cardBackground,
                    borderColor: theme.colors.cardBorder,
                  },
                ]}
              >
                <Text style={[styles.sectionLabel, { color: theme.colors.textSecondary }]}>
                  {t('taskDetail.notesSection')}
                </Text>
                <TextInput
                  testID="task-detail-description-input"
                  style={[
                    styles.descriptionInput,
                    {
                      color: theme.colors.text,
                      backgroundColor: theme.colors.inputBg,
                      borderColor: theme.colors.borderStrong,
                    },
                  ]}
                  value={description}
                  onChangeText={(txt) => {
                    if (isReadOnly) return;
                    setDescription(txt);
                    setIsDescriptionDirty(true);
                  }}
                  editable={!isReadOnly}
                  placeholder={t('taskDetail.notesPlaceholder')}
                  placeholderTextColor={theme.colors.placeholder}
                  multiline
                  numberOfLines={4}
                  textAlignVertical="top"
                />
              </View>

              {/* Subtasks */}
              {(() => {
                const liveSubtasks = task ? task.related_tasks?.subtask || [] : [];
                const doneSubCount = liveSubtasks.filter((s) => s?.done).length;
                const totalSubCount = task ? liveSubtasks.length : draftSubtasks.length;
                return (
                  <View
                    style={[
                      styles.sectionCard,
                      {
                        backgroundColor: theme.colors.cardBackground,
                        borderColor: theme.colors.cardBorder,
                      },
                    ]}
                  >
                    <View style={styles.sectionHeaderRow}>
                      <Text
                        style={[
                          styles.sectionLabel,
                          { color: theme.colors.textSecondary, marginBottom: 0 },
                        ]}
                      >
                        {t('taskDetail.subtasksSection')}
                      </Text>
                      {totalSubCount > 0 && (
                        <Text
                          testID="task-detail-subtask-count"
                          style={[styles.progressDisplay, { color: theme.colors.textSecondary }]}
                        >
                          {task ? `${doneSubCount}/${totalSubCount}` : `${totalSubCount}`}
                        </Text>
                      )}
                    </View>

                    {task
                      ? liveSubtasks.map((sub) => {
                          const isSubtaskReadOnly =
                            isReadOnly || Boolean(allProjects && !canWriteTask(sub, allProjects));
                          return (
                            <View
                              key={sub.id}
                              style={[
                                styles.subtaskRow,
                                { borderBottomColor: theme.colors.cardBorder },
                              ]}
                            >
                              <TouchableOpacity
                                testID={`subtask-checkbox-${sub.id}`}
                                style={[
                                  styles.subtaskCheckbox,
                                  {
                                    borderColor: sub.done
                                      ? theme.colors.success
                                      : theme.colors.checkboxBorder,
                                    backgroundColor: sub.done
                                      ? theme.colors.success
                                      : 'transparent',
                                  },
                                  isSubtaskReadOnly && styles.controlReadOnly,
                                ]}
                                disabled={isSubtaskReadOnly ? true : undefined}
                                onPress={() => {
                                  if (isSubtaskReadOnly) return;
                                  safeHaptics.selection();
                                  onToggleSubtask?.(sub.id);
                                }}
                                accessibilityRole="checkbox"
                                accessibilityState={
                                  isSubtaskReadOnly
                                    ? { checked: Boolean(sub.done), disabled: true }
                                    : { checked: Boolean(sub.done) }
                                }
                              >
                                {sub.done && <Text style={styles.subtaskCheckmark}>✓</Text>}
                              </TouchableOpacity>
                              <TouchableOpacity
                                testID={`subtask-title-btn-${sub.id}`}
                                style={styles.subtaskTitleBtn}
                                disabled={!onSelectSubtask}
                                onPress={() => onSelectSubtask?.(sub)}
                              >
                                <Text
                                  style={[
                                    styles.subtaskTitleText,
                                    {
                                      color: sub.done
                                        ? theme.colors.textSecondary
                                        : theme.colors.text,
                                    },
                                    sub.done && styles.titleInputDone,
                                  ]}
                                >
                                  {sub.title}
                                </Text>
                              </TouchableOpacity>
                              {!isSubtaskReadOnly && onDeleteSubtask && (
                                <TouchableOpacity
                                  testID={`delete-subtask-${sub.id}`}
                                  onPress={() => {
                                    safeHaptics.selection();
                                    onDeleteSubtask(task.id, sub.id);
                                  }}
                                  style={styles.removeBadgeBtn}
                                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                                  accessibilityRole="button"
                                  accessibilityLabel={t('taskDetail.deleteSubtaskA11y', {
                                    title: sub.title,
                                  })}
                                >
                                  <Text
                                    style={[
                                      styles.removeBadgeIcon,
                                      { color: theme.colors.textSecondary },
                                    ]}
                                  >
                                    ✕
                                  </Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          );
                        })
                      : draftSubtasks.map((subTitle, idx) => (
                          <View
                            key={`${subTitle}-${idx}`}
                            style={[
                              styles.subtaskRow,
                              { borderBottomColor: theme.colors.cardBorder },
                            ]}
                          >
                            <Text style={[styles.subtaskTitleText, { color: theme.colors.text, flex: 1 }]}>
                              {subTitle}
                            </Text>
                            <TouchableOpacity
                              onPress={() =>
                                setDraftSubtasks((prev) => prev.filter((_, i) => i !== idx))
                              }
                              style={styles.removeBadgeBtn}
                            >
                              <Text
                                style={[
                                  styles.removeBadgeIcon,
                                  { color: theme.colors.textSecondary },
                                ]}
                              >
                                ✕
                              </Text>
                            </TouchableOpacity>
                          </View>
                        ))}

                    {!isReadOnly && (
                      <View style={styles.addInputRow}>
                        <TextInput
                          testID="task-detail-subtask-input"
                          style={[
                            styles.addInput,
                            {
                              color: theme.colors.text,
                              backgroundColor: theme.colors.inputBg,
                              borderColor: theme.colors.borderStrong,
                            },
                          ]}
                          placeholder={t('taskDetail.addSubtaskPlaceholder')}
                          placeholderTextColor={theme.colors.placeholder}
                          value={newSubtaskText}
                          onChangeText={setNewSubtaskText}
                          onSubmitEditing={handleAddSubtaskSubmit}
                          blurOnSubmit={false}
                          returnKeyType="done"
                        />
                        <TouchableOpacity
                          testID="add-subtask-btn"
                          style={[styles.addBtn, { backgroundColor: theme.colors.accent }]}
                          onPress={handleAddSubtaskSubmit}
                          accessibilityRole="button"
                        >
                          <Text style={styles.addBtnText}>{t('common.add')}</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                );
              })()}

              {/* Priority Selector */}
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: theme.colors.cardBackground,
                    borderColor: theme.colors.cardBorder,
                  },
                ]}
              >
                <Text style={[styles.sectionLabel, { color: theme.colors.textSecondary }]}>
                  {t('taskDetail.prioritySection')}
                </Text>
                <View style={styles.chipRow}>
                  {priorityLevels.map((item) => {
                    const isSelected = priority === item.value;
                    return (
                      <TouchableOpacity
                        key={item.value}
                        testID={`priority-option-${item.value}`}
                        style={[
                          styles.chip,
                          isSelected
                            ? {
                                backgroundColor: item.color,
                                borderColor: item.color,
                              }
                            : secondarySurface,
                          isReadOnly && !isSelected && styles.controlReadOnly,
                        ]}
                        disabled={isReadOnly ? true : undefined}
                        onPress={() => {
                          if (isReadOnly) return;
                          safeHaptics.selection();
                          setPriority(item.value);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            {
                              color: isSelected ? '#FFFFFF' : theme.colors.textSecondary,
                            },
                          ]}
                        >
                          {item.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Progress / Percent Done */}
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: theme.colors.cardBackground,
                    borderColor: theme.colors.cardBorder,
                  },
                ]}
              >
                <View style={styles.sectionHeaderRow}>
                  <Text
                    style={[
                      styles.sectionLabel,
                      { color: theme.colors.textSecondary, marginBottom: 0 },
                    ]}
                  >
                    {t('taskDetail.progressSection')}
                  </Text>
                  <Text
                    testID="task-detail-progress-display"
                    style={[styles.progressDisplay, { color: theme.colors.textSecondary }]}
                  >
                    {`${percentDone}%`}
                  </Text>
                </View>
                <View style={styles.chipRow}>
                  {PROGRESS_PRESETS.map((pct) => {
                    const isSelected = percentDone === pct;
                    return (
                      <TouchableOpacity
                        key={pct}
                        testID={`progress-option-${pct}`}
                        style={[
                          styles.chip,
                          isSelected
                            ? {
                                backgroundColor: theme.colors.accent,
                                borderColor: theme.colors.accent,
                              }
                            : secondarySurface,
                          isReadOnly && !isSelected && styles.controlReadOnly,
                        ]}
                        disabled={isReadOnly ? true : undefined}
                        onPress={() => {
                          if (isReadOnly) return;
                          safeHaptics.selection();
                          setPercentDone(pct);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            {
                              color: isSelected ? '#FFFFFF' : theme.colors.textSecondary,
                            },
                          ]}
                        >
                          {pct}%
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Assignees */}
              {((!hideAssignees && !isReadOnly) || assignees.length > 0) && (
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: theme.colors.cardBackground,
                    borderColor: theme.colors.cardBorder,
                  },
                ]}
              >
                <Text style={[styles.sectionLabel, { color: theme.colors.textSecondary }]}>
                  {t('taskDetail.assigneesSection')}
                </Text>
                <View style={styles.chipRow}>
                  {assignees.map((user) => (
                    <View
                      key={user.id || user.username}
                      style={[styles.itemBadge, secondarySurface]}
                    >
                      <Text style={[styles.itemBadgeText, { color: theme.colors.text }]}>
                        @{user.username}
                      </Text>
                      {!isReadOnly && (
                        <TouchableOpacity
                          testID={`remove-assignee-${user.username}`}
                          onPress={() => handleRemoveAssignee(user.username)}
                          style={styles.removeBadgeBtn}
                          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                          accessibilityRole="button"
                          accessibilityLabel={t('taskDetail.removeAssigneeA11y', {
                            username: user.username,
                          })}
                        >
                          <Text
                            style={[styles.removeBadgeIcon, { color: theme.colors.textSecondary }]}
                          >
                            ✕
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ))}
                </View>

                {/* Add Assignee Input */}
                {!isReadOnly && (
                  <View style={styles.addInputRow}>
                    <TextInput
                      testID="task-detail-assignee-input"
                      style={[
                        styles.addInput,
                        {
                          color: theme.colors.text,
                          backgroundColor: theme.colors.inputBg,
                          borderColor: theme.colors.borderStrong,
                        },
                      ]}
                      placeholder={t('taskDetail.addAssigneePlaceholder')}
                      placeholderTextColor={theme.colors.placeholder}
                      value={newAssigneeText}
                      onChangeText={setNewAssigneeText}
                      onSubmitEditing={() => handleAddAssignee()}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                    <TouchableOpacity
                      testID="add-assignee-btn"
                      style={[styles.addBtn, { backgroundColor: theme.colors.accent }]}
                      onPress={() => handleAddAssignee()}
                      accessibilityRole="button"
                    >
                      <Text style={styles.addBtnText}>{t('common.add')}</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {/* Assignee Suggestions */}
                {!isReadOnly && assigneeSuggestions.length > 0 && (
                  <View style={styles.suggestionsList}>
                    {assigneeSuggestions.slice(0, 3).map((user) => (
                      <TouchableOpacity
                        key={user.id || user.username}
                        testID={`assignee-suggestion-${user.username}`}
                        style={[
                          styles.suggestionItem,
                          { borderBottomColor: theme.colors.cardBorder },
                        ]}
                        onPress={() => handleAddAssignee(user)}
                        accessibilityRole="button"
                      >
                        <Text style={[styles.suggestionText, { color: theme.colors.text }]}>
                          @{user.username}
                          {user.name ? ` (${user.name})` : ''}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </View>
              )}

              {/* Labels */}
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: theme.colors.cardBackground,
                    borderColor: theme.colors.cardBorder,
                  },
                ]}
              >
                <Text style={[styles.sectionLabel, { color: theme.colors.textSecondary }]}>
                  {t('taskDetail.labelsSection')}
                </Text>
                <View style={styles.chipRow}>
                  {labels.map((lbl) => {
                    const badgeStyle = getLabelBadgeStyles(lbl, labelDefinitions, theme.isDark);
                    return (
                      <View
                        key={lbl.id || lbl.title}
                        style={[
                          styles.itemBadge,
                          {
                            backgroundColor: badgeStyle.backgroundColor,
                            borderColor: badgeStyle.borderColor,
                          },
                        ]}
                      >
                        <Text style={[styles.itemBadgeText, { color: badgeStyle.textColor }]}>
                          #{lbl.title}
                        </Text>
                        {!isReadOnly && (
                          <TouchableOpacity
                            testID={`remove-label-${lbl.title}`}
                            onPress={() => handleRemoveLabel(lbl.title)}
                            style={styles.removeBadgeBtn}
                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                            accessibilityRole="button"
                            accessibilityLabel={t('taskDetail.removeLabelA11y', {
                              label: lbl.title,
                            })}
                          >
                            <Text style={[styles.removeBadgeIcon, { color: badgeStyle.textColor }]}>
                              ✕
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    );
                  })}
                </View>

                {/* Add Label Input */}
                {!isReadOnly && (
                  <View style={styles.addInputRow}>
                    <TextInput
                      testID="task-detail-label-input"
                      style={[
                        styles.addInput,
                        {
                          color: theme.colors.text,
                          backgroundColor: theme.colors.inputBg,
                          borderColor: theme.colors.borderStrong,
                        },
                      ]}
                      placeholder={t('taskDetail.addLabelPlaceholder')}
                      placeholderTextColor={theme.colors.placeholder}
                      value={newLabelText}
                      onChangeText={setNewLabelText}
                      onSubmitEditing={() => handleAddLabel()}
                      autoCapitalize="none"
                    />
                    <TouchableOpacity
                      testID="add-label-btn"
                      style={[styles.addBtn, { backgroundColor: theme.colors.accent }]}
                      onPress={() => handleAddLabel()}
                      accessibilityRole="button"
                    >
                      <Text style={styles.addBtnText}>{t('common.add')}</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {/* Available Labels shortcuts */}
                {!isReadOnly && availableLabels.length > 0 && (
                  <View style={styles.availableLabelsRow}>
                    {availableLabels
                      .filter(
                        (al) => !labels.some((l) => l.title.toLowerCase() === al.toLowerCase())
                      )
                      .slice(0, 6)
                      .map((al) => (
                        <TouchableOpacity
                          key={al}
                          style={[styles.quickLabelChip, secondarySurface]}
                          onPress={() => handleAddLabel(al)}
                          accessibilityRole="button"
                        >
                          <Text
                            style={[styles.quickLabelText, { color: theme.colors.textSecondary }]}
                          >
                            +{al}
                          </Text>
                        </TouchableOpacity>
                      ))}
                  </View>
                )}
              </View>

              {/* Accent Color Picker */}
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: theme.colors.cardBackground,
                    borderColor: theme.colors.cardBorder,
                  },
                ]}
              >
                <Text style={[styles.sectionLabel, { color: theme.colors.textSecondary }]}>
                  {t('taskDetail.colorSection')}
                </Text>
                <View style={styles.chipRow}>
                  <TouchableOpacity
                    testID="task-color-none"
                    style={[
                      styles.colorCircle,
                      {
                        backgroundColor: theme.colors.surfaceSecondary,
                        borderColor: theme.colors.borderStrong,
                      },
                      !color && [
                        styles.colorCircleSelected,
                        { borderColor: selectedRingColor },
                      ],
                      isReadOnly && Boolean(color) && styles.controlReadOnly,
                    ]}
                    disabled={isReadOnly ? true : undefined}
                    onPress={() => {
                      if (isReadOnly) return;
                      safeHaptics.selection();
                      setColor('');
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: !color }}
                  >
                    <Text
                      style={{ fontSize: 10, color: theme.colors.textSecondary }}
                      numberOfLines={1}
                    >
                      {t('common.none')}
                    </Text>
                  </TouchableOpacity>
                  {COLOR_PRESETS.map((preset) => {
                    const isSelected =
                      color.toLowerCase().replace(/^#/, '') ===
                      preset.toLowerCase().replace(/^#/, '');
                    return (
                      <TouchableOpacity
                        key={preset}
                        testID={`task-color-${preset}`}
                        style={[
                          styles.colorCircle,
                          { backgroundColor: preset },
                          isSelected && [
                            styles.colorCircleSelected,
                            { borderColor: selectedRingColor },
                          ],
                          isReadOnly && !isSelected && styles.controlReadOnly,
                        ]}
                        disabled={isReadOnly ? true : undefined}
                        onPress={() => {
                          if (isReadOnly) return;
                          safeHaptics.selection();
                          setColor(preset);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                      />
                    );
                  })}
                </View>
              </View>

              {/* Schedule, Repeat & Reminders */}
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: theme.colors.cardBackground,
                    borderColor: theme.colors.cardBorder,
                  },
                  isReadOnly && styles.scheduleReadOnly,
                ]}
                pointerEvents={isReadOnly ? 'none' : 'auto'}
              >
                <TaskScheduleSection
                  dueDate={dueDate}
                  startDate={startDate}
                  endDate={endDate}
                  repeatAfter={repeatAfter}
                  repeatMode={repeatMode}
                  reminders={reminders}
                  weekStartDay={weekStartDay}
                  onChangeDueDate={isReadOnly ? () => {} : setDueDate}
                  onChangeStartDate={isReadOnly ? () => {} : setStartDate}
                  onChangeEndDate={isReadOnly ? () => {} : setEndDate}
                  onChangeRepeat={
                    isReadOnly
                      ? () => {}
                      : (after, mode) => {
                          setRepeatAfter(after);
                          setRepeatMode(mode);
                        }
                  }
                  onChangeReminders={isReadOnly ? () => {} : setReminders}
                />
              </View>

              {/* Duplicate Task Button (Only for existing writable tasks) */}
              {task && !isReadOnly && onDuplicateTask && (
                <TouchableOpacity
                  testID="task-detail-duplicate-btn"
                  style={[styles.duplicateBtn, secondarySurface]}
                  onPress={handleDuplicate}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                >
                  <Text style={[styles.duplicateBtnText, { color: theme.colors.text }]}>
                    {t('taskDetail.duplicateTask')}
                  </Text>
                </TouchableOpacity>
              )}

              {/* Delete Button (Only for existing writable tasks) */}
              {task && !isReadOnly && (
                <TouchableOpacity
                  testID="task-detail-delete-btn"
                  style={[
                    styles.deleteBtn,
                    {
                      borderColor: theme.isDark
                        ? 'rgba(255, 69, 58, 0.35)'
                        : 'rgba(215, 0, 21, 0.3)',
                      backgroundColor: theme.isDark
                        ? 'rgba(255, 69, 58, 0.12)'
                        : 'rgba(215, 0, 21, 0.08)',
                    },
                  ]}
                  onPress={handleDelete}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                >
                  <Text style={[styles.deleteBtnText, { color: theme.colors.danger }]}>
                    {t('taskDetail.deleteTask')}
                  </Text>
                </TouchableOpacity>
              )}
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalRoot: {
    flex: 1,
    width: '100%',
    maxWidth: 680,
  },
  keyboardView: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  headerBtn: {
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  cancelText: {
    fontSize: 16,
  },
  saveBtn: {
    borderRadius: 8,
    paddingHorizontal: 14,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  errorBanner: {
    borderLeftWidth: 4,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginHorizontal: 16,
    marginTop: 10,
    borderRadius: 6,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
  },
  confirmBanner: {
    marginHorizontal: 16,
    marginTop: 10,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  confirmBannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  confirmBannerActions: {
    flexDirection: 'row',
    gap: 8,
  },
  confirmCancelBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
  },
  confirmCancelBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  confirmDeleteBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  confirmDeleteBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
    gap: 14,
  },
  sectionCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.75,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    marginTop: 2,
  },
  checkmark: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
  },
  titleInput: {
    flex: 1,
    fontSize: 18,
    fontWeight: '600',
    padding: 0,
    minHeight: 28,
  },
  titleInputDone: {
    textDecorationLine: 'line-through',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  progressDisplay: {
    fontSize: 13,
    fontWeight: '700',
  },
  descriptionInput: {
    borderRadius: 8,
    borderWidth: 1,
    padding: 10,
    fontSize: 14,
    minHeight: 80,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  itemBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    gap: 6,
  },
  itemBadgeText: {
    fontSize: 13,
    fontWeight: '600',
  },
  removeBadgeBtn: {
    padding: 2,
  },
  removeBadgeIcon: {
    fontSize: 12,
    fontWeight: '700',
  },
  addInputRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  addInput: {
    flex: 1,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
  },
  addBtn: {
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 8,
  },
  addBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 13,
  },
  suggestionsList: {
    marginTop: 6,
    borderRadius: 8,
    overflow: 'hidden',
  },
  suggestionItem: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  suggestionText: {
    fontSize: 13,
    fontWeight: '500',
  },
  availableLabelsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  quickLabelChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  quickLabelText: {
    fontSize: 12,
    fontWeight: '600',
  },
  colorCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorCircleSelected: {
    borderWidth: 2.5,
    transform: [{ scale: 1.15 }],
  },
  deleteBtn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 6,
    borderWidth: 1,
  },
  deleteBtnText: {
    fontWeight: '700',
    fontSize: 15,
  },
  duplicateBtn: {
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 4,
    borderWidth: 1,
  },
  duplicateBtnText: {
    fontWeight: '600',
    fontSize: 15,
  },
  subtaskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  subtaskCheckbox: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.75,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtaskCheckmark: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
  },
  subtaskTitleBtn: {
    flex: 1,
  },
  subtaskTitleText: {
    fontSize: 14,
    fontWeight: '500',
  },
  projectPickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    gap: 8,
  },
  projectColorDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  projectPickerText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
  },
  projectPickerArrow: {
    fontSize: 12,
  },
  projectDropdown: {
    marginTop: 8,
    borderRadius: 8,
    borderWidth: 1,
    overflow: 'hidden',
  },
  projectOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  projectOptionText: {
    flex: 1,
    fontSize: 13,
  },
  projectCheckmark: {
    fontSize: 14,
    fontWeight: '700',
  },
  readOnlyBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  readOnlyBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  controlReadOnly: {
    opacity: 0.45,
  },
  scheduleReadOnly: {
    opacity: 0.65,
  },
});
