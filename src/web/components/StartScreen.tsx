import { useCallback, useEffect, useState } from 'react';
import type { InstallRequest, Preset, SessionsResponse, SessionSummary, Target, TargetsResponse } from '../../shared/protocol.ts';
import { api, ApiError } from '../api.ts';
import { addresses, current, rememberAddress } from '../memory.ts';
import { t } from '../strings.ts';
import { Device, shapeOf } from './Device.tsx';
import { Flag } from './Flag.tsx';
import { Icon, IconButton } from './Icon.tsx';
import { Links } from './Links.tsx';
import { Opening, type Opened } from './Opening.tsx';
import type { Installing } from './SessionScreen.tsx';
import { Sheet } from './Sheet.tsx';

const REFRESH_MS = 2000;
const KIND_KEY = 'browserharbor.kind';
/** Usual times until the first picture. */
const BROWSER_SECONDS = 4;
const PHONE_SECONDS = 18;

const KINDS = ['computer', 'phone', 'tablet', 'android', 'iphone'] as const;
type Kind = (typeof KINDS)[number];

interface Props { onOpen: (id: string, installing?: Installing) => void; onLocked: () => void }

const isRunning = (item: SessionSummary) => item.state === 'running';
/** Phones and tablets are known by their own name, computers by their browser. */
const nameOf = (item: SessionSummary) => (item.capabilities.pointer === 'touch' ? item.presetLabel : item.targetName);

export function StartScreen({ onOpen, onLocked }: Props) {
  const [targets, setTargets] = useState<TargetsResponse | null>(null);
  const [sessions, setSessions] = useState<SessionsResponse | null>(null);
  const [offline, setOffline] = useState(false);
  const [opening, setOpening] = useState<Opened | null>(null);
  const [sheet, setSheet] = useState<'add' | 'past' | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [nextTargets, nextSessions] = await Promise.all([api.targets(), api.sessions()]);
      setTargets(nextTargets);
      setSessions(nextSessions);
      setOffline(false);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'unauthorized') onLocked();
      else setOffline(true);
    }
  }, [onLocked]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state changes only after the server answers
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  if (offline) {
    return (
      <main className="message">
        <h1>{t.offline.title}</h1>
        <p>{t.offline.body}</p>
        <button className="primary" onClick={() => void refresh()}>{t.retry}</button>
      </main>
    );
  }
  const running = sessions?.sessions.filter(isRunning) ?? [];
  const past = sessions?.sessions.filter((item) => !isRunning(item)) ?? [];
  const job = targets?.installs.find((item) => item.state === 'running');
  return (
    <>
      {opening && <Opening {...opening} />}
      <main className="harbour" hidden={!!opening}>
        <header className="top">
          <h1 className="brand"><Flag engine="edge" /> {t.appName}</h1>
          <Running sessions={running} onOpen={onOpen} refresh={refresh} />
          {past.length > 0 && <button className="plain" onClick={() => setSheet('past')}>{t.berths.past}</button>}
          {targets && <button className="plain" onClick={() => setSheet('add')}>{job ? t.start.downloading(job.label, job.percent) : t.start.more}</button>}
        </header>
        {targets && sessions
          ? <Quay data={targets} full={running.length >= sessions.maxSessions} onOpen={onOpen} onOpening={setOpening} onAdd={() => setSheet('add')} refresh={refresh} />
          : <p role="status" className="sentence">{t.loading}</p>}
      </main>
      {sheet === 'add' && targets && <Sheet title={t.start.more} onClose={() => setSheet(null)}><OwnPhone refresh={refresh} /><AddBrowsers data={targets} refresh={refresh} /><Links onChange={refresh} /></Sheet>}
      {sheet === 'past' && <Sheet title={t.berths.past} onClose={() => setSheet(null)}><Past sessions={past} /></Sheet>}
    </>
  );
}

/** One thing that can be started with a click. */
interface Choice { target: Target; preset: Preset; name: string; detail: string }

const isPhone = (target: Target) => target.engine === 'phone';
const isAndroid = (target: Target) => isPhone(target) && target.capabilities.appTypes.includes('.apk');
const on = (target: Target) => (target.on ? ` ${t.links.on(target.on)}` : '');

