export interface CountryOption {
  code: string;
  name: string;
}

export interface LanguageOption {
  code: string;
  name: string;
  nativeName: string;
  dir: 'ltr' | 'rtl';
}

export interface UiStrings {
  home: string;
  videos: string;
  party: string;
  inbox: string;
  profile: string;
  editProfile: string;
  share: string;
  following: string;
  followers: string;
  likes: string;
  settings: string;
  languageAndCountry: string;
  language: string;
  country: string;
  registeredLocation: string;
  currentLoginLocation: string;
  useDetectedLocation: string;
  saveChanges: string;
  saved: string;
  levelsAndVip: string;
  agencyCenter: string;
  ranking: string;
}

const INVALID_ISO_CODES = new Set(['XX', 'ZZ', 'T1', 'A1', 'A2', 'O1', 'EU', 'AP']);

export const COUNTRY_OPTIONS: CountryOption[] = [
  { code: 'PK', name: 'Pakistan' },
  { code: 'AE', name: 'United Arab Emirates' },
  { code: 'SA', name: 'Saudi Arabia' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'US', name: 'United States' },
  { code: 'CA', name: 'Canada' },
  { code: 'IN', name: 'India' },
  { code: 'QA', name: 'Qatar' },
  { code: 'KW', name: 'Kuwait' },
  { code: 'OM', name: 'Oman' },
  { code: 'BH', name: 'Bahrain' },
  { code: 'TR', name: 'Turkey' },
  { code: 'AU', name: 'Australia' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'IT', name: 'Italy' },
  { code: 'ES', name: 'Spain' },
  { code: 'NL', name: 'Netherlands' },
  { code: 'NO', name: 'Norway' },
  { code: 'SE', name: 'Sweden' },
  { code: 'DK', name: 'Denmark' },
  { code: 'IE', name: 'Ireland' },
  { code: 'CH', name: 'Switzerland' },
  { code: 'BE', name: 'Belgium' },
  { code: 'AT', name: 'Austria' },
  { code: 'PL', name: 'Poland' },
  { code: 'PT', name: 'Portugal' },
  { code: 'GR', name: 'Greece' },
  { code: 'RU', name: 'Russia' },
  { code: 'MY', name: 'Malaysia' },
  { code: 'SG', name: 'Singapore' },
  { code: 'ID', name: 'Indonesia' },
  { code: 'PH', name: 'Philippines' },
  { code: 'TH', name: 'Thailand' },
  { code: 'VN', name: 'Vietnam' },
  { code: 'BD', name: 'Bangladesh' },
  { code: 'AF', name: 'Afghanistan' },
  { code: 'LK', name: 'Sri Lanka' },
  { code: 'NP', name: 'Nepal' },
  { code: 'CN', name: 'China' },
  { code: 'HK', name: 'Hong Kong' },
  { code: 'JP', name: 'Japan' },
  { code: 'KR', name: 'South Korea' },
  { code: 'EG', name: 'Egypt' },
  { code: 'JO', name: 'Jordan' },
  { code: 'LB', name: 'Lebanon' },
  { code: 'IQ', name: 'Iraq' },
  { code: 'MA', name: 'Morocco' },
  { code: 'DZ', name: 'Algeria' },
  { code: 'TN', name: 'Tunisia' },
  { code: 'ZA', name: 'South Africa' },
  { code: 'NG', name: 'Nigeria' },
  { code: 'KE', name: 'Kenya' },
  { code: 'BR', name: 'Brazil' },
  { code: 'MX', name: 'Mexico' },
  { code: 'AR', name: 'Argentina' },
  { code: 'CO', name: 'Colombia' },
  { code: 'NZ', name: 'New Zealand' },
  { code: 'IR', name: 'Iran' },
  { code: 'AZ', name: 'Azerbaijan' },
  { code: 'UZ', name: 'Uzbekistan' },
  { code: 'KZ', name: 'Kazakhstan' },
];

