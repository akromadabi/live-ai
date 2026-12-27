import { hasKeywordMatch } from './faqCards.js';

function pickVariant(list) {
  if (!Array.isArray(list) || list.length === 0) return '';
  return list[Math.floor(Math.random() * list.length)];
}

/**
 * Detect & generate natural Indonesian host responses for general/casual TikTok Live
 * questions and small talk ("ini jualan kak?", "serius harga mulai 40k?", greetings, compliments, etc.).
 */
export function matchCasualConversation(normalizedText, callName, { dayPeriod = 'siang' } = {}) {
  const hasWord = (phrase) => hasKeywordMatch(normalizedText, phrase);
  const hasAny = (phrases) => phrases.some((p) => hasWord(p));

  const asksIsSelling = hasAny([
    'ini jualan', 'jualan ya', 'jualan apa', 'jual apa', 'lagi jualan',
    'ini apa sih', 'ini live apa', 'live apa ini', 'ini jasa apa', 'bisnis apa',
    'jualan undangan', 'buka jasa',
  ]);

  const asksSeriously40k =
    hasAny(['serius harga', 'serius 40', 'beneran 40', 'masa 40', 'kok murah', 'murah banget', 'murah amat']) ||
    (hasAny(['40 ribu', '40rb']) && hasAny(['serius', 'beneran', 'masa', 'dapat apa', 'dapet apa', 'murah', 'asli']));

  const asksPromo = hasAny(['ada promo', 'lagi promo', 'ada diskon', 'diskon', 'potongan harga', 'bisa kurang']);

  const asksIsBot = hasAny(['ini bot', 'ini ai', 'robot ya', 'hostnya ai', 'host ai', 'pakai ai', 'asli atau ai']);

  const saysAssalamualaikum = hasAny(['assalamualaikum', 'assalamu alaikum', 'salam']);

  const saysThanks = hasAny(['makasih', 'terima kasih', 'makasi', 'thank you', 'thanks', 'sip kak', 'oke siap']);

  const saysNotMarriedYet = hasAny([
    'belum nikah', 'masih lama', 'belum ada calon', 'belum punya pasangan',
    'cuma lihat', 'lihat lihat', 'cuci mata', 'save dulu', 'nyimak', 'doain nyusul', 'belum mau nikah',
  ]);

  const givesCompliment = hasAny([
    'bagus banget', 'keren banget', 'lucu banget', 'gemes', 'cakep', 'mantap',
    'suka deh', 'kece', 'estetik', 'mewah banget', 'cantik', 'ramah',
  ]);

  const asksMoodOrCheer = hasAny([
    'semangat kak', 'semangat ya', 'rame banget', 'sepi ya', 'cek sound', 'halo kak', 'hai kak',
    'permisi', 'misi kak', 'hadir', 'absen', 'selamat pagi', 'selamat siang', 'selamat sore', 'selamat malam',
  ]) || /^(halo|hai|tes|test|p|pagi|siang|sore|malam)(\s+kak)?$/.test(normalizedText);

  let leadPart = '';
  let suggestedCardId = null;

  if (asksIsSelling) {
    leadPart = pickVariant([
      `Iya kak ${callName}, di sini kita layanan undangan digital siap pakai untuk nikah, lamaran, aqiqah, sampai acara bisnis, mulai 40 ribuan dan bisa coba gratis dulu.`,
      `Betul kak ${callName}, ini gerai undangan digital dengan 100++ tema siap pakai termasuk Diorama 3D dan adat, harganya mulai 40 ribuan. Mau sepil tema yang mana nih?`,
    ]);
    suggestedCardId = 'katalog-tema';
  } else if (asksSeriously40k) {
    leadPart = pickVariant([
      `Beneran kak ${callName}, paket Silver mulai 40 ribu sudah aktif 60 hari untuk 100 tamu, lengkap fitur RSVP, amplop digital, peta lokasi, dan mode tanpa foto.`,
      `Serius kak ${callName}! Mulai 40 ribu di paket Silver sudah dapat undangan digital lengkap yang bisa diedit sendiri dari HP dan dicoba gratis dulu.`,
    ]);
    suggestedCardId = 'harga-paket';
  } else if (asksPromo) {
    leadPart = `Lagi harga promo kak ${callName}: Silver mulai 40 ribu, tema Gold promo 79 ribu, dan Diorama 3D Platinum promo 149 ribu, plus bisa coba gratis dulu.`;
    suggestedCardId = 'harga-paket';
  } else if (asksIsBot) {
    leadPart = `Iya kak ${callName}, aku host asisten pintar live di sini buat bantu sepil 100++ tema dan jawab pertanyaan seputar undangan digital secara langsung.`;
  }

  // Chit-chat fallback when no primary topic/theme matched
  let chitchatFallback = '';
  if (saysAssalamualaikum) {
    chitchatFallback = `Waalaikumsalam kak ${callName}! Selamat datang di gerai undangan digital, bebas tanya harga, fitur, atau minta sepil tema apa saja ya.`;
  } else if (saysThanks) {
    chitchatFallback = `Sama-sama kak ${callName}! Senang bisa bantu, kalau masih ada yang mau ditanyakan atau mau lihat tema lain tulis di komentar ya.`;
  } else if (saysNotMarriedYet) {
    chitchatFallback = pickVariant([
      `Santai aja kak ${callName}, lihat-lihat dulu atau simpan inspirasinya boleh banget. Semoga dilancarkan rezekinya dan disegerakan ya kak, selain nikah ada tema ultah sama wisuda juga kok.`,
      `Gapapa banget kak ${callName}, cuci mata lihat tema 3D atau adat dulu aja. Nanti pas waktunya tiba tinggal langsung coba gratis.`,
    ]);
  } else if (givesCompliment) {
    chitchatFallback = pickVariant([
      `Makasih banyak kak ${callName}! Di layar HP itu baru salah satu dari 100++ tema loh, kalau mau lihat gaya lain seperti Diorama 3D atau adat tinggal sebut aja di komentar.`,
      `Wah makasih kak ${callName}! Semua tema di sini bisa dicoba gratis dulu biar yakin sebelum pilih paket.`,
    ]);
  } else if (asksMoodOrCheer) {
    chitchatFallback = pickVariant([
      `Halo kak ${callName}, selamat ${dayPeriod}! Lagi cari tema undangan gaya apa nih, minimalis, adat, IG Story, atau Diorama 3D?`,
      `Hai kak ${callName}, selamat datang! Boleh langsung komen mau sepil tema apa atau tanya harga mulai 40 ribuan ya.`,
    ]);
  }

  return {
    leadPart,
    suggestedCardId,
    coversPrice: asksSeriously40k || asksPromo,
    chitchatFallback,
  };
}
