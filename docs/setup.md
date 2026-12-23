# Set up Family Frame

This guide takes you from a local demo to a frame receiving daily town-level check-ins from Android phones and iPhones. If your frame is already set up and you’re adding someone, jump to [Add phones](#6-add-phones).

## 1. Try the demo and check what you need

1. Download or clone the repository. Open `mockup/preview.html` from that copy in Chrome.
2. In **Sample data**, tap a person’s tile for their town map, tap the temperature for the five-day forecast, and use **Rotate** to change orientation. The demo runs without a backend or a physical frame.
3. For live setup, have these ready.

   - A Cloudflare account with Workers and D1 access, plus Node.js 22.12 or newer and npm on your computer.
   - An Android-based photo frame with ADB access. The existing APK targets Android 6 (API 23). Android 15 blocks fresh installs of APKs targeting below API 24. This restriction applies to the display app. Daily check-ins from modern Android phones use Automate. [Android 15 install requirements](https://developer.android.com/about/versions/15/behavior-changes-all#minimum-target-api-level)
   - A USB data cable and any hardware needed to keep the frame powered during USB debugging. See [Connect the frame](#4-connect-the-frame).

## 2. Deploy the check-in backend

1. From the repository root, install the Worker dependencies and sign in to Cloudflare. Choose the account where you want the frame’s data stored.

   ```sh
   cd service
   npm ci
   npx wrangler login
   ```

2. Create a D1 database. Copy the `database_id` Wrangler prints.

   ```sh
   npx wrangler d1 create smart-frame
   ```

3. Open [`service/wrangler.toml`](../service/wrangler.toml). In the existing `[[d1_databases]]` entry, replace the placeholder `database_id` with your ID. Keep the binding named `DB` and the database named `smart-frame` so the scripts can find it.
4. From `service/`, initialise the remote database and deploy the Worker.

   ```sh
   npm run schema:remote
   npm run deploy
   ```

5. Save the HTTPS address Wrangler prints. Its two endpoints are the same address with different paths.

   | Path | Used by |
   | --- | --- |
   | `/grid` | The dashboard, with the viewer code |
   | `/checkin` | Each participant’s phone, with their own check-in code |

   Opening the full `/grid` URL in a regular browser tab should return a missing-token error. That confirms you reached the Worker before you set up authentication. [Cloudflare D1 setup reference](https://developers.cloudflare.com/d1/get-started/)

6. Still in `service/`, create a viewer code. Save it privately when printed. The database stores its hash.

   ```sh
   scripts/token.sh --remote add-viewer
   ```

## 3. Configure the dashboard

1. Return to the repository root and copy the example config.

   ```sh
   cd ..
   cp mockup/config.example.js mockup/config.js
   ```

2. Edit `mockup/config.js`. Set `gridUrl` to your deployment’s full HTTPS URL ending in `/grid` and paste the viewer code into `viewerToken`.
3. Populate `people` with one to nine profiles in display order. The dashboard scales the tiles to fit the roster in either orientation. Give each a unique `id` and a `name`. Choose IDs of 1–32 lowercase letters, digits, hyphens, or underscores, such as `sam`. The same ID goes into that person’s token command in step 6.
4. For each optional photo, put a JPEG or PNG in `mockup/photos/` and set the profile’s `photo` to its relative path, for example `photos/sam.jpg`. The app uses an avatar when a photo is missing. Set `homeTowns`, `studyTowns`, and `birthday` if you want the corresponding indicators. The birthday format is `MM-DD`.
5. To show the frame’s weather, fill in its `location` with a name, decimal latitude and longitude, and country. Remove the example `location` if you prefer to hide local weather. The quiet-hours default is 22:00 to 07:00 in the frame’s time zone. Set equal `from` and `until` hours to disable it.
6. Open `mockup/preview.html` and select **Live data**. Check the names, photos, and display order. Before the first phone check-in, a profile shows its name and image without a town.

Keep `mockup/config.js`, participant photos, and check-in codes out of Git. The built APK contains the viewer code and any photos you package, so treat it as private too. [Example configuration](../mockup/config.example.js)

## 4. Connect the frame

The original build used a **10.1-inch Frameo Wi‑Fi Digital Photo Frame** sold with 32 GB of storage. The unit reports `Digital Photo Frame` as its model, runs Android 6.0.1, and has a 1280 × 800 screen, 2.4 GHz Wi‑Fi, and one USB‑C port for power and data. It has no battery. [Amazon UK listing](https://www.amazon.co.uk/dp/B0F181H2L8) · [Photo of the original frame](images/frame.png)

1. If your frame needs separate power and USB data on a single port, wire it as shown below. This is the setup that worked with the original frame and its supplied 5 V / 2 A wall charger. The splitter is a 5 V device intended for Raspberry Pi hardware. [8086 Consultancy USB-C/PWR Splitter](https://lectronz.com/products/usb-c_pwr-splitter)

   | Splitter port | Connects to | Carries |
   | --- | --- | --- |
   | **DATA/POWER** | Frame, via a USB‑C data cable | 5 V and USB 2.0 data |
   | **POWER** | Frame’s wall charger | 5 V input |
   | **DATA** | Computer, via a USB data cable | USB 2.0 data |

2. Connect the frame to Wi‑Fi. Use a 2.4 GHz network for the original model. Check the frame’s time and time zone so the clock and quiet hours line up with local time.
3. On the original frame, open **Settings → About**, enable **Beta Program**, and switch on **ADB Access**. On other Android devices, use the device’s USB debugging settings.

## 5. Build and install the Android dashboard

1. Install JDK 17, Android SDK Build-Tools and a platform, plus Platform Tools for `adb`. On macOS with Homebrew, from the repository root:

   ```sh
   brew install openjdk@17
   brew install --cask android-commandlinetools android-platform-tools
   export JAVA_HOME="$(brew --prefix openjdk@17)"
   export ANDROID_SDK_ROOT="$(brew --prefix)/share/android-commandlinetools"
   export PATH="$JAVA_HOME/bin:$PATH"
   sdkmanager --sdk_root="$ANDROID_SDK_ROOT" --licenses
   sdkmanager --sdk_root="$ANDROID_SDK_ROOT" "platforms;android-34" "build-tools;34.0.0"
   ```

   If you already have an Android SDK, point `ANDROID_SDK_ROOT` at it and `JAVA_HOME` at your JDK 17 installation. Make sure `adb` is on your path. [Homebrew SDK tools](https://formulae.brew.sh/cask/android-commandlinetools) · [Android SDK package manager](https://developer.android.com/tools/sdkmanager)

2. With the frame powered and connected, check that ADB sees it.

   ```sh
   adb devices -l
   ```

   If it says `unauthorized`, accept the USB debugging prompt on the frame and run the command again. Proceed when the status is `device`.
3. Build the signed APK, install it, and start it.

   ```sh
   app/build.sh
   adb install -r app/build/family-frame.apk
   adb shell am start -n app.smartframe/.MainActivity
   ```

4. To start the dashboard automatically, choose **Family Frame** as Android’s **Home app**. On the original frame, disable any Frameo sleep schedule that takes over the display. Verify the dashboard returns after a restart.
5. Tap the upper-right corner for **Refresh**, **Wi-Fi**, and brightness controls. Alternate between portrait and landscape if you use both.

The build creates `app/debug.keystore` if it’s missing. Retain that file so Android accepts future updates signed by the same key. Rebuild and reinstall after changing the roster, configuration, or photos.

## 6. Add phones

1. For each person, add a profile in `mockup/config.js` if they don’t have one yet. From `service/`, issue a separate participant code using their exact profile ID. For example:

   ```sh
   scripts/token.sh --remote add-person sam
   ```

2. Send each person their own participant code and the full HTTPS `/checkin` URL. Use the instructions for their phone.

   | Phone | Guide |
   | --- | --- |
   | Android | [Automate setup](set-up-instructions-android.md), including background location, a daily schedule, and a first test |
   | iPhone | [Shortcuts setup](set-up-instructions.md), including the check-in shortcut and daily personal automation |

3. Have each participant run a first check-in. If you added a profile to an installed frame, rebuild and reinstall the APK to load it. Select **Refresh** on the frame or wait for its next 30-minute poll.
4. Verify the person’s town appears under the correct name and that tapping it opens the map. Check the timestamp against the first check-in. A check-in older than three days stops appearing on the tile.

The Worker keeps the latest town and country per participant. Maps are bundled. When the dashboard loads town weather, it sends the town’s map coordinates to Open-Meteo.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| No device in `adb devices -l` | Check frame power, the splitter’s **DATA** port, the USB data cable, and **ADB Access**. |
| The frame shows demo profiles | Check that `mockup/config.js` existed when you built the APK, then rebuild and reinstall. |
| A phone check-in returns `401` or `403` | Check the participant’s code and `Bearer ` prefix. The viewer code belongs to the frame. |
| A phone check-in returns `400` | Check that the JSON body includes both `town` and `country`. The phone’s place lookup can leave one blank. |
| A profile has no town after a successful check-in | Check the profile ID against the ID used for that code. Check Wi‑Fi, then refresh. |
| The screen is black | Check local time and quiet hours. If you selected **Screen off** in Family Frame, tap the screen to wake it. |
| Android refuses an APK update | Check that you built the new APK with the same signing key as the installed copy. |

From `service/`, use `scripts/token.sh --remote list` to see token roles and hash prefixes. To remove a participant’s access, run `scripts/token.sh --remote revoke-person sam` with their profile ID. This revokes their codes and clears their last check-in. Remove their profile and rebuild the APK if you also want their tile gone.

## Run the tests

From the repository root:

```sh
npm ci
npm ci --prefix service
npx playwright install chromium
npm test
```

The suite runs dashboard logic tests, Chromium tests, and Worker integration tests using a temporary local D1 database. On Linux, use `npx playwright install --with-deps chromium` if Chromium needs system dependencies. With the Android build tools installed, run `npm run test:apk` to build the signed APK and smoke-test its bundled dashboard in Chromium. Test ADB and Android WebView on the physical frame.

## Demo screenshots

<img src="../mockup/grid-1280x800.png" alt="Landscape dashboard with fictional profiles" width="480">
<img src="images/forecast.png" alt="Five-day forecast on the landscape dashboard" width="480">
<img src="images/map-nairobi.png" alt="Landscape dashboard with the Nairobi check-in map open" width="480">
