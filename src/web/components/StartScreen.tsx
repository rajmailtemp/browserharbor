import { useCallback, useEffect, useState } from 'react';
import type { InstallRequest, Preset, SessionsResponse, SessionSummary, Target, TargetsResponse } from '../../shared/protocol.ts';
import { api, ApiError } from '../api.ts';
import { t } from '../strings.ts';
import { Device, shapeOf } from './Device.tsx';
import { Flag } from './Flag.tsx';
import { Links } from './Links.tsx';
import { Opening, type Opened } from './Opening.tsx';

const REFRESH_MS = 2000;
const MODE_KEY = 'browserharbor.mode';
/** Usual times until the first picture, for the progress bar. */
const BROWSER_SECONDS = 4;
const PHONE_SECONDS = 18;

type Mode = 'website' | 'app';

interface Props { onOpen: (id: string) => void; onLocked: () => void }

export function StartScreen({ onOpen, onLocked }: Props) {
  const [targets, setTargets] = useState<TargetsResponse | null>(null);
  const [sessions, setSessions] = useState<SessionsResponse | null>(null);
  const [offline, setOffline] = useState(false);
  const [opening, setOpening] = useState<Opened | null>(null);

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
  return (
    <>
      {opening && <Opening {...opening} />}
      <main className="start" hidden={!!opening}>
        <header className="brand"><Flag engine="edge" /> {t.appName}{sessions && <span className="quiet in-use">{t.berths.count(sessions.sessions.filter((item) => item.state === 'running').length, sessions.maxSessions)}</span>}</header>
        {targets && sessions ? <>
          <Running data={sessions} onOpen={onOpen} refresh={refresh} />
          <Gallery data={targets} full={sessions.sessions.filter((item) => item.state === 'running').length >= sessions.maxSessions} onOpen={onOpen} onOpening={setOpening} refresh={refresh} />
          <AddBrowsers data={targets} refresh={refresh} />
          <Links onChange={refresh} />
          <Past data={sessions} />
        </> : <p role="status">{t.loading}</p>}
      </main>
    </>
  );
}

/** One thing that can be started with a click. */
interface Choice { target: Target; preset: Preset; name: string; detail: string }

const detailOf = (target: Target) => (target.engine === 'phone' ? (target.note === 'simulator' ? 'iOS' : 'Android') : target.name) + ` ${target.version.split('.')[0]}` + (target.on ? ` ${t.links.on(target.on)}` : '');

/** Phones and tablets that a browser imitates. Several browsers offer the same ones, so each is shown once. */
function imitated(targets: Target[]): Choice[] {
  const seen = new Set<string>();
  return targets.filter((item) => item.engine !== 'phone' && item.note !== 'pinned').flatMap((target) => target.presets.filter((preset) => preset.touch).map((preset) => ({ target, preset, name: preset.label, detail: detailOf(target) })))
    .filter(({ target, name }) => { const key = `${name} ${target.on ?? ''}`; return !seen.has(key) && seen.add(key); });
}