/** Phones and tablets that a browser imitates. Several browsers offer the same ones, so each is shown once. */
function imitated(targets: Target[]): Choice[] {
  const seen = new Set<string>();
  return targets.filter((item) => !isPhone(item) && item.note !== 'pinned')
    .flatMap((target) => target.presets.filter((preset) => preset.touch).map((preset) => ({ target, preset, name: preset.label, detail: `${target.name.replace(/ \(.*/, '')} ${target.version.split('.')[0]}${on(target)}` })))
    .filter(({ target, name }) => { const key = `${name} ${target.on ?? ''}`; return !seen.has(key) && seen.add(key); });
}

/** Whole phones with their own system. A connected phone comes first and keeps its own name. */
function whole(targets: Target[], system: string): Choice[] {
  const isModel = (target: Target) => target.note === 'virtualPhone' || target.note === 'simulator';
  const detail = (target: Target) => (target.busy ? t.start.busy : `${system} ${target.version.split('.')[0]}${on(target)}`);
  return [
    ...targets.filter((target) => !isModel(target)).map((target) => ({ target, preset: target.presets[0]!, name: target.name, detail: detail(target) })),
    ...targets.filter(isModel).flatMap((target) => target.presets.map((preset) => ({ target, preset, name: preset.label, detail: detail(target) }))),
  ];
}

interface QuayProps { data: TargetsResponse; full: boolean; onOpen: Props['onOpen']; onOpening: (opening: Opened | null) => void; onAdd: () => void; refresh: () => Promise<void> }

