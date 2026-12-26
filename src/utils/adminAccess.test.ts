import type { GetServerSidePropsContext, NextApiHandler, NextApiRequest, NextApiResponse } from 'next';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { asAdminRequireApi } from './asAdminRequireApi';
import { asAdminRequirePage } from './asAdminRequirePage';

const { getSession, getUser } = vi.hoisted(() => ({ getSession: vi.fn(), getUser: vi.fn() }));

vi.mock('@supabase/auth-helpers-nextjs', () => ({
  createPagesServerClient: () => ({ auth: { getSession, getUser } }),
}));

describe('管理者アクセス', () => {
  const originalAdminId = process.env.ADMIN_UUID;
  const req = {} as NextApiRequest;
  const ctx = {} as GetServerSidePropsContext;
  const status = vi.fn();
  const json = vi.fn();
  const res = { status, json } as unknown as NextApiResponse;
  const handler = vi.fn() as NextApiHandler;

  beforeEach(() => {
    process.env.ADMIN_UUID = 'admin-id';
    vi.clearAllMocks();
    status.mockReturnValue(res);
  });

  afterEach(() => {
    if (originalAdminId === undefined) delete process.env.ADMIN_UUID;
    else process.env.ADMIN_UUID = originalAdminId;
  });

  test.each([
    ['未ログイン', null],
    ['一般ユーザー', { user: { id: 'other-id' } }],
  ])('%s は管理 API を実行できず 401 になる', async (_, session) => {
    getUser.mockResolvedValue({ data: { user: session?.user ?? null }, error: null });
    getSession.mockResolvedValue({ data: { session }, error: null });

    await asAdminRequireApi(handler, req, res);

    expect(handler).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith({ error: { statusCode: 401, message: 'Unauthorized' } });
  });

  test('認証サービスの検証に失敗した場合は管理 API を実行しない', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: new Error('Authentication failed') });

    await asAdminRequireApi(handler, req, res);

    expect(handler).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(401);
  });

  test('管理者 ID が未設定なら管理 API を実行しない', async () => {
    delete process.env.ADMIN_UUID;
    getUser.mockResolvedValue({ data: { user: { id: 'admin-id' } }, error: null });

    await asAdminRequireApi(handler, req, res);

    expect(handler).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(401);
  });

  test('管理者は管理 API を実行できる', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'admin-id' } }, error: null });

    await asAdminRequireApi(handler, req, res);

    expect(handler).toHaveBeenCalledWith(req, res);
    expect(status).not.toHaveBeenCalled();
  });

  test.each([
    ['未ログイン', null],
    ['一般ユーザー', { user: { id: 'other-id' } }],
  ])('%s は管理ページからリダイレクトされる', async (_, session) => {
    getUser.mockResolvedValue({ data: { user: session?.user ?? null }, error: null });
    getSession.mockResolvedValue({ data: { session }, error: null });

    await expect(asAdminRequirePage(ctx)).resolves.toEqual({
      redirect: { destination: '/', permanent: false },
    });
  });

  test('管理者には管理ページ用セッションを返す', async () => {
    const session = { user: { id: 'admin-id' } };
    getUser.mockResolvedValue({ data: { user: session?.user ?? null }, error: null });
    getSession.mockResolvedValue({ data: { session }, error: null });

    await expect(asAdminRequirePage(ctx)).resolves.toEqual({ props: { initialSession: session, user: session.user } });
  });
});
