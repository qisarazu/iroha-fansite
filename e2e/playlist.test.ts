import { expect, test } from '@playwright/test';

test('未ログインのプレイリストを作成し、再読み込み後も表示できる', async ({ page }) => {
  await page.goto('/playlists');
  await page.getByRole('button', { name: 'プレイリスト作成' }).click();
  await page.getByPlaceholder('タイトル').fill('テスト用プレイリスト');
  await page.getByRole('button', { name: '作成', exact: true }).click();
  await expect(page.getByText('テスト用プレイリスト')).toBeVisible();

  await page.reload();
  await expect(page.getByText('テスト用プレイリスト')).toBeVisible();
});
