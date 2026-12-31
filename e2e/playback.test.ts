import { expect, type Page, test } from '@playwright/test';

import { mockThumbnailImages } from './fixtures/images';
import { createSingingStream } from './fixtures/singing-stream';

const streams = ['first', 'second', 'third'].map((position, index) =>
  createSingingStream({
    id: `id-${position}`,
    start: 10 + index * 10,
    end: 90 + index * 10,
    songId: `song-${position}`,
    videoId: `video-${position}`,
    song: { title: `テスト曲${index + 1}` },
    video: { videoId: `video-${position}` },
  }),
);

async function playerCalls(page: Page) {
  return page.evaluate(() => (window as any).__playerCalls as { method: string; args: unknown[] }[]);
}

async function emitState(page: Page, state: number) {
  await page.evaluate((value) => (window as any).__emitPlayerState(value), state);
}

test.beforeEach(async ({ page }) => {
  await mockThumbnailImages(
    page,
    streams.map((stream) => stream.video.videoId),
  );
  await page.route('**/api/singing-streams**', (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/singing-streams') {
      return route.fulfill({ json: { data: streams, nextCursor: null, hasNext: false } });
    }
    const item = streams.find((stream) => pathname === `/api/singing-streams/${stream.id}`);
    return route.fulfill(item ? { json: { data: item } } : { status: 404, json: { error: 'Not found' } });
  });
  await page.route('https://www.youtube.com/iframe_api', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
        window.__playerCalls = [];
        window.YT = { Player: class {
          constructor(element, options) {
            this.options = options;
            this.time = 10;
            window.__playerCalls.push({ method: 'constructor', args: [options] });
            window.__emitPlayerState = (data) => options.events.onStateChange({ target: this, data });
            window.__setPlayerTime = (time) => { this.time = time; };
            const frame = document.createElement('iframe');
            frame.title = 'テスト動画';
            frame.srcdoc = '<body></body>';
            element.appendChild(frame);
            setTimeout(() => options.events.onReady({ target: this }), 0);
          }
          record(method, ...args) { window.__playerCalls.push({ method, args }); }
          cueVideoById(...args) { this.time = args[0].startSeconds; this.record('cueVideoById', ...args); }
          loadVideoById(...args) { this.time = args[0].startSeconds; this.record('loadVideoById', ...args); }
          playVideo() { this.record('playVideo'); }
          pauseVideo() { this.record('pauseVideo'); }
          seekTo(...args) { this.record('seekTo', ...args); }
          mute() { this.record('mute'); }
          unMute() { this.record('unMute'); }
          setVolume(...args) { this.record('setVolume', ...args); }
          getCurrentTime() { return this.time; }
          destroy() { this.record('destroy'); }
        } };
        window.onYouTubeIframeAPIReady?.();`,
    }),
  );
});

test('各曲のプレイヤーに固定サムネイルが表示される', async ({ page }) => {
  for (const stream of streams) {
    await page.goto(`/singing-streams/watch?v=${stream.id}`);
    const thumbnail = page.locator(`img[src*="${stream.video.videoId}"]:visible`).first();
    await expect(thumbnail).toBeVisible();
    await expect.poll(() => thumbnail.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  }
});

test('動画の ID と開始・終了位置を指定して読み込み、再生と停止を指示する', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('playedVideos', JSON.stringify({ 'video-first': 4102444800000 })),
  );
  await page.goto('/singing-streams/watch?v=id-first');
  await expect
    .poll(() => playerCalls(page))
    .toContainEqual({
      method: 'loadVideoById',
      args: [{ videoId: 'video-first', startSeconds: 10, endSeconds: 90 }],
    });
  const calls = await playerCalls(page);
  expect(calls.find((call) => call.method === 'constructor')?.args[0]).toMatchObject({
    host: 'https://www.youtube-nocookie.com',
    playerVars: { controls: 0, autoplay: 0 },
  });
  await page.getByRole('button', { name: '再生', exact: true }).click();
  await expect.poll(() => playerCalls(page)).toContainEqual({ method: 'playVideo', args: [] });
  await emitState(page, 1);
  await page.getByRole('button', { name: '停止', exact: true }).click();
  await expect.poll(() => playerCalls(page)).toContainEqual({ method: 'pauseVideo', args: [] });
});

test('初めて再生する動画は自動再生せず開始位置と終了位置を準備する', async ({ page }) => {
  await page.goto('/singing-streams/watch?v=id-first');
  await expect
    .poll(() => playerCalls(page))
    .toContainEqual({
      method: 'cueVideoById',
      args: [{ videoId: 'video-first', startSeconds: 10, endSeconds: 90 }],
    });
  await expect(page.getByRole('button', { name: '再生', exact: true })).toBeVisible();
  const calls = await playerCalls(page);
  expect(calls.some(({ method }) => method === 'loadVideoById' || method === 'playVideo')).toBe(false);
});

test('再生中に前の曲ボタンを押すと指定された開始位置に戻る', async ({ page }) => {
  await page.goto('/singing-streams/watch?v=id-first');
  await expect
    .poll(() => playerCalls(page))
    .toContainEqual({
      method: 'cueVideoById',
      args: [{ videoId: 'video-first', startSeconds: 10, endSeconds: 90 }],
    });
  await page.evaluate(() => {
    (window as any).__setPlayerTime(17);
  });
  await emitState(page, 1);
  await expect(page.getByRole('button', { name: '前の曲', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '前の曲', exact: true }).click();
  await expect.poll(() => playerCalls(page)).toContainEqual({ method: 'seekTo', args: [10] });
});

test('リピートボタンで一覧・曲・解除を切り替えられる', async ({ page }) => {
  await page.goto('/singing-streams/watch?v=id-first');
  await expect
    .poll(() => playerCalls(page))
    .toContainEqual({
      method: 'cueVideoById',
      args: [{ videoId: 'video-first', startSeconds: 10, endSeconds: 90 }],
    });
  await page.getByRole('button', { name: 'リピートを解除' }).click();
  await expect(page.getByRole('button', { name: 'プレイリストをリピート' })).toBeVisible();
  await page.getByRole('button', { name: 'プレイリストをリピート' }).click();
  await expect(page.getByRole('button', { name: '曲をリピート' })).toBeVisible();
  await page.getByRole('button', { name: '曲をリピート' }).click();
  await expect(page.getByRole('button', { name: 'リピートを解除' })).toBeVisible();
});

test('再生済みの曲が終了すると次の曲へ移動する', async ({ page }) => {
  await page.goto('/singing-streams/watch?v=id-first');
  await expect
    .poll(() => playerCalls(page))
    .toContainEqual({
      method: 'cueVideoById',
      args: [{ videoId: 'video-first', startSeconds: 10, endSeconds: 90 }],
    });
  await expect(page.getByRole('button', { name: '次の曲', exact: true })).toBeEnabled();
  await emitState(page, 1);
  await emitState(page, 0);
  await expect(page).toHaveURL(/v=id-second/);
  await expect
    .poll(() => playerCalls(page))
    .toContainEqual({
      method: 'cueVideoById',
      args: [{ videoId: 'video-second', startSeconds: 20, endSeconds: 100 }],
    });
});

test('リピートが無効なとき最後の曲で次曲への移動を止める', async ({ page }) => {
  await page.goto('/singing-streams/watch?v=id-third');
  await expect
    .poll(() => playerCalls(page))
    .toContainEqual({
      method: 'cueVideoById',
      args: [{ videoId: 'video-third', startSeconds: 30, endSeconds: 110 }],
    });
  await expect(page.getByRole('button', { name: '次の曲', exact: true })).toBeDisabled();
  const canFocus = await page.getByRole('button', { name: '次の曲', exact: true }).evaluate((button) => {
    (button as HTMLButtonElement).focus();
    return document.activeElement === button;
  });
  expect(canFocus).toBe(false);
  await emitState(page, 1);
  await expect(page.getByRole('button', { name: '停止', exact: true })).toBeVisible();
  await emitState(page, 0);
  await expect(page.getByRole('button', { name: '再生', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/v=id-third/);
});

test('曲のリピート中は終了時に開始位置へ戻る', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('repeatType', JSON.stringify('repeatOne')));
  await page.goto('/singing-streams/watch?v=id-first');
  await expect
    .poll(() => playerCalls(page))
    .toContainEqual({
      method: 'cueVideoById',
      args: [{ videoId: 'video-first', startSeconds: 10, endSeconds: 90 }],
    });
  await emitState(page, 1);
  await emitState(page, 0);
  await expect.poll(() => playerCalls(page)).toContainEqual({ method: 'seekTo', args: [10] });
  await expect(page).toHaveURL(/v=id-first/);
});

test('一覧リピート中は最後の曲の終了後に先頭へ戻る', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('repeatType', JSON.stringify('repeat')));
  await page.goto('/singing-streams/watch?v=id-third');
  await expect
    .poll(() => playerCalls(page))
    .toContainEqual({
      method: 'cueVideoById',
      args: [{ videoId: 'video-third', startSeconds: 30, endSeconds: 110 }],
    });
  await expect(page.getByRole('button', { name: '次の曲', exact: true })).toBeEnabled();
  await emitState(page, 1);
  await emitState(page, 0);
  await expect(page).toHaveURL(/v=id-first/);
});

test('シャッフル時も現在の曲を先頭に残し、全曲を重複なく表示する', async ({ page }) => {
  await page.addInitScript(() => {
    Math.random = () => 0.999;
  });
  await page.goto('/singing-streams/watch?v=id-second&shuffle=1');
  const list = page.locator('ul').filter({ has: page.getByRole('heading', { name: 'テスト曲2' }) });
  await expect(list.getByRole('heading')).toHaveCount(3);
  await expect(list.getByRole('heading')).toHaveText(['テスト曲2', 'テスト曲3', 'テスト曲1']);
  const titles = await list.getByRole('heading').allTextContents();
  expect(titles[0]).toBe('テスト曲2');
  expect(titles.slice().sort()).toEqual(['テスト曲1', 'テスト曲2', 'テスト曲3']);
});

test('シャッフルボタンで現在の曲を維持したまま残りの曲を並び替える', async ({ page }) => {
  await page.addInitScript(() => {
    Math.random = () => 0.999;
  });
  await page.goto('/singing-streams/watch?v=id-second');
  const list = page.locator('ul').filter({ has: page.getByRole('heading', { name: 'テスト曲2' }) });
  await expect(list.getByRole('heading')).toHaveText(['テスト曲1', 'テスト曲2', 'テスト曲3']);
  await page.locator('button[class*="shuffle"]').click();
  await expect(list.getByRole('heading')).toHaveText(['テスト曲2', 'テスト曲3', 'テスト曲1']);
  const titles = await list.getByRole('heading').allTextContents();
  expect(titles.slice().sort()).toEqual(['テスト曲1', 'テスト曲2', 'テスト曲3']);
});

test('プレイリストの曲順で連続再生し、最後の曲から先頭へリピートする', async ({ page }) => {
  await page.route('**/api/singing-streams**', (route) => {
    if (new URL(route.request().url()).pathname === '/api/singing-streams') {
      return route.fulfill({ json: { data: [streams[2], streams[1], streams[0]], nextCursor: null, hasNext: false } });
    }
    return route.fallback();
  });
  await page.addInitScript(() => {
    localStorage.setItem('repeatType', JSON.stringify('repeat'));
    localStorage.setItem(
      'playlists',
      JSON.stringify([
        {
          id: 'test-list',
          title: 'テスト用リスト',
          description: '',
          ownerId: '',
          createdAt: '2024-01-01T00:00:00.000Z',
          updatedAt: '2024-01-01T00:00:00.000Z',
          items: [
            { id: 'item-third', musicId: 'id-third', position: 1 },
            { id: 'item-first', musicId: 'id-first', position: 0 },
          ],
          thumbnailURLs: [],
        },
      ]),
    );
  });
  await page.goto('/singing-streams/watch?v=id-first&playlist=test-list');
  const list = page.locator('ul').filter({ has: page.getByRole('heading', { name: 'テスト曲1' }) });
  await expect(list.getByRole('heading')).toHaveText(['テスト曲1', 'テスト曲3']);
  await expect
    .poll(() => playerCalls(page))
    .toContainEqual({
      method: 'cueVideoById',
      args: [{ videoId: 'video-first', startSeconds: 10, endSeconds: 90 }],
    });
  await emitState(page, 1);
  await emitState(page, 0);
  await expect(page).toHaveURL(/v=id-third.*playlist=test-list/);
  await expect
    .poll(() => playerCalls(page))
    .toContainEqual({
      method: 'cueVideoById',
      args: [{ videoId: 'video-third', startSeconds: 30, endSeconds: 110 }],
    });
  await emitState(page, 1);
  await emitState(page, 0);
  await expect(page).toHaveURL(/v=id-first.*playlist=test-list/);
});
