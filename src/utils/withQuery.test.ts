import { describe, expect, test } from 'vitest';

import { withQuery } from './withQuery';

describe('一覧 API のクエリ文字列', () => {
  test('指定がない場合はクエリを付けない', () => {
    expect(withQuery('/api/songs')).toBe('/api/songs');
    expect(withQuery('/api/videos', { orderBy: undefined, orderDirection: null })).toBe('/api/videos');
  });

  test('並び順と空文字を保持し特殊文字をエンコードする', () => {
    const result = withQuery('/api/songs', { orderBy: 'a & b', orderDirection: '', ignored: undefined });
    expect(result).toBe('/api/songs?orderBy=a+%26+b&orderDirection=');
  });
});
