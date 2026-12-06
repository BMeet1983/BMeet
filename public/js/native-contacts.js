/* BMeet & BTalk — Android Phone Contacts Integration & Instant Local Search
   Bright Career Technology Private Limited (BCT)
   Supports:
   1. Web Contact Picker API (navigator.contacts.select) on Android Chrome / Edge over HTTPS
   2. Native Android Capacitor Contacts Plugin (READ_CONTACTS runtime permission) when wrapped in Android app
   3. vCard (.vcf) import with UTF-8 / regional-script support
   4. 100% local instant search (English + regional languages, full/partial numbers, +91 normalization) */

const BMeetContacts = {
  supportedWebProps: ['name', 'tel'],
  propsChecked: false,

  init() {
    this.prefetchWebPickerProperties();
  },

  async prefetchWebPickerProperties() {
    if (this.propsChecked) return;
    this.propsChecked = true;
    try {
      if ('contacts' in navigator && navigator.contacts && typeof navigator.contacts.getProperties === 'function') {
        const props = await navigator.contacts.getProperties();
        if (Array.isArray(props) && props.length) {
          const wanted = ['name', 'tel', 'email'].filter((p) => props.includes(p));
          if (wanted.includes('tel')) {
            this.supportedWebProps = wanted;
          }
        }
      }
    } catch (_) {
      this.supportedWebProps = ['name', 'tel'];
    }
  },

  detectCapabilities() {
    const proto = window.location.protocol;
    const host = window.location.hostname;
    const isLocalhost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    const isHttps = proto === 'https:';
    const isSecure = Boolean(window.isSecureContext || isHttps || isLocalhost);
    const hasWebContactPicker = Boolean(
      isSecure &&
      'contacts' in navigator &&
      navigator.contacts &&
      typeof navigator.contacts.select === 'function'
    );
    const hasCapacitorNative = Boolean(
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform() &&
      window.Capacitor.Plugins &&
      window.Capacitor.Plugins.Contacts
    );
    const hasCustomNativeBridge = Boolean(
      window.BimiNativeBridge &&
      typeof window.BimiNativeBridge.getPhoneContacts === 'function'
    );
    const ua = navigator.userAgent || '';
    const isAndroid = /Android/i.test(ua);
    const isIos = /iPhone|iPad|iPod/i.test(ua);

    return {
      isHttps,
      isLocalhost,
      isSecure,
      isAndroid,
      isIos,
      hasWebContactPicker,
      hasCapacitorNative,
      hasCustomNativeBridge,
      hasNativeFullAccess: hasCapacitorNative || hasCustomNativeBridge,
      supportedWebProps: this.supportedWebProps.slice()
    };
  },

  /**
   * Robust Indian (+91) & international phone normalization.
   * Strips spaces, hyphens, parentheses, dots, and Unicode bidi/invisible marks.
   */
  normalizePhone(raw) {
    const cleanedRaw = String(raw || '')
      .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '')
      .trim();
    const hasPlus = cleanedRaw.startsWith('+');
    let digits = cleanedRaw.replace(/[^0-9]/g, '');

    if (!digits) {
      return { raw: cleanedRaw, digits: '', e164: '', display: cleanedRaw, matchKey: '', isIndian: false };
    }

    // Handle 0091... international dial prefix
    if (digits.startsWith('00') && digits.length > 10) {
      digits = digits.slice(2);
    }

    let isIndian = false;
    let e164 = '';
    let matchKey = '';
    let display = '';

    // Indian mobile/phone formats:
    // 1) 10-digit Indian mobile starting with 6-9 -> +91 XXXXX XXXXX
    if (digits.length === 10 && /^[6-9]/.test(digits)) {
      isIndian = true;
      e164 = `+91${digits}`;
      matchKey = digits;
      display = `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
    }
    // 2) 11-digit Indian number with trunk 0 (09876543210)
    else if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) {
      isIndian = true;
      const ten = digits.slice(1);
      e164 = `+91${ten}`;
      matchKey = ten;
      display = `+91 ${ten.slice(0, 5)} ${ten.slice(5)}`;
    }
    // 3) 12-digit Indian number with 91 prefix (+919876543210 or 919876543210)
    else if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) {
      isIndian = true;
      const ten = digits.slice(2);
      e164 = `+91${ten}`;
      matchKey = ten;
      display = `+91 ${ten.slice(0, 5)} ${ten.slice(5)}`;
    }
    // 4) Other 10-digit numbers (including demo/landline 9000000002 or generic local)
    else if (digits.length === 10 && !hasPlus) {
      isIndian = true;
      e164 = `+91${digits}`;
      matchKey = digits;
      display = `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
    }
    // 5) 12-digit starting with 91 (e.g. +91 9000000002)
    else if (digits.length === 12 && digits.startsWith('91')) {
      isIndian = true;
      const ten = digits.slice(2);
      e164 = `+91${ten}`;
      matchKey = ten;
      display = `+91 ${ten.slice(0, 5)} ${ten.slice(5)}`;
    }
    // 6) General international / other numbers
    else {
      e164 = hasPlus ? `+${digits}` : `+${digits}`;
      matchKey = digits.length > 10 ? digits.slice(-10) : digits;
      display = hasPlus ? `+${digits}` : cleanedRaw;
    }

    return {
      raw: cleanedRaw,
      digits,
      e164,
      display,
      matchKey,
      isIndian
    };
  },

  /**
   * Build normalized contact entry objects from raw { name, phone, email, avatarUrl, source } list.
   * Deduplicates by matchKey (keeping best name/email). Never inserts fake contacts.
   */
  normalizeEntries(rawList, source = 'manual') {
    const byKey = new Map();
    for (const item of rawList || []) {
      const norm = this.normalizePhone(item?.phone);
      if (!norm.digits || norm.digits.length < 7) continue;
      const cleanName = String(item?.name || '').normalize('NFC').trim().slice(0, 80) || norm.display;
      const cleanEmail = String(item?.email || '').trim().slice(0, 120);
      const key = norm.matchKey || norm.digits;
      if (!byKey.has(key)) {
        byKey.set(key, {
          id: `c_${key}`,
          name: cleanName,
          phone: norm.e164 || norm.raw,
          displayPhone: norm.display,
          rawPhone: norm.raw,
          digits: norm.digits,
          e164: norm.e164,
          matchKey: key,
          isIndian: norm.isIndian,
          email: cleanEmail,
          avatarUrl: item?.avatarUrl || '',
          source
        });
      } else {
        const existing = byKey.get(key);
        if (existing.name === existing.displayPhone && cleanName !== norm.display) {
          existing.name = cleanName;
        }
        if (!existing.email && cleanEmail) existing.email = cleanEmail;
        if (!existing.avatarUrl && item?.avatarUrl) existing.avatarUrl = item.avatarUrl;
      }
    }
    return Array.from(byKey.values());
  },

  /**
   * PART 1: Android Native Web Contact Picker API.
   * MUST be called directly inside the user's click event handler (no preceding await/confirm).
   */
  async pickWithWebApi() {
    const caps = this.detectCapabilities();
    if (!caps.isSecure) {
      return {
        ok: false,
        code: 'INSECURE_HTTP',
        message: 'Android Chrome/Edge blocks the Contact Picker API on local HTTP addresses. Open your live HTTPS production URL on Android Chrome/Edge, or use .vcf Import below.'
      };
    }
    if (!caps.hasWebContactPicker) {
      return {
        ok: false,
        code: 'UNSUPPORTED',
        message: caps.isIos
          ? 'Safari on iOS does not support the Web Contact Picker API. Use .vcf Contact Import or Manual Entry below.'
          : 'This browser does not support navigator.contacts.select(). Open the HTTPS app in Android Chrome or Edge to pick phone contacts directly, or use .vcf Import below.'
      };
    }

    try {
      // Request name, tel, and email (when confirmed supported by browser) with multiple selection
      const props = this.supportedWebProps.length ? this.supportedWebProps : ['name', 'tel'];
      const picked = await navigator.contacts.select(props, { multiple: true });

      if (!Array.isArray(picked) || picked.length === 0) {
        return {
          ok: false,
          code: 'EMPTY',
          message: 'No contacts were selected.'
        };
      }

      const rawEntries = [];
      for (const c of picked) {
        const name = (Array.isArray(c.name) ? c.name[0] : c.name) || '';
        const email = (Array.isArray(c.email) ? c.email[0] : c.email) || '';
        const tels = Array.isArray(c.tel) ? c.tel : (c.tel ? [c.tel] : []);
        let avatarUrl = '';
        try {
          if (Array.isArray(c.icon) && c.icon[0] instanceof Blob) {
            avatarUrl = URL.createObjectURL(c.icon[0]);
          }
        } catch (_) {}

        for (const phone of tels) {
          if (phone && String(phone).trim()) {
            rawEntries.push({ name, phone: String(phone).trim(), email, avatarUrl });
          }
        }
      }

      const contacts = this.normalizeEntries(rawEntries, 'android-picker');
      if (!contacts.length) {
        return {
          ok: false,
          code: 'NO_NUMBERS',
          message: 'Selected contacts did not contain valid phone numbers.'
        };
      }

      return { ok: true, contacts, source: 'android-picker' };
    } catch (err) {
      const name = err?.name || '';
      if (name === 'AbortError' || name === 'InvalidStateError') {
        return { ok: false, code: 'CANCELLED', message: 'Contact selection was cancelled.' };
      }
      if (name === 'SecurityError' || name === 'NotAllowedError') {
        return {
          ok: false,
          code: 'PERMISSION_DENIED',
          message: 'Contact picker permission was denied or blocked by the browser. Tap the Contacts button directly to try again.'
        };
      }
      return {
        ok: false,
        code: 'API_ERROR',
        message: `Could not open device contacts (${err?.message || 'unknown error'}).`
      };
    }
  },

  /**
   * PART 2B: Native Android Capacitor Full Contacts Integration (READ_CONTACTS runtime permission).
   * Only runs inside a native Android Capacitor build or custom native bridge — never fakes access in a web browser.
   */
  async loadNativeAndroidContacts() {
    // 1. Official @capacitor-community/contacts plugin inside Android APK
    if (
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform() &&
      window.Capacitor.Plugins &&
      window.Capacitor.Plugins.Contacts
    ) {
      const Contacts = window.Capacitor.Plugins.Contacts;
      try {
        const perm = await Contacts.requestPermissions();
        const granted = perm?.contacts === 'granted' || perm?.contacts === 'limited';
        if (!granted) {
          return {
            ok: false,
            code: 'PERMISSION_DENIED',
            message: 'Android READ_CONTACTS permission was denied. You can enable it in Android App Settings anytime.'
          };
        }
        const res = await Contacts.getContacts({
          projection: { name: true, phones: true, emails: true, image: false }
        });
        const rawEntries = [];
        for (const c of res?.contacts || []) {
          const name = c?.name?.display || [c?.name?.given, c?.name?.family].filter(Boolean).join(' ') || '';
          const email = c?.emails?.[0]?.address || '';
          const avatarUrl = c?.image?.base64String ? `data:image/jpeg;base64,${c.image.base64String}` : '';
          for (const p of c?.phones || []) {
            if (p?.number) rawEntries.push({ name, phone: p.number, email, avatarUrl });
          }
        }
        const contacts = this.normalizeEntries(rawEntries, 'native-android');
        if (!contacts.length) {
          return { ok: false, code: 'EMPTY', message: 'No phone contacts with numbers were found on this device.' };
        }
        return { ok: true, contacts, source: 'native-android' };
      } catch (err) {
        return {
          ok: false,
          code: 'API_ERROR',
          message: `Android native contacts error: ${err?.message || 'Permission or plugin error'}`
        };
      }
    }

    // 2. Custom Native WebView Bridge (if embedded in Android WebView app)
    if (window.BimiNativeBridge && typeof window.BimiNativeBridge.getPhoneContacts === 'function') {
      try {
        const raw = await window.BimiNativeBridge.getPhoneContacts();
        const contacts = this.normalizeEntries(Array.isArray(raw) ? raw : [], 'native-android');
        return contacts.length
          ? { ok: true, contacts, source: 'native-android' }
          : { ok: false, code: 'EMPTY', message: 'No contacts returned from native Android app.' };
      } catch (err) {
        return { ok: false, code: 'PERMISSION_DENIED', message: err?.message || 'Native Android contact access denied.' };
      }
    }

    return {
      ok: false,
      code: 'NATIVE_REQUIRED',
      message: 'Full device phonebook access requires the native Android app (Capacitor + READ_CONTACTS permission). In a standard mobile browser/PWA, use the Android Contact Picker above to select contacts.'
    };
  },

  /**
   * Parse Android / iPhone vCard (.vcf) export including UTF-8 & QUOTED-PRINTABLE regional names.
   */
  decodeQuotedPrintableUtf8(str) {
    try {
      const cleaned = str.replace(/=\r?\n/g, '');
      const bytes = [];
      for (let i = 0; i < cleaned.length; i++) {
        if (cleaned[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
          bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
          i += 2;
        } else {
          bytes.push(cleaned.charCodeAt(i));
        }
      }
      return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
    } catch (_) {
      return str;
    }
  },

  parseVcf(rawText) {
    // Unfold folded vCard lines (CRLF + space/tab)
    const unfolded = String(rawText || '').replace(/\r?\n[ \t]/g, '');
    const cards = unfolded.split(/BEGIN:VCARD/i);
    const rawEntries = [];

    for (const card of cards) {
      if (!card.trim()) continue;
      let name = '';
      const fnLine = card.match(/^FN([^:\r\n]*):([^\r\n]+)/im);
      if (fnLine) {
        const meta = fnLine[1] || '';
        const val = fnLine[2].trim();
        name = /QUOTED-PRINTABLE/i.test(meta) ? this.decodeQuotedPrintableUtf8(val) : val;
      }
      const emailMatch = card.match(/^EMAIL[^:\r\n]*:([^\r\n]+)/im);
      const email = emailMatch ? emailMatch[1].trim() : '';

      const telMatches = card.matchAll(/^TEL[^:\r\n]*:([^\r\n]+)/gim);
      for (const m of telMatches) {
        const phone = (m[1] || '').trim();
        if (phone) rawEntries.push({ name, phone, email });
      }
    }
    return this.normalizeEntries(rawEntries, 'vcf');
  },

  /**
   * PART 3: Instant 100% Local Contact Search.
   * Matches English + regional-script names (Unicode NFC), full numbers, partial numbers, and +91 country codes.
   * Makes ZERO API calls.
   */
  filterContacts(list, query) {
    const rawQ = String(query || '').normalize('NFC').trim();
    if (!rawQ) return list.slice();

    const qLower = rawQ.toLowerCase();
    const qDigits = rawQ.replace(/[^0-9]/g, '');
    const qCompact = rawQ.replace(/[\s\-().]/g, '').toLowerCase();
    const qHasPlus = rawQ.startsWith('+');

    return list.filter((c) => {
      const name = String(c.name || '').normalize('NFC').toLowerCase();
      const email = String(c.email || '').toLowerCase();
      const btalkId = String(c.user?.btalkId || c.btalkId || '').toLowerCase();
      const username = String(c.user?.username || c.username || '').toLowerCase();
      const phoneRaw = String(c.phone || '').toLowerCase();
      const displayPhone = String(c.displayPhone || '').toLowerCase();
      const e164 = String(c.e164 || '').toLowerCase();
      const digits = String(c.digits || String(c.phone || '').replace(/[^0-9]/g, ''));
      const matchKey = String(c.matchKey || '');

      // 1. Name / Email / BTalk ID / Username substring match (English + Indic/regional scripts)
      if (name.includes(qLower)) return true;
      if (email && email.includes(qLower)) return true;
      if (btalkId && btalkId.includes(qLower)) return true;
      if (username && username.includes(qLower)) return true;

      // 2. Country code / formatted phone match (e.g. "+91", "+91 98765", "+1")
      if (qCompact && (
        e164.includes(qCompact) ||
        displayPhone.replace(/[\s\-().]/g, '').includes(qCompact) ||
        phoneRaw.replace(/[\s\-().]/g, '').includes(qCompact)
      )) {
        return true;
      }

      // 3. Complete or partial digits match (ignoring spaces, dashes, brackets)
      if (qDigits.length > 0) {
        const e164Digits = e164.replace(/[^0-9]/g, '');
        if (digits.includes(qDigits) || e164Digits.includes(qDigits) || matchKey.includes(qDigits)) {
          return true;
        }
        // If user typed "+91" or "91..." and contact has 10-digit Indian phone
        if (!qHasPlus && qDigits.startsWith('0') && qDigits.length > 1) {
          const withoutZero = qDigits.slice(1);
          if (matchKey.includes(withoutZero) || digits.includes(withoutZero)) return true;
        }
      }

      return false;
    });
  }
};

window.addEventListener('DOMContentLoaded', () => {
  BMeetContacts.init();
});
