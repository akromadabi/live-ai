import fs from 'node:fs';

const SLANG_MAP = {
  brp: 'berapa',
  brpa: 'berapa',
  brapa: 'berapa',
  hrg: 'harga',
  hrgny: 'harga',
  hrgnya: 'harga',
  harganya: 'harga',
  nomernya: 'nomor',
  kontaknya: 'kontak',
  ordernya: 'order',
  pesannya: 'pesan',
  belinya: 'beli',
  bs: 'bisa',
  bsa: 'bisa',
  gbs: 'tidak bisa',
  gbisa: 'tidak bisa',
  gabisa: 'tidak bisa',
  gatau: 'tidak tahu',
  gtw: 'tidak tahu',
  gk: 'tidak',
  gak: 'tidak',
  ga: 'tidak',
  nggak: 'tidak',
  kagak: 'tidak',
  ndak: 'tidak',
  tdk: 'tidak',
  klo: 'kalau',
  kl: 'kalau',
  klau: 'kalau',
  yg: 'yang',
  utk: 'untuk',
  dgn: 'dengan',
  dr: 'dari',
  dri: 'dari',
  lgsg: 'langsung',
  lnsg: 'langsung',
  tnp: 'tanpa',
  tp: 'tapi',
  pke: 'pakai',
  pake: 'pakai',
  gmn: 'gimana',
  gmna: 'gimana',
  bgmn: 'bagaimana',
  dmn: 'dimana',
  dmna: 'dimana',
  kmn: 'kemana',
  kpn: 'kapan',
  knp: 'kenapa',
  krn: 'karena',
  apaan: 'apa',
  emg: 'memang',
  emang: 'memang',
  bener: 'benar',
  beneran: 'benar',
  seriusan: 'serius',
  kyk: 'seperti',
  kaya: 'seperti',
  kayak: 'seperti',
  kk: 'kak',
  bg: 'bang',
  mba: 'mbak',
  bkin: 'buat',
  bikin: 'buat',
  byr: 'bayar',
  sy: 'saya',
  aq: 'aku',
  ak: 'aku',
  gw: 'saya',
  gue: 'saya',
  kt: 'kita',
  sdh: 'sudah',
  udh: 'sudah',
  blm: 'belum',
  blum: 'belum',
  skrg: 'sekarang',
  ntar: 'nanti',
  ntr: 'nanti',
  kmrn: 'kemarin',
  tgl: 'tanggal',
  bln: 'bulan',
  thn: 'tahun',
  lg: 'lagi',
  lgi: 'lagi',
  jd: 'jadi',
  jdi: 'jadi',
  jdinya: 'jadinya',
  hrs: 'harus',
  mksd: 'maksud',
  spy: 'supaya',
  biar: 'supaya',
  rek: 'rekening',
  trf: 'transfer',
  tf: 'transfer',
  manten: 'mempelai',
  penganten: 'mempelai',
  nyebar: 'kirim',
  sebar: 'kirim',
  share: 'kirim',
  va: 'virtual account',
  sndiri: 'sendiri',
  aja: 'saja',
  aj: 'saja',
  jg: 'juga',
  sm: 'sama',
  dlm: 'dalam',
  bgt: 'banget',
  bnyk: 'banyak',
  byk: 'banyak',
  dpt: 'dapat',
  dapet: 'dapat',
  pny: 'punya',
  bkn: 'bukan',
  rekomen: 'rekomendasi',
  rekomend: 'rekomendasi',
  nomer: 'nomor',
  noper: 'nomor',
  nmr: 'nomor',
  no: 'nomor',
  tlp: 'telepon',
  telp: 'telepon',
  cp: 'kontak',
  hub: 'hubungi',
  adm: 'admin',
  min: 'admin',
  mksh: 'makasih',
  makasi: 'makasih',
  liat: 'lihat',
  msh: 'masih',
  cm: 'cuma',
  cma: 'cuma',
  trs: 'terus',
  undngn: 'undangan',
  nikahan: 'nikah',
  pernikahan: 'nikah',
  wed: 'nikah',
  wedding: 'nikah',
  tunangan: 'lamaran',
  ultah: 'ulang tahun',
  ulth: 'ulang tahun',
  sunatan: 'khitan',
  aqiqoh: 'aqiqah',
  akikah: 'aqiqah',
  poto: 'foto',
  photho: 'foto',
  fto: 'foto',
  vidio: 'video',
  vid: 'video',
  bksound: 'musik',
  backsound: 'musik',
  bgm: 'musik',
  sound: 'musik',
  custome: 'custom',
  kustom: 'custom',
  apk: 'aplikasi',
  app: 'aplikasi',
  donlod: 'download',
  dwnld: 'download',
  donlot: 'download',
  instal: 'install',
  hape: 'hp',
  ponsel: 'hp',
  ios: 'iphone',
  andro: 'android',
  cekin: 'check in',
  checkin: 'check in',
  barkode: 'qr',
  qrcode: 'qr',
  tautan: 'link',
  resedul: 'reschedule',
  undur: 'tunda',
  tmpln: 'tampilan',
  bgs: 'bagus',
  kren: 'keren',
  mhl: 'mahal',
  mrh: 'murah',
  grtis: 'gratis',
  diskon: 'promo',
  dskon: 'promo',
  gmaps: 'peta',
  gmap: 'peta',
  map: 'peta',
  shareloc: 'lokasi',
  sharloc: 'lokasi',
  sherlock: 'lokasi',
  itung: 'hitung',
  ingetin: 'pengingat',
  reminder: 'pengingat',
  calendar: 'kalender',
  ceklis: 'cek',
  checklist: 'cek',
  scanner: 'scan',
  norek: 'rekening',
  ewallet: 'dompet digital',
  duit: 'uang',
  skrng: 'sekarang',
  skg: 'sekarang',
  mgg: 'minggu',
  bbrp: 'beberapa',
  smua: 'semua',
  gmana: 'gimana',
  kyak: 'seperti',
  dl: 'dulu',
  dlu: 'dulu',
  bntr: 'sebentar',
  bentar: 'sebentar',
  thx: 'makasih',
  tq: 'makasih',
  tengkyu: 'makasih',
  spil: 'sepil',
  spill: 'sepil',
  nex: 'berikutnya',
  next: 'berikutnya',
  tunjukin: 'tampilkan',
  liatin: 'tampilkan',
  co: 'order',
  checkout: 'order',
  kerkun: 'keranjang kuning',
  bday: 'ulang tahun',
  birthday: 'ulang tahun',
  merried: 'nikah',
  maried: 'nikah',
  married: 'nikah',
  prewedding: 'prewed',
  kafe: 'cafe',
  bnr: 'benar',
  slh: 'salah',
  apus: 'hapus',
  sembunyiin: 'sembunyikan',
  ilangin: 'sembunyikan',
  hilangin: 'sembunyikan',
  brpaan: 'berapa',
  tmbh: 'tambah',
  nmbh: 'tambah',
  prpjg: 'perpanjang',
  kapn: 'kapan',
  aktifin: 'aktif',
  ucapannya: 'ucapan',
  komentarnya: 'komentar',
  komen: 'komentar',
  diapus: 'dihapus',
  ngapus: 'hapus',
  fiturnya: 'fitur',
  temanya: 'tema',
  paketnya: 'paket',
  warnanya: 'warna',
};

