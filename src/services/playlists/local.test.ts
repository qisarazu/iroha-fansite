import { beforeEach, describe, expect, test, vi } from 'vitest';

import { createClient } from './local';

vi.mock('@supabase/auth-helpers-nextjs', () => ({
  createPagesBrowserClient: () => ({
    auth: {
      onAuthStateChange: vi.fn(),
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
    },
  }),
}));

describe('未ログイン時のプレイリスト', () => {
  beforeEach(() => localStorage.clear());

  test('作成したプレイリストは再読み込み後も取得できる', async () => {
    const client = createClient();
    await client('/api/playlists', 'post', { title: 'テスト用リスト', description: '説明' });

    const reloadedClient = createClient();
    const result = await reloadedClient<{
      data: { id: string; title: string; description: string; items: unknown[] }[];
    }>('/api/playlists');
    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({ title: 'テスト用リスト', description: '説明', items: [] });
    expect(result.data[0].id).toBeTruthy();
  });

  test('存在しないプレイリストの取得は 404 になる', async () => {
    const client = createClient();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(client('/api/playlists/missing')).rejects.toMatchObject({ statusCode: 404 });
    } finally {
      log.mockRestore();
    }
  });
});
