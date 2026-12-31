import { renderHook } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';

import { useGetSingingStreamApi } from './useGetSingingStreamApi';

const { useSWR } = vi.hoisted(() => ({ useSWR: vi.fn(() => ({ data: undefined, isLoading: false })) }));
vi.mock('swr/immutable', () => ({ default: useSWR }));

beforeEach(() => useSWR.mockClear());

test('歌枠 ID の特殊文字をパスの一部としてエンコードする', () => {
  renderHook(() => useGetSingingStreamApi('a/b ?'));
  expect(useSWR).toHaveBeenCalledWith('/api/singing-streams/a%2Fb%20%3F', expect.any(Function));
});

test('歌枠 ID がない場合は取得しない', () => {
  renderHook(() => useGetSingingStreamApi());
  expect(useSWR).toHaveBeenCalledWith(null, expect.any(Function));
});
