import { beforeEach, describe, expect, test, vi } from 'vitest';

import { apiClient } from '../apiClient';
import { createClient } from './local';

vi.mock('../apiClient', () => ({ apiClient: vi.fn() }));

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

  test('曲の追加、並び替え、削除が再読み込み後も保持される', async () => {
    const client = createClient();
    const created = await client<{ data: { id: string }[] }>('/api/playlists', 'post', { title: 'テスト', description: '' });
    const id = created.data[0].id;
    vi.mocked(apiClient).mockImplementation(async (url) => {
      const musicId = String(url).split('/').pop();
      return { data: { id: musicId, video: { thumbnailMediumUrl: `https://images.test/${musicId}.png` } } } as never;
    });
    await client(`/api/playlists/${id}/items`, 'post', { musicId: 'first' });
    await client(`/api/playlists/${id}/items`, 'post', { musicId: 'second' });
    type List = { data: { items: { id: string; musicId: string; position: number }[] } };
    const before = await client<List>(`/api/playlists/${id}`);
    expect(before.data.items.map((item) => item.musicId)).toEqual(['first', 'second']);
    await client(`/api/playlists/${id}/items`, 'put', { sortedIds: before.data.items.map((item) => item.id).reverse() });
    const sorted = await createClient()<List>(`/api/playlists/${id}`);
    expect(sorted.data.items.map((item) => item.musicId)).toEqual(['second', 'first']);
    await client(`/api/playlists/${id}/items/${sorted.data.items[0].id}`, 'delete');
    const remaining = await createClient()<List>(`/api/playlists/${id}`);
    expect(remaining.data.items.map((item) => [item.musicId, item.position])).toEqual([['first', 1]]);
  });
});
