# Driver Alert

A pilot app that sounds a loud alarm when a driver's eyes stay shut or their head drops.

**Test it only while seated or parked, never while driving.** Accuracy with real people and real phones has not been measured yet.

## Run it

You need an Android phone (Android 8 or newer) and its USB cable.

**Once, on the phone:** open Settings, About phone, and tap *Build number* 7 times. Then open Developer options and switch on *USB debugging*.

1. On the laptop, double-click **1-start-server**. Leave the window open. It shows a 6-digit pairing code.
2. Connect the phone by USB, then double-click **2-install-on-phone**. Tap *Allow* on the phone if it asks.
3. Open **Driver Alert** on the phone, tap *Start*, allow the camera and follow the voice.
4. To see trips on the laptop: in the app open *Settings*, type the pairing code and tap *Connect*. Then open <http://localhost:4000> on the laptop.

The alarm works without the laptop and without internet. Records wait on the phone and are sent the next time the server can be reached. After unplugging the cable, run step 2 again to reconnect.

**Using Wi-Fi instead of the cable:** copy `backend\.env.example` to `backend\.env`, set `HOST=0.0.0.0`, restart the server and type the *Phone address* it shows into the app. Windows may ask to allow Node.js through the firewall; allow private networks only. This link is not encrypted, so use it only on your own Wi-Fi.

## What is where

| Folder | Contents |
|---|---|
| `mobile` | Phone app. React Native, with Kotlin and Java for the camera, face tracking and alarm |
| `mobile/src/detection` | `detector.js` holds the decision rules from the simulator, unchanged. `monitor.ts` turns decisions into alarms, voice and the guided test |
| `backend` | Node.js server (Express), MongoDB records and the dashboard |
| `data` | The database files. Delete nothing here unless you want to lose the history |
| `reference` | The earlier simulator and Android app, for comparison |
| `tools` | Node.js, Java, MongoDB and the Android build tools. Used only by this project |

## For developers

**On a new computer:** the `tools` folder and signing keys are not on GitHub. Put Node.js 26, Java 17, MongoDB 9 and the Android SDK in `tools` as `node`, `jdk`, `mongodb` and `android-sdk`, then run `npm install` in both `backend` and `mobile`.

In PowerShell, run `. .\tools\env.ps1` first. It sets the paths for that window only.

- Backend tests: `cd backend; npm test` (needs MongoDB running; uses a separate `driver_alert_test` database)
- App tests: `cd mobile; npm test` and `npm run types`
- Camera picture tests: `cd mobile\android; .\gradlew.bat :app:testDebugUnitTest`
- Rebuild the app: double-click `3-rebuild-app`
- Smaller file for 64-bit phones, to download without a cable: `.\scripts\rebuild-small-app.ps1`

Things to know:

- **MediaPipe is pinned at 0.10.21.** Newer versions send usage metrics to Google.
- **The alarm never waits for the network or the database.** If the camera or the app stops responding for 5 seconds, native code tells the driver.
- **No picture or video is saved or sent.** The server has no field for one.
- **The app file is signed with React Native's public test key.** Make a private key before giving it to anyone outside the pilot.
- **Stage 2:** the ESP32 unit can pair with `kind: "esp32"` and send the same records, with a `location`.
