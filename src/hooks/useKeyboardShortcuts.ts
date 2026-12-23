import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

export interface KeyboardShortcutHandlers {
  enabled: boolean;
  onNewTask?: () => void;
  onFocusSearch?: () => void;
  onRefresh?: () => void;
  onEscape?: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return false;
}

/**
 * Global keyboard shortcuts for Web (`Platform.OS === 'web'`).
 * Uses a ref for handlers so the `window` listener is attached once per `enabled` transition.
 * Automatically disabled when `enabled` is false (e.g. while App Lock or a foreground modal is open).
 */
export function useKeyboardShortcuts({
  enabled,
  onNewTask,
  onFocusSearch,
  onRefresh,
  onEscape,
}: KeyboardShortcutHandlers): void {
  const handlersRef = useRef({ onNewTask, onFocusSearch, onRefresh, onEscape });
  handlersRef.current = { onNewTask, onFocusSearch, onRefresh, onEscape };

  useEffect(() => {
    if (!enabled || Platform.OS !== 'web') return;
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event) return;
      const key = (event.key || '').toLowerCase();
      const mod = Boolean(event.metaKey || event.ctrlKey);
      const editable = isEditableTarget(event.target);
      const handlers = handlersRef.current;

      if (key === 'escape') {
        if (handlers.onEscape) {
          event.preventDefault();
          handlers.onEscape();
        }
        return;
      }

      if (mod && !event.altKey) {
        if (key === 'k') {
          if (handlers.onFocusSearch) {
            event.preventDefault();
            handlers.onFocusSearch();
          }
          return;
        }
        if (key === 'n' && !editable) {
          if (handlers.onNewTask) {
            event.preventDefault();
            handlers.onNewTask();
          }
          return;
        }
        if (key === 'r' && !event.shiftKey && !editable) {
          if (handlers.onRefresh) {
            event.preventDefault();
            handlers.onRefresh();
          }
          return;
        }
      }

      if (!mod && !event.altKey && !editable && key === '/') {
        if (handlers.onFocusSearch) {
          event.preventDefault();
          handlers.onFocusSearch();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled]);
}
