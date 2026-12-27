import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadFaqCards, matchFaqCards, normalizeCommentText, hasKeywordMatch } from './faqCards.js';
import { formatSpokenViewerName, getDayPeriod } from './greetings.js';
import { classifySensitiveComment, sanitizeReplyForTikTokLive } from './safety.js';
import { matchCasualConversation } from './casualChat.js';
import { THEME_FAMILIES, getThemeFamilyInfo, buildThemePitch } from './themePitch.js';

/**
 * Load invitation themes from catalog.json.
 * @param {string} catalogPath
 * @returns {Array<object>}
 */
export function loadCatalog(catalogPath) {
  const raw = fs.readFileSync(catalogPath, 'utf-8');
  return JSON.parse(raw);
}

const PLATFORM_FEATURES_KNOWLEDGE = [
  `Konsep Layanan, Katalog & Cara Order Siapp.in:`,
  `- Katalog Lengkap: Ada 100++ tema siap pakai yang bisa dilihat dan dicoba langsung lewat tautan di profil akun kami. Di live ini juga bisa langsung minta sepil tema apa saja.`,
  `- Konsep & Cara Order: Sistem mandiri anti-gaptek lewat formulir di tautan profil (semudah isi profil sosmed). Bisa daftar & coba GRATIS dulu dengan data sendiri, lalu bayar instan via QRIS, Virtual Account, atau Transfer Bank — langsung aktif otomatis dalam hitungan detik tanpa tunggu antrean.`,
  `- Akses Tamu & Perangkat: Tamu TIDAK perlu download atau install aplikasi apa pun, tinggal klik link langsung terbuka ringan di browser semua HP Android maupun iPhone.`,
  `- Fleksibilitas & Reschedule: Setelah aktif, bebas edit teks/foto/tanggal/lokasi (termasuk jika acara ditunda), sembunyikan section (misal amplop), dan ganti tema sesukanya lewat dashboard HP tanpa biaya tambahan & tanpa kehilangan data.`,
  `- Custom Link & Domain: Bebas atur slug link sendiri (/u/nama) atau sambung Custom Domain pribadi, tampilan bersih tanpa watermark mencolok.`,
  ``,
  `Fitur Utama & Pengaturan Dashboard User Siapp.in:`,
  `- Tampilan & Navigasi: Tombol Auto Scroll otomatis, Menu Navigasi section, atur urutan/sembunyikan section, Mode Tanpa Foto (inisial elegan untuk konsep syar'i), Efek Partikel (sakura/salju/daun), Animasi tema, Ganti Bahasa (ID/EN).`,
  `- Data & Media: Profil Mempelai + sosmed, Multi-Acara (Akad, Resepsi, Ngunduh Mantu) + Countdown + tambah Kalender & WIB/WITA/WIT, peta Google Maps + Petunjuk Arah otomatis, Galeri Foto (crop & fokus HP, slideshow cover), Album Video & background video, Musik Latar (koleksi / upload & crop MP3 sendiri / bisa dimatikan untuk konsep syar'i), Kisah Cinta, Dress Code, Turut Mengundang & kutipan ayat/agama.`,
  `- Tamu, Privasi & Hari-H: Import Tamu Excel/CSV/teks, Kirim pesan undangan otomatis ke tamu ({nama}/{link}/{pin}) + status dibaca, Link Cepat (?to=Nama) muncul "Kepada Yth" tanpa tamu login, Sesi Jam Hadir & batasi acara per tamu (VIP/keluarga), Kunci PIN (global/unik per tamu), Mode Privat Anti-Forward (maks 3 perangkat) & anti-index Google, RSVP, moderasi/hapus ucapan tamu, serta QR Code Check-in + QR Scanner + Layar Sapa.`,
  `- Hadiah, Amplop 0% Potongan & Acara: Amplop Digital langsung 100% masuk ke rekening bank/dompet digital mempelai pribadi (0% potongan admin & tanpa perantara), Kado Fisik, Live Streaming, Kartu Ucapan Digital, Undangan AR 3D & Diorama 3D. Bisa untuk Nikah, Ultah, Aqiqah, Khitan, Wisuda, Anniversary, hingga Grand Opening Bisnis.`,
  `- Paket Resmi & Promo: Silver (Rp 40rb, 60 hari, 100 tamu, tanpa foto), Gold (promo Rp 79rb dari normal 100rb, 90 hari, 250 tamu, galeri & tema Royal/Social), Platinum (promo Rp 149rb dari normal 200rb, 180 hari, 500 tamu, 20 galeri, QR Check-in, Diorama 3D & Interactive Room), serta Free Trial. Masa aktif baru mulai dihitung setelah aktivasi/bayar (bisa daftar gratis sekarang buat nyicil isi data).`,
].join('\n');

// Metadata keluarga tema & keunggulan diimpor dari ./themePitch.js agar konsisten dengan AI & Auto-Spill.

/**
 * Build a strictly static Indonesian system instruction so Gemini Implicit Caching
 * can reuse the entire catalog/FAQ/knowledge prefix (~90% input discount) on every request.
 */
function buildStaticSystemInstruction({
  brandName,
  orderCta,
  sellingChannel = 'bio',
  catalog,
  faqCards = [],
}) {
  // Format ringkas 1 baris per tema agar hemat token meski katalog berisi 90+ tema asli
  const catalogLines = catalog
    .map((item) => `${item.id} | ${item.name} | ${item.category} | ${item.tier || ''} | ${item.promo_price}`)
    .join('\n');

  const familyLines = Object.entries(THEME_FAMILIES)
    .map(([name, info]) => `- ${name} (${info.tier}): ${info.summary}. Keunggulan: ${info.advantages}`)
    .join('\n');

  const cardLines = faqCards.map((c) => `${c.id} (${c.title})`).join(' | ');
  const faqAnswerLines = faqCards
    .filter((c) => c.answer)
    .map((c) => `- [${c.id}] ${c.title}: ${c.answer}`)
    .join('\n');

  return [
    `Kamu adalah host Live TikTok manusia untuk "${brandName}". Gaya bicaramu santai, natural, to-the-point seperti orang Indonesia live jualan (BUKAN seperti robot/CS).`,
    `Penonton sering memakai singkatan chat TikTok (brp=berapa, bs=bisa, tnp=tanpa, gk/ga=tidak, klo=kalau, pke=pakai, lgsg=langsung, va=virtual account, wa=whatsapp). Pahami maksudnya secara alami.`,
    `Aturan WAJIB:`,
    `- Jawab SINGKAT & PADAT: 1-2 kalimat untuk 1 pertanyaan (~10-24 kata), atau 2-3 kalimat padat (maks ~45 kata) jika penonton bertanya 2 hal sekaligus atau menanyakan keluarga tema.`,
    `- WAJIB jawab SEMUA pertanyaan dalam komentar penonton! Contoh jika ditanya harga DAN order dimana, atau tanya mode tanpa foto DAN lagu sendiri, jawab keduanya dalam satu balasan.`,
    `- Jawab langsung inti pertanyaannya berdasarkan daftar fitur, FAQ resmi, keluarga tema, & katalog di bawah, jangan mengarang fitur/harga.`,
    `- JANGAN selipkan promo/CTA order di setiap jawaban; sebutkan CTA (${orderCta}) HANYA jika penonton bertanya cara order/beli.`,
    `- Jangan pakai markdown, emoji, atau kata-kata kaku seperti "tentu saja", "dengan senang hati", "berikut adalah".`,
    `- Jika diberi nama panggilan penonton di prompt, sapa memakai nama itu (JANGAN sebut deretan angka di belakang username). Jika tamu kembali, sapa balik singkat & hangat.`,
    `- Boleh selipkan sapaan pagi/siang/sore/malam sesuai waktu lokal di prompt jika pas, tapi JANGAN selalu di setiap kalimat.`,
    ``,
    `Aturan tampilan demo, pilihan di HP & keluarga tema:`,
    `- Gunakan konteks "Tema aktif saat ini" dan "Pilihan di layar HP" yang dikirim pada pesan user.`,
    `- Jika penonton merujuk pilihan yang sedang tampil di layar HP (misal "yang paling murah mana", "pilih nomor 2", "yang 3D mana") atau merujuk tema aktif ("ini harganya berapa", "ini masuk keluarga apa"), jawab sesuai konteks tersebut dan panggil "show_demo" jika mereka memilih salah satu.`,
    `- Jika pertanyaan cocok dengan BANYAK tema sekaligus, menanyakan rekomendasi/best seller, atau menanyakan keluarga/kategori tema (misal "tema jawa ada apa saja", "sepil tema 3d", "ada tema ig story", "tema ini masuk keluarga apa"):`,
    `  1) Panggil "show_theme_choices" dengan daftar theme_id yang cocok agar user bisa melihat nomor dan nama temanya di layar HP.`,
    `  2) BACAKAN dengan ramah nama-nama tema yang muncul di layar (contoh sebutkan urutan nomor 1, 2, 3...) beserta ciri nuansa desainnya secara ringkas, TANPA menyebut harga kecuali penonton menanyakan harga.`,
    `- Jika penonton menyebut 1 tema spesifik ATAU meminta bagian tertentu (misal "lihat tema jawa bagian mempelai"): panggil "show_demo" untuk tema yang paling cocok, dan panggil "control_demo" dengan action="goto_section" jika meminta bagian tertentu (mempelai/couple, acara/event, galeri/gallery, rsvp, amplop/gift, kisah/story).`,
    `- Jika penonton menanyakan nomor WA, nomor kontak, nomor pesan, nomor telepon, atau kontak admin, JANGAN mengarang atau mengulang nomor HP; arahkan sesuai kanal (${sellingChannel === 'tiktok_shop' ? 'cek keranjang kuning di bawah' : orderCta}) dan ${sellingChannel === 'tiktok_shop' ? 'JANGAN arahkan keluar ke link bio/aplikasi luar' : 'panggil "show_info_card" dengan "kontak-bio"'}.`,
    `- Aturan Keamanan Live TikTok WAJIB: JANGAN pernah menyebut nomor HP, URL website mentah, atau nama platform luar (WhatsApp/WA, Shopee, Tokopedia, Telegram, Dana/GoPay/OVO) dalam ucapanmu. Jika ada komentar kasar/menghina/spam/judi, tanggapi singkat dengan sopan tanpa mengulang kata kasarnya. Jika ada yang ragu/tuduh penipuan, jelaskan bisa Coba Gratis dulu dengan data sendiri sebelum bayar.`,
    `- Jika penonton melontarkan pertanyaan umum atau obrolan santai (misal "ini jualan kak?", "serius harga mulai 40k?", "belum nikah / cuma lihat-lihat", "halo / assalamualaikum", pujian), jawab dengan hangat, antusias, dan natural layaknya host manusia; tegaskan paket Silver mulai 40 ribu aktif 60 hari dan bisa coba gratis dulu.`,
    `- Jika penonton bertanya topik FAQ (katalog, order, kontak-bio, free trial, harga, pembayaran, revisi, fitur dashboard, tamu/WA/amplop, privasi/tanpa foto, masa aktif, acara non-nikah), panggil "show_info_card" (boleh panggil hingga 2 card_id jika 2 topik ditanyakan sekaligus) dari daftar: ${cardLines}.`,
    ``,
    `Ringkasan Jawaban FAQ Resmi:`,
    faqAnswerLines,
    ``,
    `Daftar 13 Keluarga Tema Resmi:`,
    familyLines,
    ``,
    PLATFORM_FEATURES_KNOWLEDGE,
    ``,
    `Katalog Tema Resmi (id | nama | kategori | paket | harga):`,
    catalogLines,
  ]
    .filter(Boolean)
    .join('\n');
}

function buildDynamicTurnPrompt({
  viewerName,
  callName,
  isReturningVisitor,
  visitCount,
  currentThemeId,
  activeChoices,
  recentHistory,
  comment,
}) {
  const activeChoicesText =
    activeChoices && Array.isArray(activeChoices.themes) && activeChoices.themes.length > 0
      ? `Pilihan di layar HP (${activeChoices.title}): ${activeChoices.themes
          .map((t, idx) => `${idx + 1}. ${t.id} (${t.name}, ${t.category}, ${t.promo_price})`)
          .join('; ')}.`
      : 'Layar HP menampilkan 1 demo langsung.';

  const historyText =
    Array.isArray(recentHistory) && recentHistory.length > 0
      ? `Riwayat singkat:\n${recentHistory
          .slice(-3)
          .map((h) => `- @${h.viewerName}: "${h.comment}" -> "${h.replyText}"`)
          .join('\n')}`
      : '';

  const returningCue = isReturningVisitor ? ` | Kunjungan ke-${visitCount} (tamu lama, sapa hangat)` : '';
  const nameNote = callName !== viewerName ? ` (jangan baca angka di username)` : '';

  return [
    `[Konteks Live] Waktu: ${getDayPeriod()} | Tema aktif: "${currentThemeId || '-'}" | ${activeChoicesText}`,
    historyText,
    `Penonton akun "${viewerName}" (panggil "${callName}"${nameNote}${returningCue}) berkomentar: "${comment}"`,
  ]
    .filter(Boolean)
    .join('\n');
}

