/* BTalk Centralized Internationalization (i18n) Engine — English (en), বাংলা (bn), हिन्दी (hi)
   Single Source of Truth for every BTalk page, menu, composer, dialog, toast, and ARIA label */

const BTALK_I18N = {
  en: {
    appName: 'BTalk',
    companyName: 'Bright Career Technology Pvt. Ltd.',
    // Navigation & Main Header
    navChats: 'Chats',
    navCalls: 'Calls',
    navContacts: 'Contacts',
    navProfile: 'Profile',
    navSettings: 'Settings',
    shareBtn: 'Share',
    themeDarkAria: 'Switch to Dark Mode',
    themeLightAria: 'Switch to Light Mode',
    langSelectAria: 'Application Language',
    mainMenuAria: 'Main Menu',
    assistBtnLbl: 'Assist',
    assistBtnAria: 'Accessibility Assistant',
    profileBtnAria: 'My Profile',
    signInLbl: 'Sign In',
    backBtn: 'Back',
    cancelBtn: 'Cancel',
    closeBtn: 'Close',
    saveBtn: 'Save',
    searchBtn: 'Search',
    refreshBtn: 'Refresh',

    // Chat List & Clean Context-Aware Controls
    chatsHeading: 'Chats',
    searchChatsPh: 'Search chats or contacts...',
    cameraOpenAria: 'Open Camera',
    cameraShort: 'Camera',
    newChatAria: 'New Chat',
    newChatLbl: 'New Chat',
    welcomeTitle: 'Welcome to BTalk',
    welcomeSub: 'Tap any chat on the left or press New Chat to start messaging or calling.',
    noChatsHint: 'No chats yet. Tap the New Chat button below to start a conversation.',
    noSearchMatch: 'No chats matching "{q}"',
    tapToMessage: 'Tap to message',
    saveNewContactMenu: 'Save New Contact',
    newGroupMenu: 'New Group',
    groupCallMenu: 'Group Call',
    findUserMenu: 'Find User by ID',
    shareAppMenu: 'Share BTalk Link',
    inviteQrMenu: 'Invite & QR',
    copyMyIdMenu: 'Copy My ID',
    settingsMenu: 'Settings',
    accessibilityMenu: 'Accessibility Assistant',

    // Selection Mode Header (ONLY 5 actions: Back, Copy, Pin, Mute/Notify, Delete)
    selBackAria: 'Exit selection mode',
    selCount: '{n} selected',
    selCopy: 'Copy',
    selPin: 'Pin',
    selUnpin: 'Unpin',
    selMute: 'Mute',
    selUnmute: 'Unmute',
    selDelete: 'Delete',
    toastChatsCopied: 'Copied {n} conversation(s) to clipboard',
    toastCopyFailed: 'Could not copy to clipboard',
    toastChatsPinned: 'Pinned to top',
    toastChatsUnpinned: 'Unpinned',
    toastChatsMuted: 'Notifications muted',
    toastChatsUnmuted: 'Notifications unmuted',
    confirmDeleteChats: 'Delete {n} selected conversation(s)? This will remove their messages from your device.',
    toastChatsDeleted: 'Deleted {n} conversation(s)',
    mutedTag: 'Muted',

    // Individual Chat Screen
    onlineLbl: 'Online',
    offlineLbl: 'Offline',
    typingLbl: 'typing...',
    audioCallAria: 'Audio Call',
    videoCallAria: 'Video Call',
    chatMenuAria: 'Chat Options',
    contactProfileMenu: 'Contact Profile',
    screenShareCallMenu: 'Screen Share Call',
    toggleLangBarMenu: 'Send & Receive Languages',
    disappearTimerMenu: 'Disappearing Timer',
    reportBlockMenu: 'Report / Block',
    sendLangLbl: 'Send',
    recvLangLbl: 'Receive',
    autoTranslateOn: 'Auto: ON',
    autoTranslateOff: 'Auto: OFF',
    noMessagesYet: 'No messages yet. Say hello or start an Audio/Video call above.',
    deletedMsgLbl: 'This message was deleted',
    editedLbl: 'edited',
    forwardedFrom: 'Forwarded from {name}',
    translateAction: 'Translate',
    translatingLbl: 'Translating...',
    showOriginalAction: 'Show original',
    showTranslationAction: 'Show translation',
    translatedBadge: 'Translated ({lang})',
    originalBadge: 'Original',
    listenAction: 'Listen',
    transcribeAction: 'Read text',
    toastSendLangChanged: 'Send language set to {lang}',
    toastRecvLangChanged: 'Receive language set to {lang}',
    toastBothLangChanged: 'Send: {send} ⇄ Receive: {recv}',
    toastAutoTrOn: 'Auto-translation enabled for this chat',
    toastAutoTrOff: 'Auto-translation disabled for this chat',
    toastTranslateFailed: 'Translation unavailable right now. Please try again.',
    toastUnsupportedLang: 'Selected language is not supported by this engine.',
    toastAppLangChanged: 'App language changed to {lang}',
    msgOptTitle: 'Message Options',
    msgOptSelectMulti: 'Select Multiple',
    msgOptForward: 'Share / Forward',
    msgOptCopy: 'Copy',
    msgOptReply: 'Reply',
    msgOptListen: 'Listen Aloud',
    msgOptTranslate: 'Translate',
    msgOptPin: 'Pin Message',
    msgOptEdit: 'Edit',
    msgOptDelete: 'Delete',
    replyingTo: 'Replying to {name}',
    editingMsg: 'Editing message',
    deleteSheetTitle: 'Delete Options',
    deleteSheetSub: 'Choose how you want to delete:',
    delEveryoneTitle: 'Delete for Everyone',
    delEveryoneSub: 'Removes this message for both you and the recipient',
    delForMeTitle: 'Delete for Me',
    delForMeSub: 'Removes this message only from your device',
    delAllTitle: 'Clear All Messages in Chat',
    delAllSub: 'Clears the entire chat history on this device',

    // 5-State Intelligent Message Composer
    msgPlaceholder: 'Type a message...',
    attachAria: 'Attachments',
    galleryAria: 'Gallery',
    cameraAria: 'Camera',
    voiceToTextAria: 'Voice to text',
    voiceRecAria: 'Record voice message',
    sendMsgAria: 'Send message',
    dictatingBanner: 'Listening ({lang}) — speak now...',
    stopDictatingBtn: 'Stop',
    discardRecAria: 'Discard voice recording',
    sendRecAria: 'Send voice recording',
    voiceRecLangAria: 'Voice recording language',
    attachSheetTitle: 'Share Attachment',
    attachCamera: 'Camera',
    attachGallery: 'Gallery',
    attachPhoto: 'Photo',
    attachVideo: 'Video',
    attachAudio: 'Audio',
    attachDocument: 'Document',
    attachContact: 'Contact',
    attachQuickMsg: 'Quick Messages',
    errSpeechUnsupported: 'Speech-to-text is not supported on this device or browser.',
    errMicPermission: 'Please allow Microphone permission to use voice features.',
    errTtsUnsupported: 'Text-to-speech is not available for {lang} on this device.',
    errVoiceTooShort: 'Voice recording was too short. Hold and speak before sending.',
    toastVoiceSent: 'Voice message sent',
    toastVoiceDiscarded: 'Voice recording discarded',
    toastMsgSendFailed: 'Could not send message. Please check your connection.',

    // Calls & Call Controls
    callsTitle: 'Calls',
    callDirectPh: 'Enter phone number, name or email to call...',
    noCallsYet: 'No recent calls yet.',
    ringingLbl: 'Ringing...',
    missedCallLbl: 'Missed Call',
    missedVideoCallLbl: 'Missed Video Call',
    noAnswerSub: 'No answer · Missed Call',
    recallBtn: 'Recall',
    speakerLbl: 'Speaker',
    videoLbl: 'Video',
    micLbl: 'Mute',
    modeLbl: 'Mode',
    camLbl: 'Camera',
    translateLbl: 'Translate',
    endCallLbl: 'End',
    langBtnLbl: 'Language',
    addContactCallAria: 'Add Contact to Call',
    swipeHint: 'Swipe up or right to accept',
    declineLbl: 'Decline',
    acceptLbl: 'Accept',
    inCallWritePh: 'Type message...',
    chooseCallType: 'Choose call type',
    audioCallBtn: 'Audio Call',
    videoCallBtn: 'Video Call',

    // Contacts, Profile, Settings, Notifications
    contactsTitle: 'Contacts',
    contactsSub: 'All BTalk & Phone Contacts',
    findUserPh: 'Find user — name, phone or email',
    addNewContactBtn: 'Add New Contact',
    findUserByIdBtn: 'Find User by ID / Email',
    refreshContactsBtn: 'Refresh Phone Contacts',
    noContactsFound: 'No contacts found.',
    profileTitle: 'My Profile',
    profileSub: 'Account, Privacy & Accessibility',
    notificationsTitle: 'Notifications',
    notificationsSub: 'Requests, Calls & BTalk Updates',
    markAllReadBtn: 'Mark All Read',
    settingsTitle: 'BTalk Settings',
    settingsSub: 'Language, Accessibility, Privacy & App Updates',
    quickPrefsTitle: 'Quick Preferences',
    appLangLbl: 'App Interface Language',
    assistModeLbl: 'Accessibility Mode',
    themeLbl: 'Display Theme',
    darkThemeOpt: 'Dark Theme',
    lightThemeOpt: 'Light Theme',
    privacySectionTitle: 'Privacy, Contacts & App Updates',
    accountPrivacyBtn: 'Account & Privacy',
    checkUpdateBtn: 'Check for App Update',
    updateApkBtn: 'Update Android APK',
    installAppBtn: 'Install App',
    legalPrivacyBtn: 'Privacy & Legal',

    // Accessibility Assistant (Blind & Deaf)
    assistModalTitle: 'BTalk Accessibility Assistant',
    assistModalSub: 'Choose an assistive profile or customize Blind and Deaf/Hard-of-Hearing features:',
    assistStdTitle: 'Standard Mode',
    assistStdDesc: 'Normal chat, voice and video calls',
    assistDeafTitle: 'Deaf & Hard-of-Hearing Assist',
    assistDeafDesc: 'Visual call/message flash alerts, live captions, speech-to-text & voice transcription',
    assistBlindTitle: 'Blind & Low-Vision Assist',
    assistBlindDesc: 'Screen-reader announcements, voice guidance & auto-read incoming messages aloud',
    assistToggleVoiceGuide: 'Voice Guidance for Actions',
    assistToggleAutoRead: 'Auto-Read Incoming Messages Aloud',
    assistToggleVisualAlerts: 'Visual Flash Alerts (Calls & Messages)',
    assistToggleLargeText: 'High-Contrast & Large Text',
    assistTestVoiceBtn: 'Test Voice Guidance',
    assistTestVisualBtn: 'Test Visual Alert',
    toastBlindOn: 'Blind & Low-Vision Mode ON — Screen reader & voice guidance active.',
    toastDeafOn: 'Deaf & Hard-of-Hearing Mode ON — Visual alerts, captions & text tools active.',
    toastStdOn: 'Standard Mode active',
    visualIncomingCall: 'INCOMING {mode} CALL from {name}',
    visualNewMsg: 'New message from {name}: {text}',
    srOpenedChat: 'Opened conversation with {name}',
    srSelectionEntered: 'Selection mode active. {n} selected.',
    srSelectionExited: 'Selection mode closed.',
    srNewMsgFrom: 'New message from {name}: {text}',

    // Email OTP Sign-In & First-Time Profile Setup (No Mobile OTP)
    otpSignInTitle: 'Sign In with Email OTP',
    otpSignInSub: 'Enter your email address — we will send a 6-digit sign-in code.',
    emailIdLbl: 'Email Address *',
    emailIdPh: 'Enter your Gmail / Email address',
    sendEmailOtpBtn: 'Send Email OTP →',
    sendingOtpLbl: 'Sending OTP...',
    verifyOtpTitle: 'Enter Email OTP',
    verifyOtpSub: 'Enter the 6-digit code sent to your email.',
    sixDigitOtpLbl: '6-Digit Code *',
    sixDigitOtpPh: 'Enter 6-digit OTP',
    verifyOtpBtn: 'Verify & Continue →',
    changeEmailBtn: '← Change Email',
    resendOtpBtn: 'Resend OTP',
    profileSetupTitle: 'Set Up Your Profile',
    profileSetupSub: 'Add your photo, name, and optional mobile number to get started.',
    uploadPhotoBtn: 'Upload Photo',
    takePhotoBtn: 'Take Photo',
    displayNameLbl: 'Your Name *',
    displayNamePh: 'Enter your display name',
    mobileNumberOptLbl: 'Mobile Number (Optional)',
    mobileNumberPh: 'Enter mobile number (no OTP needed)',
    mobileNumberHelper: 'Saved as your contact number to enable voice & video calling. No SMS OTP required.',
    skipMobileContinueBtn: 'Skip Mobile Number',
    saveAndContinueBtn: 'Save & Continue →',
    errNameRequired: 'Please enter your name (at least 2 characters).',
    errInvalidEmail: 'Please enter a valid email address.',
    errInvalidMobileFormat: 'Please enter a valid mobile number (7–15 digits) or leave it blank to skip.',

    // Persistent Missing-Number Reminder & Calling Gate
    missingPhoneReminderText: 'Add your mobile number to use voice and video calling.',
    addMobileNumberBtn: 'Add Mobile Number',
    addMobileModalTitle: 'Add Mobile Number',
    addMobileModalSub: 'Add your mobile number with country code to enable voice and video calling. No SMS OTP is required.',
    mobileCountryCodeLbl: 'Country Code',
    mobileNumberReqLbl: 'Mobile Number *',
    saveMobileNumberBtn: 'Save Mobile Number',
    toastMobileSavedCallingOn: 'Mobile number saved. Voice and video calling are now enabled.',
    toastCallingNeedsMobile: 'Add your mobile number to use voice and video calling.',
    textChatAllowedHint: 'Text chat works without a mobile number. Add your mobile number anytime to unlock calls.',

    // Smart Notifications & Lock-Screen Privacy
    notifSettingsTitle: 'Notifications & Lock-Screen Privacy',
    notifPermissionLbl: 'Notification Permission',
    notifStatusAllowed: 'Allowed',
    notifStatusDenied: 'Disabled or Denied',
    notifEnableBtn: 'Enable Notifications',
    notifOpenSettingsBtn: 'Open Notification Settings',
    notifPermExplain: 'Allow BTalk notifications so you receive new messages, incoming voice/video calls, missed calls, and app updates.',
    lockScreenPrivacyLbl: 'Hide sensitive content on lock screen',
    lockScreenPrivacyDesc: 'Shows generic alerts on locked screen without exposing message text or phone numbers.',
    toastNotifAllowed: 'Notifications enabled for BTalk.',
    toastNotifDenied: 'Notification permission denied. You can enable it anytime in Device Notification Settings.',
    toastPrivacySaved: 'Lock-screen notification privacy updated.',
    notifNewMsgGeneric: 'New BTalk message',
    notifMissedCallTitle: 'Missed BTalk Call',
    notifUpdateTitle: 'BTalk Update Available',
    notifUpdateBody: 'A new BTalk version ({ver}) is ready. Tap to view update options.'
  },

  bn: {
    appName: 'BTalk',
    companyName: 'ব্রাইট ক্যারিয়ার টেকনোলজি প্রা. লি.',
    // Navigation & Main Header
    navChats: 'চ্যাট',
    navCalls: 'কল',
    navContacts: 'কন্টাক্ট',
    navProfile: 'প্রোফাইল',
    navSettings: 'সেটিংস',
    shareBtn: 'শেয়ার',
    themeDarkAria: 'ডার্ক মোড চালু করুন',
    themeLightAria: 'লাইট মোড চালু করুন',
    langSelectAria: 'অ্যাপের ভাষা নির্বাচন করুন',
    mainMenuAria: 'মেইন মেনু',
    assistBtnLbl: 'সহায়তা',
    assistBtnAria: 'অ্যাক্সেসিবিলিটি অ্যাসিস্ট্যান্ট',
    profileBtnAria: 'আমার প্রোফাইল',
    signInLbl: 'সাইন ইন',
    backBtn: 'ফিরুন',
    cancelBtn: 'বাতিল',
    closeBtn: 'বন্ধ',
    saveBtn: 'সেভ',
    searchBtn: 'খুঁজুন',
    refreshBtn: 'রিফ্রেশ',

    // Chat List & Clean Context-Aware Controls
    chatsHeading: 'চ্যাট',
    searchChatsPh: 'চ্যাট বা কন্টাক্ট খুঁজুন...',
    cameraOpenAria: 'ক্যামেরা খুলুন',
    cameraShort: 'ক্যামেরা',
    newChatAria: 'নতুন চ্যাট',
    newChatLbl: 'নতুন চ্যাট',
    welcomeTitle: 'BTalk-এ স্বাগতম',
    welcomeSub: 'বামদিকের যেকোনো চ্যাটে ক্লিক করুন বা নতুন চ্যাট শুরু করতে নিচের বাটনে চাপুন।',
    noChatsHint: 'এখনো কোনো চ্যাট নেই। নতুন চ্যাট শুরু করতে নিচের বাটনে চাপুন।',
    noSearchMatch: '"{q}" নামে কোনো চ্যাট পাওয়া যায়নি',
    tapToMessage: 'মেসেজ করতে ট্যাপ করুন',
    saveNewContactMenu: 'নতুন কন্টাক্ট সেভ করুন',
    newGroupMenu: 'নতুন গ্রুপ',
    groupCallMenu: 'গ্রুপ কল',
    findUserMenu: 'আইডি দিয়ে ইউজার খুঁজুন',
    shareAppMenu: 'BTalk লিংক শেয়ার করুন',
    inviteQrMenu: 'ইনভাইট ও QR',
    copyMyIdMenu: 'আমার আইডি কপি',
    settingsMenu: 'সেটিংস',
    accessibilityMenu: 'অ্যাক্সেসিবিলিটি অ্যাসিস্ট্যান্ট',

    // Selection Mode Header (ONLY 5 actions: Back, Copy, Pin, Mute/Notify, Delete)
    selBackAria: 'সিলেকশন বাতিল করুন',
    selCount: '{n}টি সিলেক্টেড',
    selCopy: 'কপি',
    selPin: 'পিন',
    selUnpin: 'আনপিন',
    selMute: 'মিউট',
    selUnmute: 'আনমিউট',
    selDelete: 'ডিলিট',
    toastChatsCopied: '{n}টি চ্যাট ক্লিপবোর্ডে কপি হয়েছে',
    toastCopyFailed: 'কপি করা যায়নি',
    toastChatsPinned: 'উপরে পিন করা হয়েছে',
    toastChatsUnpinned: 'আনপিন করা হয়েছে',
    toastChatsMuted: 'নোটিফিকেশন মিউট করা হয়েছে',
    toastChatsUnmuted: 'নোটিফিকেশন চালু করা হয়েছে',
    confirmDeleteChats: 'সিলেক্ট করা {n}টি চ্যাট ডিলিট করতে চান? এটি আপনার ডিভাইস থেকে চ্যাটের মেসেজ মুছে ফেলবে।',
    toastChatsDeleted: '{n}টি চ্যাট ডিলিট করা হয়েছে',
    mutedTag: 'মিউট',

    // Individual Chat Screen
    onlineLbl: 'অনলাইন',
    offlineLbl: 'অফলাইন',
    typingLbl: 'লিখছেন...',
    audioCallAria: 'অডিও কল',
    videoCallAria: 'ভিডিও কল',
    chatMenuAria: 'চ্যাট মেনু',
    contactProfileMenu: 'কন্টাক্ট প্রোফাইল',
    screenShareCallMenu: 'স্ক্রিন শেয়ার কল',
    toggleLangBarMenu: 'সেন্ড ও রিসিভ ভাষা',
    disappearTimerMenu: 'অটো-ডিলিট টাইমার',
    reportBlockMenu: 'রিপোর্ট / ব্লক',
    sendLangLbl: 'সেন্ড',
    recvLangLbl: 'রিসিভ',
    autoTranslateOn: 'অটো: চালু',
    autoTranslateOff: 'অটো: বন্ধ',
    noMessagesYet: 'এখনো কোনো মেসেজ নেই। হ্যালো লিখুন অথবা উপরে অডিও/ভিডিও কল করুন।',
    deletedMsgLbl: 'এই মেসেজটি মুছে ফেলা হয়েছে',
    editedLbl: 'এডিটেড',
    forwardedFrom: '{name} থেকে ফরওয়ার্ডেড',
    translateAction: 'অনুবাদ করুন',
    translatingLbl: 'অনুবাদ হচ্ছে...',
    showOriginalAction: 'আসল মেসেজ দেখুন',
    showTranslationAction: 'অনুবাদ দেখুন',
    translatedBadge: 'অনুবাদ ({lang})',
    originalBadge: 'মূল লেখা',
    listenAction: 'শুনুন',
    transcribeAction: 'লেখা দেখুন',
    toastSendLangChanged: 'সেন্ড ভাষা পরিবর্তন করে {lang} করা হয়েছে',
    toastRecvLangChanged: 'রিসিভ ভাষা পরিবর্তন করে {lang} করা হয়েছে',
    toastBothLangChanged: 'সেন্ড: {send} ⇄ রিসিভ: {recv}',
    toastAutoTrOn: 'এই চ্যাটে অটো-অনুবাদ চালু হয়েছে',
    toastAutoTrOff: 'এই চ্যাটে অটো-অনুবাদ বন্ধ করা হয়েছে',
    toastTranslateFailed: 'এই মুহূর্তে অনুবাদ করা যাচ্ছে না। আবার চেষ্টা করুন।',
    toastUnsupportedLang: 'নির্বাচিত ভাষাটি সাপোর্ট করছে না।',
    toastAppLangChanged: 'অ্যাপের ভাষা {lang} করা হয়েছে',
    msgOptTitle: 'মেসেজ অপশন',
    msgOptSelectMulti: 'একাধিক সিলেক্ট করুন',
    msgOptForward: 'শেয়ার / ফরওয়ার্ড',
    msgOptCopy: 'কপি',
    msgOptReply: 'রিপ্লাই',
    msgOptListen: 'শুনুন',
    msgOptTranslate: 'অনুবাদ',
    msgOptPin: 'পিন মেসেজ',
    msgOptEdit: 'এডিট',
    msgOptDelete: 'ডিলিট',
    replyingTo: '{name}-কে রিপ্লাই দিচ্ছেন',
    editingMsg: 'মেসেজ এডিট করছেন',
    deleteSheetTitle: 'ডিলিট অপশন',
    deleteSheetSub: 'কীভাবে ডিলিট করতে চান বেছে নিন:',
    delEveryoneTitle: 'সবার জন্য ডিলিট',
    delEveryoneSub: 'আপনার ও প্রাপকের উভয়ের ফোন থেকেই মুছে যাবে',
    delForMeTitle: 'শুধু আমার জন্য ডিলিট',
    delForMeSub: 'শুধু আপনার ডিভাইস থেকে মুছে যাবে',
    delAllTitle: 'এই চ্যাটের সব মেসেজ মুছুন',
    delAllSub: 'সম্পূর্ণ চ্যাট হিস্ট্রি পরিষ্কার হয়ে যাবে',

    // 5-State Intelligent Message Composer
    msgPlaceholder: 'মেসেজ লিখুন...',
    attachAria: 'অ্যাটাচমেন্ট',
    galleryAria: 'গ্যালারি',
    cameraAria: 'ক্যামেরা',
    voiceToTextAria: 'মুখে বলে লিখুন (Voice-to-Text)',
    voiceRecAria: 'ভয়েস মেসেজ রেকর্ড করুন',
    sendMsgAria: 'মেসেজ পাঠান',
    dictatingBanner: 'শুনছি ({lang}) — এখন কথা বলুন...',
    stopDictatingBtn: 'থামান',
    discardRecAria: 'ভয়েস রেকর্ডিং বাতিল করুন',
    sendRecAria: 'ভয়েস রেকর্ডিং পাঠান',
    voiceRecLangAria: 'ভয়েস রেকর্ডিংয়ের ভাষা',
    attachSheetTitle: 'ফাইল বা ছবি পাঠান',
    attachCamera: 'ক্যামেরা',
    attachGallery: 'গ্যালারি',
    attachPhoto: 'ছবি',
    attachVideo: 'ভিডিও',
    attachAudio: 'অডিও',
    attachDocument: 'ডকুমেন্ট',
    attachContact: 'কন্টাক্ট',
    attachQuickMsg: 'কুইক মেসেজ',
    errSpeechUnsupported: 'এই ডিভাইস বা ব্রাউজারে স্পিচ-টু-টেক্সট সাপোর্ট করছে না।',
    errMicPermission: 'ভয়েস ব্যবহার করতে মাইক্রোফোন পারমিশন Allow করুন।',
    errTtsUnsupported: 'এই ডিভাইসে {lang} ভাষার ভয়েস প্লেব্যাক পাওয়া যায়নি।',
    errVoiceTooShort: 'ভয়েস রেকর্ডিং খুব ছোট ছিল — একটু সময় নিয়ে বলুন।',
    toastVoiceSent: 'ভয়েস মেসেজ পাঠানো হয়েছে',
    toastVoiceDiscarded: 'ভয়েস রেকর্ডিং বাতিল করা হয়েছে',
    toastMsgSendFailed: 'মেসেজ পাঠানো যায়নি — ইন্টারনেট কানেকশন চেক করুন।',

    // Calls & Call Controls
    callsTitle: 'কল',
    callDirectPh: 'কল করার জন্য নম্বর, নাম বা ইমেইল লিখুন...',
    noCallsYet: 'এখনো কোনো কল হিস্ট্রি নেই।',
    ringingLbl: 'রিং হচ্ছে...',
    missedCallLbl: 'মিসড কল',
    missedVideoCallLbl: 'মিসড ভিডিও কল',
    noAnswerSub: 'কল রিসিভ হয়নি · মিসড কল',
    recallBtn: 'রিকল',
    speakerLbl: 'স্পিকার',
    videoLbl: 'ভিডিও',
    micLbl: 'মিউট',
    modeLbl: 'মোড',
    camLbl: 'ক্যামেরা',
    translateLbl: 'অনুবাদ',
    endCallLbl: 'কাটুন',
    langBtnLbl: 'ভাষা',
    addContactCallAria: 'কলে কন্টাক্ট যোগ করুন',
    swipeHint: 'উপরে বা ডানে টান দিন রিসিভ করতে',
    declineLbl: 'কাটুন',
    acceptLbl: 'ধরুন',
    inCallWritePh: 'লিখুন...',
    chooseCallType: 'কলের ধরন বেছে নিন',
    audioCallBtn: 'অডিও কল',
    videoCallBtn: 'ভিডিও কল',

    // Contacts, Profile, Settings, Notifications
    contactsTitle: 'কন্টাক্ট',
    contactsSub: 'সকল BTalk ও ফোন কন্টাক্ট',
    findUserPh: 'ইউজার খুঁজুন — নাম, নম্বর বা ইমেইল',
    addNewContactBtn: 'নতুন কন্টাক্ট যোগ করুন',
    findUserByIdBtn: 'আইডি / ইমেইল দিয়ে খুঁজুন',
    refreshContactsBtn: 'ফোন কন্টাক্ট রিফ্রেশ করুন',
    noContactsFound: 'কোনো কন্টাক্ট পাওয়া যায়নি।',
    profileTitle: 'আমার প্রোফাইল',
    profileSub: 'অ্যাকাউন্ট, প্রাইভেসি ও অ্যাক্সেসিবিলিটি',
    notificationsTitle: 'নোটিফিকেশন',
    notificationsSub: 'রিকোয়েস্ট, কল ও BTalk আপডেট',
    markAllReadBtn: 'সব পড়া হয়েছে',
    settingsTitle: 'BTalk সেটিংস',
    settingsSub: 'ভাষা, অ্যাক্সেসিবিলিটি, প্রাইভেসি ও অ্যাপ আপডেট',
    quickPrefsTitle: 'দ্রুত সেটিংস',
    appLangLbl: 'অ্যাপের ভাষা',
    assistModeLbl: 'অ্যাক্সেসিবিলিটি মোড',
    themeLbl: 'থিম',
    darkThemeOpt: 'ডার্ক থিম',
    lightThemeOpt: 'লাইট থিম',
    privacySectionTitle: 'প্রাইভেসি, কন্টাক্ট ও অ্যাপ আপডেট',
    accountPrivacyBtn: 'অ্যাকাউন্ট ও প্রাইভেসি',
    checkUpdateBtn: 'আপডেট চেক করুন',
    updateApkBtn: 'অ্যান্ড্রয়েড APK আপডেট',
    installAppBtn: 'অ্যাপ ইনস্টল',
    legalPrivacyBtn: 'প্রাইভেসি ও নীতিমালা',

    // Accessibility Assistant (Blind & Deaf)
    assistModalTitle: 'BTalk অ্যাক্সেসিবিলিটি অ্যাসিস্ট্যান্ট',
    assistModalSub: 'দৃষ্টিপ্রতিবন্ধী ও শ্রবণপ্রতিবন্ধী ব্যবহারকারীদের জন্য সহজ ও কার্যকর মোড বেছে নিন:',
    assistStdTitle: 'সাধারণ মোড (Standard)',
    assistStdDesc: 'স্বাভাবিক চ্যাট, ভয়েস ও ভিডিও কল',
    assistDeafTitle: 'বধির ও শ্রবণপ্রতিবন্ধী সহায়তা (Deaf Assist)',
    assistDeafDesc: 'ভিজ্যুয়াল কল/মেসেজ ফ্ল্যাশ অ্যালার্ট, লাইভ ক্যাপশন, স্পিচ-টু-টেক্সট ও ভয়েস ট্রান্সক্রিপশন',
    assistBlindTitle: 'অন্ধ ও দৃষ্টিপ্রতিবন্ধী সহায়তা (Blind Assist)',
    assistBlindDesc: 'স্ক্রিন রিডার সাপোর্ট, প্রতিটি কাজের ভয়েস গাইডেন্স ও আসা মেসেজ অটোমেটিক পড়ে শোনানো',
    assistToggleVoiceGuide: 'প্রতিটি অ্যাকশনে ভয়েস গাইডেন্স',
    assistToggleAutoRead: 'আসা মেসেজ অটোমেটিক পড়ে শোনানো',
    assistToggleVisualAlerts: 'ভিজ্যুয়াল ফ্ল্যাশ অ্যালার্ট (কল ও মেসেজ)',
    assistToggleLargeText: 'হাই-কন্ট্রাস্ট ও বড় লেখা',
    assistTestVoiceBtn: 'ভয়েস গাইডেন্স টেস্ট করুন',
    assistTestVisualBtn: 'ভিজ্যুয়াল অ্যালার্ট টেস্ট করুন',
    toastBlindOn: 'অন্ধ ও দৃষ্টিপ্রতিবন্ধী মোড চালু হয়েছে — স্ক্রিন রিডার ও ভয়েস গাইডেন্স সক্রিয়।',
    toastDeafOn: 'বধির ও শ্রবণপ্রতিবন্ধী মোড চালু হয়েছে — ভিজ্যুয়াল অ্যালার্ট ও ক্যাপশন সক্রিয়।',
    toastStdOn: 'সাধারণ মোড চালু হয়েছে',
    visualIncomingCall: '{name} থেকে ইনকামিং {mode} কল আসছে',
    visualNewMsg: '{name}-এর নতুন মেসেজ: {text}',
    srOpenedChat: '{name}-এর চ্যাট খোলা হয়েছে',
    srSelectionEntered: 'সিলেকশন মোড চালু। {n}টি সিলেক্ট করা হয়েছে।',
    srSelectionExited: 'সিলেকশন মোড বন্ধ হয়েছে।',
    srNewMsgFrom: '{name} মেসেজ পাঠিয়েছেন: {text}',

    // Email OTP Sign-In & First-Time Profile Setup (No Mobile OTP)
    otpSignInTitle: 'ইমেইল OTP দিয়ে সাইন ইন করুন',
    otpSignInSub: 'আপনার ইমেইল লিখুন — ৬ সংখ্যার সাইন-ইন কোড পাঠানো হবে।',
    emailIdLbl: 'ইমেইল অ্যাড্রেস *',
    emailIdPh: 'আপনার Gmail / ইমেইল লিখুন',
    sendEmailOtpBtn: 'ইমেইল OTP পাঠান →',
    sendingOtpLbl: 'OTP পাঠানো হচ্ছে...',
    verifyOtpTitle: 'ইমেইল OTP দিন',
    verifyOtpSub: 'আপনার ইমেইলে পাঠানো ৬ সংখ্যার কোডটি লিখুন।',
    sixDigitOtpLbl: '৬ সংখ্যার কোড *',
    sixDigitOtpPh: '৬ সংখ্যার OTP লিখুন',
    verifyOtpBtn: 'ভেরিফাই করে এগিয়ে যান →',
    changeEmailBtn: '← ইমেইল বদলান',
    resendOtpBtn: 'পুনরায় OTP পাঠান',
    profileSetupTitle: 'আপনার প্রোফাইল সেটআপ করুন',
    profileSetupSub: 'শুরু করতে আপনার ছবি, নাম এবং ঐচ্ছিক মোবাইল নম্বর দিন।',
    uploadPhotoBtn: 'ছবি আপলোড করুন',
    takePhotoBtn: 'ছবি তুলুন',
    displayNameLbl: 'আপনার নাম *',
    displayNamePh: 'আপনার নাম লিখুন',
    mobileNumberOptLbl: 'মোবাইল নম্বর (ঐচ্ছিক)',
    mobileNumberPh: 'মোবাইল নম্বর লিখুন (কোনো OTP লাগবে না)',
    mobileNumberHelper: 'ভয়েস ও ভিডিও কলিং চালু রাখতে কন্টাক্ট নম্বর হিসেবে সেভ হবে। কোনো SMS OTP লাগবে না।',
    skipMobileContinueBtn: 'মোবাইল নম্বর ছাড়াই এগিয়ে যান',
    saveAndContinueBtn: 'সেভ করে এগিয়ে যান →',
    errNameRequired: 'অনুগ্রহ করে আপনার নাম লিখুন (কমপক্ষে ২ অক্ষর)।',
    errInvalidEmail: 'অনুগ্রহ করে সঠিক ইমেইল অ্যাড্রেস লিখুন।',
    errInvalidMobileFormat: 'সঠিক মোবাইল নম্বর (৭–১৫ সংখ্যা) লিখুন অথবা ফাঁকা রেখে এগিয়ে যান।',

    // Persistent Missing-Number Reminder & Calling Gate
    missingPhoneReminderText: 'ভয়েস ও ভিডিও কলিং ব্যবহার করতে আপনার মোবাইল নম্বর যোগ করুন।',
    addMobileNumberBtn: 'মোবাইল নম্বর যোগ করুন',
    addMobileModalTitle: 'মোবাইল নম্বর যোগ করুন',
    addMobileModalSub: 'ভয়েস ও ভিডিও কলিং চালু করতে কান্ট্রি কোডসহ আপনার মোবাইল নম্বর যোগ করুন। কোনো SMS OTP লাগবে না।',
    mobileCountryCodeLbl: 'কান্ট্রি কোড',
    mobileNumberReqLbl: 'মোবাইল নম্বর *',
    saveMobileNumberBtn: 'মোবাইল নম্বর সেভ করুন',
    toastMobileSavedCallingOn: 'মোবাইল নম্বর সেভ হয়েছে। এখন ভয়েস ও ভিডিও কলিং চালু হয়ে গেছে।',
    toastCallingNeedsMobile: 'ভয়েস ও ভিডিও কলিং ব্যবহার করতে আগে আপনার মোবাইল নম্বর যোগ করুন।',
    textChatAllowedHint: 'মোবাইল নম্বর ছাড়াই টেক্সট চ্যাট চলবে। কল করতে যেকোনো সময় মোবাইল নম্বর যোগ করুন।',

    // Smart Notifications & Lock-Screen Privacy
    notifSettingsTitle: 'নোটিফিকেশন ও লক-স্ক্রিন প্রাইভেসি',
    notifPermissionLbl: 'নোটিফিকেশন পারমিশন',
    notifStatusAllowed: 'চালু আছে',
    notifStatusDenied: 'বন্ধ বা অনুমতি নেই',
    notifEnableBtn: 'নোটিফিকেশন চালু করুন',
    notifOpenSettingsBtn: 'নোটিফিকেশন সেটিংস খুলুন',
    notifPermExplain: 'নতুন মেসেজ, ইনকামিং অডিও/ভিডিও কল, মিসড কল ও অ্যাপ আপডেট পেতে BTalk নোটিফিকেশন Allow করুন।',
    lockScreenPrivacyLbl: 'লক স্ক্রিনে সংবেদনশীল তথ্য গোপন রাখুন',
    lockScreenPrivacyDesc: 'ফোন লক থাকলে মেসেজের লেখা বা ফোন নম্বর না দেখিয়ে সাধারণ অ্যালার্ট দেখাবে।',
    toastNotifAllowed: 'BTalk-এর জন্য নোটিফিকেশন চালু হয়েছে।',
    toastNotifDenied: 'নোটিফিকেশন পারমিশন দেওয়া হয়নি। ডিভাইস সেটিংস থেকে যেকোনো সময় চালু করতে পারবেন।',
    toastPrivacySaved: 'লক-স্ক্রিন প্রাইভেসি সেটিংস সেভ হয়েছে।',
    notifNewMsgGeneric: 'নতুন BTalk মেসেজ',
    notifMissedCallTitle: 'মিসড BTalk কল',
    notifUpdateTitle: 'BTalk-এর নতুন আপডেট এসেছে',
    notifUpdateBody: 'নতুন BTalk ভার্সন ({ver}) প্রস্তুত। আপডেট দেখতে ট্যাপ করুন।'
  },

  hi: {
    appName: 'BTalk',
    companyName: 'ब्राइट करियर टेक्नोलॉजी प्रा. लि.',
    // Navigation & Main Header
    navChats: 'चैट',
    navCalls: 'कॉल',
    navContacts: 'कॉन्टैक्ट्स',
    navProfile: 'प्रोफ़ाइल',
    navSettings: 'सेटिंग्स',
    shareBtn: 'शेयर',
    themeDarkAria: 'डार्क मोड चालू करें',
    themeLightAria: 'लाइट मोड चालू करें',
    langSelectAria: 'ऐप की भाषा चुनें',
    mainMenuAria: 'मेन मेन्यू',
    assistBtnLbl: 'सहायता',
    assistBtnAria: 'एक्सेसिबिलिटी असिस्टेंट',
    profileBtnAria: 'मेरी प्रोफ़ाइल',
    signInLbl: 'साइन इन',
    backBtn: 'वापस',
    cancelBtn: 'रद्द करें',
    closeBtn: 'बंद करें',
    saveBtn: 'सेव',
    searchBtn: 'खोजें',
    refreshBtn: 'रिफ्रेश',

    // Chat List & Clean Context-Aware Controls
    chatsHeading: 'चैट',
    searchChatsPh: 'चैट या कॉन्टैक्ट खोजें...',
    cameraOpenAria: 'कैमरा खोलें',
    cameraShort: 'कैमरा',
    newChatAria: 'नई चैट',
    newChatLbl: 'नई चैट',
    welcomeTitle: 'BTalk में आपका स्वागत है',
    welcomeSub: 'बाईं ओर किसी चैट पर टैप करें या नई चैट शुरू करने के लिए नीचे बटन दबाएँ।',
    noChatsHint: 'अभी कोई चैट नहीं है। बातचीत शुरू करने के लिए नीचे नई चैट बटन दबाएँ।',
    noSearchMatch: '"{q}" से कोई चैट नहीं मिली',
    tapToMessage: 'मैसेज करने के लिए टैप करें',
    saveNewContactMenu: 'नया कॉन्टैक्ट सेव करें',
    newGroupMenu: 'नया ग्रुप',
    groupCallMenu: 'ग्रुप कॉल',
    findUserMenu: 'आईडी से यूज़र खोजें',
    shareAppMenu: 'BTalk लिंक शेयर करें',
    inviteQrMenu: 'इनवाइट और QR',
    copyMyIdMenu: 'मेरी आईडी कॉपी करें',
    settingsMenu: 'सेटिंग्स',
    accessibilityMenu: 'एक्सेसिबिलिटी असिस्टेंट',

    // Selection Mode Header (ONLY 5 actions: Back, Copy, Pin, Mute/Notify, Delete)
    selBackAria: 'सिलेक्शन बंद करें',
    selCount: '{n} चयनित',
    selCopy: 'कॉपी',
    selPin: 'पिन',
    selUnpin: 'अनपिन',
    selMute: 'म्यूट',
    selUnmute: 'अनम्यूट',
    selDelete: 'डिलीट',
    toastChatsCopied: '{n} चैट क्लिपबोर्ड पर कॉपी हो गई',
    toastCopyFailed: 'कॉपी नहीं हो सका',
    toastChatsPinned: 'ऊपर पिन कर दिया गया',
    toastChatsUnpinned: 'अनपिन कर दिया गया',
    toastChatsMuted: 'नोटिफिकेशन म्यूट किए गए',
    toastChatsUnmuted: 'नोटिफिकेशन चालू किए गए',
    confirmDeleteChats: 'चयनित {n} चैट डिलीट करें? इससे आपके डिवाइस से मैसेज हट जाएंगे।',
    toastChatsDeleted: '{n} चैट डिलीट कर दी गईं',
    mutedTag: 'म्यूट',

    // Individual Chat Screen
    onlineLbl: 'ऑनलाइन',
    offlineLbl: 'ऑफ़लाइन',
    typingLbl: 'टाइप कर रहे हैं...',
    audioCallAria: 'ऑडियो कॉल',
    videoCallAria: 'वीडियो कॉल',
    chatMenuAria: 'चैट मेन्यू',
    contactProfileMenu: 'कॉन्टैक्ट प्रोफ़ाइल',
    screenShareCallMenu: 'स्क्रीन शेयर कॉल',
    toggleLangBarMenu: 'भेजें और सुनें भाषा',
    disappearTimerMenu: 'ऑटो-डिलीट टाइमर',
    reportBlockMenu: 'रिपोर्ट / ब्लॉक',
    sendLangLbl: 'भेजें',
    recvLangLbl: 'प्राप्त',
    autoTranslateOn: 'ऑटो: चालू',
    autoTranslateOff: 'ऑटो: बंद',
    noMessagesYet: 'अभी कोई मैसेज नहीं है। नमस्ते लिखें या ऊपर ऑडियो/वीडियो कॉल करें।',
    deletedMsgLbl: 'यह मैसेज डिलीट कर दिया गया है',
    editedLbl: 'संपादित',
    forwardedFrom: '{name} से फॉरवर्ड किया गया',
    translateAction: 'अनुवाद करें',
    translatingLbl: 'अनुवाद हो रहा है...',
    showOriginalAction: 'मूल मैसेज देखें',
    showTranslationAction: 'अनुवाद देखें',
    translatedBadge: 'अनुवाद ({lang})',
    originalBadge: 'मूल पाठ',
    listenAction: 'सुनें',
    transcribeAction: 'टेक्स्ट पढ़ें',
    toastSendLangChanged: 'भेजने की भाषा {lang} सेट की गई',
    toastRecvLangChanged: 'प्राप्त करने की भाषा {lang} सेट की गई',
    toastBothLangChanged: 'भेजें: {send} ⇄ प्राप्त: {recv}',
    toastAutoTrOn: 'इस चैट में ऑटो-अनुवाद चालू हो गया',
    toastAutoTrOff: 'इस चैट में ऑटो-अनुवाद बंद हो गया',
    toastTranslateFailed: 'अभी अनुवाद उपलब्ध नहीं है। कृपया पुनः प्रयास करें।',
    toastUnsupportedLang: 'चयनित भाषा समर्थित नहीं है।',
    toastAppLangChanged: 'ऐप की भाषा {lang} कर दी गई है',
    msgOptTitle: 'मैसेज विकल्प',
    msgOptSelectMulti: 'एक से अधिक चुनें',
    msgOptForward: 'शेयर / फॉरवर्ड',
    msgOptCopy: 'कॉपी',
    msgOptReply: 'रिप्लाई',
    msgOptListen: 'सुनें',
    msgOptTranslate: 'अनुवाद',
    msgOptPin: 'पिन मैसेज',
    msgOptEdit: 'एडिट',
    msgOptDelete: 'डिलीट',
    replyingTo: '{name} को रिप्लाई',
    editingMsg: 'मैसेज एडिट कर रहे हैं',
    deleteSheetTitle: 'डिलीट विकल्प',
    deleteSheetSub: 'चुनें कि आप कैसे डिलीट करना चाहते हैं:',
    delEveryoneTitle: 'सभी के लिए डिलीट करें',
    delEveryoneSub: 'दोनों के फोन से मैसेज हट जाएगा',
    delForMeTitle: 'केवल मेरे लिए डिलीट करें',
    delForMeSub: 'केवल आपके डिवाइस से मैसेज हटेगा',
    delAllTitle: 'चैट के सभी मैसेज साफ़ करें',
    delAllSub: 'इस चैट का पूरा इतिहास हट जाएगा',

    // 5-State Intelligent Message Composer
    msgPlaceholder: 'मैसेज लिखें...',
    attachAria: 'अटैचमेंट',
    galleryAria: 'गैलरी',
    cameraAria: 'कैमरा',
    voiceToTextAria: 'बोलकर लिखें (Voice-to-Text)',
    voiceRecAria: 'वॉइस मैसेज रिकॉर्ड करें',
    sendMsgAria: 'मैसेज भेजें',
    dictatingBanner: 'सुन रहा है ({lang}) — अभी बोलें...',
    stopDictatingBtn: 'रोकें',
    discardRecAria: 'रिकॉर्डिंग हटाएँ',
    sendRecAria: 'वॉइस रिकॉर्डिंग भेजें',
    voiceRecLangAria: 'वॉइस रिकॉर्डिंग भाषा',
    attachSheetTitle: 'अटैचमेंट भेजें',
    attachCamera: 'कैमरा',
    attachGallery: 'गैलरी',
    attachPhoto: 'फ़ोटो',
    attachVideo: 'वीडियो',
    attachAudio: 'ऑडियो',
    attachDocument: 'दस्तावेज़',
    attachContact: 'कॉन्टैक्ट',
    attachQuickMsg: 'त्वरित मैसेज',
    errSpeechUnsupported: 'इस डिवाइस या ब्राउज़र में स्पीच-टू-टेक्स्ट समर्थित नहीं है।',
    errMicPermission: 'वॉइस सुविधा के लिए माइक्रोफ़ोन की अनुमति दें।',
    errTtsUnsupported: 'इस डिवाइस पर {lang} के लिए टेक्स्ट-टू-स्पीच उपलब्ध नहीं है।',
    errVoiceTooShort: 'वॉइस रिकॉर्डिंग बहुत छोटी थी — थोड़ा रुककर बोलें।',
    toastVoiceSent: 'वॉइस मैसेज भेजा गया',
    toastVoiceDiscarded: 'वॉइस रिकॉर्डिंग हटाई गई',
    toastMsgSendFailed: 'मैसेज नहीं भेजा जा सका — इंटरनेट जांचें।',

    // Calls & Call Controls
    callsTitle: 'कॉल',
    callDirectPh: 'कॉल करने के लिए नंबर, नाम या ईमेल लिखें...',
    noCallsYet: 'अभी कोई कॉल हिस्ट्री नहीं है।',
    ringingLbl: 'रिंग हो रही है...',
    missedCallLbl: 'मिस्ड कॉल',
    missedVideoCallLbl: 'मिस्ड वीडियो कॉल',
    noAnswerSub: 'कॉल नहीं उठाई गई · मिस्ड कॉल',
    recallBtn: 'रीकॉल',
    speakerLbl: 'स्पीकर',
    videoLbl: 'वीडियो',
    micLbl: 'म्यूट',
    modeLbl: 'मोड',
    camLbl: 'कैमरा',
    translateLbl: 'अनुवाद',
    endCallLbl: 'काटें',
    langBtnLbl: 'भाषा',
    addContactCallAria: 'कॉल में कॉन्टैक्ट जोड़ें',
    swipeHint: 'कॉल उठाने के लिए ऊपर या दाएँ खींचें',
    declineLbl: 'काटें',
    acceptLbl: 'उठाएँ',
    inCallWritePh: 'लिखें...',
    chooseCallType: 'कॉल का प्रकार चुनें',
    audioCallBtn: 'ऑडियो कॉल',
    videoCallBtn: 'वीडियो कॉल',

    // Contacts, Profile, Settings, Notifications
    contactsTitle: 'कॉन्टैक्ट्स',
    contactsSub: 'सभी BTalk और फोन कॉन्टैक्ट्स',
    findUserPh: 'यूज़र खोजें — नाम, फोन या ईमेल',
    addNewContactBtn: 'नया कॉन्टैक्ट जोड़ें',
    findUserByIdBtn: 'आईडी / ईमेल से खोजें',
    refreshContactsBtn: 'फोन कॉन्टैक्ट्स रिफ्रेश करें',
    noContactsFound: 'कोई कॉन्टैक्ट नहीं मिला।',
    profileTitle: 'मेरी प्रोफ़ाइल',
    profileSub: 'अकाउंट, प्राइवेसी और एक्सेसिबिलिटी',
    notificationsTitle: 'नोटिफिकेशन',
    notificationsSub: 'रिक्वेस्ट, कॉल और BTalk अपडेट',
    markAllReadBtn: 'सभी पढ़ा हुआ चिह्नित करें',
    settingsTitle: 'BTalk सेटिंग्स',
    settingsSub: 'भाषा, एक्सेसिबिलिटी, प्राइवेसी और ऐप अपडेट',
    quickPrefsTitle: 'त्वरित प्राथमिकताएँ',
    appLangLbl: 'ऐप इंटरफ़ेस भाषा',
    assistModeLbl: 'एक्सेसिबिलिटी मोड',
    themeLbl: 'थीम',
    darkThemeOpt: 'डार्क थीम',
    lightThemeOpt: 'लाइट थीम',
    privacySectionTitle: 'प्राइवेसी, कॉन्टैक्ट्स और ऐप अपडेट',
    accountPrivacyBtn: 'अकाउंट और प्राइवेसी',
    checkUpdateBtn: 'ऐप अपडेट जांचें',
    updateApkBtn: 'एंड्रॉइड APK अपडेट',
    installAppBtn: 'ऐप इंस्टॉल करें',
    legalPrivacyBtn: 'प्राइवेसी और नियम',

    // Accessibility Assistant (Blind & Deaf)
    assistModalTitle: 'BTalk एक्सेसिबिलिटी असिस्टेंट',
    assistModalSub: 'दृष्टिबाधित और श्रवणबाधित उपयोगकर्ताओं के लिए सही मोड चुनें:',
    assistStdTitle: 'सामान्य मोड (Standard)',
    assistStdDesc: 'सामान्य चैट, वॉइस और वीडियो कॉल',
    assistDeafTitle: 'बधिर और श्रवणबाधित सहायता (Deaf Assist)',
    assistDeafDesc: 'विज़ुअल कॉल/मैसेज फ्लैश अलर्ट, लाइव कैप्शन, स्पीच-टू-टेक्स्ट और वॉइस ट्रांसक्रिप्शन',
    assistBlindTitle: 'नेत्रहीन और कम-दृष्टि सहायता (Blind Assist)',
    assistBlindDesc: 'स्क्रीन रीडर सपोर्ट, वॉइस गाइडेंस और आने वाले मैसेज का ऑटो-रीड',
    assistToggleVoiceGuide: 'कार्यों के लिए वॉइस गाइडेंस',
    assistToggleAutoRead: 'आने वाले मैसेज ऑटो-रीड करें',
    assistToggleVisualAlerts: 'विज़ुअल फ्लैश अलर्ट (कॉल और मैसेज)',
    assistToggleLargeText: 'हाई-कंट्रास्ट और बड़ा टेक्स्ट',
    assistTestVoiceBtn: 'वॉइस गाइडेंस टेस्ट करें',
    assistTestVisualBtn: 'विज़ुअल अलर्ट टेस्ट करें',
    toastBlindOn: 'नेत्रहीन सहायता मोड चालू — स्क्रीन रीडर और वॉइस गाइडेंस सक्रिय।',
    toastDeafOn: 'श्रवण सहायता मोड चालू — विज़ुअल अलर्ट और कैप्शन सक्रिय।',
    toastStdOn: 'सामान्य मोड सक्रिय',
    visualIncomingCall: '{name} से इनकमिंग {mode} कॉल',
    visualNewMsg: '{name} का नया मैसेज: {text}',
    srOpenedChat: '{name} के साथ चैट खोली गई',
    srSelectionEntered: 'सिलेक्शन मोड चालू। {n} चयनित।',
    srSelectionExited: 'सिलेक्शन मोड बंद।',
    srNewMsgFrom: '{name} ने मैसेज भेजा: {text}',

    // Email OTP Sign-In & First-Time Profile Setup (No Mobile OTP)
    otpSignInTitle: 'ईमेल OTP से साइन इन करें',
    otpSignInSub: 'अपना ईमेल पता लिखें — हम 6 अंकों का साइन-इन कोड भेजेंगे।',
    emailIdLbl: 'ईमेल पता *',
    emailIdPh: 'अपना Gmail / ईमेल पता लिखें',
    sendEmailOtpBtn: 'ईमेल OTP भेजें →',
    sendingOtpLbl: 'OTP भेजा जा रहा है...',
    verifyOtpTitle: 'ईमेल OTP दर्ज करें',
    verifyOtpSub: 'आपके ईमेल पर भेजा गया 6 अंकों का कोड दर्ज करें।',
    sixDigitOtpLbl: '6 अंकों का कोड *',
    sixDigitOtpPh: '6 अंकों का OTP लिखें',
    verifyOtpBtn: 'वेरिफ़ाई करें और आगे बढ़ें →',
    changeEmailBtn: '← ईमेल बदलें',
    resendOtpBtn: 'OTP फिर भेजें',
    profileSetupTitle: 'अपनी प्रोफ़ाइल सेट करें',
    profileSetupSub: 'शुरू करने के लिए अपनी फोटो, नाम और वैकल्पिक मोबाइल नंबर जोड़ें।',
    uploadPhotoBtn: 'फोटो अपलोड करें',
    takePhotoBtn: 'फोटो खींचें',
    displayNameLbl: 'आपका नाम *',
    displayNamePh: 'अपना डिस्प्ले नाम लिखें',
    mobileNumberOptLbl: 'मोबाइल नंबर (वैकल्पिक)',
    mobileNumberPh: 'मोबाइल नंबर लिखें (OTP नहीं लगेगा)',
    mobileNumberHelper: 'वॉइस और वीडियो कॉलिंग चालू करने के लिए कॉन्टैक्ट नंबर के रूप में सेव होगा। कोई SMS OTP नहीं लगेगा।',
    skipMobileContinueBtn: 'मोबाइल नंबर छोड़ें',
    saveAndContinueBtn: 'सेव करें और आगे बढ़ें →',
    errNameRequired: 'कृपया अपना नाम लिखें (कम से कम 2 अक्षर)।',
    errInvalidEmail: 'कृपया सही ईमेल पता लिखें।',
    errInvalidMobileFormat: 'सही मोबाइल नंबर (7–15 अंक) लिखें या छोड़ने के लिए खाली रहने दें।',

    // Persistent Missing-Number Reminder & Calling Gate
    missingPhoneReminderText: 'वॉइस और वीडियो कॉलिंग का उपयोग करने के लिए अपना मोबाइल नंबर जोड़ें।',
    addMobileNumberBtn: 'मोबाइल नंबर जोड़ें',
    addMobileModalTitle: 'मोबाइल नंबर जोड़ें',
    addMobileModalSub: 'वॉइस और वीडियो कॉलिंग चालू करने के लिए कंट्री कोड सहित अपना मोबाइल नंबर जोड़ें। कोई SMS OTP नहीं लगेगा।',
    mobileCountryCodeLbl: 'कंट्री कोड',
    mobileNumberReqLbl: 'मोबाइल नंबर *',
    saveMobileNumberBtn: 'मोबाइल नंबर सेव करें',
    toastMobileSavedCallingOn: 'मोबाइल नंबर सेव हो गया। वॉइस और वीडियो कॉलिंग अब चालू हैं।',
    toastCallingNeedsMobile: 'वॉइस और वीडियो कॉलिंग के लिए पहले अपना मोबाइल नंबर जोड़ें।',
    textChatAllowedHint: 'मोबाइल नंबर के बिना टेक्स्ट चैट चालू रहेगी। कॉल करने के लिए कभी भी नंबर जोड़ें।',

    // Smart Notifications & Lock-Screen Privacy
    notifSettingsTitle: 'नोटिफिकेशन और लॉक-स्क्रीन प्राइवेसी',
    notifPermissionLbl: 'नोटिफिकेशन अनुमति',
    notifStatusAllowed: 'चालू है',
    notifStatusDenied: 'बंद या अनुमति नहीं',
    notifEnableBtn: 'नोटिफिकेशन चालू करें',
    notifOpenSettingsBtn: 'नोटिफिकेशन सेटिंग्स खोलें',
    notifPermExplain: 'नए मैसेज, इनकमिंग वॉइस/वीडियो कॉल, मिस्ड कॉल और ऐप अपडेट पाने के लिए BTalk नोटिफिकेशन Allow करें।',
    lockScreenPrivacyLbl: 'लॉक स्क्रीन पर संवेदनशील जानकारी छिपाएँ',
    lockScreenPrivacyDesc: 'लॉक स्क्रीन पर मैसेज का टेक्स्ट या फोन नंबर दिखाए बिना सामान्य अलर्ट दिखाता है।',
    toastNotifAllowed: 'BTalk नोटिफिकेशन चालू हो गए हैं।',
    toastNotifDenied: 'नोटिफिकेशन अनुमति नहीं मिली। आप डिवाइस सेटिंग्स से कभी भी चालू कर सकते हैं।',
    toastPrivacySaved: 'लॉक-स्क्रीन प्राइवेसी सेटिंग सेव हो गई।',
    notifNewMsgGeneric: 'नया BTalk मैसेज',
    notifMissedCallTitle: 'मिस्ड BTalk कॉल',
    notifUpdateTitle: 'BTalk अपडेट उपलब्ध है',
    notifUpdateBody: 'नया BTalk वर्ज़न ({ver}) तैयार है। अपडेट देखने के लिए टैप करें।'
  }
};

