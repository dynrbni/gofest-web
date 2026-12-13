# Laporan QA & Verifikasi: Gofest Mobile

Dokumen ini mencatat hasil verifikasi aktual setelah implementasi end-to-end **Gofest Mobile** berdasarkan `PRD-Gofest-Mobile.md` (§13 QA, Acceptance Criteria, dan Delivery Gate). Seluruh status `PASS` didukung oleh eksekusi langsung pada kode final; item yang tidak dapat dijalankan di lingkungan CLI macOS lokal dicatat secara jujur sebagai `NOT RUN` beserta alasannya.

## 1. Ringkasan Eksekusi Otomatis & Build (Final Pass)

Seluruh pemeriksaan dijalankan ulang pada kode final setelah semua perbaikan QA diterapkan.

| Pemeriksaan | Perintah | Hasil | Catatan Bukti |
|---|---|---|---|
| Mobile Typecheck | `cd mobile && npm run typecheck` | **PASS** | `tsc --noEmit` keluar dengan kode `0` (0 error) |
| Mobile Lint | `cd mobile && npm run lint` | **PASS** | `expo lint` keluar dengan kode `0` (0 error, 0 warning) |
| Mobile Unit Tests | `cd mobile && npm test` | **PASS** | Vitest `1/1` file, `8/8` test lulus (`domain.test.ts`: exhaustive enum mapping, IDR/countdown, timezone, QR parser, batas usia 17 tahun Asia/Jakarta + `ticketHolderSchema`, deep link, guardrail tanpa em dash) |
| Expo SDK Dependency Check | `cd mobile && npx expo install --check` | **PASS** | `Dependencies are up to date` (Expo SDK 57) |
| Multi-Platform Bundle Export | `cd mobile && npx expo export --platform all --clear` | **PASS** | Web (`4.4MB` + `47KB`), iOS Hermes bytecode (`6.4MB .hbc`), Android Hermes bytecode (`6.7MB .hbc`) sukses diekspor ke `mobile/dist` |
| Monorepo Lint | `pnpm lint` | **PASS** | `eslint .` di root `gofest-web` lulus (0 error) |
| Monorepo Typecheck | `pnpm typecheck` | **PASS** | `@gofest/shared`, `@gofest/api`, `@gofest/web` semua lulus `tsc --noEmit` |
| Monorepo Build | `pnpm build` | **PASS** | `@gofest/api` (`tsup`) dan `@gofest/web` (`tsc --noEmit && vite build`, 3430 modul) lulus tanpa regresi |
| Backend Integration & Unit Tests | `PAYMENT_PROVIDER=mock XENDIT_PAYOUTS_ENABLED=false pnpm --filter @gofest/api test` | **PASS** | `22/22` test files, `174/174` tests lulus (termasuk integrasi baru `records mobile app device info on native sessions` dan verifikasi native auth, checkout concurrency, Xendit/mock payment, check-in, organizer, payout, refund, RBAC) |
| Contrast Audit (WCAG AA) | `contrast-check.py` pada seluruh token `mobile/src/design/tokens.ts` | **PASS** | Semua pasangan teks light & dark `>= 4.5:1`; border input `borderInput` (`#8492A6`) `= 3.16:1` (`>= 3.0:1` non-text AA) |

## 2. Pengujian Runtime E2E (Live API + Database Seed Terisolasi)

Pengujian interaktif dijalankan melalui `agent-browser` terhadap backend `gofest-be` yang dijalankan pada port terisolasi (`4195`, terhubung ke database uji `gofest_ticketing_test` dengan data seed nyata) serta bundle Expo Web (`port 8195`), tanpa mock data frontend.

### Alur yang Dijalankan dan Diverifikasi Langsung

1. **Discovery & Jelajah (Guest):**
   - Memuat Beranda (`01-home.png`, `18-home-fixed.png`): banner CMS, kategori, kota, dan daftar acara unggulan tampil dari API publik.
   - Membuka Jelajah (`02-explore.png`) dan halaman Detail Acara (`03-event-detail.png`): jadwal, lokasi, deskripsi, dan jenis tiket tampil sesuai data backend.
2. **Checkout Guest 2-Tahap & Pembayaran Mock:**
   - Tahap 1 (`04-checkout-step1.png`, `05-checkout-step1-quoted.png`): menambah kuantitas tiket memicu `POST /orders/quote` live dan menampilkan subtotal, biaya layanan, serta total dari server.
   - Tahap 2 (`06-checkout-step2.png`, `07-checkout-confirm.png`): mengisi data pemesan (nomor E.164), menyalin data pemesan ke pemegang tiket, menyetujui syarat & ketentuan, meninjau modal konfirmasi, lalu membuat pesanan idempotent `GF-JWPXTRFE2U` (`POST /orders`).
   - Status Pesanan & Pembayaran (`08-order-pending.png`, `09-order-paid.png`): pesanan tampil `PENDING` dengan hitung mundur kedaluwarsa server, lalu simulasi pembayaran mode dev (`POST /orders/GF-JWPXTRFE2U/mock-pay`) mengubah status menjadi `PAID` dan memunculkan tiket `TKT-N56LAK2Y`.
