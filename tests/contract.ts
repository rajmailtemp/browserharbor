import assert from 'node:assert/strict';
import { test } from 'node:test';
import jpeg from 'jpeg-js';
import type { startHub } from './helpers.ts';

type Hub = Awaited<ReturnType<typeof startHub>>;

/** What every provider must do, whatever kind of session it runs. */
export function providerContract(hub: () => Hub, targetId: () => string): void {
  test('contract: the target is listed with its abilities and sizes', async () => {
    const { targets } = await (await hub().call('/api/targets')).json();
    const target = targets.find((item: { id: string }) => item.id === targetId());
    assert.ok(target?.version && target.presets.length > 0 && target.capabilities);
  });

  test('contract: a session shows a full-size picture, takes a screenshot, and ends', async () => {
    const session = await hub().create({ targetId: targetId() });
    const live = await hub().watch(session.id);
    const frame = await live.sees('a picture', () => live.lastFrame);
    const picture = jpeg.decode(frame.data);
    assert.deepEqual([picture.width, picture.height], [live.state.viewport.width, live.state.viewport.height], 'the picture must not be shrunk');
    assert.deepEqual([frame.width, frame.height], [picture.width, picture.height]);

    const second = await hub().watch(session.id);
    await second.sees('the last picture for a new viewer', () => second.lastFrame);

    const shot = await hub().call(`/api/sessions/${session.id}/screenshot`, { method: 'POST' });
    assert.equal(shot.status, 200);
    assert.ok((await shot.arrayBuffer()).byteLength > 0);

    assert.equal((await hub().call(`/api/sessions/${session.id}`, { method: 'DELETE' })).status, 204);
    await live.sees('the end', () => live.ended === 'closed' && second.ended === 'closed');
    const after = await (await hub().call(`/api/sessions/${session.id}`)).json();
    assert.equal(after.state, 'ended');
    assert.equal((await hub().call(`/api/sessions/${session.id}/screenshot`, { method: 'POST' })).status, 410);
  });

  test('contract: ending twice at the same moment is safe', async () => {
    const session = await hub().create({ targetId: targetId() });
    const results = await Promise.all([1, 2].map(() => hub().call(`/api/sessions/${session.id}`, { method: 'DELETE' })));
    assert.deepEqual(results.map((item) => item.status), [204, 204]);
  });
}
