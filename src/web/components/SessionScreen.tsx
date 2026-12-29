import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Capabilities, Command, ConnectionSpeed, DeviceButton, PageDialog, SessionState, Tab } from '../../shared/protocol.ts';
import { api } from '../api.ts';
import { current } from '../memory.ts';
import { t } from '../strings.ts';
import { useLive } from '../useLive.ts';
import { Flag } from './Flag.tsx';
import { Icon, IconButton, type IconName } from './Icon.tsx';
import { LiveView } from './LiveView.tsx';
import { Panels } from './Panels.tsx';

/** An app that is being installed. */
export interface Installing { name: string; work: Promise<void> }

export function SessionScreen({ sessionId, installing: first, onLeave }: { sessionId: string; installing?: Installing | undefined; onLeave: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { session, state, connection, ended, notices, notify, dismiss, hasPicture, noVideo, send } = useLive(sessionId, canvas);
  const [zoom, setZoom] = useState<number | null>(null);
  const [engaged, setEngaged] = useState(false);
  const [installing, setInstalling] = useState(first?.name ?? '');
  const attempt = useCallback((work: Promise<void>) => work.catch((error: Error) => notify({ code: 'commandFailed', detail: error.message })), [notify]);
  // The app may be ready before this screen is connected, so the good news is shown from here.
  useEffect(() => { if (first) void attempt(first.work.then(() => notify({ code: 'appInstalled', detail: first.name }))).then(() => setInstalling('')); }, [first, attempt, notify]);

  const active = state.tabs.find((tab) => tab.active);
  // The page that is open here is the one to try on the next device.
  const page = /^https?:/.test(active?.url ?? '') ? active!.url : '';
  useEffect(() => { if (page) current.url = page; }, [page]);

  if (ended) {
    return (
      <main className="message">
        <h1>{t.ended.title}</h1>
        <p>{t.ended.reasons[ended]}</p>
        <button className="primary" onClick={onLeave} autoFocus>{t.ended.again}</button>
      </main>
    );
  }

  const capabilities = session?.capabilities;
  const device = capabilities?.pointer === 'touch';
  const phone = capabilities?.pointer === 'touch' && capabilities.buttons.length > 0;
  const install = (file: File) => {
    setInstalling(file.name);
    void attempt(api.installApp(sessionId, file)).then(() => setInstalling(''));
  };

  const installs = !!capabilities && capabilities.appTypes.length > 0;
  const hint = capabilities?.keyboard && <span className="hint">{engaged
    ? <span className="keys">{phone ? t.session.keyboardOnPhone : t.session.keyboardOn} <button className="plain" onClick={() => setEngaged(false)}>{t.session.release}</button></span>
    : phone ? t.session.keyboardOffPhone : t.session.keyboardOff}</span>;
  const tools = <>
    {hint}
    {phone && <DeviceButtons buttons={capabilities.buttons} send={send} />}
    {capabilities?.rotate && <IconButton icon="rotate" label={t.session.rotate} onClick={() => send({ type: 'rotate' })} />}
    {capabilities?.resize && <SizeForm key={`${state.viewport.width}x${state.viewport.height}`} {...state.viewport} send={send} />}
    <select aria-label={t.session.zoom} title={t.session.zoom} value={zoom ?? 'fit'} onChange={(event) => setZoom(event.target.value === 'fit' ? null : Number(event.target.value))}>
      <option value="fit">{t.session.fit}</option>{[0.5, 0.75, 1, 1.5].map((value) => <option key={value} value={value}>{value * 100}%</option>)}
    </select>
  </>;

  return (
    <main className={phone ? 'session phone device-frame' : device ? 'session device-frame' : 'session'} onDragOver={(event) => { if (installs) event.preventDefault(); }} onDrop={(event) => { const file = event.dataTransfer.files[0]; if (!installs || !file) return; event.preventDefault(); if (!installing) install(file); }}>
      <div className="bar">
        <IconButton icon="leave" label={t.session.leave} onClick={onLeave} />
        {session && <span className="who"><Flag engine={session.engine} /> <strong>{device ? session.presetLabel : session.targetName}</strong> <span className="quiet">{device ? session.targetName : session.targetVersion.split('.').slice(0, 2).join('.')}</span></span>}
        {capabilities?.url && (capabilities.history ? <Address tab={active} send={send} /> : <OpenLink send={send} />)}
        <span className="grow" />
        {installs && (
          <label className="button">{installing ? t.session.installing : t.session.installApp}
            <input type="file" className="hidden" accept={capabilities.appTypes.join(',')} disabled={!!installing} onChange={(event) => { const file = event.target.files?.[0]; if (file) install(file); event.target.value = ''; }} />
          </label>
        )}
        <IconButton icon="camera" label={t.session.screenshot} onClick={() => void attempt(api.screenshot(sessionId))} />
        <button className="end-session" onClick={() => void attempt(api.end(sessionId))}>{t.session.end}</button>
      </div>
      {capabilities?.tabs && <Tabs tabs={state.tabs} send={send} />}

      <div className="stage">
        <LiveView name={(device ? session?.presetLabel : session?.targetName) ?? ''} canvas={canvas} state={state} zoom={zoom} send={send} keyboard={capabilities?.keyboard ?? false} onEngaged={setEngaged} />
        {!hasPicture && <p className="cover" role={noVideo ? 'alert' : 'status'}>{noVideo ? t.session.noVideo : t.session.waiting}</p>}
        {hasPicture && state.tabs.length === 1 && active?.url === 'about:blank' && !active.title && !active.loading && <p className="cover no-page">{t.session.noPage}</p>}
        {active?.crashed && (
          <div className="cover" role="alert"><h2>{t.session.crashedTitle}</h2><p>{t.session.crashedBody}</p><button className="primary" onClick={() => send({ type: 'history', action: 'reload' })}>{t.session.reload}</button></div>
        )}
        {state.dialogs[0] && <DialogBox key={state.dialogs[0].id} dialog={state.dialogs[0]} send={send} onDone={() => canvas.current?.focus()} />}
        <div className="notices" role="status">
          {connection === 'lost' && <p className="notice">{t.session.reconnecting}</p>}
          {installing && <p className="notice">{t.session.installingName(installing)}</p>}
          {notices.map((notice) => <p key={notice.id} className="notice"><span>{t.notices[notice.code]} {notice.detail && <span className="quiet">{notice.detail}</span>}</span> <button className="plain" aria-label={t.dismiss} title={t.dismiss} onClick={() => dismiss(notice.id)}><Icon name="close" /></button></p>)}
        </div>
      </div>

      {phone && <div className="deck">{tools}</div>}
      {capabilities && <Panels key={String(phone)} capabilities={capabilities} state={state} phone={!!phone} tools={phone ? null : tools} controls={phone ? <PhonePanel capabilities={capabilities} state={state} send={send} /> : null} />}
    </main>
  );
}

function Address({ tab, send }: { tab: Tab | undefined; send: (command: Command) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = tab?.url === 'about:blank' ? '' : tab?.url ?? '';
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    send({ type: 'navigate', url: draft ?? shown });
    setDraft(null);
    (document.activeElement as HTMLElement | null)?.blur();
  };
  const go = (action: 'back' | 'forward' | 'reload') => send({ type: 'history', action });
  return (
    <form className="address-bar" onSubmit={submit}>
      <IconButton icon="back" label={t.session.back} onClick={() => go('back')} />
      <IconButton icon="forward" label={t.session.forward} onClick={() => go('forward')} />
      <IconButton icon="reload" label={t.session.reload} onClick={() => go('reload')} />
      <input type="text" inputMode="url" aria-label={t.session.address} aria-busy={tab?.loading} value={draft ?? shown} onChange={(event) => setDraft(event.target.value)} onFocus={(event) => event.target.select()} onBlur={(event) => { if (!event.relatedTarget) setDraft(null); }} autoComplete="off" autoCapitalize="none" spellCheck={false} />
    </form>
  );
}

/** Phones do not tell which page they show, so this only sends an address or an app link. */
function OpenLink({ send }: { send: (command: Command) => void }) {
  const [draft, setDraft] = useState('');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (draft.trim()) send({ type: 'navigate', url: draft });
  };
  return (
    <form className="address-bar" onSubmit={submit}>
      <input type="text" inputMode="url" aria-label={t.session.link} placeholder={t.session.linkHint} value={draft} onChange={(event) => setDraft(event.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
      <button>{t.session.openLink}</button>
    </form>
  );
}

const BUTTON_ICONS: Record<DeviceButton, IconName> = { back: 'phoneBack', home: 'home', recents: 'recents', power: 'power', volumeUp: 'volumeUp', volumeDown: 'volumeDown' };

function DeviceButtons({ buttons, send }: { buttons: DeviceButton[]; send: (command: Command) => void }) {
  return <span role="group" className="inline" aria-label={t.phone.buttonsLabel}>{buttons.map((button) => <IconButton key={button} icon={BUTTON_ICONS[button]} label={t.phone.buttons[button]} onClick={() => send({ type: 'button', button })} />)}</span>;
}

/** Installed apps, connection and location. */
function PhonePanel({ capabilities, state, send }: { capabilities: Capabilities; state: SessionState; send: (command: Command) => void }) {
  const [remove, setRemove] = useState('');
  /** The speed asked for, and the speed when asking. The phone needs a few seconds to change. */
  const [asked, setAsked] = useState<{ speed: ConnectionSpeed; from: ConnectionSpeed } | null>(null);
  // Forget the request once the phone has changed.
  if (asked && (asked.from !== state.connection || asked.speed === state.connection)) setAsked(null);
  const changing = asked !== null;
  useEffect(() => {
    if (!changing) return;
    // If the phone could not change, show the speed it really has.
    const timer = setTimeout(() => setAsked(null), 20_000);
    return () => clearTimeout(timer);
  }, [changing]);
  const setPlace = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    send({ type: 'location', latitude: Number(form.get('latitude')), longitude: Number(form.get('longitude')) });
  };
  return (
    <div className="phone-panel">
      <section>
        <h2>{t.phone.apps}</h2>
        {state.apps.length === 0 ? <p className="quiet">{capabilities.appTypes.includes('.apk') ? t.phone.noApps : t.phone.noIphoneApps}</p> : (
          <ul className="apps">
            {state.apps.map((app) => (
              <li key={app.id}>
                <span className="grow"><strong>{app.name}</strong> {app.version}<br /><span className="quiet">{app.id}</span></span>
                {(['open', 'stop', 'clear'] as const).map((action) => <button key={action} onClick={() => send({ type: 'app', action, appId: app.id })}>{t.phone.actions[action]}</button>)}
                <button className="danger" onBlur={() => setRemove('')} onClick={() => { if (remove === app.id) send({ type: 'app', action: 'remove', appId: app.id }); setRemove(remove === app.id ? '' : app.id); }}>{remove === app.id ? t.phone.confirmRemove : t.phone.actions.remove}</button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {capabilities.connections.length > 0 && (
        <section>
          <h2 id="connection">{t.phone.connection}</h2>
          <select aria-labelledby="connection" value={changing ? asked.speed : state.connection} disabled={changing} onChange={(event) => {
            const speed = event.target.value as ConnectionSpeed;
            setAsked({ speed, from: state.connection });
            send({ type: 'connection', speed });
          }}>
            {capabilities.connections.map((speed) => <option key={speed} value={speed}>{t.phone.speeds[speed]}</option>)}
          </select>
          <span role="status" className="quiet"> {changing && t.phone.changing}</span>
          <p className="quiet">{t.phone.connectionNote}</p>
        </section>
      )}
      {capabilities.location && (
        <section>
          <h2>{t.phone.location}</h2>
          <form className="row" onSubmit={setPlace}>
            <label className="field short">{t.phone.latitude}<input name="latitude" type="number" step="any" min={-90} max={90} defaultValue={18.95} required /></label>
            <label className="field short">{t.phone.longitude}<input name="longitude" type="number" step="any" min={-180} max={180} defaultValue={72.84} required /></label>
            <button>{t.phone.setLocation}</button>
          </form>
        </section>
      )}
    </div>
  );
}

function Tabs({ tabs, send }: { tabs: Tab[]; send: (command: Command) => void }) {
  return (
    <nav className="tabs" aria-label={t.session.tabs}>
      {tabs.map((tab) => {
        const name = tab.title || (tab.url === 'about:blank' ? t.session.untitled : tab.url);
        return (
          <span key={tab.id} className={tab.active ? 'tab active' : 'tab'}>
            <button className="plain tab-name" aria-current={tab.active ? 'page' : undefined} title={name} onClick={() => send({ type: 'tab', action: 'activate', tabId: tab.id })}>{name}</button>
            <button className="plain" aria-label={t.session.closeTab(name)} onClick={() => send({ type: 'tab', action: 'close', tabId: tab.id })}><Icon name="close" /></button>
          </span>
        );
      })}
      <IconButton icon="plus" label={t.session.newTab} onClick={() => send({ type: 'newTab' })} />
    </nav>
  );
}

function SizeForm({ width, height, send }: { width: number; height: number; send: (command: Command) => void }) {
  const [changed, setChanged] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    send({ type: 'resize', width: Number(form.get('width')), height: Number(form.get('height')) });
  };
  return (
    <form className="inline size" onSubmit={submit} onChange={() => setChanged(true)} aria-label={t.session.size}>
      <input name="width" type="number" min={200} max={3840} defaultValue={width} aria-label={t.start.width} required /> × <input name="height" type="number" min={200} max={3840} defaultValue={height} aria-label={t.start.height} required />
      {changed && <button>{t.session.apply}</button>}
    </form>
  );
}

function DialogBox({ dialog, send, onDone }: { dialog: PageDialog; send: (command: Command) => void; onDone: () => void }) {
  const [text, setText] = useState(dialog.defaultText);
  const first = useRef<HTMLElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const answer = (accept: boolean) => {
    send({ type: 'dialog', dialogId: dialog.id, accept, text });
    onDone();
  };
  return (
    <div className="cover">
      <form role="alertdialog" aria-labelledby="dialog-title" aria-describedby="dialog-text" className="dialog" onSubmit={(event) => { event.preventDefault(); answer(true); }} onKeyDown={(event) => { if (event.key === 'Escape') answer(false); }}>
        <h2 id="dialog-title">{t.dialog[dialog.kind]}</h2>
        <p id="dialog-text">{dialog.message}</p>
        {dialog.kind === 'prompt' && <label className="field">{t.dialog.answer}<input ref={first as React.RefObject<HTMLInputElement>} value={text} onChange={(event) => setText(event.target.value)} /></label>}
        <div className="row end">
          {dialog.kind !== 'alert' && <button type="button" onClick={() => answer(false)}>{t.dialog.cancel}</button>}
          <button ref={dialog.kind === 'prompt' ? undefined : first as React.RefObject<HTMLButtonElement>} className="primary">{t.dialog.ok}</button>
        </div>
      </form>
    </div>
  );
}
