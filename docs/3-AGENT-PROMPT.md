# Prompt for the AI coding agent

**Phase 1 is already built.** To continue, use the follow-up prompt at the end with phase 2. The phase 1 prompt stays here because its limits apply to every phase.

---

Build phase 1 of **BrowserHarbor**, an open-source platform for testing websites and mobile apps. The finished product will cover every type of BrowserStack product and go further. Phase 1 is the core plus live website testing: a tester opens a dashboard, picks a browser, version and screen size, enters a URL, and controls that browser remotely.

It is a general-purpose product, not a tool for one person or company. Anyone should be able to install it on Windows, macOS or Linux and run it on their own machines, alone or as a team. It is a free alternative to paid services such as BrowserStack. There is no central hosted service.

Read `docs/1-RESEARCH.md`, `docs/2-PLAN.md`, `docs/4-FEATURE-MAP.md` and `spike/live-stream-spike.mjs` first. The plan covers eight phases. Build only phase 1, but keep the design open to the later ones, especially Android devices (phase 2), team accounts (phase 3) and remote workers (phase 5).

## Facts already established

- The first development computer runs Windows 11 with Node 24. Do not expect administrator rights, Docker, WSL, Java or adb.
- Chrome, Edge and Firefox are installed here, but users' machines will differ. Playwright can drive the installed Chrome and Edge using `channel`. For Firefox and WebKit it uses its own builds.
- `page.screencast.start({ onFrame })` in Playwright 1.66.1 delivered JPEG frames in all four browsers on this machine. It has not been tested on macOS or Linux. Pass `size`, because pictures are shrunk to about 800x450 without it.
- `@puppeteer/browsers` can install old Chrome for Testing versions without admin rights. Playwright 1.66.1 drove Chrome 120 through `executablePath`.

Check the installed Playwright type definitions for API details, since your knowledge of them may be out of date.

## What to build

**Server** (TypeScript, Node 24)
- Detect which browsers this computer has, and offer to download the missing free engines. Offer only browsers that can really run.
- REST API to list available browsers and to create, list, inspect and end sessions.
- One WebSocket per session: frames go out as binary messages; input and control messages come in as JSON validated against a schema.
- Input: mouse move, click, drag, wheel, keyboard including modifiers and shortcuts, and text paste. Also navigate, back, forward, reload and resize.
- If the viewer is slow, drop old frames so the delay does not grow.
- Handle popups and new tabs, JavaScript dialogs, downloads, and page or browser crashes. The user must see what happened in each case.
- Configurable session limit, default 4. Above the limit, return a clear error; the queue belongs to phase 4.
- Close sessions after an idle timeout, default 10 minutes. Close every browser when the server shuts down.
- Store session metadata in SQLite, behind a storage interface. Every session and file record has an owner and a workspace from the start, and one function decides access. Phase 1 creates one default user and workspace, with no account screens.

**Provider interface**
- Put all Playwright code behind a `SessionProvider` interface, so Selenium, Android and Mac providers can be added later, including ones running on another computer. Pass only serialisable data across it.
- Do not assume that a session is a web page. Each provider reports what it supports, such as touch, keyboard, URL, app install, rotation, console or tabs, and the dashboard shows controls from that report.
- Implement only the local Playwright provider. In the tests, add a small fake phone provider with touch and app install but no URL or tabs, to prove that phase 2 will fit.

**Dashboard** (React, Vite, TypeScript)
- Start screen: browser, version, viewport or device preset, and URL.
- Session screen: the live view drawn on a canvas, with correct coordinates at any zoom level; address bar and navigation; tabs; console and network panels; screenshot download; end-session button; connection state and measured frame rate.
- Show loading, empty, error and disconnected states. Make every control usable from the keyboard, and give a clear way to release keyboard focus from the remote browser.
- Label WebKit as "WebKit (Safari-like)", because it is not Safari. Label Firefox as the Playwright build.

