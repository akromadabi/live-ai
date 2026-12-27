import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { matchFaqCards, normalizeCommentText, hasKeywordMatch } from './faqCards.js';
import { matchCasualConversation } from './casualChat.js';
import { classifySensitiveComment, sanitizeReplyForTikTokLive } from './safety.js';
import { getThemeFamilyInfo } from './themePitch.js';

/**
 * Curated default AI host voice scripts covering:
 * 1. Invite viewers to ask questions ("persilahkan orang untuk tanya2")
 * 2. Greet viewers joining the live ("sapa2 penonton yang masuk live")
 * 3. Call to action for tap-tap screen & likes ("tap2 layar dan like")
 * 4. Explain the digital invitation product ("jelaskan produk kita")
 *
 * Categories:
 * - "idle": Played automatically when the live stream is quiet
 * - "bridge": Short natural fillers played while Gemini LLM + TTS is generating
 * - "greet": Cached join greetings so viewer joins don't burn TTS tokens
 * - "faq" / "casual": Zero-token instant responses for top repetitive live comments
 */
export const DEFAULT_VOICE_SCRIPTS = [
  // === IDLE CLIPS (14 variasi saat live sedang diam) ===
  {
    id: 'idle-greet-ask-1',
    category: 'idle',
    topic: 'sapa-tanya',
    topicLabel: 'Sapa Penonton & Tanya-Tanya',
    text: 'Halo selamat datang kakak-kakak yang baru masuk live Groovy Media! Jangan malu-malu ya, boleh langsung tanya-tanya di komentar mau sepil tema apa.',
    spokenText:
      'Halo selamat datang kakak-kakak yang baru masuk live Groovy Media! Jangan malu-malu ya, boleh langsung tanya-tanya di komentar mau sepil tema apa.',
  },
  {
    id: 'idle-greet-ask-2',
    category: 'idle',
    topic: 'sapa-tanya',
    topicLabel: 'Sapa Ramah & Persilahkan Tanya',
    text: 'Selamat bergabung buat kakak-kakak yang baru mampir ke live! Boleh duduk santai lihat demo di layar HP, dan silakan tanya-tanya apa saja di kolom komentar ya.',
    spokenText:
      'Selamat bergabung buat kakak-kakak yang baru mampir ke live! Boleh duduk santai lihat demo di layar HP, dan silakan tanya-tanya apa saja di kolom komentar ya.',
  },
  {
    id: 'idle-greet-ask-3',
    category: 'idle',
    topic: 'sapa-tanya',
    topicLabel: 'Sapa Penonton Baru & Tanya Tema',
    text: 'Hai kak yang baru join live, selamat datang di gerai undangan digital Groovy Media! Mau dibukain contoh tema adat, minimalis, atau 3D? Tulis di komentar ya.',
    spokenText:
      'Hai kak yang baru join live, selamat datang di gerai undangan digital Groovy Media! Mau dibukain contoh tema adat, minimalis, atau tiga D? Tulis di komentar ya.',
  },
  {
    id: 'idle-tap-ask-1',
    category: 'idle',
    topic: 'tap-tanya',
    topicLabel: 'Tap-Tap Layar, Like & Tanya',
    text: 'Kakak-kakak yang lagi nonton, yuk bantu tap-tap layar dan kasih like-nya dulu biar makin rame! Yang mau tanya harga atau fitur undangan, langsung komen aja ya.',
    spokenText:
      'Kakak-kakak yang lagi nonton, yuk bantu tap-tap layar dan kasih like nya dulu biar makin rame! Yang mau tanya harga atau fitur undangan, langsung komen aja ya.',
  },
  {
    id: 'idle-tap-like-2',
    category: 'idle',
    topic: 'tap-sapa',
    topicLabel: 'Tap Layar, Like & Follow',
    text: 'Jangan lupa bantu tap-tap layarnya ya kak, kasih love sebanyak-banyaknya dan follow akun ini biar nggak ketinggalan promo undangan digital Groovy Media!',
    spokenText:
      'Jangan lupa bantu tap-tap layarnya ya kak, kasih love sebanyak-banyaknya dan follow akun ini biar nggak ketinggalan promo undangan digital Groovy Media!',
  },
  {
    id: 'idle-tap-like-3',
    category: 'idle',
    topic: 'tap-tanya',
    topicLabel: 'Tap Layar & Persilahkan Tanya',
    text: 'Sambil lihat-lihat demonya, yuk bantu tap-tap layar dan like dulu kak! Kalau ada yang bikin penasaran soal paket atau cara bikinnya, langsung ketik di komentar.',
    spokenText:
      'Sambil lihat-lihat demonya, yuk bantu tap-tap layar dan like dulu kak! Kalau ada yang bikin penasaran soal paket atau cara bikinnya, langsung ketik di komentar.',
  },
  {
    id: 'idle-product-overview-1',
    category: 'idle',
    topic: 'produk',
    topicLabel: 'Jelaskan Produk Groovy Media',
    text: 'Kenalan dulu yuk sama undangan digital Groovy Media! Ada lebih dari seratus tema dari minimalis, adat nusantara, IG Story, sampai diorama 3D, harga mulai 40 ribuan.',
    spokenText:
      'Kenalan dulu yuk sama undangan digital Groovy Media! Ada lebih dari seratus tema dari minimalis, adat nusantara, IG Story, sampai diorama tiga D, harga mulai empat puluh ribuan.',
  },
  {
    id: 'idle-product-events-1',
    category: 'idle',
    topic: 'produk-tanya',
    topicLabel: 'Produk Acara & Persilahkan Tanya',
    text: 'Di Groovy Media kakak bisa bikin undangan nikah, lamaran, aqiqah, sampai ulang tahun. Bebas edit teks, foto, dan ganti tema kapan saja dari HP, yuk tanya-tanya di komentar!',
    spokenText:
      'Di Groovy Media kakak bisa bikin undangan nikah, lamaran, aqiqah, sampai ulang tahun. Bebas edit teks, foto, dan ganti tema kapan saja dari HP, yuk tanya-tanya di komentar!',
  },
  {
    id: 'idle-product-trial-1',
    category: 'idle',
    topic: 'produk-tap',
    topicLabel: 'Coba Gratis, Tap Layar & Tanya',
    text: 'Buat yang baru join live, undangan digital kita bisa dicoba gratis dulu pakai data sendiri loh! Aktivasinya instan hitungan detik, yuk tap-tap layar dan tanya di komentar.',
    spokenText:
      'Buat yang baru join live, undangan digital kita bisa dicoba gratis dulu pakai data sendiri loh! Aktivasinya instan hitungan detik, yuk tap-tap layar dan tanya di komentar.',
  },
  {
    id: 'idle-product-features-2',
    category: 'idle',
    topic: 'produk-tanya',
    topicLabel: 'Fitur Lengkap & Tanya-Tanya',
    text: 'Undangan digital Groovy Media sudah lengkap amplop digital, buku ucapan RSVP, peta lokasi, sampai mode tanpa foto untuk konsep syar\'i. Mau lihat bagian yang mana kak? Komen yuk!',
    spokenText:
      'Undangan digital Groovy Media sudah lengkap amplop digital, buku ucapan RSVP, peta lokasi, sampai mode tanpa foto untuk konsep syari. Mau lihat bagian yang mana kak? Komen yuk!',
  },
  {
    id: 'idle-product-tiers-1',
    category: 'idle',
    topic: 'produk',
    topicLabel: 'Paket Silver, Gold & Platinum',
    text: 'Pilihannya lengkap kak: paket Silver mulai 40 ribu aktif 60 hari, Gold 100 ribu dengan galeri foto dan video, sampai Platinum 200 ribu dengan tema Diorama 3D dan QR Check-in.',
    spokenText:
      'Pilihannya lengkap kak: paket Silver mulai empat puluh ribu aktif enam puluh hari, Gold seratus ribu dengan galeri foto dan video, sampai Platinum dua ratus ribu dengan tema Diorama tiga D dan QR Check-in.',
  },
  {
    id: 'idle-product-music-guest-1',
    category: 'idle',
    topic: 'produk-tanya',
    topicLabel: 'Import Tamu & Musik Custom',
    text: 'Di Groovy Media bisa import daftar tamu langsung dari Excel, kirim pesan undangan pakai nama tamu otomatis, plus bebas upload lagu sendiri atau dimatikan. Ada pertanyaan kak?',
    spokenText:
      'Di Groovy Media bisa import daftar tamu langsung dari Excel, kirim pesan undangan pakai nama tamu otomatis, plus bebas upload lagu sendiri atau dimatikan. Ada pertanyaan kak?',
  },
  {
    id: 'idle-greet-tap-product-1',
    category: 'idle',
    topic: 'sapa-tap-produk',
    topicLabel: 'Sapa Masuk, Tap Layar & Produk',
    text: 'Hai teman-teman yang baru gabung di live! Yuk sambil tap-tap layar dan like, di sini bisa bikin undangan digital praktis dan bebas coba gratis dulu sebelum bayar.',
    spokenText:
      'Hai teman-teman yang baru gabung di live! Yuk sambil tap-tap layar dan like, di sini bisa bikin undangan digital praktis dan bebas coba gratis dulu sebelum bayar.',
  },
  {
    id: 'idle-tap-greet-ask-2',
    category: 'idle',
    topic: 'tap-sapa-tanya',
    topicLabel: 'Tap Layar, Sapa Masuk & Tanya',
    text: 'Terima kasih buat kakak-kakak yang sudah mampir dan tap-tap layar! Kalau baru masuk live dan penasaran sama contoh temanya, tulis aja di komentar nanti langsung aku bukain.',
    spokenText:
      'Terima kasih buat kakak-kakak yang sudah mampir dan tap-tap layar! Kalau baru masuk live dan penasaran sama contoh temanya, tulis aja di komentar nanti langsung aku bukain.',
  },
  {
    id: 'idle-game-commands-1',
    category: 'idle',
    topic: 'tap-tanya',
    topicLabel: 'Main Taman 3D via Komentar',
    text: 'Seru-seruan bareng yuk kak! Karakter kamu di taman 3D bisa diajak joget atau lompat loh, tinggal ketik tanda seru joget, lompat, atau putar di komentar sambil tap layar!',
    spokenText:
      'Seru-seruan bareng yuk kak! Karakter kamu di taman tiga D bisa diajak joget atau lompat loh, tinggal ketik tanda seru joget, lompat, atau putar di komentar sambil tap layar!',
  },
  {
    id: 'idle-game-levelup-1',
    category: 'idle',
    topic: 'tap-sapa',
    topicLabel: 'Tap Layar Naik Level Taman',
    text: 'Setiap tap-tap layar dan like dari kakak ikut naikin level taman undangan 3D kita loh! Yuk bantu tap-tap biar suasana tamannya makin meriah dari siang ke senja dan malam!',
    spokenText:
      'Setiap tap-tap layar dan like dari kakak ikut naikin level taman undangan tiga D kita loh! Yuk bantu tap-tap biar suasana tamannya makin meriah dari siang ke senja dan malam!',
  },
  {
    id: 'idle-theme-igstory-1',
    category: 'idle',
    topic: 'produk-tanya',
    topicLabel: 'Tema Kekinian IG Story & Social',
    text: 'Suka desain undangan yang kekinian? Di Groovy Media ada tema ala IG Story yang tinggal tap, sampai konsep unik ala Netflix dan Spotify. Mau disepil yang mana kak? Komen aja!',
    spokenText:
      'Suka desain undangan yang kekinian? Di Groovy Media ada tema ala I G Story yang tinggal tap, sampai konsep unik ala Netflix dan Spotify. Mau disepil yang mana kak? Komen aja!',
  },
  {
    id: 'idle-theme-traditional-1',
    category: 'idle',
    topic: 'produk-tanya',
    topicLabel: 'Tema Adat Nusantara Lengkap',
    text: 'Yang cari undangan bernuansa adat nusantara, tenang kak! Ada tema Jawa, Sunda, Bali, Minang, Betawi, sampai Wayang klasik. Ketik aja adat daerah kakak di komentar ya.',
    spokenText:
      'Yang cari undangan bernuansa adat nusantara, tenang kak! Ada tema Jawa, Sunda, Bali, Minang, Betawi, sampai Wayang klasik. Ketik aja adat daerah kakak di komentar ya.',
  },
  {
    id: 'idle-theme-3d-1',
    category: 'idle',
    topic: 'produk-tanya',
    topicLabel: 'Tema Diorama 3D & Interactive Room',
    text: 'Pengin undangan yang beda dari yang lain? Kita punya tema Diorama 3D dan Interactive Room yang tamannya bisa diputar-putar tamu undangan! Tulis 3D di komentar kalau mau lihat demonya.',
    spokenText:
      'Pengin undangan yang beda dari yang lain? Kita punya tema Diorama tiga D dan Interactive Room yang tamannya bisa diputar-putar tamu undangan! Tulis tiga D di komentar kalau mau lihat demonya.',
  },
  {
    id: 'idle-syari-nofoto-1',
    category: 'idle',
    topic: 'produk',
    topicLabel: 'Konsep Syar\'i Tanpa Foto & Musik',
    text: 'Buat kakak yang pengin undangan syar\'i tanpa foto mempelai, di Groovy Media ada Mode Tanpa Foto pakai inisial elegan, dan musik latarnya bisa dimatikan langsung dari HP.',
    spokenText:
      'Buat kakak yang pengin undangan syari tanpa foto mempelai, di Groovy Media ada Mode Tanpa Foto pakai inisial elegan, dan musik latarnya bisa dimatikan langsung dari HP.',
  },
  {
    id: 'idle-rsvp-checkin-1',
    category: 'idle',
    topic: 'produk',
    topicLabel: 'Fitur RSVP, Amplop & QR Check-in',
    text: 'Biar acara makin rapi di hari H, undangan Groovy Media sudah ada konfirmasi hadir RSVP, buku ucapan, amplop digital, sampai QR Code Check-in dan layar sapa tamu di paket Platinum.',
    spokenText:
      'Biar acara makin rapi di hari H, undangan Groovy Media sudah ada konfirmasi hadir R S V P, buku ucapan, amplop digital, sampai Q R Code Check-in dan layar sapa tamu di paket Platinum.',
  },
  {
    id: 'idle-nonwedding-1',
    category: 'idle',
    topic: 'produk-tanya',
    topicLabel: 'Untuk Nikah, Aqiqah, Ultah & Wisuda',
    text: 'Undangan digital di sini bukan cuma buat nikahan aja ya kak! Bisa banget dipakai untuk acara lamaran, aqiqah, khitan, ulang tahun, wisuda, sampai grand opening usaha.',
    spokenText:
      'Undangan digital di sini bukan cuma buat nikahan aja ya kak! Bisa banget dipakai untuk acara lamaran, aqiqah, khitan, ulang tahun, wisuda, sampai grand opening usaha.',
  },
  {
    id: 'idle-custom-link-1',
    category: 'idle',
    topic: 'produk',
    topicLabel: 'Custom Link & Privasi PIN Tamu',
    text: 'Kerennya lagi, kakak bisa bikin link undangan unik pakai nama sendiri, atur nama tamu otomatis per link, plus ada fitur kunci PIN dan mode privat supaya undangan nggak sembarangan diteruskan.',
    spokenText:
      'Kerennya lagi, kakak bisa bikin link undangan unik pakai nama sendiri, atur nama tamu otomatis per link, plus ada fitur kunci PIN dan mode privat supaya undangan nggak sembarangan diteruskan.',
  },
  {
    id: 'idle-edit-anytime-1',
    category: 'idle',
    topic: 'produk-tanya',
    topicLabel: 'Bebas Edit & Ganti Tema Tanpa Batas',
    text: 'Takut salah ketik jadwal atau mau ganti foto setelah undangan jadi? Santai kak, di Groovy Media bebas edit data dan ganti tema kapan saja lewat dashboard HP tanpa biaya tambahan!',
    spokenText:
      'Takut salah ketik jadwal atau mau ganti foto setelah undangan jadi? Santai kak, di Groovy Media bebas edit data dan ganti tema kapan saja lewat dashboard HP tanpa biaya tambahan!',
  },
  {
    id: 'idle-instant-qris-1',
    category: 'idle',
    topic: 'produk-tap',
    topicLabel: 'Coba Gratis & Aktivasi Instan',
    text: 'Nggak perlu ragu ketipu ya kak, karena di Groovy Media bisa daftar dan tes isi data dulu secara gratis! Kalau sudah cocok baru bayar via QRIS atau Virtual Account, langsung aktif hitungan detik.',
    spokenText:
      'Nggak perlu ragu ketipu ya kak, karena di Groovy Media bisa daftar dan tes isi data dulu secara gratis! Kalau sudah cocok baru bayar via QRIS atau Virtual Account, langsung aktif hitungan detik.',
  },
  {
    id: 'idle-greet-casual-4',
    category: 'idle',
    topic: 'sapa-tanya',
    topicLabel: 'Sapa Santai Penonton Baru',
    text: 'Halo kakak-kakak yang baru scroll dan mampir ke live Groovy Media! Lagi nyari referensi undangan digital buat acara nanti? Duduk santai dulu sambil tulis konsep impianmu di komentar ya.',
    spokenText:
      'Halo kakak-kakak yang baru scroll dan mampir ke live Groovy Media! Lagi nyari referensi undangan digital buat acara nanti? Duduk santai dulu sambil tulis konsep impianmu di komentar ya.',
  },
  {
    id: 'idle-tap-mood-1',
    category: 'idle',
    topic: 'tap-tanya',
    topicLabel: 'Ajak Tap & Ganti Suasana Taman',
    text: 'Sambil lihat-lihat contoh undangan di layar HP, boleh bantu tap-tap layar dulu ya kak! Penasaran suasana taman malamnya? Ketik tanda seru malam di komentar biar lampunya menyala!',
    spokenText:
      'Sambil lihat-lihat contoh undangan di layar HP, boleh bantu tap-tap layar dulu ya kak! Penasaran suasana taman malamnya? Ketik tanda seru malam di komentar biar lampunya menyala!',
  },
  {
    id: 'idle-order-bio-1',
    category: 'idle',
    topic: 'produk-tanya',
    topicLabel: 'Arahkan Lihat Katalog di Profil',
    text: 'Mau lihat katalog lengkap seratus lebih tema undangan digital? Kakak bisa cek tautan di profil akun kami ya, atau langsung minta sepil nama temanya di kolom komentar live ini!',
    spokenText:
      'Mau lihat katalog lengkap seratus lebih tema undangan digital? Kakak bisa cek tautan di profil akun kami ya, atau langsung minta sepil nama temanya di kolom komentar live ini!',
  },
  {
    id: 'idle-closing-hook-1',
    category: 'idle',
    topic: 'sapa-tap-produk',
    topicLabel: 'Ajakan Tanya & Simpan Akun',
    text: 'Yang belum nikah tahun ini boleh banget follow dulu buat simpan inspirasinya kak! Yang sudah dekat hari H, yuk tanya-tanya di komentar biar aku bantu pilihin tema terbaiknya.',
    spokenText:
      'Yang belum nikah tahun ini boleh banget follow dulu buat simpan inspirasinya kak! Yang sudah dekat hari H, yuk tanya-tanya di komentar biar aku bantu pilihin tema terbaiknya.',
  },

  // === BRIDGE CLIPS (6 variasi singkat saat AI sedang generate jawaban & suara) ===
  {
    id: 'bridge-wait-tap',
    category: 'bridge',
    topic: 'tap-tanya',
    topicLabel: 'Bridge: Tunggu + Tap Layar',
    text: 'Oke sebentar ya kak, lagi dicekin dulu nih. Sambil nunggu, yuk bantu tap-tap layar dan like live-nya dulu ya!',
    spokenText:
      'Oke sebentar ya kak, lagi dicekin dulu nih. Sambil nunggu, yuk bantu tap-tap layar dan like live nya dulu ya!',
  },
  {
    id: 'bridge-wait-ask',
    category: 'bridge',
    topic: 'sapa-tanya',
    topicLabel: 'Bridge: Sapa + Persilahkan Tanya',
    text: 'Siap kak, lagi aku siapin dulu ya jawabannya. Buat yang baru masuk live, boleh sambil tanya-tanya juga di komentar!',
    spokenText:
      'Siap kak, lagi aku siapin dulu ya jawabannya. Buat yang baru masuk live, boleh sambil tanya-tanya juga di komentar!',
  },
  {
    id: 'bridge-wait-product',
    category: 'bridge',
    topic: 'produk',
    topicLabel: 'Bridge: Tap Layar + Produk',
    text: 'Bentar ya kak, aku bukain dulu infonya. Sambil tap-tap layar, di Groovy Media ada seratus lebih tema undangan mulai 40 ribuan loh.',
    spokenText:
      'Bentar ya kak, aku bukain dulu infonya. Sambil tap-tap layar, di Groovy Media ada seratus lebih tema undangan mulai empat puluh ribuan loh.',
  },
  {
    id: 'bridge-wait-greet',
    category: 'bridge',
    topic: 'sapa-tap',
    topicLabel: 'Bridge: Sapa Masuk + Tap Layar',
    text: 'Oke ditunggu sebentar ya kak! Selamat datang juga buat yang baru join live, yuk tap-tap layar dan ramein komentarnya.',
    spokenText:
      'Oke ditunggu sebentar ya kak! Selamat datang juga buat yang baru join live, yuk tap-tap layar dan ramein komentarnya.',
  },
  {
    id: 'bridge-wait-trial',
    category: 'bridge',
    topic: 'produk-tap',
    topicLabel: 'Bridge: Info Coba Gratis',
    text: 'Siap kak sebentar ya! Sambil nunggu, buat yang baru masuk live ingat ya di sini bisa coba gratis dulu pakai data sendiri sebelum bayar.',
    spokenText:
      'Siap kak sebentar ya! Sambil nunggu, buat yang baru masuk live ingat ya di sini bisa coba gratis dulu pakai data sendiri sebelum bayar.',
  },
  {
    id: 'bridge-wait-edit',
    category: 'bridge',
    topic: 'produk-tanya',
    topicLabel: 'Bridge: Info Bebas Edit',
    text: 'Oke aku cekin dulu ya kak! Yang lain boleh sambil tanya tema apa saja di komentar, nanti bebas ganti tema juga lewat HP.',
    spokenText:
      'Oke aku cekin dulu ya kak! Yang lain boleh sambil tanya tema apa saja di komentar, nanti bebas ganti tema juga lewat HP.',
  },

  // === GREET CLIPS (5 variasi sapa penonton masuk gerai - hemat token TTS) ===
  {
    id: 'greet-welcome-1',
    category: 'greet',
    topic: 'sapa',
    topicLabel: 'Sapa Tamu Masuk 1',
    text: 'Halo kak, selamat datang di gerai Groovy Media! Yuk silakan lihat-lihat dulu, boleh langsung tanya-tanya tema di komentar ya.',
    spokenText:
      'Halo kak, selamat datang di gerai Groovy Media! Yuk silakan lihat-lihat dulu, boleh langsung tanya-tanya tema di komentar ya.',
  },
  {
    id: 'greet-welcome-2',
    category: 'greet',
    topic: 'sapa',
    topicLabel: 'Sapa Tamu Masuk 2',
    text: 'Selamat bergabung di live kak! Sambil tap-tap layar, lagi cari tema undangan konsep apa nih, adat, minimalis, atau 3D?',
    spokenText:
      'Selamat bergabung di live kak! Sambil tap-tap layar, lagi cari tema undangan konsep apa nih, adat, minimalis, atau tiga D?',
  },
  {
    id: 'greet-welcome-3',
    category: 'greet',
    topic: 'sapa',
    topicLabel: 'Sapa Tamu Masuk 3',
    text: 'Hai kak, senang banget mampir ke live Groovy Media! Di sini ada seratus lebih tema mulai 40 ribuan dan bisa coba gratis dulu loh.',
    spokenText:
      'Hai kak, senang banget mampir ke live Groovy Media! Di sini ada seratus lebih tema mulai empat puluh ribuan dan bisa coba gratis dulu loh.',
  },
  {
    id: 'greet-welcome-4',
    category: 'greet',
    topic: 'sapa',
    topicLabel: 'Sapa Tamu Masuk 4',
    text: 'Halo selamat datang kak! Jangan sungkan tanya harga, fitur, atau minta sepil contoh tema di layar HP ya, tinggal ketik di komentar.',
    spokenText:
      'Halo selamat datang kak! Jangan sungkan tanya harga, fitur, atau minta sepil contoh tema di layar HP ya, tinggal ketik di komentar.',
  },
  {
    id: 'greet-welcome-5',
    category: 'greet',
    topic: 'sapa',
    topicLabel: 'Sapa Tamu Masuk 5',
    text: 'Wah ada tamu baru masuk nih, selamat datang ya kak! Yuk bantu tap-tap layar dan boleh tanya-tanya seputar undangan digital di komentar.',
    spokenText:
      'Wah ada tamu baru masuk nih, selamat datang ya kak! Yuk bantu tap-tap layar dan boleh tanya-tanya seputar undangan digital di komentar.',
  },

  // === FAQ & CASUAL CLIPS (12 variasi jawaban instan hemat token) ===
  {
    id: 'faq-harga-paket',
    category: 'faq',
    topic: 'produk',
    topicLabel: 'FAQ: Harga & Paket',
    cardId: 'harga-paket',
    text: 'Paketnya mulai Silver 40 ribu aktif 60 hari untuk 100 tamu, Gold 100 ribu untuk 250 tamu plus galeri foto video, sampai Platinum 200 ribu untuk 500 tamu lengkap tema Diorama 3D dan QR Check-in kak!',
    spokenText:
      'Paketnya mulai Silver empat puluh ribu aktif enam puluh hari untuk seratus tamu, Gold seratus ribu untuk dua ratus lima puluh tamu plus galeri foto video, sampai Platinum dua ratus ribu untuk lima ratus tamu lengkap tema Diorama tiga D dan QR Check-in kak!',
  },
  {
    id: 'faq-cara-order',
    category: 'faq',
    topic: 'produk',
    topicLabel: 'FAQ: Cara Order',
    cardId: 'cara-order',
    text: 'Cara ordernya praktis banget kak! Klik tautan di profil akun kami, isi form singkat, bisa coba gratis pakai data sendiri dulu, lalu bayar QRIS atau Virtual Account langsung aktif otomatis.',
    spokenText:
      'Cara ordernya praktis banget kak! Klik tautan di profil akun kami, isi form singkat, bisa coba gratis pakai data sendiri dulu, lalu bayar QRIS atau Virtual Account langsung aktif otomatis.',
  },
  {
    id: 'faq-coba-gratis',
    category: 'faq',
    topic: 'produk',
    topicLabel: 'FAQ: Coba Gratis',
    cardId: 'coba-gratis',
    text: 'Bisa banget coba gratis dulu kak! Kakak tinggal daftar pakai data acara sendiri dan tes semua temanya gratis, kalau sudah sreg dengan tampilannya baru lanjut pilih paket dan bayar.',
    spokenText:
      'Bisa banget coba gratis dulu kak! Kakak tinggal daftar pakai data acara sendiri dan tes semua temanya gratis, kalau sudah sreg dengan tampilannya baru lanjut pilih paket dan bayar.',
  },
  {
    id: 'faq-katalog-tema',
    category: 'faq',
    topic: 'produk',
    topicLabel: 'FAQ: Katalog 100++ Tema',
    cardId: 'katalog-tema',
    text: 'Katalog lengkapnya ada lebih dari seratus tema dari 13 keluarga ya kak, bisa langsung dicek lewat tautan di profil akun kami atau sebut aja konsep yang kakak mau di komentar untuk disepil di layar HP!',
    spokenText:
      'Katalog lengkapnya ada lebih dari seratus tema dari tiga belas keluarga ya kak, bisa langsung dicek lewat tautan di profil akun kami atau sebut aja konsep yang kakak mau di komentar untuk disepil di layar HP!',
  },
  {
    id: 'faq-pembayaran',
    category: 'faq',
    topic: 'produk',
    topicLabel: 'FAQ: Pembayaran Instan',
    cardId: 'pembayaran',
    text: 'Pembayarannya bisa lewat QRIS, Virtual Account, dompet digital, atau transfer bank ya kak, dan undangannya langsung aktif otomatis dalam hitungan detik tanpa perlu tunggu lama!',
    spokenText:
      'Pembayarannya bisa lewat QRIS, Virtual Account, dompet digital, atau transfer bank ya kak, dan undangannya langsung aktif otomatis dalam hitungan detik tanpa perlu tunggu lama!',
  },
  {
    id: 'faq-revisi-edit',
    category: 'faq',
    topic: 'produk',
    topicLabel: 'FAQ: Bebas Revisi & Ganti Tema',
    cardId: 'revisi-edit',
    text: 'Setelah aktif bebas revisi kapan saja dari HP kak, mulai ubah teks, foto, jadwal, peta lokasi, sampai ganti tema lain tanpa perlu isi ulang data dan tanpa biaya tambahan!',
    spokenText:
      'Setelah aktif bebas revisi kapan saja dari HP kak, mulai ubah teks, foto, jadwal, peta lokasi, sampai ganti tema lain tanpa perlu isi ulang data dan tanpa biaya tambahan!',
  },
  {
    id: 'faq-privasi-syari',
    category: 'faq',
    topic: 'produk',
    topicLabel: 'FAQ: Mode Tanpa Foto & Syar\'i',
    cardId: 'privasi-syari',
    text: 'Bisa banget untuk konsep syar\'i kak! Tersedia Mode Tanpa Foto dengan inisial elegan, musik latar bisa dimatikan dari dashboard, plus ada kunci PIN tamu dan mode privat anti-forward.',
    spokenText:
      'Bisa banget untuk konsep syari kak! Tersedia Mode Tanpa Foto dengan inisial elegan, musik latar bisa dimatikan dari dashboard, plus ada kunci PIN tamu dan mode privat anti-forward.',
  },
  {
    id: 'faq-acara-lain',
    category: 'faq',
    topic: 'produk',
    topicLabel: 'FAQ: Acara Non-Nikah',
    cardId: 'acara-lain',
    text: 'Selain pernikahan dan lamaran, di Groovy Media juga tersedia preset untuk ulang tahun, aqiqah, khitan, wisuda, anniversary, sampai grand opening bisnis ya kak!',
    spokenText:
      'Selain pernikahan dan lamaran, di Groovy Media juga tersedia preset untuk ulang tahun, aqiqah, khitan, wisuda, anniversary, sampai grand opening bisnis ya kak!',
  },
  {
    id: 'faq-tamu-amplop',
    category: 'faq',
    topic: 'produk',
    topicLabel: 'FAQ: Tamu, Excel & Amplop',
    cardId: 'tamu-wa-amplop',
    text: 'Bisa import daftar tamu dari Excel atau CSV kak, kirim pesan undangan otomatis pakai nama tamu, sudah lengkap Amplop Digital, buku ucapan RSVP, dan QR Check-in di paket Platinum.',
    spokenText:
      'Bisa import daftar tamu dari Excel atau CSV kak, kirim pesan undangan otomatis pakai nama tamu, sudah lengkap Amplop Digital, buku ucapan RSVP, dan QR Check-in di paket Platinum.',
  },
  {
    id: 'casual-salam-halo',
    category: 'casual',
    topic: 'sapa-tanya',
    topicLabel: 'Obrolan: Salam & Halo',
    text: 'Halo kak, selamat datang di live Groovy Media! Lagi cari undangan digital konsep apa nih? Yuk tulis di komentar, sambil bantu tap-tap layarnya ya kak!',
    spokenText:
      'Halo kak, selamat datang di live Groovy Media! Lagi cari undangan digital konsep apa nih? Yuk tulis di komentar, sambil bantu tap-tap layarnya ya kak!',
  },
  {
    id: 'casual-jualan',
    category: 'casual',
    topic: 'produk',
    topicLabel: 'Obrolan: Ini Jualan Apa?',
    cardId: 'katalog-tema',
    text: 'Iya kak, di sini kita layanan undangan digital siap pakai dengan lebih dari seratus tema dari minimalis, adat, sampai diorama 3D, harga mulai 40 ribuan dan bisa coba gratis dulu!',
    spokenText:
      'Iya kak, di sini kita layanan undangan digital siap pakai dengan lebih dari seratus tema dari minimalis, adat, sampai diorama tiga D, harga mulai empat puluh ribuan dan bisa coba gratis dulu!',
  },
  {
    id: 'casual-pujian-makasih',
    category: 'casual',
    topic: 'tap-tanya',
    topicLabel: 'Obrolan: Pujian & Terima Kasih',
    text: 'Makasih banyak ya kak! Jangan lupa bantu tap-tap layar dan like live-nya, kalau mau lihat tema lain atau tanya fitur undangan tinggal tulis di komentar aja ya.',
    spokenText:
      'Makasih banyak ya kak! Jangan lupa bantu tap-tap layar dan like live nya, kalau mau lihat tema lain atau tanya fitur undangan tinggal tulis di komentar aja ya.',
  },
  // === BATTLE MODE CLIPS (7 variasi suara khusus saat Perang 2 Tema) ===
  {
    id: 'battle-hype-open',
    category: 'battle',
    topic: 'battle',
    topicLabel: 'Battle: Pembuka Perang 2 Tema',
    text: 'Perang tema dimulai kak! Lihat dua tema di layar HP atas dan bawah, bagusan nomor 1 atau nomor 2 nih? Langsung komen angka 1 atau 2 sekarang!',
    spokenText:
      'Perang tema dimulai kak! Lihat dua tema di layar H P atas dan bawah, bagusan nomor satu atau nomor dua nih? Langsung komen angka satu atau dua sekarang!',
  },
  {
    id: 'battle-hype-vote',
    category: 'battle',
    topic: 'battle',
    topicLabel: 'Battle: Ajak Vote 1 atau 2',
    text: 'Ayo dukung tema favorit kamu kak! Ketik angka 1 untuk tema atas, atau angka 2 untuk tema bawah di kolom komentar, sambil tap-tap layarnya biar tim kamu menang!',
    spokenText:
      'Ayo dukung tema favorit kamu kak! Ketik angka satu untuk tema atas, atau angka dua untuk tema bawah di kolom komentar, sambil tap-tap layarnya biar tim kamu menang!',
  },
  {
    id: 'battle-hype-compare',
    category: 'battle',
    topic: 'battle',
    topicLabel: 'Battle: Bandingkan Desain',
    text: 'Skor battle lagi seru banget nih! Coba bandingin warna, desain, dan animasi tema nomor 1 di atas versus nomor 2 di bawah, mana yang paling cocok buat acaramu kak?',
    spokenText:
      'Skor battle lagi seru banget nih! Coba bandingin warna, desain, dan animasi tema nomor satu di atas versus nomor dua di bawah, mana yang paling cocok buat acaramu kak?',
  },
  {
    id: 'battle-hype-newcomer',
    category: 'battle',
    topic: 'battle',
    topicLabel: 'Battle: Ajak Penonton Baru Vote',
    text: 'Yang baru masuk live merapat yuk! Kita lagi adu dua tema undangan digital di layar HP, tinggal tulis angka 1 atau 2 di komentar buat vote tema paling keren!',
    spokenText:
      'Yang baru masuk live merapat yuk! Kita lagi adu dua tema undangan digital di layar H P, tinggal tulis angka satu atau dua di komentar buat vote tema paling keren!',
  },
  {
    id: 'battle-hype-neck',
    category: 'battle',
    topic: 'battle',
    topicLabel: 'Battle: Skor Kejar-Kejaran',
    text: 'Wah poinnya kejar-kejaran banget nih kak! Satu komentar kamu menentukan juara battle hari ini, buruan ketik 1 atau 2 sebelum battle-nya ditutup!',
    spokenText:
      'Wah poinnya kejar-kejaran banget nih kak! Satu komentar kamu menentukan juara battle hari ini, buruan ketik satu atau dua sebelum battle nya ditutup!',
  },
  {
    id: 'battle-hype-tap',
    category: 'battle',
    topic: 'battle',
    topicLabel: 'Battle: Hype & Tap Layar',
    text: 'Sambil vote tim 1 atau tim 2 di komentar, yuk bantu tap-tap layar dan kasih love-nya kak biar suasana perang tema di panggung makin rame dan meriah!',
    spokenText:
      'Sambil vote tim satu atau tim dua di komentar, yuk bantu tap-tap layar dan kasih love nya kak biar suasana perang tema di panggung makin rame dan meriah!',
  },
  {
    id: 'battle-hype-promo',
    category: 'battle',
    topic: 'battle',
    topicLabel: 'Battle: Dua-Duanya Bisa Coba Gratis',
    text: 'Dua-duanya kece banget ya kak, undangan digital mulai 40 ribuan dan bisa dicoba gratis dulu! Tapi hari ini harus ada juaranya: tim 1 atau tim 2 nih? Komen yuk!',
    spokenText:
      'Dua-duanya kece banget ya kak, undangan digital mulai empat puluh ribuan dan bisa dicoba gratis dulu! Tapi hari ini harus ada juaranya: tim satu atau tim dua nih? Komen yuk!',
  },
  // === FAMILY PITCH CLIPS (13 variasi suara menjelaskan keunggulan tiap keluarga tema & produk Groovy Media) ===
  {
    id: 'spill-lux-series',
    category: 'spill',
    topic: 'produk',
    topicLabel: 'Spill Keluarga: Lux Series',
    text: 'Ini koleksi keluarga Lux Series kak! Keunggulannya desain minimalis bersih, ringan dibuka semua HP tanpa install aplikasi, mendukung Mode Tanpa Foto pakai inisial syar-i, dan paling hemat mulai 40 ribuan. Bisa coba gratis dulu di bio!',
    spokenText:
      'Ini koleksi keluarga Lux Series kak! Keunggulannya desain minimalis bersih, ringan dibuka semua H P tanpa install aplikasi, mendukung Mode Tanpa Foto pakai inisial syari, dan paling hemat mulai empat puluh ribuan. Bisa coba gratis dulu di bio!',
  },
  {
    id: 'spill-royal-classic',
    category: 'spill',
    topic: 'produk',
    topicLabel: 'Spill Keluarga: Royal Classic',
    text: 'Lagi tampil tema dari keluarga Royal Classic nih! Unggul di nuansa klasik mewah, floral elegan, hingga buku undangan lipat yang formal untuk resepsi gedung. Lengkap galeri foto, video, musik custom, dan amplop nol persen potongan!',
    spokenText:
      'Lagi tampil tema dari keluarga Royal Classic nih! Unggul di nuansa klasik mewah, floral elegan, hingga buku undangan lipat yang formal untuk resepsi gedung. Lengkap galeri foto, video, musik custom, dan amplop nol persen potongan!',
  },
  {
    id: 'spill-traditional',
    category: 'spill',
    topic: 'produk',
    topicLabel: 'Spill Keluarga: Traditional Adat',
    text: 'Ini keluarga Traditional Adat Nusantara kak! Keunggulannya detail ornamen budaya asli seperti Jawa, Wayang, Sunda, Bali, Minang, sampai Shuang Xi tetap terasa megah tapi praktis dibagikan lewat link, dan bebas edit kapan saja dari HP!',
    spokenText:
      'Ini keluarga Traditional Adat Nusantara kak! Keunggulannya detail ornamen budaya asli seperti Jawa, Wayang, Sunda, Bali, Minang, sampai Shuang Xi tetap terasa megah tapi praktis dibagikan lewat link, dan bebas edit kapan saja dari H P!',
  },
  {
    id: 'spill-ig-story',
    category: 'spill',
    topic: 'produk',
    topicLabel: 'Spill Keluarga: IG Story',
    text: 'Sekarang kita lagi sepil keluarga IG Story kak! Keunggulannya format layar penuh vertikal yang tinggal tap atau geser per slide ala Instagram Story, kekinian banget buat anak muda, plus ada variasi Islami tanpa foto. Promo 79 ribu!',
    spokenText:
      'Sekarang kita lagi sepil keluarga I G Story kak! Keunggulannya format layar penuh vertikal yang tinggal tap atau geser per slide ala Instagram Story, kekinian banget buat anak muda, plus ada variasi Islami tanpa foto. Promo tujuh puluh sembilan ribu!',
  },
  {
    id: 'spill-social-platform',
    category: 'spill',
    topic: 'produk',
    topicLabel: 'Spill Keluarga: Social & Platform',
    text: 'Ini dia keluarga Social & Platform yang paling sering viral! Keunggulannya konsep parodi aplikasi populer seperti Netflix, Spotify, TikTok, sampai WhatsApp yang interaktif dan bikin tamu senyum pas buka undangan. Bisa coba gratis dulu!',
    spokenText:
      'Ini dia keluarga Social and Platform yang paling sering viral! Keunggulannya konsep parodi aplikasi populer seperti Netflix, Spotify, TikTok, sampai WhatsApp yang interaktif dan bikin tamu senyum pas buka undangan. Bisa coba gratis dulu!',
  },
  {
    id: 'spill-sketch-journey',
    category: 'spill',
    topic: 'produk',
    topicLabel: 'Spill Keluarga: Sketch Journey',
    text: 'Lagi lihat tema keluarga Sketch Journey kak! Keunggulannya ilustrasi sketsa tangan, cat air, dan peta perangko yang puitis serta artistik banget buat menceritakan kisah cinta kalian, beda dari template kaku. Bebas edit dan ganti tema kapan saja!',
    spokenText:
      'Lagi lihat tema keluarga Sketch Journey kak! Keunggulannya ilustrasi sketsa tangan, cat air, dan peta perangko yang puitis serta artistik banget buat menceritakan kisah cinta kalian, beda dari template kaku. Bebas edit dan ganti tema kapan saja!',
  },
  {
    id: 'spill-pocket-pop',
    category: 'spill',
    topic: 'produk',
    topicLabel: 'Spill Keluarga: Pocket Pop',
    text: 'Ini tema gemas dari keluarga Pocket Pop! Keunggulannya konsep gadget retro seperti konsol saku dan Tamagotchi dengan tombol interaktif yang seru diklik tamu, cocok buat pasangan muda atau acara ultah. Harga promo 79 ribu di paket Gold!',
    spokenText:
      'Ini tema gemas dari keluarga Pocket Pop! Keunggulannya konsep gadget retro seperti konsol saku dan Tamagotchi dengan tombol interaktif yang seru diklik tamu, cocok buat pasangan muda atau acara ultah. Harga promo tujuh puluh sembilan ribu di paket Gold!',
  },
  {
    id: 'spill-vintage-retro',
    category: 'spill',
    topic: 'produk',
    topicLabel: 'Spill Keluarga: Vintage & Retro',
    text: 'Yang tampil ini keluarga Vintage & Retro kak! Keunggulannya nuansa koran klasik, polaroid scrapbook, hingga kaset vinyl berputar yang estetik banget memajang foto prewedding lengkap lagu favorit sendiri. Prosesnya instan hitungan detik!',
    spokenText:
      'Yang tampil ini keluarga Vintage and Retro kak! Keunggulannya nuansa koran klasik, polaroid scrapbook, hingga kaset vinyl berputar yang estetik banget memajang foto prewedding lengkap lagu favorit sendiri. Prosesnya instan hitungan detik!',
  },
  {
    id: 'spill-playful',
    category: 'spill',
    topic: 'produk',
    topicLabel: 'Spill Keluarga: Playful',
    text: 'Ini keluarga Playful yang penuh warna dan animasi ceria kak! Keunggulannya selain unik untuk nikahan berkonsep fun, paling laris juga dipakai buat undangan ulang tahun anak, khitanan, hingga aqiqah. Bisa dicoba gratis dulu pakai data sendiri!',
    spokenText:
      'Ini keluarga Playful yang penuh warna dan animasi ceria kak! Keunggulannya selain unik untuk nikahan berkonsep fun, paling laris juga dipakai buat undangan ulang tahun anak, khitanan, hingga aqiqah. Bisa dicoba gratis dulu pakai data sendiri!',
  },
  {
    id: 'spill-game-sport',
    category: 'spill',
    topic: 'produk',
    topicLabel: 'Spill Keluarga: Game & Sport',
    text: 'Buat pecinta game dan bola, ini keluarga Game & Sport kak! Keunggulannya menghadirkan nuansa arena game dan stadion klub favorit secara personal, bikin undangan kalian langsung mencuri perhatian teman satu hobi. Cek katalog di bio!',
    spokenText:
      'Buat pecinta game dan bola, ini keluarga Game and Sport kak! Keunggulannya menghadirkan nuansa arena game dan stadion klub favorit secara personal, bikin undangan kalian langsung mencuri perhatian teman satu hobi. Cek katalog di bio!',
  },
  {
    id: 'spill-diorama-3d',
    category: 'spill',
    topic: 'produk',
    topicLabel: 'Spill Keluarga: Diorama 3D',
    text: 'Nah ini primadona keluarga Diorama 3D kak! Keunggulannya dunia miniatur tiga dimensi yang bisa diputar 360 derajat langsung di browser HP tanpa aplikasi tambahan, masuk paket Platinum aktif 180 hari, 500 tamu, 20 foto, plus QR Check-in!',
    spokenText:
      'Nah ini primadona keluarga Diorama tiga D kak! Keunggulannya dunia miniatur tiga dimensi yang bisa diputar tiga ratus enam puluh derajat langsung di browser H P tanpa aplikasi tambahan, masuk paket Platinum aktif seratus delapan puluh hari, lima ratus tamu, dua puluh foto, plus Q R Check in!',
  },
  {
    id: 'spill-interactive-room',
    category: 'spill',
    topic: 'produk',
    topicLabel: 'Spill Keluarga: Interactive Room',
    text: 'Ini dia keluarga Interactive Room tiga dimensi kak! Keunggulannya tamu serasa masuk langsung ke ruangan adat atau arsitektur negara seperti Bali, Jawa, Jepang, sampai Maroko lengkap efek lampu dan ganti sudut kamera. Masuk paket Platinum!',
    spokenText:
      'Ini dia keluarga Interactive Room tiga dimensi kak! Keunggulannya tamu serasa masuk langsung ke ruangan adat atau arsitektur negara seperti Bali, Jawa, Jepang, sampai Maroko lengkap efek lampu dan ganti sudut kamera. Masuk paket Platinum!',
  },
  {
    id: 'spill-story-canvas',
    category: 'spill',
    topic: 'produk',
    topicLabel: 'Spill Keluarga: Story Canvas',
    text: 'Lagi tampil keluarga Story Canvas yang paling sinematik kak! Keunggulannya kamera meluncur mulus antar adegan ilustrasi tiga dimensi bak film pendek interaktif seperti Kyoto, Eiffel, hingga Makkah, di paket Platinum 180 hari dan 500 tamu!',
    spokenText:
      'Lagi tampil keluarga Story Canvas yang paling sinematik kak! Keunggulannya kamera meluncur mulus antar adegan ilustrasi tiga dimensi bak film pendek interaktif seperti Kyoto, Eiffel, hingga Makkah, di paket Platinum seratus delapan puluh hari dan lima ratus tamu!',
  },
];

