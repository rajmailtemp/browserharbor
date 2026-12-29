import path from 'node:path';
import { AndroidProvider } from '../../src/server/providers/android/index.ts';
import { SKIP } from '../androidSuite.ts';
import { startHub, TEST_ANDROID } from '../helpers.ts';
import { expect, liveView, pictureShown, test } from './fixtures.ts';

/** The colour in the middle of the lower half, where the demo app shows its background. */
const background = (page: Parameters<typeof liveView>[0]) => liveView(page).evaluate((canvas: HTMLCanvasElement) => [...canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height * 0.7, 1, 1).data].slice(0, 3));

// Chromium as Playwright builds it has no H.264, so this test uses the Chrome that is installed.
test.use({ channel: 'chrome' });

test('a tester installs and uses an app on the virtual phone', async ({ page }, info) => {
  test.skip(!!SKIP, String(SKIP));
  test.setTimeout(150_000);
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const hub = await startHub([new AndroidProvider({ androidDir: TEST_ANDROID })], {}, path.resolve('dist/web'));
  try {
    await page.goto(`${hub.url}/#token=${hub.token}`);
    await page.getByLabel('or choose an app file').setInputFiles('demo/demo-harbour.apk');
    await page.screenshot({ path: info.outputPath('start.png') });
    await page.getByRole('button', { name: 'Galaxy S24 Android', exact: false }).first().click();
    await pictureShown(page);

    await expect(page.getByText('App installed.')).toBeVisible({ timeout: 40_000 });
    await expect(page.getByText('org.browserharbor.demo')).toBeVisible();
    await page.getByRole('tab', { name: 'App log' }).click();
    const place = page.getByText(/^places \d+,\d+/).last();
    await expect(place).toBeVisible({ timeout: 30_000 });
    const text = (await place.textContent())!;
    const [, width, height] = /places (\d+),(\d+)/.exec(text)!.map(Number);
    const click = async (id: string) => {
      const [, x, y] = new RegExp(` ${id}=(\\d+),(\\d+)`).exec(text)!.map(Number);
      const box = (await liveView(page).boundingBox())!;
      await page.mouse.click(box.x + (x! / width!) * box.width, box.y + (y! / height!) * box.height);
    };

    // The colour changes only if the tap arrived, the app reacted, and the new picture was drawn.
    await expect.poll(() => background(page), { timeout: 20_000 }).toEqual([255, 255, 255].map((value) => expect.closeTo(value, -1.3)));
    await click('count');
    await expect.poll(async () => { const [red, , blue] = await background(page); return blue! > 130 && red! < 70; }, { timeout: 15_000 }).toBe(true);
    await click('name');
    await expect(page.getByText('name focused')).toBeVisible();
    await page.keyboard.type('Ahoy');
    await expect(page.getByText('typed Ahoy', { exact: true })).toBeVisible({ timeout: 15_000 });
    await page.getByLabel('Find in log').fill('demoharbour');
    await expect(page.getByText('typed Ahoy', { exact: true })).toBeVisible();
    await expect(page.locator('.console li:not(.end)').filter({ hasNotText: 'DemoHarbour' })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('typing.png') });
    await page.getByLabel('Find in log').fill('');

    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByLabel('Page address or app link').fill('harbour://berth/7');
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.getByText('link harbour://berth/7')).toBeVisible();
    await page.getByRole('button', { name: 'Rotate' }).click();
    await expect.poll(() => liveView(page).evaluate((canvas: HTMLCanvasElement) => canvas.width > canvas.height), { timeout: 20_000 }).toBe(true)
      .catch(async (error: Error) => { await page.screenshot({ path: info.outputPath('not-turned.png') }); throw error; });

    await page.getByRole('tab', { name: 'Phone' }).click();
    await page.getByLabel('Connection').selectOption('3g');
    await expect(page.getByText('Changing…')).toBeVisible();
    await expect(page.getByLabel('Connection')).toBeEnabled({ timeout: 20_000 });
    await expect(page.getByLabel('Connection')).toHaveValue('3g');
    await page.getByRole('button', { name: 'Set location' }).click();
    await page.screenshot({ path: info.outputPath('controls.png') });
    await page.getByRole('button', { name: 'Remove' }).click();
    await page.getByRole('button', { name: 'Click again to remove' }).click();
    await expect(page.getByText('Install an .apk file')).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: 'End session' }).click();
    await expect(page.getByRole('heading', { name: 'Session ended' })).toBeVisible({ timeout: 20_000 });
    expect(problems).toEqual([]);
  } finally {
    await hub.stop();
  }
});
