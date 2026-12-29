import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, type Page } from 'playwright';
import { LocalProvider } from '../../src/server/providers/local/index.ts';
import { startHub, TEST_BROWSERS } from '../helpers.ts';

test('a slow browser that loses its first pictures still shows the page', async () => {
  const probe = await chromium.launch({ channel: 'chrome' });
  const page = Object.getPrototypeOf(await probe.newPage()) as Page;
  await probe.close();
  const { bringToFront } = page;
  let lost = 0;
  page.bringToFront = async function (this: Page) {
    page.bringToFront = bringToFront;
    const { screencast } = this;
    const start = screencast.start.bind(screencast);
    screencast.start = (options) => (lost++ === 0 ? start({ ...options, onFrame: () => undefined }) : start(options));
    // Longer than the time in which a missing picture was once given up.
    await wait(7000);
    return bringToFront.call(this);
  };
  const provider = await LocalProvider.create({ browsersDir: TEST_BROWSERS, frameQuality: 70, browserSandbox: true });
  const target = (await provider.targets()).find((item) => item.id === 'chrome');
  assert.ok(target, 'Chrome is not installed.');
  const hub = await startHub([provider]);
  try {
    const session = await hub.create({ targetId: target.id });
    const live = await hub.watch(session.id);
    await live.sees('a picture', () => live.lastFrame);
    assert.ok(lost > 1, 'the stream was started again');
  } finally {
    page.bringToFront = bringToFront;
    await hub.stop();
  }
});
