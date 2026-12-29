import { readFile } from 'node:fs/promises';
import { clickRemote, expect, findInDemo, isBlue, liveView, openSession, pictureShown, test } from './fixtures.ts';

const BROWSERS = ['Chrome 1', 'Edge', 'Firefox', 'WebKit (Safari-like)', 'Chrome 120'];

for (const name of BROWSERS) {
  test(`a tester can use ${name.trim()} from the dashboard`, async ({ page, hub, demoUrl }) => {
    const { targets } = await hub.targets();
    // "Chrome 1..." is the installed Chrome: its label is the name followed by its version.
    const label = name === 'Chrome 1' ? /^Chrome 1\d\d\.(?!0\.6099)/ : new RegExp(`^${name.replace(/[()]/g, '\\$&')}`);
    test.skip(!targets.some((target) => label.test(`${target.name} ${target.version}`)), `${name} is not on this computer`);
    await page.goto(`${hub.url}/#token=${hub.token}`);
    await page.getByLabel('Page address').fill(demoUrl);
    await page.getByRole('region', { name: 'Computers' }).getByRole('button', { name: label }).click();
    await pictureShown(page);
    expect(page.url()).not.toContain(hub.token);
    await expect(page.getByRole('button', { name: 'Demo harbour', exact: true })).toBeVisible();

    const counter = await findInDemo(page, demoUrl, '#count');
    await clickRemote(page, counter);
    await expect.poll(() => isBlue(page), { message: 'the page turns blue after a click' }).toBe(true);
    await page.getByLabel('Zoom').selectOption('0.5');
    await clickRemote(page, counter);
    await expect.poll(() => isBlue(page), { message: 'a click lands in the same place at another zoom' }).toBe(false);
    await page.getByLabel('Zoom').selectOption('fit');

    await clickRemote(page, await findInDemo(page, demoUrl, '#name'));
    await expect(page.getByText('Your keyboard controls this browser')).toBeVisible();
    await page.keyboard.type('Fram 7');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Fram 7 / Bergen', exact: true })).toBeVisible();

    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByText('Click the page or press Enter to type in it')).toBeVisible();

    await page.getByRole('textbox', { name: 'Page address' }).fill(`${demoUrl}/long`);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Top of the long page', exact: true })).toBeVisible();
    await liveView(page).hover();
    await page.mouse.wheel(0, 900);
    await expect(page.getByRole('button', { name: 'Scrolled down', exact: true })).toBeVisible();

    const saved = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Take screenshot' }).click();
    const png = await readFile(await (await saved).path());
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1280, 720]);

    await page.getByRole('button', { name: 'End session' }).click();
    await expect(page.getByRole('heading', { name: 'Session ended' })).toBeVisible();
    await page.getByRole('button', { name: 'Start another session' }).click();
    await expect(page.getByRole('region', { name: 'Computers' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Return to/ })).toHaveCount(0);
  });
}

test.beforeEach(({ page }) => {
  // An error inside the dashboard fails the test even if nothing visible breaks.
  page.on('pageerror', (error) => { throw error; });
});

