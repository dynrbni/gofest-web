# Gofest Mobile Design System

**Design Read:** Reading this as: Editorial mobile event discovery and ticketing application for Indonesian event-goers, creators, and venue staff, in a clean poster-led editorial style anchored on Gofest Royal Blue `#0052CC`, dial `ENERGY 2 / RHYTHM 2 / MOTION 1`.

**Prinsip inti:** Satu sistem bisnis dengan web, pengalaman mobile yang dirancang ulang secara menyeluruh. Poster acara adalah fokus utama; antarmuka tetap tenang, berkontras tinggi, cepat dipindai dengan satu tangan, dan bebas dari pola desktop yang diperkecil.

---

## 1. Keputusan Visual & Purpose Log (Anti-Slop R-31)

| Keputusan | Nilai | Alasan (Satu Baris) |
|---|---|---|
| Warna brand utama | Royal Blue `#0052CC` (pressed `#003FA6`) | Menjaga pengenalan merek Gofest dari `DESIGN.md` sambil membatasi aksen hanya pada CTA primer, tab aktif, dan fokus. |
| Kanvas & permukaan | `#F7F8FA` background, `#FFFFFF` surface, `#101828` primary ink | Latar abu-abu dingin yang terang membuat poster acara berwarna menonjol tanpa silau putih polos dan tetap lolos WCAG AAA. |
| Tipografi | DM Sans (`400`, `500`, `600`) + `tabular-nums` | Bukaan huruf yang lapang mempermudah pemindaian judul acara, jam WIB, dan nominal IDR pada layar 320dp sampai tablet; bobot 700-900 dihindari agar hierarki tetap editorial. |
| Motif identitas | Pemisah stub tiket berlubang (garis putus-putus + takik halus) & kartu e-ticket datar berlatar QR putih bersih | Memberi ciri khas produk tiket acara tanpa dekorasi berlebih, sekaligus menjaga quiet zone QR tetap mudah dipindai kamera venue. |
| Sistem ikon | `lucide-react-native` outline dengan stroke `1.85` | Satu famili ikon outline yang bobot garisnya seimbang dengan DM Sans 500; dipakai hanya bila membantu identifikasi tindakan atau metadata. |
| Skala radius | `8` small/chip, `12` control/input/button, `16` card, `20` sheet | Variasi radius membedakan input, kartu, dan bottom sheet secara jelas (menghindari semua elemen berbentuk pill). |
| Elevasi & bayangan | Permukaan datar dengan border `#E1E5EC`; bayangan halus hanya pada sticky checkout bar dan bottom sheet | Menjaga ground plane yang stabil dan menggunakan elevasi khusus untuk kontrol yang mengambang di atas konten gulir. |
| Motion (`MOTION 1`) | Transisi 180-240ms, press feedback instan, haptic ringan opsional; hormati `AccessibilityInfo.isReduceMotionEnabled` | Memberi umpan balik taktil dan perpindahan yang jelas tanpa animasi berulang atau loop yang mengganggu keterbacaan. |
| Tema | Light mode baseline; dark mode tokens siap dan teruji kontras (toggle & system-aware tersedia di Akun) | Event discovery berbasis poster paling jernih pada kanvas terang; dukungan dark mode disediakan lengkap tanpa merusak kontras QR (area QR selalu putih murni). |

---

## 2. Palet Warna & Verifikasi Kontras WCAG AA

Seluruh pasangan teks dan komponen diuji secara matematis dengan `contrast-check.py` (WCAG 2.x):

### Light Mode (Baseline)

