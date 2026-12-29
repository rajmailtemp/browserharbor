import { useEffect, useRef, useState } from 'react';
import type { Capabilities, SessionState } from '../../shared/protocol.ts';
import { api } from '../api.ts';
import { t } from '../strings.ts';

type Panel = 'controls' | 'console' | 'network' | 'downloads';

export function Panels({ capabilities, state, phone, controls, tools }: { capabilities: Capabilities; state: SessionState; phone: boolean; controls: React.ReactNode; tools: React.ReactNode }) {
  const available: Panel[] = [...(controls ? ['controls' as const] : []), ...(capabilities.console ? ['console' as const] : []), ...(capabilities.network ? ['network' as const] : []), ...(capabilities.history ? ['downloads' as const] : [])];
  const [chosen, setChosen] = useState<Panel>(controls ? 'controls' : 'console');
  const [open, setOpen] = useState(phone);
  const [clearedAt, setClearedAt] = useState(0);
  const panel = available.includes(chosen) ? chosen : available[0];
  if (!panel) return tools ? <div className="deck">{tools}</div> : null;
  const toggle = (item: Panel) => { setOpen(item !== panel || !open || phone); setChosen(item); };

  const log = state.console.filter((entry) => entry.id > clearedAt);
  const network = state.network.filter((entry) => entry.id > clearedAt);
  const counts = { controls: 0, console: log.filter((entry) => entry.level === 'error').length, network: network.filter((entry) => entry.state === 'failed' || (entry.status ?? 0) >= 400).length, downloads: state.downloads.length };
  const move = (event: React.KeyboardEvent, index: number) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const next = (index + step + available.length) % available.length;
    setChosen(available[next]!);
    (event.currentTarget.parentElement!.children[next] as HTMLElement).focus();
  };

  return (
    <section className="panels" aria-label={t.panels.label}>
      <div className="panel-bar">
        <div role="tablist" aria-label={t.panels.label}>
          {available.map((item, index) => (
            <button key={item} role="tab" id={`tab-${item}`} aria-controls="panel" aria-selected={open && item === panel} tabIndex={item === panel ? 0 : -1} onClick={() => toggle(item)} onKeyDown={(event) => move(event, index)}>
              {phone && item === 'console' ? t.phone.log : t.panels[item]}{counts[item] > 0 && <>{' '}<span className={item === 'downloads' ? 'count' : 'count bad'}>{counts[item]}</span></>}
            </button>
          ))}
        </div>
        {open && (panel === 'console' || panel === 'network') && <button className="plain" onClick={() => setClearedAt(Math.max(0, state.console.at(-1)?.id ?? 0, state.network.at(-1)?.id ?? 0))}>{t.panels.clear}</button>}
        {open && !phone && <button className="plain" onClick={() => setOpen(false)}>{t.panels.hide}</button>}
        {tools}
      </div>
      {open && <div role="tabpanel" id="panel" aria-labelledby={`tab-${panel}`} tabIndex={0} className="panel">
        {panel === 'controls' && controls}
        {panel === 'console' && <Console entries={log} empty={phone ? t.phone.noLog : t.panels.noConsole} />}
        {panel === 'network' && <Network entries={network} />}
        {panel === 'downloads' && <Downloads items={state.downloads} />}
      </div>}
    </section>
  );
}

function Console({ entries, empty }: { entries: SessionState['console']; empty: string }) {
  const end = useRef<HTMLLIElement>(null);
  const [find, setFind] = useState('');
  const wanted = find.trim().toLowerCase();
  const shown = wanted ? entries.filter((entry) => `${entry.text} ${entry.source}`.toLowerCase().includes(wanted)) : entries;
  const count = shown.length;
  // The braces matter: new browsers return a promise here, which React would try to run as a clean-up.
  useEffect(() => { void end.current?.scrollIntoView({ block: 'nearest' }); }, [count]);
  if (entries.length === 0 && !find) return <p className="quiet">{empty}</p>;
  return (<>
    <input type="search" className="find" aria-label={t.panels.find} placeholder={t.panels.find} value={find} onChange={(event) => setFind(event.target.value)} />
    {count === 0 && <p className="quiet">{t.panels.noMatch}</p>}
    <ul className="console">
      {shown.map((entry) => <li key={entry.id} className={entry.level}><span className="level">{t.levels[entry.level]}</span><span className="text">{entry.text}</span><span className="quiet source">{entry.source}</span></li>)}
      <li ref={end} aria-hidden="true" className="end" />
    </ul>
  </>);
}

function Network({ entries }: { entries: SessionState['network'] }) {
  if (entries.length === 0) return <p className="quiet">{t.panels.noNetwork}</p>;
  return (
    <table>
      <thead><tr><th>{t.panels.status}</th><th>{t.panels.method}</th><th className="wide">{t.panels.address}</th><th>{t.panels.kind}</th><th>{t.panels.time}</th></tr></thead>
      <tbody>
        {entries.map((entry) => {
          const bad = entry.state === 'failed' || (entry.status ?? 0) >= 400;
          return (
            <tr key={entry.id} className={bad ? 'bad' : undefined}>
              <td title={entry.error}>{entry.state === 'failed' ? t.panels.failed : entry.status ?? t.panels.pending}</td>
              <td>{entry.method}</td><td className="wide" title={entry.url}>{entry.url}</td><td>{entry.kind}</td><td>{entry.durationMs === null ? '' : `${entry.durationMs} ms`}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Downloads({ items }: { items: SessionState['downloads'] }) {
  if (items.length === 0) return <p className="quiet">{t.panels.noDownloads}</p>;
  return (
    <ul className="downloads">
      {items.map((item) => (
        <li key={item.id}><span>{item.name}</span>
          {item.fileId ? <button onClick={() => void api.saveFile(item.fileId!)}>{t.panels.save(item.name)}</button> : <span className="quiet">{item.state === 'failed' ? t.panels.saveFailed : t.panels.saving}</span>}
        </li>
      ))}
    </ul>
  );
}
