/**
 * Builds demo/android into demo/demo-harbour.apk. Only needed after changing the app itself:
 * the built file is kept in the repository so that testers need no Android tools.
 *
 * Needs JAVA_HOME (17 or newer) and ANDROID_HOME with platform 36 and build-tools 36.0.0.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const { JAVA_HOME, ANDROID_HOME } = process.env;
if (!JAVA_HOME || !ANDROID_HOME) throw new Error('Set JAVA_HOME and ANDROID_HOME first.');
const exe = process.platform === 'win32' ? '.exe' : '';
const java = (name: string) => path.join(JAVA_HOME, 'bin', name + exe);
const tools = path.join(ANDROID_HOME, 'build-tools', '36.0.0');
const platform = path.join(ANDROID_HOME, 'platforms', 'android-36', 'android.jar');
const source = path.resolve('demo/android');
const work = mkdtempSync(path.join(tmpdir(), 'bh-app-'));
const run = (file: string, args: string[]) => execFileSync(file, args, { stdio: 'inherit', cwd: work });

try {
  mkdirSync(path.join(work, 'classes'));
  run(path.join(tools, `aapt2${exe}`), ['link', '-o', 'app.apk', '-I', platform, '--manifest', path.join(source, 'AndroidManifest.xml')]);
  run(java('javac'), ['--release', '11', '-Xlint:-options', '-classpath', platform, '-d', 'classes', path.join(source, 'src/org/browserharbor/demo/MainActivity.java')]);
  const classes = readdirSync(path.join(work, 'classes'), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.class')).map((name) => path.join('classes', name));
  run(java('java'), ['-cp', path.join(tools, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--release', '--min-api', '24', '--lib', platform, '--output', '.', ...classes]);
  run(java('jar'), ['uf', 'app.apk', 'classes.dex']);
  run(path.join(tools, `zipalign${exe}`), ['-f', '4', 'app.apk', 'aligned.apk']);

  // A throw-away key is enough: the app is only ever installed for a test.
  const key = path.resolve('.cache/demo-app.keystore');
  mkdirSync(path.dirname(key), { recursive: true });
  if (!existsSync(key)) run(java('keytool'), ['-genkeypair', '-keystore', key, '-storepass', 'android', '-alias', 'demo', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=BrowserHarbor demo']);
  run(java('java'), ['-jar', path.join(tools, 'lib', 'apksigner.jar'), 'sign', '--ks', key, '--ks-pass', 'pass:android', '--v4-signing-enabled', 'false', '--out', path.resolve('demo/demo-harbour.apk'), 'aligned.apk']);
  console.log('Built demo/demo-harbour.apk');
} finally {
  rmSync(work, { recursive: true, force: true });
}
