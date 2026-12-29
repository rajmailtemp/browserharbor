/** Builds demo/ios as a simulator app, without an Xcode project. Runs on a Mac with Xcode. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const out = path.resolve('.cache/ios');
const app = path.join(out, 'DemoHarbour.app');
const run = (file: string, ...args: string[]) => execFileSync(file, args, { stdio: 'inherit' });

rmSync(app, { recursive: true, force: true });
mkdirSync(app, { recursive: true });
copyFileSync('demo/ios/Info.plist', path.join(app, 'Info.plist'));
const archs = ['arm64', 'x86_64'].map((arch) => {
  const part = path.join(out, `demo-${arch}`);
  run('xcrun', '-sdk', 'iphonesimulator', 'swiftc', '-parse-as-library', '-swift-version', '5', '-O', '-target', `${arch}-apple-ios17.0-simulator`, 'demo/ios/Demo.swift', '-o', part);
  return part;
});
run('lipo', '-create', ...archs, '-output', path.join(app, 'DemoHarbour'));
run('codesign', '--force', '--sign', '-', app);
rmSync(path.join(out, 'demo-harbour-ios.zip'), { force: true });
run('ditto', '-c', '-k', '--keepParent', app, path.join(out, 'demo-harbour-ios.zip'));
console.log(path.join(out, 'demo-harbour-ios.zip'));
