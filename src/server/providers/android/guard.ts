import type { Socket } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { readExactly, type AdbClient } from './adb.ts';

const PACKAGE = /^[A-Za-z][\w]*(\.[\w]+)+$/;
const DONE = 'browserharbor-clean';
/** Packet kinds of adb's shell protocol. */
const Packet = { input: 0, exit: 3, closeInput: 4 } as const;

/**
 * This runs on the phone. It remembers the settings, then waits. When its input closes, for whatever
 * reason (session ended, BrowserHarbor crashed, cable pulled out), it removes what the session added.
 */
const SCRIPT = `trap '' HUP PIPE
auto=$(settings get system accelerometer_rotation)
turn=$(settings get system user_rotation)
wifi=$(settings get global wifi_on)
data=$(settings get global mobile_data)
proxy=$(settings get global http_proxy)
apps=
net=
files=
echo ready
while read -r kind value; do
  case $kind in
    app) apps="$apps $value" ;;
    gone) kept=; for app in $apps; do [ $app = $value ] || kept="$kept $app"; done; apps=$kept ;;
    net) net=1 ;;
    file) files="$files $value" ;;
  esac
done
for app in $apps; do pm uninstall $app; done
for file in $files; do rm -f $file; done
if [ -n "$net" ]; then
  [ "$wifi" = 0 ] || svc wifi enable
  [ "$data" = 0 ] || svc data enable
  settings put global http_proxy :0
  case $proxy in null|:0|'') settings delete global http_proxy ;; *) settings put global http_proxy "$proxy" ;; esac
fi
case $turn in [0-3]) settings put system user_rotation $turn ;; esac
case $auto in [01]) settings put system accelerometer_rotation $auto ;; esac
echo ${DONE}`;

/** Makes sure a phone looks the same after a session as before it. */
export class Guard {
  readonly #socket: Socket;
  private constructor(socket: Socket) { this.#socket = socket; }

  static async start(adb: AdbClient, serial: string): Promise<Guard> {
    const socket = await adb.open(serial, `shell,v2,raw:${SCRIPT}`);
    const head = await readExactly(socket, 5);
    await readExactly(socket, head.readUInt32LE(1));
    return new Guard(socket);
  }

  removeAtEnd(packageName: string): void {
    // The name goes into a script on the phone, so nothing but a normal package name may pass.
    if (!PACKAGE.test(packageName)) throw new Error('This is not a valid package name.');
    this.#tell(`app ${packageName}`);
  }
  alreadyRemoved(packageName: string): void { if (PACKAGE.test(packageName)) this.#tell(`gone ${packageName}`); }
  restoreConnection(): void { this.#tell('net'); }
  deleteAtEnd(file: string): void { this.#tell(`file ${file}`); }

  /** Cleans the phone and waits until that is done. Returns false if the phone did not confirm it. */
  async finish(timeoutMs = 20_000): Promise<boolean> {
    if (this.#socket.destroyed) return false;
    this.#write(Packet.closeInput);
    const confirmed = (async () => {
      let output = '';
      for (;;) {
        const head = await readExactly(this.#socket, 5);
        output += (await readExactly(this.#socket, head.readUInt32LE(1))).toString();
        if (output.includes(DONE)) return true;
        if (head[0] === Packet.exit) return false;
      }
    })().catch(() => false);
    const result = await Promise.race([confirmed, wait(timeoutMs, false, { ref: false })]);
    this.#socket.destroy();
    return result;
  }

  #tell(line: string): void { this.#write(Packet.input, Buffer.from(`${line}\n`)); }

  #write(kind: number, data: Buffer = Buffer.alloc(0)): void {
    const head = Buffer.alloc(5);
    head[0] = kind;
    head.writeUInt32LE(data.length, 1);
    this.#socket.write(Buffer.concat([head, data]));
  }
}
