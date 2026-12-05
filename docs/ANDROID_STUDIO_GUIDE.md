# BMeet & BTalk — Complete Android Studio Development & Publishing Guide (বাংলা + English)

## ১. প্রজেক্ট ফোল্ডার ও কোড কোথায় কী আছে?

| ফাইল / ফোল্ডার | কী কাজে লাগে |
| :--- | :--- |
| `d:\BMeet\public\` | মূল Web/Mobile UI কোড (`index.html`, `styles.css`, `css/`, `js/`, আইকন, লোগো, `manifest.json`, `sw.js`) |
| `d:\BMeet\src\` & `server.js` | Node.js রিয়েল-টাইম WebRTC + BTalk চ্যাট ও কন্টাক্ট ম্যাচিং ব্যাকএন্ড সার্ভার |
| `d:\BMeet\capacitor.config.json` | Capacitor অ্যাপ কনফিগারেশন (`appId: com.brightcareertech.bmeet`, `appName: BMeet & BTalk`, StatusBar, SplashScreen, Contacts) |
| `d:\BMeet\package.json` & `package-lock.json` | ডিপেন্ডেন্সি ও স্ক্রিপ্ট (`npm start`, `npm test`, `npm run android:sync`, `npm run android:open`) |
| `d:\BMeet\android\` | সম্পূর্ণ **Android Studio Native Project** (`settings.gradle`, `build.gradle`, `gradlew.bat`, `gradle/wrapper/`) |
| `d:\BMeet\android\app\build.gradle` | Android অ্যাপের SDK ভার্সন (`compileSdk`/`targetSdk`), ভার্সন কোড ও বিল্ড কনফিগারেশন |
| `d:\BMeet\android\app\src\main\AndroidManifest.xml` | অ্যাপের পারমিশন (`INTERNET`, `CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `READ_CONTACTS`, `VIBRATE`, `WAKE_LOCK`) |
| `d:\BMeet\android\app\src\main\java\com\brightcareertech\bmeet\MainActivity.java` | মূল Android Activity (WebView ও WebRTC মিডিয়া কনফিগারেশন) |
| `d:\BMeet\android\app\src\main\res\` | ব্র্যান্ডেড App Icon (`mipmap-*`), Splash Screen (`drawable-*/splash.png`), Colors ও Strings |

---

## ২. Android Studio-তে প্রজেক্ট ওপেন করার ধাপ (Step-by-Step)

> **গুরুত্বপূর্ণ:** কখনো শুধু `.apk` ফাইল Android Studio-তে ওপেন করবেন না। সবসময় **`android`** প্রজেক্ট ফোল্ডারটি ওপেন করবেন।

1. **এই কম্পিউটারে সরাসরি ওপেন করতে:**
   - **Android Studio** খুলুন → **File → Open** → **`D:\BMeet\android`** সিলেক্ট করে **OK** দিন।
   - নিচে **Gradle Sync** শেষ হওয়া পর্যন্ত অপেক্ষা করুন।
2. **অন্য নতুন Windows কম্পিউটারে নিতে চাইলে (Portable Setup):**
   - prerequisites: **Node.js 18+**, **Java JDK 17**, এবং **Android Studio (Android SDK 34)** ইনস্টল থাকতে হবে।
   - `BMeet-BTalk-Complete-Source-Code.zip` ফাইলটি Extract করুন।
   - Extract করা ফোল্ডারে টার্মিনাল খুলে নিচের ২টি কমান্ড চালান *(এতে Capacitor-এর ৪টি Android প্লাগইন ও ওয়েব অ্যাসেট সিঙ্ক হয়ে যাবে)*:
     ```bash
     npm install
     npm run android:sync
     ```
   - এরপর Android Studio-তে **File → Open** → Extract করা ফোল্ডারের ভেতরের **`android`** ফোল্ডারটি ওপেন করুন।

---

## ৩. সোর্স কোড দেখা ও এডিট করার নিয়ম

- **UI / ডিজাইন / পেজ / জাভাস্ক্রিপ্ট এডিট করতে:** মূল প্রজেক্ট ফোল্ডারের `public/` (যেমন `public/index.html`, `public/css/shell.css`, `public/js/app.js`, `public/js/btalk.js`, `public/js/native-contacts.js`) এডিট করুন। এডিট শেষে ১টি কমান্ড চালান:
  ```bash
  npm run android:sync
  ```
  এটি অটোমেটিক সব নতুন পরিবর্তন `android/app/src/main/assets/public/`-এ কপি করে দেবে।
- **Native Android কোড এডিট করতে:** সরাসরি Android Studio-র ভেতরেই `MainActivity.java`, `AndroidManifest.xml`, `build.gradle`, `res/values/strings.xml` ও আইকন এডিট করতে পারবেন।

---

## ৪. নতুন Debug APK তৈরি ও ফোনে ইনস্টল করা

### Android Studio থেকে নতুন APK তৈরি:
1. উপরের মেনু থেকে ক্লিক করুন: **Build → Build Bundle(s) / APK(s) → Build APK(s)**।
2. বিল্ড শেষ হলে নিচে ডানদিকে **locate** লিংকে ক্লিক করুন অথবা ফোল্ডারে যান:
   `D:\BMeet\android\app\build\outputs\apk\debug\app-debug.apk`

### Android ফোনে ইনস্টল করার ২টি উপায়:
- **উপায় ১ (USB দিয়ে সরাসরি Run):** ফোনে *Developer Options → USB Debugging* অন করে USB কেবল লাগান → Android Studio-তে উপরে আপনার ফোন সিলেক্ট করে সবুজ **Run ▶** চাপুন।
- **উপায় ২ (APK ফাইল দিয়ে ইনস্টল):** `BMeet-BTalk-debug.apk` (বা `app-debug.apk`) ফাইলটি USB বা WhatsApp-এ ফোনে পাঠান → ফোনে ফাইলে ট্যাপ করুন → *"Install unknown apps"* অনুমতি দিয়ে **Install** করুন।
- **অ্যাপ খোলার পর সার্ভার কানেক্ট (১ বার):** অ্যাপের **Settings → Android App & Server Connection**-এ গিয়ে:
  - Android Emulator হলে: `Android Emulator (10.0.2.2)` → **Save & Test**
  - একই Wi-Fi-তে আসল ফোন হলে: `Local Wi-Fi (192.168.0.111)` → **Save & Test**
  - যেকোনো নেটওয়ার্কে লাইভ চালাতে: আপনার Render-এর `https://...onrender.com` URL দিয়ে **Save & Test**।

