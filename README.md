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

## Put the server online

The laptop is then no longer needed for trip history. Both services have a free plan. **Never put the connection string, the pairing code or the dashboard password in this repository or in a chat.**

1. **Database (MongoDB Atlas).** Create an account and a *Free* cluster, on AWS in Singapore if offered. Create a database user with a generated password made of letters and numbers only. Choose *Connect*, *Drivers* and copy the connection string, which starts with `mongodb+srv://`. Put the real password in place of `<db_password>`, without the `<` and `>`.
2. **Server (Render).** Sign in with GitHub, choose *New*, *Blueprint* and connect this repository. `render.yaml` fills in everything except `MONGODB_URI`: paste the connection string there and choose *Deploy Blueprint*.
3. **Let the server reach the database.** In Render, open the *driver-alert* service, then *Connect*, *Outbound*, and copy the address ranges. Add each one to the IP access list in Atlas. Do not allow access from anywhere (`0.0.0.0/0`). The server keeps trying and connects by itself. If Render has already given up on the deploy, start it again with *Manual Deploy*.
4. **Check it.** Open the service's `https://….onrender.com` address. Type any user name, and the `DASHBOARD_PASSWORD` shown on Render's *Environment* page.
5. **Connect the phone.** In the app's *Settings*, type the same address and paste `PAIRING_CODE` from that page. This needs app version 0.2 or newer.

Free plan limits: the server sleeps after 15 minutes without use and takes about a minute to wake. Atlas pauses the database after 30 days without a connection and keeps no backups. None of this affects the alarm, which runs on the phone.

GitHub runs the tests on every change to `main` (`.github/workflows/tests.yml`), and Render deploys only if they pass.

## What is where

| Folder | Contents |
|---|---|
| `mobile` | Phone app. React Native, with Kotlin and Java for the camera, face tracking and alarm |
| `mobile/src/detection` | `detector.js` holds the decision rules from the simulator, with the differences listed at its top. `monitor.ts` turns decisions into alarms, voice and the guided test. `report.ts` writes the test report that *Share test report* sends |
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