const COUNTRY_NAME_BY_CODE = new Map<string, string>(
  COUNTRY_OPTIONS.map((item) => [item.code, item.name])
);

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: 'en', name: 'English', nativeName: 'English', dir: 'ltr' },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', dir: 'rtl' },
  { code: 'ur-Latn', name: 'Roman Urdu', nativeName: 'Roman Urdu', dir: 'ltr' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', dir: 'rtl' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', dir: 'ltr' },
  { code: 'pa', name: 'Punjabi', nativeName: 'پنجابی / ਪੰਜਾਬੀ', dir: 'ltr' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', dir: 'ltr' },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia', dir: 'ltr' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', dir: 'ltr' },
  { code: 'fr', name: 'French', nativeName: 'Français', dir: 'ltr' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', dir: 'ltr' },
];

const VALID_LANGUAGE_CODES = new Set(LANGUAGE_OPTIONS.map((item) => item.code));

export function normalizeCountryCode(raw: unknown): string {
  const code = String(raw || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return '';
  if (INVALID_ISO_CODES.has(code)) return '';
  return code;
}

export function countryCodeToFlag(raw: unknown): string {
  const code = normalizeCountryCode(raw);
  if (!code) return '';
  return String.fromCodePoint(
    127397 + code.charCodeAt(0),
    127397 + code.charCodeAt(1)
  );
}

export function getCountryName(raw: unknown): string {
  const code = normalizeCountryCode(raw);
  if (!code) return '';
  const known = COUNTRY_NAME_BY_CODE.get(code);
  if (known) return known;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
      const display = new Intl.DisplayNames(['en'], { type: 'region' });
      const resolved = display.of(code);
      if (resolved && resolved !== code) return resolved;
    }
  } catch {
    // Ignore Intl fallback errors
  }
  return code;
}

export function normalizeLanguageCode(raw: unknown): string {
  const value = String(raw || '').trim();
  if (VALID_LANGUAGE_CODES.has(value)) return value;
  const lower = value.toLowerCase();
  for (const option of LANGUAGE_OPTIONS) {
    if (option.code.toLowerCase() === lower) return option.code;
  }
  const base = lower.split('-')[0];
  if (VALID_LANGUAGE_CODES.has(base)) return base;
  return 'en';
}

export function getLanguageOption(raw: unknown): LanguageOption {
  const code = normalizeLanguageCode(raw);
  return LANGUAGE_OPTIONS.find((item) => item.code === code) || LANGUAGE_OPTIONS[0];
}

