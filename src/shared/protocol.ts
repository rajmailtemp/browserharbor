/**
 * Everything the dashboard, the hub and the providers say to each other.
 * All of it is plain JSON, so a provider can later run on another computer.
 */
import { z } from 'zod';

const coordinate = z.number().min(-10).max(20_000);
const dimension = z.number().int().min(200).max(3840);
const id = z.string().min(1).max(64);

/** Something the tester does to a session. Providers ignore what they do not support. */
export const Command = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pointer'), action: z.enum(['move', 'down', 'up']), x: coordinate, y: coordinate, button: z.enum(['left', 'middle', 'right']).default('left') }),
  z.object({ type: z.literal('wheel'), x: coordinate, y: coordinate, dx: z.number().min(-5000).max(5000), dy: z.number().min(-5000).max(5000) }),
  z.object({ type: z.literal('key'), action: z.enum(['down', 'up']), key: z.string().min(1).max(32) }),
  z.object({ type: z.literal('text'), text: z.string().min(1).max(100_000) }),
  z.object({ type: z.literal('navigate'), url: z.string().max(8192) }),
  z.object({ type: z.literal('history'), action: z.enum(['back', 'forward', 'reload']) }),
  z.object({ type: z.literal('resize'), width: dimension, height: dimension }),
  z.object({ type: z.literal('rotate') }),
  z.object({ type: z.literal('tab'), action: z.enum(['activate', 'close']), tabId: id }),
  z.object({ type: z.literal('newTab') }),
  z.object({ type: z.literal('dialog'), dialogId: id, accept: z.boolean(), text: z.string().max(10_000).optional() }),
  z.object({ type: z.literal('choose'), menuId: id, index: z.number().int().min(-1).max(10_000) }),
  z.object({ type: z.literal('button'), button: z.enum(['back', 'home', 'recents', 'power', 'volumeUp', 'volumeDown']) }),
  z.object({ type: z.literal('app'), action: z.enum(['open', 'stop', 'clear', 'remove']), appId: z.string().min(1).max(255) }),
  z.object({ type: z.literal('location'), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }),
  z.object({ type: z.literal('connection'), speed: z.enum(['full', '4g', '3g', '2g', 'offline']) }),
]);
export type Command = z.infer<typeof Command>;
type CommandOf<T extends Command['type']> = Extract<Command, { type: T }>;
export type DeviceButton = CommandOf<'button'>['button'];
export type AppAction = CommandOf<'app'>['action'];
export type ConnectionSpeed = CommandOf<'connection'>['speed'];

