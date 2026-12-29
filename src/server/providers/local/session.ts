import { randomBytes, randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { Browser, BrowserContext, Dialog, Download, Frame as PageFrame, Page } from 'playwright';
import { FrameKind, type Capabilities, type Command, type ConsoleEntry, type NetworkEntry, type NoticeCode, type Preset } from '../../../shared/protocol.ts';
import { jpegSize } from '../jpeg.ts';
import type { ProviderSession, SessionOutput } from '../provider.ts';
import { UserError } from '../provider.ts';
import type { Family } from './browsers.ts';
import { InputQueue } from './inputQueue.ts';
import { interceptMenus, scrollAt, type MenuRequest } from './pageScripts.ts';
import { isAllowedLocation, normalizeUrl } from './urlPolicy.ts';

const CLOSE_MS = 15_000;
interface TabState { id: string; page: Page; title: string; url: string; crashed: boolean; loading: boolean; readingTitle: boolean; visits: number; lastVisitFailed: boolean; opening: boolean }

export interface LocalSessionOptions {
  browser: Browser;
  context: BrowserContext;
  family: Family;
  preset: Preset;
  capabilities: Capabilities;
  frameQuality: number;
  output: SessionOutput;
}

const TITLE_REFRESH_MS = 1000;
/** How long to wait for an expected picture before restarting the stream, for each attempt. */
const PICTURE_WAITS_MS = [400, 800, 1600, 3200, 5000, 5000, 5000, 5000, 5000, 5000];
const SHAPE_TOLERANCE = 0.02;
/** After this many a wrong picture is better than none. */
const WRONG_PICTURES = 3;
const TAP_DISTANCE = 10;
const DOUBLE_CLICK_MS = 500;
const CONSOLE_LEVELS: Record<string, ConsoleEntry['level']> = { error: 'error', assert: 'error', warning: 'warning', info: 'info', debug: 'debug' };

/** One browser with its own process, cookies and storage. */
export class LocalSession implements ProviderSession {
  readonly capabilities: Capabilities;
  readonly presetLabel: string;
  readonly #o: LocalSessionOptions;
  readonly #tabs: TabState[] = [];
  readonly #dialogs = new Map<string, { dialog: Dialog; tabId: string }>();
  readonly #downloads = new Map<string, Download>();
  readonly #menuName = `__menu_${randomBytes(6).toString('hex')}`;
  readonly #input = new InputQueue(() => this.#notice('inputDropped'));
  #menu: { id: string; frame: PageFrame } | null = null;
  #activeId = '';
  #viewport: { width: number; height: number };
  #cast: { page: Page; key: string } | null = null;
  #castWork: Promise<void> = Promise.resolve();
  #pictureTimer: NodeJS.Timeout | undefined;
  #pictureTurn = 0;
  #wrongPictures = 0;
  #nextEntryId = 1;
  #closing: Promise<void> | null = null;
  #titleTimer: NodeJS.Timeout | undefined;
  #touchStart: { x: number; y: number; lastX: number; lastY: number; moved: boolean } | null = null;
  #lastClick = { x: 0, y: 0, time: 0, count: 0, button: '' };

  constructor(options: LocalSessionOptions) {
    this.#o = options;
    this.capabilities = options.capabilities;
    this.presetLabel = options.preset.label;
    this.#viewport = { width: options.preset.width, height: options.preset.height };
  }

  async start(url: string | undefined): Promise<void> {
    const { browser, context, output } = this.#o;
    browser.on('disconnected', () => {
      if (!this.#closing) output.event({ type: 'ended', reason: 'browserCrashed' });
    });
    this.#watchNetwork(context);
    await context.exposeBinding(this.#menuName, (source, request: MenuRequest) => this.#openMenu(source.frame, request));
    await context.addInitScript(interceptMenus, this.#menuName);
    context.on('page', (page) => this.#addTab(page));
    output.event({ type: 'viewport', ...this.#viewport });
    await context.newPage();
    if (url) this.#navigate(url);
    // Many sites change their title without loading a new page.
    this.#titleTimer = setInterval(() => { if (this.#active) this.#readTitle(this.#active); }, TITLE_REFRESH_MS);
  }

  command(command: Command): void {
    if (this.#closing) return;
    switch (command.type) {
      // These must work while a page dialog is open, and an open dialog blocks normal input.
      case 'dialog': return void this.#answerDialog(command.dialogId, command.accept, command.text);
      case 'navigate': return this.#navigate(command.url);
      case 'history': return this.#history(command.action);
      case 'tab': return command.action === 'activate' ? this.#activate(command.tabId) : this.#closeTab(command.tabId);
      case 'newTab': return void this.#o.context.newPage().catch(() => undefined);
      case 'resize': return this.#resize(command.width, command.height);
      case 'rotate': return this.#resize(this.#viewport.height, this.#viewport.width);
      case 'choose': return this.#choose(command.menuId, command.index);
    }
    const tab = this.#active;
    if (!tab || tab.crashed || this.#dialogs.size > 0) return;
    const { page } = tab;
    switch (command.type) {
      case 'pointer': {
        if (this.#menu && command.action === 'down') this.#closeMenu();
        const run = this.capabilities.pointer === 'touch' ? this.#touch(page, command) : this.#mouse(page, command);
        return this.#input.push(run, command.action === 'move' && this.capabilities.pointer === 'mouse' ? 'move' : null);
      }
      case 'wheel': return this.#input.push(() => this.#scroll(page, command.x, command.y, command.dx, command.dy));
      case 'key': return this.#input.push(() => this.#key(page, command.action, command.key));
      case 'text': return this.#input.push(() => page.keyboard.insertText(command.text));
    }
  }

  async screenshot(): Promise<Buffer> {
    const tab = this.#active;
    if (!tab || tab.crashed) throw new UserError(409, 'noPage', 'There is no working page to take a picture of.');
    if (this.#dialogs.size > 0) throw new UserError(409, 'dialogOpen', 'Answer the page dialog first, then take the screenshot.');
    return tab.page.screenshot({ type: 'png', timeout: 15_000 });
  }

  async openDownload(downloadId: string): Promise<Readable> {
    const download = this.#downloads.get(downloadId);
    if (!download) throw new UserError(404, 'notFound', 'This download does not exist.');
    return download.createReadStream();
  }

  close(): Promise<void> {
    this.#closing ??= (async () => {
      this.#input.clear();
      clearInterval(this.#titleTimer);
      this.#stopExpecting();
      // Rarely, a browser never confirms that it closed. The tester must not wait for it. It ends with BrowserHarbor at the latest.
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([this.#o.browser.close().catch(() => undefined), new Promise((resolve) => { timer = setTimeout(resolve, CLOSE_MS); })]);
      clearTimeout(timer);
    })();
    return this.#closing;
  }

  get #active(): TabState | undefined {
    return this.#tabs.find((tab) => tab.id === this.#activeId);
  }

  // ---- Tabs ----

  #addTab(page: Page): void {
    if (this.#closing) return;
    const tab: TabState = { id: randomUUID(), page, title: '', url: page.url(), crashed: false, loading: false, readingTitle: false, visits: 0, lastVisitFailed: false, opening: false };
    const popup = this.#tabs.length > 0;
    this.#tabs.push(tab);

    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame()) return;
      tab.url = frame.url();
      if (tab.url !== 'about:blank') tab.opening = false;
      if (!isAllowedLocation(tab.url)) {
        this.#notice('urlBlocked', tab.url.slice(0, 200));
        tab.url = 'about:blank';
        void page.goto('about:blank').catch(() => undefined);
      }
      this.#closeMenu();
      this.#refreshTab(tab);
      if (tab.id === this.#activeId) this.#expectPicture();
    });
    page.on('domcontentloaded', () => this.#refreshTab(tab));
    // A new tab's empty first page can finish loading after the visit to the wanted page has begun.
    page.on('load', () => { if (!tab.opening) tab.loading = false; this.#refreshTab(tab); });
    page.on('crash', () => {
      tab.crashed = true;
      tab.loading = false;
      this.#input.clear();
      this.#notice('tabCrashed');
      this.#sendTabs();
    });
    page.on('close', () => this.#removeTab(tab));
    page.on('dialog', (dialog) => this.#openDialog(tab, dialog));
    page.on('download', (download) => void this.#track(download));
    page.on('filechooser', () => this.#notice('fileChooser'));
    page.on('console', (message) => {
      const { url, lineNumber } = message.location();
      this.#log(CONSOLE_LEVELS[message.type()] ?? 'log', message.text(), url ? `${url}:${lineNumber + 1}` : '');
    });
    page.on('pageerror', (error) => this.#log('error', String(error), error.stack?.split('\n')[1]?.trim() ?? ''));

    if (popup) page.opener().then((opener) => { if (opener) this.#notice('popupOpened'); }, () => undefined);
    this.#activate(tab.id);
    this.#refreshTab(tab);
  }

  #removeTab(tab: TabState): void {
    const at = this.#tabs.indexOf(tab);
    if (at < 0) return;
    this.#tabs.splice(at, 1);
    for (const [id, open] of this.#dialogs) if (open.tabId === tab.id) this.#dialogs.delete(id);
    this.#sendDialogs();
    if (this.#closing) return;
    if (this.#tabs.length === 0) return void this.#o.context.newPage().catch(() => undefined);
    if (tab.id === this.#activeId) this.#activate((this.#tabs[at] ?? this.#tabs.at(-1)!).id);
    else this.#sendTabs();
  }

  #activate(tabId: string): void {
    const tab = this.#tabs.find((item) => item.id === tabId);
    if (!tab) return;
    this.#activeId = tab.id;
    this.#closeMenu();
    this.#input.clear();
    this.#sendTabs();
    this.#updateCast();
  }

  #closeTab(tabId: string): void {
    const tab = this.#tabs.find((item) => item.id === tabId);
    if (!tab) return;
    void tab.page.close().catch(() => undefined);
    // A crashed page may never confirm that it closed.
    if (tab.crashed) this.#removeTab(tab);
  }

  #refreshTab(tab: TabState): void {
    this.#sendTabs();
    this.#readTitle(tab);
  }

  /** title() waits while a dialog is open, so nothing may depend on it finishing. */
  #readTitle(tab: TabState): void {
    if (tab.readingTitle || tab.crashed) return;
    tab.readingTitle = true;
    tab.page.title().then((title) => {
      tab.readingTitle = false;
      if (title === tab.title) return;
      tab.title = title;
      this.#sendTabs();
    }, () => { tab.readingTitle = false; });
  }

  #sendTabs(): void {
    this.#o.output.event({ type: 'tabs', tabs: this.#tabs.map(({ id, title, url, crashed, loading }) => ({ id, title, url, crashed, loading, active: id === this.#activeId })) });
  }

  // ---- Navigation ----

  #navigate(input: string): void {
    const tab = this.#active;
    if (!tab) return;
    const url = normalizeUrl(input);
    if (url === null) return this.#notice('urlBlocked', input.slice(0, 200));
    if (tab.crashed) return this.#replaceCrashed(tab, url);
    this.#load(tab, () => tab.page.goto(url, { waitUntil: 'commit', timeout: 30_000 }));
  }

  #history(action: 'back' | 'forward' | 'reload'): void {
    const tab = this.#active;
    if (!tab) return;
    if (tab.crashed) return action === 'reload' ? this.#replaceCrashed(tab, tab.url) : undefined;
    const run = { back: () => tab.page.goBack({ waitUntil: 'commit' }), forward: () => tab.page.goForward({ waitUntil: 'commit' }), reload: () => tab.page.reload({ waitUntil: 'commit' }) }[action];
    this.#load(tab, run);
  }

  #load(tab: TabState, run: () => Promise<unknown>): void {
    const visit = ++tab.visits;
    const afterFailure = tab.lastVisitFailed;
    tab.lastVisitFailed = false;
    tab.loading = tab.opening = true;
    this.#sendTabs();
    run().then((response) => {
      tab.opening = false;
      // Going back or forward with no history changes nothing and never fires "load".
      if (response === null && tab.loading) { tab.loading = false; this.#sendTabs(); }
    }, (error: Error) => {
      const reason = (error.message.split('\n')[0] ?? '').replace(/^page\.\w+: /, '');
      // Firefox reports a port it refuses to use as the page being interrupted by itself.
      const interrupted = /^Navigation to "(.*)" is interrupted by another navigation to "(.*)"/.exec(reason);
      // Firefox shows its error page a little after a visit has failed, which can cancel the next visit.
      const cancelledByErrorPage = interrupted && interrupted[1] !== interrupted[2] && afterFailure && visit === tab.visits;
      if (cancelledByErrorPage && !this.#closing) return this.#load(tab, run);
      if (visit === tab.visits) tab.loading = tab.opening = false;
      this.#sendTabs();
      const expected = interrupted ? interrupted[1] !== interrupted[2] : /download is starting|navigation.*(cancel|abort)|ERR_ABORTED|has been closed|NS_BINDING_ABORTED|frame was detached/i.test(reason);
      if (expected || this.#closing) return;
      tab.lastVisitFailed = true;
      this.#notice('navigationFailed', reason.replace(/ at https?:.*$/, ''));
    });
  }

  /** A crashed page cannot be used again, so it is replaced by a new one. */
  #replaceCrashed(tab: TabState, url: string): void {
    this.#o.context.newPage().then((page) => {
      this.#closeTab(tab.id);
      const fresh = this.#tabs.find((item) => item.page === page);
      if (fresh) this.#load(fresh, () => page.goto(isAllowedLocation(url) ? url : 'about:blank', { waitUntil: 'commit' }));
    }, () => undefined);
  }

  // ---- Picture ----

  #resize(width: number, height: number): void {
    this.#viewport = { width, height };
    this.#closeMenu();
    this.#updateCast();
    this.#o.output.event({ type: 'viewport', width, height });
  }

  /** Points the live picture at the active tab, in full size. Playwright shrinks it unless a size is given. */
  #updateCast(): void {
    this.#castWork = this.#castWork.then(async () => {
      const tab = this.#active;
      if (this.#closing || !tab || tab.crashed) return;
      const { page } = tab;
      const size = this.#viewport;
      const key = `${tab.id}:${size.width}x${size.height}`;
      if (this.#cast?.key === key) return;
      if (this.#cast) await this.#cast.page.screencast.stop().catch(() => undefined);
      this.#cast = null;
      const current = page.viewportSize();
      if (current?.width !== size.width || current.height !== size.height) await page.setViewportSize(size);
      await page.bringToFront();
      await page.screencast.start({
        size, quality: this.#o.frameQuality,
        onFrame: ({ data }) => {
          // The size reported with a picture is in device pixels for simulated phones in WebKit, so use our own.
          if (this.#activeId !== tab.id || size.width !== this.#viewport.width || size.height !== this.#viewport.height) return;
          // The first picture can still show the window before it got its size. The timer then asks for another.
          const real = jpegSize(data);
          if (real && Math.abs((real.width / real.height) * (size.height / size.width) - 1) > SHAPE_TOLERANCE && this.#wrongPictures++ < WRONG_PICTURES) return;
          this.#wrongPictures = 0;
          this.#stopExpecting();
          this.#o.output.frame({ data, ...size, kind: FrameKind.picture });
        },
      });
      this.#cast = { page, key };
    }).catch(() => undefined);
    this.#expectPicture();
  }

  /**
   * Chromium can silently stop sending pictures when a page moves to another process while
   * the stream is starting. If no picture follows a change that must cause one, start again.
   */
  #expectPicture(attempt = 0): void {
    this.#stopExpecting();
    const wait = PICTURE_WAITS_MS[attempt];
    if (wait === undefined) return;
    const turn = this.#pictureTurn;
    // The time only counts from when the stream has started, which can take many seconds on a busy computer.
    void this.#castWork.then(() => {
      if (turn !== this.#pictureTurn || this.#closing) return;
      this.#pictureTimer = setTimeout(() => this.#restartCast(attempt), wait);
    });
  }

  #stopExpecting(): void {
    this.#pictureTurn++;
    clearTimeout(this.#pictureTimer);
  }

  #restartCast(attempt: number): void {
    const stuck = this.#cast;
    this.#castWork = this.#castWork.then(async () => {
      if (!stuck || this.#cast !== stuck) return;
      this.#cast = null;
      await stuck.page.screencast.stop();
    }).catch(() => undefined);
    this.#updateCast();
    this.#expectPicture(attempt + 1);
  }

  // ---- Input ----

  #mouse(page: Page, command: Extract<Command, { type: 'pointer' }>): () => Promise<void> {
    const { action, x, y, button } = command;
    if (action === 'move') return () => page.mouse.move(x, y);
    if (action === 'down') {
      const last = this.#lastClick;
      const now = Date.now();
      const again = now - last.time < DOUBLE_CLICK_MS && last.button === button && Math.hypot(x - last.x, y - last.y) < 5;
      this.#lastClick = { x, y, time: now, button, count: again ? last.count + 1 : 1 };
    }
    const clickCount = this.#lastClick.count;
    return async () => {
      await page.mouse.move(x, y);
      await page.mouse[action]({ button, clickCount });
    };
  }

  /** Turns press, move and release into taps and swipes. */
  #touch(page: Page, { action, x, y }: Extract<Command, { type: 'pointer' }>): () => Promise<void> {
    if (action === 'down') {
      this.#touchStart = { x, y, lastX: x, lastY: y, moved: false };
      return async () => undefined;
    }
    const touch = this.#touchStart;
    if (!touch) return async () => undefined;
    if (!touch.moved && Math.hypot(x - touch.x, y - touch.y) >= TAP_DISTANCE) touch.moved = true;
    if (action === 'up') this.#touchStart = null;
    if (!touch.moved) return action === 'up' ? () => page.touchscreen.tap(x, y) : async () => undefined;
    const dx = touch.lastX - x;
    const dy = touch.lastY - y;
    touch.lastX = x;
    touch.lastY = y;
    return dx || dy ? () => this.#scroll(page, touch.x, touch.y, dx, dy) : async () => undefined;
  }

  async #scroll(page: Page, x: number, y: number, dx: number, dy: number): Promise<void> {
    if (this.#o.family === 'webkit' && this.capabilities.pointer === 'touch') return page.evaluate(scrollAt, { x, y, dx, dy });
    await page.mouse.move(x, y);
    await page.mouse.wheel(dx, dy);
  }

  async #key(page: Page, action: 'down' | 'up', key: string): Promise<void> {
    try {
      await page.keyboard[action](key);
    } catch (error) {
      // Letters that are not on a US keyboard, such as é or ж, are inserted as text.
      if (action === 'down' && [...key].length === 1 && /Unknown key/.test((error as Error).message)) await page.keyboard.insertText(key);
    }
  }

  // ---- Dialogs, menus and downloads ----

  #openDialog(tab: TabState, dialog: Dialog): void {
    this.#dialogs.set(randomUUID(), { dialog, tabId: tab.id });
    this.#input.clear();
    if (tab.id !== this.#activeId) this.#activate(tab.id);
    this.#sendDialogs();
  }

  async #answerDialog(dialogId: string, accept: boolean, text?: string): Promise<void> {
    const open = this.#dialogs.get(dialogId);
    if (!open) return;
    this.#dialogs.delete(dialogId);
    this.#sendDialogs();
    await (accept ? open.dialog.accept(open.dialog.type() === 'prompt' ? text ?? '' : undefined) : open.dialog.dismiss()).catch(() => undefined);
  }

  #sendDialogs(): void {
    this.#o.output.event({
      type: 'dialogs',
      dialogs: [...this.#dialogs].map(([id, { dialog }]) => ({ id, kind: dialog.type() as 'alert', message: dialog.message(), defaultText: dialog.defaultValue() })),
    });
  }

  async #openMenu(frame: PageFrame, request: MenuRequest): Promise<void> {
    let { x, y } = request;
    if (frame.parentFrame()) {
      // Positions inside a frame are relative to it. boundingBox() is measured from the main page.
      const box = await (await frame.frameElement()).boundingBox();
      if (!box) return;
      x += box.x;
      y += box.y;
    }
    if (frame.page() !== this.#active?.page) return;
    this.#menu = { id: randomUUID(), frame };
    this.#o.output.event({ type: 'menu', menu: { ...request, id: this.#menu.id, x, y } });
  }

  #choose(menuId: string, index: number): void {
    const menu = this.#menu;
    if (menu?.id !== menuId) return;
    this.#closeMenu();
    if (index < 0) return;
    const pick = ([name, value]: [string, number]) => (window as unknown as Record<string, (index: number) => void>)[`${name}_choose`]!(value);
    this.#input.push(() => menu.frame.evaluate(pick, [this.#menuName, index] as [string, number]));
  }

  #closeMenu(): void {
    if (!this.#menu) return;
    this.#menu = null;
    this.#o.output.event({ type: 'menu', menu: null });
  }

  async #track(download: Download): Promise<void> {
    const id = randomUUID();
    const name = download.suggestedFilename();
    this.#o.output.event({ type: 'download', download: { id, name, state: 'running' } });
    const failure = await download.failure().catch(() => 'closed');
    if (this.#closing) return;
    if (!failure) this.#downloads.set(id, download);
    this.#o.output.event({ type: 'download', download: { id, name, state: failure ? 'failed' : 'done' } });
  }

  // ---- Reporting ----

  #notice(code: NoticeCode, detail?: string): void {
    this.#o.output.event({ type: 'notice', notice: { code, ...(detail ? { detail } : {}) } });
  }

  #log(level: ConsoleEntry['level'], text: string, source: string): void {
    this.#o.output.event({ type: 'console', entry: { id: this.#nextEntryId++, level, text: text.slice(0, 10_000), source, time: Date.now() } });
  }

  #watchNetwork(context: BrowserContext): void {
    const entries = new WeakMap<object, NetworkEntry>();
    const send = (entry: NetworkEntry) => this.#o.output.event({ type: 'network', entry: { ...entry } });
    context.on('request', (request) => {
      const entry: NetworkEntry = {
        id: this.#nextEntryId++, method: request.method(), url: request.url().slice(0, 2000), kind: request.resourceType(),
        status: null, state: 'pending', durationMs: null, time: Date.now(),
      };
      entries.set(request, entry);
      send(entry);
    });
    context.on('response', (response) => {
      const entry = entries.get(response.request());
      if (entry) entry.status = response.status();
    });
    const finish = (request: object, state: 'done' | 'failed', error?: string) => {
      const entry = entries.get(request);
      if (!entry) return;
      Object.assign(entry, { state, durationMs: Date.now() - entry.time, ...(error ? { error } : {}) });
      send(entry);
    };
    context.on('requestfinished', (request) => finish(request, 'done'));
    context.on('requestfailed', (request) => finish(request, 'failed', request.failure()?.errorText));
  }
}
