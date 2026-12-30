import { expect, type Page, test } from '@playwright/test';

import { mockThumbnailImages, thumbnailUrl } from './fixtures/images';
const timestamp = '2024-01-01T00:00:00.000Z';
const streams = [
  {
    id: 'visual-song-1',
    title: 'テストの歌',
    artist: 'テスト歌手',
    videoId: 'visual-video-1',
    videoTitle: 'テスト配信',
  },
  {
    id: 'visual-song-2',
    title: 'もうひとつの歌',
    artist: 'テスト歌手',
    videoId: 'visual-video-2',
    videoTitle: 'サンプル配信',
  },
].map((item, index) => ({
  id: item.id,
  start: 10,
  end: 100,
  songId: `song-${index}`,
  videoId: item.videoId,
  createdAt: timestamp,
  updatedAt: timestamp,
  song: { id: `song-${index}`, title: item.title, artist: item.artist, createdAt: timestamp, updatedAt: timestamp },
  video: {
    id: item.videoId,
    videoId: 'visual',
    title: item.videoTitle,
    duration: 300,
    thumbnailDefaultUrl: thumbnailUrl,
    thumbnailMediumUrl: thumbnailUrl,
    thumbnailHighUrl: thumbnailUrl,
    publishedAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
  },
}));

async function waitForVisibleImages(page: Page) {
  await expect
    .poll(() =>
      page.locator('img').evaluateAll((images) =>
        images.every((image) => {
          const rect = image.getBoundingClientRect();
          const inViewport = rect.width > 0 && rect.height > 0 && rect.top < innerHeight && rect.bottom > 0;
          return !inViewport || (image.complete && image.naturalWidth > 0);
        }),
      ),
    )
    .toBe(true);
}

test.use({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });

test.beforeEach(async ({ page }) => {
  // Keep the fallback fonts consistent with the stored screenshots.
  await page.route('https://fonts.googleapis.com/**', (route) => route.abort());
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort());
  await page.clock.setFixedTime(new Date('2024-02-01T00:00:00.000Z'));
  await page.route('**/api/activities*', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: 'visual-activity',
            status: 'ACTIVE',
            type: 'EVENT',
            title: 'テストイベント',
            thumbnailURL: thumbnailUrl,
            detailURL: 'https://example.test/',
            isShowTime: false,
            startAt: timestamp,
            endAt: null,
            endNote: null,
            createdAt: timestamp,
            updatedAt: timestamp,
          },
        ],
      },
    }),
  );
  await page.route('**/api/singing-streams**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/singing-streams') {
      const keyword = url.searchParams.get('keyword');
      const data = keyword ? streams.filter((item) => item.song.title.includes(keyword)) : streams;
      return route.fulfill({ json: { data, nextCursor: null, hasNext: false } });
    }
    const stream = streams.find((item) => url.pathname === `/api/singing-streams/${item.id}`);
    return route.fulfill(stream ? { json: { data: stream } } : { status: 404, json: { error: 'Not found' } });
  });
  await mockThumbnailImages(page, 'visual');
  await page.route('https://www.youtube.com/iframe_api', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.YT = { Player: class {
      constructor(element, options) {
        const frame = document.createElement('iframe');
        frame.title = 'テスト動画';
        frame.srcdoc = '<body style=\"margin:0;background:#263a33\"></body>';
        element.appendChild(frame);
        setTimeout(() => options.events.onReady({ target: this }), 0);
      }
      destroy() {} cueVideoById() {} loadVideoById() {} mute() {} unMute() {} setVolume() {}
      getCurrentTime() { return 0; }
    } }; window.onYouTubeIframeAPIReady?.();`,
    }),
  );
});

test('トップページの表示が基準画像と一致する', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('テストイベント')).toBeVisible();
  await waitForVisibleImages(page);
  await expect(page).toHaveScreenshot('-1.png', { fullPage: true, scale: 'device' });
});

test('歌枠一覧の表示が基準画像と一致する', async ({ page }) => {
  await page.goto('/singing-streams');
  await expect(page.getByRole('heading', { name: 'テストの歌' })).toBeVisible();
  await waitForVisibleImages(page);
  await expect(page).toHaveScreenshot('-singing-streams-1.png', { scale: 'device' });
});

test('歌枠再生ページの表示が基準画像と一致する', async ({ page }) => {
  await page.goto('/singing-streams');
  await page.getByPlaceholder('曲名').fill('テストの歌');
  await page.getByRole('button', { name: '検索' }).click();
  await page.getByRole('link', { name: /テストの歌/ }).click();
  await expect(page).toHaveURL(/\/singing-streams\/watch\?v=visual-song-1/, { timeout: 20000 });
  await expect(page.locator('#singing-stream-player iframe')).toBeVisible();
  await waitForVisibleImages(page);
  await expect(page).toHaveScreenshot('-singing-streams-watch-1.png', { scale: 'device' });
});
