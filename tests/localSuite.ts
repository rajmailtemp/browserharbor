import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { startDemo } from '../demo/server.ts';
import { LocalProvider } from '../src/server/providers/local/index.ts';
import { providerContract } from './contract.ts';
import { startHub, TEST_BROWSERS, until, type LiveClient } from './helpers.ts';

/** Everything a real browser session must handle. Runs once for each browser. */
export function localSuite(wantedId: string): void {
  let hub: Awaited<ReturnType<typeof startHub>>;
  let demo: Awaited<ReturnType<typeof startDemo>>;
  let targetId = wantedId;

  before(async () => {
    demo = await startDemo();
    const provider = await LocalProvider.create({ browsersDir: TEST_BROWSERS, frameQuality: 70, browserSandbox: true });
    const target = (await provider.targets()).find((item) => item.id === wantedId || item.id.startsWith(`${wantedId}.`));
    assert.ok(target, `${wantedId} is not installed. Run "npm run test:setup" first.`);
    targetId = target.id;
    hub = await startHub([provider]);
  });
  after(async () => {
    await hub?.stop();
    demo?.server.close();
  });

  providerContract(() => hub, () => targetId);

  const open = async (route = '/', extra = {}) => {
    const session = await hub.create({ targetId, url: demo.url + route, ...extra });
    const live = await hub.watch(session.id);
    await live.sees('the page', () => live.tab?.title && !live.tab.loading);
    return { live, end: () => hub.call(`/api/sessions/${session.id}`, { method: 'DELETE' }), id: session.id };
  };
  /** Opens the demo page with one element focused, then waits for it. */
  const focus = async (live: LiveClient, element: string) => {
    live.send({ type: 'navigate', url: `${demo.url}/?focus=${element}` });
    await live.sees(`the page with ${element} focused`, () => live.tab?.url.endsWith(`focus=${element}`) && !live.tab.loading);
  };

  test('typing, shortcuts, other alphabets, pasting and Enter reach the page', async () => {
    const { live, end } = await open('/?focus=name');
    for (const key of 'wrong') live.press(key);
    live.send({ type: 'key', action: 'down', key: 'ControlOrMeta' });
    live.press('a');
    live.send({ type: 'key', action: 'up', key: 'ControlOrMeta' });
    for (const key of 'Zoé') live.press(key);
    live.send({ type: 'key', action: 'down', key: 'Shift' });
    live.press('!');
    live.send({ type: 'key', action: 'up', key: 'Shift' });
    live.send({ type: 'text', text: ' कखग' });
    live.press('Enter');
    await live.sees('the sent form', () => live.tab?.title === 'Zoé! कखग / Bergen');
    await end();
  });

  test('drop-down lists open in the dashboard and can be chosen', async () => {
    const { live, end } = await open('/?focus=port');
    live.press('Enter');
    const menu = await live.sees('the list', () => live.state.menu);
    assert.deepEqual(menu.options.map((option) => option.label), ['Bergen', 'Mumbai', 'Santos']);
    assert.ok(menu.width > 20 && menu.y > 0);
    live.send({ type: 'choose', menuId: menu.id, index: 2 });
    await live.sees('the list to close', () => live.state.menu === null);
    live.click(menu.x + 5, menu.y + 5);
    const again = await live.sees('the list again, opened by mouse', () => live.state.menu);
    assert.equal(again.selected, 2);
    await end();
  });

  test('popups are opened as tabs', async () => {
    const { live, end } = await open('/?focus=popup');
    live.press('Enter');
    await live.sees('the popup tab', () => live.state.tabs.length === 2 && live.tab?.title === 'Popup window');
    await live.sees('the notice', () => live.notices.some((notice) => notice.code === 'popupOpened'));
    live.send({ type: 'tab', action: 'close', tabId: live.tab!.id });
    await live.sees('the first tab', () => live.state.tabs.length === 1 && live.tab?.title === 'Demo harbour');
    await end();
  });

  test('page dialogs wait for an answer', async () => {
    const { live, end, id } = await open('/?focus=ask');
    live.press('Enter');
    const dialog = await live.sees('the question', () => live.state.dialogs[0]);
    assert.deepEqual([dialog.kind, dialog.message, dialog.defaultText], ['prompt', 'Which ship is next?', 'Aurora']);
    assert.equal((await hub.call(`/api/sessions/${id}/screenshot`, { method: 'POST' })).status, 409);
    live.send({ type: 'dialog', dialogId: dialog.id, accept: true, text: 'Fram' });
    await live.sees('the question to close', () => live.state.dialogs.length === 0);
    await focus(live, 'log');
    live.press('Enter');
    await live.sees('input to work again', () => live.state.console.some((entry) => entry.level === 'error' && entry.text.includes('The crane is stuck')));
    await end();
  });

  test('failed requests and downloads are reported', async () => {
    const { live, end } = await open('/?focus=fail');
    live.press('Enter');
    await live.sees('the failed request', () => live.state.network.some((entry) => entry.url.endsWith('/broken') && entry.status === 500 && entry.durationMs !== null));
    live.send({ type: 'navigate', url: `${demo.url}/cargo.txt` });
    const file = await live.sees('the download', () => live.state.downloads.find((item) => item.fileId));
    assert.equal(file.name, 'cargo.txt');
    assert.equal(await (await hub.call(`/api/files/${file.fileId}`)).text(), '12 crates of tea\n');
    assert.ok(!live.notices.some((notice) => notice.code === 'navigationFailed'), 'a download is not a failed page');
    await end();
  });

  test('a link that starts a download works', async () => {
    const { live, end } = await open('/?focus=download');
    live.press('Enter');
    await live.sees('the download from the link', () => live.state.downloads.some((item) => item.fileId && item.name === 'cargo.txt'));
    await end();
  });

  test('scrolling, history, resizing and new tabs work', async () => {
    const { live, end } = await open();
    live.send({ type: 'navigate', url: `${demo.url}/long` });
    await live.sees('the long page', () => live.tab?.title === 'Top of the long page');
    live.send({ type: 'wheel', x: 300, y: 300, dx: 0, dy: 900 });
    await live.sees('the page to scroll', () => live.tab?.title === 'Scrolled down');
    live.send({ type: 'history', action: 'back' });
    await live.sees('the first page', () => live.tab?.title === 'Demo harbour');
    live.send({ type: 'history', action: 'forward' });
    await live.sees('the long page again', () => live.tab?.url.endsWith('/long'));
    live.send({ type: 'resize', width: 640, height: 900 });
    await live.sees('a picture in the new size', () => live.lastFrame?.width === 640 && live.lastFrame.height === 900);
    live.send({ type: 'newTab' });
    await live.sees('a second tab', () => live.state.tabs.length === 2 && live.tab?.url === 'about:blank');
    live.send({ type: 'tab', action: 'close', tabId: live.tab!.id });
    await live.sees('one tab', () => live.state.tabs.length === 1);
    live.send({ type: 'tab', action: 'close', tabId: live.tab!.id });
    await live.sees('a fresh tab instead of none', () => live.state.tabs.length === 1 && live.tab?.url === 'about:blank');
    await end();
  });

  test('files on this computer cannot be opened', async () => {
    const { live, end } = await open();
    const secret = path.join(hub.config.home, 'secret.html');
    writeFileSync(secret, '<title>SECRET</title>secret');
    const file = pathToFileURL(secret).href;
    for (const url of [file, `view-source:${file}`, 'chrome://version', 'data:text/html,<title>SECRET</title>', 'about:config', 'javascript:alert(1)']) {
      const count = live.notices.length;
      live.send({ type: 'navigate', url });
      await live.sees(`the refusal of ${url}`, () => live.notices.slice(count).some((notice) => notice.code === 'urlBlocked'));
    }
    await live.sees('the page as it was', () => live.tab?.title === 'Demo harbour');
    // A redirect is refused by the browser itself; the address must never become a file.
    live.send({ type: 'navigate', url: `${demo.url}/to-file` });
    await live.sees('the redirect to fail', () => live.notices.some((notice) => notice.code === 'navigationFailed') || live.tab?.url === 'about:blank');
    assert.ok(!live.state.tabs.some((tab) => tab.url.startsWith('file:') || tab.title === 'SECRET'));
    await end();
  });

  test('a page that cannot be opened is explained, and the session still works', async () => {
    const { live, end } = await open();
    const closed = await startDemo();
    await new Promise((resolve) => closed.server.close(resolve));
    live.send({ type: 'navigate', url: closed.url });
    const notice = await live.sees('the explanation', () => live.notices.find((item) => item.code === 'navigationFailed'));
    assert.ok(notice.detail);
    if (wantedId === 'firefox') {
      live.notices.length = 0;
      live.send({ type: 'navigate', url: 'http://127.0.0.1:9/' }); // A port that Firefox refuses to use.
      await live.sees('the second explanation', () => live.notices.find((item) => item.code === 'navigationFailed'));
    }
    live.send({ type: 'navigate', url: demo.url });
    await live.sees('the demo page', () => live.tab?.title === 'Demo harbour');
    await end();
  });

  test('every new session shows its picture', async () => {
    // Without the picture check in LocalSession, about one Chromium session in five stayed blank here.
    const openSome = async () => {
      for (let i = 0; i < 4; i++) {
        const { live, end } = await open();
        await live.sees('a picture', () => live.lastFrame, 8000);
        await end();
      }
    };
    await Promise.all([openSome(), openSome()]);
  });

  if (wantedId === 'webkit' || wantedId === 'chrome') {
    test('a simulated phone can be tapped, swiped and rotated', async () => {
      const presetId = wantedId === 'webkit' ? 'device:iPhone 17' : 'device:Pixel 10';
      const { live, end, id } = await open('/long', { presetId });
      assert.equal(live.session.capabilities.pointer, 'touch');
      const { width, height } = live.state.viewport;
      assert.ok(width < height);
      await live.sees('a picture measured in page pixels', () => live.lastFrame?.width === width && live.lastFrame.height === height);
      const shot = async () => Buffer.from(await (await hub.call(`/api/sessions/${id}/screenshot`, { method: 'POST' })).arrayBuffer());
      const top = await shot();
      live.send({ type: 'pointer', action: 'down', x: 150, y: 500, button: 'left' });
      for (let y = 480; y >= 100; y -= 20) live.send({ type: 'pointer', action: 'move', x: 150, y, button: 'left' });
      live.send({ type: 'pointer', action: 'up', x: 150, y: 100, button: 'left' });
      await until('the page to scroll', async () => !(await shot()).equals(top));
      live.send({ type: 'rotate' });
      await live.sees('the turned picture', () => live.lastFrame?.width === height && live.lastFrame.height === width);
      await end();
    });
  }
}
