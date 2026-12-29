# Research: a zero-cost BrowserStack alternative

Checked on 2026-12-29. "Measured" means it was run on the development computer, a Windows 11 laptop. "Source" means it was read from the project's own docs or repository. Anything weaker is marked.

## Conclusion

You can build a free platform that covers most daily BrowserStack work, and beats it in a few areas. You cannot get BrowserStack's large pool of physical phones for free. Nobody can, because that part is hardware.

The best approach is to **build a small core of our own on Playwright, and plug in existing open-source tools for mobile**. No single open-source project covers desktop browsers, phones, visual testing and AI together.

**For a general-purpose product,** publish open-source software that people run on their own machines. A central website running browsers for everybody would need paid servers and abuse handling, so it cannot stay at zero cost.

This affects which tools can be used:

- Tools with permissive licences (MIT, Apache-2.0) can be included.
- GADS's UI cannot be redistributed, so users would have to install GADS themselves.
- docker-android collects usage data, so it should not be a default.
- Users can add their own Macs, PCs and phones, which adds coverage at no cost to the project.
- GitHub's free Mac runners must be used from each user's own repository, for that repository's software.

## What BrowserStack sells, and the free equivalent

This is the short version. [4-FEATURE-MAP.md](4-FEATURE-MAP.md) covers every product.

| BrowserStack product | Free equivalent | How close |
|---|---|---|
| Live (manual desktop browsers) | Own core: Playwright screencast + remote input | Strong for Chrome, Edge, Firefox engine. WebKit is close to Safari, not identical |
| Automate (Playwright / Selenium) | Playwright server; Selenium Grid 4 | Strong, limited by the computers connected |
| Old browser versions | Chrome for Testing downloads | Strong for Chrome. Old Safari is not available |
| Percy (visual testing) | Playwright screenshot comparison + own review page | Good |
| Accessibility | axe-core | Good for automated checks |
| Test reports / observability | Own dashboard + Playwright traces; ReportPortal if you outgrow it | Good |
| Local testing (tunnel) | Not needed: the browsers already run inside your network | Better |
| AI agents | Playwright planner, generator and healer agents; Playwright MCP | Good, using an AI tool you already have |
| App Live, Android | Emulators, plus your own phones through STF or scrcpy | Good for the phones you own |
| App Live, iOS | iOS simulators on a Mac, or on GitHub's Mac runners | Partial |
| Thousands of real devices | None. Firebase Test Lab gives a small daily quota | Weak |

For scale, third-party pages list Automate at about $99-129 and App Automate at about $199 per parallel test per month. BrowserStack's own page was not read directly, so check it before quoting a figure.

## What an ordinary work computer allows

| Item | Finding | Effect |
|---|---|---|
| Docker, WSL, Java, adb | Often not installed | A Docker-first design would keep many people out |
| Administrator rights | Often missing | The core must install without them |
| Windows Hypervisor Platform | Off by default | The virtual phone needs an administrator to turn it on once |

A core that needs no administrator rights is easier for everyone to install.

## Test: can we stream a live browser for free?

Script: [`spike/live-stream-spike.mjs`](../spike/live-stream-spike.mjs), Playwright 1.66.1, headless, 1280x720.

**Correction, 2026-12-29:** the first version of this table came from pictures that Playwright had shrunk to about 800x450, which made the browsers look faster than they are. The numbers below replace it. They come from the finished phase 1 server at full size, with all four browsers running at the same time (`npm run measure`).

| Browser | Version | Pictures/s | Click to visible change, median | Worst of 20 | CPU, % of one core | Memory |
|---|---|---|---|---|---|---|
| Chrome (real) | 159 | 60 | 50 ms | 161 ms | 266 | 497 MB |
| Edge (real) | 159 | 60 | 37 ms | 325 ms | 234 | 487 MB |
| Firefox (Playwright build) | 162 | 22 | 160 ms | 224 ms | 81 | 521 MB |
| WebKit (Playwright build) | 27.2 | 15 | 102 ms | 224 ms | 90 | 193 MB |

The server itself used 58% of one core and 167 MB. CPU was measured while every page was animating without a break, which is close to the worst case.

**Limits of this test:** a simple page, one run, and pictures received on the same PC. Drawing them on the screen and sending them over a network add to the delay.

## Tools checked (GitHub, 2026-12-29)

| Tool | Licence | Status | Decision |
|---|---|---|---|
| Playwright | Apache-2.0 | Active | **Use: core engine** |
| Playwright MCP + test agents | Apache-2.0 | Active | **Use: AI layer** |
| Selenium Grid / docker-selenium | Apache-2.0 | Active, 4.55 | Use later for Selenium users. Video needs Docker |
| axe-core | MPL-2.0 | Active | **Use: accessibility** |
| Appium, go-ios, scrcpy | Apache-2.0 / MIT / Apache-2.0 | Active | Use for phones |
| DeviceFarmer STF | Apache-2.0 | Active | Best for owned Android phones. Needs Linux/Docker; Windows is unsupported |
| GADS | AGPL-3.0 + closed UI | Active | Works on Windows, needs MongoDB. The UI is for internal use only: no modifying or redistributing |
| tapflow | MIT | Active, v0.x | Best free iOS simulator option **if you get an Apple silicon Mac** |
| appium-device-farm | Apache-2.0 | Active | Automation only. Manual control was removed in v12 |
| docker-android | Custom Apache-2.0 | Active | Free images cover Android 11-14 only, and collect usage data. Prefer Google's own emulator |
| ws-scrcpy | MIT | Active | Fallback |
| Selenoid, Zalenium | - | **Archived** | Avoid |