function Gallery({ data, full, onOpen, onOpening, refresh }: { data: TargetsResponse; full: boolean; onOpen: (id: string) => void; onOpening: (opening: Opened | null) => void; refresh: () => Promise<void> }) {
  const [picked, setPicked] = useState(() => localStorage.getItem(MODE_KEY) as Mode | null);
  const [url, setUrl] = useState('');
  const [sizeId, setSizeId] = useState('');
  const [custom, setCustom] = useState({ width: 1024, height: 768 });
  const [error, setError] = useState('');

  const browsers = data.targets.filter((item) => item.engine !== 'phone');
  const phones = data.targets.filter((item) => item.engine === 'phone');
  const mode: Mode = browsers.length === 0 && phones.length > 0 ? 'app' : picked ?? 'website';

  const start = async ({ target, preset, name }: Choice, size: { presetId: string } | { width: number; height: number } = { presetId: preset.id }) => {
    setError('');
    onOpening({ name, engine: target.engine, preset, seconds: target.engine === 'phone' ? PHONE_SECONDS : BROWSER_SECONDS });
    try {
      onOpen((await api.create({ targetId: target.id, ...size, ...(mode === 'website' && url.trim() ? { url } : {}) })).id);
    } catch (cause) {
      setError((cause as Error).message || t.offline.title);
      onOpening(null);
      void refresh();
    }
  };
  const choose = (next: Mode) => {
    localStorage.setItem(MODE_KEY, next);
    setPicked(next);
    setError('');
  };

  const simulated = imitated(data.targets);
  const own = phones.flatMap((target): Choice[] => (target.note === 'virtualPhone' || target.note === 'simulator'
    ? target.presets.map((preset) => ({ target, preset, name: preset.label, detail: detailOf(target) }))
    : [{ target, preset: target.presets[0]!, name: target.name, detail: target.busy ? t.start.busy : detailOf(target) }]));
  const models = own.filter((item) => item.target.note === 'virtualPhone' || item.target.note === 'simulator');
  const connected = own.filter((item) => !models.includes(item));
  const sizes = browsers[0]?.presets.filter((item) => !item.touch) ?? [];
  const size = sizeId === 'custom' ? { id: 'custom', label: t.start.custom, touch: false, ...custom } : sizes.find((item) => item.id === sizeId) ?? sizes[0];
  const computers = size ? browsers.map((target): Choice => ({ target, preset: size, name: target.name, detail: target.version.split('.').slice(0, 2).join('.') + (target.on ? ` ${t.links.on(target.on)}` : '') })) : [];
  const startComputer = (choice: Choice) => void start(choice, sizeId === 'custom' ? custom : { presetId: choice.preset.id });
  const row = (title: string, choices: Choice[], note?: string) => choices.length > 0 && <Row title={title} note={note} choices={choices} disabled={full} onStart={(choice) => void start(choice)} />;

  return (
    <section className="gallery">
      <h1>{t.start.title}</h1>
      <div className="modes" role="group" aria-label={t.start.title}>
        {(['website', 'app'] as const).map((item) => <button key={item} type="button" aria-pressed={mode === item} onClick={() => choose(item)}>{t.start.modes[item]}</button>)}
      </div>
      {mode === 'website' && (
        <form onSubmit={(event) => { event.preventDefault(); if (computers[0] && !full) startComputer(computers[0]); }}><label className="field address">{t.start.url}
          <input value={url} onChange={(event) => setUrl(event.target.value)} type="text" inputMode="url" placeholder={t.start.urlPlaceholder} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        </label></form>
      )}
      <p className="lead">{mode === 'website' ? t.start.howWebsite : t.start.howApp}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {full && <p className="error">{t.berths.full}</p>}
      {data.waiting.map((device) => <p key={device.name} className="error">{t.start.waitingDevice[device.reason](device.name)}</p>)}

      {mode === 'website' ? <>
        {browsers.length === 0 && <p>{t.start.none}</p>}
        {size && (
          <Row title={t.start.groups.computers} disabled={full} choices={computers} onStart={startComputer}>
            <div className="row">
              <label className="inline">{t.start.screen}
                <select value={size.id} onChange={(event) => setSizeId(event.target.value)}>
                  {sizes.map((item) => <option key={item.id} value={item.id}>{item.label}, {item.width} × {item.height}</option>)}
                  <option value="custom">{t.start.custom}</option>
                </select>
              </label>
              {sizeId === 'custom' && (['width', 'height'] as const).map((side) => <label key={side} className="inline">{t.start[side]}<input className="short" type="number" min={200} max={3840} value={custom[side]} onChange={(event) => setCustom({ ...custom, [side]: Number(event.target.value) })} /></label>)}
            </div>
          </Row>
        )}
        {row(t.start.groups.phones, simulated.filter((item) => shapeOf(item.preset) === 'phone'), t.start.imitatedNote)}
        {row(t.start.groups.tablets, simulated.filter((item) => shapeOf(item.preset) === 'tablet'))}
        {row(t.start.groups.ownBrowser, [...connected, ...models], t.start.ownBrowserNote)}
      </> : <>
        {phones.length === 0 && <p>{t.start.noPhone}</p>}
        {row(t.start.groups.connected, connected, t.start.connectedNote)}
        {row(t.start.groups.phones, models.filter((item) => shapeOf(item.preset) === 'phone'), models.some((item) => item.target.note === 'virtualPhone') ? t.start.modelsNote : undefined)}
        {row(t.start.groups.tablets, models.filter((item) => shapeOf(item.preset) === 'tablet'))}
        {!models.some((item) => item.target.note === 'simulator') && <p className="quiet">{t.start.noIphone}</p>}
      </>}
    </section>
  );
}

function Row({ title, note, choices, disabled, onStart, children }: { title: string; note?: string | undefined; choices: Choice[]; disabled: boolean; onStart: (choice: Choice) => void; children?: React.ReactNode }) {
  return (
    <section className="line-up" aria-label={title}>
      <div className="line-up-head"><h2>{title}</h2>{children}</div>
      {note && <p className="quiet">{note}</p>}
      <ul>
        {choices.map((choice) => (
          <li key={`${choice.target.id} ${choice.preset.id}`}>
            <button type="button" disabled={disabled || choice.target.busy} title={choice.target.note && t.notes[choice.target.note]} onClick={() => onStart(choice)}>
              <Device preset={choice.preset} engine={choice.target.engine} />
              <span className="device-name">{choice.name}</span>
              <span className="quiet">{choice.detail}</span>
            </button>
          </li>
        ))}
      </ul>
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
    <section className="add">
      <h2>{t.start.more}</h2>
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
function Running({ data, onOpen, refresh }: { data: SessionsResponse; onOpen: (id: string) => void; refresh: () => Promise<void> }) {
  const running = data.sessions.filter((item) => item.state === 'running');
  if (running.length === 0) return null;
  const end = async (id: string) => {
    await api.end(id).catch(() => undefined);
    await refresh();
  };
  return (
    <section aria-labelledby="open-now" className="running">
      <h2 id="open-now">{t.berths.title}</h2>
      <ul className="berths">
        {running.map((item) => (
          <li key={item.id} className="berth">
            <Flag engine={item.engine} />
            <span className="grow"><strong>{isDevice(item) ? item.presetLabel : item.targetName}</strong><br /><span className="quiet">{isDevice(item) ? item.targetName : item.presetLabel}</span></span>
            <button className="primary" onClick={() => onOpen(item.id)}>{t.berths.open}</button>
            <button onClick={() => void end(item.id)} aria-label={`${t.berths.end} ${item.targetName}`}>{t.berths.end}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const isDevice = (item: SessionSummary) => item.capabilities.pointer === 'touch';

function Past({ data }: { data: SessionsResponse }) {
  const past = data.sessions.filter((item) => item.state === 'ended').slice(0, 8);
  if (past.length === 0) return null;
  return (
    <details className="extra">
      <summary>{t.berths.past}</summary>
      <ul className="past">
        {past.map((item) => (
          <li key={item.id}>
            <Flag engine={item.engine} />
            <span>{isDevice(item) ? item.presetLabel : `${item.targetName}, ${item.presetLabel}`}, {t.berths.minutes(Math.round(((item.endedAt ?? item.createdAt) - item.createdAt) / 60_000))}. <span className="quiet">{item.endReason && t.ended.reasons[item.endReason]}</span></span>
          </li>
        ))}
      </ul>
    </details>
  );
}
