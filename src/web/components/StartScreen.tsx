import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { InstallRequest, SessionsResponse, TargetsResponse } from '../../shared/protocol.ts';
import { api, ApiError } from '../api.ts';
import { t } from '../strings.ts';
import { Flag } from './Flag.tsx';
import { Links } from './Links.tsx';

const REFRESH_MS = 2000;

interface Props { onOpen: (id: string) => void; onLocked: () => void }

export function StartScreen({ onOpen, onLocked }: Props) {
  const [targets, setTargets] = useState<TargetsResponse | null>(null);
  const [sessions, setSessions] = useState<SessionsResponse | null>(null);
  const [offline, setOffline] = useState(false);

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
    <main className="start">
      <header className="brand"><Flag engine="edge" /> {t.appName}</header>
      {targets && sessions ? (
        <div className="start-columns">
          <OpenForm data={targets} full={sessions.sessions.filter((s) => s.state === 'running').length >= sessions.maxSessions} onOpen={onOpen} refresh={refresh} />
          <Berths data={sessions} onOpen={onOpen} refresh={refresh} />
        </div>
      ) : <p role="status">{t.loading}</p>}
    </main>
  );
}

function OpenForm({ data, full, onOpen, refresh }: { data: TargetsResponse; full: boolean; onOpen: (id: string) => void; refresh: () => Promise<void> }) {
  const [targetId, setTargetId] = useState('');
  const [presetId, setPresetId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const target = data.targets.find((item) => item.id === targetId) ?? data.targets.find((item) => !item.busy);
  const custom = presetId === 'custom' && !!target?.capabilities.resize;
  const preset = target?.presets.find((item) => item.id === presetId) ?? target?.presets[0];

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!target) return;
    const form = new FormData(event.currentTarget);
    const url = String(form.get('url') ?? '');
    setBusy(true);
    setError('');
    try {
      const size = custom ? { width: Number(form.get('width')), height: Number(form.get('height')) } : preset ? { presetId: preset.id } : {};
      onOpen((await api.create({ targetId: target.id, ...size, ...(url ? { url } : {}) })).id);
    } catch (cause) {
      setError((cause as Error).message || t.offline.title);
      setBusy(false);
      void refresh();
    }
  };

  return (
    <section>
      <h1>{t.start.title}</h1>
      <form onSubmit={(event) => void submit(event)}>
        {(!target || target.capabilities.url) && (
          <label className="field address">{target?.engine === 'phone' ? t.start.link : t.start.url}
            <input name="url" type="text" inputMode="url" placeholder={target?.engine === 'phone' ? t.start.linkPlaceholder : t.start.urlPlaceholder} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          </label>
        )}
        {data.targets.length === 0 ? <p>{t.start.none}</p> : (
          <fieldset className="browsers">
            <legend>{t.start.browser}</legend>
            {data.targets.map((item) => (
              <label key={item.id} className="browser">
                <input type="radio" name="target" value={item.id} disabled={item.busy} checked={item.id === target?.id} onChange={() => setTargetId(item.id)} />
                <Flag engine={item.engine} />
                <span className="browser-name">{item.name}{item.on && <span className="quiet"> {t.links.on(item.on)}</span>}</span>
                <span className="version">{item.busy ? t.start.busy : item.version}</span>
                {item.note && item.id === target?.id && <span className="note">{t.notes[item.note]}</span>}
              </label>
            ))}
          </fieldset>
        )}
        {data.waiting.map((device) => <p key={device.name} className="error">{t.start.waitingDevice[device.reason](device.name)}</p>)}
        {target && (target.presets.length > 1 || target.capabilities.resize) && (
          <div className="row">
            <label className="field grow">{t.start.screen}
              <select value={custom ? 'custom' : preset?.id} onChange={(event) => setPresetId(event.target.value)}>
                {target.presets.map((item) => <option key={item.id} value={item.id}>{item.touch && target.capabilities.resize ? t.start.simulated(item.label) : item.label}, {item.width} × {item.height}</option>)}
                {target.capabilities.resize && <option value="custom">{t.start.custom}</option>}
              </select>
            </label>
            {custom && <>
              <label className="field short">{t.start.width}<input name="width" type="number" min={200} max={3840} defaultValue={1024} required /></label>
              <label className="field short">{t.start.height}<input name="height" type="number" min={200} max={3840} defaultValue={768} required /></label>
            </>}
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {full && !busy && <p className="error">{t.berths.full}</p>}
        {target && <button className="primary large" disabled={busy || full}>{target.engine === 'phone' ? (busy ? t.start.openingPhone : t.start.openPhone) : busy ? t.start.opening : t.start.open}</button>}
      </form>
      <AddBrowsers data={data} refresh={refresh} />
      <Links onChange={refresh} />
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

function Berths({ data, onOpen, refresh }: { data: SessionsResponse; onOpen: (id: string) => void; refresh: () => Promise<void> }) {
  const running = data.sessions.filter((item) => item.state === 'running');
  const past = data.sessions.filter((item) => item.state === 'ended').slice(0, 8);
  const free = Math.max(0, data.maxSessions - running.length);
  const end = async (id: string) => {
    await api.end(id).catch(() => undefined);
    await refresh();
  };

  return (
    <aside className="quay" aria-labelledby="berths">
      <h2 id="berths">{t.berths.title} <span className="quiet">{t.berths.count(running.length, data.maxSessions)}</span></h2>
      <ul className="berths">
        {running.map((item) => (
          <li key={item.id} className="berth taken">
            <Flag engine={item.engine} />
            <span className="grow"><strong>{item.targetName}</strong><br />{item.presetLabel}</span>
            <button onClick={() => onOpen(item.id)}>{t.berths.open}</button>
            <button onClick={() => void end(item.id)} aria-label={`${t.berths.end} ${item.targetName}`}>{t.berths.end}</button>
          </li>
        ))}
        {Array.from({ length: free }, (_, index) => <li key={index} className="berth">{t.berths.free}</li>)}
      </ul>
      <h2>{t.berths.past}</h2>
      {past.length === 0 ? <p className="quiet">{t.berths.noPast}</p> : (
        <ul className="past">
          {past.map((item) => (
            <li key={item.id}>
              <Flag engine={item.engine} />
              <span>{item.targetName}, {t.berths.minutes(Math.round(((item.endedAt ?? item.createdAt) - item.createdAt) / 60_000))}. <span className="quiet">{item.endReason && t.ended.reasons[item.endReason]}</span></span>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