const TIMEZONE_TO_COUNTRY: Record<string, string> = {
  'Asia/Karachi': 'PK',
  'Asia/Dubai': 'AE',
  'Asia/Muscat': 'OM',
  'Asia/Riyadh': 'SA',
  'Asia/Qatar': 'QA',
  'Asia/Kuwait': 'KW',
  'Asia/Bahrain': 'BH',
  'Asia/Kolkata': 'IN',
  'Asia/Calcutta': 'IN',
  'Asia/Dhaka': 'BD',
  'Asia/Kabul': 'AF',
  'Asia/Colombo': 'LK',
  'Asia/Kathmandu': 'NP',
  'Asia/Tehran': 'IR',
  'Asia/Baghdad': 'IQ',
  'Asia/Amman': 'JO',
  'Asia/Beirut': 'LB',
  'Asia/Baku': 'AZ',
  'Asia/Tashkent': 'UZ',
  'Asia/Almaty': 'KZ',
  'Asia/Kuala_Lumpur': 'MY',
  'Asia/Singapore': 'SG',
  'Asia/Jakarta': 'ID',
  'Asia/Makassar': 'ID',
  'Asia/Jayapura': 'ID',
  'Asia/Manila': 'PH',
  'Asia/Bangkok': 'TH',
  'Asia/Ho_Chi_Minh': 'VN',
  'Asia/Saigon': 'VN',
  'Asia/Shanghai': 'CN',
  'Asia/Hong_Kong': 'HK',
  'Asia/Tokyo': 'JP',
  'Asia/Seoul': 'KR',
  'Europe/London': 'GB',
  'Europe/Istanbul': 'TR',
  'Asia/Istanbul': 'TR',
  'Europe/Berlin': 'DE',
  'Europe/Paris': 'FR',
  'Europe/Rome': 'IT',
  'Europe/Madrid': 'ES',
  'Europe/Amsterdam': 'NL',
  'Europe/Oslo': 'NO',
  'Europe/Stockholm': 'SE',
  'Europe/Copenhagen': 'DK',
  'Europe/Dublin': 'IE',
  'Europe/Zurich': 'CH',
  'Europe/Brussels': 'BE',
  'Europe/Vienna': 'AT',
  'Europe/Warsaw': 'PL',
  'Europe/Lisbon': 'PT',
  'Europe/Athens': 'GR',
  'Europe/Moscow': 'RU',
  'Africa/Cairo': 'EG',
  'Africa/Casablanca': 'MA',
  'Africa/Algiers': 'DZ',
  'Africa/Tunis': 'TN',
  'Africa/Johannesburg': 'ZA',
  'Africa/Lagos': 'NG',
  'Africa/Nairobi': 'KE',
  'America/Toronto': 'CA',
  'America/Vancouver': 'CA',
  'America/Edmonton': 'CA',
  'America/Montreal': 'CA',
  'America/Winnipeg': 'CA',
  'America/Halifax': 'CA',
  'America/New_York': 'US',
  'America/Chicago': 'US',
  'America/Denver': 'US',
  'America/Los_Angeles': 'US',
  'America/Phoenix': 'US',
  'America/Anchorage': 'US',
  'Pacific/Honolulu': 'US',
  'America/Mexico_City': 'MX',
  'America/Sao_Paulo': 'BR',
  'America/Argentina/Buenos_Aires': 'AR',
  'America/Bogota': 'CO',
  'Australia/Sydney': 'AU',
  'Australia/Melbourne': 'AU',
  'Australia/Brisbane': 'AU',
  'Australia/Perth': 'AU',
  'Australia/Adelaide': 'AU',
  'Pacific/Auckland': 'NZ',
};

export function inferCountryFromTimezoneAndLocale(
  timeZone?: unknown,
  locale?: unknown
): string {
  const tz = String(timeZone || '').trim();
  if (tz) {
    const direct = TIMEZONE_TO_COUNTRY[tz];
    if (direct) return direct;
    if (tz.startsWith('Australia/')) return 'AU';
    if (tz.startsWith('America/Indiana/') || tz.startsWith('America/Kentucky/') || tz.startsWith('US/')) {
      return 'US';
    }
    if (tz.startsWith('Canada/')) return 'CA';
  }

  const loc = String(locale || '').trim();
  if (loc) {
    const parts = loc.replace(/_/g, '-').split('-');
    for (let i = parts.length - 1; i >= 1; i -= 1) {
      const candidate = normalizeCountryCode(parts[i]);
      if (candidate) return candidate;
    }
  }
  return '';
}

const DEFAULT_STRINGS: UiStrings = {
  home: 'Home',
  videos: 'Videos',
  party: 'Party',
  inbox: 'Inbox',
  profile: 'Profile',
  editProfile: 'Edit Profile',
  share: 'Share',
  following: 'Following',
  followers: 'Followers',
  likes: 'Likes',
  settings: 'Settings',
  languageAndCountry: 'Language & Country',
  language: 'Language',
  country: 'Country',
  registeredLocation: 'Registered Location',
  currentLoginLocation: 'Current Login Location',
  useDetectedLocation: 'Use Detected Location',
  saveChanges: 'Save Changes',
  saved: 'Saved',
  levelsAndVip: 'Levels & VIP',
  agencyCenter: 'Agency Center',
  ranking: 'Ranking',
};

