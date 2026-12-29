interface Point { x: number; y: number; at: number }
export type Step =
  | { type: 'pointerMove'; duration: number; x: number; y: number }
  | { type: 'pointerDown'; button: 0 }
  | { type: 'pointerUp'; button: 0 }
  | { type: 'pause'; duration: number };

const TAP_DISTANCE = 6;
/** More points than this make the phone slow to answer and do not change the path visibly. */
const MAX_POINTS = 25;
const LONGEST_MS = 10_000;

/**
 * Collects one touch from press to release. The control program on the iPhone takes whole gestures only,
 * so a gesture is played there when the finger is lifted, with the same path and speed.
 */
export class TouchRecorder {
  #points: Point[] = [];
  get active(): boolean { return this.#points.length > 0; }

  down(x: number, y: number, at: number): void { this.#points = [{ x, y, at }]; }
  move(x: number, y: number, at: number): void { if (this.active) this.#points.push({ x, y, at }); }

  up(x: number, y: number, at: number): Step[] | null {
    if (!this.active) return null;
    const points = [...this.#points, { x, y, at }];
    this.#points = [];
    const first = points[0]!;
    const steps: Step[] = [{ type: 'pointerMove', duration: 0, x: first.x, y: first.y }, { type: 'pointerDown', button: 0 }];
    const moved = points.findIndex((point) => Math.hypot(point.x - first.x, point.y - first.y) >= TAP_DISTANCE);
    if (moved < 0) {
      steps.push({ type: 'pause', duration: Math.min(LONGEST_MS, Math.max(40, at - first.at)) });
    } else {
      // Time without movement before a drag is a long press, for example to pick up an icon.
      const held = points[moved]!.at - first.at;
      if (held > 0 && moved > 0) steps.push({ type: 'pause', duration: Math.min(LONGEST_MS, held) });
      const path = points.slice(moved);
      const every = Math.max(1, Math.ceil(path.length / MAX_POINTS));
      let last = points[moved]!.at;
      path.forEach((point, index) => {
        if (index % every !== 0 && index !== path.length - 1) return;
        steps.push({ type: 'pointerMove', duration: Math.min(LONGEST_MS, Math.max(index === 0 ? 10 : 0, point.at - last)), x: point.x, y: point.y });
        last = point.at;
      });
    }
    steps.push({ type: 'pointerUp', button: 0 });
    return steps;
  }
}

/** A quick swipe that scrolls by about the given distance. */
export function wheelSwipe(x: number, y: number, dx: number, dy: number, screen: { width: number; height: number }): Step[] {
  const inside = (value: number, limit: number) => Math.min(limit * 0.85, Math.max(limit * 0.15, value));
  const from = { x: inside(x, screen.width), y: inside(y, screen.height) };
  const to = { x: inside(from.x - dx, screen.width), y: inside(from.y - dy, screen.height) };
  return [
    { type: 'pointerMove', duration: 0, ...from }, { type: 'pointerDown', button: 0 },
    { type: 'pointerMove', duration: 120, ...to },
    // Standing still before letting go stops the page from sliding on.
    { type: 'pause', duration: 60 }, { type: 'pointerUp', button: 0 },
  ];
}

const KEYS: Record<string, string> = { Enter: '\n', Backspace: '\b', Tab: '\t' };
/** What a key types on an iPhone, or an empty string for keys that iPhones do not have. */
export function typedBy(key: string): string { return KEYS[key] ?? ([...key].length === 1 ? key : ''); }
