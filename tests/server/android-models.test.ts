import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { AndroidProvider } from '../../src/server/providers/android/index.ts';
import { MODELS } from '../../src/server/providers/android/models.ts';
import { installDemo, logs, SKIP, tapUntil } from '../androidSuite.ts';
import { startHub, TEST_ANDROID } from '../helpers.ts';

void describe('models of the virtual phone', { skip: SKIP, concurrency: 1 }, () => {
  let hub: Awaited<ReturnType<typeof startHub>>;
  before(async () => { hub = await startHub([new AndroidProvider({ androidDir: TEST_ANDROID })]); });
  after(() => hub.stop());

  // The first model is the phone's own screen, which all other tests use.
  for (const model of MODELS.slice(1)) {
    test(`${model.label} has its own screen, and touches land in the right place`, async () => {
      const started = Date.now();
      const session = await hub.create({ targetId: 'virtual-phone', presetId: model.id });
      const opened = Date.now();
      try {
        assert.equal(session.presetLabel, model.label);
        const live = await hub.watch(session.id);
        assert.equal((await installDemo(hub, session)).status, 204);
        const places = await logs(live, /^places/);
        console.log(`${model.label}: opened in ${opened - started} ms, app installed in ${Date.now() - opened} ms`);
        assert.match(places, new RegExp(`^places ${model.width},${model.height} `));
        const { width, height } = live.state.viewport;
        assert.ok(Math.abs(width / height - model.width / model.height) < 0.02, `the picture is ${width} × ${height}`);
        await tapUntil(live, 'count', /^clicked \d+$/);
        const picture = await hub.call(`/api/sessions/${session.id}/screenshot`, { method: 'POST' });
        mkdirSync('test-results/android', { recursive: true });
        writeFileSync(`test-results/android/model-${model.id}.png`, Buffer.from(await picture.arrayBuffer()));
      } finally {
        await hub.call(`/api/sessions/${session.id}`, { method: 'DELETE' });
      }
    });
  }

  test('a model that does not exist is refused', async () => {
    const answer = await hub.call('/api/sessions', { method: 'POST', body: JSON.stringify({ targetId: 'virtual-phone', presetId: 'nokia-3310' }), headers: { 'content-type': 'application/json' } });
    assert.equal(answer.status, 400);
  });
});