3. **Tiket Digital & QR Privat:**
   - Membuka detail tiket `TKT-N56LAK2Y` (`10-ticket-qr.png`): gambar QR `480x480` dimuat langsung dari endpoint privat backend (`Cache-Control: no-store`) sebagai `data:image/png` in-memory menggunakan header `x-order-token`.
4. **Tema Gelap (Dark Mode):**
   - Mengubah tema dari layar Akun (`11-account-dark.png`): seluruh surface, kartu, teks, dan badge beralih mulus ke palet dark WCAG AA.
5. **Auth Akun Existing & Creator Workspace (P1):**
   - Masuk dengan akun Organizer existing (`12-login.png`, `13-account-organizer.png`) tanpa merusak sesi web.
   - Membuka Creator Workspace (`14-creator-overview.png`, `15-creator-finance.png`, `19-creator-fixed.png`): KPI real dari server (`Event Aktif: 2`, `Draft Event: 1`, `Tiket Terjual: 7`, `Check-in Hadir: 2`, `Terjual 6 / 200`, saldo `Rp 1.150.000`).
6. **Staff Check-in (P0 Operasional):**
   - Membuka daftar event penugasan staff (`15b-staff-list.png`) dan layar Scanner (`16-scanner-direct.png`).
   - Memasukkan kode tiket `TKT-N56LAK2Y` secara manual:
     - Pemindaian pertama (`16-checkin-valid.png`): hasil `VALID`, counter kehadiran naik ke `2 Masuk / 33%`.
     - Pemindaian kedua pada kode yang sama (`17-checkin-duplicate.png`): hasil `ALREADY_USED` (deteksi duplikat dari server bekerja).
7. **Responsivitas & Kebersihan Console:**
   - Diuji pada lebar viewport `320px`, `390px`, dan `768px`: `scrollWidth === innerWidth` (0 horizontal overflow), `0` console error, `0` uncaught page error.

## 3. Cacat yang Ditemukan Saat QA dan Sudah Diperbaiki

| # | Cacat Ditemukan | Perbaikan | Verifikasi Ulang |
|---|---|---|---|
| 1 | `CreatorDashboardPayload` memetakan `checkedInAttendees` / `totalSold` / `totalQuota`, padahal API mengembalikan `summary.ticketsCheckedIn` dan `ev.sold` / `ev.quotaTotal` sehingga tampil `undefined` / `0 / 0`. | Diselaraskan di `mobile/src/api/types.ts` dan `mobile/src/app/creator/(tabs)/index.tsx`. | Diverifikasi ulang di `19-creator-fixed.png`: tampil `Check-in Hadir: 2` dan `Terjual 6 / 200`. |
| 2 | Label tombol `"Perbarui Kode QR"` terpotong menjadi `"Perbarui Kod..."` pada layar 390px. | Diringkas menjadi `"Perbarui QR"` (ID) / `"Regenerate QR"` (EN) di `mobile/src/i18n/translations.ts`. | Lulus unit test & inspeksi layout. |
| 3 | Kode pesanan pada kartu `PENDING` terlipat menjadi 2 baris. | Diubah ke skala `TYPOGRAPHY.h3` dengan `numberOfLines={1}` dan `adjustsFontSizeToFit` di `mobile/src/app/orders/[orderCode].tsx`. | Lulus typecheck & export. |
| 4 | Event tanpa `coverImageKey` menampilkan kotak abu-abu polos di Hero dan Detail Event. | Ditambahkan gradien merek `#0B2A66` ke `#0052CC` sebagai fallback visual di `mobile/src/app/(tabs)/index.tsx` dan `mobile/src/app/events/[slug].tsx`. | Diverifikasi ulang di `18-home-fixed.png`. |
| 5 | Tombol submit manual scanner pada RN Web butuh 2 klik saat input masih fokus karena `keyboardShouldPersistTaps="handled"`. | Diubah ke `keyboardShouldPersistTaps="always"` di `mobile/src/app/staff/scanner/[eventId].tsx`. | Diverifikasi ulang pada `16-checkin-valid.png` & `17-checkin-duplicate.png`. |
| 6 | Vitest memunculkan warning penggunaan `__dirname` pada `mobile/vitest.config.mts`. | Diperbarui ke `import.meta.dirname`. | `npm test` lulus bersih tanpa warning. |

## 4. Matriks QA PRD §13 (Pass / Not Run)