/**
 * Normalize Indonesian chat abbreviations/slang while preserving word boundaries.
 * @param {string} text
 * @returns {string}
 */
export function normalizeCommentText(text) {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/\b(\d+)\s*k\b/g, '$1 ribu')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  return cleaned
    .split(/(\s+|[^a-z0-9]+)/)
    .map((part) => (SLANG_MAP[part] ? SLANG_MAP[part] : part))
    .join('');
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Word-boundary aware keyword match so "wa" never matches inside "jawa",
 * and "pin" never matches inside "tampilan".
 */
export function hasKeywordMatch(normalizedText, rawKeyword) {
  const kw = normalizeCommentText(rawKeyword);
  if (!kw) return false;
  const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(kw)}([^a-z0-9]|$)`);
  return pattern.test(normalizedText);
}

/**
 * Parse faq-popups.md into structured floating card objects.
 * Re-reads from disk on each call so edits to the .md file apply live.
 * @param {string} mdPath
 * @returns {Array<object>}
 */
export function loadFaqCards(mdPath) {
  if (!fs.existsSync(mdPath)) return [];
  const raw = fs.readFileSync(mdPath, 'utf-8');
  const lines = raw.split(/\r?\n/);

  const cards = [];
  let current = null;
  let readingPoints = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('## ')) {
      if (current) cards.push(current);
      current = {
        id: trimmed.slice(3).trim(),
        title: trimmed.slice(3).trim(),
        badge: 'INFO LIVE',
        icon: 'sparkles',
        keywords: [],
        answer: '',
        points: [],
      };
      readingPoints = false;
      continue;
    }

    if (!current) continue;

    if (trimmed.startsWith('- judul:')) {
      current.title = trimmed.slice('- judul:'.length).trim();
      readingPoints = false;
    } else if (trimmed.startsWith('- badge:')) {
      current.badge = trimmed.slice('- badge:'.length).trim();
      readingPoints = false;
    } else if (trimmed.startsWith('- ikon:')) {
      current.icon = trimmed.slice('- ikon:'.length).trim();
      readingPoints = false;
    } else if (trimmed.startsWith('- kata_kunci:')) {
      current.keywords = trimmed
        .slice('- kata_kunci:'.length)
        .split(',')
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);
      readingPoints = false;
    } else if (trimmed.startsWith('- jawaban:')) {
      current.answer = trimmed.slice('- jawaban:'.length).trim();
      readingPoints = false;
    } else if (trimmed.startsWith('- poin:')) {
      readingPoints = true;
    } else if (readingPoints && trimmed.startsWith('- ')) {
      current.points.push(trimmed.slice(2).trim());
    }
  }

  if (current) cards.push(current);
  return cards;
}

/**
 * Find and rank matching FAQ cards for a viewer comment (up to maxCards).
 */
export function matchFaqCards(mdPath, comment, maxCards = 2) {
  const normalized = normalizeCommentText(comment);
  if (!normalized) return [];
  const cards = loadFaqCards(mdPath);

  const scored = [];
  for (const card of cards) {
    let score = 0;
    const matchedKws = [];
    for (const kw of card.keywords) {
      if (hasKeywordMatch(normalized, kw)) {
        const wordCount = kw.trim().split(/\s+/).length;
        // Multi-word phrases are much more specific than single words
        score += wordCount > 1 ? 3 + wordCount : 2;
        matchedKws.push(kw);
      }
    }
    if (score > 0) {
      scored.push({ card, score, matchedKws });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxCards).map((item) => item.card);
}

/**
 * Find the best matching FAQ card for a viewer comment.
 */
export function matchFaqCard(mdPath, comment) {
  return matchFaqCards(mdPath, comment, 1)[0] || null;
}