const HOST_TOOLS = [
  {
    type: 'function',
    name: 'show_demo',
    description:
      'Menampilkan demo tema undangan digital tertentu di layar utama TikTok Live berdasarkan theme_id dari katalog.',
    parameters: {
      type: 'object',
      properties: {
        theme_id: {
          type: 'string',
          description: 'ID tema persis sesuai katalog (contoh: cozy-roblox, story-mihrab).',
        },
        highlight_note: {
          type: 'string',
          description: 'Label singkat keunggulan tema yang ditampilkan di layar (maks 5 kata).',
        },
      },
      required: ['theme_id'],
    },
  },
  {
    type: 'function',
    name: 'control_demo',
    description:
      'Mengontrol navigasi dan klik otomatis pada demo undangan digital yang sedang tampil di layar live (buka undangan, pindah ke bagian mempelai/acara/galeri/rsvp/amplop, scroll, atau mode 3D).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['open', 'goto_section', 'scroll_down', 'scroll_top', 'rotate_3d'],
          description: 'Gunakan goto_section jika penonton meminta melihat bagian tertentu (mempelai, acara, galeri, rsvp, amplop, kisah).',
        },
        section: {
          type: 'string',
          enum: ['couple', 'event', 'gallery', 'rsvp', 'gift', 'story', 'map', 'top'],
          description: 'Bagian target: couple (mempelai), event (acara/jadwal), gallery (galeri foto), rsvp (ucapan/rsvp), gift (amplop/rekening), story (kisah cinta), map (peta/3d overview), top (atas).',
        },
      },
      required: ['action'],
    },
  },
  {
    type: 'function',
    name: 'show_theme_choices',
    description:
      'Menampilkan daftar pilihan banyak tema sekaligus di layar HP agar penonton/user dapat melihat dan memilih tema yang diinginkan. Gunakan saat pertanyaan cocok dengan banyak tema atau menanyakan keluarga/kategori tema.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Judul singkat di layar HP, misal "Pilihan Tema Jawa" atau "Keluarga Diorama 3D".',
        },
        family_summary: {
          type: 'string',
          description: 'Ringkasan singkat 1 kalimat gaya/nuansa keluarga tema (TANPA harga kecuali ditanya).',
        },
        theme_ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Daftar theme_id persis sesuai katalog (2 sampai 12 tema).',
        },
      },
      required: ['title', 'theme_ids'],
    },
  },
  {
    type: 'function',
    name: 'show_info_card',
    description:
      'Menampilkan kartu informasi melayang di layar live saat penonton bertanya topik FAQ (katalog, order, free trial, harga paket, pembayaran, revisi, fitur dashboard, tamu/WA/amplop, privasi/tanpa foto, masa aktif, acara non-nikah).',
    parameters: {
      type: 'object',
      properties: {
        card_id: {
          type: 'string',
          description:
            'ID kartu dari faq-popups.md (cth: katalog-tema, cara-order, kontak-bio, coba-gratis, harga-paket, pembayaran, revisi-edit, fitur-dashboard, tamu-wa-amplop, privasi-syari, masa-aktif, acara-lain).',
        },
      },
      required: ['card_id'],
    },
  },
];

function isQuotaOrRateLimitError(err) {
  const msg = String(err?.message || err || '');
  return Number(err?.status) === 429 || /\b429\b|rate limit|quota|resource_exhausted|too many requests/i.test(msg);
}

const USD_TO_IDR = 16500;

const SPILL_CLIP_BY_CATEGORY = {
  'Lux Series': 'spill-lux-series',
  'Royal Classic': 'spill-royal-classic',
  Traditional: 'spill-traditional',
  'IG Story': 'spill-ig-story',
  'Social & Platform': 'spill-social-platform',
  'Sketch Journey': 'spill-sketch-journey',
  'Pocket Pop': 'spill-pocket-pop',
  'Vintage & Retro': 'spill-vintage-retro',
  Playful: 'spill-playful',
  'Game & Sport': 'spill-game-sport',
  'Diorama 3D': 'spill-diorama-3d',
  'Interactive Room': 'spill-interactive-room',
  'Story Canvas': 'spill-story-canvas',
};

const FAQ_CLIP_BY_CARD_ID_LOCAL = {
  'harga-paket': 'faq-harga-paket',
  'cara-order': 'faq-cara-order',
  'kontak-bio': 'faq-cara-order',
  'coba-gratis': 'faq-coba-gratis',
  'katalog-tema': 'faq-katalog-tema',
  pembayaran: 'faq-pembayaran',
  'revisi-edit': 'faq-revisi-edit',
  'privasi-syari': 'faq-privasi-syari',
  'acara-lain': 'faq-acara-lain',
  'tamu-wa-amplop': 'faq-tamu-amplop',
};

export class LiveHostAI {
  constructor(config) {
    this.apiKey = config.apiKey;
    this.textModel = config.textModel || 'gemini-3.1-flash-lite';
    this.ttsModel = config.ttsModel || 'gemini-3.8-flash-lite-tts';
    this.ttsCooldownUntil = new Map();
    this.lastTtsUsedModel = this.ttsModel;
    this.lastTtsQuotaError = '';
    this.lastReturnOpenerIdx = -1;
    this.lastFallbackIdx = -1;
    this.ttsVoice = config.ttsVoice || 'Kore';
    this.brandName = config.brandName || 'Siapp.in Undangan Digital';
    this.sellingChannel = config.sellingChannel || 'bio';
    this.safeMode = config.safeMode !== false;
    this.orderCta = config.orderCta || (this.sellingChannel === 'tiktok_shop'
      ? 'Langsung checkout lewat keranjang kuning di bawah ya kak.'
      : 'Cek link di bio ya kak.');
    this.audioDir = config.audioDir;
    this.audioCacheDir = path.join(this.audioDir, 'cache');
    this.catalogPath = config.catalogPath;
    this.faqMdPath = config.faqMdPath;
    this._staticPromptCacheKey = '';
    this._staticPromptCacheValue = '';
    this.usageStats = {
      startedAt: new Date().toISOString(),
      llmCalls: 0,
      llmRoundTrips: 0,
      llmInputTokens: 0,
      llmCachedTokens: 0,
      llmOutputTokens: 0,
      llmThoughtTokens: 0,
      ttsCalls: 0,
      ttsCacheHits: 0,
      ttsAudioSecondsEst: 0,
      ttsTextChars: 0,
      localSavedCalls: 0,
      estimatedUsd: 0,
      estimatedIdr: 0,
    };

    if (this.apiKey) {
      this.aiText = new GoogleGenAI({ apiKey: this.apiKey });
      this.aiTts = new GoogleGenAI({
        apiKey: this.apiKey,
        httpOptions: { apiVersion: 'v1beta' },
      });
    } else {
      this.aiText = null;
      this.aiTts = null;
    }

    if (!fs.existsSync(this.audioDir)) {
      fs.mkdirSync(this.audioDir, { recursive: true });
    }
    if (!fs.existsSync(this.audioCacheDir)) {
      fs.mkdirSync(this.audioCacheDir, { recursive: true });
    }
  }

