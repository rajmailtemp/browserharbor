import type { Preset } from '../../../shared/protocol.ts';

interface Model extends Preset { density: number }

const model = (id: string, label: string, width: number, height: number, density: number): Model => ({ id, label, width, height, density, scale: density / 160, touch: true });

/**
 * Screens that the virtual phone can take over. Apps lay themselves out exactly as on that model, because
 * Android tells them its size and density. The system itself stays Google's: a Galaxy here is not Samsung's software.
 * The first one is the emulator's own screen.
 */
export const MODELS: Model[] = [
  model('pixel-7', 'Pixel 7', 1080, 2400, 420),
  model('pixel-10', 'Pixel 10', 1080, 2424, 420),
  model('pixel-10-pro-xl', 'Pixel 10 Pro XL', 1344, 2992, 480),
  model('galaxy-s24', 'Galaxy S24', 1080, 2340, 480),
  model('galaxy-s24-ultra', 'Galaxy S24 Ultra', 1080, 2340, 450),
  model('small', 'Small low-cost phone', 720, 1600, 320),
  model('fold', 'Pixel Fold, open', 2076, 2152, 390),
  model('tablet', 'Pixel Tablet', 1600, 2560, 320),
];

export const presetOf = ({ density: _density, ...preset }: Model): Preset => preset;