| Token | Hex | Pasangan Uji | Rasio | Status |
|---|---|---|---|---|
| `brandPrimary` | `#0052CC` | `#FFFFFF` on `#0052CC` | 6.82:1 | PASS (AA/AAA normal) |
| `brandPressed` | `#003FA6` | `#FFFFFF` on `#003FA6` | 9.29:1 | PASS (AAA) |
| `brandSoft` | `#EAF2FF` | `#0052CC` on `#EAF2FF` | 6.06:1 | PASS (AA) |
| `background` | `#F7F8FA` | `#101828` on `#F7F8FA` | 16.70:1 | PASS (AAA) |
| `surface` | `#FFFFFF` | `#101828` on `#FFFFFF` | 17.75:1 | PASS (AAA) |
| `textPrimary` | `#101828` | on `#FFFFFF` / `#F7F8FA` | 17.75 / 16.70:1 | PASS (AAA) |
| `textSecondary` | `#526074` | on `#FFFFFF` / `#F7F8FA` | 6.39 / 6.02:1 | PASS (AA) |
| `border` | `#E1E5EC` | Hairline divider struktur | Dekoratif/struktur | OK |
| `borderInput` | `#8492A6` | Batas kontrol input pada `#FFFFFF` | 3.16:1 | PASS (WCAG 1.4.11 non-text) |
| `success` / `successBg` | `#087A47` / `#ECFDF3` | `#087A47` on `#ECFDF3` | 5.12:1 | PASS (AA) |
| `warning` / `warningBg` | `#A15C00` / `#FFF8EB` | `#A15C00` on `#FFF8EB` | 4.91:1 | PASS (AA) |
| `danger` / `dangerBg` | `#BA2532` / `#FEF2F2` | `#BA2532` on `#FEF2F2` | 5.65:1 | PASS (AA) |

### Dark Mode (System-Aware & Toggle)

| Token | Hex | Pasangan Uji | Rasio | Status |
|---|---|---|---|---|
| `background` | `#10141C` | `#F4F6FA` on `#10141C` | 17.04:1 | PASS (AAA) |
| `surface` | `#1A202B` | `#B2BDC9` on `#1A202B` | 8.57:1 | PASS (AAA) |
| `brandPrimary` | `#80B2FF` | `#0B162C` on `#80B2FF` | 8.35:1 | PASS (AAA) |
| `brandPrimary` text | `#80B2FF` | `#80B2FF` on `#1A202B` | 7.57:1 | PASS (AAA) |
| `qrSurface` | `#FFFFFF` (tetap putih) | Quiet zone QR selalu terang | 21.00:1 | WAJIB untuk pemindai venue |

---

## 3. Skala Tipografi, Spasi & Target Sentuh

- **Typography (`DM Sans`, `allowFontScaling: true`, `maxFontSizeMultiplier: 1.4` pada elemen krom navigasi agar tidak overflow):**
  - `display`: `30px` / lineHeight `36px`, SemiBold (`600`), tracking `-0.5`
  - `h1`: `24px` / lineHeight `30px`, SemiBold (`600`), tracking `-0.3`
  - `h2`: `20px` / lineHeight `26px`, SemiBold (`600`), tracking `-0.2`
  - `h3`: `17px` / lineHeight `23px`, SemiBold (`600`)
  - `body`: `15px` / lineHeight `22px`, Regular (`400`)
  - `bodyMedium`: `15px` / lineHeight `22px`, Medium (`500`)
  - `label`: `14px` / lineHeight `20px`, Medium (`500`)
  - `caption`: `12px` / lineHeight `17px`, Regular/Medium (`400`/`500`)
- **Spacing scale:** `4, 8, 12, 16, 20, 24, 32, 40` dp. Gutter layar `16dp` pada ponsel (`<= 430dp`), `24dp` dan batas `maxWidth: 760` terpusat pada tablet/desktop web agar kartu tidak melebar berlebihan.
- **Tap target minimum:** `48dp` tinggi tombol primer/sekunder dan baris menu, minimal `44x44dp` untuk semua tombol ikon dan stepper dengan jarak antar target minimal `8dp`.
- **Status visual:** Setiap badge status wajib memadukan ikon/bentuk + label teks + warna (tidak pernah warna saja).

---

## 4. Arsitektur Navigasi & Komposisi 12+ Core Screens

