import { normalizeCommentText, hasKeywordMatch } from './faqCards.js';

const PROFANITY_TERMS = [
  'anjing', 'anjir', 'bangsat', 'bajingan', 'kontol', 'memek', 'ngentot',
  'jancok', 'asu', 'goblok', 'tolol', 'bego', 'idiot', 'pelacur', 'lonte',
  'bokep', 'porn', 'fuck', 'bitch', 'shit', 'brengsek', 'tai', 'kampret',
];

const DISALLOWED_EVENT_TERMS = [
  'judi', 'slot', 'gacor', 'togel', 'kasino', 'nikah siri', 'dewasa', '18+',
];

const SCAM_TRUST_TERMS = [
  'penipu', 'penipuan', 'tipu', 'ketipu', 'scam', 'bohong', 'palsu', 'hoax',
  'bodong', 'beneran jadi', 'amanah', 'terpercaya', 'aman gak', 'aman tidak',
];

const REFUND_TERMS = [
  'refund', 'kembali uang', 'uang kembali', 'balikin uang', 'batal pesan',
  'cancel order', 'garansi uang',
];

const SYARI_MUSIC_TERMS = [
  'tanpa musik', 'tanpa lagu', 'non musik', 'tidak pakai musik', 'tidak pakai lagu',
  'matikan musik', 'matikan lagu', 'hapus musik', 'mute musik',
];

const RAW_PHONE_RE = /(?:\+?62|0)8[\d\s.-]{6,13}\d/g;
const LONG_DIGITS_RE = /\b\d{9,15}\b/g;
const RAW_URL_RE = /(?:https?:\/\/|www\.|wa\.me\/|bit\.ly\/|t\.me\/|app\.siapp\.in\/)\S*/gi;

/**
 * Classify sensitive or policy-risk viewer comments.
 * @param {string} comment
 */
export function classifySensitiveComment(comment) {
  const raw = String(comment || '');
  const q = normalizeCommentText(raw);

  const hasPhone = RAW_PHONE_RE.test(raw) || LONG_DIGITS_RE.test(raw);
  RAW_PHONE_RE.lastIndex = 0;
  LONG_DIGITS_RE.lastIndex = 0;

  const hasUrl = RAW_URL_RE.test(raw);
  RAW_URL_RE.lastIndex = 0;

  const isProfanity = PROFANITY_TERMS.some((term) => hasKeywordMatch(q, term));
  const isDisallowedEvent = DISALLOWED_EVENT_TERMS.some((term) => hasKeywordMatch(q, term));
  const isScamTrust = SCAM_TRUST_TERMS.some((term) => hasKeywordMatch(q, term));
  const isRefund = REFUND_TERMS.some((term) => hasKeywordMatch(q, term));
  const isSyariMusic = SYARI_MUSIC_TERMS.some((term) => hasKeywordMatch(q, term));
  const isOffPlatformBait =
    hasPhone ||
    hasUrl ||
    ['shopee', 'tokopedia', 'lazada', 'telegram', 'dm ig', 'chat ig', 'transfer pribadi'].some((term) =>
      hasKeywordMatch(q, term),
    );

  return {
    hasPhone,
    hasUrl,
    isProfanity,
    isDisallowedEvent,
    isScamTrust,
    isRefund,
    isSyariMusic,
    isOffPlatformBait,
  };
}

/**
 * Mask phone numbers, external URLs, and profanity before displaying a viewer's
 * speech bubble on the live 3D stage (prevents OCR / visual moderation issues).
 */
export function sanitizeCommentForStage(comment) {
  const raw = String(comment || '').trim();
  if (!raw) return '';

  const flags = classifySensitiveComment(raw);
  if (flags.isProfanity || flags.isDisallowedEvent) {
    return 'Menanyakan informasi layanan';
  }

  return raw
    .replace(RAW_URL_RE, '[tautan disensor]')
    .replace(RAW_PHONE_RE, '[nomor disensor]')
    .replace(LONG_DIGITS_RE, '[nomor disensor]')
    .trim();
}

/**
 * Sanitize host spoken reply and subtitle so it avoids TikTok Live moderation triggers
 * (no raw phone numbers, no raw external URLs, no off-platform app redirects, and
 * channel-aligned CTA for either "bio" or "tiktok_shop").
 */
export function sanitizeReplyForTikTokLive(
  text,
  { sellingChannel = 'bio', safeMode = true } = {},
) {
  let out = String(text || '').trim();
  if (!out) return out;

  const isShop = String(sellingChannel).toLowerCase() === 'tiktok_shop';
  const safeTarget = isShop ? 'keranjang kuning di bawah' : 'tautan di profil akun kami';

  // Selalu sensor nomor HP & URL mentah agar tidak pernah terucap/tampil di layar
  out = out
    .replace(RAW_URL_RE, safeTarget)
    .replace(RAW_PHONE_RE, safeTarget)
    .replace(LONG_DIGITS_RE, safeTarget);

  if (!safeMode) return out.replace(/\s{2,}/g, ' ').trim();

  // Netralkan penyebutan aplikasi/platform luar yang sensitif di audio live
  out = out
    .replace(/\b(kirim|chat|hubungi|lewat|via)\s+(whatsapp|wa)\b/gi, '$1 pesan instan')
    .replace(/\b(admin|nomor|no|kontak)\s+(whatsapp|wa)\b/gi, '$1 di profil')
    .replace(/\b(whatsapp|wa)\b/gi, 'pesan instan')
    .replace(/\b(shopeepay|gopay|ovo)\b/gi, 'dompet digital')
    .replace(/\b(shopee|tokopedia|lazada|telegram)\b/gi, isShop ? 'keranjang kuning' : 'profil resmi');

  if (isShop) {
    // Jika pakai TikTok Shop, jangan pernah mengarahkan penonton keluar ke link di bio
    out = out
      .replace(/\b(klik|cek|buka|lihat)\s+(link|tautan)\s+(di\s+)?(bio|profil)(\s+kami|\s+akun\s+kami)?/gi, 'cek keranjang kuning di bawah')
      .replace(/\b(link|tautan)\s+(di\s+)?(bio|profil)(\s+kami|\s+akun\s+kami)?/gi, 'keranjang kuning di bawah');
  }

  return out.replace(/\s{2,}/g, ' ').trim();
}
