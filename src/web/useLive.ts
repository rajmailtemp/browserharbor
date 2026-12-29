import { useCallback, useEffect, useRef, useState } from 'react';
import { applyEvent, emptyState, type Command, type EndReason, type Notice, type ServerMessage, type SessionState, type SessionSummary } from '../shared/protocol.ts';
import { api, ApiError, openLive } from './api.ts';
import { Screen } from './screen.ts';

export interface LiveNotice extends Notice { id: number }
export interface Speed { fps: number; delay: number }
type Connection = 'connecting' | 'open' | 'lost';

const RETRY_MS = 1000;

/** Keeps one live connection to a session and draws its pictures on the canvas. */
const BRIEF = new Set<Notice['code']>(['appInstalled', 'popupOpened']);
const BRIEF_MS = 6000;

export function useLive(sessionId: string, canvas: React.RefObject<HTMLCanvasElement | null>) {
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [state, setState] = useState<SessionState>(emptyState);
  const [connection, setConnection] = useState<Connection>('connecting');
  const [ended, setEnded] = useState<EndReason | null>(null);
  const [notices, setNotices] = useState<LiveNotice[]>([]);
  const [hasPicture, setHasPicture] = useState(false);
  const [noVideo, setNoVideo] = useState(false);
  const [speed, setSpeed] = useState<Speed>({ fps: 0, delay: 0 });
  const socket = useRef<WebSocket | null>(null);
  const noticeId = useRef(0);
  const inputAt = useRef(0);

  const notify = useCallback((notice: Notice) => {
    const id = ++noticeId.current;
    // Good news closes by itself. Problems stay until they are read.
    if (BRIEF.has(notice.code)) setTimeout(() => setNotices((list) => list.filter((item) => item.id !== id)), BRIEF_MS);
    setNotices((list) => [...list.filter((item) => item.code !== notice.code).slice(-2), { ...notice, id }]);
  }, []);
  const dismiss = useCallback((id: number) => setNotices((list) => list.filter((item) => item.id !== id)), []);

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let frames = 0;
    let delays: number[] = [];
    let screen: Screen | null = null;

    const connect = () => {
      const ws = openLive(sessionId);
      socket.current = ws;
      screen?.close();
      screen = new Screen(() => canvas.current, {
        done: (seq) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ack', seq })); },
        shown: () => {
          setHasPicture(true);
          frames++;
          if (inputAt.current) { delays.push(performance.now() - inputAt.current); inputAt.current = 0; }
        },
        broken: () => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'restartVideo' })); },
        unsupported: () => setNoVideo(true),
      });
      ws.onopen = () => setConnection('open');
      ws.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
        if (typeof data !== 'string') return screen?.receive(data);
        const message = JSON.parse(data) as ServerMessage;
        if (message.type === 'snapshot') { setSession(message.session); setState(message.state); }
        else if (message.type === 'notice') notify(message.notice);
        else if (message.type === 'ended') setEnded(message.reason);
        else setState((current) => applyEvent(current, message));
      };
      ws.onclose = async () => {
        if (stopped) return;
        setConnection('lost');
        // Ask why the connection closed before trying again.
        try {
          const latest = await api.sessions().then((list) => list.sessions.find((item) => item.id === sessionId));
          if (stopped) return;
          if (!latest || latest.state === 'ended') return setEnded(latest?.endReason ?? 'closed');
        } catch (error) {
          if (error instanceof ApiError && error.code === 'unauthorized') return setEnded('serverStopped');
        }
        if (!stopped) retry = setTimeout(connect, RETRY_MS);
      };
    };
    connect();

    const measure = setInterval(() => {
      const sorted = delays.sort((a, b) => a - b);
      setSpeed((last) => ({ fps: frames, delay: Math.round(sorted[sorted.length >> 1] ?? last.delay) }));
      frames = 0;
      delays = [];
    }, 1000);

    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(measure);
      socket.current?.close();
      screen?.close();
    };
  }, [sessionId, canvas, notify]);

  const send = useCallback((command: Command) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    // Delay is measured from a press to the next picture that arrives.
    if ((command.type === 'pointer' || command.type === 'key') && command.action === 'down') inputAt.current = performance.now();
    socket.current.send(JSON.stringify(command));
  }, []);

  return { session, state, connection, ended, notices, notify, dismiss, hasPicture, noVideo, speed, send };
}
