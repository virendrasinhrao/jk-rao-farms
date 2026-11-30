J K RAO FARMS - ANDROID LAUNCHER ICON FIX

Files:
- assets/app-icon.png: source image used to create Android launcher icons
- assets/icon-only.png and assets/icon-192.png/icon-512.png: app icon image variants
- package.json: corrected project package file (existing Capacitor 6 dependencies retained)
- .github/workflows/build-apk.yml: workflow updated to generate Android launcher icons before Gradle build

GitHub steps:
1. Keep a backup of your existing package.json and workflow YAML.
2. Replace the repository root package.json with this package.json.
3. Upload assets/app-icon.png (and the other assets files if desired) into a root-level assets folder.
4. Replace .github/workflows/build-apk.yml with this workflow file.
5. Ensure index.html and your manifest/service-worker files remain in the repository root as before.
6. Commit changes and run the workflow from Actions.
7. Install the new APK as an update over the existing app. Do not uninstall the old app first.

Important:
- The workflow keeps the current appId/applicationId from the repository's existing Capacitor config. Do not change that ID, or Android may treat the APK as a different app.
- The icon changes only after building and installing the new APK. Changing index.html alone cannot change the Android launcher icon.
- If Android still shows the old icon after installing, remove the old home-screen shortcut and add the updated app icon from the app drawer; some launchers cache icons.
