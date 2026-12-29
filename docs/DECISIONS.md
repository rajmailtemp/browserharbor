# Decisions

Choices made while building phase 1, and why.

| Decision | Reason |
|---|---|
| **Providers report capabilities, and the dashboard follows them** | A phone has no address bar and a browser has no app installer. A fake phone in the tests proves that new kinds of session fit without changing the dashboard |
| **Commands and events are plain JSON; only pictures and files are binary** | A provider can later run on another computer |
| **The hub and dashboard share one function that applies events** | They cannot disagree about the state of a session |
| **At most two pictures are on their way to a viewer; older ones are dropped** | A slow viewer sees fewer pictures, never late ones |
| **The picture size is set explicitly** | Playwright shrinks pictures to about 800x450 otherwise |
| **Our own size is used, not the size reported with each picture** | WebKit reports device pixels for simulated phones, which put taps in the wrong place |
| **The stream restarts if an expected picture does not arrive** | Chromium sometimes stops sending when a page changes process during the start: 5 of 27 test sessions stayed blank. After the fix, 0 of 40 did |
| **Drop-down lists are caught in the page and drawn by the dashboard** | Browsers draw them outside the page, so they never appear in the picture |
| **Dialog answers, navigation and tabs skip the input queue** | A click does not finish while a page dialog is open, so a queued answer would never be sent |
| **Addresses are checked before opening and again after every navigation** | Redirects, scripts and popups could otherwise lead to `file:` pages |
| **The token travels in the address fragment, then as a header or WebSocket subprotocol** | Fragments are not sent to servers, and the dashboard removes it from the address bar at once |
| **Listening address is fixed to 127.0.0.1** | Without accounts and HTTPS, a setting would make it easy to expose private networks by mistake |
| **Every record has an owner and a workspace now** | Team mode can be added without rebuilding the database. One function, `canAccess`, decides |
| **Node's built-in SQLite and TypeScript support** | Nothing to compile, so installation needs no extra tools. It does require Node 24 |
| **Flags instead of browser logos** | Logos are trademarks of other companies |

## Known limits

- Firefox answers more slowly than the others: 160 ms from click to picture with four browsers running.
- Selecting an item from a `<select multiple>` works as in the page itself; only single lists are drawn by the dashboard.
- The page can detect the helper that catches drop-down lists, because it has to run inside the page.
- The delay shown in the dashboard is the time to the next picture after a press. On moving pages it can look better than it is; `npm run measure` is exact.
