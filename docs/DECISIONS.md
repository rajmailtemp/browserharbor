# Decisions

Choices made while building, and why.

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

## Phones

| Decision | Reason |
|---|---|
| **Our own small adb client** | Starting the adb program for every action takes much longer than a message on an open connection |
| **scrcpy's server for picture and touch** | It is free, needs no app or root on the phone, and sends H.264 video, which the dashboard decodes itself |
| **A script on the phone cleans up when its connection closes** | It also works when BrowserHarbor crashes or the cable is pulled out |
| **An app that was on the phone before is never replaced** | Its data could belong to the phone's owner |
| **Slow networks go through our own proxy** | The emulator's speed setting has no effect. Changing the speed cuts the network briefly, because apps keep using open connections |
| **The virtual phone starts from a saved state** | 7.5 seconds instead of 24 to 32. Nothing is written to it, so every session starts clean |
| **A separate watcher program stops the virtual phone** | It would keep running if BrowserHarbor were killed |
| **A slow viewer gets a new key frame when it has nearly caught up, not fully** | Decoders keep the last frames until more arrive. Waiting for all of them froze the picture for good |
| **iPhones are controlled through WebDriverAgent** | It is what Appium uses, so it is kept working with new iOS versions. Faster ways depend on hidden parts of Xcode that change often |
| **Every iPhone session gets a copy of a prepared simulator** | A copy starts faster than a new one, and nothing is left from earlier sessions |
| **Linked computers run the same BrowserHarbor** | A link needs no second protocol, and every future kind of device works through it at once |
| **Link codes are encrypted for one hub** | They have to appear in GitHub's logs, which others can read |

## Known limits

- Firefox answers more slowly than the others: 160 ms from click to picture with four browsers running.
- Selecting an item from a `<select multiple>` works as in the page itself; only single lists are drawn by the dashboard.
- The page can detect the helper that catches drop-down lists, because it has to run inside the page.
- The delay shown in the dashboard is the time to the next picture after a press. On moving pages it can look better than it is; `npm run measure` is exact.
- Android 7 or newer, and `.apk` files only. App bundles (`.aab`, `.apks`, `.xapk`) cannot be installed yet.
- Slow networks do not affect apps that ignore the phone's proxy setting, such as some games and Flutter apps.
- GPS location cannot be set on real Android phones. Pages opened there stay in the history of the phone's browser.
- If a real phone restarts during a session, its clean-up does not run.
- On iPhones, a drag is played when the finger is lifted, so the picture does not follow it live.