**Demo site**
- A small local site used by the tests: a form, a long scrolling page, a popup, a dialog, a download, a console error and a failed request.

## Limits

- **Zero cost:** no paid services, trial keys or accounts. Use dependencies with permissive licences (MIT, Apache-2.0, BSD, ISC or MPL-2.0), and ask before adding any other licence.
- **No admin rights:** do not install system software or change Windows settings. If something needs that, stop and tell me.
- **Security:** a remote browser gives its user access to this network.
  - Listen on `127.0.0.1` only.
  - Require a random access token, created on first run, for REST and WebSocket.
  - Check the WebSocket `Origin` header.
  - Allow only `http:`, `https:` and `about:blank`, including for redirects and popups.
  - Never write typed text or tokens to the logs.
  - Give each session its own browser process, context and data.
- **Works for everyone:** no hard-coded paths, drive letters, user names or company settings. Use cross-platform path and process handling. Put settings in one documented config file with safe defaults. Keep interface text in one place so it can be translated.
- **Privacy:** no usage tracking and no calls to outside services, except browser downloads that the user starts.
- **Own identity:** do not use BrowserStack's name, logo, text or design in the product.
- Pin exact dependency versions.

## Done when

Verify each item by running it, not by reading the code:

1. `npm install`, then one documented command, starts everything on this machine without admin rights.
2. An automated end-to-end test uses the dashboard itself to open the demo site, click, type, scroll and take a screenshot. It passes in Chrome, Edge, Firefox and WebKit.
3. A pinned older Chrome version works from the same screen.
4. After normal close, idle timeout, a browser crash and server shutdown, no browser process started by BrowserHarbor is still running.
5. Requests with no token, a wrong token or a foreign `Origin` are rejected, and `file:` addresses are blocked. Each has a test.
6. With 4 sessions open, you have recorded frame rate, click-to-visible-change delay, CPU and memory for each browser. Report the real numbers even if they are poor.
7. Type checking, linting and all tests pass.
8. The fake phone provider passes the shared provider tests, and the dashboard shows it correctly without special cases.
9. A GitHub Actions workflow is ready to run the tests on Windows, macOS and Linux. Do not create a repository or push anything. State clearly that macOS and Linux stay unverified until it has run.

## How to work

- Start by showing me a short plan: folder structure, main interfaces, and anything in the research you disagree with. Then continue without waiting, unless you found a blocking problem.
- First get one browser working end to end, from dashboard to live page. Then add the others.
- Make ordinary technical decisions yourself and record the important ones in `docs/DECISIONS.md`. Ask me only when a choice changes the scope, cost, security or licence.
- If a test fails, fix the cause. Do not skip tests, weaken checks or add fixed delays to make them pass.
- Stop only processes that you started. My own Chrome, Edge and Firefox windows may be open, so never close browsers by process name.
- Do not start phase 2, and do not leave placeholder buttons for later features.

Finish with a short report: what works, the result of each "Done when" item, the measured numbers, known problems, and how to run it. Write a `README.md` for someone who has never seen the project, covering setup on each operating system, usage, security and troubleshooting. Add an Apache-2.0 `LICENSE` and a short `CONTRIBUTING.md`.

---

## Follow-up prompt for each later phase

Replace `N` with the phase number.

> Read `docs/2-PLAN.md`, `docs/4-FEATURE-MAP.md`, `docs/DECISIONS.md` and `README.md`, then run the existing tests to confirm the starting point. Build phase N only. Cover every feature-map row assigned to phase N, and report each one as done, partial or not possible, with evidence. Turn its "Done when" line into automated tests where possible. Keep every limit from the original prompt in `docs/3-AGENT-PROMPT.md`, except where phase N explicitly changes one, and tell me before you change it. If the phase needs admin rights, a device, another operating system or an account, list what you need before you start. Finish with the same kind of report as phase 1.
