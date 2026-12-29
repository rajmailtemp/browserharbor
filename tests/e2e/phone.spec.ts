import path from 'node:path';
import { FakePhoneProvider } from '../fakePhone.ts';
import { startHub } from '../helpers.ts';
import { clickRemote, expect, liveView, pictureShown, test } from './fixtures.ts';

test('a phone session shows phone controls only, with no code written for it', async ({ page }, info) => {
  const phone = new FakePhoneProvider();
  const hub = await startHub([phone], {}, path.resolve('dist/web'));
  try {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(`${hub.url}/#token=${hub.token}`);
    await expect(page.getByRole('button', { name: 'an Android phone' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Fake phone' }).click();
    await pictureShown(page);
    await page.screenshot({ path: info.outputPath('phone.png') });

    for (const hidden of ['Go', 'Back', 'New tab', 'Apply']) await expect(page.getByRole('button', { name: hidden, exact: true })).toBeHidden();
    await expect(page.getByRole('tab')).toHaveCount(0);

    await clickRemote(page, { x: 100, y: 200 });
    const session = phone.sessions[0]!;
    expect(session.apps).toEqual([]);
    await expect.poll(() => session.commands.filter((command) => command.type === 'pointer' && command.action !== 'move').length).toBe(2);
    const down = session.commands.find((command) => command.type === 'pointer' && command.action === 'down');
    expect(down).toMatchObject({ x: expect.closeTo(100, 0), y: expect.closeTo(200, 0) });

    await page.getByRole('button', { name: 'Rotate' }).click();
    await expect.poll(() => liveView(page).evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height])).toEqual([640, 360]);

    await page.getByLabel('Install app').setInputFiles({ name: 'demo.apk', mimeType: 'application/octet-stream', buffer: Buffer.from('app') });
    await expect(page.getByText('App installed. demo.apk')).toBeVisible();
    expect(session.apps).toEqual([{ name: 'demo.apk', size: 3 }]);
    await page.getByRole('button', { name: 'End session' }).click();
    await page.getByRole('button', { name: 'Start another session' }).click();

    // An app chosen first installs by itself, and only phones that can run it are offered.
    const choose = page.getByLabel('or choose an app file');
    await choose.setInputFiles({ name: 'demo.zip', mimeType: 'application/octet-stream', buffer: Buffer.from('app') });
    await expect(page.getByText('iPhones need a Mac')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Fake phone' })).toBeHidden();
    await page.getByLabel('Choose another').setInputFiles({ name: 'first.apk', mimeType: 'application/octet-stream', buffer: Buffer.from('first') });
    await page.getByRole('button', { name: 'Fake phone' }).click();
    await expect(page.getByText('App installed. first.apk')).toBeVisible();
    expect(phone.sessions[1]!.apps).toEqual([{ name: 'first.apk', size: 5 }]);
  } finally {
    await hub.stop();
  }
});
