import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { LinksResponse } from '../../shared/protocol.ts';
import { api } from '../api.ts';
import { t } from '../strings.ts';

const REFRESH_MS = 3000;
const GUIDE = 'https://github.com/rajmailtemp/browserharbor/blob/main/docs/IPHONE.md';

/** Other computers whose browsers and phones can be used from here. */
export function Links({ onChange }: { onChange: () => Promise<void> }) {
  const [data, setData] = useState<LinksResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => api.links().then(setData, () => undefined), []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);
  if (!data) return null;

  const run = async (work: Promise<void>) => {
    setBusy(true);
    setError('');
    const done = await work.then(() => true, (cause: Error) => { setError(cause.message); return false; });
    await Promise.all([load(), onChange()]);
    setBusy(false);
    return done;
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (await run(api.link(String(new FormData(form).get('code'))))) form.reset();
  };

  return (
    <section className="links">
      <details open={data.links.length > 0 || undefined}>
        <summary>{t.links.title}</summary>
        <p className="quiet">{t.links.intro}</p>
        {data.links.length > 0 && (
          <ul>{data.links.map((link) => (
            <li key={link.id} className="row">
              <span className="grow"><strong>{link.name}</strong> <span className={link.state === 'offline' ? 'error' : 'quiet'}>{t.links.states[link.state]}</span></span>
              <button type="button" aria-label={t.links.remove(link.name)} onClick={() => void run(api.unlink(link.id))}>{t.phone.actions.remove}</button>
            </li>
          ))}</ul>
        )}
        <ol>
          <li>{t.links.step1}
            <div className="row">
              <input className="grow" aria-label={t.links.key} value={data.linkKey} readOnly onFocus={(event) => event.target.select()} />
              <button type="button" onClick={() => void navigator.clipboard.writeText(data.linkKey).then(() => setCopied(true), () => undefined)}>{copied ? t.links.copied : t.links.copy}</button>
            </div>
          </li>
          <li>{t.links.step2}<br /><span className="quiet">{t.links.noMac} <a href={GUIDE} target="_blank" rel="noreferrer">{t.links.noMacLink}</a></span></li>
          <li>{t.links.step3}
            <form className="row" onSubmit={(event) => void submit(event)}>
              <input className="grow" name="code" aria-label={t.links.code} placeholder="bh1.…" autoComplete="off" spellCheck={false} required />
              <button disabled={busy}>{busy ? t.links.adding : t.links.add}</button>
            </form>
          </li>
        </ol>
        {error && <p className="error" role="alert">{error}</p>}
      </details>
    </section>
  );
}
