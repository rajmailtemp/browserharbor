import { useCallback, useEffect, useRef, useState } from 'react';
import type { Command, Menu, SessionState } from '../../shared/protocol.ts';
import { t } from '../strings.ts';

const BUTTONS = ['left', 'middle', 'right'] as const;
const RELEASE_MS = 500;
const LINE_PX = 40;
const IGNORED_KEYS = new Set(['Dead', 'Process', 'Unidentified', 'AltGraph', 'CapsLock', 'NumLock']);

interface Props {
  name: string;
  canvas: React.RefObject<HTMLCanvasElement | null>;
  state: SessionState;
  zoom: number | null;
  send: (command: Command) => void;
  keyboard: boolean;
  onEngaged: (engaged: boolean) => void;
}

/** The picture of the remote browser. Sends pointer and keyboard input while it is engaged. */
export function LiveView({ name, canvas, state, zoom, send, keyboard, onEngaged }: Props) {
  const [engaged, setEngaged] = useState(false);
  const pressed = useRef(new Set<string>());
  const lastEscape = useRef(0);
  const waitingMove = useRef<Command | null>(null);
  const waitingWheel = useRef<Extract<Command, { type: 'wheel' }> | null>(null);
  const tick = useRef(0);

  const engage = useCallback((next: boolean) => {
    if (!next) {
      for (const key of pressed.current) send({ type: 'key', action: 'up', key });
      pressed.current.clear();
    }
    setEngaged(next);
    onEngaged(next);
  }, [send, onEngaged]);

  /** Sends at most one move and one scroll for each picture the screen can show. */
  const schedule = useCallback(() => {
    if (tick.current) return;
    tick.current = requestAnimationFrame(() => {
      tick.current = 0;
      if (waitingMove.current) send(waitingMove.current);
      if (waitingWheel.current) send(waitingWheel.current);
      waitingMove.current = waitingWheel.current = null;
    });
  }, [send]);
  useEffect(() => () => cancelAnimationFrame(tick.current), []);

  const position = useCallback((event: { clientX: number; clientY: number }) => {
    const element = canvas.current!;
    const box = element.getBoundingClientRect();
    const limit = (value: number, max: number) => Math.min(max - 1, Math.max(0, value));
    return {
      x: limit(((event.clientX - box.left) / box.width) * element.width, element.width),
      y: limit(((event.clientY - box.top) / box.height) * element.height, element.height),
    };
  }, [canvas]);

  const press = (event: React.PointerEvent<HTMLCanvasElement>, action: 'down' | 'up') => {
    const button = BUTTONS[event.button];
    if (!button) return;
    if (action === 'down') {
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
      engage(true);
    }
    if (waitingMove.current) send(waitingMove.current);
    waitingMove.current = null;
    send({ type: 'pointer', action, button, ...position(event) });
  };

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    // React's wheel handler cannot stop the dashboard itself from scrolling.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_PX : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? element.height : 1;
      const limit = (value: number) => Math.min(5000, Math.max(-5000, value));
      waitingWheel.current = {
        type: 'wheel', ...position(event),
        dx: limit((waitingWheel.current?.dx ?? 0) + event.deltaX * unit), dy: limit((waitingWheel.current?.dy ?? 0) + event.deltaY * unit),
      };
      schedule();
    };
    const onPaste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData('text/plain');
      if (!text || document.activeElement !== element) return;
      event.preventDefault();
      send({ type: 'text', text: text.slice(0, 100_000) });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('paste', onPaste);
    return () => {
      element.removeEventListener('wheel', onWheel);
      document.removeEventListener('paste', onPaste);
    };
  }, [canvas, position, schedule, send]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!keyboard) return;
    if (!engaged) {
      if (event.key === 'Enter') { event.preventDefault(); engage(true); }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!event.repeat && event.timeStamp - lastEscape.current < RELEASE_MS) return engage(false);
      if (!event.repeat) lastEscape.current = event.timeStamp;
    }
    // Leave paste to this computer's browser, which then reports the copied text.
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') return;
    if (event.nativeEvent.isComposing || IGNORED_KEYS.has(event.key)) return;
    event.preventDefault();
    // On many keyboards @ and € need AltGr, which Windows reports as Ctrl+Alt.
    if (event.getModifierState('AltGraph') && [...event.key].length === 1) return send({ type: 'text', text: event.key });
    pressed.current.add(event.key);
    send({ type: 'key', action: 'down', key: event.key });
  };
  const onKeyUp = (event: React.KeyboardEvent) => {
    if (!pressed.current.delete(event.key)) return;
    event.preventDefault();
    send({ type: 'key', action: 'up', key: event.key });
  };

  const { width, height } = state.viewport;
  return (
    <div className="view" style={zoom === null ? { aspectRatio: `${width || 16} / ${height || 9}`, maxWidth: width || undefined, width: `min(100%, calc((100cqh) * ${(width || 16) / (height || 9)}))` } : { width: width * zoom, height: height * zoom }}>
      <canvas
        ref={canvas} tabIndex={0} role="application" aria-label={t.session.screen(name)} className={engaged ? 'engaged' : undefined}
        onPointerDown={(event) => press(event, 'down')} onPointerUp={(event) => press(event, 'up')}
        onPointerMove={(event) => { waitingMove.current = { type: 'pointer', action: 'move', button: 'left', ...position(event) }; schedule(); }}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={onKeyDown} onKeyUp={onKeyUp} onBlur={() => engage(false)}
      />
      {state.menu && <MenuList key={state.menu.id} menu={state.menu} viewport={state.viewport} send={send} onDone={() => canvas.current?.focus()} />}
    </div>
  );
}

function MenuList({ menu, viewport, send, onDone }: { menu: Menu; viewport: { width: number; height: number }; send: (command: Command) => void; onDone: () => void }) {
  const list = useRef<HTMLSelectElement>(null);
  const [value, setValue] = useState(menu.selected);
  useEffect(() => { list.current?.focus(); }, []);
  const choose = (index: number) => {
    send({ type: 'choose', menuId: menu.id, index });
    onDone();
  };
  const percent = (part: number, whole: number) => `${(part / whole) * 100}%`;
  return (
    <select
      ref={list} className="menu" aria-label={t.menu} size={Math.min(10, Math.max(2, menu.options.length))} value={value}
      style={{ left: percent(menu.x, viewport.width), top: percent(menu.y + menu.height, viewport.height), minWidth: percent(menu.width, viewport.width) }}
      onChange={(event) => setValue(Number(event.target.value))}
      onClick={(event) => { if (event.target instanceof HTMLOptionElement && !event.target.disabled) choose(event.target.index); }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); choose(value); }
        if (event.key === 'Escape') { event.preventDefault(); choose(-1); }
      }}
    >
      {menu.options.map((option, index) => <option key={index} value={index} disabled={option.disabled}>{option.label}</option>)}
    </select>
  );
}