function computeScriptHash(item, { voice, sellingChannel }) {
  return crypto
    .createHash('sha1')
    .update(`${voice || 'default'}|${sellingChannel || 'bio'}|${item.spokenText || item.text}`)
    .digest('hex')
    .slice(0, 12);
}

const THEME_OR_COMPLEX_WORDS = [
  'tema', 'sepil', 'spill', 'lihat', 'tampil', 'buka', 'putar', 'puter',
  'bagian', 'mempelai', 'pengantin', 'akad', 'resepsi', 'galeri', 'kisah',
  'jawa', 'sunda', 'bali', 'minang', 'padang', 'batak', 'betawi', 'chinese',
  'imlek', 'wayang', 'joglo', 'pendopo', 'roblox', 'masjid', 'mihrab', 'makkah',
  'netflix', 'spotify', 'diorama', '3d', 'room', 'kamar', 'canvas', 'royal',
  'lux', 'vintage', 'retro', 'playful', 'sketch', 'game', 'bola', 'islami',
  'muslim', 'ig story', 'story', 'best seller', 'rekomendasi', 'favorit',
  'laris', 'keluarga', 'kategori', 'nomor', 'nomer', 'paling murah', 'termurah',
  'beda paket', 'bedanya', 'perbandingan', 'cod', 'paylater', 'dp', 'refund',
  'penipu', 'tipu', 'ketipu', 'amanah', 'terpercaya', 'slot', 'judi',
  'berapa lama', 'lama jadi', 'kapan jadi', 'gaptek', 'ribet', 'susah',
  'aplikasi', 'download', 'install', 'iphone', 'android', 'watermark',
  'foto', 'galeri', 'video', 'warna', 'request', 'bahasa', 'inggris',
  'tunda', 'ditunda', 'undur', 'diundur', 'reschedule', 'ubah', 'diubah',
  'hapus', 'sembunyi', 'sembunyikan', 'cetak', 'kertas',
  'domain', 'mahal', 'promo', 'diskon', 'lebih murah', 'tema lain', 'yang lain',
  'peta', 'maps', 'lokasi', 'arah', 'countdown', 'kalender', 'potongan', 'fee',
  'uang', 'sesi', 'vip', 'kepada', 'layar sapa', 'scan', 'ucapan', 'partikel',
  'animasi', 'masa aktif', 'mulai aktif', 'bulan depan', '79', '149', '100', '200',
  'selain nikah', 'ulang tahun', 'aqiqah', 'khitan', 'wisuda', 'lamaran',
  'grand opening', 'cafe', 'bisnis', 'anak', 'berikutnya', 'lagi',
  'keunggulan', 'kelebihan', 'dibanding', 'mending', 'berat', 'lemot', 'kentang',
];

