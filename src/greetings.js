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

function pickRandom(list, lastValue = '') {
  if (!Array.isArray(list) || list.length === 0) return '';
  if (list.length === 1) return list[0];
  const candidates = list.filter((item) => item !== lastValue);
  const pool = candidates.length > 0 ? candidates : list;
  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * Strip trailing numbers and glued separators from noisy TikTok usernames
 * (e.g., "andi0921809" -> "andi", "budi_1998" -> "budi", "siti.2026" -> "siti").
 */
export function stripTrailingUsernameDigits(viewerName) {
  const clean = String(viewerName || '').trim().replace(/^@+/, '');
  if (!clean) return 'kak';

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
 * First time (mentionCount <= 1): keep clean readable name ("andi0921809" -> "andi", "rina_putri" -> "rina putri").
 * Second time onwards (mentionCount >= 2): call only base name.
 */
export function formatSpokenViewerName(viewerName, mentionCount = 1) {
  const clean = String(viewerName || '').trim().replace(/^@+/, '');
  if (!clean) return 'kak';
  const base = stripTrailingUsernameDigits(clean);
  if (mentionCount <= 1) {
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
  return pickRandom(allTemplates, lastHook);
}

/**
 * Dynamic greeting when a viewer enters through the 3D door.
 * Uses full name on 1st interaction, short base name from 2nd time onward,
 * and uses different templates for first-time vs returning viewers.
 */
export function buildVisitorJoinGreeting({
  viewerName,
  spokenName,
  visitCount = 1,
  lastGreeting = '',
  date = new Date(),
} = {}) {
  const nameToSay = spokenName || formatSpokenViewerName(viewerName, visitCount);
  const period = getDayPeriod(date);
  const Period = capitalize(period);

  if (visitCount >= 2) {
    const returningTemplates = [
      `Wah kak ${nameToSay} mampir lagi nih! Selamat ${period}, ada tema undangan lain yang masih bikin penasaran?`,
      `Eh ketemu lagi sama kak ${nameToSay}! Gimana kak, sudah ada tema yang diincar atau mau sepil ulang lagi?`,
      `Halo lagi kak ${nameToSay}! Senang lihat kakak balik lagi ${period} ini, mau cek bagian atau tema apa nih?`,
      `${Period} lagi kak ${nameToSay}! Yuk lanjut lihat-lihat demonya, bebas tanya harga, katalog, atau cara order ya.`,
      `Balik lagi nih kak ${nameToSay}, mantap! Mau dilanjut sepil tema favorit atau tanya-tanya fiturnya kak?`,
      `Selamat datang kembali kak ${nameToSay}! Silakan komen aja kalau ada tema lain yang mau dicoba di layar HP.`,
    ];
    return pickRandom(returningTemplates, lastGreeting);
  }

  const firstTimeTemplates = [
    `Selamat ${period} kak ${nameToSay}, selamat datang di gerai Groovy Media! Boleh tanya-tanya tema dulu ya.`,
    `Halo kak ${nameToSay}, yuk silakan masuk! Lagi nyari tema undangan digital konsep apa nih?`,
    `Selamat datang kak ${nameToSay}! Di sini bisa langsung minta sepil tema apa saja di layar HP, komen aja ya.`,
    `Hai ${period} kak ${nameToSay}, senang bisa mampir! Ada 100++ tema undangan mulai 40 ribuan, bebas tanya dulu kak.`,
    `Halo kak ${nameToSay}, mampir dulu yuk! Mau lihat tema adat, IG Story, atau Diorama 3D nih ${period} ini?`,
    `Selamat bergabung kak ${nameToSay}! Boleh lihat-lihat dulu ya, kalau ada yang mau ditanya tinggal ketik di komentar.`,
  ];
  return pickRandom(firstTimeTemplates, lastGreeting);
}
