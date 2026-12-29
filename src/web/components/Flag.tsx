import type { EngineName } from '../../shared/protocol.ts';

/** Each engine flies its own flag. Browser logos belong to their owners, so they are not used. */
const PATTERNS: Record<EngineName, React.ReactNode> = {
  chrome: <><path className="f-yellow" d="M0 0h12v16H0z" /><path className="f-blue" d="M12 0h12v16H12z" /></>,
  edge: <><path className="f-blue" d="M0 0h24v16H0z" /><path className="f-white" d="M7 4.500h10v7H7z" /></>,
  chromium: <><path className="f-white" d="M0 0h24v16H0z" /><path className="f-blue" d="M7 4.500h10v7H7z" /></>,
  firefox: <><path className="f-yellow" d="M0 16V0h0l24 16z" /><path className="f-red" d="M0 0h24v16z" /></>,
  webkit: <><path className="f-white" d="M0 0h24v16H0z" /><path className="f-blue" d="M0 0h12v8H0zM12 8h12v8H12z" /></>,
  phone: <><path className="f-blue" d="M0 0h24v16H0z" /><path className="f-white" d="M0 5.300h24v5.400H0z" /></>,
};

export function Flag({ engine }: { engine: EngineName }) {
  return <svg className="flag" viewBox="0 0 24 16" aria-hidden="true">{PATTERNS[engine]}</svg>;
}
