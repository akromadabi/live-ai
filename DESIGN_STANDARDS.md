# Standar Desain UI & 3D — Gerai Live AI Siapp.in

Dokumen ini menjadi pedoman wajib untuk seluruh tampilan panggung live (`stage.html`), kartu info melayang (`faq-popups.md`), dan elemen overlay di proyek `tiktok-live-ai`.

---

## 1. Larangan Mutlak (Anti-AI-Slop)
1. **DILARANG memakai kartu dark-indigo / ungu neon generik** (`#1e1b4b`, gradasi ungu-biru gelap + border emas tipis berpendar + backdrop blur generik).
2. **DILARANG memakai emoji mentah** (`⚡`, `🎨`, `🎁`, `💎`) sebagai ikon UI kartu. Selalu gunakan **ikon SVG vector tipis/rapi** yang warnanya menyatu dengan palet.
3. **DILARANG memakai panah ASCII (`->`) atau peluru ganda (`• 1. ...`)** di dalam teks UI. Gunakan indikator angka atau ikon ceklis yang bersih.
4. **DILARANG memberi bezel emas/warna aksen pada bingkai HP.** Mengacu pada standar `video cozy 3d.md`, **bezel HP wajib Hitam Matte (`#18181b` / `#09090b`)** agar netral terhadap 98+ tema undangan.
5. **DILARANG memakai bayangan neon kabur (`box-shadow: 0 0 25px ...`).** Gunakan bayangan fisik 3D tegas (*hard tactile shadow*) ala kerajinan kertas & kayu.

---

## 2. Sistem Desain Acuan: *Cozy Pastoral Wooden Stationery*
Diadopsi langsung dari tema unggulan `app.siapp.in` (`cozy-home/style.css`):

### Tipografi
- **Display / Judul:** `Fredoka` (tebal, ramah, bergaya mainan/butik taktil)
- **Body / Deskripsi:** `Nunito` (bersih, mudah dibaca di layar HP TikTok)
- **Aksen Editorial:** `Lora` (italic serif untuk sentuhan elegan undangan)

### Palet Warna
- **Kertas Parchment (Kartu & Dialog):** `#fcf6e6` & `#fdf9ee`, dengan garis jahitan putus-putus (*stitched border*) `1.5px dashed #d6cab0`.
- **Kayu Ukir (Bingkai & Plakat):** `#8c5227` (utama), `#a36434` (terang), `#693c18` (border & hard shadow `0 4px 0 #693c18`).
- **Tinta Teks (Kontras Hangat):** `#5a3214` / `#693c18` (judul & isi), `#8c5227` (sekunder).
- **Aksen Pastoral:**
  - **Sage Green:** `#739144` / `#556e2f` (badge aktif, nomor langkah, rumput taman)
  - **Dusty Rose / Wax Seal:** `#de8c88` / `#d86468` (pin segel lilin kartu, titik live)
  - **Sky Stamp:** `#f5fcff` + border `#63aecb` + shadow `#3d7d96` (stempel miring pojok kartu)
  - **Honey Gold:** `#ffda73` / `#e8b84b` (aksen pita hangat)
- **Bingkai HP Mockup (Wajib 3D Hardware Frame dari `PhoneMockupStage.jsx`):**
  - Wajib menggunakan *brushed titanium + deep-black OLED bezel* (`#696e79` → `#131418`, OLED `#050507`), sudut *squircle* `16.5% / 7.8%`, ekstrusi sasis 3D (`translate3d`), tombol fisik samping (mute, volume, power), Dynamic Island proporsional + lensa kamera safir, kilau kaca softbox diagonal, dan *home indicator* iOS.
  - Dilarang memakai kotak hitam datar kaku atau dudukan balok kayu di bawah HP.

---

## 3. Komponen Wajib Panggung Live (`stage.html`)
1. **Suasana Dunia 3D:** Langit siang pastel cerah (`#bfe7fa` → `#eaf6df` → rumput taman `#7ea14e`) dengan butik kayu hangat, pagar putih mini, batu pijakan menuju pintu masuk, dan pencahayaan sinar matahari lembut — bukan latar ruang gelap.
2. **Kartu Info Melayang (`faq-popups.md`):**
   - Berbentuk **kartu kertas parchment berjahit (`#fdf9ee`)** dengan **pin segel lilin merah muda** di bagian atas, kemiringan organik ringan (`-1deg`), dan **stempel miring** di sudut atas.
   - Menggunakan ikon SVG bersih dan daftar poin bernomor lingkaran sage-green.
3. **Kotak Subtitle Host AI:**
   - Bergaya **kotak dialog Cozy RPG / Animal Crossing**: kertas `#fcf6e6` berbingkai kayu `#8c5227` dengan bayangan padat `#693c18` dan plakat nama Host yang menumpang rapi di tepi kiri atas kotak.
4. **Bubble Pertanyaan Pengunjung 3D:**
   - Menggunakan kertas `#fdf9ee` + border kayu `#693c18` + foto profil bulat berbingkai putih agar menyatu 100% dengan dunia diorama.