---

## ৫. Google Play Store-এর জন্য Signed Release APK / AAB তৈরি (ভবিষ্যতে পাবলিশিংয়ের জন্য)

Debug APK শুধুমাত্র টেস্ট করার জন্য। Google Play Store-এ পাবলিশ করতে **Signed App Bundle (`.aab`)** বা **Signed Release APK** লাগবে:

1. প্রথমে `android/app/build.gradle`-এ `versionCode` (যেমন `1` → `2`) এবং `versionName` (যেমন `"1.0"` → `"1.1"`) আপডেট করুন।
2. Android Studio-র উপরের মেনু থেকে যান:
   **Build → Generate Signed Bundle / APK...**
3. **Android App Bundle (`.aab`)** *(Play Store-এর জন্য বাধ্যতামূলক)* অথবা **APK** সিলেক্ট করে **Next** চাপুন।
4. **Key store path**-এ **Create new...** ক্লিক করে নতুন `.jks` Signing Key তৈরি করুন (একটি শক্তিশালী Password ও Alias দিন)।
   > **সতর্কতা:** এই `.jks` Keystore ফাইল ও পাসওয়ার্ডটি Google Drive / পেনড্রাইভে নিরাপদে ব্যাকআপ রাখবেন! এটি হারিয়ে গেলে Play Store-এ এই অ্যাপের নতুন আপডেট আর কখনো দেওয়া যাবে না।
5. **Next** → **release** সিলেক্ট করুন → **Create / Finish** ক্লিক করুন।
6. তৈরি হওয়া ফাইল পাবেন এখানে:
   - AAB: `D:\BMeet\android\app\release\app-release.aab`
   - Release APK: `D:\BMeet\android\app\release\app-release.apk`
7. এরপর [Google Play Console](https://play.google.com/console)-এ লগইন করে নতুন অ্যাপ তৈরি করে `app-release.aab` আপলোড করলেই Play Store রিভিউতে চলে যাবে।