const FAQ_CLIP_BY_CARD_ID = {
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

export class DefaultVoiceManager {
  constructor({
    defaultsDir,
    sellingChannel = 'bio',
    safeMode = true,
    ttsVoice = 'Kore',
  }) {
    this.defaultsDir = defaultsDir;
    this.manifestPath = path.join(defaultsDir, 'manifest.json');
    this.sellingChannel = sellingChannel;
    this.safeMode = safeMode;
    this.ttsVoice = ttsVoice;
    this.isGenerating = false;

    if (!fs.existsSync(this.defaultsDir)) {
      fs.mkdirSync(this.defaultsDir, { recursive: true });
    }
  }

  #readManifest() {
    try {
      if (fs.existsSync(this.manifestPath)) {
        return JSON.parse(fs.readFileSync(this.manifestPath, 'utf-8'));
      }
    } catch {
      // Ignore corrupt manifest and rebuild cleanly
    }
    return { clips: {} };
  }

  #writeManifest(manifest) {
    fs.writeFileSync(this.manifestPath, JSON.stringify(manifest, null, 2));
  }

  getAllClips() {
    const manifest = this.#readManifest();
    return DEFAULT_VOICE_SCRIPTS.map((item) => {
      const filename = `${item.id}.wav`;
      const filePath = path.join(this.defaultsDir, filename);
      const exists = fs.existsSync(filePath) && fs.statSync(filePath).size > 1024;
      const safeText = sanitizeReplyForTikTokLive(item.text, {
        sellingChannel: this.sellingChannel,
        safeMode: this.safeMode,
      });
      const expectedHash = computeScriptHash(item, {
        voice: this.ttsVoice,
        sellingChannel: this.sellingChannel,
      });
      const recordedHash = manifest.clips?.[item.id]?.hash || '';

      return {
        ...item,
        text: safeText,
        filename,
        filePath,
        audioUrl: exists ? `/audio/defaults/${filename}` : null,
        ready: exists,
        stale: exists && recordedHash !== expectedHash,
      };
    });
  }

  getReadyClips(category = null, topicFilter = null) {
    return this.getAllClips().filter((c) => {
      if (!c.ready) return false;
      if (category && c.category !== category) return false;
      if (topicFilter && !c.topic.includes(topicFilter)) return false;
      return true;
    });
  }

  pickNextClip(category, lastClipId = '', topicFilter = null) {
    const ready = this.getReadyClips(category, topicFilter);
    const pool = ready.length > 0
      ? ready
      : this.getAllClips().filter((c) => (!category || c.category === category) && (!topicFilter || c.topic.includes(topicFilter)));

    if (pool.length === 0) return null;
    if (pool.length === 1) return pool[0];

    const filtered = pool.filter((c) => c.id !== lastClipId);
    const candidates = filtered.length > 0 ? filtered : pool;
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  getClipById(id) {
    return this.getAllClips().find((c) => c.id === id) || null;
  }

  getClipForThemeCategory(category) {
    const info = getThemeFamilyInfo(category);
    if (info?.clipId) {
      const clip = this.getClipById(info.clipId);
      if (clip) return clip;
    }
    return this.getClipById('idle-product-overview-1');
  }

  /**
   * Zero-token instant reply matcher for clear single-topic FAQ & casual comments.
   * Returns null for theme requests, multi-part questions, activeChoices follow-ups,
   * or nuanced objections so Gemini LLM handles those with full context.
   */
  matchInstantReply(comment, { activeChoices = null, faqMdPath = null } = {}) {
    const raw = String(comment || '').trim();
    if (!raw || raw.length > 90) return null;

    // If theme picker is open on phone, let full AI handle follow-ups ("nomor 2", "yang murah", etc.)
    if (activeChoices && Array.isArray(activeChoices.themes) && activeChoices.themes.length > 1) {
      return null;
    }

    const sensitive = classifySensitiveComment(raw);
    if (sensitive.isProfanity || sensitive.isDisallowedEvent || sensitive.isScamTrust || sensitive.isRefund || sensitive.isOffPlatformBait) {
      return null;
    }

    const q = normalizeCommentText(raw);
    if (THEME_OR_COMPLEX_WORDS.some((w) => hasKeywordMatch(q, w))) {
      return null;
    }

    // Avoid hijacking multi-part questions
    const qMarks = (raw.match(/\?/g) || []).length;
    if (qMarks > 1 || /\b(dan|sama|sm|plus|terus|trs)\b/.test(q)) {
      return null;
    }

    // 1. Check casual greetings / small talk
    const casual = matchCasualConversation(q, 'kak');
    if (casual.leadPart) {
      if (hasKeywordMatch(q, 'jualan') || hasKeywordMatch(q, 'jual apa') || hasKeywordMatch(q, 'live apa')) {
        const clip = this.getClipById('casual-jualan');
        if (clip?.audioUrl) return { clip, cardId: clip.cardId || null };
      }
      return null;
    }

    if (casual.chitchatFallback) {
      if (hasKeywordMatch(q, 'makasih') || hasKeywordMatch(q, 'terima kasih') || hasKeywordMatch(q, 'keren') || hasKeywordMatch(q, 'bagus') || hasKeywordMatch(q, 'mantap')) {
        const clip = this.getClipById('casual-pujian-makasih');
        if (clip?.audioUrl) return { clip, cardId: null };
      }
      if (hasKeywordMatch(q, 'assalamualaikum') || hasKeywordMatch(q, 'halo') || hasKeywordMatch(q, 'hai') || /^(p|tes|test|pagi|siang|sore|malam)(\s+kak)?$/.test(q)) {
        const clip = this.getClipById('casual-salam-halo');
        if (clip?.audioUrl) return { clip, cardId: null };
      }
      return null;
    }

    // 2. Check clear single FAQ intent
    if (faqMdPath) {
      const matched = matchFaqCards(faqMdPath, raw, 2);
      if (matched.length === 1) {
        const card = matched[0];
        if (this.sellingChannel === 'tiktok_shop' && card.id === 'kontak-bio') return null;
        const clipId = FAQ_CLIP_BY_CARD_ID[card.id];
        const clip = clipId ? this.getClipById(clipId) : null;
        if (clip?.audioUrl) {
          return { clip, cardId: card.id };
        }
      }
    }

    return null;
  }

  /**
   * Generate missing or stale default voice WAV clips using Gemini AI TTS.
   */
  async ensureGenerated(ai, { force = false, onProgress = null } = {}) {
    if (!ai || !ai.isConfigured()) {
      return { generated: 0, skipped: DEFAULT_VOICE_SCRIPTS.length, errors: [] };
    }
    if (this.isGenerating) {
      return { generated: 0, skipped: 0, errors: ['Proses generate sedang berjalan.'] };
    }

    this.isGenerating = true;
    const manifest = this.#readManifest();
    if (!manifest.clips || typeof manifest.clips !== 'object') {
      manifest.clips = {};
    }

    let generated = 0;
    let skipped = 0;
    const errors = [];

    try {
      for (const item of DEFAULT_VOICE_SCRIPTS) {
        const filename = `${item.id}.wav`;
        const filePath = path.join(this.defaultsDir, filename);
        const expectedHash = computeScriptHash(item, {
          voice: this.ttsVoice,
          sellingChannel: this.sellingChannel,
        });
        const exists = fs.existsSync(filePath) && fs.statSync(filePath).size > 1024;
        const upToDate = exists && manifest.clips[item.id]?.hash === expectedHash;

        if (upToDate && !force) {
          skipped += 1;
          continue;
        }

        const safeSpoken = sanitizeReplyForTikTokLive(item.spokenText || item.text, {
          sellingChannel: this.sellingChannel,
          safeMode: this.safeMode,
        });

        try {
          await ai.synthesizeSpeechToFile(safeSpoken, filePath);
          manifest.clips[item.id] = {
            hash: expectedHash,
            voice: this.ttsVoice,
            sellingChannel: this.sellingChannel,
            updatedAt: new Date().toISOString(),
          };
          this.#writeManifest(manifest);
          generated += 1;
          if (onProgress) onProgress({ id: item.id, status: 'ok', generated, total: DEFAULT_VOICE_SCRIPTS.length });
        } catch (err) {
          errors.push(`${item.id}: ${err.message}`);
          if (onProgress) onProgress({ id: item.id, status: 'error', error: err.message });
          if (err?.isQuota || /\b429\b|rate limit|quota/i.test(String(err?.message || ''))) {
            break;
          }
        }
      }
    } finally {
      this.isGenerating = false;
    }

    return { generated, skipped, errors };
  }
}
