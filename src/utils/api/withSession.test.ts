import type { NextApiRequest, NextApiResponse } from 'next';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { withSession } from './withSession';

const { getUser, getSession } = vi.hoisted(() => ({ getUser: vi.fn(), getSession: vi.fn() }));

vi.mock('@supabase/auth-helpers-nextjs', () => ({
  createPagesServerClient: () => ({ auth: { getUser, getSession } }),
}));

describe('セッション検証付き API', () => {
  const req = {} as NextApiRequest;
  const res = {} as NextApiResponse;
  const handler = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('認証サービスでユーザーを確認できなければ処理を実行しない', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: new Error('Authentication failed') });

    await expect(withSession(handler, req, res)).rejects.toMatchObject({ statusCode: 401 });
    expect(handler).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  test('後続処理には認証サービスが確認したユーザーを渡す', async () => {
    const verifiedUser = { id: 'verified-user' };
    getUser.mockResolvedValue({ data: { user: verifiedUser }, error: null });
    getSession.mockResolvedValue({ data: { session: { user: { id: 'unverified-user' } } }, error: null });

    await withSession(handler, req, res);

    expect(handler).toHaveBeenCalledWith(req, res, { user: verifiedUser });
  });
});
