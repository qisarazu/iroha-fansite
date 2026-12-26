import type { NextApiRequest, NextApiResponse } from 'next';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import handler from '../../pages/api/singing-streams';

const { findMany, create, getUser } = vi.hoisted(() => ({
  findMany: vi.fn(),
  create: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock('../../lib/prisma', () => ({ prisma: { singingStream: { findMany, create } } }));
vi.mock('@supabase/auth-helpers-nextjs', () => ({
  createPagesServerClient: () => ({ auth: { getUser } }),
}));

describe('歌枠 API', () => {
  const status = vi.fn();
  const json = vi.fn();
  const res = { status, json } as unknown as NextApiResponse;

  beforeEach(() => {
    vi.clearAllMocks();
    status.mockReturnValue(res);
  });

  test('検索語とページ番号から結果と次のカーソルを返す', async () => {
    findMany.mockResolvedValue([{ id: 'first' }, { id: 'second' }]);
    const req = { method: 'GET', query: { keyword: '歌', limit: '2' } } as unknown as NextApiRequest;

    await handler(req, res);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { song: { title: { contains: '歌', mode: 'insensitive' } } },
        take: 2,
      }),
    );
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      data: [{ id: 'first' }, { id: 'second' }],
      nextCursor: 'second',
      hasNext: true,
    });
  });

  test('未ログインでの登録は拒否し、DB に書き込まない', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    const req = { method: 'POST', body: {} } as unknown as NextApiRequest;

    await handler(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(create).not.toHaveBeenCalled();
  });
});
