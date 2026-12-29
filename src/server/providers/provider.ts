import type { Readable } from 'node:stream';
import type { Capabilities, Command, ConnectedPhone, ConnectPhone, FrameKind, Installable, InstallJob, InstallRequest, SessionEvent, Target, WaitingDevice } from '../../shared/protocol.ts';

export interface Frame { data: Buffer; width: number; height: number; kind: FrameKind }

export interface StartOptions { targetId: string; presetId?: string; width?: number; height?: number; url?: string }

/** How a provider talks back to the hub. Events are JSON; only pictures and file contents are binary. */
export interface SessionOutput {
  event(event: SessionEvent): void;
  frame(frame: Frame): void;
}

export interface ProviderSession {
  readonly capabilities: Capabilities;
  readonly presetLabel: string;
  /** Must return quickly. Slow work is queued inside the provider and problems are reported as notices. */
  command(command: Command): void;
  /**
   * Present only when the session sends video. Asks for a frame that can be shown without earlier ones,
   * for a new viewer or for one that was too slow and missed some.
   */
  restartVideo?(): void;
  /** A PNG picture of what the session shows now. */
  screenshot(): Promise<Buffer>;
  openDownload(downloadId: string): Promise<Readable>;
  /** Present only when `capabilities.appTypes` is not empty. */
  installApp?(fileName: string, content: Readable): Promise<void>;
  /** Stops everything the session started. Safe to call twice. */
  close(): Promise<void>;
}

/** A source of sessions: local browsers and Android devices now; Selenium and remote workers later. */
export interface SessionProvider {
  readonly id: string;
  targets(): Promise<Target[]>;
  /** Devices that need something from the tester first. */
  waiting?(): Promise<WaitingDevice[]>;
  /** Connects a real phone through the network. */
  connectPhone?(phone: ConnectPhone): Promise<ConnectedPhone>;
  start(options: StartOptions, output: SessionOutput): Promise<ProviderSession>;
  installable?(): Installable[];
  install?(request: InstallRequest): InstallJob;
  installs?(): InstallJob[];
  close?(): Promise<void>;
}

/** An error whose message is safe and useful to show to the tester. */
export class UserError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
