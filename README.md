# BrowserHarbor

Test websites and mobile apps on real browsers and phones from one dashboard, free and on your own computer.

Choose a browser or phone, enter an address or install your app, and control it live. Pages, passwords and screenshots stay on your computer, unless you [link another one](docs/IPHONE.md).

> **Status:** websites and Android apps work, for one person. iPhone simulators are new and have not been tested on a Mac yet. Teams and automated tests come later: see the [plan](docs/2-PLAN.md) and the [feature map](docs/4-FEATURE-MAP.md).
> Tested on Windows 11 with a virtual Android phone, and automatically on Windows and Linux at GitHub. macOS is being tested. Real Android phones should work but have not been tested yet.

## Start

You need [Node.js 24 or newer](https://nodejs.org). Administrator rights are not needed on Windows or macOS.

```sh
npm install
npm start
```

Open the address that it prints. It contains your private access token. Press Ctrl+C to stop.

Installed Chrome and Edge are found automatically. For Firefox, WebKit, Chromium or an older Chrome, use the download buttons under **Add browsers and phones**.

**On Linux**, Firefox and WebKit need some system libraries. After the first download, run `sudo npx playwright install-deps`.

## What you can do

- **Browsers:** Chrome, Edge, Chromium, Firefox, WebKit, and Chrome versions from 113 onwards.
- **Screens:** desktop sizes, a custom size, and simulated phones and tablets with touch and rotation.
- **Control:** mouse, scrolling, keyboard, shortcuts, pasting, tabs, popups, page dialogs and drop-down lists.
- **Inspect:** console messages, network requests, downloads and screenshots.
- **Android phones:** a virtual phone, or your own phone by cable. Install an `.apk`, tap, type, turn, open app links, read the app log and crash reasons, slow down the network, and set the GPS location (virtual phone only).
- **iPhones:** Apple's simulators with real Safari and your own app. They need a Mac, or one borrowed from GitHub: see [Test on an iPhone](docs/IPHONE.md).

Click the live page to type in it. A yellow frame shows that your keyboard controls the remote browser. **Press Esc twice** to leave.

## Android phones

**Virtual phone:** press its download button on the start page (2.4 GB, and about 12 GB on disk). It needs about 3 GB of free memory and hardware virtualization: on Windows, the feature "Windows Hypervisor Platform"; on Linux, access to `/dev/kvm`.

**Your own phone:** Android 7 or newer. In its settings, open **About phone** and tap **Build number** seven times. Then switch on **USB debugging** under **Developer options**, connect the cable, and accept the question on the phone. When the session ends, apps you installed are removed and the changed settings are put back.

On both, `localhost` opens pages from your computer.

## Good to know

- **WebKit is not Safari.** It uses the same engine, so it finds many Safari problems, but check important pages in real Safari too.
- **Firefox is the build that comes with Playwright**, not the Firefox you installed.
- **Simulated phones in a browser are not real phones.** They copy the screen size, touch and browser identity only.
- Not supported yet: uploading files to a page, sound, copying text out of the remote browser, and date or colour pickers. You can still type dates.

## Security

A remote browser can open anything your computer can reach, including private sites on your network.

- BrowserHarbor accepts connections from this computer only. The one exception is `npm run share`, which you start yourself: see [Is this safe?](docs/IPHONE.md#is-this-safe) This cannot be changed until accounts and HTTPS arrive in phase 3.
- Every request needs the access token. Treat the printed address like a password. To get a new token, stop BrowserHarbor, delete the `token` file in the data folder, and start again.
- Only `http` and `https` pages can be opened, so a session cannot read files on your computer.
- Each session has its own browser process, cookies and storage, which are deleted when it ends.
- Typed text and page addresses are never written to the server's output, and there is no usage tracking. The browsers themselves may contact their makers, as they do in normal use.

## Settings

Settings are in `config.json` in the data folder: `.browserharbor` in your home folder, or the folder named in `BROWSERHARBOR_HOME`. Restart after a change.

| Setting | Default | Meaning |
|---|---|---|
| `port` | `4700` | Port of the dashboard |
| `maxSessions` | `4` | Browsers that may run at once |
| `idleTimeoutMinutes` | `10` | Unused sessions close after this time |
| `frameQuality` | `70` | Picture quality from 20 to 100. Lower uses less processor time |
| `keepFilesDays` | `14` | Screenshots and downloads are deleted after this time |
| `browsersDir` | `browsers` in the data folder | Where downloaded browsers are kept. All of them together need about 1.6 GB |
| `androidDir` | `android` in the data folder | Where the Android tools and the virtual phone are kept |
| `adbPath` | found automatically | The `adb` program to use, if you have your own |
| `iosDir` | `ios` in the data folder | Where the iPhone control program is kept (Mac only) |
| `browserSandbox` | `true` | Chrome's own protection against harmful pages. Keep it on if you can |

## Problems

| What you see | What to do |
|---|---|
| "This page needs its access link" | Open the full address printed in the terminal |
| "The port is already in use" | BrowserHarbor may be running already. Otherwise, change `port` |
| A browser does not start on Linux | Run `sudo npx playwright install-deps`. On Ubuntu 23.10 or newer, Chromium may also need `"browserSandbox": false`. Then open only pages you trust |
| The virtual phone does not start | Close other programs so that 3 GB of memory are free, and check that hardware virtualization is on |
| A phone is connected but not listed | Unlock it and accept "Allow USB debugging" |
| Everything is slow | Close sessions, or lower `maxSessions` and `frameQuality` |
| A company network blocks downloads | Use the Chrome or Edge that is already installed |

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md). Design choices are explained in [docs/DECISIONS.md](docs/DECISIONS.md).

Licensed under [Apache-2.0](LICENSE). Chrome, Edge, Firefox and Safari are trademarks of their owners, who are not connected with this project.
