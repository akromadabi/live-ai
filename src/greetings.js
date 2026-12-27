/**
 * Dynamic Indonesian Live Host greeting templates, time-of-day awareness,
 * returning-visitor recognition, and long-digit username shortening.
 */

export function getDayPeriod(date = new Date()) {
  const hour = date.getHours();
  if (hour >= 4 && hour < 11) return 'pagi';
  if (hour >= 11 && hour < 15) return 'siang';
  if (hour >= 15 && hour < 18) return 'sore';
  return 'malam';
}

function capitalize(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

const recentWelcomeIndices = [];
const recentFirstIndices = [];
const recentReturningIndices = [];

function pickNonRepeating(list, history, legacyLastValue = '') {
  if (!Array.isArray(list) || list.length === 0) return '';
  if (list.length === 1) return list[0];

  const windowSize = Math.min(history.length === 0 ? 0 : Math.max(1, list.length - 1), 6);
  const recentSet = new Set(history.slice(-windowSize));
  const candidates = [];
  for (let i = 0; i < list.length; i += 1) {
    if (!recentSet.has(i) && list[i] !== legacyLastValue) {
      candidates.push(i);
    }
  }
  const pool = candidates.length > 0
    ? candidates
    : list.map((_, idx) => idx).filter((idx) => idx !== history[history.length - 1]);
  const chosenIdx = pool[Math.floor(Math.random() * pool.length)] ?? 0;
  history.push(chosenIdx);
  if (history.length > 12) history.shift();
  return list[chosenIdx];
}

/**
 * Strip trailing numbers and glued separators from noisy TikTok usernames
 * (e.g., "andi0921809" -> "andi", "budi_1998" -> "budi", "siti.2026" -> "siti"),
 * while preserving short numbered guest handles like "user1" / "user 1" -> "user 1".
 */
export function stripTrailingUsernameDigits(viewerName) {
  const clean = String(viewerName || '').trim().replace(/^@+/, '');
  if (!clean) return 'kak';

  const shortGuestMatch = clean.match(/^(user|tamu)[._\s-]*(\d{1,3})$/i);
  if (shortGuestMatch) {
    return `${shortGuestMatch[1].toLowerCase()} ${shortGuestMatch[2]}`;
  }

  const stripped = clean
    .replace(/[._-]*\d+$/, '')
    .replace(/[._-]+/g, ' ')
    .trim();

  if (!stripped || stripped.length < 2 || /^(user|tamu|penonton)$/i.test(stripped)) {
    return 'kak';
  }
  return stripped.replace(/\s+\d{2,}.*$/, '').trim() || stripped;
}

/**
 * First time (mentionCount <= 1): keep clean readable name ("andi0921809" -> "andi", "user1" -> "user 1").
 * Second time onwards (mentionCount >= 2): call only clean base name.
 */
export function formatSpokenViewerName(viewerName, mentionCount = 1) {
  const clean = String(viewerName || '').trim().replace(/^@+/, '');
  if (!clean) return 'kak';
  const base = stripTrailingUsernameDigits(clean);
  if (mentionCount <= 1) {
    if (/^(user|tamu|penonton)$/i.test(clean)) return 'kak';
    return base !== 'kak' ? base : clean;
  }
  return base;
}

/**
 * Dynamic opening welcome greeting: includes pagi/siang/sore/malam sometimes (~55%),
 * and non-time-based natural host hooks other times (~45%) so it is never monotonous.
 */
export function buildDynamicWelcomeHook({ customHook = '', lastHook = '', date = new Date() } = {}) {
  const period = getDayPeriod(date);
  const Period = capitalize(period);

  const timedTemplates = [
    `Selamat ${period} kak! Di Groovy Media lagi live undangan digital murah no 1 di Indonesia, bebas tanya tema apa saja ya.`,
    `Halo ${period}! Selamat datang di gerai Groovy Media, ada 100++ tema undangan digital mulai 40 ribuan. Mau sepil tema apa nih?`,
    `${Period} semua! Yang lagi cari undangan digital praktis dan hemat, boleh langsung komen mau lihat tema adat, IG Story, atau 3D ya.`,
    `Selamat ${period} kak, mampir dulu yuk! Di Groovy Media bisa coba gratis dulu sebelum bayar loh.`,
    `Hai ${period} teman-teman! Yuk kenalan sama undangan digital Groovy Media, harga hemat tampilannya mewah, silakan tanya-tanya dulu.`,
  ];

  const timelessTemplates = [
    'Groovy Media : undangan digital murah nomer 1 di Indonesia, silahkan kak boleh tanya-tanya dulu.',
    'Selamat datang di gerai Groovy Media! Boleh masuk, lihat demo di layar HP, dan tanya tema atau harga di komentar ya.',
    'Lagi nyari undangan digital yang kece dan gampang diedit? Komen aja mau sepil tema apa, nanti langsung dibukain demonya.',
    'Halo kak, selamat datang! Di Groovy Media ada 100++ tema mulai 40 ribu, bebas ganti tema dan edit kapan saja lewat HP.',
  ];

  if (customHook && customHook.trim()) {
    timelessTemplates.push(customHook.trim());
  }

  const allTemplates = [...timedTemplates, ...timelessTemplates];
  return pickNonRepeating(allTemplates, recentWelcomeIndices, lastHook);
}

/**
 * Dynamic greeting when a viewer enters through the 3D door.
 * Uses clean name for every arrival, rotates non-repeating template indices
 * across different guests, and varies wording for returning visitors.
 */
export function buildVisitorJoinGreeting({
  viewerName,
  spokenName,
  visitCount = 1,
  lastGreeting = '',
  currentThemeName = '',
  date = new Date(),
} = {}) {
  const resolved = spokenName || formatSpokenViewerName(viewerName, visitCount);
  const nameToSay = resolved && !/^kak$/i.test(resolved) ? `kak ${resolved}` : 'kak';
  const period = getDayPeriod(date);
  const Period = capitalize(period);
  const cleanTheme = String(currentThemeName || '').trim();

  if (visitCount >= 2) {
    const themeRef = cleanTheme ? ` lagi lihatin ${cleanTheme} nih` : '';
    const milestoneNote = visitCount >= 3 ? ` Kunjungan ke-${visitCount} makin mantap!` : '';
    const returningTemplates = [
      `Wah ${nameToSay} mampir lagi nih!${milestoneNote} Ada tema undangan lain yang masih bikin penasaran?`,
      `Eh ketemu lagi sama ${nameToSay}! Gimana kak, sudah ada tema yang sreg di hati atau mau sepil ulang?`,
      `Halo lagi ${nameToSay}! Senang lihat kakak balik lagi ${period} ini${themeRef}, mau cek bagian apa lagi?`,
      `${Period} lagi ${nameToSay}! Yuk lanjut lihat demonya, bebas tanya harga, kuota tamu, atau cara edit ya.`,
      `Balik lagi nih ${nameToSay}, mantap! Mau lanjut sepil tema favorit atau dibandingin 2 tema lewat mode battle?`,
      `Selamat datang kembali ${nameToSay}! Tinggal ketik nama temanya ya kalau mau langsung tampil di layar HP.`,
      `Asyik, ${nameToSay} join lagi! Tadi sempat kepental atau masih pilih-pilih konsep buat hari spesialnya nih?`,
      `Halo ${nameToSay}, welcome back! Semua tema bisa dicoba gratis dulu pakai data sendiri loh, mau tes tema mana?`,
      `Wih ${nameToSay} datang lagi! Sekarang kita lagi tampilin ${cleanTheme || 'koleksi best seller'}, cocok nggak sama selera kakak?`,
      `Senang banget ${nameToSay} nyempetin mampir lagi! Lagi cari konsep adat, IG Story, minimalis, atau Diorama 3D nih?`,
      `Halo ${nameToSay}! Kalau masih bingung pilih tema dari ratusan desain, bilang aja warna atau konsep kesukaannya ya.`,
      `Masuk lagi yuk ${nameToSay}, duduk santai dulu! Ada pertanyaan soal amplop digital, RSVP, atau musik latar?`,
      `Eh ${nameToSay} balik lagi ${period} ini! Mau lihat fitur check-in QR, mode syar'i tanpa foto, atau ganti warna?`,
      `Kembali lagi bareng ${nameToSay}! Jangan sungkan tanya detail apa pun di kolom komentar ya kak.`,
    ];
    return pickNonRepeating(returningTemplates, recentReturningIndices, lastGreeting);
  }

  const firstTimeTemplates = [
    `Selamat ${period} ${nameToSay}, selamat datang di gerai Groovy Media! Boleh tanya-tanya tema dulu ya.`,
    `Halo ${nameToSay}, yuk silakan masuk! Lagi nyari tema undangan digital konsep apa nih?`,
    `Selamat datang ${nameToSay}! Di sini bisa langsung minta sepil tema apa saja di layar HP, komen aja ya.`,
    `Hai ${period} ${nameToSay}, senang sudah mampir! Ada 100++ tema undangan mulai 40 ribuan, bebas tanya dulu kak.`,
    `Halo ${nameToSay}, mampir dulu yuk! Mau lihat tema adat, IG Story, atau Diorama 3D nih ${period} ini?`,
    `Selamat bergabung ${nameToSay}! Boleh lihat-lihat ${cleanTheme || 'demonya'} dulu ya, kalau ada yang mau ditanya langsung komen.`,
    `Hai ${nameToSay}, welcome ke live Groovy Media! Semua tema bisa dicoba gratis dulu sebelum bayar loh.`,
    `Salam kenal ${nameToSay}! Lagi persiapan acara nikah, lamaran, atau acara spesial lain nih? Tanya aja di komentar ya.`,
    `Halo ${nameToSay}, silakan duduk santai lihat preview HP! Mau dibukain tema paling laris atau yang paling hemat?`,
    `Selamat ${period} ${nameToSay}, selamat datang! Tinggal tulis di komentar kalau mau coba ganti tema atau lihat fiturnya.`,
  ];
  return pickNonRepeating(firstTimeTemplates, recentFirstIndices, lastGreeting);
}
