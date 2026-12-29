import type { EngineName, Preset } from '../../shared/protocol.ts';
import { Flag } from './Flag.tsx';

/** Screen pixels for each layout point. Phones and tablets share one scale, so their sizes can be compared. */
const HANDHELD = 0.155;
const COMPUTER = 0.1;
const TABLET_FROM = 600;

export type Shape = 'computer' | 'phone' | 'tablet';

const points = (preset: Preset) => ({ width: preset.width / (preset.scale ?? 1), height: preset.height / (preset.scale ?? 1) });

export function shapeOf(preset: Preset): Shape {
  if (!preset.touch) return 'computer';
  const { width, height } = points(preset);
  return Math.min(width, height) >= TABLET_FROM ? 'tablet' : 'phone';
}

/** An outline of the device in its real proportions. */
export function Device({ preset, engine }: { preset: Preset; engine: EngineName }) {
  const shape = shapeOf(preset);
  const { width, height } = points(preset);
  const scale = shape === 'computer' ? COMPUTER : HANDHELD;
  return (
    <span className={`device ${shape}`} aria-hidden="true">
      <span className="device-screen" style={{ width: Math.round(width * scale), height: Math.round(height * scale) }}><Flag engine={engine} /></span>
    </span>
  );
}