## Safari and iOS

| Option | Real Safari? | Cost | Catch |
|---|---|---|---|
| Playwright WebKit on Windows | No, same engine family | Free | Video codecs and some behaviour differ. Good for daily checks |
| GitHub Mac runners | **Yes**: Safari 27.2 and iOS 26.x simulators | Free for public repositories | Batch tests only. Up to 5 Mac jobs at once. Tests are public and cannot reach internal sites |
| Your own Mac | Yes | Free if you already have one | Apple's licence does not allow macOS on non-Apple hardware |
| Your own iPhone | Yes | Free Apple account | The signed helper app expires after 7 days, limit of 3 devices, and a Mac is the practical way to build it |

GitHub's terms do not allow using its runners as a general service. They must test the software in that repository, so they cannot power a public "live Safari" product.

## What "more advanced" can realistically mean

1. **Mirror mode:** click once and see it happen in Chrome, Edge, Firefox and WebKit side by side.
2. **Version bisect:** automatically find the Chrome version where a bug first appeared. The Chrome 120 test shows that pinned versions work.
3. **Live session to test:** record a manual session and export a Playwright test.
4. **One evidence bundle per bug:** video, trace, console, network and steps in one file.
5. **AI access:** let Claude Code or another agent drive sessions and explain failures through MCP.
6. **Privacy:** pages, builds and recordings stay on your machine. The exception is anything you send to a cloud AI model.

## Remaining costs and limits

- Each user provides their own computer, phones or Mac.
- AI features need an AI tool you already pay for, or a small local model. This laptop's GPU is modest, so expect weaker results locally.
- Tailscale's free plan is for non-commercial use. Cloudflare Zero Trust is free for up to 50 users.
- Firebase Test Lab's free plan allows 10 virtual and 5 physical test runs per day. Google has announced a paid successor, the Developer Device Platform.
- Samsung Remote Test Lab gives free daily credits for real Galaxy phones.
- Avoid the name "BrowserLab": it was [Adobe's cross-browser testing service](https://en.wikipedia.org/wiki/Adobe_BrowserLab), closed in 2013.
- Do not use the BrowserStack name, logo or design in the product.

## Sources

- [Playwright browsers](https://playwright.dev/docs/browsers), [test agents](https://playwright.dev/docs/test-agents), [screencast API](https://playwright.dev/docs/api/class-screencast)
- [docker-selenium](https://github.com/SeleniumHQ/docker-selenium), [Selenoid](https://github.com/aerokube/selenoid), [Zalenium](https://github.com/zalando/zalenium)
- [DeviceFarmer STF](https://github.com/DeviceFarmer/stf), [GADS](https://github.com/shamanec/GADS), [GADS UI licence](https://github.com/shamanec/GADS/blob/main/PROPRIETARY-LICENSE.txt), [tapflow](https://github.com/jo-duchan/tapflow)
- [appium-device-farm](https://github.com/AppiumTestDistribution/appium-device-farm), [docker-android](https://github.com/budtmo/docker-android), [go-ios](https://github.com/danielpaulus/go-ios)
- [GitHub runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners), [Actions limits](https://docs.github.com/en/actions/reference/limits), [Actions terms](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features), [macOS 26 image](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md)
- [Apple membership comparison](https://developer.apple.com/support/compare-memberships/), [Firebase Test Lab quotas](https://firebase.google.com/docs/test-lab/usage-quotas-pricing)
- [Cloudflare Zero Trust plans](https://www.cloudflare.com/plans/sase-zero-trust.md), [Tailscale free plans](https://tailscale.com/docs/account/manage-plans/free-plans-discounts.md)
- [BrowserStack documentation](https://www.browserstack.com/docs), [App Live device features](https://www.browserstack.com/docs/app-live/native-device-features), [Samsung Remote Test Lab](https://developer.samsung.com/remotetestlab/docs/1/about-remote-test-lab), [Firebase pricing](https://firebase.google.com/pricing), [Developer Device Platform](https://cloud.google.com/products/developer-device-platform)
- [Android emulator console](https://developer.android.com/studio/run/emulator-console), [Artillery](https://github.com/artilleryio/artillery), [Maestro](https://github.com/mobile-dev-inc/Maestro), [Midscene](https://github.com/web-infra-dev/midscene)
- Pricing, third-party: [TestMu AI](https://www.testmuai.com/blog/browserstack-pricing/), [G2](https://www.g2.com/products/browserstack/pricing)
