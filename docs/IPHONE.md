# Test on an iPhone

Apple allows iPhone simulators on Macs only. BrowserHarbor uses them in three ways:

| You have | What to do |
|---|---|
| BrowserHarbor on a Mac | Nothing special: install Xcode, then press **Download Support for iPhone and iPad simulators** on the start page |
| A Mac, but you work on another computer | [Link your Mac](#link-your-own-mac) |
| No Mac | [Borrow one from GitHub](#borrow-a-mac-from-github) |

## What works on a simulator

- **Real Safari**, and your own app
- Touch, typing, turning the screen, Home and lock
- App log, crash reports with the reason, screenshots
- App links such as `myapp://cart`, and GPS location

What a simulator cannot do: apps from the App Store, camera, Face ID hardware, phone calls, Apple Pay, and the real speed of a phone. Slow networks cannot be simulated on it yet. Check important things on a real iPhone too.

**Your app must be a simulator build.** An `.ipa` for real iPhones does not run on a simulator. In Xcode, choose a simulator, build, then zip the `.app` folder. Expo and other build services call it a "simulator build" and give you a `.tar.gz`, which works as it is.

## Link your own Mac

1. In BrowserHarbor on your own computer, press **Add devices**. Under **Use another computer**, copy your link key.
2. On the Mac, download BrowserHarbor and run `npm install`, then `npm run share -- YOUR_KEY`.
3. It prints a link code. Paste the code into BrowserHarbor and press **Link computer**.

The simulators now appear in your list of browsers and phones. Keep the program on the Mac running while you test.

## Borrow a Mac from GitHub

You need a GitHub account and your own copy (fork) of this project. For public projects GitHub does not charge for this. For private ones, minutes on a Mac use up the free monthly amount quickly.

1. In BrowserHarbor, press **Add devices**. Under **Use another computer**, copy your link key.
2. On GitHub, open your copy of the project, then **Actions**, **iPhone**, **Run workflow**. Paste the key and press **Run workflow**.
3. Wait until a Mac is free. GitHub has few free Macs, so this can take from some minutes to hours. The job asks for several kinds at once and tries again by itself, up to 12 times.
   When one is ready, the step **Open this step and copy the link code** shows a code that starts with `bh1.` The same code is in the file `link.txt` on the branch `iphone-link`.
4. Paste the code into BrowserHarbor and press **Link computer**.

The Mac switches itself off after the time you chose. To stop earlier, press **Cancel workflow**. Next time, start a new run and use its new code.

GitHub's [terms](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features#actions) allow its computers only for work on the software project in that repository. Use this to test your own project, and do not use it as a general device service for others.

A Mac at GitHub cannot open `localhost` pages or private sites of your network. A Mac of your own on the same network can open its private sites.

## Is this safe?

- The link key is not a secret. The link code is encrypted, and only the BrowserHarbor that made the key can read it, so it may appear in a public log and on a public branch.
- The other computer gets a new access token every time, and stops accepting it when the program ends.
- The connection goes through a free tunnel of Cloudflare. It is encrypted on the way, but Cloudflare could technically read it. **Do not use real passwords or customer data.** An app you upload also passes through it.
- Anyone who can start workflows in your GitHub copy can share a Mac with their own link key, never with yours.
