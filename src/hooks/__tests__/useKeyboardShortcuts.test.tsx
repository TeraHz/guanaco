import React from 'react';
import { Platform } from 'react-native';
import { render } from '@testing-library/react-native';
import { useKeyboardShortcuts, KeyboardShortcutHandlers } from '../useKeyboardShortcuts';

const ShortcutHost: React.FC<KeyboardShortcutHandlers> = (props) => {
  useKeyboardShortcuts(props);
  return null;
};

describe('useKeyboardShortcuts', () => {
  const origOS = Platform.OS;

  afterEach(() => {
    (Platform as any).OS = origOS;
  });

  it('fires Ctrl/Cmd+K, /, Ctrl+N, Ctrl+R, and Escape on web when enabled and ignores when locked/disabled', () => {
    (Platform as any).OS = 'web';
    const listeners: Record<string, ((e: any) => void)[]> = {};
    const origWindow = (global as any).window;
    (global as any).window = {
      addEventListener: jest.fn((evt: string, fn: any) => {
        listeners[evt] = listeners[evt] || [];
        listeners[evt].push(fn);
      }),
      removeEventListener: jest.fn((evt: string, fn: any) => {
        listeners[evt] = (listeners[evt] || []).filter((f) => f !== fn);
      }),
    };

    try {
      const onNewTask = jest.fn();
      const onFocusSearch = jest.fn();
      const onRefresh = jest.fn();
      const onEscape = jest.fn();

      const { rerender } = render(
        <ShortcutHost
          enabled={true}
          onNewTask={onNewTask}
          onFocusSearch={onFocusSearch}
          onRefresh={onRefresh}
          onEscape={onEscape}
        />
      );

      const fire = (ev: any) => {
        for (const fn of listeners.keydown || []) {
          fn({ preventDefault: jest.fn(), ...ev });
        }
      };

      fire({ key: 'k', ctrlKey: true });
      fire({ key: '/', target: { tagName: 'DIV' } });
      fire({ key: 'n', metaKey: true, target: { tagName: 'DIV' } });
      fire({ key: 'r', ctrlKey: true });
      fire({ key: 'Escape' });
      // Typing '/' inside an input must NOT hijack focus
      fire({ key: '/', target: { tagName: 'INPUT' } });

      expect(onFocusSearch).toHaveBeenCalledTimes(2);
      expect(onNewTask).toHaveBeenCalledTimes(1);
      expect(onRefresh).toHaveBeenCalledTimes(1);
      expect(onEscape).toHaveBeenCalledTimes(1);

      // Disabling (e.g. App Lock active) unregisters listener
      rerender(
        <ShortcutHost
          enabled={false}
          onNewTask={onNewTask}
          onFocusSearch={onFocusSearch}
          onRefresh={onRefresh}
          onEscape={onEscape}
        />
      );
      fire({ key: 'k', ctrlKey: true });
      expect(onFocusSearch).toHaveBeenCalledTimes(2);
    } finally {
      (global as any).window = origWindow;
    }
  });
});