### Shell Utama
1. **Customer Bottom Tabs (4 tab maks):**
   - `Beranda` (`/(tabs)/index`)
   - `Jelajah` (`/(tabs)/explore`)
   - `Tiket` (`/(tabs)/tickets`)
   - `Akun` (`/(tabs)/account`)
2. **Creator Bottom Tabs (bila server mengizinkan role `CREATOR`/`ORGANIZER`):**
   - `Ringkasan` (`/creator/(tabs)/index`)
   - `Event` (`/creator/(tabs)/events`)
   - `Keuangan` (`/creator/(tabs)/finance`)
   - `Akun` (`/creator/(tabs)/account`)
3. **Staff Check-in Stack (bila server mengizinkan role `STAFF`/`CREATOR`/`ADMIN`):**
   - Daftar Event Ditugaskan (`/staff`) -> Pemindai QR & Input Manual (`/staff/scanner/[eventId]`)
4. **Full-Screen / Stack Flows (tanpa tab bar):**
   - Detail Event (`/events/[slug]`), Kota (`/cities`, `/cities/[slug]`), Profil Creator Publik (`/organizers/[slug]`)
   - Auth (`/auth/login`, `/auth/register`, `/auth/forgot-password`, `/auth/reset-password`)
   - Checkout (`/checkout/[slug]`), Status & Pembayaran Order (`/orders/[orderCode]`), Detail Tiket & QR Layar Penuh (`/tickets/[ticketCode]`)
   - Profil (`/account/profile`), Keamanan & Sesi (`/account/security`), Riwayat Pesanan (`/orders/history`), Legal & Bantuan (`/legal/[slug]`, `/account/help`)

### Blueprint 12 Core Screens + State Matrix

