import type { Page } from '@playwright/test';
import path from 'path';

export const thumbnailUrl = '/test-fixtures/thumbnail.svg';
const imagePath = path.join(__dirname, 'visual-thumbnail.svg');

// PlayerController derives a YouTube image URL from videoId. Intercept it as well
// as the local fixture path before Next.js image optimization can reach upstream.
export async function mockThumbnailImages(page: Page, videoIds: string | readonly string[]) {
  const ids = typeof videoIds === 'string' ? [videoIds] : videoIds;
  const isFixture = (source: string) => {
    if (source === thumbnailUrl) return true;
    try {
      const url = new URL(source);
      return url.hostname === 'i.ytimg.com' && ids.some((id) => url.pathname.startsWith(`/vi/${id}/`));
    } catch {
      return false;
    }
  };
  const fulfill = { path: imagePath, contentType: 'image/svg+xml' };

  // Fail closed if an unexpected YouTube thumbnail would reach the optimizer.
  await page.route('https://i.ytimg.com/**', (route) =>
    isFixture(route.request().url()) ? route.fulfill(fulfill) : route.abort(),
  );
  await page.route('**/_next/image?**', (route) => {
    const source = new URL(route.request().url()).searchParams.get('url');
    if (source && isFixture(source)) return route.fulfill(fulfill);
    if (source?.startsWith('https://i.ytimg.com/')) return route.abort();
    return route.continue();
  });
  await page.route('**/test-fixtures/thumbnail.svg', (route) => route.fulfill(fulfill));
}
