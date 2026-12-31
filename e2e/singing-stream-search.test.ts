import { expect, test } from '@playwright/test';

import { mockThumbnailImages, thumbnailUrl } from './fixtures/images';

const stream = {
  id: 'test-stream',
  start: 10,
  end: 90,
  songId: 'test-song',
  videoId: 'test-video',
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-01T00:00:00.000Z',
  song: {
    id: 'test-song',
    title: 'テストの歌',
    artist: 'テスト歌手',
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
  },
  video: {
    id: 'test-video',
    videoId: 'test-video-id',
    title: 'テスト配信',
    duration: 120,
    thumbnailDefaultUrl: thumbnailUrl,
    thumbnailMediumUrl: thumbnailUrl,
    thumbnailHighUrl: thumbnailUrl,
    publishedAt: '2024-01-01T00:00:00.000Z',
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
  },
};

test.beforeEach(async ({ page }) => {
  await page.route('https://www.youtube.com/iframe_api', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: '' }),
  );
});

test('歌を検索し、結果から再生ページに移動できる', async ({ page }) => {
  await mockThumbnailImages(page, 'test-video-id');
  await page.route('**/api/singing-streams**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/singing-streams/test-stream') {
      await route.fulfill({ json: { data: stream } });
      return;
    }
    const keyword = url.searchParams.get('keyword');
    await route.fulfill({
      json: { data: !keyword || keyword === 'テストの歌' ? [stream] : [], nextCursor: null, hasNext: false },
    });
  });

  await page.goto('/singing-streams');
  await page.getByPlaceholder('曲名').fill('テストの歌');
  await page.getByRole('button', { name: '検索' }).click();
  await expect(page).toHaveURL(/keyword=/);
  await expect(page.getByRole('heading', { name: 'テストの歌' })).toBeVisible();
  await page.getByRole('link', { name: /テストの歌/ }).click();
  await expect(page).toHaveURL(/\/singing-streams\/watch\?v=test-stream/, { timeout: 20000 });
});

test('検索結果がない場合は空の結果を表示し、リセットすると一覧に戻る', async ({ page }) => {
  await mockThumbnailImages(page, 'test-video-id');
  await page.route('**/api/singing-streams**', async (route) => {
    const keyword = new URL(route.request().url()).searchParams.get('keyword');
    await route.fulfill({ json: { data: keyword ? [] : [stream], nextCursor: null, hasNext: false } });
  });
  await page.goto('/singing-streams');
  await expect(page.getByRole('heading', { name: 'テストの歌' })).toBeVisible();
  await page.getByPlaceholder('曲名').fill('存在しない曲');
  await page.getByRole('button', { name: '検索' }).click();
  await expect(page.getByText('検索結果はありません')).toBeVisible();
  await expect(page).toHaveURL(/keyword=/);
  await page.getByRole('button', { name: 'フォームリセット' }).click();
  await expect(page.getByRole('heading', { name: 'テストの歌' })).toBeVisible();
  await expect(page).not.toHaveURL(/keyword=/);
});
