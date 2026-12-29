# Contributing

```sh
npm install
npm run test:setup              # downloads the test browsers into .cache, about 1.6 GB
npm run test:setup -- android   # optional: the virtual phone, a 2.4 GB download
npm run test:setup -- ios       # optional: iPhone simulators, on a Mac with Xcode
npm test                        # types, lint, server tests, dashboard tests
```

| Command | Purpose |
|---|---|
| `npm run test:server` | Hub, security, browser and clean-up tests, then the phone tests |
| `npm run test:e2e` | Uses the real dashboard in all browsers |
| `node --test --test-concurrency=1 tests/server/android-*.test.ts` | Phone tests. Run them one at a time: two virtual phones at once are too slow for reliable results |
| `npm run demo` | Starts the small website that the tests use |
| `npm run measure` | Measures speed, processor time and memory of four browsers |

## Where things are

| Folder | Contents |
|---|---|
| `src/shared` | The messages between dashboard, hub and providers |
| `src/server` | The hub: access, sessions, live connection, storage |
| `src/server/providers` | One folder for each source of sessions. Only `local` knows about Playwright, only `android` about adb, only `ios` about Xcode |
| `src/web` | The dashboard. All its text is in `strings.ts` |
| `demo`, `tests`, `scripts` | Test website, tests, tools |

## Adding a provider

1. Implement `SessionProvider` from `src/server/providers/provider.ts`, and add it to the list in `src/server/providers/all.ts`.
2. Report honest `capabilities`. The dashboard shows controls from them, so it should need no changes.
3. Run `providerContract` from `tests/contract.ts` against it. `tests/fakePhone.ts` is a small example.

`BROWSERHARBOR_TEST_PHONE=<serial>` runs `android-connected.test.ts` on a real phone. The demo apps are in `demo/android` and `demo/ios`; `scripts/build-demo-app.ts` and `scripts/build-demo-ios.ts` build them.

## Rules

- Fix the cause of a failing test. Do not skip it or add a fixed delay.
- Everything must work without paid services and without administrator rights.
- Use dependencies with MIT, Apache-2.0, BSD, ISC or MPL-2.0 licences, with exact versions.
- Report security problems privately to the maintainers, not in a public issue.
