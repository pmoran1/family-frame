The Android app packages `mockup/grid.html` directly, so dashboard changes affect both the browser preview and the APK. Keep the dashboard compatible with the Android 6 build target and WebView 106.

- Setup and verification commands are in [README.md](README.md).
- Demo profiles live in `mockup/sample-data.js`. Use fictional data in tracked files and screenshots.
- Deployment-specific details belong in the local `mockup/config.js`. Its public template is `mockup/config.example.js`.
- For service changes, run `npm test` from `service/`. The test suite uses a temporary local D1 database.
