import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RemoteProvider } from '../../src/server/providers/remote/index.ts';
import { writeLinkCode } from '../../src/server/providers/remote/linkCode.ts';
import { FakePhoneProvider } from '../fakePhone.ts';
import { startHub } from '../helpers.ts';
import { clickRemote, expect, pictureShown, test } from './fixtures.ts';

test('a tester links another computer and uses its phone', async ({ page }, info) => {
  const phone = new FakePhoneProvider();
  const far = await startHub([phone]);
  const hub = await startHub([new RemoteProvider(mkdtempSync(path.join(tmpdir(), 'bh-link-')))], {}, path.resolve('dist/web'));
  try {
    await page.goto(`${hub.url}/#token=${hub.token}`);
    await page.getByRole('button', { name: 'Add devices' }).first().click();
    const key = await page.getByLabel('Link key').inputValue();
    await page.getByLabel('Link code').fill('bh1.wrong');
    await page.getByRole('button', { name: 'Link computer' }).click();
    await expect(page.getByRole('alert')).toContainText('This link code is incomplete');
    await page.getByLabel('Link code').fill(writeLinkCode({ name: 'Office Mac', url: far.url, token: far.token }, key));
    await page.getByRole('button', { name: 'Link computer' }).click();
    await expect(page.getByText('Office Mac Ready')).toBeVisible();
    await page.screenshot({ path: info.outputPath('links.png') });
    await page.getByRole('button', { name: 'Close' }).click();
    const far1 = page.getByRole('button', { name: /Fake phone.*on Office Mac/ });
    await expect(far1).toBeVisible();
    await far1.click();
    await pictureShown(page);
    await clickRemote(page, { x: 100, y: 200 });
    await expect.poll(() => phone.sessions[0]!.commands.filter((command) => command.type === 'pointer' && command.action === 'up').length).toBe(1);
    await page.getByRole('button', { name: 'End session' }).click();
    await page.getByRole('button', { name: 'Start another session' }).click();
    await page.getByRole('button', { name: 'Add devices' }).first().click();
    await page.getByRole('button', { name: 'Remove Office Mac' }).click();
    await expect(page.getByText('Office Mac Ready')).toBeHidden();
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(far1).toHaveCount(0);
  } finally {
    await hub.stop();
    await far.stop();
  }
});