// Backward-compatible alias so any legacy reference continues working seamlessly
const BMEET_I18N = BTALK_I18N;

function getSiteLang() {
  const saved = localStorage.getItem('btalk_ui_lang') || localStorage.getItem('bmeet_ui_lang') || document.documentElement.lang || 'en';
  return BTALK_I18N[saved] ? saved : 'en';
}

function tSite(key, fallbackOrParams = '', maybeParams = null) {
  const lang = getSiteLang();
  const dict = BTALK_I18N[lang] || BTALK_I18N.en;
  let fallback = '';
  let params = null;
  if (fallbackOrParams && typeof fallbackOrParams === 'object') {
    params = fallbackOrParams;
  } else {
    fallback = String(fallbackOrParams || '');
    params = maybeParams && typeof maybeParams === 'object' ? maybeParams : null;
  }
  let out = dict[key] || BTALK_I18N.en[key] || fallback || key;
  if (params) {
    Object.keys(params).forEach((k) => {
      out = out.replace(new RegExp(`\\{${k}\\}`, 'g'), String(params[k]));
    });
  }
  return out;
}

function applyAllI18nAttributes(safeLang) {
  const dict = BTALK_I18N[safeLang] || BTALK_I18N.en;

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    const val = dict[key] || BTALK_I18N.en[key];
    if (val) el.textContent = val;
  });

  document.querySelectorAll('[data-i18n-html]').forEach((el) => {
    const key = el.getAttribute('data-i18n-html');
    const val = dict[key] || BTALK_I18N.en[key];
    if (val) el.innerHTML = val;
  });

  document.querySelectorAll('[data-i18n-ph]').forEach((el) => {
    const key = el.getAttribute('data-i18n-ph');
    const val = dict[key] || BTALK_I18N.en[key];
    if (val) el.setAttribute('placeholder', val);
  });

  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    const val = dict[key] || BTALK_I18N.en[key];
    if (val) el.setAttribute('title', val);
  });

  document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria');
    const val = dict[key] || BTALK_I18N.en[key];
    if (val) el.setAttribute('aria-label', val);
  });
}

