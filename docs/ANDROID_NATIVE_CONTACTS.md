# Android Native Full Phonebook Integration (Capacitor + READ_CONTACTS)

## Why Two Modes Exist (PWA vs Native Android App)

1. **Web / PWA (Currently Running):**
   - Uses the standard W3C **Web Contact Picker API** (`navigator.contacts.select(['name', 'tel', 'email'], { multiple: true })`) on **Android Chrome / Edge over HTTPS**.
   - By browser privacy design, the Web Contact Picker API **only returns contacts explicitly chosen by the user** inside Android's system picker sheet — it never grants unrestricted access to the entire phonebook database.

2. **Full Searchable Android Phonebook (Optional Native Android Wrapper):**
   - Already wired on the frontend inside [public/js/native-contacts.js](file:///d:/BMeet/public/js/native-contacts.js) (`BMeetContacts.loadNativeAndroidContacts()`).
   - Requests Android's runtime permission `android.permission.READ_CONTACTS` **only** when the user explicitly clicks **Load All Android Contacts** and confirms the in-app permission explanation.
   - Loaded contacts stay **100% local in memory** for instant search (name, partial/full phone, `+91`, regional scripts). Only explicitly checked contacts are sent to `/api/btalk/contacts/sync`.

## Build Steps When Ready for an Android APK / Play Store Release

1. Install Capacitor CLI and the Contacts plugin in a separate Android build environment:
   ```bash
   npm install @capacitor/core @capacitor/android @capacitor-community/contacts
   npm install -D @capacitor/cli
   npx cap add android
   ```
2. Ensure `android/app/src/main/AndroidManifest.xml` declares **only** the required permission (no unnecessary permissions):
   ```xml
   <uses-permission android:name="android.permission.READ_CONTACTS" />
   ```
3. Point `capacitor.config.json` `server.url` to your deployed live HTTPS BMeet & BTalk URL (or bundle `public/`), then sync & build:
   ```bash
   npx cap sync android
   npx cap open android
   ```
4. `BMeetContacts.detectCapabilities()` automatically detects `window.Capacitor.isNativePlatform()` and `window.Capacitor.Plugins.Contacts` and enables the **Load All Android Contacts** button automatically.
