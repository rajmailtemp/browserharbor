import type { BrowserContextOptions } from 'playwright';
import type { Preset } from '../../../shared/protocol.ts';
import type { Family } from './browsers.ts';

type Devices = typeof import('playwright').devices;

const DESKTOP: Preset[] = [
  { id: 'desktop', label: 'Desktop', width: 1280, height: 720, touch: false },
  { id: 'laptop', label: 'Laptop', width: 1366, height: 768, touch: false },
  { id: 'full-hd', label: 'Full HD', width: 1920, height: 1080, touch: false },
];

/** Firefox has no device simulation, so it only gets sizes. */
const DEVICE_NAMES: Record<Family, string[]> = {
  chromium: ['Pixel 10', 'Pixel 10 Pro XL', 'Galaxy S24', 'Galaxy A55', 'Galaxy Z Flip 7', 'Galaxy Z Fold 7', 'Galaxy Tab S9'],
  webkit: ['iPhone 17', 'iPhone 17 Pro Max', 'iPhone Air', 'iPhone 16e', 'iPhone SE (3rd gen)', 'iPad Mini', 'iPad (gen 11)'],
  firefox: [],
};

export function presetsFor(family: Family, devices: Devices): Preset[] {
  const simulated = DEVICE_NAMES[family].flatMap((name) => {
    const device = devices[name];
    return device ? [{ id: `device:${name}`, label: name, ...device.viewport, touch: true }] : [];
  });
  return [...DESKTOP, ...simulated];
}

export function contextOptions(preset: Preset, browserVersion: string, devices: Devices): BrowserContextOptions {
  const viewport = { width: preset.width, height: preset.height };
  const device = preset.touch ? devices[preset.id.slice('device:'.length)] : undefined;
  if (!device) return { viewport };
  return {
    viewport, screen: viewport, deviceScaleFactor: device.deviceScaleFactor, isMobile: device.isMobile, hasTouch: device.hasTouch,
    // Report the version that is really running, not the one the preset was written for.
    userAgent: device.userAgent.replace(/Chrome\/[\d.]+/, `Chrome/${browserVersion.split('.')[0]}.0.0.0`),
  };
}
