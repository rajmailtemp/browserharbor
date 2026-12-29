import { useEffect, useState } from 'react';
import type { EngineName, Preset } from '../../shared/protocol.ts';
import { t } from '../strings.ts';
import { Device } from './Device.tsx';

export interface Opened { name: string; engine: EngineName; preset: Preset; seconds: number }

/** Shown while a browser or phone starts. The bar follows the usual time, and waits near its end when it takes longer. */
export function Opening({ name, engine, preset, seconds }: Opened) {
  const [passed, setPassed] = useState(0);
  useEffect(() => {
    const from = performance.now();
    const timer = setInterval(() => setPassed((performance.now() - from) / 1000), 200);
    return () => clearInterval(timer);
  }, []);
  const percent = Math.round(100 * (1 - Math.exp((-2.2 * passed) / seconds)));
  return (
    <main className="opening">
      <Device preset={preset} engine={engine} />
      <h1>{t.start.starting(name)}</h1>
      <progress max={100} value={percent} aria-label={t.start.starting(name)} />
      <p className="quiet" role="status">{passed > seconds * 1.6 ? t.start.slow : t.start.usually(seconds)}</p>
    </main>
  );
}