const TRANSLATIONS: Record<string, Partial<UiStrings>> = {
  en: DEFAULT_STRINGS,
  ur: {
    home: 'ہوم',
    videos: 'ویڈیوز',
    party: 'پارٹی',
    inbox: 'ان باکس',
    profile: 'پروفائل',
    editProfile: 'پروفائل ایڈٹ کریں',
    share: 'شیئر کریں',
    following: 'فالوونگ',
    followers: 'فالوورز',
    likes: 'لائکس',
    settings: 'سیٹنگز',
    languageAndCountry: 'زبان اور ملک',
    language: 'زبان',
    country: 'ملک',
    registeredLocation: 'رجسٹرڈ ملک',
    currentLoginLocation: 'موجودہ لاگ ان ملک',
    useDetectedLocation: 'اپنی لوکیشن استعمال کریں',
    saveChanges: 'محفوظ کریں',
    saved: 'محفوظ ہو گیا',
    levelsAndVip: 'لیولز اور وی آئی پی',
    agencyCenter: 'ایجنسی سینٹر',
    ranking: 'رینکنگ',
  },
  'ur-Latn': {
    home: 'Home',
    videos: 'Videos',
    party: 'Party',
    inbox: 'Inbox',
    profile: 'Profile',
    editProfile: 'Profile Edit Karein',
    share: 'Share',
    following: 'Following',
    followers: 'Followers',
    likes: 'Likes',
    settings: 'Settings',
    languageAndCountry: 'Zaban aur Mulk',
    language: 'Zaban',
    country: 'Mulk',
    registeredLocation: 'Registered Mulk',
    currentLoginLocation: 'Login Location',
    useDetectedLocation: 'Apni Location Lagayein',
    saveChanges: 'Save Karein',
    saved: 'Save Ho Gaya',
    levelsAndVip: 'Levels & VIP',
    agencyCenter: 'Agency Center',
    ranking: 'Ranking',
  },
  ar: {
    home: 'الرئيسية',
    videos: 'الفيديوهات',
    party: 'الحفلة',
    inbox: 'الرسائل',
    profile: 'الملف الشخصي',
    editProfile: 'تعديل الملف',
    share: 'مشاركة',
    following: 'المتابَعون',
    followers: 'المتابِعون',
    likes: 'الإعجابات',
    settings: 'الإعدادات',
    languageAndCountry: 'اللغة والبلد',
    language: 'اللغة',
    country: 'البلد',
    registeredLocation: 'بلد التسجيل',
    currentLoginLocation: 'موقع تسجيل الدخول',
    useDetectedLocation: 'استخدام الموقع الحالي',
    saveChanges: 'حفظ التغييرات',
    saved: 'تم الحفظ',
    levelsAndVip: 'المستويات و VIP',
    agencyCenter: 'مركز الوكالة',
    ranking: 'التصنيف',
  },
  hi: {
    home: 'होम',
    videos: 'वीडियो',
    party: 'पार्टी',
    inbox: 'इनबॉक्स',
    profile: 'प्रोफ़ाइल',
    editProfile: 'प्रोफ़ाइल संपादित करें',
    share: 'शेयर',
    following: 'फॉलोइंग',
    followers: 'फॉलोअर्स',
    likes: 'लाइक्स',
    settings: 'सेटिंग्स',
    languageAndCountry: 'भाषा और देश',
    language: 'भाषा',
    country: 'देश',
    registeredLocation: 'पंजीकृत देश',
    currentLoginLocation: 'वर्तमान लॉगिन स्थान',
    useDetectedLocation: 'मेरा स्थान उपयोग करें',
    saveChanges: 'सहेजें',
    saved: 'सहेजा गया',
    levelsAndVip: 'लेवल और VIP',
    agencyCenter: 'एजेंसी सेंटर',
    ranking: 'रैंकिंग',
  },
  pa: {
    home: 'ਹੋਮ',
    videos: 'ਵੀਡੀਓ',
    party: 'ਪਾਰਟੀ',
    inbox: 'ਇਨਬਾਕਸ',
    profile: 'ਪ੍ਰੋਫਾਈਲ',
    editProfile: 'ਪ੍ਰੋਫਾਈਲ ਬਦਲੋ',
    share: 'ਸ਼ੇਅਰ',
    settings: 'ਸੈਟਿੰਗਾਂ',
    languageAndCountry: 'ਭਾਸ਼ਾ ਅਤੇ ਦੇਸ਼',
    language: 'ਭਾਸ਼ਾ',
    country: 'ਦੇਸ਼',
    saveChanges: 'ਸੇਵ ਕਰੋ',
  },
  tr: {
    home: 'Ana Sayfa',
    videos: 'Videolar',
    party: 'Parti',
    inbox: 'Gelen Kutusu',
    profile: 'Profil',
    editProfile: 'Profili Düzenle',
    share: 'Paylaş',
    following: 'Takip',
    followers: 'Takipçi',
    likes: 'Beğeni',
    settings: 'Ayarlar',
    languageAndCountry: 'Dil ve Ülke',
    language: 'Dil',
    country: 'Ülke',
    registeredLocation: 'Kayıtlı Ülke',
    currentLoginLocation: 'Giriş Konumu',
    useDetectedLocation: 'Algılanan Konumu Kullan',
    saveChanges: 'Kaydet',
    saved: 'Kaydedildi',
  },
  id: {
    home: 'Beranda',
    videos: 'Video',
    party: 'Pesta',
    inbox: 'Kotak Masuk',
    profile: 'Profil',
    editProfile: 'Edit Profil',
    share: 'Bagikan',
    settings: 'Pengaturan',
    languageAndCountry: 'Bahasa & Negara',
    language: 'Bahasa',
    country: 'Negara',
    saveChanges: 'Simpan',
  },
  es: {
    home: 'Inicio',
    videos: 'Videos',
    party: 'Fiesta',
    inbox: 'Mensajes',
    profile: 'Perfil',
    editProfile: 'Editar Perfil',
    share: 'Compartir',
    following: 'Siguiendo',
    followers: 'Seguidores',
    likes: 'Me gusta',
    settings: 'Ajustes',
    languageAndCountry: 'Idioma y País',
    language: 'Idioma',
    country: 'País',
    registeredLocation: 'País de Registro',
    currentLoginLocation: 'Ubicación de Acceso',
    useDetectedLocation: 'Usar Ubicación Detectada',
    saveChanges: 'Guardar',
    saved: 'Guardado',
  },
  fr: {
    home: 'Accueil',
    videos: 'Vidéos',
    party: 'Soirée',
    inbox: 'Messages',
    profile: 'Profil',
    editProfile: 'Modifier le profil',
    share: 'Partager',
    following: 'Abonnements',
    followers: 'Abonnés',
    likes: 'J’aime',
    settings: 'Paramètres',
    languageAndCountry: 'Langue et Pays',
    language: 'Langue',
    country: 'Pays',
    registeredLocation: 'Pays d’inscription',
    currentLoginLocation: 'Pays de connexion',
    useDetectedLocation: 'Utiliser la position détectée',
    saveChanges: 'Enregistrer',
    saved: 'Enregistré',
  },
  bn: {
    home: 'হোম',
    videos: 'ভিডিও',
    party: 'পার্টি',
    inbox: 'ইনবক্স',
    profile: 'প্রোফাইল',
    editProfile: 'প্রোফাইল এডিট',
    share: 'শেয়ার',
    settings: 'সেটিংস',
    languageAndCountry: 'ভাষা ও দেশ',
    language: 'ভাষা',
    country: 'দেশ',
    saveChanges: 'সংরক্ষণ করুন',
  },
};

export function getUiStrings(langCode: unknown): UiStrings {
  const code = normalizeLanguageCode(langCode);
  return { ...DEFAULT_STRINGS, ...(TRANSLATIONS[code] || {}) };
}

export function resolveDisplayCountryCode(profile?: {
  countryCode?: string | null;
  loginCountryCode?: string | null;
  registeredCountryCode?: string | null;
} | null): string {
  if (!profile) return '';
  return (
    normalizeCountryCode(profile.countryCode) ||
    normalizeCountryCode(profile.loginCountryCode) ||
    normalizeCountryCode(profile.registeredCountryCode) ||
    ''
  );
}
