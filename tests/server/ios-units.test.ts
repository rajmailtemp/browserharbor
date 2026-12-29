import assert from 'node:assert/strict';
import { test } from 'node:test';
import jpeg from 'jpeg-js';
import { TouchRecorder, typedBy, wheelSwipe } from '../../src/server/providers/ios/gestures.ts';
import { couldBeFrom, logArguments, parseCrashReport, parseLogLine, printedReason } from '../../src/server/providers/ios/logs.ts';
import { PictureSplitter } from '../../src/server/providers/ios/mjpeg.ts';
import { jpegSize } from '../../src/server/providers/jpeg.ts';
import { rank } from '../../src/server/providers/ios/simulators.ts';

const picture = (width: number, height: number) => jpeg.encode({ width, height, data: Buffer.alloc(width * height * 4, 90) }, 50).data;

test('pictures are cut out of the stream wherever the network splits it', () => {
  const pictures = [picture(30, 60), picture(60, 30), picture(8, 8)];
  const stream = Buffer.concat(pictures.flatMap((data) => [Buffer.from(`--BoundaryString\r\nContent-type: image/jpeg\r\nContent-Length: ${data.length}\r\n\r\n`), data, Buffer.from('\r\n\r\n')]));
  for (const size of [1, 7, 100, stream.length]) {
    const found: Buffer[] = [];
    const splitter = new PictureSplitter((data) => found.push(Buffer.from(data)));
    for (let at = 0; at < stream.length; at += size) splitter.push(stream.subarray(at, at + size));
    assert.equal(found.length, 3);
    assert.ok(found.every((data, index) => data.equals(pictures[index]!)));
  }
  assert.throws(() => new PictureSplitter(() => undefined).push(Buffer.alloc(5000, 65)), /not a picture stream/);
});

test('the size of a picture is read from its data', () => {
  assert.deepEqual(jpegSize(picture(603, 1311)), { width: 603, height: 1311 });
  assert.equal(jpegSize(Buffer.from('not a picture')), null);
  assert.equal(jpegSize(picture(20, 20).subarray(0, 30)), null);
});

test('taps, long presses and drags keep their time and path', () => {
  const touch = new TouchRecorder();
  assert.equal(touch.up(1, 1, 0), null, 'a release without a press');
  touch.down(100, 200, 1000);
  touch.move(102, 201, 1020);
  assert.deepEqual(touch.up(102, 201, 1500), [
    { type: 'pointerMove', duration: 0, x: 100, y: 200 }, { type: 'pointerDown', button: 0 }, { type: 'pause', duration: 500 }, { type: 'pointerUp', button: 0 },
  ]);

  touch.down(100, 500, 0);
  for (let i = 1; i <= 200; i++) touch.move(100, 500 - i, 600 + i * 2);
  const drag = touch.up(100, 300, 1002)!;
  assert.ok(drag.length < 32, `${drag.length} steps`);
  assert.equal(drag[2]!.type, 'pause', 'holding before a drag stays a long press');
  assert.deepEqual(drag.at(-2), { type: 'pointerMove', duration: drag.at(-2)!.type === 'pointerMove' ? (drag.at(-2) as { duration: number }).duration : 0, x: 100, y: 300 });
  const time = drag.reduce((sum, step) => sum + ('duration' in step ? step.duration : 0), 0);
  assert.ok(Math.abs(time - 1002) < 30, `the drag took ${time} ms instead of 1002`);
});

test('the wheel becomes a swipe that stays on the screen', () => {
  for (const [dx, dy] of [[0, 5000], [0, -5000], [900, 0]] as const) {
    for (const step of wheelSwipe(5, 5, dx, dy, { width: 400, height: 800 })) if (step.type === 'pointerMove') assert.ok(step.x >= 40 && step.x <= 360 && step.y >= 80 && step.y <= 720);
  }
});

test('keys that an iPhone does not have type nothing', () => {
  assert.deepEqual(['a', 'é', 'Enter', 'Backspace', 'Shift', 'F5', 'ArrowLeft'].map(typedBy), ['a', 'é', '\n', '\b', '', '', '']);
});

test('the log shows the app’s own messages and leaves out Apple’s', () => {
  const line = (extra: object) => JSON.stringify({ eventType: 'logEvent', eventMessage: 'docked', messageType: 'Default', timestamp: '2026-12-29 10:11:12.500000-0800', senderImagePath: '/data/Demo.app/Demo', category: 'port', ...extra });
  assert.deepEqual(parseLogLine(line({})), { level: 'log', text: 'docked', source: 'port', time: Date.parse('2026-12-29T18:11:12.500Z') });
  assert.equal(parseLogLine(line({ senderImagePath: '/System/UIKitCore' })), null);
  assert.equal(parseLogLine(line({ senderImagePath: '/System/CFNetwork', messageType: 'Error' }))?.level, 'error');
  assert.equal(parseLogLine('Filtering the log data using "..."'), null);
  assert.equal(parseLogLine('{broken'), null);
  assert.ok(logArguments('ID', 'De"mo').at(-1)!.endsWith('ENDSWITH ".app/De\\"mo"'), 'a name cannot break out of the filter');
});

test('crash reports give the reason and the place', () => {
  const report = `{"app_name":"Demo"}\n${JSON.stringify({ procPath: '/Users/USER/Devices/ID/Demo.app/Demo', exception: { type: 'EXC_BREAKPOINT', signal: 'SIGTRAP' }, asi: { 'libswiftCore.dylib': ['main.swift:12: Fatal error: the crane fell over'] }, faultingThread: 1, threads: [{ frames: [] }, { frames: [{ symbol: '_assertionFailure' }, { sourceFile: 'main.swift', sourceLine: 12 }] }] })}`;
  const crash = parseCrashReport(report)!;
  assert.match(crash.path, /Devices\/ID/);
  assert.match(crash.reason, /the crane fell over.*EXC_BREAKPOINT, SIGTRAP/);
  assert.equal(parseCrashReport('half a rep'), null);
  const mine = '11111111-2222-3333-4444-555555555555';
  assert.ok(couldBeFrom(`/Users/USER/Library/Developer/CoreSimulator/Devices/${mine}/data/Demo.app/Demo`, mine));
  assert.ok(!couldBeFrom(`/Users/USER/Library/Developer/CoreSimulator/Devices/${mine.replace('1', '9')}/data/Demo.app/Demo`, mine));
  assert.ok(couldBeFrom('/Volumes/VOLUME/*/Demo.app/Demo', mine));
});

test('the newest plain iPhone comes first', () => {
  const names = ['iPad Pro 11-inch (M5)', 'iPhone 16', 'iPhone 17 Pro Max', 'iPhone 17', 'iPhone Air'];
  assert.deepEqual(names.sort((a, b) => rank(b) - rank(a)), ['iPhone 17', 'iPhone 16', 'iPhone 17 Pro Max', 'iPhone Air', 'iPad Pro 11-inch (M5)']);
});

test('without a crash report, the reason is what the app printed last', () => {
  assert.equal(printedReason(['started', 'main/Demo.swift:67: Fatal error: the crane fell over', 'goodbye']), 'main/Demo.swift:67: Fatal error: the crane fell over');
  assert.equal(printedReason(['started']), '');
});