  #getStaticSystemInstruction(catalog, faqCards) {
    const firstId = catalog[0]?.id || '';
    const lastId = catalog[catalog.length - 1]?.id || '';
    const cacheKey = `${this.brandName}|${this.sellingChannel}|${this.orderCta}|${catalog.length}:${firstId}:${lastId}|${faqCards.length}`;
    if (this._staticPromptCacheKey !== cacheKey || !this._staticPromptCacheValue) {
      this._staticPromptCacheKey = cacheKey;
      this._staticPromptCacheValue = buildStaticSystemInstruction({
        brandName: this.brandName,
        orderCta: this.orderCta,
        sellingChannel: this.sellingChannel,
        catalog,
        faqCards,
      });
    }
    return this._staticPromptCacheValue;
  }

  #recalculateEstimatedCost() {
    const uncachedIn = Math.max(0, this.usageStats.llmInputTokens - this.usageStats.llmCachedTokens);
    const cachedIn = this.usageStats.llmCachedTokens;
    const outPlusThought = this.usageStats.llmOutputTokens + this.usageStats.llmThoughtTokens;

    const isFlashLite = /flash-lite/i.test(this.textModel);
    const isFlash35 = /3\.5-flash-lite/i.test(this.textModel);
    const inRate = isFlash35 ? 0.30 : isFlashLite ? 0.25 : 0.50;
    const cacheRate = isFlash35 ? 0.03 : isFlashLite ? 0.025 : 0.05;
    const outRate = isFlash35 ? 2.50 : isFlashLite ? 1.50 : 3.00;

    const llmUsd =
      (uncachedIn / 1e6) * inRate +
      (cachedIn / 1e6) * cacheRate +
      (outPlusThought / 1e6) * outRate;

    const ttsAudioRate = /lite/i.test(this.lastTtsUsedModel || this.ttsModel) ? 6.0 : 9.0;
    const estTtsAudioTokens = this.usageStats.ttsAudioSecondsEst * 25;
    const estTtsInTokens = Math.ceil(this.usageStats.ttsTextChars / 3);
    const ttsUsd = (estTtsInTokens / 1e6) * 0.50 + (estTtsAudioTokens / 1e6) * ttsAudioRate;

    const totalUsd = llmUsd + ttsUsd;
    this.usageStats.estimatedUsd = Number(totalUsd.toFixed(5));
    this.usageStats.estimatedIdr = Math.round(totalUsd * USD_TO_IDR);
  }

  #recordLlmUsage(usage) {
    if (!usage) return;
    const input = Number(usage.total_input_tokens || 0);
    const cached = Number(usage.total_cached_tokens || 0);
    const output = Number(usage.total_output_tokens || 0);
    const thought = Number(usage.total_thought_tokens || 0);
    this.usageStats.llmInputTokens += input;
    this.usageStats.llmCachedTokens += cached;
    this.usageStats.llmOutputTokens += output;
    this.usageStats.llmThoughtTokens += thought;
    this.#recalculateEstimatedCost();
  }

  getUsageStats() {
    const cacheHitPct = this.usageStats.llmInputTokens > 0
      ? Math.round((this.usageStats.llmCachedTokens / this.usageStats.llmInputTokens) * 100)
      : 0;
    return {
      ...this.usageStats,
      textModel: this.textModel,
      ttsModel: this.lastTtsUsedModel || this.ttsModel,
      llmCacheHitPct: cacheHitPct,
    };
  }

  recordLocalSavedCall() {
    this.usageStats.localSavedCalls += 1;
  }

  getCatalog() {
    return loadCatalog(this.catalogPath);
  }

  isConfigured() {
    return Boolean(this.aiText && this.aiTts);
  }

  /**
   * Process a viewer comment using Gemini Interactions API + Function Calling.
   */
  async generateHostReply({
    viewerName,
    spokenName = '',
    isReturningVisitor = false,
    visitCount = 1,
    mentionCount = 1,
    comment,
    currentThemeId,
    activeChoices = null,
    recentHistory = [],
  }) {
    const catalog = this.getCatalog();
    const callName = spokenName || formatSpokenViewerName(viewerName, mentionCount);

    const faqCards = this.faqMdPath ? loadFaqCards(this.faqMdPath) : [];

    if (!this.isConfigured()) {
      const offline = this.#mockOfflineReply({
        viewerName,
        spokenName: callName,
        isReturningVisitor,
        visitCount,
        mentionCount,
        comment,
        catalog,
        currentThemeId,
        activeChoices,
        recentHistory,
        faqCards,
      });
      return {
        ...offline,
        replyText: sanitizeReplyForTikTokLive(offline.replyText, {
          sellingChannel: this.sellingChannel,
          safeMode: this.safeMode,
        }),
      };
    }

    const systemInstruction = this.#getStaticSystemInstruction(catalog, faqCards);
    const prompt = buildDynamicTurnPrompt({
      viewerName,
      callName,
      isReturningVisitor,
      visitCount,
      currentThemeId,
      activeChoices,
      recentHistory,
      comment,
    });
    const textGenerationConfig = {
      thinking_level: /flash-lite/i.test(this.textModel) ? 'minimal' : 'low',
      max_output_tokens: 180,
    };
    const actions = [];

    let interaction;
    try {
      this.usageStats.llmCalls += 1;
      this.usageStats.llmRoundTrips += 1;
      interaction = await this.aiText.interactions.create({
        model: this.textModel,
        input: prompt,
        system_instruction: systemInstruction,
        tools: HOST_TOOLS,
        generation_config: textGenerationConfig,
      }, { maxRetries: 0, timeout: 12000 });
      this.#recordLlmUsage(interaction.usage);

      // Handle up to 3 rounds of tool calls
      for (let round = 0; round < 3; round++) {
        const steps = interaction.steps || [];
        const toolCalls = steps.filter((s) => s.type === 'function_call');
        if (toolCalls.length === 0) break;

        const toolResults = [];
        for (const call of toolCalls) {
          const args = call.arguments || {};
          if (call.name === 'show_demo') {
            const theme = catalog.find((t) => t.id === args.theme_id) || catalog[0];
            actions.push({
              type: 'show_demo',
              theme,
              highlight_note: args.highlight_note || theme.category,
            });
            toolResults.push({
              type: 'function_result',
              name: call.name,
              call_id: call.id,
              result: JSON.stringify({
                ok: true,
                displayed_theme: theme.name,
                promo_price: theme.promo_price,
              }),
            });
          } else if (call.name === 'control_demo') {
            actions.push({
              type: 'control_demo',
              action: args.action,
              section: args.section || null,
            });
            toolResults.push({
              type: 'function_result',
              name: call.name,
              call_id: call.id,
              result: JSON.stringify({
                ok: true,
                action_executed: args.action,
                section: args.section || null,
              }),
            });
          } else if (call.name === 'show_theme_choices') {
            const ids = Array.isArray(args.theme_ids) ? args.theme_ids : [];
            const themes = ids
              .map((id) => catalog.find((t) => t.id === id))
              .filter(Boolean)
              .slice(0, 12);
            if (themes.length > 0) {
              actions.push({
                type: 'show_theme_choices',
                title: String(args.title || 'Pilihan Tema').trim(),
                familySummary: String(args.family_summary || '').trim(),
                themes,
              });
            }
            toolResults.push({
              type: 'function_result',
              name: call.name,
              call_id: call.id,
              result: JSON.stringify({
                ok: themes.length > 0,
                displayed_count: themes.length,
                title: args.title || 'Pilihan Tema',
              }),
            });
          } else if (call.name === 'show_info_card') {
            const card = faqCards.find((c) => c.id === args.card_id) || faqCards[0];
            if (card) {
              actions.push({ type: 'show_info_card', card });
            }
            toolResults.push({
              type: 'function_result',
              name: call.name,
              call_id: call.id,
              result: JSON.stringify({ ok: Boolean(card), displayed_card: card?.title || null }),
            });
          }
        }

        this.usageStats.llmRoundTrips += 1;
        interaction = await this.aiText.interactions.create({
          model: this.textModel,
          previous_interaction_id: interaction.id,
          input: toolResults,
          tools: HOST_TOOLS,
          generation_config: textGenerationConfig,
        }, { maxRetries: 0, timeout: 12000 });
        this.#recordLlmUsage(interaction.usage);
      }
    } catch (err) {
      const offline = this.#mockOfflineReply({
        viewerName,
        spokenName: callName,
        isReturningVisitor,
        visitCount,
        mentionCount,
        comment,
        catalog,
        currentThemeId,
        activeChoices,
        recentHistory,
        faqCards,
      });
      return {
        ...offline,
        mode: isQuotaOrRateLimitError(err) ? 'local-quota-fallback' : 'local-error-fallback',
        quotaExceeded: isQuotaOrRateLimitError(err),
        fallbackReason: err?.message || 'Gemini error',
        replyText: sanitizeReplyForTikTokLive(offline.replyText, {
          sellingChannel: this.sellingChannel,
          safeMode: this.safeMode,
        }),
      };
    }

    const rawReplyText = (interaction.output_text || '').trim() ||
      `Halo Kak ${callName}, ini dia demo undangan digitalnya ya kak. ${this.orderCta}`;
    const replyText = sanitizeReplyForTikTokLive(rawReplyText, {
      sellingChannel: this.sellingChannel,
      safeMode: this.safeMode,
    });

    const safeActions = this.sellingChannel === 'tiktok_shop'
      ? actions.filter((a) => !(a.type === 'show_info_card' && a.card?.id === 'kontak-bio'))
      : actions;

    return {
      mode: 'gemini',
      replyText,
      actions: safeActions,
    };
  }

  getTtsCandidates() {
    const knownFallbacks = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
    const all = [this.ttsModel, ...knownFallbacks.filter((m) => m !== this.ttsModel)];
    const now = Date.now();
    const ready = all.filter((m) => (this.ttsCooldownUntil.get(m) || 0) <= now);
    return ready.length > 0 ? ready : all;
  }

  hasAvailableTtsQuota() {
    const knownFallbacks = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
    const all = [this.ttsModel, ...knownFallbacks.filter((m) => m !== this.ttsModel)];
    const now = Date.now();
    return all.some((m) => (this.ttsCooldownUntil.get(m) || 0) <= now);
  }

  /**
   * Generate spoken audio using Gemini TTS (with automatic fallback model on 429 rate limit) and write to WAV file.
   */
  async synthesizeSpeechToFile(text, filePath, { style } = {}) {
    if (!this.isConfigured()) {
      throw new Error('GEMINI_API_KEY belum terpasang.');
    }

    const candidates = this.getTtsCandidates();
    let lastErr = null;

    for (const modelName of candidates) {
      try {
        const interaction = await this.aiTts.interactions.create({
          model: modelName,
          input: [
            {
              type: 'user_input',
              content: [
                {
                  type: 'text',
                  text,
                  annotations: [
                    {
                      type: 'speech_metadata',
                      style: style || 'friendly, energetic, warm Indonesian female live stream host',
                    },
                  ],
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [{ voice: this.ttsVoice }],
          },
        }, { maxRetries: 0, timeout: 15000 });

        const audioData = interaction.output_audio?.data;
        if (!audioData) {
          throw new Error('Gemini TTS tidak mengembalikan data audio.');
        }

        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        const wavBuf = Buffer.from(audioData, 'base64');
        fs.writeFileSync(filePath, wavBuf);
        this.lastTtsUsedModel = modelName;
        this.lastTtsQuotaError = '';
        this.usageStats.ttsCalls += 1;
        this.usageStats.ttsTextChars += String(text || '').length;
        // 24kHz 16-bit mono WAV = ~48000 bytes/sec
        this.usageStats.ttsAudioSecondsEst += Math.max(1.5, Math.max(0, wavBuf.length - 44) / 48000);
        this.#recalculateEstimatedCost();

        return {
          filePath,
          mimeType: interaction.output_audio?.mime_type || 'audio/wav',
          model: modelName,
        };
      } catch (err) {
        lastErr = err;
        if (isQuotaOrRateLimitError(err)) {
          // Put exhausted model into 15-minute cooldown and try fallback TTS model
          this.ttsCooldownUntil.set(modelName, Date.now() + 15 * 60 * 1000);
          err.isQuota = true;
          this.lastTtsQuotaError = err.message || '429 Rate limit exceeded';
          continue;
        }
        throw err;
      }
    }

    if (lastErr) {
      lastErr.isQuota = isQuotaOrRateLimitError(lastErr);
      throw lastErr;
    }
    throw new Error('Semua model TTS Gemini gagal.');
  }

  /**
   * Generate spoken audio using Gemini TTS with disk reply cache to avoid re-synthesizing identical texts.
   */
  async synthesizeSpeech(text) {
    if (!this.isConfigured()) {
      return { audioUrl: null, fallback: 'none' };
    }

    const cleanKeyText = String(text || '').replace(/\s+/g, ' ').trim();
    if (!cleanKeyText) {
      return { audioUrl: null, fallback: 'none' };
    }

    const cacheHash = crypto
      .createHash('sha1')
      .update(`${this.ttsModel}|${this.ttsVoice}|${cleanKeyText.toLowerCase()}`)
      .digest('hex')
      .slice(0, 16);
    const cacheFilename = `cache-${cacheHash}.wav`;
    const cacheFilePath = path.join(this.audioCacheDir, cacheFilename);

    try {
      if (fs.existsSync(cacheFilePath) && fs.statSync(cacheFilePath).size > 1024) {
        const now = new Date();
        fs.utimesSync(cacheFilePath, now, now);
        this.usageStats.ttsCacheHits += 1;
        return {
          audioUrl: `/audio/cache/${cacheFilename}`,
          filePath: cacheFilePath,
          mimeType: 'audio/wav',
          model: this.lastTtsUsedModel || this.ttsModel,
          cacheHit: true,
        };
      }
    } catch {
      // Ignore cache read error and regenerate
    }

    const result = await this.synthesizeSpeechToFile(cleanKeyText, cacheFilePath);
    this.#cleanupOldCacheFiles(120);

    return {
      audioUrl: `/audio/cache/${cacheFilename}`,
      filePath: cacheFilePath,
      mimeType: result.mimeType,
      model: result.model,
      cacheHit: false,
    };
  }

  #cleanupOldCacheFiles(keepCount) {
    try {
      const files = fs
        .readdirSync(this.audioCacheDir)
        .filter((f) => f.startsWith('cache-') && f.endsWith('.wav'))
        .map((f) => ({
          name: f,
          time: fs.statSync(path.join(this.audioCacheDir, f)).mtimeMs,
        }))
        .sort((a, b) => b.time - a.time);

      for (const old of files.slice(keepCount)) {
        fs.unlinkSync(path.join(this.audioCacheDir, old.name));
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  #cleanupOldAudioFiles(keepCount) {
    try {
      const files = fs
        .readdirSync(this.audioDir)
        .filter((f) => f.startsWith('tts-') && f.endsWith('.wav'))
        .map((f) => ({
          name: f,
          time: fs.statSync(path.join(this.audioDir, f)).mtimeMs,
        }))
        .sort((a, b) => b.time - a.time);

      for (const old of files.slice(keepCount)) {
        fs.unlinkSync(path.join(this.audioDir, old.name));
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  /**
   * High-confidence local fast-path for TOKEN_SAVER_MODE: resolves standard theme requests,
   * demo controls, and FAQ replies with 0 LLM tokens while still escalating nuanced queries to Gemini.
   */
  tryLocalFastReply({
    viewerName,
    spokenName = '',
    isReturningVisitor = false,
    visitCount = 1,
    mentionCount = 1,
    comment,
    currentThemeId,
    activeChoices = null,
    recentHistory = [],
  }) {
    const raw = String(comment || '').trim();
    if (!raw || raw.length > 95) return null;

    // Eskalasi pertanyaan konsultatif / nuansa percakapan terbuka ke Gemini LLM agar jawabannya lebih natural
    if (/\b(cocoknya|sarannya|mending|kira-?kira|kalau misalnya|menurut kakak|bingung|galau|tapi)\b/i.test(raw)) {
      return null;
    }

    const catalog = this.getCatalog();
    const faqCards = this.faqMdPath ? loadFaqCards(this.faqMdPath) : [];
    const callName = spokenName || formatSpokenViewerName(viewerName, mentionCount);
    const sensitive = classifySensitiveComment(raw);

    const local = this.#mockOfflineReply({
      viewerName,
      spokenName: callName,
      isReturningVisitor,
      visitCount,
      mentionCount,
      comment: raw,
      catalog,
      currentThemeId,
      activeChoices,
      recentHistory,
      faqCards,
    });

    const actions = Array.isArray(local?.actions) ? local.actions : [];
    const safeActions = this.sellingChannel === 'tiktok_shop'
      ? actions.filter((a) => !(a.type === 'show_info_card' && a.card?.id === 'kontak-bio'))
      : actions;

    const hasActionIntent = safeActions.some((a) =>
      ['show_demo', 'show_theme_choices', 'control_demo', 'show_info_card', 'show_info_cards'].includes(a.type),
    );
    const isSafetyHandled = sensitive.isProfanity || sensitive.isDisallowedEvent;

    if (!isSafetyHandled && !hasActionIntent) {
      return null;
    }

    // Determine if a pre-recorded 0-token WAV clip can cover this cleanly
    let zeroTokenClipId = null;
    const choiceAction = safeActions.find((a) => a.type === 'show_theme_choices');
    const cardActions = safeActions.filter((a) => a.type === 'show_info_card' || a.type === 'show_info_cards');
    const hasDemoOrCtrl = safeActions.some((a) => a.type === 'show_demo' || a.type === 'control_demo');

    if (choiceAction && !hasDemoOrCtrl && cardActions.length === 0 && Array.isArray(choiceAction.themes) && choiceAction.themes.length > 0) {
      const cats = new Set(choiceAction.themes.map((t) => t.category).filter(Boolean));
      if (cats.size === 1) {
        const onlyCat = [...cats][0];
        if (SPILL_CLIP_BY_CATEGORY[onlyCat]) {
          zeroTokenClipId = SPILL_CLIP_BY_CATEGORY[onlyCat];
        }
      }
    } else if (!choiceAction && !hasDemoOrCtrl && cardActions.length === 1 && cardActions[0].type === 'show_info_card') {
      const cId = cardActions[0].card?.id;
      if (cId && FAQ_CLIP_BY_CARD_ID_LOCAL[cId] && !/\b(dan|sama|plus|terus)\b/i.test(raw)) {
        zeroTokenClipId = FAQ_CLIP_BY_CARD_ID_LOCAL[cId];
      }
    }

    this.recordLocalSavedCall();
    return {
      mode: 'local-fast-hemat',
      replyText: sanitizeReplyForTikTokLive(local.replyText, {
        sellingChannel: this.sellingChannel,
        safeMode: this.safeMode,
      }),
      actions: safeActions,
      zeroTokenClipId,
    };
  }

  /**
   * Match viewer comment to catalog themes, demo sections, and FAQ cards locally (0 LLM tokens).
   */
  matchLocalActions({
    viewerName = 'Penonton',
    comment = '',
    currentThemeId = '',
    activeChoices = null,
    recentHistory = [],
  } = {}) {
    const catalog = this.getCatalog();
    const faqCards = this.faqMdPath ? loadFaqCards(this.faqMdPath) : [];
    const result = this.#mockOfflineReply({
      viewerName,
      spokenName: viewerName,
      isReturningVisitor: false,
      visitCount: 1,
      mentionCount: 1,
      comment,
      catalog,
      currentThemeId,
      activeChoices,
      recentHistory,
      faqCards,
    });
    return Array.isArray(result?.actions) ? result.actions : [];
  }

  /**
   * Local fallback when GEMINI_API_KEY is not set yet so UI & 3D stage can still be previewed.
   */
  #mockOfflineReply({
    viewerName,
    spokenName = '',
    isReturningVisitor = false,
    visitCount = 1,
    mentionCount = 1,
    comment,
    catalog,
    currentThemeId,
    activeChoices = null,
    recentHistory = [],
    faqCards = [],
  }) {
    const callName = spokenName || formatSpokenViewerName(viewerName, mentionCount);
    viewerName = callName;
    const sensitive = classifySensitiveComment(comment);

    // 0. Tangani komentar sensitif / toxic / acara terlarang lebih dulu dengan aman
    if (sensitive.isProfanity) {
      return {
        mode: 'mock-no-api-key',
        replyText: `Terima kasih sudah mampir ya kak ${callName}, kalau mau lihat demo tema atau tanya fitur undangan tinggal tulis di komentar.`,
        actions: [],
      };
    }

    if (sensitive.isDisallowedEvent) {
      return {
        mode: 'mock-no-api-key',
        replyText: `Mohon maaf kak ${callName}, layanan kami khusus untuk acara resmi seperti pernikahan, lamaran, aqiqah, khitan, wisuda, ulang tahun, dan pembukaan bisnis.`,
        actions: [],
      };
    }

    const q = normalizeCommentText(comment);
    const hasWord = (phrase) => hasKeywordMatch(q, phrase);
    const hasAny = (phrases) => phrases.some((p) => hasWord(p));
    const parsePriceNum = (priceStr) => {
      const digits = String(priceStr || '').replace(/[^\d]/g, '');
      return digits ? Number(digits) : 999999;
    };

    const pick = (ids, fallbackFilter) => {
      for (const id of ids) {
        const found = catalog.find((t) => t.id === id);
        if (found) return found;
      }
      return fallbackFilter ? catalog.find(fallbackFilter) : null;
    };
    const pickAll = (ids, filterFn) => {
      const seen = new Set();
      const out = [];
      for (const id of ids || []) {
        const found = catalog.find((t) => t.id === id);
        if (found && !seen.has(found.id)) {
          seen.add(found.id);
          out.push(found);
        }
      }
      if (filterFn) {
        for (const t of catalog) {
          if (filterFn(t) && !seen.has(t.id)) {
            seen.add(t.id);
            out.push(t);
          }
        }
      }
      return out.slice(0, 12);
    };

    const currentTheme = catalog.find((t) => t.id === currentThemeId) || catalog[0];

    // 1. Deteksi bagian tertentu (couple, event, gallery, rsvp, gift, story)
    let requestedSection = null;
    let sectionLabel = '';
    if (hasAny(['mempelai', 'pengantin', 'pasangan']) && !hasAny(['nama mempelai', 'custom link'])) {
      requestedSection = 'couple';
      sectionLabel = 'Mempelai';
    } else if (hasAny(['acara', 'akad', 'resepsi', 'jadwal']) && !hasAny(['selain nikah', 'acara apa', 'acara lain', 'ditunda', 'tunda', 'reschedule', 'diubah', 'ganti tanggal', 'beda hari', 'ngunduh mantu', 'bulan depan', 'masih lama', 'minggu depan', 'tahun depan', 'kapan mulai', 'mulai aktif', 'lamaran', 'ulang tahun', 'aqiqah', 'khitan', 'wisuda', 'grand opening', 'cafe', 'bisnis'])) {
      requestedSection = 'event';
      sectionLabel = 'Detail Acara';
    } else if (hasAny(['galeri', 'gallery']) || (hasWord('foto') && !hasAny(['tanpa foto', 'no foto', 'tidak pakai foto', 'maksimal foto', 'berapa foto', 'jumlah foto', 'batas foto', 'ganti foto', 'edit foto', 'hapus foto', 'muat foto']))) {
      requestedSection = 'gallery';
      sectionLabel = 'Galeri Foto';
    } else if ((hasAny(['rsvp', 'ucapan']) && !hasAny(['hapus', 'dihapus', 'moderasi', 'filter', 'jelek', 'kasar'])) || hasWord('bagian tamu')) {
      requestedSection = 'rsvp';
      sectionLabel = 'Ucapan & RSVP';
    } else if (hasAny(['amplop', 'hadiah', 'kado', 'rekening']) && hasAny(['lihat', 'bagian', 'tampil', 'sepil', 'buka'])) {
      requestedSection = 'gift';
      sectionLabel = 'Amplop Digital';
    } else if (hasWord('kisah') || (hasWord('story') && !hasAny(['ig story', 'story canvas']))) {
      requestedSection = 'story';
      sectionLabel = 'Kisah Cinta';
    }

    // 2. Deteksi pertanyaan khusus keluarga tema, follow-up percakapan, & konteks histori
    const lastTurn = Array.isArray(recentHistory) && recentHistory.length > 0
      ? recentHistory[recentHistory.length - 1]
      : null;
    const sameViewerLastTurn = Array.isArray(recentHistory)
      ? [...recentHistory].reverse().find((h) => String(h.viewerName || '').toLowerCase() === String(viewerName || '').toLowerCase()) || lastTurn
      : null;
    const asksFamily = hasAny(['keluarga', 'kategori', 'jenis tema', 'tipe tema', 'masuk mana']);
    const asksCurrentThemeRef = hasAny(['ini', 'yang tampil', 'sekarang', 'aktif', 'tema ini', 'yang barusan', 'yang tadi']);
    const isShortFollowUpPrice =
      Boolean(sameViewerLastTurn) && (
        /^(harganya|berapa|harganya berapa|berapa harganya|berapa ya|kalau itu|yg itu|yang itu)\??$/.test(q) ||
        (q.split(/\s+/).length <= 4 && hasAny(['yang itu', 'kalau itu', 'yang tadi']) && hasAny(['harga', 'berapa', 'biaya', 'tarif']))
      );
    const asksCurrentThemeFamily = asksFamily && asksCurrentThemeRef;
    const asksCurrentThemePrice =
      (asksCurrentThemeRef || isShortFollowUpPrice) &&
      hasAny(['harga', 'berapa', 'biaya', 'tarif', 'paket', 'murah']) &&
      !hasAny(['paket apa', 'bedanya paket', 'semua paket', 'silver', 'gold', 'platinum']);
    const asksBestSeller = hasAny([
      'rekomendasi', 'best seller', 'paling laris', 'favorit', 'paling rame', 'saran tema', 'bagusnya apa', 'paling bagus', 'yang rame',
    ]);
    const asksNextTheme =
      /^(berikutnya|lanjut|sepil lagi|tema berikutnya|ganti lagi|yang lain dong)(\s+kak)?$/.test(q);

    // 3. Cek apakah user memilih / menanyakan opsi dari daftar pilihan yang SEDANG TAMPIL di layar HP
    let matchedSingle = null;
    let matchedGroup = null;
    let customThemeNote = '';

    const activeList = activeChoices && Array.isArray(activeChoices.themes) ? activeChoices.themes : [];
    if (activeList.length > 1) {
      const asksCheapestInChoices = hasAny(['paling murah', 'termurah', 'yang murah', 'hemat']);
      const asksBestInChoices = hasAny(['yang 3d', 'yang interaktif', 'yang mewah', 'paling bagus', 'paling mahal', 'platinum']);
      const ordinalMatch = q.match(/\b(nomor|no|urutan|pilih)?\s*([1-9])\b/) ||
        (hasWord('pertama') ? [null, null, '1'] : hasWord('kedua') ? [null, null, '2'] : hasWord('ketiga') ? [null, null, '3'] : null);
      const asksDiffChoices = hasAny(['bedanya', 'perbedaannya', 'beda masing']);

      // Cek apakah nama tema di activeList disebut langsung
      const directPick = activeList.find((t) => q.includes(t.name.toLowerCase()) || q.includes(t.id.toLowerCase()));

      if (directPick) {
        matchedSingle = directPick;
      } else if (asksCheapestInChoices && !hasAny(['paket', 'silver'])) {
        const sorted = [...activeList].sort((a, b) => parsePriceNum(a.promo_price) - parsePriceNum(b.promo_price));
        matchedSingle = sorted[0];
        customThemeNote = `Dari pilihan ${activeChoices.title}, yang paling terjangkau itu ${matchedSingle.name} (keluarga ${matchedSingle.category}) seharga ${matchedSingle.promo_price} kak ${viewerName}.`;
      } else if (asksBestInChoices) {
        const sorted = [...activeList].sort((a, b) => parsePriceNum(b.promo_price) - parsePriceNum(a.promo_price));
        matchedSingle = sorted[0];
        customThemeNote = `Dari pilihan ${activeChoices.title}, versi paling interaktifnya ${matchedSingle.name} (keluarga ${matchedSingle.category}) harga ${matchedSingle.promo_price} kak ${viewerName}.`;
      } else if (ordinalMatch && !hasAny(['harga', 'berapa', 'hari', 'tamu'])) {
        const idx = Number(ordinalMatch[2]) - 1;
        if (activeList[idx]) {
          matchedSingle = activeList[idx];
        }
      } else if (asksDiffChoices && !hasAny(['silver', 'gold', 'platinum'])) {
        const tiers = [...new Set(activeList.map((t) => `${t.category} (${t.promo_price})`))].join(', ');
        customThemeNote = `Bedanya ada pada gaya dan paketnya kak ${viewerName}: ${tiers}. Silakan klik salah satu di layar HP untuk lihat demonya.`;
        matchedGroup = activeChoices;
      }
    }

    const formatChoiceNames = (list) => {
      const sample = (list || []).slice(0, 4).map((t, i) => `nomor ${i + 1} ${t.name}`);
      if (sample.length === 0) return '';
      const suffix = list.length > 4 ? ` dan ${list.length - 4} tema lainnya` : '';
      return `${sample.join(', ')}${suffix}`;
    };

    // 4. Cari kecocokan tema spesifik vs grup/keluarga tema jika belum tertangani follow-up
    const asksFamilyComparison =
      hasAny(['bedanya', 'beda', 'dibanding', 'lebih bagus mana', 'mending']) &&
      [
        hasAny(['diorama', '3d']),
        hasAny(['room', 'kamar']),
        hasAny(['story canvas', 'canvas']),
        hasWord('ig story'),
        hasAny(['lux', 'minimalis']),
        hasWord('royal'),
        hasAny(['social', 'sosmed']),
        hasAny(['adat', 'traditional']),
      ].filter(Boolean).length >= 2;

    const asksHeavy3d =
      hasAny(['3d', 'diorama', 'room', 'canvas']) &&
      hasAny(['berat', 'lemot', 'lag', 'patah', 'kentang', 'ram', 'kuat']);

    if (!matchedSingle && !matchedGroup && !asksFamilyComparison && !asksHeavy3d) {
      if (asksCurrentThemeFamily && currentTheme) {
        const famInfo = THEME_FAMILIES[currentTheme.category] || { summary: 'tema pilihan Siapp.in' };
        const siblings = pickAll([currentTheme.id], (t) => t.category === currentTheme.category);
        matchedGroup = {
          title: `Keluarga ${currentTheme.category}`,
          familySummary: `${currentTheme.name} masuk keluarga ${currentTheme.category}: ${famInfo.summary}.`,
          familyExplain: `Tema ${currentTheme.name} masuk keluarga ${currentTheme.category} (${famInfo.summary}) kak ${viewerName}. Di layar HP ada ${formatChoiceNames(siblings)}, mau lihat nomor berapa?`,
          themes: siblings,
        };
      } else if (hasWord('wayang')) {
        matchedSingle = pick(['wayang']);
      } else if (hasAny(['gold clasic', 'jawa emas', 'klasik jawa'])) {
        matchedSingle = pick(['adat-jawa-emas']);
      } else if (hasAny(['joglo', 'pendopo'])) {
        matchedSingle = pick(['pendopo-jawa']);
      } else if (hasAny(['room jawa', 'room jogja', 'jogja'])) {
        matchedSingle = pick(['room-jogja']);
      } else if (hasAny(['roblox', 'bloxtown'])) {
        matchedSingle = pick(['cozy-roblox']);
      } else if (hasAny(['serambi', 'masjid'])) {
        matchedSingle = pick(['serambi-masjid']);
      } else if (hasWord('mihrab')) {
        matchedSingle = pick(['story-mihrab']);
      } else if (hasWord('makkah')) {
        matchedSingle = pick(['canvas-makkah']);
      } else if (hasAny(['netflix', 'wedflix'])) {
        matchedSingle = pick(['netflix']);
      } else if (hasWord('spotify')) {
        matchedSingle = pick(['spotify']);
      } else if (hasWord('jawa')) {
        const list = pickAll(['adat-jawa', 'adat-jawa-emas', 'wayang', 'pendopo-jawa', 'room-jogja']);
        matchedGroup = {
          title: 'Pilihan Tema Jawa',
          familySummary: 'Koleksi adat Jawa klasik hingga ruangan & pendopo 3D interaktif.',
          familyExplain: `Untuk tema Jawa ada ${list.length} pilihan di layar HP kak ${viewerName}: ${formatChoiceNames(list)}. Mau dibukain nomor berapa?`,
          themes: list,
        };
      } else if (hasWord('sunda')) {
        const list = pickAll(['adat-sunda', 'room-sunda']);
        matchedGroup = {
          title: 'Pilihan Tema Sunda',
          familySummary: 'Nuansa adat Sunda tradisional hingga ruangan 3D interaktif.',
          familyExplain: `Tema Sunda ada ${formatChoiceNames(list)} kak ${viewerName}. Mau lihat nomor 1 atau 2 nih?`,
          themes: list,
        };
      } else if (hasWord('bali')) {
        const list = pickAll(['adat-bali', 'room-bali']);
        matchedGroup = {
          title: 'Pilihan Tema Bali',
          familySummary: 'Nuansa adat Bali klasik hingga ruangan 3D interaktif.',
          familyExplain: `Tema Bali ada ${formatChoiceNames(list)} kak ${viewerName}. Mau dibukain nomor yang mana?`,
          themes: list,
        };
      } else if (hasAny(['minang', 'padang'])) {
        const list = pickAll(['adat-minang', 'room-minang']);
        matchedGroup = {
          title: 'Pilihan Tema Minang',
          familySummary: 'Nuansa rumah gadang Minang tradisional & ruangan 3D.',
          familyExplain: `Tema Minang ada ${formatChoiceNames(list)} kak ${viewerName}. Mau sepil nomor 1 atau 2?`,
          themes: list,
        };
      } else if (hasAny(['chinese', 'imlek', 'shuang'])) {
        const list = pickAll(['chinese', 'room-chinese']);
        matchedGroup = {
          title: 'Pilihan Tema Chinese',
          familySummary: 'Nuansa elegan Shuang Xi tradisional & ruangan 3D interaktif.',
          familyExplain: `Tema Chinese ada ${formatChoiceNames(list)} kak ${viewerName}. Mau lihat nomor 1 atau 2?`,
          themes: list,
        };
      } else if (hasAny(['batak', 'betawi'])) {
        matchedSingle = pick(hasWord('batak') ? ['adat-batak'] : ['adat-betawi']);
      } else if (hasAny(['islam', 'islami', 'syari', 'muslim'])) {
        const list = pickAll(['serambi-masjid', 'story-mihrab', 'canvas-makkah']);
        matchedGroup = {
          title: 'Pilihan Tema Islami',
          familySummary: 'Nuansa Islami dari Diorama Masjid, IG Story & Story Canvas; bisa Mode Tanpa Foto.',
          familyExplain: `Untuk tema Islami ada ${formatChoiceNames(list)} kak ${viewerName}, dan semua bisa Mode Tanpa Foto. Mau dibukain nomor berapa?`,
          themes: list,
        };
      } else if (hasWord('ig story') || (hasWord('story') && !hasWord('canvas') && !requestedSection)) {
        const famInfo = THEME_FAMILIES['IG Story'];
        const list = pickAll([], (t) => t.category === 'IG Story');
        matchedGroup = {
          title: 'Keluarga IG Story',
          familySummary: `${famInfo.summary}.`,
          familyExplain: `Keluarga IG Story tampilannya ${famInfo.summary} kak ${viewerName}. Di layar HP ada ${formatChoiceNames(list)}, mau lihat nomor berapa?`,
          themes: list,
        };
      } else if (hasAny(['diorama', '3d'])) {
        const famInfo = THEME_FAMILIES['Diorama 3D'];
        const list = pickAll(['cozy-roblox', 'serambi-masjid', 'pendopo-jawa'], (t) => t.category === 'Diorama 3D');
        matchedGroup = {
          title: 'Keluarga Diorama 3D',
          familySummary: `${famInfo.summary}.`,
          familyExplain: `Untuk Diorama 3D itu ${famInfo.summary} kak ${viewerName}. Di layar HP tampil ${formatChoiceNames(list)}, mau dibukain yang mana?`,
          themes: list,
        };
      } else if (hasAny(['room', 'kamar'])) {
        const famInfo = THEME_FAMILIES['Interactive Room'];
        const list = pickAll([], (t) => t.category === 'Interactive Room');
        matchedGroup = {
          title: 'Keluarga Interactive Room',
          familySummary: `${famInfo.summary}.`,
          familyExplain: `Keluarga Interactive Room menghadirkan ${famInfo.summary} kak ${viewerName}. Ada ${formatChoiceNames(list)}, pilih nomor berapa nih?`,
          themes: list,
        };
      } else if (hasAny(['story canvas', 'mental canvas', 'canvas'])) {
        const famInfo = THEME_FAMILIES['Story Canvas'];
        const list = pickAll([], (t) => t.category === 'Story Canvas');
        matchedGroup = {
          title: 'Keluarga Story Canvas',
          familySummary: `${famInfo.summary}.`,
          familyExplain: `Keluarga Story Canvas itu ${famInfo.summary} kak ${viewerName}. Di layar ada ${formatChoiceNames(list)}, mau lihat yang mana?`,
          themes: list,
        };
      } else if (hasAny(['adat', 'traditional', 'nusantara'])) {
        const famInfo = THEME_FAMILIES['Traditional'];
        const list = pickAll([], (t) => t.category === 'Traditional');
        matchedGroup = {
          title: 'Tema Adat & Budaya',
          familySummary: 'Berbagai tema adat Nusantara seperti Wayang, Jawa, Sunda, Bali & Minang.',
          familyExplain: `Untuk tema adat ada dari keluarga Traditional kak ${viewerName}: ${formatChoiceNames(list)}. Mau dibukain nomor berapa nih?`,
          themes: list,
        };
      } else if (hasWord('royal')) {
        const famInfo = THEME_FAMILIES['Royal Classic'];
        const list = pickAll([], (t) => t.category === 'Royal Classic');
        matchedGroup = {
          title: 'Keluarga Royal Classic',
          familySummary: `${famInfo.summary}.`,
          familyExplain: `Keluarga Royal Classic punya ${famInfo.summary} kak ${viewerName}. Di layar ada ${formatChoiceNames(list)}, mau cek nomor berapa?`,
          themes: list,
        };
      } else if (hasAny(['lux', 'minimalis', 'simpel', 'polos']) && !hasAny(['lamaran', 'wisuda', 'ulang tahun', 'aqiqah', 'khitan', 'grand opening', 'cafe', 'bisnis'])) {
        const famInfo = THEME_FAMILIES['Lux Series'];
        const list = pickAll([], (t) => t.category === 'Lux Series');
        matchedGroup = {
          title: 'Keluarga Lux Series',
          familySummary: `${famInfo.summary}.`,
          familyExplain: `Keluarga Lux Series itu ${famInfo.summary} kak ${viewerName}. Di layar tampil ${formatChoiceNames(list)}, mau lihat warna nomor berapa?`,
          themes: list,
        };
      } else if (hasAny(['social', 'sosmed']) || (hasWord('aplikasi') && !hasAny(['download', 'install', 'perlu aplikasi', 'pakai aplikasi', 'butuh aplikasi']))) {
        const famInfo = THEME_FAMILIES['Social & Platform'];
        const list = pickAll([], (t) => t.category === 'Social & Platform');
        matchedGroup = {
          title: 'Keluarga Social & Platform',
          familySummary: `${famInfo.summary}.`,
          familyExplain: `Keluarga Social & Platform ada ${formatChoiceNames(list)} kak ${viewerName}. Mau dibukain nomor yang mana?`,
          themes: list,
        };
      } else if (hasAny(['sketch', 'sketsa'])) {
        const famInfo = THEME_FAMILIES['Sketch Journey'];
        const list = pickAll([], (t) => t.category === 'Sketch Journey');
        matchedGroup = {
          title: 'Keluarga Sketch Journey',
          familySummary: `${famInfo.summary}.`,
          familyExplain: `Keluarga Sketch Journey punya ${formatChoiceNames(list)} kak ${viewerName}. Mau lihat nomor berapa?`,
          themes: list,
        };
      } else if (hasAny(['vintage', 'retro', 'koran', 'polaroid'])) {
        const famInfo = THEME_FAMILIES['Vintage & Retro'];
        const list = pickAll([], (t) => t.category === 'Vintage & Retro');
        matchedGroup = {
          title: 'Keluarga Vintage & Retro',
          familySummary: `${famInfo.summary}.`,
          familyExplain: `Keluarga Vintage & Retro ada ${formatChoiceNames(list)} kak ${viewerName}. Pilih nomor berapa nih?`,
          themes: list,
        };
      } else if (hasAny(['playful', 'kartun', 'lucu'])) {
        const famInfo = THEME_FAMILIES['Playful'];
        const list = pickAll([], (t) => t.category === 'Playful');
        matchedGroup = {
          title: 'Keluarga Playful',
          familySummary: `${famInfo.summary}.`,
          familyExplain: `Keluarga Playful ada ${formatChoiceNames(list)} kak ${viewerName}. Mau dibukain nomor berapa?`,
          themes: list,
        };
      } else if (hasAny(['game', 'bola', 'sport', 'madrid', 'chelsea', 'manchester', 'mobile legend'])) {
        const famInfo = THEME_FAMILIES['Game & Sport'];
        const list = pickAll([], (t) => t.category === 'Game & Sport');
        matchedGroup = {
          title: 'Keluarga Game & Sport',
          familySummary: `${famInfo.summary}.`,
          familyExplain: `Keluarga Game & Sport ada ${formatChoiceNames(list)} kak ${viewerName}. Mau sepil nomor berapa?`,
          themes: list,
        };
      } else if (hasAny(['warna biru', 'biru', 'navy'])) {
        const list = pickAll(['midnight-navy-lux', 'spesial-02-blue-daisy', 'spesial-03', 'chelsea']);
        matchedGroup = {
          title: 'Tema Nuansa Biru & Navy',
          familySummary: 'Pilihan desain elegan nuansa biru muda hingga midnight navy.',
          familyExplain: `Untuk nuansa biru dan navy ada ${formatChoiceNames(list)} kak ${viewerName}. Mau dibukain nomor berapa?`,
          themes: list,
        };
      } else if (hasAny(['warna hijau', 'hijau', 'sage', 'emerald', 'olive'])) {
        const list = pickAll(['sage-lux', 'emerald-lux', 'spesial-07', 'spesial-05', 'olive-lux', 'sage', 'luxury-03', 'emerald-grace']);
        matchedGroup = {
          title: 'Tema Nuansa Hijau & Sage',
          familySummary: 'Pilihan tema hijau sage minimalis, botanical, sampai emerald mewah.',
          familyExplain: `Nuansa hijau dan sage yang lagi favorit ada ${formatChoiceNames(list)} kak ${viewerName}. Mau lihat nomor berapa nih?`,
          themes: list,
        };
      } else if (hasAny(['warna emas', 'gold', 'coklat', 'terracotta', 'cream'])) {
        const list = pickAll(['adat-jawa-emas', 'spesial-08', 'luxury-04', 'buttercream-lux', 'terracotta', 'spesial-04']);
        matchedGroup = {
          title: 'Tema Nuansa Gold & Hangat',
          familySummary: 'Tampilan hangat elegan nuansa emas, cream, dan terracotta.',
          familyExplain: `Nuansa emas dan cream hangatnya ada ${formatChoiceNames(list)} kak ${viewerName}. Mau sepil nomor berapa?`,
          themes: list,
        };
      } else if (hasAny(['warna hitam', 'hitam', 'gelap', 'dark', 'monochrome'])) {
        const list = pickAll(['nocturne-invitation', 'story-velvet', 'story-vogue', 'instagram', 'midnight-drive', 'luxury-01']);
        matchedGroup = {
          title: 'Tema Dark & Elegan',
          familySummary: 'Tampilan gelap mewah bernuansa velvet, monochrome, dan malam.',
          familyExplain: `Tema bernuansa gelap elegan ada ${formatChoiceNames(list)} kak ${viewerName}. Mau lihat nomor berapa?`,
          themes: list,
        };
      } else if (hasAny(['warna merah', 'marun', 'maroon', 'burgundy', 'ungu', 'lavender', 'pink'])) {
        const list = pickAll(['burgundy-lux', 'maroon-paper', 'cafe-red', 'lavender-lux', 'candy-land']);
        matchedGroup = {
          title: 'Tema Marun, Ungu & Pastel',
          familySummary: 'Pilihan warna berani burgundy-marun hingga pastel lembut lavender.',
          familyExplain: `Ada beberapa pilihan marun dan pastel nih kak ${viewerName}: ${formatChoiceNames(list)}. Mau coba nomor berapa?`,
          themes: list,
        };
      } else if (hasAny(['bunga', 'floral', 'botanical', 'daun'])) {
        const list = pickAll(['spesial-02-blue-daisy', 'botanical', 'story-botanical', 'spesial-07', 'adat-bali']);
        matchedGroup = {
          title: 'Tema Floral & Botanical',
          familySummary: 'Hiasan bunga manis dan daun artistik yang romantis.',
          familyExplain: `Untuk konsep floral dan daun ada ${formatChoiceNames(list)} kak ${viewerName}. Pilih nomor berapa nih?`,
          themes: list,
        };
      } else if (hasAny(['jepang', 'kyoto', 'paris', 'eiffel', 'korea'])) {
        const list = pickAll(['room-japan', 'canvas-kyoto', 'canvas-eiffel']);
        matchedGroup = {
          title: 'Tema Nuansa Wisata & Negara',
          familySummary: 'Visual 3D interaktif nuansa Kyoto Jepang dan Menara Eiffel Paris.',
          familyExplain: `Konsep luar negerinya ada ${formatChoiceNames(list)} kak ${viewerName}. Mau dibukain nomor berapa?`,
          themes: list,
        };
      } else if (hasAny(['lebih murah', 'paling murah', 'termurah', 'tema murah', 'paket hemat']) && !hasAny(['paket apa', 'bedanya'])) {
        const budgetList = pickAll(['ivory-lux', 'sage-lux', 'terracotta', 'adat-jawa', 'spesial-02-blue-daisy', 'luxury-01']);
        matchedGroup = {
          title: 'Tema Hemat Silver (Rp 40rb)',
          familySummary: 'Tema favorit kategori Silver harga promo 40 ribu, tetap mewah & lengkap.',
          familyExplain: `Kalau mau yang paling hemat 40 ribuan ada seri Silver ini kak ${viewerName}: ${formatChoiceNames(budgetList)}. Mau lihat nomor berapa?`,
          themes: budgetList,
        };
      } else if (hasAny(['ulang tahun', 'anak', 'kids', 'kartun ceria']) && hasAny(['tema', 'sepil', 'buat', 'lihat', 'cocok'])) {
        const bdayList = pickAll(['candy-land', 'astronaut', 'fairytale', 'spiderman', 'excavator-crew']);
        matchedGroup = {
          title: 'Tema Ulang Tahun & Anak',
          familySummary: 'Desain ceria dan penuh karakter seru untuk ulang tahun anak hingga remaja.',
          familyExplain: `Untuk ulang tahun atau tema ceria ada ${formatChoiceNames(bdayList)} kak ${viewerName}. Mau dibukain nomor berapa nih?`,
          themes: bdayList,
        };
      } else if (hasAny(['grand opening', 'cafe', 'kopi', 'bisnis', 'toko']) && hasAny(['tema', 'sepil', 'buat', 'lihat', 'cocok'])) {
        const bizList = pickAll(['kopi-kita', 'cafe-red', 'tiktok', 'instagram', 'chatgpt', 'vogue']);
        matchedGroup = {
          title: 'Tema Grand Opening & Bisnis',
          familySummary: 'Nuansa kafe cozy 3D hingga tampilan sosmed modern untuk grand opening atau event usaha.',
          familyExplain: `Buat grand opening cafe atau acara bisnis cocok pakai ${formatChoiceNames(bizList)} kak ${viewerName}. Mau sepil nomor berapa?`,
          themes: bizList,
        };
      } else if (hasAny(['aqiqah', 'khitan']) && hasAny(['tema', 'sepil', 'buat', 'lihat', 'cocok'])) {
        const aqList = pickAll(['serambi-masjid', 'story-mihrab', 'candy-land', 'ivory-lux', 'moroccan']);
        matchedGroup = {
          title: 'Tema Aqiqah & Khitanan',
          familySummary: 'Pilihan nuansa Islami hangat hingga playful ceria untuk buah hati.',
          familyExplain: `Untuk acara aqiqah atau khitan ada ${formatChoiceNames(aqList)} kak ${viewerName}. Mau lihat nomor berapa?`,
          themes: aqList,
        };
      } else if (hasAny(['lamaran', 'wisuda']) && hasAny(['tema', 'sepil', 'buat', 'lihat', 'cocok'])) {
        const lmList = hasWord('wisuda')
          ? pickAll(['vogue', 'story-vogue', 'toko-buku', 'cozy-roblox', 'ivory-lux'])
          : pickAll(['ivory-lux', 'sage-lux', 'pearl-grey-lux', 'buttercream-lux', 'spesial-08', 'story-botanical']);
        matchedGroup = {
          title: hasWord('wisuda') ? 'Tema Wisuda & Kelulusan' : 'Tema Lamaran & Engagement',
          familySummary: hasWord('wisuda') ? 'Konsep editorial modern dan 3D unik untuk momen kelulusan.' : 'Gaya bersih, lembut, dan elegan untuk momen lamaran atau tunangan.',
          familyExplain: `Ini rekomendasi tema yang pas kak ${viewerName}: ${formatChoiceNames(lmList)}. Mau dibukain nomor berapa nih?`,
          themes: lmList,
        };
      } else if (asksNextTheme) {
        const others = catalog.filter((t) => t.id !== currentThemeId);
        const pickOne = others.length > 0 ? others[Math.floor(Math.random() * others.length)] : currentTheme;
        matchedSingle = pickOne;
      } else if (hasAny(['tema lain', 'ganti tema', 'lihat yang lain', 'beda lagi']) && !hasAny(['cara ganti', 'bisa ganti'])) {
        const freshPool = catalog.filter((t) => t.id !== currentThemeId).sort(() => Math.random() - 0.5).slice(0, 6);
        matchedGroup = {
          title: 'Pilihan Tema Lainnya',
          familySummary: 'Koleksi tema lain dari berbagai gaya yang siap langsung dicek.',
          familyExplain: `Ini kubukain variasi tema lain di layar HP kak ${viewerName}: ${formatChoiceNames(freshPool)}. Mau coba nomor berapa nih?`,
          themes: freshPool,
        };
      } else if (asksBestSeller) {
        const bestSellers = pickAll([
          'cozy-roblox', 'pendopo-jawa', 'serambi-masjid', 'adat-jawa-emas',
          'story-vogue', 'netflix', 'spesial-08', 'ivory-lux',
        ]);
        matchedGroup = {
          title: 'Tema Best Seller Siapp.in',
          familySummary: 'Koleksi tema terfavorit dari Diorama 3D, Adat Jawa, IG Story hingga Minimalis.',
          familyExplain: `Tema paling laris yang tampil di layar ada ${formatChoiceNames(bestSellers)} kak ${viewerName}. Mau dibukain nomor berapa?`,
          themes: bestSellers,
        };
      } else if (asksFamily) {
        const featured = pickAll([
          'ivory-lux', 'spesial-08', 'adat-jawa-emas', 'story-vogue',
          'netflix', 'cozy-roblox', 'serambi-masjid', 'room-bali', 'canvas-kyoto',
        ]);
        matchedGroup = {
          title: '13 Keluarga Tema Siapp.in',
          familySummary: 'Mulai dari Lux, Royal, Adat, IG Story, Social hingga Diorama 3D & Interactive Room.',
          familyExplain: `Di sini ada 13 keluarga tema kak ${viewerName}, contohnya di layar ada ${formatChoiceNames(featured)}. Mau lihat yang mana nih?`,
          themes: featured,
        };
      } else {
        const stopWords = new Set([
          'cara', 'bisa', 'ada', 'yang', 'apa', 'gimana', 'bagaimana', 'untuk', 'buat',
          'lihat', 'tanya', 'mau', 'kak', 'dong', 'nya', 'tidak', 'atau', 'dan', 'dari',
          'ini', 'itu', 'berapa', 'harga', 'tema', 'undangan', 'setting', 'dashboard',
          'pakai', 'kalau', 'sudah', 'belum', 'bukan', 'order', 'dimana', 'mana', 'bagian',
          'beli', 'pesan', 'cek', 'daftar', 'bayar', 'gratis', 'coba', 'revisi', 'tanpa',
          'foto', 'musik', 'lagu', 'tamu', 'kirim', 'whatsapp', 'aktif', 'lama', 'acara',
          'silver', 'gold', 'platinum', 'paket', 'bedanya', 'beda', 'perbedaan', 'edit',
          'ubah', 'ganti', 'domain', 'link', 'custom', 'partikel', 'bahasa', 'qris',
          'transfer', 'paylater', 'unlimited', 'batas', 'maksimal', 'jumlah', 'murah',
          'mahal', 'bagus', 'paling', 'sama', 'hari', 'bulan', 'minggu', 'free', 'trial',
          'amplop', 'rsvp', 'ucapan', 'rekening', 'nikah', 'ultah', 'khitan', 'aqiqah',
          'wisuda', 'lamaran', 'bisnis', 'nominal', 'virtual', 'account', 'bank', 'manual',
          'sendiri', 'orang', 'cepat', 'instan', 'otomatis', 'langsung', 'jadinya',
          'chat', 'shopee', 'tokopedia', 'lazada', 'telegram', 'kirim', 'pesan',
          'ribu', 'serius', 'beneran', 'jualan', 'jual', 'masih', 'lama', 'cuma',
          'banget', 'keren', 'bagus', 'lucu', 'mantap', 'makasih', 'halo', 'siap',
          'download', 'install', 'aplikasi', 'iphone', 'android', 'watermark', 'desain',
          'request', 'warna', 'tunda', 'ditunda', 'reschedule', 'gaptek', 'ribet',
          'susah', 'bingung', 'mahal', 'promo', 'diskon', 'hemat', 'cetak', 'kertas',
          'inggris', 'english', 'bilingual', 'streaming', 'video', 'prewed', 'proses',
          'jadinya', 'ilang', 'sembunyi', 'sembunyikan', 'hapus', 'lebih', 'tamunya', 'buka', 'lewat',
          'kapan', 'ngerjain', 'tanggal', 'lokasi', 'ngunduh', 'mantu', 'beda',
          'peta', 'maps', 'arah', 'countdown', 'hitung', 'mundur', 'kalender', 'pengingat',
          'potongan', 'uang', 'masuk', 'rekening', 'pribadi', 'perantara', 'sesi', 'hadir',
          'kepada', 'layar', 'sapa', 'scan', 'ucapan', 'moderasi', 'partikel', 'animasi',
          'mulai', 'bulan', 'depan', 'nyicil', 'promonya', 'berikutnya', 'lanjut', 'sepil',
          'keunggulan', 'kelebihan', 'dibanding', 'mending', 'berat', 'lemot', 'kentang', 'kuat',
        ]);
        const words = q.split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !stopWords.has(w));
        const allowFallbackCatalogSearch = !sensitive.isOffPlatformBait || hasAny(['tema', 'sepil', 'lihat', 'demo']);
        const matchedMany = words.length && allowFallbackCatalogSearch
          ? catalog.filter((t) =>
              words.some(
                (w) =>
                  t.id.toLowerCase().includes(w) ||
                  t.name.toLowerCase().includes(w) ||
                  t.category.toLowerCase().includes(w),
              ),
            )
          : [];

        if (matchedMany.length === 1) {
          matchedSingle = matchedMany[0];
        } else if (matchedMany.length > 1) {
          const picked = matchedMany.slice(0, 12);
          const categories = [...new Set(picked.map((t) => t.category))].join(', ');
          matchedGroup = {
            title: `Pilihan Tema (${picked.length})`,
            familySummary: `Dari keluarga ${categories}. Pilih nomor untuk lihat demo.`,
            familyExplain: `Ada ${picked.length} tema yang cocok di layar HP kak ${viewerName}: ${formatChoiceNames(picked)}. Mau dibukain nomor berapa?`,
            themes: picked,
          };
        }
      }
    }

    const actions = [];
    let resolvedSingleTheme = matchedSingle;

    if (!resolvedSingleTheme && matchedGroup && requestedSection) {
      resolvedSingleTheme = matchedGroup.themes[0];
    }

    if (resolvedSingleTheme) {
      actions.push({
        type: 'show_demo',
        theme: resolvedSingleTheme,
        highlight_note: `Promo ${resolvedSingleTheme.promo_price}`,
      });
    } else if (matchedGroup && matchedGroup.themes.length > 0 && !customThemeNote) {
      actions.push({
        type: 'show_theme_choices',
        title: matchedGroup.title,
        familySummary: matchedGroup.familySummary,
        themes: matchedGroup.themes,
      });
    }

    if (requestedSection) {
      actions.push({
        type: 'control_demo',
        action: 'goto_section',
        section: requestedSection,
      });
    } else if (hasAny(['buka undangan', 'putar', 'puter'])) {
      actions.push({
        type: 'control_demo',
        action: hasAny(['putar', 'puter']) ? 'rotate_3d' : 'open',
      });
    }

    // 5. Deteksi FAQ cards relevan & pertanyaan spesifik (mendukung multi-pertanyaan dalam 1 komentar)
    const asksContact = hasAny([
      'nomor wa', 'nomor whatsapp', 'nomor kontak', 'nomor pesan', 'nomor admin',
      'nomor hp', 'nomor telepon', 'minta nomor', 'kontak admin', 'kontak',
      'chat admin', 'hubungi admin', 'hubungi', 'wa admin',
    ]);
    const rawMatchedCards = this.faqMdPath ? matchFaqCards(this.faqMdPath, comment, 3) : [];
    const matchedCards = rawMatchedCards
      .filter((card) => {
        if (this.sellingChannel === 'tiktok_shop' && card.id === 'kontak-bio') {
          return false;
        }
        if (asksContact && card.id === 'tamu-wa-amplop' && !hasAny(['tamu', 'excel', 'kirim undangan', 'amplop', 'rsvp', 'qr'])) {
          return false;
        }
        if (card.id === 'harga-paket' && !hasAny(['harga', 'biaya', 'tarif', 'paket', 'murah', 'mahal', 'promo', 'diskon', 'hemat', 'silver', 'gold', 'platinum'])) {
          return false;
        }
        if (card.id === 'masa-aktif' && hasAny(['berapa lama jadi', 'lama bikinnya', 'lama buatnya', 'kapan jadi']) && !hasAny(['masa aktif', 'expired', 'kadaluarsa', 'berapa hari aktif'])) {
          return false;
        }
        return true;
      })
      .slice(0, 2);
    const parts = [];
    let priceAlreadyCovered = false;
    let orderAlreadyCovered = false;
    const handledCardIds = new Set();

    const casual = matchCasualConversation(q, callName, { dayPeriod: getDayPeriod() });
    if (casual.leadPart) {
      parts.push(casual.leadPart);
      if (casual.coversPrice) {
        priceAlreadyCovered = true;
        handledCardIds.add('harga-paket');
      }
      if (casual.suggestedCardId) {
        const sugCard = faqCards.find((c) => c.id === casual.suggestedCardId);
        if (sugCard && !matchedCards.some((c) => c.id === sugCard.id)) {
          matchedCards.unshift(sugCard);
          if (matchedCards.length > 2) matchedCards.pop();
        }
        handledCardIds.add(casual.suggestedCardId);
      }
    }

    if (sensitive.isScamTrust) {
      parts.push(`Aman kak ${viewerName}, di sini bisa daftar dan coba gratis pakai data sendiri dulu, kalau sudah cocok baru pilih paketnya.`);
      const trialCard = faqCards.find((c) => c.id === 'coba-gratis');
      if (trialCard && !matchedCards.some((c) => c.id === 'coba-gratis')) {
        matchedCards.unshift(trialCard);
        if (matchedCards.length > 2) matchedCards.pop();
      }
      handledCardIds.add('coba-gratis');
    }

    if (sensitive.isRefund) {
      parts.push(`Karena tersedia coba gratis untuk mengetes semua tema sebelum pembayaran, pastikan sudah cocok dulu sebelum aktivasi paket ya kak ${viewerName}.`);
      handledCardIds.add('coba-gratis');
    }

    if (sensitive.isSyariMusic) {
      parts.push(`Bisa kak ${viewerName}, musik latarnya bisa dimatikan atau diganti dari dashboard, dan tersedia Mode Tanpa Foto untuk konsep syar'i.`);
      const privCard = faqCards.find((c) => c.id === 'privasi-syari');
      if (privCard && !matchedCards.some((c) => c.id === 'privasi-syari')) {
        matchedCards.unshift(privCard);
        if (matchedCards.length > 2) matchedCards.pop();
      }
      handledCardIds.add('privasi-syari');
      if (!hasAny(['auto scroll', 'partikel', 'bahasa', 'live streaming', 'dress code'])) {
        handledCardIds.add('fitur-dashboard');
      }
    }

    if (asksContact || sensitive.isOffPlatformBait) {
      parts.push(
        this.sellingChannel === 'tiktok_shop'
          ? `Untuk pemesanan dan info lengkap langsung cek keranjang kuning di bawah ya kak ${viewerName}.`
          : `Untuk kontak dan pemesanan, silakan klik link di bio profil kami ya kak ${viewerName}.`,
      );
      orderAlreadyCovered = true;
    }

    if (customThemeNote) {
      parts.push(customThemeNote);
      priceAlreadyCovered = true;
    } else if (resolvedSingleTheme && requestedSection) {
      const famPrefix = matchedGroup
        ? `dari keluarga ${resolvedSingleTheme.category} (ada ${matchedGroup.themes.length} pilihan tema)`
        : `keluarga ${resolvedSingleTheme.category}`;
      parts.push(`Oke kak ${viewerName}, ini ${resolvedSingleTheme.name} ${famPrefix} bagian ${sectionLabel} ya.`);
    } else if (resolvedSingleTheme) {
      if (hasAny(['harga', 'berapa', 'biaya', 'tarif'])) {
        const famInfo = getThemeFamilyInfo(resolvedSingleTheme.category);
        parts.push(`Ini tema ${resolvedSingleTheme.name} dari keluarga ${resolvedSingleTheme.category} kak ${viewerName}, harganya ${resolvedSingleTheme.promo_price} (${resolvedSingleTheme.tier || famInfo.tier}). Keunggulannya: ${famInfo.summary}.`);
        priceAlreadyCovered = true;
      } else {
        parts.push(`Halo kak ${viewerName}, ${buildThemePitch({ theme: resolvedSingleTheme, mode: 'answer' })}`);
        priceAlreadyCovered = true;
      }
    } else if (matchedGroup) {
      parts.push(matchedGroup.familyExplain);
      priceAlreadyCovered = true;
    } else if (asksCurrentThemePrice && currentTheme) {
      parts.push(`Tema ${currentTheme.name} yang sedang tampil ini masuk paket ${currentTheme.tier}, harganya ${currentTheme.promo_price} kak ${viewerName}.`);
      priceAlreadyCovered = true;
    } else if (requestedSection) {
      parts.push(`Oke kak ${viewerName}, ini bagian ${sectionLabel}-nya ya.`);
    }

    // Jawaban bernuansa khusus (COD/DP, proses cepat/gaptek, aplikasi/HP, kapasitas foto/video, reschedule, custom desain/watermark, bahasa, perbandingan paket, batas tamu) sebelum generic FAQ

    if (hasAny(['cod', 'paylater', 'spaylater', 'bayar nanti', 'dp'])) {
      parts.push(`Untuk pembayaran belum bisa COD atau DP kak ${viewerName}, tapi bisa daftar dan coba gratis dulu baru bayar via QRIS atau transfer.`);
      handledCardIds.add('pembayaran');
      handledCardIds.add('coba-gratis');
    }

    if (hasAny(['berapa lama jadi', 'lama bikinnya', 'lama buatnya', 'kapan jadi', 'proses berapa', 'sehari jadi', 'gaptek', 'ribet', 'susah banget', 'bingung buat', 'yang ngerjain'])) {
      parts.push(`Prosesnya mandiri dan instan hitungan detik kak ${viewerName}, cukup isi formulir simpel di HP semudah isi profil sosmed tanpa perlu jago desain, langsung aktif otomatis begitu selesai.`);
      handledCardIds.add('proses-mudah');
      handledCardIds.add('pembayaran');
      if (!hasAny(['masa aktif', 'expired', 'kadaluarsa', 'berapa hari aktif'])) {
        handledCardIds.add('masa-aktif');
      }
      if (!hasAny(['harga', 'biaya', 'tarif', 'paket'])) {
        handledCardIds.add('harga-paket');
      }
    }

    if (hasAny(['aplikasi', 'download', 'install', 'iphone', 'android', 'hp kentang', 'berat dibuka'])) {
      parts.push(`Tamu nggak perlu download atau install aplikasi apa pun kak ${viewerName}, tinggal klik link langsung terbuka ringan di browser semua HP Android maupun iPhone.`);
      handledCardIds.add('proses-mudah');
    }

    if (hasAny(['maksimal foto', 'berapa foto', 'jumlah foto', 'batas foto', 'upload video', 'video prewed', 'lagu sendiri', 'potong lagu', 'musik custom'])) {
      parts.push(`Untuk galeri foto di Silver pakai Mode Tanpa Foto, Gold muat 10 foto plus album video, dan Platinum muat 20 foto kak ${viewerName}; musik latarnya bebas pilih koleksi atau upload dan potong MP3 sendiri.`);
      handledCardIds.add('media-galeri');
      handledCardIds.add('fitur-dashboard');
      if (!hasAny(['harga', 'biaya', 'tarif', 'paket'])) {
        handledCardIds.add('harga-paket');
      }
    }

    if (hasAny(['tunda', 'ditunda', 'reschedule', 'ganti tanggal', 'ganti jam', 'ganti lokasi', 'tanggal bisa diubah', 'ubah tanggal', 'hapus amplop', 'sembunyi', 'ilang data'])) {
      parts.push(`Kalau jadwal diundur atau mau ubah data aman banget kak ${viewerName}, tanggal, jam, lokasi, bahkan menyembunyikan amplop atau ganti tema bisa diedit gratis real-time lewat HP tanpa input ulang.`);
      handledCardIds.add('revisi-edit');
      if (!hasAny(['amplop', 'rekening', 'tamu', 'excel'])) {
        handledCardIds.add('tamu-wa-amplop');
      }
    }

    if (hasAny(['request desain', 'custom desain', 'ganti warna', 'watermark', 'custom domain', 'custom link', 'link unik'])) {
      parts.push(`Ada 100++ desain siap pakai dengan banyak varian warna dan bebas ganti tema kapan saja kak ${viewerName}, tampilannya rapi tanpa watermark mencolok serta bisa pakai custom link nama sendiri atau domain pribadi.`);
      handledCardIds.add('media-galeri');
      handledCardIds.add('masa-aktif');
    }

    if (hasAny(['bahasa inggris', 'english', 'bilingual', 'beda hari', 'ngunduh mantu', 'live streaming'])) {
      parts.push(`Sudah support ganti bahasa Indonesia atau Inggris kak ${viewerName}, bisa multi-acara seperti Akad, Resepsi, dan Ngunduh Mantu beda hari lengkap embed Live Streaming.`);
      handledCardIds.add('fitur-dashboard');
    }

    if (hasAny(['potongan', 'fee', 'biaya admin', 'uang masuk', 'langsung ke rekening', 'rekening pribadi', 'perantara']) && hasAny(['amplop', 'uang', 'kado', 'rekening', 'dompet', 'fee', 'potongan'])) {
      parts.push(`Tenang kak ${viewerName}, fitur Amplop Digital 0% potongan admin! Nomor rekening atau dompet digital yang tampil di undangan langsung milik mempelai sendiri, jadi uang kado masuk 100% langsung ke rekening kakak tanpa perantara.`);
      handledCardIds.add('tamu-wa-amplop');
    }

    if (hasAny(['peta', 'lokasi acara', 'petunjuk arah', 'koordinat']) && !hasAny(['ganti lokasi', 'ubah lokasi', 'peta perangko', 'sketch'])) {
      parts.push(`Sudah terintegrasi peta Google Maps dan tombol Petunjuk Arah otomatis ke lokasi acara kak ${viewerName}, dan titik koordinatnya bisa diedit kapan saja lewat HP.`);
      handledCardIds.add('fitur-dashboard');
    }

    if (hasAny(['countdown', 'hitung mundur', 'kalender', 'pengingat'])) {
      parts.push(`Sudah ada hitung mundur otomatis hari-jam-menit lengkap tombol simpan ke Kalender tamu serta pilihan zona waktu WIB, WITA, atau WIT kak ${viewerName}.`);
      handledCardIds.add('fitur-dashboard');
    }

    if (hasAny(['kepada yth', 'nama tamu', 'link cepat', 'sesi hadir', 'jam hadir', 'bagi sesi', 'tamu vip', 'akad keluarga'])) {
      parts.push(`Nama tamu bisa muncul otomatis di sampul pakai Link Cepat tanpa tamu login kak ${viewerName}, plus kakak bisa atur sesi jam hadir dan batasi tamu tertentu cuma lihat acara Akad atau Resepsi.`);
      handledCardIds.add('tamu-wa-amplop');
      handledCardIds.add('privasi-syari');
    }

    if ((hasAny(['ucapan', 'komentar']) && hasAny(['hapus', 'dihapus', 'filter', 'moderasi', 'saring', 'jelek', 'kasar'])) || hasAny(['hapus ucapan', 'moderasi', 'filter ucapan', 'layar sapa', 'scan qr', 'partikel', 'efek salju', 'animasi'])) {
      parts.push(`Di dashboard ada kontrol moderasi untuk menghapus ucapan yang tidak pantas, efek partikel salju atau kelopak bunga, plus fitur QR Check-in & Layar Sapa TV gedung di paket Platinum kak ${viewerName}.`);
      handledCardIds.add('fitur-dashboard');
      handledCardIds.add('tamu-wa-amplop');
    }

    if (hasAny(['kapan mulai aktif', 'mulai aktif', 'terhitung aktif', 'bulan depan', 'masih lama', 'nyicil', 'beli sekarang'])) {
      parts.push(`Bisa daftar gratis sekarang buat nyicil isi data pelan-pelan dulu kak ${viewerName}; masa aktif 60 sampai 180 hari baru mulai dihitung setelah kakak aktivasi atau bayar paketnya.`);
      handledCardIds.add('masa-aktif');
      handledCardIds.add('coba-gratis');
      if (!hasAny(['cara order', 'dimana beli', 'cara beli'])) {
        orderAlreadyCovered = true;
        handledCardIds.add('cara-order');
      }
    }

    if (hasAny(['79', '149', '100', '200']) && hasAny(['harga', 'paket', 'bedanya', 'promo', 'normal', 'katalog']) && !hasAny(['tamu'])) {
      parts.push(`Tarif promo katalog saat ini: Silver Rp 40rb (60 hari), Gold promo Rp 79rb dari normal 100rb (90 hari, galeri & tema social), dan Platinum 3D promo Rp 149rb dari normal 200rb (180 hari, Diorama 3D & QR Check-in) kak ${viewerName}.`);
      priceAlreadyCovered = true;
      handledCardIds.add('harga-paket');
    }

    if (asksFamilyComparison) {
      if (hasAny(['diorama', '3d']) && hasAny(['room', 'kamar'])) {
        parts.push(`Bedanya kak ${viewerName}: Diorama 3D menampilkan dunia miniatur 3D terbuka yang bisa diputar 360 derajat (seperti Roblox atau Joglo), sedangkan Interactive Room membawa tamu masuk ke interior ruangan 3D lengkap sakelar lampu dan sudut kamera. Keduanya masuk paket Platinum 149rb (180 hari, 500 tamu, QR Check-in).`);
        priceAlreadyCovered = true;
      } else if (hasAny(['diorama', '3d', 'room']) && hasAny(['story canvas', 'canvas'])) {
        parts.push(`Bedanya kak ${viewerName}: Diorama 3D & Interactive Room fokus ke objek atau ruangan 3D interaktif yang bisa diputar bebas oleh tamu, sedangkan Story Canvas tampil sinematik seperti film pendek di mana kamera meluncur otomatis antar adegan 3D.`);
        priceAlreadyCovered = true;
      } else {
        parts.push(`Setiap keluarga tema punya karakter beda kak ${viewerName}: Lux Series fokus minimalis hemat 40rb (cocok Mode Tanpa Foto), IG Story model tap-swipe layar penuh, Social & Platform parodi aplikasi viral, Royal/Adat bernuansa formal & budaya, dan seri 3D/Room/Canvas paling interaktif di Platinum.`);
        priceAlreadyCovered = true;
      }
      handledCardIds.add('katalog-tema');
    }

    if (asksHeavy3d) {
      parts.push(`Ringan banget dibuka di HP biasa maupun iPhone kak ${viewerName}, karena tema 3D dioptimalkan langsung untuk browser mobile tanpa perlu download aplikasi apa pun, dan bisa Coba Gratis dulu buat tes kelancarannya.`);
      handledCardIds.add('proses-mudah');
      handledCardIds.add('coba-gratis');
    }

    if (hasAny(['kelebihan siappin', 'kelebihan groovy', 'kenapa harus', 'kelebihannya apa', 'keunggulannya apa']) && !asksFamilyComparison) {
      parts.push(`Keunggulan utama di Groovy Media kak ${viewerName}: ada 100++ tema dari 13 keluarga unik termasuk 3D, bisa Coba Gratis dulu sebelum bayar, instan jadi hitungan detik, bebas revisi & ganti tema kapan saja, plus amplop 0% potongan langsung ke rekening pribadi.`);
      handledCardIds.add('katalog-tema');
    }

    if (hasAny(['beda paket', 'bedanya paket', 'beda silver', 'bedanya silver', 'perbandingan paket']) ||
      (hasWord('silver') && hasWord('gold'))) {
      parts.push(`Bedanya di masa aktif, kuota tamu, dan fitur kak ${viewerName}: Silver 40rb (60 hari, 100 tamu, tanpa foto), Gold 100rb (90 hari, 250 tamu, galeri & tema social), Platinum 200rb (180 hari, 500 tamu, Diorama 3D & QR Check-in).`);
      priceAlreadyCovered = true;
      handledCardIds.add('harga-paket');
    }

    if (hasAny(['unlimited', 'batas tamu', 'maksimal tamu', 'jumlah tamu', 'berapa tamu'])) {
      parts.push(`Kuota tamunya 100 tamu di Silver, 250 tamu di Gold, dan 500 tamu di Platinum kak ${viewerName}, dan bisa import langsung dari Excel.`);
      handledCardIds.add('tamu-wa-amplop');
    }

    // Gabungkan jawaban dari kartu FAQ yang cocok (maksimal 2 topik FAQ tambahan agar tetap ringkas untuk TTS)
    let faqAdded = 0;
    for (const card of matchedCards) {
      if (faqAdded >= 2) break;
      if (handledCardIds.has(card.id)) continue;
      if (card.id === 'kontak-bio' && asksContact) continue;
      if (card.id === 'harga-paket' && priceAlreadyCovered) continue;
      if (card.id === 'cara-order' && orderAlreadyCovered) continue;
      if (card.id === 'katalog-tema' && matchedGroup && !hasAny(['katalog', 'website', 'dimana lihat'])) continue;
      if (card.id === 'acara-lain' && matchedGroup) continue;

      if (card.answer) {
        parts.push(card.answer);
        faqAdded++;
        if (card.id === 'harga-paket') priceAlreadyCovered = true;
        if (card.id === 'cara-order') orderAlreadyCovered = true;
      }
    }

    // Pastikan jika user menyebut harga/order dengan kata tidak baku yang mungkin belum masuk 2 kartu teratas, tetap dijawab
    const asksExplicitPrice =
      hasAny(['harga', 'biaya', 'tarif']) ||
      (hasWord('berapa') && !asksContact && !hasAny(['berapa lama', 'berapa tamu', 'berapa hari', 'berapa foto', 'berapa banyak']));
    if (asksExplicitPrice && !priceAlreadyCovered) {
      const priceCard = faqCards.find((c) => c.id === 'harga-paket');
      if (priceCard?.answer) {
        parts.push(priceCard.answer);
      } else {
        parts.push(`Paketnya mulai Silver 40 ribu, Gold 100 ribu, sampai Platinum 3D 200 ribu kak ${viewerName}.`);
      }
    }

    if (hasAny(['order', 'pesan', 'beli', 'daftar', 'cara buat']) && !orderAlreadyCovered) {
      parts.push(`Cara ordernya praktis kak ${viewerName}: ${this.orderCta} Bisa coba gratis dulu lalu bayar QRIS langsung aktif otomatis.`);
    }

    const fallbackGreetings = isReturningVisitor
      ? [
          `Wah balik lagi nih kak ${callName}! Mau lanjut sepil tema, tanya harga, atau fitur apa nih?`,
          `Halo lagi kak ${callName}! Senang lihat mampir lagi, mau lihat tema atau tanya cara order kak?`,
          `Eh ketemu lagi sama kak ${callName}! Ada tema undangan lain yang mau dicoba di layar HP?`,
          `Selamat datang kembali kak ${callName}! Mau dibandingin 2 tema atau lanjut cek konsep favorit?`,
          `Asyik ketemu kak ${callName} lagi! Lagi cari konsep adat, IG Story, minimalis, atau 3D nih?`,
          `Halo kak ${callName}, welcome back! Tinggal sebut mau lihat tema atau tanya paket apa ya.`,
        ]
      : [
          `Halo kak ${callName}, mau sepil tema, tanya keluarga tema, harga paket, atau fitur apa nih?`,
          `Selamat datang kak ${callName}! Mau dibukain demo tema adat, IG Story, atau 3D?`,
          `Hai kak ${callName}, silakan tanya apa saja seputar undangan digital ya, dari harga 40 ribuan sampai fitur QR check-in.`,
          `Halo kak ${callName}, boleh langsung sebut warna atau konsep tema impian kakak biar langsung tampil di layar HP!`,
        ];

    if (isReturningVisitor && parts.length > 0 && parts.length <= 2) {
      const returnOpeners = [
        `Wah balik lagi kak ${callName}!`,
        `Halo lagi kak ${callName}!`,
        `Eh ketemu lagi kak ${callName}!`,
        `Senang lihat mampir lagi kak ${callName}!`,
        `Welcome back kak ${callName}!`,
        `Asyik gabung lagi kak ${callName}!`,
        `Kembali lagi nih kak ${callName}!`,
        `Sip ketemu lagi sama kak ${callName}!`,
      ];
      this.lastReturnOpenerIdx = (this.lastReturnOpenerIdx + 1) % returnOpeners.length;
      const opener = returnOpeners[this.lastReturnOpenerIdx];
      if (!/balik lagi|mampir lagi|halo lagi|ketemu lagi|welcome back|gabung lagi|kembali lagi/i.test(parts[0])) {
        parts[0] = `${opener} ${parts[0]}`;
      }
    }

    // Jika tidak ada kecocokan langsung namun penonton menanyakan kelanjutan obrolan sebelumnya (anaphora)
    if (parts.length === 0 && sameViewerLastTurn && /\b(itu|tadi|sama|bisa juga|kalau yang|terus|fiturnya)\b/.test(q) && currentTheme) {
      if (hasAny(['harga', 'berapa', 'biaya'])) {
        parts.push(`Untuk ${currentTheme.name} yang sedang tampil ini masuk paket ${currentTheme.tier}, tarif promonya ${currentTheme.promo_price} kak ${viewerName}.`);
        priceAlreadyCovered = true;
      } else {
        parts.push(`Masih bahas ${currentTheme.name} (${currentTheme.category}) ya kak ${viewerName}? Tema ini bisa dicoba gratis dulu, bebas edit data kapan saja, dan bisa langsung ganti ke tema lain dari HP.`);
      }
    }

    this.lastFallbackIdx = (this.lastFallbackIdx + 1) % fallbackGreetings.length;
    const replyText =
      parts.length > 0
        ? parts.join(' ')
        : casual.chitchatFallback || fallbackGreetings[this.lastFallbackIdx];

    // Tampilkan kartu FAQ melayang di panggung (hingga 2 kartu jika relevan)
    if (matchedCards.length === 1) {
      actions.push({ type: 'show_info_card', card: matchedCards[0] });
    } else if (matchedCards.length > 1) {
      actions.push({ type: 'show_info_cards', cards: matchedCards });
    }

    return {
      mode: 'mock-no-api-key',
      replyText,
      actions,
    };
  }
}
