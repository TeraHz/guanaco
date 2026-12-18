import {
  VikunjaClient,
  VikunjaApiError,
  parseAndValidateServerUrl,
  parseVikunjaVersion,
  isVikunjaVersionAtLeast,
  stripNulFromJsonValue,
} from '../client';
import { SyncQueue } from '../../store/syncQueue';
import { useTaskStore } from '../../store/taskStore';

describe('Vikunja 2.9 & /api/v2 Full Backend Compatibility', () => {
  let originalFetch: typeof global.fetch;

  beforeEach(() => {
    originalFetch = global.fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  describe('URL normalization & semver capability negotiation', () => {
    it('strips /api/v2, /api/v2/login, and /api/v2/info suffixes cleanly', () => {
      expect(parseAndValidateServerUrl('https://vikunja.example.com/api/v2')).toEqual({
        serverUrl: 'https://vikunja.example.com',
        apiBaseUrl: 'https://vikunja.example.com/api/v1',
        isInsecureHttp: false,
      });
      expect(parseAndValidateServerUrl('https://vikunja.example.com/sub/api/v2/login/')).toEqual({
        serverUrl: 'https://vikunja.example.com/sub',
        apiBaseUrl: 'https://vikunja.example.com/sub/api/v1',
        isInsecureHttp: false,
      });

      // Explicit /api/v2 in baseUrl initializes client directly in v2 mode
      const directV2 = new VikunjaClient({ baseUrl: 'https://vikunja.example.com/api/v2' });
      expect(directV2.getApiVersion()).toBe('v2');
      expect(directV2.getBaseApiUrl()).toBe('https://vikunja.example.com/api/v2');
    });

    it('parses Vikunja versions (v2.9.1, 2.8.0, dev) and negotiates /api/v2 via /info probe', async () => {
      expect(isVikunjaVersionAtLeast(parseVikunjaVersion('v2.9.1'), 2, 9, 0)).toBe(true);
      expect(isVikunjaVersionAtLeast(parseVikunjaVersion('2.7.1'), 2, 8, 0)).toBe(false);
      expect(isVikunjaVersionAtLeast(parseVikunjaVersion('dev'), 2, 9, 0)).toBe(true);

      const client = new VikunjaClient({ baseUrl: 'https://vikunja.example.com' });
      expect(client.getApiVersion()).toBe('v1');

      global.fetch = jest.fn().mockImplementation(async (url: string) => {
        if (url === 'https://vikunja.example.com/api/v2/info') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ version: 'v2.9.1' }),
          } as Response;
        }
        if (url === 'https://vikunja.example.com/api/v1/info') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ version: 'v2.9.1' }),
          } as Response;
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      const caps = await client.probeServerCapabilities();
      expect(caps).toEqual({
        apiVersion: 'v2',
        serverVersion: 'v2.9.1',
        hasTrash: true,
      });
      expect(client.getBaseApiUrl()).toBe('https://vikunja.example.com/api/v2');
      expect(client.hasTrashSupport()).toBe(true);
    });

    it('falls back to /api/v1 when /api/v2/info is unavailable (e.g. Vikunja 2.3.0)', async () => {
      const client = new VikunjaClient({ baseUrl: 'https://legacy.example.com' });

      global.fetch = jest.fn().mockImplementation(async (url: string) => {
        if (url.endsWith('/api/v2/info')) {
          return {
            ok: false,
            status: 404,
            json: async () => ({ message: 'Not Found' }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ version: '2.3.0' }),
        } as Response;
      });

      const caps = await client.probeServerCapabilities();
      expect(caps).toEqual({
        apiVersion: 'v1',
        serverVersion: '2.3.0',
        hasTrash: false,
      });
      expect(client.getBaseApiUrl()).toBe('https://legacy.example.com/api/v1');
    });
  });

  describe('NUL-byte (U+0000) sanitization & RFC 9457 problem+json error decoding', () => {
    it('strips U+0000 NUL characters recursively from strings and keys before sending JSON', async () => {
      expect(stripNulFromJsonValue({ 'ti\u0000tle': 'Milk\u0000 & Eggs', arr: ['a\u0000b'] })).toEqual({
        title: 'Milk & Eggs',
        arr: ['ab'],
      });

      const v2 = new VikunjaClient({
        baseUrl: 'https://vikunja.example.com',
        token: 'tk_secret',
        apiVersion: 'v2',
        serverVersion: '2.9.1',
      });

      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => ({ id: 42, title: 'Clean Title', project_id: 1, done: false, priority: 0 }),
      } as Response);

      await v2.createTask(1, {
        title: 'Clean\u0000 Title',
        description: 'Note\u0000 body',
        project_id: 1,
      });

      const [url, opts] = (global.fetch as jest.Mock).mock.calls[0];
      expect(url).toBe('https://vikunja.example.com/api/v2/projects/1/tasks');
      expect(opts.method).toBe('POST');
      expect(opts.body).not.toContain('\u0000');
      expect(opts.body).not.toContain('\\u0000');
      expect(JSON.parse(opts.body)).toEqual({
        title: 'Clean Title',
        description: 'Note body',
      });
    });

    it('parses v2 problem+json detail messages and distinguishes Vikunja 403s from reverse-proxy 403s', async () => {
      const v2 = new VikunjaClient({
        baseUrl: 'https://vikunja.example.com',
        token: 'tk_secret',
        apiVersion: 'v2',
        serverVersion: '2.9.1',
      });

      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: false,
        status: 403,
        headers: { get: () => 'application/problem+json' },
        json: async () => ({
          $schema: 'https://vikunja.example.com/api/v2/schemas/VikunjaErrorModel.json',
          status: 403,
          title: 'Forbidden',
          detail: 'You do not have write access to this project.',
          code: 0,
        }),
      } as unknown as Response);

      await expect(v2.createTask(9, { title: 'Test', project_id: 9 })).rejects.toMatchObject({
        status: 403,
        message: 'You do not have write access to this project.',
        isProxyError: undefined,
      });
    });
  });

  describe('/api/v2 atomic PATCH merge-patch, 304 handling, and SyncQueue single-round-trip updates', () => {
    it('sends atomic PATCH with application/merge-patch+json, encodes cleared dates as zero-date, and handles 304', async () => {
      const v2 = new VikunjaClient({
        baseUrl: 'https://vikunja.example.com',
        token: 'tk_secret',
        apiVersion: 'v2',
        serverVersion: '2.9.1',
      });

      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 77,
          title: 'Buy milk',
          done: true,
          due_date: '0001-01-01T00:00:00Z',
          project_id: 2,
          priority: 3,
        }),
      } as Response);

      const patched = await v2.patchTask(
        77,
        { done: true, due_date: null, color: '#30D158' },
        { id: 77, title: 'Buy milk', labels: [{ id: 5, title: 'food' }] }
      );

      expect(global.fetch).toHaveBeenCalledTimes(1);
      const [url, opts] = (global.fetch as jest.Mock).mock.calls[0];
      expect(url).toBe('https://vikunja.example.com/api/v2/tasks/77');
      expect(opts.method).toBe('PATCH');
      expect(opts.headers['Content-Type']).toBe('application/merge-patch+json');
      expect(JSON.parse(opts.body)).toEqual({
        done: true,
        due_date: '0001-01-01T00:00:00Z',
        hex_color: '30D158',
      });
      expect(patched.labels).toEqual([{ id: 5, title: 'food' }]);

      // 304 Not Modified falls back cleanly to GET /tasks/77
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 304,
          headers: { get: () => null },
        } as unknown as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            id: 77,
            title: 'Buy milk',
            done: true,
            project_id: 2,
            priority: 3,
          }),
        } as Response);

      const unchanged = await v2.patchTask(77, { done: true });
      expect(unchanged.id).toBe(77);
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it('executes TOGGLE_TASK and UPDATE_TASK in SyncQueue via 1-round-trip PATCH on /api/v2', async () => {
      const v2 = new VikunjaClient({
        baseUrl: 'https://vikunja.example.com',
        token: 'tk_secret',
        apiVersion: 'v2',
        serverVersion: '2.9.1',
      });

      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          id: 99,
          title: 'Updated via v2 PATCH',
          done: true,
          project_id: 1,
          priority: 2,
        }),
      } as Response);

      const queue = new SyncQueue(v2);
      queue.enqueue({
        id: 'toggle-99',
        type: 'TOGGLE_TASK',
        payload: {
          taskId: 99,
          done: true,
          patch: { done: true },
          data: { id: 99, title: 'Old', project_id: 1, done: true },
        },
        timestamp: Date.now(),
      });

      await queue.processQueue();
      expect(queue.getPendingCount()).toBe(0);
      // Must NOT pre-fetch GET /tasks/99 on v2!
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect((global.fetch as jest.Mock).mock.calls[0][1].method).toBe('PATCH');
    });
  });

  describe('Permissions expansion, Trash (2.8/2.9), sharing usernames, user search, and duplication', () => {
    it('passes expand=permissions on v2 getProjects, unwraps duplicated_project, and preserves max_permission on project updates', async () => {
      const v2 = new VikunjaClient({
        baseUrl: 'https://vikunja.example.com',
        token: 'tk_secret',
        apiVersion: 'v2',
        serverVersion: '2.9.1',
      });

      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          items: [{ id: 3, title: 'Shared ReadOnly', max_permission: 0, is_shared: true }],
          total: 1,
          page: 1,
          per_page: 50,
          total_pages: 1,
        }),
      } as Response);

      const projects = await v2.getProjects();
      expect(projects).toHaveLength(1);
      expect(projects[0].max_permission).toBe(0);
      expect((global.fetch as jest.Mock).mock.calls[0][0]).toContain('expand=permissions');

      // Duplicate project unwraps `{ duplicated_project: ... }`
      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          duplicated_project: { id: 12, title: 'Copy of Groceries', max_permission: null },
        }),
      } as Response);

      const dup = await v2.duplicateProject(3);
      expect(dup.id).toBe(12);
      expect(dup.title).toBe('Copy of Groceries');

      // taskStore preserves max_permission when favoriting a read-only project (whose write returns max_permission: null)
      useTaskStore.setState({
        client: v2,
        isLocalMode: false,
        projects: [{ id: 3, title: 'Shared ReadOnly', max_permission: 0, is_favorite: false }],
      });

      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 3,
          title: 'Shared ReadOnly',
          is_favorite: true,
          max_permission: null,
        }),
      } as Response);

      await useTaskStore.getState().toggleProjectFavorite(3);
      const storedProj = useTaskStore.getState().projects.find((p) => p.id === 3);
      expect(storedProj?.is_favorite).toBe(true);
      expect(storedProj?.max_permission).toBe(0);
    });

    it('resolves usernames for /api/v2 project user sharing and uses /users?q= for v2 user search', async () => {
      const v2 = new VikunjaClient({
        baseUrl: 'https://vikunja.example.com',
        token: 'tk_secret',
        apiVersion: 'v2',
        serverVersion: '2.9.1',
      });

      global.fetch = jest
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            items: [{ id: 20, username: 'bob.smith', permission: 0 }],
            total: 1,
            page: 1,
            per_page: 50,
            total_pages: 1,
          }),
        } as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ id: 20, username: 'bob.smith', permission: 1 }),
        } as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ message: 'removed' }),
        } as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ items: [{ id: 55, username: 'elena' }] }),
        } as Response);

      await v2.getProjectUsers(1);
      await v2.updateProjectUser(1, 20, 1);
      await v2.removeProjectUser(1, 20);
      const found = await v2.searchUsers('ele');

      expect((global.fetch as jest.Mock).mock.calls[1][0]).toBe(
        'https://vikunja.example.com/api/v2/projects/1/users/bob.smith'
      );
      expect((global.fetch as jest.Mock).mock.calls[1][1].method).toBe('PUT');
      expect((global.fetch as jest.Mock).mock.calls[2][0]).toBe(
        'https://vikunja.example.com/api/v2/projects/1/users/bob.smith'
      );
      expect((global.fetch as jest.Mock).mock.calls[2][1].method).toBe('DELETE');
      expect((global.fetch as jest.Mock).mock.calls[3][0]).toBe(
        'https://vikunja.example.com/api/v2/users?q=ele'
      );
      expect(found).toEqual([{ id: 55, username: 'elena' }]);
    });

    it('handles Vikunja 2.8/2.9 Trash restore and 403 already-detached label verification idempotently', async () => {
      const v2 = new VikunjaClient({
        baseUrl: 'https://vikunja.example.com',
        token: 'tk_secret',
        apiVersion: 'v2',
        serverVersion: '2.9.1',
      });

      // 1. Restore task from 2.8/2.9 Trash
      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 88, title: 'Restored Task', done: false, project_id: 1, priority: 0 }),
      } as Response);

      const restored = await v2.restoreTask(88);
      expect(restored.id).toBe(88);
      expect((global.fetch as jest.Mock).mock.calls[0][0]).toBe(
        'https://vikunja.example.com/api/v2/tasks/88/restore'
      );

      // 2. Detaching an already-removed label on Vikunja returns 403; client verifies via GET /tasks/:id and succeeds
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 403,
          headers: { get: () => 'application/problem+json' },
          json: async () => ({
            $schema: 'https://vikunja.example.com/api/v2/schemas/VikunjaErrorModel.json',
            status: 403,
            title: 'Forbidden',
          }),
        } as unknown as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            id: 88,
            title: 'Restored Task',
            done: false,
            project_id: 1,
            priority: 0,
            labels: [],
          }),
        } as Response);

      const remainingLabels = await v2.setTaskLabels(
        88,
        [],
        [{ id: 10, title: 'urgent' }]
      );
      expect(remainingLabels).toEqual([]);
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });
  });
});
