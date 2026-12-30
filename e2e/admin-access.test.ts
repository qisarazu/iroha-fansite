import { expect, test } from '@playwright/test';

test('未ログインでは管理ページに入れない', async ({ page }) => {
  await page.goto('/admin/songs');
  await expect(page).toHaveURL(/\/$/);
});
