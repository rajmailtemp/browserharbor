import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import jpeg from 'jpeg-js';
import type { Capabilities, Command, Target } from '../src/shared/protocol.ts';
import type { ProviderSession, SessionOutput, SessionProvider, StartOptions } from '../src/server/providers/provider.ts';

const PHONE: Capabilities = { pointer: 'touch', keyboard: true, url: false, tabs: false, resize: false, rotate: true, console: false, network: false, appTypes: ['.apk'], history: false, buttons: [], location: false, connections: [] };

const picture = (width: number, height: number, shade: number) => jpeg.encode({ width, height, data: Buffer.alloc(width * height * 4, shade) }, 50).data;

export class FakePhoneSession implements ProviderSession {
  readonly capabilities = PHONE;
  readonly presetLabel = 'Fake phone';
  readonly commands: Command[] = [];
  readonly apps: { name: string; size: number }[] = [];
  closed = 0;
  videoRestarts = 0;
  size = { width: 360, height: 640 };
  readonly output: SessionOutput;
  constructor(output: SessionOutput) { this.output = output; }

  show(shade = 90): void { this.output.frame({ kind: 0, data: picture(this.size.width, this.size.height, shade), ...this.size }); }
  /** Sends one video frame. Its content does not matter to the server. */
  showVideo(kind: 1 | 2): void { this.output.frame({ kind, data: Buffer.from([kind]), ...this.size }); }
  restartVideo(): void { this.videoRestarts++; }
  command(command: Command): void {
    this.commands.push(command);
    if (command.type !== 'rotate') return;
    this.size = { width: this.size.height, height: this.size.width };
    this.output.event({ type: 'viewport', ...this.size });
    this.show();
  }
  async screenshot(): Promise<Buffer> { return Buffer.from('fake png'); }
  async openDownload(): Promise<Readable> { return Readable.from([Buffer.from('fake file')]); }
  async installApp(name: string, content: Readable): Promise<void> { this.apps.push({ name, size: (await buffer(content)).length }); }
  async close(): Promise<void> { this.closed++; }
}

/** Stands in for the Android provider of phase 2: touch and apps, but no address bar, tabs or console. */
export class FakePhoneProvider implements SessionProvider {
  readonly id = 'fake-phone';
  readonly sessions: FakePhoneSession[] = [];
  startDelay: Promise<void> = Promise.resolve();

  async targets(): Promise<Target[]> {
    return [{ id: 'fake-phone', engine: 'phone', name: 'Fake phone', version: '16', capabilities: PHONE, presets: [{ id: 'screen', label: 'Phone screen', width: 360, height: 640, touch: true }] }];
  }
  async start(_options: StartOptions, output: SessionOutput): Promise<ProviderSession> {
    await this.startDelay;
    const session = new FakePhoneSession(output);
    this.sessions.push(session);
    output.event({ type: 'viewport', ...session.size });
    session.show();
    return session;
  }
}
