import type { DeviceButton } from '../../../shared/protocol.ts';

/** Key names of a web page, and the numbers Android uses for the same keys. */
const NAMED: Record<string, number> = {
  Enter: 66, Backspace: 67, Tab: 61, Escape: 111, Delete: 112, Insert: 124, ' ': 62,
  ArrowUp: 19, ArrowDown: 20, ArrowLeft: 21, ArrowRight: 22, Home: 122, End: 123, PageUp: 92, PageDown: 93,
  Shift: 59, Control: 113, Alt: 57, Meta: 117, ContextMenu: 82,
  F1: 131, F2: 132, F3: 133, F4: 134, F5: 135, F6: 136, F7: 137, F8: 138, F9: 139, F10: 140, F11: 141, F12: 142,
};
const MODIFIERS: Record<string, number> = { Shift: 0x1 | 0x40, Alt: 0x2 | 0x10, Control: 0x1000 | 0x2000, Meta: 0x10000 | 0x20000 };

export const BUTTONS: Record<DeviceButton, number> = { back: 4, home: 3, recents: 187, power: 26, volumeUp: 24, volumeDown: 25 };

export interface KeyTarget { key(action: 'down' | 'up', keycode: number, modifiers: number): void; text(text: string): unknown }

/** Turns key presses in the dashboard into Android keys and typed text. */
export class Keyboard {
  #modifiers = 0;
  readonly #down = new Set<number>();
  readonly #target: KeyTarget;
  constructor(target: KeyTarget) { this.#target = target; }

  key(action: 'down' | 'up', key: string): void {
    const modifier = MODIFIERS[key];
    if (modifier) this.#modifiers = action === 'down' ? this.#modifiers | modifier : this.#modifiers & ~modifier;
    const named = NAMED[key];
    if (named !== undefined && key !== ' ') return this.#press(action, named);

    // With Ctrl, Alt or Meta a letter is a shortcut such as "select all"; otherwise it is text.
    const letter = /^[a-z]$/i.test(key) ? key.toLowerCase().charCodeAt(0) - 97 + 29 : /^\d$/.test(key) ? Number(key) + 7 : undefined;
    const shortcut = (this.#modifiers & ~MODIFIERS.Shift!) !== 0;
    if (letter !== undefined && (shortcut || (action === 'up' && this.#down.has(letter)))) return this.#press(action, letter);
    if (action === 'down' && [...key].length === 1) this.#target.text(key);
  }

  #press(action: 'down' | 'up', keycode: number): void {
    if (action === 'down') this.#down.add(keycode);
    else if (!this.#down.delete(keycode)) return;
    this.#target.key(action, keycode, this.#modifiers);
  }
}
