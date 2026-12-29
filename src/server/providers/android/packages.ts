/**
 * Exact versions and checksums, taken from Google's package list. Newer versions are not picked up
 * automatically: a changed emulator can break the prepared phone, so an update is a tested change.
 */
export interface Package { url: string; size: number; sha1: string }

const BASE = 'https://dl.google.com/android/repository/';
export const TERMS = 'https://developer.android.com/studio/terms';

const pack = (file: string, size: number, sha1: string): Package => ({ url: BASE + file, size, sha1 });

const TOOLS: Record<string, Package> = {
  win32: pack('platform-tools_r37.0.3-win.zip', 8_188_601, '7fea85bc18d0480bc81d3603952d666f49496e5a'),
  darwin: pack('platform-tools_r37.0.3-darwin.zip', 16_597_626, 'd48920e2650321710b4d15d3acd9e277d59cd55b'),
  linux: pack('platform-tools_r37.0.3-linux.zip', 9_571_024, 'e1579b288a7ae4e9bc28dedec6a154d78b3c04ed'),
};
const EMULATORS: Record<string, Package> = {
  'win32-x64': pack('emulator-windows_x64-16970787.zip', 456_613_348, '7599293267e61ce67423f87848ff8219da09258b'),
  'darwin-x64': pack('emulator-darwin_x64-16970787.zip', 487_638_528, '8845fc2dd60325425e3013dd0ed2c50e0beb68c0'),
  'darwin-arm64': pack('emulator-darwin_aarch64-16970787.zip', 420_629_851, '3ec739595d44092e835f006d806dd380bc8d6dd7'),
  'linux-x64': pack('emulator-linux_x64-16970787.zip', 350_068_887, '5f7314368fc6c05c937f6991bb4106214dc389e7'),
};
const IMAGES: Record<string, Package & { abi: string }> = {
  x64: { abi: 'x86_64', ...pack('sys-img/google_apis/x86_64-36_r07.zip', 1_895_447_397, 'c6bf44bdcd885bb902b4ba752d111a073ad7a817') },
  arm64: { abi: 'arm64-v8a', ...pack('sys-img/google_apis/arm64-v8a-36_r07.zip', 1_872_691_175, '5a99183b6d924da606260e45fd41a3eb8eca6eb7') },
};

/** Undefined where Google publishes nothing for this kind of computer. */
export const toolsPackage = TOOLS[process.platform];
export const emulatorPackage = EMULATORS[`${process.platform}-${process.arch}`];
export const imagePackage = IMAGES[process.arch];