test('page dialogs, lists, console, network and downloads are shown', async ({ page, hub, demoUrl }, info) => {
  await page.goto(`${hub.url}/#token=${hub.token}`);
  await expect(page.getByRole('region', { name: 'Computers' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('start.png') });
  await openSession(page, hub, 'Chromium', demoUrl);

  await clickRemote(page, await findInDemo(page, demoUrl, '#port'));
  const list = page.getByRole('listbox', { name: 'Choose an option' });
  await expect(list).toBeFocused();
  await page.screenshot({ path: info.outputPath('list.png') });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(list).toBeHidden();

  await clickRemote(page, await findInDemo(page, demoUrl, '#log'));
  await clickRemote(page, await findInDemo(page, demoUrl, '#fail'));
  await expect(page.getByRole('tab', { name: /Console [1-9]/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Console' }).click();
  await expect(page.getByText('The crane is stuck')).toBeVisible();
  await page.screenshot({ path: info.outputPath('session.png') });
  await page.getByRole('tab', { name: 'Network' }).click();
  await expect(page.getByRole('row', { name: /500 GET .*\/broken/ })).toBeVisible();

  await clickRemote(page, await findInDemo(page, demoUrl, '#download'));
  await page.getByRole('tab', { name: 'Downloads' }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: info.outputPath('download.png') });
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save cargo.txt' }).click();
  expect((await saved).suggestedFilename()).toBe('cargo.txt');

  await clickRemote(page, await findInDemo(page, demoUrl, '#ask'));
  const question = page.getByRole('alertdialog');
  await expect(question.getByText('Which ship is next?')).toBeVisible();
  await expect(question.getByLabel('Answer')).toBeFocused();
  await page.screenshot({ path: info.outputPath('dialog.png') });
  await page.keyboard.press('Enter');
  await expect(question).toBeHidden();

  await clickRemote(page, await findInDemo(page, demoUrl, '#popup'));
  await expect(page.getByRole('button', { name: 'Popup window', exact: true })).toBeVisible();
  await expect(page.getByText('The page opened a new tab.')).toBeVisible();
});

test('the session can be used with the keyboard alone', async ({ page, hub, demoUrl }) => {
  await page.goto(`${hub.url}/#token=${hub.token}`);
  await page.getByLabel('Page address').focus();
  await page.keyboard.type(`${demoUrl}/?focus=name`);
  await page.keyboard.press('Enter');
  await pictureShown(page);
  await expect(page.getByRole('button', { name: 'Demo harbour', exact: true })).toBeVisible();
  for (let i = 0; i < 20 && !(await liveView(page).evaluate((canvas) => canvas === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(liveView(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Ada');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Ada / Bergen', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(liveView(page)).not.toBeFocused();
});

test('without the token nothing is shown, and a stopped server is explained', async ({ page, hub }, info) => {
  await page.goto(hub.url);
  await expect(page.getByRole('heading', { name: 'This page needs its access link' })).toBeVisible();
  await page.getByLabel('Or paste the token here').fill(hub.token);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByLabel('Page address')).toBeFocused();
  await page.setViewportSize({ width: 360, height: 780 });
  await expect(page.getByRole('region', { name: 'Computers' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('phone-width.png'), fullPage: true });
  const tooWide = await page.locator('main *').evaluateAll((items) => items.filter((item) => item.getBoundingClientRect().right > 360).map((item) => `${item.tagName} ${item.textContent!.slice(0, 40)}`));
  expect(tooWide).toEqual([]);
  hub.child.send('stop');
  await expect(page.getByRole('heading', { name: 'BrowserHarbor is not answering' })).toBeVisible();
});

test('the start screen says what to do next, and keeps the page for the next device', async ({ page, hub, demoUrl }) => {
  await page.goto(`${hub.url}/#token=${hub.token}`);
  await expect(page.getByText('Type an address, then click a device to start.')).toBeVisible();
  await page.getByRole('region', { name: 'Computers' }).getByRole('button', { name: /^Chromium/ }).click();
  await pictureShown(page);
  await expect(page.getByText('No page is open yet.')).toBeVisible();
  await page.getByRole('textbox', { name: 'Page address' }).fill(demoUrl);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Demo harbour', exact: true })).toBeVisible();
  await expect(page.getByText('No page is open yet.')).toBeHidden();

  await page.getByRole('button', { name: 'All devices' }).click();
  await expect(page.getByLabel('Page address')).toHaveValue(`${demoUrl}/`);
  await expect(page.getByText('Click a device to open this page on it')).toBeVisible();
  await page.getByRole('button', { name: 'a phone screen' }).click();
  await page.getByRole('region', { name: 'Phone screens' }).getByRole('button', { name: /^iPhone 17 / }).first().click();
  await pictureShown(page);
  await expect(page.getByRole('button', { name: 'Demo harbour', exact: true })).toBeVisible();
});
