# Feature map: everything BrowserStack does, and how we match or beat it

The product list comes from BrowserStack's public documentation page, read on 2026-12-29. Rows marked * are judged from the product name, because their page could not be read.

**Match** = the same job can be done. **Partial** = works with clear limits. **Beat** = we can do something they are not built for.
These are design targets. Built and tested so far: live website testing (phase 1) and Android with a virtual phone (phase 2), both on Windows. iPhone simulators and linked computers, a part of phase 5, are built but not yet tested on a Mac. "Phase" refers to [2-PLAN.md](2-PLAN.md).

## Websites

| BrowserStack product | Our version | Built with | Target | Phase |
|---|---|---|---|---|
| Live | Live browser in the dashboard | Playwright screencast | Match on Chrome, Edge, Firefox engine; real Safari needs a Mac | 1, 5 |
| Automate | Run Playwright and Selenium tests | Playwright server, Selenium Grid | Match, up to the capacity connected | 4 |
| Automate TurboScale*, Automate self-hosted | Self-hosted grid | Workers | **Beat**: self-hosting is the normal way, and free | 5 |
| Local Testing | Not needed | Browsers already run on your network | **Beat** | 1 |
| Percy | Visual comparison and approval | pixelmatch or odiff | Match | 6 |
| Accessibility Testing, dev tools* | Page and flow scans | axe-core | Match for automated checks | 6 |
| Accessibility design toolkit* | Contrast and touch-size checks on designs | Own checks | Partial | 6 |
| Website Scanner | Crawl a site for visual, accessibility and speed problems | Playwright, axe-core, Lighthouse | Match | 6 |
| SpeedLab* | Page speed report | Lighthouse | Partial: tests from your location only | 6 |
| Responsive testing | Many screen sizes side by side | Playwright | Match | 6 |
| Load Testing | Browser and API load tests | Artillery; k6 as an optional separate install | Partial: limited by your machines and network | 7 |

## Mobile apps

| BrowserStack product | Our version | Built with | Target | Phase |
|---|---|---|---|---|
| App Live, Android | Install an APK and control the phone in the dashboard | scrcpy, adb, Google's emulator | Match on phones you own and emulators | 2 |
| App Live, iOS | Control iOS simulators and iPhones | WebDriverAgent; go-ios for real iPhones | Partial: needs a Mac | 5 |
| App Automate | Appium, Espresso, XCUITest and Maestro tests | Appium, Maestro | Match on connected devices | 4, 5 |
| App Percy | Visual comparison of app screens | Same engine as web | Match | 6 |
| App Accessibility | Labels, contrast and touch-size checks | Google's Accessibility Test Framework | Partial: iOS needs separate work | 6 |
| App Performance* | CPU, memory, frame rate, start time | Android system tools; Xcode tools on a Mac | Partial | 6 |
| Custom Device Lab* | Your own devices as a shared lab | Workers | **Beat**: this is the core design, and free | 5 |

### Device features inside a session

| Feature | Emulator / simulator | Your own real phone |
|---|---|---|
| Install apps, logs, screenshots, video, rotate, deep links | Yes | Yes |
| GPS location | Yes | Android: with a helper app |
| Slow network (2G, 3G, 4G, custom) | Yes on Android | Partial, through a proxy |
| Fingerprint / face | Android yes; iOS simulator to be confirmed | Only by touching the phone |
| Camera image injection | Android yes; iOS to be confirmed | Hard: the app must be modified |
| Network traffic inspection | Yes, if the app trusts the test certificate | Same |
| SIM, calls, SMS | Simulated on Android | Yes, with your own SIM |
| Apple Pay / Google Pay | No | Only by hand, on your own phone |
| IP address in 100+ countries | Only with a proxy you provide | Same |

## Creating and managing tests

| BrowserStack product | Our version | Built with | Target | Phase |
|---|---|---|---|---|
| Test Reporting & Analytics, Quality Insights* | Results, history, flaky tests, failure groups | Own dashboard, Playwright traces | Match | 4 |
| Test Management | Test cases, plans, runs, import and export | Own module | Match on basics | 7 |
| Low Code Automation (web and app) | Record, edit steps, replay, export as code | Playwright recorder, Maestro flows | Match on common flows; **beat** on export | 7 |
| Salesforce automation | Ready-made steps for Salesforce pages | Low-code module | Partial | 7 |
| Requestly (API tools) | Send, test and mock API calls; change requests in a session | Playwright network tools | Match on basics | 7 |
| Testing Toolkit | Browser extension: capture bugs, quick checks | Own extension, rrweb | Match on basics | 7 |
| Test Companion, MCP server*, AI agents | Write, fix and explain tests with the user's own AI tool | Playwright agents, MCP, Midscene | Match in kind; quality depends on the AI used | 8 |
| Account management, Enterprise* | Workspaces, roles, limits, audit log | Own module | Match on basics; company single sign-on later | 3 |

## Where we go further

| # | Advantage | How we prove it | Phase |
|---|---|---|---|
| 1 | No fee, per-user price or parallel-test price | Any number of users and sessions the machines can handle | 3 |
| 2 | Pages, apps and recordings stay with the user | Works with outside internet access blocked | 3 |
| 3 | Faster response, because browsers are nearby | Median click delay under 100 ms on a local network, measured on real sites. On one PC with a simple page: Chrome 50 ms, Edge 37 ms, WebKit 102 ms, Firefox 160 ms, so Firefox and WebKit are **not there yet** | 1 |
| 4 | **Mirror mode:** one action in many browsers and phones at once | Same test flow followed on 4 targets | 8 |
| 5 | **Bisect:** find the Chrome or app version that caused a bug | Finds a planted fault without help | 8 |
| 6 | **Live session to code** with no lock-in | Exported test runs without our product | 7 |
| 7 | **One evidence file per bug:** video, steps, network, logs, environment | A developer can replay it offline | 4 |
| 8 | One flow for website, Android and iOS | Same login flow passes on all three | 7 |
| 9 | Open to extension | An outside contributor can add a provider from the docs | 5 |

BrowserStack may offer something similar to items 4-7 in places. Check before advertising them as unique.

## What zero cost cannot match

- **Thousands of real devices**, always charged and available, in many countries.
- **Every iPhone model.** Apple hardware is required, and simulators are not real phones.
- **SIM and real payment testing** on shared devices.
- **A service guarantee** and 24-hour support.

### Free ways to narrow the device gap

| Source | Free amount | Notes |
|---|---|---|
| Community phones | Unlimited | Users connect their own devices as workers |
| Samsung Remote Test Lab | 20 credits a day; 1 credit = 15 minutes | Real Galaxy phones, free Samsung account. One Samsung page says 10 credits |
| Android Device Streaming | 30 minutes per project per month | Google, through Android Studio |
| Firebase Test Lab | 5 physical and 10 virtual test runs a day | Google is moving towards a paid successor, so do not depend on it |

These services belong to other companies. Each user signs in with their own account, and we link to them. We must not resell or pool them.