/** What the dashboard may send over the live connection. */
export const ClientMessage = z.union([
  Command,
  z.object({ type: z.literal('ack'), seq: z.number().int().min(0) }),
  /** Asks for a video frame that can be shown without earlier ones. */
  z.object({ type: z.literal('restartVideo') }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export const CreateSession = z.object({
  targetId: z.string().min(1).max(200),
  presetId: z.string().max(100).optional(),
  width: dimension.optional(),
  height: dimension.optional(),
  url: z.string().max(8192).optional(),
});
export type CreateSession = z.infer<typeof CreateSession>;

export const InstallRequest = z.object({
  engine: z.enum(['chromium', 'firefox', 'webkit', 'chrome', 'androidTools', 'virtualPhone', 'iosTools']),
  version: z.string().regex(/^\d{2,4}(\.\d+){0,3}$/).optional(),
});
export type InstallRequest = z.infer<typeof InstallRequest>;

/** What a session can do. The dashboard shows controls from this and nothing else. */
export interface Capabilities {
  /** 'mouse' has hover and right click; 'touch' does not. */
  pointer: 'mouse' | 'touch';
  keyboard: boolean;
  /** Can open an address. */
  url: boolean;
  /** Knows the current address, and can go back, forward and reload. */
  history: boolean;
  tabs: boolean;
  resize: boolean;
  rotate: boolean;
  console: boolean;
  network: boolean;
  /** File endings of the apps it can install, such as `.apk`. Empty when it cannot. */
  appTypes: string[];
  /** The device's own buttons, such as Home and volume. */
  buttons: DeviceButton[];
  location: boolean;
  /** Connections that can be simulated. Empty when this is not possible. */
  connections: ConnectionSpeed[];
}

export interface Preset {
  id: string;
  label: string;
  width: number;
  height: number;
  touch: boolean;
  /** Pixels of the screen per point of its layout, when width and height are given in pixels. */
  scale?: number;
}

export type EngineName = 'chrome' | 'edge' | 'chromium' | 'firefox' | 'webkit' | 'phone';

/** A browser or device that can run a session right now. */
export interface Target {
  id: string;
  engine: EngineName;
  name: string;
  version: string;
  /** Key of an explanation in the dashboard text, for example that WebKit is not Safari. */
  note?: 'webkit' | 'firefox' | 'pinned' | 'virtualPhone' | 'realPhone' | 'emulator' | 'simulator';
  /** Name of the linked computer that runs it. Missing for this computer. */
  on?: string;
  /** True while a session uses it and it cannot be shared, as with a phone. */
  busy?: boolean;
  presets: Preset[];
  /** Capabilities before a preset is applied. */
  capabilities: Capabilities;
}

/** A phone that is connected but cannot be used yet. */
export interface WaitingDevice { name: string; reason: 'unauthorized' | 'offline' | 'noXcode' }

/** Another computer whose browsers and devices can be used from here. */
export interface Link { id: string; name: string; state: 'connecting' | 'online' | 'offline' }
export interface LinksResponse { linkKey: string; links: Link[] }
export const CreateLink = z.object({ code: z.string().min(1).max(4000) });

/** A real phone in the same Wi-Fi. The phone shows its address, and a code the first time. */
export const ConnectPhone = z.object({
  address: z.string().trim().regex(/^(\d{1,3}(\.\d{1,3}){3}|\[[\da-fA-F:]+\]):\d{2,5}$/),
  code: z.string().trim().regex(/^\d{6}$/).optional(),
});
export type ConnectPhone = z.infer<typeof ConnectPhone>;
/** `paired` means that the phone knows this computer now, but still has to be connected. */
export interface ConnectedPhone { state: 'connected' | 'paired' }

/** Something free that can be downloaded: a browser, or what is needed for phones. */
export interface Installable {
  engine: InstallRequest['engine'];
  name: string;
  /** True when a version number must be given. */
  versioned: boolean;
  sizeMb?: number;
  /** Page with terms that the tester accepts by downloading. */
  terms?: string;
}

export interface InstallJob {
  id: string;
  label: string;
  state: 'running' | 'done' | 'failed';
  percent: number;
  error?: string;
}

export interface Tab { id: string; title: string; url: string; active: boolean; crashed: boolean; loading: boolean }
export interface ConsoleEntry { id: number; level: 'log' | 'info' | 'warning' | 'error' | 'debug'; text: string; source: string; time: number }
export interface NetworkEntry { id: number; method: string; url: string; kind: string; status: number | null; state: 'pending' | 'done' | 'failed'; error?: string; durationMs: number | null; time: number }
export interface PageDialog { id: string; kind: 'alert' | 'confirm' | 'prompt' | 'beforeunload'; message: string; defaultText: string }
export interface InstalledApp { id: string; name: string; version: string }
/** A drop-down list. Browsers draw these outside the page, so the live picture never contains them. */
export interface Menu { id: string; x: number; y: number; width: number; height: number; selected: number; options: { label: string; disabled: boolean }[] }
export interface Download { id: string; name: string; state: 'running' | 'done' | 'failed'; fileId?: string }

export type NoticeCode = 'urlBlocked' | 'navigationFailed' | 'tabCrashed' | 'popupOpened' | 'fileChooser' | 'inputDropped' | 'idleSoon' | 'appInstalled' | 'appCrashed' | 'logSkipped' | 'linkBlocked' | 'commandFailed';
export interface Notice { code: NoticeCode; detail?: string }

export type EndReason = 'closed' | 'idle' | 'browserCrashed' | 'deviceLost' | 'serverStopped';

/** What a provider reports while a session runs. */
export type SessionEvent =
  | { type: 'tabs'; tabs: Tab[] }
  | { type: 'viewport'; width: number; height: number }
  | { type: 'console'; entry: ConsoleEntry }
  | { type: 'network'; entry: NetworkEntry }
  | { type: 'dialogs'; dialogs: PageDialog[] }
  | { type: 'menu'; menu: Menu | null }
  | { type: 'download'; download: Download }
  | { type: 'apps'; apps: InstalledApp[] }
  | { type: 'connection'; speed: ConnectionSpeed }
  | { type: 'notice'; notice: Notice }
  | { type: 'ended'; reason: EndReason };

export interface SessionSummary {
  id: string;
  targetName: string;
  targetVersion: string;
  engine: EngineName;
  presetLabel: string;
  state: 'running' | 'ended';
  endReason: EndReason | null;
  createdAt: number;
  endedAt: number | null;
  capabilities: Capabilities;
}

export interface SessionState {
  tabs: Tab[];
  viewport: { width: number; height: number };
  console: ConsoleEntry[];
  network: NetworkEntry[];
  dialogs: PageDialog[];
  menu: Menu | null;
  downloads: Download[];
  apps: InstalledApp[];
  connection: ConnectionSpeed;
}

/** What the hub sends to the dashboard. Frames are sent separately as binary messages. */
export type ServerMessage = { type: 'snapshot'; session: SessionSummary; state: SessionState } | SessionEvent;

export interface TargetsResponse { targets: Target[]; installable: Installable[]; installs: InstallJob[]; waiting: WaitingDevice[] }
export interface SessionsResponse { sessions: SessionSummary[]; maxSessions: number }

/** Binary frame: sequence number (4 bytes), viewport width (2), viewport height (2), kind (1), then the data. */
export const FRAME_HEADER_BYTES = 9;

/** `picture` is a JPEG. The others are H.264 video in Annex B form: `videoKey` stands alone, `videoDelta` needs every frame since. */
export const FrameKind = { picture: 0, videoKey: 1, videoDelta: 2 } as const;
export type FrameKind = (typeof FrameKind)[keyof typeof FrameKind];

export const HISTORY_LIMIT = 500;

/** Adds a console or network entry, replacing an earlier one with the same id. */
export function upsert<T extends { id: number }>(list: T[], entry: T): T[] {
  const at = list.findLastIndex((item) => item.id === entry.id);
  if (at >= 0) return list.with(at, entry);
  return [...list.slice(-(HISTORY_LIMIT - 1)), entry];
}

/** Applies one event to the known state. The hub and the dashboard both use this, so they cannot disagree. */
export function applyEvent(state: SessionState, event: SessionEvent): SessionState {
  switch (event.type) {
    case 'tabs': return { ...state, tabs: event.tabs };
    case 'viewport': return { ...state, viewport: { width: event.width, height: event.height } };
    case 'console': return { ...state, console: upsert(state.console, event.entry) };
    case 'network': return { ...state, network: upsert(state.network, event.entry) };
    case 'dialogs': return { ...state, dialogs: event.dialogs };
    case 'menu': return { ...state, menu: event.menu };
    case 'download': return { ...state, downloads: [...state.downloads.filter((d) => d.id !== event.download.id), event.download] };
    case 'apps': return { ...state, apps: event.apps };
    case 'connection': return { ...state, connection: event.speed };
    case 'notice':
    case 'ended': return state;
  }
}

export function emptyState(): SessionState {
  return { tabs: [], viewport: { width: 0, height: 0 }, console: [], network: [], dialogs: [], menu: null, downloads: [], apps: [], connection: 'full' };
}
