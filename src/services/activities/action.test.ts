import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { createActivityAction } from './action';

const { getUser, from, upload, sharp, resize, toFormat, toBuffer, createActivity } = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  upload: vi.fn(),
  sharp: vi.fn(),
  resize: vi.fn(),
  toFormat: vi.fn(),
  toBuffer: vi.fn(),
  createActivity: vi.fn(),
}));

vi.mock('@supabase/auth-helpers-nextjs', () => ({
  createServerActionClient: () => ({ auth: { getUser }, storage: { from } }),
}));
vi.mock('../session/cookieContext', () => ({ cookieContext: vi.fn().mockResolvedValue({}) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('sharp', () => ({ default: sharp }));
vi.mock('./server', () => ({ createActivity, deleteActivity: vi.fn() }));

function createForm() {
  const arrayBuffer = vi.fn().mockResolvedValue(new ArrayBuffer(1));
  const fields: [string, unknown][] = [
    ['status', 'ACTIVE'],
    ['type', 'EVENT'],
    ['title', 'テストイベント'],
    ['thumbnail', { arrayBuffer }],
    ['detailURL', 'https://example.test/'],
    ['isShowTime', 'false'],
    ['startAt', '2024-01-01T00:00:00.000Z'],
    ['endAt', ''],
    ['endNote', ''],
  ];
  return { form: { entries: () => fields[Symbol.iterator]() } as unknown as FormData, arrayBuffer };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('ADMIN_UUID', 'admin-id');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://supabase.example.test');
  from.mockReturnValue({ upload });
  upload.mockResolvedValue({ data: { path: 'test.webp' }, error: null });
  sharp.mockReturnValue({ resize });
  resize.mockReturnValue({ toFormat });
  toFormat.mockReturnValue({ toBuffer });
  toBuffer.mockResolvedValue(Buffer.from('test'));
});

afterEach(() => vi.unstubAllEnvs());

test.each([
  ['未ログイン', null, null],
  ['一般ユーザー', { id: 'other-id' }, null],
  ['認証エラー', { id: 'admin-id' }, new Error('Authentication failed')],
])('%s は画像の処理前に Activity 作成を拒否する', async (_, user, error) => {
  getUser.mockResolvedValue({ data: { user }, error });
  const { form, arrayBuffer } = createForm();

  await expect(createActivityAction({ message: null }, form)).rejects.toThrow('Unauthorized');
  expect(arrayBuffer).not.toHaveBeenCalled();
  expect(sharp).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
  expect(upload).not.toHaveBeenCalled();
  expect(createActivity).not.toHaveBeenCalled();
});

test('管理者 ID が未設定の場合は画像の処理前に Activity 作成を拒否する', async () => {
  vi.stubEnv('ADMIN_UUID', '');
  getUser.mockResolvedValue({ data: { user: { id: 'admin-id' } }, error: null });
  const { form, arrayBuffer } = createForm();

  await expect(createActivityAction({ message: null }, form)).rejects.toThrow('Unauthorized');
  expect(arrayBuffer).not.toHaveBeenCalled();
  expect(sharp).not.toHaveBeenCalled();
  expect(upload).not.toHaveBeenCalled();
  expect(createActivity).not.toHaveBeenCalled();
});

test('管理者は画像を処理し Activity を作成できる', async () => {
  getUser.mockResolvedValue({ data: { user: { id: 'admin-id' } }, error: null });
  const { form, arrayBuffer } = createForm();

  await expect(createActivityAction({ message: null }, form)).resolves.toEqual({ errors: {}, message: null });
  expect(arrayBuffer).toHaveBeenCalledOnce();
  expect(sharp).toHaveBeenCalledOnce();
  expect(upload).toHaveBeenCalledOnce();
  expect(createActivity).toHaveBeenCalledOnce();
});