/** The whole start screen is one sentence: open this page or app, on that device. */
function Quay({ data, full, onOpen, onOpening, onAdd, refresh }: QuayProps) {
  const [picked, setPicked] = useState(() => localStorage.getItem(KIND_KEY) as Kind | null);
  const [url, setUrl] = useState(current.url);
  const [app, setApp] = useState(current.app);
  useEffect(() => { Object.assign(current, { url, app }); }, [url, app]);
  const [sizeId, setSizeId] = useState('');
  const [custom, setCustom] = useState({ width: 1024, height: 768 });
  const [error, setError] = useState('');

  const browsers = data.targets.filter((item) => !isPhone(item));
  const sizes = browsers[0]?.presets.filter((item) => !item.touch) ?? [];
  const size = sizeId === 'custom' ? { id: 'custom', label: t.start.custom, touch: false, ...custom } : sizes.find((item) => item.id === sizeId) ?? sizes[0];
  const small = imitated(data.targets);
  const choices: Record<Kind, Choice[]> = {
    computer: size ? browsers.map((target) => ({ target, preset: size, name: target.name, detail: target.version.split('.').slice(0, 2).join('.') + on(target) })) : [],
    phone: small.filter((item) => shapeOf(item.preset) === 'phone'),
    tablet: small.filter((item) => shapeOf(item.preset) === 'tablet'),
    android: whole(data.targets.filter(isAndroid), 'Android'),
    iphone: whole(data.targets.filter((item) => isPhone(item) && !isAndroid(item)), 'iOS'),
  };
  // An app file already tells which phones can run it.
  const kinds: readonly Kind[] = !app ? KINDS : /\.apk$/i.test(app.name) ? ['android'] : ['iphone'];
  const kind = kinds.find((item) => item === picked) ?? kinds.find((item) => choices[item].length > 0) ?? kinds[0]!;
  const shown = choices[kind];
  const first = shown.find((item) => !item.target.busy);
  const next = app ? t.start.next.app : url.trim() && first ? t.start.next.page(first.name) : kind === 'android' || kind === 'iphone' ? t.start.next.emptyApps : t.start.next.empty;

  const start = async ({ target, preset, name }: Choice) => {
    setError('');
    onOpening({ name, engine: target.engine, preset, seconds: isPhone(target) ? PHONE_SECONDS : BROWSER_SECONDS });
    try {
      const { id } = await api.create({ targetId: target.id, ...(preset.id === 'custom' ? custom : { presetId: preset.id }), ...(!app && url.trim() ? { url } : {}) });
      if (!app && url.trim()) rememberAddress(url.trim());
      onOpen(id, app ? { name: app.name, work: api.installApp(id, app) } : undefined);
    } catch (cause) {
      setError((cause as Error).message || t.offline.title);
      onOpening(null);
      void refresh();
    }
  };
  const choose = (next: Kind) => {
    localStorage.setItem(KIND_KEY, next);
    setPicked(next);
    setError('');
  };

  return (
    <div className="open" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) setApp(file); }}>
      <form className="sentence" onSubmit={(event) => { event.preventDefault(); if (first && !full) void start(first); }}>
        <div className="line">
          <span className="word">{t.start.open}</span>
          {app
            ? <span className="chosen"><span>{app.name}</span><IconButton icon="close" label={t.start.removeApp} onClick={() => setApp(null)} /></span>
            : <input value={url} onChange={(event) => setUrl(event.target.value)} onFocus={(event) => event.target.select()} list="addresses" type="text" inputMode="url" aria-label={t.start.url} placeholder={t.start.urlPlaceholder} autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus />}
          <label className="button">{app ? t.start.otherApp : t.start.chooseApp}
            <input type="file" className="hidden" accept=".apk,.zip,.tar.gz,.tgz,.ipa" onChange={(event) => { const file = event.target.files?.[0]; if (file) setApp(file); event.target.value = ''; }} />
          </label>
        </div>
        <div className="line">
          <span className="word">{t.start.on}</span>
          <span className="kinds" role="group" aria-label={t.start.device}>{kinds.map((item) => <button key={item} type="button" className={choices[item].length > 0 ? 'kind' : 'kind empty'} aria-pressed={kind === item} onClick={() => choose(item)}>{t.start.kinds[item].word}</button>)}</span>
        </div>
        <datalist id="addresses">{addresses().map((item) => <option key={item} value={item} />)}</datalist>
        {shown.length > 0 && !full && <p className="next">{next}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {full && <p className="error">{t.berths.full}</p>}
        {data.waiting.map((device) => <p key={device.name} className="error">{t.start.waitingDevice[device.reason](device.name)}</p>)}
      </form>

      <section className="quay" aria-label={t.start.kinds[kind].title}>
        {shown.length > 0 && (
          <ul className="line-up">
            {shown.map((choice) => (
              <li key={`${choice.target.id} ${choice.preset.id}`}>
                <button type="button" disabled={full || choice.target.busy} title={choice.target.note && t.notes[choice.target.note]} onClick={() => void start(choice)}>
                  <Device preset={choice.preset} engine={choice.target.engine} />
                  <span className="device-name">{choice.name}</span>
                  <span className="device-detail">{choice.detail}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="about">
          {shown.length === 0 ? <><p>{t.start.kinds[kind].none}</p><button type="button" onClick={onAdd}>{t.start.more}</button></>
            : kind !== 'computer' ? <p>{t.start.kinds[kind].about}{(kind === 'phone' || kind === 'tablet') && ` ${shown.some((item) => item.target.engine === 'webkit') ? t.start.safari : t.start.noSafari}`}</p>
              : <>
                <label className="inline">{t.start.screen}
                  <select value={size!.id} onChange={(event) => setSizeId(event.target.value)}>
                    {sizes.map((item) => <option key={item.id} value={item.id}>{item.label}, {item.width} × {item.height}</option>)}
                    <option value="custom">{t.start.custom}</option>
                  </select>
                </label>
                {sizeId === 'custom' && (['width', 'height'] as const).map((side) => <label key={side} className="inline">{t.start[side]}<input className="short" type="number" min={200} max={3840} value={custom[side]} onChange={(event) => setCustom({ ...custom, [side]: Number(event.target.value) })} /></label>)}
              </>}
        </div>
      </section>
    </div>
  );
}

/** Connects a real phone in the same Wi-Fi. */
function OwnPhone({ refresh }: { refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const read = (name: string) => String(new FormData(form).get(name)).trim();
    setBusy(true);
    setMessage(null);
    try {
      const { state } = await api.connectPhone({ address: read('address'), ...(read('code') ? { code: read('code') } : {}) });
      setMessage({ text: t.ownPhone[state] });
      form.reset();
      await refresh();
    } catch (error) {
      setMessage({ text: (error as Error).message, bad: true });
    }
    setBusy(false);
  };
  return (
    <section className="own-phone">
      <h3>{t.ownPhone.title}</h3>
      <p className="quiet">{t.ownPhone.intro}</p>
      <ol>
        <li>{t.ownPhone.step1}</li>
        <li>{t.ownPhone.step2}
          <form className="row" onSubmit={(event) => void submit(event)}>
            <label className="field">{t.ownPhone.address}<input name="address" placeholder="192.168.1.5:37123" pattern="[\d.]+:\d{2,5}" required autoComplete="off" /></label>
            <label className="field short">{t.ownPhone.code}<input name="code" placeholder="123456" pattern="\d{6}" inputMode="numeric" autoComplete="off" /></label>
            <button className="primary" disabled={busy}>{busy ? t.ownPhone.connecting : t.ownPhone.connect}</button>
          </form>
        </li>
      </ol>
      {message && <p className={message.bad ? 'error' : undefined} role={message.bad ? 'alert' : 'status'}>{message.text}</p>}
    </section>
  );
}

function AddBrowsers({ data, refresh }: { data: TargetsResponse; refresh: () => Promise<void> }) {
  const [version, setVersion] = useState('');
  const [error, setError] = useState('');
  if (data.installable.length === 0) return null;

  const install = async (request: InstallRequest) => {
    setError('');
    await api.install(request).catch((cause: Error) => setError(cause.message));
    await refresh();
  };
  const jobs = data.installs.filter((job) => job.state !== 'done');
  const phones = data.installable.filter((item) => item.terms);
  const running = new Set(jobs.filter((job) => job.state === 'running').map((job) => job.label));

  return (
    <section>
      <div className="row">
        {data.installable.filter((item) => !item.versioned && !item.terms).map((item) => (
          <button key={item.engine} type="button" disabled={running.has(item.name)} onClick={() => void install({ engine: item.engine })}>{t.start.download(item.name)}</button>
        ))}
        {data.installable.some((item) => item.versioned) && (
          <form className="row" onSubmit={(event) => { event.preventDefault(); void install({ engine: 'chrome', version }); }}>
            <label className="field older">{t.start.olderChrome}
              <input value={version} onChange={(event) => setVersion(event.target.value)} placeholder={t.start.olderHint} pattern="\d{2,4}(\.\d+){0,3}" required inputMode="decimal" />
            </label>
            <button>{t.start.download(version ? `Chrome ${version}` : 'Chrome')}</button>
          </form>
        )}
      </div>
      {phones.length > 0 && (
        <div className="field">
          <div className="row">{phones.map((item) => <button key={item.engine} type="button" disabled={running.has(item.name)} onClick={() => void install({ engine: item.engine })}>{t.start.downloadSize(item.name, item.sizeMb ?? 0)}</button>)}</div>
          <p className="quiet">{t.start.terms} <a href={phones[0]!.terms} target="_blank" rel="noreferrer">{t.start.termsLink}</a></p>
        </div>
      )}
      <div role="status">
        {jobs.map((job) => job.state === 'running'
          ? <p key={job.id}><progress max={100} value={job.percent} aria-hidden="true" /> {job.percent >= 85 && phones.some((item) => item.name === job.label) ? t.start.preparing(job.label) : t.start.downloading(job.label, job.percent)}</p>
          : <p key={job.id} className="error">{t.start.downloadFailed(job.label, job.error ?? '')}</p>)}
        {error && <p className="error">{error}</p>}
      </div>
    </section>
  );
}

/** Sessions that are open now. */
function Running({ sessions, onOpen, refresh }: { sessions: SessionSummary[]; onOpen: Props['onOpen']; refresh: () => Promise<void> }) {
  const end = async (id: string) => {
    await api.end(id).catch(() => undefined);
    await refresh();
  };
  return (
    <ul className="berths" aria-label={t.berths.title}>
      {sessions.map((item) => (
        <li key={item.id}>
          <button onClick={() => onOpen(item.id)}>{t.berths.open(nameOf(item))}</button>
          <button className="icon-button" onClick={() => void end(item.id)} aria-label={t.berths.end(nameOf(item))} title={t.berths.end(nameOf(item))}><Icon name="close" /></button>
        </li>
      ))}
    </ul>
  );
}

const PAST_SHOWN = 12;

function Past({ sessions }: { sessions: SessionSummary[] }) {
  return (
    <ul className="past">
      {sessions.slice(0, PAST_SHOWN).map((item) => (
        <li key={item.id}>
          <Flag engine={item.engine} />
          <span><strong>{nameOf(item)}</strong>, {t.berths.minutes(Math.round(((item.endedAt ?? item.createdAt) - item.createdAt) / 60_000))}<br /><span className="quiet">{item.endReason && t.ended.reasons[item.endReason]}</span></span>
        </li>
      ))}
    </ul>
  );
}
