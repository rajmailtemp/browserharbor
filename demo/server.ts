import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';

const page = (title: string, content: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font:18px/1.5 system-ui,sans-serif;margin:0;padding:20px;color:#14303b;background:#fff}a,button,input,select{font:inherit;padding:8px 12px}nav{display:flex;flex-wrap:wrap;gap:10px}section{margin:24px 0}</style>${content}</html>`;

const HOME = page('Demo harbour', `<h1>Demo harbour</h1>
<nav><button id="count">Clicked 0 times</button><button id="popup">Open popup</button><button id="ask">Ask a question</button><button id="log">Write an error</button><button id="fail">Send a failing request</button><a id="download" href="/cargo.txt">Download cargo list</a><a href="/long">Long page</a></nav>
<section><form id="form"><label>Name <input id="name" autocomplete="off"></label> <select id="port" aria-label="Port"><option>Bergen</option><option>Mumbai</option><option>Santos</option></select> <button id="send">Send</button></form><p id="result">Nothing sent yet</p></section>
<script>
let clicks = 0; const $ = (id) => document.getElementById(id);
$('count').onclick = () => { $('count').textContent = 'Clicked ' + (++clicks) + ' times'; document.body.style.background = clicks % 2 ? '#1f5fa8' : '#fff'; };
$('popup').onclick = () => window.open('/popup');
$('ask').onclick = () => { $('result').textContent = 'Answer: ' + prompt('Which ship is next?', 'Aurora'); };
$('log').onclick = () => console.error('The crane is stuck');
$('fail').onclick = () => fetch('/broken');
$('port').onchange = () => { $('result').textContent = 'Port: ' + $('port').value; };
$('form').onsubmit = (event) => { event.preventDefault(); document.title = $('name').value + ' / ' + $('port').value; $('result').textContent = 'Sent ' + document.title; };
// Tests open "/?focus=name" to start with one element focused.
$(new URLSearchParams(location.search).get('focus'))?.focus();
</script>`);

const LONG = page('Top of the long page', `<h1>Long page</h1><div style="height:4000px;background:linear-gradient(#fff,#1f5fa8)"></div><p>The end</p>
<script>addEventListener('scroll', () => { document.title = 'Scrolled ' + (scrollY > 200 ? 'down' : 'little'); });</script>`);

const POPUP = page('Popup window', '<h1>Popup window</h1><p>Opened by the demo page.</p>');

/** A moving page for measuring speed. The colour block changes on every press. */
const MOTION = page('Motion', `<div id="block" style="position:fixed;inset:0;background:#fff"></div><div id="box" style="position:fixed;top:40%;width:120px;height:120px;background:#c8322b"></div>
<script>let on = 0, x = 0; addEventListener('mousedown', () => { on ^= 1; document.getElementById('block').style.background = on ? '#1f5fa8' : '#fff'; });
if (location.search !== '?still') (function step() { x = (x + 5) % (innerWidth - 120); document.getElementById('box').style.left = x + 'px'; requestAnimationFrame(step); })();</script>`);

/** The small website that the tests use. It has one example of everything a session must handle. */
export function startDemo(port = 0): Promise<{ url: string; server: Server }> {
  const server = createServer((request, response) => {
    const path = (request.url ?? '/').split('?')[0];
    const html = { '/': HOME, '/long': LONG, '/popup': POPUP, '/motion': MOTION }[path ?? '/'];
    if (html) return response.writeHead(200, { 'content-type': 'text/html' }).end(html);
    if (path === '/cargo.txt') return response.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="cargo.txt"' }).end('12 crates of tea\n');
    if (path === '/to-file') return response.writeHead(302, { location: 'file:///etc/hosts' }).end();
    response.writeHead(path === '/broken' ? 500 : 404).end();
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(`Demo site: ${(await startDemo(4800)).url}`);
