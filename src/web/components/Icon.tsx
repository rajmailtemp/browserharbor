const PATHS = {
  leave: 'M4 7.500 L8.500 3v3h7v11h-7M4 7.500 8.500 12V9',
  back: 'M12.500 4 6.500 10l6 6',
  forward: 'M7.500 4l6 6-6 6',
  reload: 'M15.500 10a5.500 5.500 0 1 1-1.600-3.900M15.500 3v3.500H12',
  camera: 'M3 6.500h3.500L8 4.500h4l1.500 2H17v9H3zM10 8.200a2.600 2.600 0 1 0 0 5.200 2.600 2.600 0 0 0 0-5.200z',
  rotate: 'M6.500 7.500h7v9h-7zM3 8a7 7 0 0 1 9.500-4.700M12.800 1.200v2.500h-2.500',
  plus: 'M10 4v12M4 10h12',
  close: 'M5 5l10 10M15 5 5 15',
  phoneBack: 'M14 4 6 10l8 6z',
  home: 'M10 4.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11z',
  recents: 'M5 5h10v10H5z',
  volumeDown: 'M4 8h2.500L10 5v10l-3.500-3H4zM13 10h4',
  volumeUp: 'M4 8h2.500L10 5v10l-3.500-3H4zM13 10h4M15 8v4',
  power: 'M10 3v6.500M6.300 5.500a6 6 0 1 0 7.400 0',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return <svg className="icon" viewBox="0 0 20 20" aria-hidden="true"><path d={PATHS[name]} /></svg>;
}

/** A button that shows an icon. Its name appears on hover and is read by screen readers. */
export function IconButton({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return <button type="button" className="icon-button" aria-label={label} title={label} onClick={onClick}><Icon name={icon} /></button>;
}
