import type { EngineName, Preset } from '../../shared/protocol.ts';
import { Flag } from './Flag.tsx';

/** Screen pixels for each layout point. Phones and tablets share one scale, so their sizes can be compared. */
const HANDHELD = 0.19;
const COMPUTER = 0.13;
const WIDEST_COMPUTER = 170;
const TABLET_FROM = 600;

export type Shape = 'computer' | 'phone' | 'tablet';

const points = (preset: Preset) => ({ width: preset.width / (preset.scale ?? 1), height: preset.height / (preset.scale ?? 1) });

export function shapeOf(preset: Preset): Shape {
  if (!preset.touch) return 'computer';
  const { width, height } = points(preset);
  return Math.min(width, height) >= TABLET_FROM ? 'tablet' : 'phone';
}

/** An outline of the device in its real proportions. While it starts, water rises in it. */
export function Device({ preset, engine, filled }: { preset: Preset; engine: EngineName; filled?: number }) {
  const shape = shapeOf(preset);
  const { width, height } = points(preset);
  const scale = shape === 'computer' ? Math.min(COMPUTER, WIDEST_COMPUTER / width) : HANDHELD;
  return (
    <span className={`device ${shape}`} aria-hidden="true">
      <span className="device-screen" style={{ width: Math.round(width * scale), height: Math.round(height * scale) }}>
        {filled !== undefined && <span className="tide" style={{ height: `${filled}%` }} />}
        <Flag engine={engine} />
      </span>
    </span>
  );
}
