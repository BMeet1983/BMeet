# BMeet & BTalk — Android Studio Complete Guide (বাংলা + English)

## কোনো কোড কপি-পেস্ট করতে হবে না!
আপনার সম্পূর্ণ **Android Studio প্রজেক্ট** ইতিমধ্যেই তৈরি এবং কনফিগার হয়ে গেছে এই ফোল্ডারে:
**`d:\BMeet\android`**

এর মধ্যে যা যা অটোমেটিক সেট করা আছে:
1. **সম্পূর্ণ অ্যাপ ডিজাইন (First Page → Second Page → সব পেজ):**
   - **First Page:** Branded Splash Screen (`#0A1F44`) → **BMeet Home** (Instant BMeet, Join Room, 4-Language Live Demo, Schedule, Voice Matrix, 5-Slot Android Bottom Nav)
   - **Second Page:** **BTalk Login / Chats / Active Conversation** + **Green Room** + **Live HD Video Meeting**
   - **Contacts Page:** Native Android `READ_CONTACTS` পূর্ণ ফোনবুক সার্চ (বাংলা/হিন্দি/ইংরেজি নাম, আংশিক/পূর্ণ নম্বর, `+91`) + Select All + BMeet & BTalk ম্যাচিং
   - **Notifications, Settings & Admin Panel:** Settings-এ সরাসরি **Android App Server URL** সেটিংস (`Emulator 10.0.2.2` / `Wi-Fi 192.168.0.111` / `Live Render HTTPS`)
2. **Android Native Features:**
   - Branded App Icon (`ic_launcher`, `ic_launcher_round`, adaptive foreground) ও Splash Screen
   - Hardware / Gesture **Back Button** সাপোর্ট (`@capacitor/app`)
   - Dark Navy **Status Bar** (`@capacitor/status-bar`)
   - WebRTC **Camera & Microphone** অটো পারমিশন হ্যান্ডলার (`CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`)
   - Native Android **Contacts Plugin** (`@capacitor-community/contacts` + `READ_CONTACTS`)

---

## Android Studio-তে ওপেন ও রান করার ধাপ (Step-by-Step)

### ধাপ ১: Android Studio-তে প্রজেক্ট ওপেন করুন
1. আপনার কম্পিউটারে **Android Studio** খুলুন।
2. **Open** (অথবা **File → Open**) এ ক্লিক করুন।
3. ফোল্ডার সিলেক্ট করুন: **`D:\BMeet\android`** → **OK** ক্লিক করুন।
4. নিচে **Gradle Sync** শেষ হওয়া পর্যন্ত কয়েক সেকেন্ড অপেক্ষা করুন।

### ধাপ ২: মোবাইলে বা Emulator-এ অ্যাপ চালান (Run ▶)
- **নিজের Android ফোনে চালাতে:**
  1. ফোনে **Settings → About Phone → Build Number**-এ ৭ বার ট্যাপ করে **Developer Options** অন করুন।
  2. **USB Debugging** অন করে USB কেবল দিয়ে ফোনটি ল্যাপটপে লাগান।
  3. Android Studio-র উপরে আপনার ফোনের নাম সিলেক্ট করে সবুজ **Run ▶** বাটনে ক্লিক করুন।
- **অথবা সরাসরি APK ফাইল বানিয়ে ফোনে ইনস্টল করতে:**
  1. Android Studio-র উপরে মেনু থেকে: **Build → Build Bundle(s) / APK(s) → Build APK(s)**।
  2. তৈরি হওয়া APK পাবেন এখানে:
     `D:\BMeet\android\app\build\outputs\apk\debug\app-debug.apk`
  3. এই `.apk` ফাইলটি ফোনে নিয়ে ট্যাপ করলেই **BMeet & BTalk** ইনস্টল হয়ে যাবে!

### ধাপ ৩: অ্যাপ খোলার পর সার্ভার কানেক্ট করুন (একবারই করতে হবে)
1. ফোনে বা Emulator-এ **BMeet & BTalk** অ্যাপ খুলুন।
2. **Settings** পেজে যান → **Android App & Server Connection** কার্ডে:
   - **Android Studio Emulator-এ হলে:** `Android Emulator (10.0.2.2)` বাটনে ট্যাপ করুন → **Save & Test**।
   - **একই Wi-Fi-তে আসল ফোনে হলে:** `Local Wi-Fi (192.168.0.111)` বাটনে ট্যাপ করুন → **Save & Test**।
   - **ইন্টারনেট থেকে যেকোনো জায়গায় চালাতে (Production):** আপনার Render-এর `https://...onrender.com` লিংকটি বসিয়ে **Save & Test** দিন।

---

## ভবিষ্যতে `public/`-এ কোনো ডিজাইন বা কোড বদলালে কী করবেন?
কোনো ফাইল কপি-পেস্ট করতে হবে না — শুধু `d:\BMeet` ফোল্ডারে টার্মিনালে ১টি কমান্ড চালাবেন:
```bash
npm run android:sync
```
এটি অটোমেটিক `public/` এর নতুন সব কোড `android/`-এ আপডেট করে দেবে! তারপর Android Studio-তে শুধু **Run ▶** ক্লিক করবেন।