| # | Screen | Fokus Utama & Komposisi | Loading / Empty / Error State |
|---|---|---|---|
| 1 | **Beranda** | Header ringkas (logo PNG resmi + shortcut kota + tombol cari), hero banner editorial 16:9 dengan scrim kontras tinggi, baris kategori horizontal kompak, seksi acara CMS & daftar acara unggulan, seksi kota. | Skeleton selaras geometri; seksi kosong disembunyikan; error banner + tombol Coba Lagi; offline banner. |
| 2 | **Jelajah** | Search bar sticky (debounce 300ms), baris filter chip aktif + jumlah filter, bottom sheet filter native (kategori, kota, harga, ketersediaan, urutan, Terapkan/Reset), daftar kartu acara tervirtualisasi (`FlatList`). | Skeleton list; empty state "Tidak ada acara cocok" + tombol Reset Filter; error + retry. |
| 3 | **Detail Event** | Poster rasio utuh dengan tombol kembali & bagikan native, judul, baris kreator (tautan ke `/organizers/[slug]`), blok jadwal/timezone & lokasi/online, tab informasi (Deskripsi, Syarat & Ketentuan, Lokasi), sticky bottom bar menampilkan harga awal & tombol "Pesan Tiket". | Skeleton detail; state acara dibatalkan/selesai/habis menonaktifkan CTA dengan penjelasan. |
| 4 | **Auth (Masuk / Daftar 3 Tahap / Reset)** | Kanvas tenang, logo resmi, satu tugas per layar. Daftar menampilkan indikator progres 3 tahap (Data Diri -> Kata Sandi -> Verifikasi Email OTP), countdown resend dari timestamp server, paste 6 digit, form tetap tersimpan saat kembali antar tahap. | Inline field error per kolom dari `details` API; tombol loading inline; alert banner untuk error autentikasi. |
| 5 | **Checkout Tahap 1 (Pilih Kategori)** | Daftar kategori tiket dari server, harga, periode jual, sisa kuota, stepper menghormati min/max, sticky bar total quote dari `POST /orders/quote` + tombol "Lanjut Isi Data". | Loading quote inline; tiket habis/belum dibuka tampil jelas dengan label status; pesan error quote dari server. |
| 6 | **Checkout Tahap 2 (Detail Pesanan)** | Data pemesan (dengan pemilih kode negara E.164 yang dapat dicari) + kartu akordeon per pemegang tiket `(ticketTypeId, position)` dengan indikator kelengkapan, toggle "Samakan dengan data pemesan", aturan usia < 17 tahun WIB otomatis membatasi identitas ke Paspor/Kartu Pelajar, kolom kupon, ringkasan biaya server. | Error per kolom tepat di bawah input; scroll/fokus otomatis ke akordeon yang belum valid; konfirmasi jika perubahan jumlah menghapus isian peserta. |
| 7 | **Konfirmasi Pesanan** | Bottom sheet/modal ringkasan event, email pengiriman e-ticket, jumlah tiket, diskon, biaya layanan, dan total final server; dua aksi jelas ("Ubah Data" atau "Saya Mengerti, Buat Pesanan") dengan kunci tombol anti-ganda. | State `TICKET_SOLD_OUT` mengembalikan pengguna ke pemilihan tiket dengan refresh ketersediaan; state timeout menawarkan cek status sebelum membuat ulang. |
| 8 | **Pembayaran & Status Order** | Timeline tahap, total & hitung mundur dari `serverTime`/`expiresAt`, aksi Xendit secure browser atau tombol Mock (khusus dev berlabel jelas), tombol "Cek Status Pembayaran", handling lengkap 8 status order (`PENDING_PAYMENT`, `PAID`, `PAYMENT_REVIEW`, `EXPIRED`, `CANCELLED`, `REFUND_PENDING`, `REFUNDED`, `PARTIALLY_REFUNDED`). | Tidak ada spinner abadi; `PAYMENT_REVIEW` menjelaskan status pemeriksaan & kontak bantuan; `EXPIRED` menawarkan beli ulang. |
| 9 | **Tiket Saya & Riwayat** | Segmentasi Tiket Mendatang / Riwayat Tiket / Transaksi. Untuk Guest: form akses pesanan (Kode Order + Token Akses) + daftar pesanan guest yang tersimpan aman di perangkat + CTA Masuk. | Empty state spesifik per tab dengan CTA ke Jelajah; error + retry. |
| 10 | **Detail Tiket & QR Layar Penuh** | Desain e-ticket dengan takik stub, blok QR berlatar putih bersih dan quiet zone lapang, tombol "Perbesar QR" (mode terang maksimal + restore brightness saat ditutup), tombol regenerasi QR dengan dialog konfirmasi, info offline jujur. | QR loading skeleton; error fetch QR + tombol Muat Ulang; tiket `CHECKED_IN`/`CANCELLED`/`REFUNDED` menampilkan status tanpa QR aktif palsu. |
| 11 | **Akun & Keamanan** | Ringkasan profil + avatar nyata, daftar baris terkelompok (Riwayat Pesanan, Keamanan & Sesi Aktif, Bahasa ID/EN, Tema Terang/Gelap/Sistem, Bantuan & Legal, Switch Role Creator/Staff bila diizinkan server), tombol Keluar dengan konfirmasi. | Guest melihat ajakan masuk/daftar + pengaturan bahasa/tema/legal yang tetap berfungsi; revoke sesi & logout-all menampilkan konfirmasi dan membersihkan cache. |
| 12 | **Staff Check-in & Creator Workspace** | Staff: daftar event ditugaskan -> kamera QR besar beroverlay minimal + tombol senter + input manual kode tiket + kartu hasil validasi (ikon + teks + warna + haptic). Creator: ringkasan KPI server, daftar event berstatus, drill-down workspace per event (detail, tiket, kupon, order, peserta + CSV export, staff, check-in), keuangan (saldo, buku besar, laporan event, rekening + reauth, payout). | Fallback manual nyata bila izin kamera ditolak; pesan akses ditolak (`403`) yang jelas untuk permission disabled atau bukan event milik organizer. |
