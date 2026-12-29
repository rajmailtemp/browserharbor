import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { setToken } from './api.ts';
import { SessionScreen, type Installing } from './components/SessionScreen.tsx';
import { StartScreen } from './components/StartScreen.tsx';
import { t } from './strings.ts';

const currentSession = () => new URLSearchParams(location.search).get('session');

export function App() {
  const [sessionId, setSessionId] = useState(currentSession);
  const [installing, setInstalling] = useState<Installing>();
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    const onBack = () => setSessionId(currentSession());
    addEventListener('popstate', onBack);
    return () => removeEventListener('popstate', onBack);
  }, []);

  const open = useCallback((id: string | null, app?: Installing) => {
    setInstalling(app);
    history.pushState(null, '', id ? `?session=${id}` : location.pathname);
    setSessionId(id);
  }, []);

  if (locked) return <Locked onUnlock={() => setLocked(false)} />;
  if (sessionId) return <SessionScreen key={sessionId} sessionId={sessionId} installing={installing} onLeave={() => open(null)} />;
  return <StartScreen onOpen={open} onLocked={() => setLocked(true)} />;
}

function Locked({ onUnlock }: { onUnlock: () => void }) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setToken(String(new FormData(event.currentTarget).get('token')));
    onUnlock();
  };
  return (
    <main className="message">
      <h1>{t.locked.title}</h1>
      <p>{t.locked.body}</p>
      <form onSubmit={submit} className="row">
        <label className="field grow">{t.locked.label}<input name="token" type="password" required autoComplete="off" /></label>
        <button className="primary">{t.locked.submit}</button>
      </form>
    </main>
  );
}
