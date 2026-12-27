import { hasKeywordMatch } from './faqCards.js';

const recentCasualVariants = new Map();

function pickVariant(list, slot = 'default') {
  if (!Array.isArray(list) || list.length === 0) return '';
  if (list.length === 1) return list[0];
  const lastIdx = recentCasualVariants.get(slot);
  const candidates = list.map((_, idx) => idx).filter((idx) => idx !== lastIdx);
  const chosenIdx = candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
  recentCasualVariants.set(slot, chosenIdx);
  return list[chosenIdx];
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
    'jualan undangan', 'buka jasa', 'lagi ngapain', 'live apa',
  ]);

  const asksSeriously40k =
    hasAny(['serius harga', 'serius 40', 'beneran 40', 'masa 40', 'kok murah', 'murah banget', 'murah amat']) ||
    (hasAny(['40 ribu', '40rb']) && hasAny(['serius', 'beneran', 'masa', 'dapat apa', 'dapet apa', 'murah', 'asli']));

  const asksTooExpensive = hasAny([
    'mahal amat', 'kok mahal', 'mahal banget', 'agak mahal', 'bisa kurang',
    'ada diskon', 'potongan harga', 'kemahalan', 'kurangin', 'nego',
  ]);

  const asksPromo = hasAny(['ada promo', 'lagi promo', 'harga promo', 'promo apa', 'diskon']);

  const asksPaperVsDigital = hasAny([
    'undangan cetak', 'undangan kertas', 'bedanya sama cetak', 'lebih hemat mana', 'sama percetakan',
  ]);

  const asksHesitantOrSave = hasAny([
    'masih bingung', 'bingung pilih', 'nanti dulu', 'save dulu', 'simpan dulu',
    'tahun depan', 'bulan depan', 'masih lama acaranya', 'ikir pikir', 'pikir dulu',
  ]);

  const asksIsBot = hasAny(['ini bot', 'ini ai', 'robot ya', 'hostnya ai', 'host ai', 'pakai ai', 'asli atau ai', 'orang asli']);

  const asksScheduleOrLocation = hasAny([
    'lokasi dimana', 'alamatnya dimana', 'tokonya dimana', 'daerah mana',
    'buka jam berapa', 'tutup jam berapa', 'live sampai jam', 'live tiap hari',
  ]);

  const saysAssalamualaikum = hasAny(['assalamualaikum', 'assalamu alaikum', 'salam']);

  const saysThanks = hasAny(['makasih', 'terima kasih', 'makasi', 'thank you', 'thanks', 'sip kak', 'oke siap', 'mantap kak']);

  const saysNotMarriedYet = hasAny([
    'belum nikah', 'masih lama', 'belum ada calon', 'belum punya pasangan',
    'cuma lihat', 'lihat lihat', 'cuci mata', 'nyimak', 'doain nyusul', 'belum mau nikah', 'jomblo',
  ]);

  const givesCompliment = hasAny([
    'bagus banget', 'keren banget', 'lucu banget', 'gemes', 'cakep', 'mantap',
    'suka deh', 'kece', 'estetik', 'mewah banget', 'cantik', 'ramah', 'suaranya bagus',
  ]);

  const asksMoodOrCheer = hasAny([
    'semangat kak', 'semangat ya', 'rame banget', 'sepi ya', 'cek sound', 'halo kak', 'hai kak',
    'permisi', 'misi kak', 'hadir', 'absen', 'selamat pagi', 'selamat siang', 'selamat sore', 'selamat malam',
  ]) || /^(halo|hai|tes|test|p|pagi|siang|sore|malam|oke|siap|gas|lanjut|min|admin)(\s+kak)?$/.test(normalizedText);

  let leadPart = '';
  let suggestedCardId = null;

  if (asksIsSelling && asksSeriously40k) {
    leadPart = `Iya beneran kak ${callName}, ini gerai undangan digital dengan 100++ tema siap pakai dan paket Silver mulai 40 ribu sudah aktif 60 hari untuk 100 tamu, plus bisa coba gratis dulu.`;
    suggestedCardId = 'harga-paket';
  } else if (asksIsSelling) {
    leadPart = pickVariant([
      `Iya kak ${callName}, di sini kita layanan undangan digital siap pakai untuk nikah, lamaran, aqiqah, sampai acara bisnis, mulai 40 ribuan dan bisa coba gratis dulu.`,
      `Betul kak ${callName}, ini gerai undangan digital dengan 100++ tema siap pakai termasuk Diorama 3D dan adat, harganya mulai 40 ribuan. Mau sepil tema yang mana nih?`,
      `Benar kak ${callName}, kami jasa pembuatan undangan website digital otomatis! Tinggal pilih dari 100++ tema, isi data di HP, dan langsung jadi.`,
    ], 'selling');
    suggestedCardId = 'katalog-tema';
  } else if (asksSeriously40k) {
    leadPart = pickVariant([
      `Beneran kak ${callName}, paket Silver mulai 40 ribu sudah aktif 60 hari untuk 100 tamu, lengkap fitur RSVP, amplop digital, peta lokasi, dan mode tanpa foto.`,
      `Serius kak ${callName}! Mulai 40 ribu di paket Silver sudah dapat undangan digital lengkap yang bisa diedit sendiri dari HP dan dicoba gratis dulu.`,
    ], '40k');
    suggestedCardId = 'harga-paket';
  } else if (asksTooExpensive) {
    leadPart = pickVariant([
      `Tenang kak ${callName}, ada paket hemat Silver mulai 40 ribuan saja kok sudah bisa kirim ke 100 tamu lengkap amplop dan peta lokasi, jauh lebih hemat dibanding cetak kertas!`,
      `Untuk yang paling terjangkau mulai 40 ribu di paket Silver kak ${callName}, dan semua tema Gold 79 ribu maupun 3D Platinum 149 ribu itu sudah harga promo dan bebas revisi.`,
    ], 'expensive');
    suggestedCardId = 'harga-paket';
  } else if (asksPromo) {
    leadPart = pickVariant([
      `Lagi harga promo kak ${callName}: Silver mulai 40 ribu, tema Gold promo 79 ribu, dan Diorama 3D Platinum promo 149 ribu, plus bisa coba gratis dulu.`,
      `Sekarang semua katalog lagi tarif promo kak ${callName}: 40 ribu untuk Silver, 79 ribu untuk Gold, dan 149 ribu untuk Platinum 3D!`,
    ], 'promo');
    suggestedCardId = 'harga-paket';
  } else if (asksPaperVsDigital) {
    leadPart = `Jauh lebih hemat undangan digital kak ${callName}: cukup sekali buat mulai 40 ribuan sudah bisa dikirim ke ratusan tamu di HP lengkap peta Google Maps, RSVP, musik, dan amplop digital.`;
    suggestedCardId = 'harga-paket';
  } else if (asksIsBot) {
    leadPart = pickVariant([
      `Iya kak ${callName}, aku host asisten pintar live yang siap sepil 100++ tema di layar HP dan jawab pertanyaan kakak real-time.`,
      `Aku host pintar Groovy Media kak ${callName}! Tugasnya bantuin kakak cari tema undangan paling pas langsung di layar HP.`,
    ], 'bot');
  } else if (asksScheduleOrLocation) {
    leadPart = `Layanan kita full online dari seluruh Indonesia kak ${callName}, website order dan coba gratisnya buka 24 jam otomatis setiap hari lewat tautan di profil.`;
    suggestedCardId = 'cara-order';
  }

  // Chit-chat fallback when no primary topic/theme matched
  let chitchatFallback = '';
  if (saysAssalamualaikum) {
    chitchatFallback = pickVariant([
      `Waalaikumsalam kak ${callName}! Selamat datang di gerai undangan digital, bebas tanya harga, fitur, atau minta sepil tema apa saja ya.`,
      `Waalaikumsalam kak ${callName}! Silakan lihat-lihat demo di layar HP, komen aja kalau mau dibukain tema favorit.`,
    ], 'salam');
  } else if (saysThanks) {
    chitchatFallback = pickVariant([
      `Sama-sama kak ${callName}! Senang bisa bantu, kalau masih ada yang mau ditanyakan atau mau lihat tema lain tulis di komentar ya.`,
      `Siap sama-sama kak ${callName}! Kapanpun mau coba gratis tinggal cek link di profil ya.`,
    ], 'thanks');
  } else if (saysNotMarriedYet) {
    chitchatFallback = pickVariant([
      `Santai aja kak ${callName}, lihat-lihat dulu atau simpan inspirasinya boleh banget. Semoga dilancarkan rezekinya dan disegerakan ya kak, selain nikah ada tema ultah sama wisuda juga kok.`,
      `Gapapa banget kak ${callName}, cuci mata lihat tema 3D atau adat dulu aja. Nanti pas waktunya tiba tinggal langsung coba gratis.`,
      `Nggak masalah kak ${callName}, follow dulu aja akun ini buat inspirasi hari spesial nanti ya!`,
    ], 'notmarried');
  } else if (asksHesitantOrSave) {
    chitchatFallback = pickVariant([
      `Santai kak ${callName}, nggak harus bayar sekarang kok! Bisa coba gratis dulu atau follow akun ini biar nanti pas butuh gampang carinya, soalnya setelah aktif pun bebas ganti tema kapan aja.`,
      `Kalau masih bingung pilih tema, sebutin aja warna atau konsep favorit kakak nanti kubantu pilihin di layar HP ya kak ${callName}.`,
    ], 'hesitant');
  } else if (givesCompliment) {
    chitchatFallback = pickVariant([
      `Makasih banyak kak ${callName}! Di layar HP itu baru salah satu dari 100++ tema loh, kalau mau lihat gaya lain seperti Diorama 3D atau adat tinggal sebut aja di komentar.`,
      `Wah makasih kak ${callName}! Semua tema di sini bisa dicoba gratis dulu biar yakin sebelum pilih paket.`,
      `Alhamdulillah senang dengar kakak suka, makasih kak ${callName}! Mau sepil tema lain juga?`,
    ], 'compliment');
  } else if (asksMoodOrCheer) {
    chitchatFallback = pickVariant([
      `Halo kak ${callName}, selamat ${dayPeriod}! Lagi cari tema undangan gaya apa nih, minimalis, adat, IG Story, atau Diorama 3D?`,
      `Hai kak ${callName}, selamat datang! Boleh langsung komen mau sepil tema apa atau tanya harga mulai 40 ribuan ya.`,
      `Siap hadir kak ${callName}! Mau lihat contoh desain undangan paling laris atau mau tanya fiturnya nih?`,
    ], 'mood');
  }

  return {
    leadPart,
    suggestedCardId,
    coversPrice: asksSeriously40k || asksPromo || asksTooExpensive,
    chitchatFallback,
  };
}
