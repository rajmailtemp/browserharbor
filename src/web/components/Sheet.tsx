import { useEffect, useRef } from 'react';
import { t } from '../strings.ts';
import { IconButton } from './Icon.tsx';

/** A window over the start screen, for things that are not needed every day. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  return (
    <dialog ref={box} className="sheet" aria-labelledby="sheet-title" onClose={onClose} onClick={(event) => { if (event.target === box.current) box.current?.close(); }}>
      <div className="sheet-body">
        <header><h2 id="sheet-title">{title}</h2><IconButton icon="close" label={t.close} onClick={() => box.current?.close()} /></header>
        {children}
      </div>
    </dialog>
  );
}