function setSiteLang(lang, announce = false) {
  const safeLang = BTALK_I18N[lang] ? lang : 'en';
  document.documentElement.lang = safeLang;
  try {
    localStorage.setItem('btalk_ui_lang', safeLang);
    localStorage.setItem('bmeet_ui_lang', safeLang);
  } catch (_) {}

  ['uiLangSelect', 'setSiteLangDd'].forEach((id) => {
    const el = document.getElementById(id);
    if (el && el.value !== safeLang) el.value = safeLang;
  });

  applyAllI18nAttributes(safeLang);

  // Immediately re-render all live BTalk views so ZERO mixed-language screens remain
  try {
    if (typeof BimiShell !== 'undefined') {
      if (typeof BimiShell.renderMobileBottomNav === 'function') BimiShell.renderMobileBottomNav();
      if (BimiShell.currentRoute === 'contacts' && typeof BimiShell.renderFullContactsPage === 'function') {
        BimiShell.renderFullContactsPage(true);
      }
      if (BimiShell.currentRoute === 'notifications' && typeof BimiShell.renderNotificationsList === 'function') {
        BimiShell.renderNotificationsList();
      }
    }
    if (typeof BTalkApp !== 'undefined') {
      if (typeof BTalkApp.renderConversationsList === 'function') BTalkApp.renderConversationsList();
      if (typeof BTalkApp.updateChatListSelectBar === 'function') BTalkApp.updateChatListSelectBar();
      if (typeof BTalkApp.renderMessages === 'function' && BTalkApp.activeConvId) BTalkApp.renderMessages();
      if (typeof BTalkApp.syncChatLangBar === 'function') BTalkApp.syncChatLangBar();
      if (typeof BTalkApp.updateComposerState === 'function') BTalkApp.updateComposerState();
      if (typeof BTalkApp.renderCallHistory === 'function') BTalkApp.renderCallHistory();
      if (typeof BTalkApp.renderMyProfilePage === 'function' && typeof BimiShell !== 'undefined' && BimiShell.currentRoute === 'profile') {
        BTalkApp.renderMyProfilePage();
      }
      if (typeof BTalkApp.syncAssistHeaderBadge === 'function') BTalkApp.syncAssistHeaderBadge();
      if (typeof BTalkApp.syncNotificationSettingsUi === 'function') BTalkApp.syncNotificationSettingsUi();
      if (typeof BTalkApp.syncMissingPhoneUi === 'function') BTalkApp.syncMissingPhoneUi();
    }
  } catch (_) {}

  try {
    window.dispatchEvent(new CustomEvent('btalk:langchange', { detail: { lang: safeLang } }));
  } catch (_) {}

  if (announce) {
    const langLabels = { en: 'English', bn: 'বাংলা', hi: 'हिन्दी' };
    const msg = tSite('toastAppLangChanged', { lang: langLabels[safeLang] || safeLang });
    if (typeof showToast === 'function') showToast(`🌐 ${msg}`);
    if (typeof VoiceAI !== 'undefined' && typeof VoiceAI.announceStatus === 'function') {
      VoiceAI.announceStatus(msg, safeLang);
    }
  }
}

function initSiteLang() {
  const saved = getSiteLang();
  setSiteLang(saved, false);
}
