import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Capabilities, Command, ConnectionSpeed, DeviceButton, PageDialog, SessionState, Tab } from '../../shared/protocol.ts';
import { api } from '../api.ts';
import { t } from '../strings.ts';
import { useLive } from '../useLive.ts';
import { Flag } from './Flag.tsx';
import { LiveView } from './LiveView.tsx';
import { Panels } from './Panels.tsx';

export function SessionScreen({ sessionId, onLeave }: { sessionId: string; onLeave: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { session, state, connection, ended, notices, notify, dismiss, hasPicture, noVideo, speed, send } = useLive(sessionId, canvas);
  const [zoom, setZoom] = useState<number | null>(null);
  const [engaged, setEngaged] = useState(false);
  const [installing, setInstalling] = useState('');
  const releaseButton = useRef<HTMLButtonElement>(null);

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
  const active = state.tabs.find((tab) => tab.active);
  const device = capabilities?.pointer === 'touch';
  const phone = capabilities?.pointer === 'touch' && capabilities.buttons.length > 0;
  const install = (file: File) => {
    setInstalling(file.name);
    attempt(api.installApp(sessionId, file).finally(() => setInstalling('')));
  };
  const attempt = (work: Promise<void>) => void work.catch((error: Error) => notify({ code: 'commandFailed', detail: error.message }));

  return (
    <main className={phone ? 'session phone' : 'session'}>
      <div className="bar">
        <button onClick={onLeave}>{t.session.leave}</button>
        {session && <span className="who"><Flag engine={session.engine} /> <strong>{device ? session.presetLabel : session.targetName}</strong> <span className="quiet">{device ? session.targetName : session.targetVersion.split('.').slice(0, 2).join('.')}</span></span>}
        {capabilities?.url && (capabilities.history ? <Address tab={active} send={send} /> : <OpenLink send={send} />)}
        <span className="grow" />
        {capabilities && capabilities.appTypes.length > 0 && (
          <label className="button">{installing ? t.session.installing : t.session.installApp}
            <input type="file" className="hidden" accept={capabilities.appTypes.join(',')} disabled={!!installing} onChange={(event) => { const file = event.target.files?.[0]; if (file) install(file); event.target.value = ''; }} />
          </label>
        )}
        <button onClick={() => attempt(api.screenshot(sessionId))}>{t.session.screenshot}</button>
        <button className="danger" onClick={() => attempt(api.end(sessionId))}>{t.session.end}</button>
      </div>
      {capabilities?.tabs && <Tabs tabs={state.tabs} send={send} />}

      <div className={engaged ? 'stage engaged' : 'stage'}>
        <LiveView name={(device ? session?.presetLabel : session?.targetName) ?? ''} canvas={canvas} state={state} zoom={zoom} send={send} keyboard={capabilities?.keyboard ?? false} onEngaged={setEngaged} />
        {!hasPicture && <p className="cover" role={noVideo ? 'alert' : 'status'}>{noVideo ? t.session.noVideo : t.session.waiting}</p>}
        {active?.crashed && (
          <div className="cover" role="alert"><h2>{t.session.crashedTitle}</h2><p>{t.session.crashedBody}</p><button className="primary" onClick={() => send({ type: 'history', action: 'reload' })}>{t.session.reload}</button></div>
        )}
        {state.dialogs[0] && <DialogBox key={state.dialogs[0].id} dialog={state.dialogs[0]} send={send} onDone={() => canvas.current?.focus()} />}
        <div className="notices" role="status">
          {notices.map((notice) => <p key={notice.id} className="notice"><span>{t.notices[notice.code]} {notice.detail && <span className="quiet">{notice.detail}</span>}</span> <button className="plain" onClick={() => dismiss(notice.id)}>{t.dismiss}</button></p>)}
        </div>
      </div>

      <div className="bar status">
        {capabilities?.keyboard && (engaged
          ? <><span className="keys">{phone ? t.session.keyboardOnPhone : t.session.keyboardOn}</span><button ref={releaseButton} onClick={() => setEngaged(false)}>{t.session.release}</button></>
          : <span className="quiet">{phone ? t.session.keyboardOffPhone : t.session.keyboardOff}</span>)}
        <span className="grow" />
        {phone && <DeviceButtons buttons={capabilities.buttons} send={send} />}
        {capabilities?.rotate && <button onClick={() => send({ type: 'rotate' })}>{t.session.rotate}</button>}
        {capabilities?.resize && <SizeForm key={`${state.viewport.width}x${state.viewport.height}`} {...state.viewport} send={send} />}
        <label className="inline">{t.session.zoom}
          <select value={zoom ?? 'fit'} onChange={(event) => setZoom(event.target.value === 'fit' ? null : Number(event.target.value))}>
            <option value="fit">{t.session.fit}</option>{[0.5, 0.75, 1, 1.5].map((value) => <option key={value} value={value}>{value * 100}%</option>)}
          </select>
        </label>
        <span className="speed quiet">{speed.fps > 0 ? t.session.fps(speed.fps) : t.session.still}{speed.delay > 0 && `, ${t.session.delay(speed.delay)}`}</span>
        <span role="status" className={connection === 'lost' ? 'link lost' : 'link'}>{connection === 'open' ? t.session.connected : connection === 'lost' ? t.session.reconnecting : t.loading}</span>
      </div>
      {capabilities && <Panels capabilities={capabilities} state={state} phone={!!phone} controls={phone ? <PhonePanel capabilities={capabilities} state={state} send={send} /> : null} />}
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
      <button type="button" onClick={() => go('back')}>{t.session.back}</button>
      <button type="button" onClick={() => go('forward')}>{t.session.forward}</button>
      <button type="button" onClick={() => go('reload')}>{t.session.reload}</button>
      <input type="text" inputMode="url" aria-label={t.session.address} aria-busy={tab?.loading} value={draft ?? shown} onChange={(event) => setDraft(event.target.value)} onFocus={(event) => event.target.select()} onBlur={(event) => { if (!event.relatedTarget) setDraft(null); }} autoComplete="off" autoCapitalize="none" spellCheck={false} />
      <button>{t.session.go}</button>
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


function DeviceButtons({ buttons, send }: { buttons: DeviceButton[]; send: (command: Command) => void }) {
  return <span role="group" className="inline" aria-label={t.phone.buttonsLabel}>{buttons.map((button) => <button key={button} onClick={() => send({ type: 'button', button })}>{t.phone.buttons[button]}</button>)}</span>;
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
            <button className="plain" aria-label={t.session.closeTab(name)} onClick={() => send({ type: 'tab', action: 'close', tabId: tab.id })}>×</button>
          </span>
        );
      })}
      <button className="plain" onClick={() => send({ type: 'newTab' })}>{t.session.newTab}</button>
    </nav>
  );
}

function SizeForm({ width, height, send }: { width: number; height: number; send: (command: Command) => void }) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    send({ type: 'resize', width: Number(form.get('width')), height: Number(form.get('height')) });
  };
  return (
    <form className="inline size" onSubmit={submit} aria-label={t.session.size}>
      <input name="width" type="number" min={200} max={3840} defaultValue={width} aria-label={t.start.width} required /> × <input name="height" type="number" min={200} max={3840} defaultValue={height} aria-label={t.start.height} required />
      <button>{t.session.apply}</button>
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
