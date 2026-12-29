# Plan: BrowserHarbor (working name)

A free, open-source platform for testing websites and mobile apps that **anyone can install and use**: one tester, a team, a school or a company. The goal is to cover every type of BrowserStack product, then go further. The evidence is in [1-RESEARCH.md](1-RESEARCH.md), and the full comparison is in [4-FEATURE-MAP.md](4-FEATURE-MAP.md).

## How it stays free for everyone

There are two ways to offer this to the public:

| Model | Cost to you | Decision |
|---|---|---|
| One central website that runs browsers for everybody | Servers, bandwidth, and handling abuse. It grows with every user | Not possible at zero cost |
| **Open-source software that each person or team runs on their own machines** | None: code and downloads can be hosted free on GitHub | **Chosen** |

Users can connect more computers as **workers**, and each one adds what it has. A Mac adds real Safari and iOS simulators, a Linux server adds capacity, and a PC with a phone plugged in adds that phone. This is how the platform grows without a bill for you.

## Scope

- **Websites and mobile apps:** live, automated, visual, accessibility, performance, load and API testing.
- Runs on Windows, macOS and Linux.
- **Personal mode:** starts with one command, open only to that computer.
- **Team mode:** accounts, roles, HTTPS, limits and shared workers.
- **Not planned:** a central hosted service, or thousands of physical devices.

## Architecture

```text
  Dashboard        Playwright / Selenium tests, CI        AI agent (MCP)
      |                          |                             |
      +--------------------------+-----------------------------+
                                 v
                     BrowserHarbor hub (Node.js)
        accounts | sessions | queue | reports | REST + WebSocket
                                 |
       +-------------------------+--------------------------+
       v                         v                          v
  Built-in worker          Linux / Windows worker       Mac worker
  (same computer)          browsers, Android phones     Safari, iOS simulators
```

| Choice | Reason |
|---|---|
| TypeScript on Node.js | Runs on all three systems, and is Playwright's main language |
| Playwright screencast for live view | Measured in Chrome, Edge, Firefox and WebKit on Windows |
| SQLite + local folders | Nothing extra to install. Storage sits behind an interface so a larger database can be added |
| React + Vite dashboard | Common, so contributors can join easily |
| A "provider" interface | Phones, Macs and Selenium plug in without rewriting the core |
| Docker optional | Convenient on Linux servers, but never required |
| Apache-2.0 licence (recommended) | Lets people and companies use it freely, and includes a patent grant |

## Phases

Every BrowserStack product is assigned to a phase in [4-FEATURE-MAP.md](4-FEATURE-MAP.md). Each phase ends with something usable. Do not start the next one until the "done when" checks pass.

### Phase 1: Core and live website testing

**Status: built on 2026-12-29 and tested on Windows.** macOS and Linux are not tested yet. See the [README](../README.md) and [DECISIONS.md](DECISIONS.md).

Choose a browser, version and screen size, open a URL, and control it from the dashboard. Includes mouse, scroll, keyboard, screenshot, console and network panels. Personal mode only, but the data model already has users and workspaces, and the core already treats a phone as just another kind of session.

**Done when:** all four browser engines work from the dashboard, closing a session leaves no browser process behind, and idle sessions close by themselves.

### Phase 2: Live Android app testing

**Status: built, and tested on Windows with a virtual phone.** The check on one real phone is still open.

Upload an APK, install it, and control a USB phone or an emulator from the same dashboard. Includes touch, typing, rotation, logs, screenshots, deep links, and location and network settings where supported. Websites can also be tested in the phone's own browser.

**Done when:** a sample app is installed, controlled and removed on one real phone and one emulator, and no test data is left on the phone.

### Phase 3: Team mode and first public release
Accounts, roles (admin, tester, viewer), workspaces, HTTPS setup, per-user limits, device booking, rules for which sites can be opened, and an audit log. An npm package, an optional Docker image, and documentation.

**Done when:** a new user on a clean Windows, macOS or Linux machine gets a working session by following only the README, and one workspace cannot see another's sessions, apps or files.

### Phase 4: Automation and reports
Run existing Playwright, Selenium, Appium and Maestro tests. Record video, logs and network. Queue sessions above the limit. Show results, history and flaky tests, and create one evidence file per bug.

**Done when:** one existing test of each type runs after changing only its connection settings, extra sessions wait in the queue, and any past session can be replayed.

### Phase 5: Workers, real Safari and iOS

**Status: started early, because iPhones matter most to the first users.** Linked computers work between two servers on one PC. iPhone simulators and the GitHub workflow are built but not yet tested on a Mac. Here the hub connects to the worker through a tunnel, instead of the other way round.

Connect more computers to one hub. Workers connect outwards with a token that can be cancelled. Mac workers add Safari, iOS simulators and iPhones. Users without a Mac get a ready-made GitHub Actions workflow for their own repository.

**Done when:** sessions run on a second computer, a cancelled token stops working, and the same website test shows WebKit, real Safari and iOS simulator results side by side.

### Phase 6: Quality checks for websites and apps
Visual comparison with an approve/reject page, accessibility, performance, responsive view, and a website scanner.

**Done when:** a deliberate layout change is detected on a website and an app, an unchanged page passes 10 runs in a row, and planted accessibility and speed problems are reported.

### Phase 7: Test creation and management
Record a live session as an editable test, export it as code, manage test cases and runs, test and mock APIs, run load tests, and a bug-capture browser extension.

**Done when:** a tester who does not write code creates a working test, its export runs without BrowserHarbor, and one login flow passes on website, Android and iOS.

### Phase 8: Advanced and AI features
Mirror mode, version bisect, an MCP server, test repair and failure explanation. AI is optional, and users connect their own tool. A repaired test always needs a person's approval.

**Done when:** one action is followed on four targets, bisect finds a planted fault, an AI agent completes a web and an Android session through MCP, and AI repair never hides a real bug in the test set.

## Main risks

| Risk | Response |
|---|---|
| A remote browser can open private sites on the network where it runs | Local-only by default. In team mode, block private addresses unless an admin allows them |
| Someone puts it on the public internet without protection | Refuse to accept outside connections unless accounts and HTTPS are configured |
| Users of one server see each other's data | Every record belongs to a workspace. Test this in every phase |
| A bundled tool has a restrictive licence | Bundle only permissive licences. Connect to GADS and similar tools; do not copy them |
| WebKit passes but Safari fails | Label it "WebKit (Safari-like)" and offer real Safari in phase 5 |
| Recordings contain passwords or private data | Mask typed secrets, delete after 14 days by default, no usage tracking |
| The scope is very large | Finish and release in phase order. The first public release is phase 3, not the end |
| A shared phone keeps someone's app or login | Remove apps and data after each session, and tell users not to connect personal phones |
| It works on Windows but not elsewhere | Run tests on Windows, macOS and Linux with GitHub Actions, free for public repositories |

## Before the public release

1. **Name:** BrowserHarbor is a working name. No npm package, GitHub account or repository with that name was found on 2026-12-29. That is not a trademark check.
2. **Ownership:** make sure everyone who contributes is allowed to publish their work under Apache-2.0.
3. **Accounts:** free GitHub and npm accounts to publish the code and package.
4. **Test devices:** at least one Android phone, or a computer that can run the emulator, for phase 2. Access to a Mac for phase 5.
5. **Security contact:** a private way for people to report security problems.
