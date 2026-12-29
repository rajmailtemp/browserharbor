# scrcpy server 5.2

`scrcpy-server-v5.2` is the unchanged file from the [scrcpy 5.2 release](https://github.com/Genymobile/scrcpy/releases/tag/v5.2), used under the [Apache-2.0 licence](LICENSE). BrowserHarbor copies it to an Android device for the length of a session, to receive the picture and send touches.

SHA-256: `24c077cb675b72adfa759e9d46a561585201a999fba172e196de85c71aae7e56`

The protocol changes between versions. When you update the file, compare `src/server/providers/android/scrcpy.ts` with the new version's source, then run the Android tests.
