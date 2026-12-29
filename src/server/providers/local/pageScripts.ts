/** Functions that run inside the tested page. They must not use anything from this file's scope. */

export interface MenuRequest { x: number; y: number; width: number; height: number; selected: number; options: { label: string; disabled: boolean }[] }

/**
 * Drop-down lists are drawn by the operating system, not by the page, so they never
 * appear in the live picture. This catches them and lets the dashboard draw the list.
 */
export function interceptMenus(name: string): void {
  let current: HTMLSelectElement | null = null;
  const report = (window as unknown as Record<string, (request: MenuRequest) => Promise<void>>)[name]!;
  const open = (event: Event) => {
    const list = (event.composedPath()[0] as Element | undefined)?.closest?.('select');
    if (!event.isTrusted || !list || list.disabled || list.multiple || list.size > 1) return;
    event.preventDefault();
    list.focus();
    current = list;
    const box = list.getBoundingClientRect();
    void report({
      x: box.x, y: box.y, width: box.width, height: box.height, selected: list.selectedIndex,
      options: [...list.options].slice(0, 2000).map((option) => ({ label: option.label, disabled: option.disabled || (option.parentElement as HTMLOptGroupElement).disabled === true })),
    });
  };
  window.addEventListener('mousedown', open, true);
  window.addEventListener('keydown', (event) => {
    if (event.key === ' ' || event.key === 'Enter' || event.key === 'F4' || (event.altKey && event.key.startsWith('Arrow'))) open(event);
  }, true);
  Object.defineProperty(window, `${name}_choose`, {
    value: (index: number) => {
      if (!current || index < 0 || index >= current.options.length || index === current.selectedIndex) return;
      current.selectedIndex = index;
      current.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      current.dispatchEvent(new Event('change', { bubbles: true }));
    },
  });
}

/** Scrolls what is under a point. Used for simulated phones in WebKit, which have no mouse wheel. */
export function scrollAt({ x, y, dx, dy }: { x: number; y: number; dx: number; dy: number }): void {
  let element = document.elementFromPoint(x, y);
  while (element && element !== document.body && element !== document.documentElement) {
    const style = getComputedStyle(element);
    const canY = /auto|scroll/.test(style.overflowY) && element.scrollHeight > element.clientHeight;
    const canX = /auto|scroll/.test(style.overflowX) && element.scrollWidth > element.clientWidth;
    const beforeX = element.scrollLeft;
    const beforeY = element.scrollTop;
    if (canX || canY) element.scrollBy(canX ? dx : 0, canY ? dy : 0);
    if (element.scrollLeft !== beforeX || element.scrollTop !== beforeY) return;
    element = element.parentElement;
  }
  window.scrollBy(dx, dy);
}