| Area Uji (PRD §13) | Status | Ringkasan Bukti / Alasan |
|---|---|---|
| Guest free & paid checkout | **PASS** | E2E live browser (`GF-JWPXTRFE2U`) + `gofest-be` integration tests (`orders.test.ts`, 174/174 lulus). |
| Existing web account -> mobile login | **PASS** | E2E login akun organizer + `gofest-be/tests/integration/auth.test.ts` (termasuk `X-GoFest-Client: native` & device info `GoFest App on iOS/Android`). |
| OTP lifecycle | **PASS** | UI 3-langkah dengan server `resendAt` + `proof` preservasi saat `USERNAME_TAKEN`; kontrak backend teruji di `auth.test.ts`. |
| Ticket concurrency | **PASS (API) / NOT RUN (2 perangkat fisik serentak)** | Concurrency anti-oversell & quote berubah teruji otomatis di `gofest-be` integration tests; uji serentak 2 perangkat fisik belum dijalankan di lingkungan CLI ini. |
| Holder validation | **PASS** | Unit test mobile (`domain.test.ts` batas usia 17 Asia/Jakarta + `ticketHolderSchema` `@gofest/shared`) + live E2E copy buyer & E.164. |
| Promo / Kupon | **PASS (API + UI terhubung)** | Form kupon memanggil live `POST /orders/quote` dengan potongan & fee penuh dari server; aturan expired/limit teruji di backend suite. |
| Network failure & idempotency | **PASS (Logic + API) / NOT RUN (Packet loss perangkat fisik)** | Idempotency key pada order & check-in timeout retry terimplementasi dan diuji di backend; throttling jaringan seluler nyata pada perangkat fisik belum dijalankan. |
| Payment (Mock vs Xendit) | **PASS (Mock E2E + Xendit backend tests) / NOT RUN (Xendit sandbox live mobile return)** | Mock E2E lulus penuh; alur Xendit Components (`expo-web-browser` + `POST /orders/:orderCode/payment/sync`) dan webhook teruji di `gofest-be` suite. Live Xendit sandbox 3DS/deep-link return pada perangkat fisik belum dijalankan karena tidak ada kredensial staging/HTTPS publik di lingkungan lokal. |
| Ticket QR | **PASS** | QR PNG privat (`no-store`) terverifikasi di E2E (`TKT-N56LAK2Y`, 480x480), status enum lengkap, regenerate QR terhubung ke API; izin unauthorized ditolak backend. |
| Check-in | **PASS (Manual + API) / NOT RUN (Kamera fisik iOS/Android)** | Scan manual `VALID` dan duplikat `ALREADY_USED` lulus live E2E; lock in-flight, dedup frame, torch, dan izin kamera just-in-time (`expo-camera`) terimplementasi dan lulus bundle iOS/Android, tetapi pengujian lensa kamera fisik belum dijalankan (tidak ada perangkat fisik/simulator terpasang). |
| Creator (P1) | **PASS (Overview, Finance, API) / PARTIAL (CRUD sub-screen browser)** | Overview & Finance diverifikasi live dengan data backend; seluruh sub-screen (Create/Edit Event, Tickets, Coupons, Orders, Attendees + CSV export, Staff, Banks + `ReauthModal`, Payouts, Reports, Ledger, Settings, Notifications) lulus typecheck, lint, dan multi-platform bundle export, serta dilindungi integrasi backend 174/174. |
| CMS & Role Isolation | **PASS** | Draft CMS dan unpublished event tidak bocor; RBAC dijaga di server (`gofest-be` tests) dan shell role dipisah di client. |
| Regression Web & API | **PASS** | `pnpm lint`, `pnpm typecheck`, `pnpm build`, dan `174/174` backend tests lulus setelah patch aditif `gofest-be/src/lib/tokens.ts`. |
| UI / Device (Viewport, Dark Mode, Native Simulator) | **PASS (Web 320/390/768px + Light/Dark + Bundle iOS/Android) / NOT RUN (Device iOS/Android fisik & VoiceOver/TalkBack)** | Responsivitas 320/390/768px (0 overflow, 0 console error), dark mode, dan Hermes bundle `.hbc` iOS & Android lulus. Uji interaksi langsung pada Xcode iOS Simulator, Android Emulator, dan pembaca layar VoiceOver/TalkBack fisik belum dijalankan di lingkungan CLI ini. |

## 5. Fitur Deferred & Kesenjangan Pra-Rilis Store

1. **Admin & Superadmin Control Plane (P2):** Sengaja dipertahankan di `gofest-fe` web v1 sesuai PRD §4 dan §15.
2. **Push Notification Perangkat:** Membutuhkan registrasi token perangkat dan layanan pengiriman push baru di backend; tidak diklaim tersedia. In-app Creator workspace notifications (`GET /creator/notifications`) sudah aktif.
3. **Favorit / Wishlist Tersinkron Akun:** Endpoint backend belum tersedia; tidak dibuat dummy control atau fake state.
4. **Penghapusan Akun Mandiri (Store Compliance Gap):** Backend `gofest-be` belum menyediakan endpoint penghapusan akun self-service. Sebelum publikasi ke Apple App Store dan Google Play Store, alur penghapusan akun terverifikasi wajib ditambahkan di backend dan mobile (tidak dibuat tombol kosong).
5. **Kredensial & Signing Produksi:** EAS build profile, Apple Developer signing, Google Play keystore, Universal Links (`apple-app-site-association`), App Links (`assetlinks.json`), dan Xendit staging/production HTTPS webhook harus dikonfigurasi sebelum rilis store.
