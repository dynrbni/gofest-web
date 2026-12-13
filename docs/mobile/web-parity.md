# Gofest Mobile: Web Parity Matrix, Audit & Decision Log

**Tanggal audit:** 6 Desember 2026

**Sumber kebenaran lokal:** `gofest-web` workspace lokal (`gofest-be/`, `gofest-fe/`, `packages/shared/`, `mobile/`)

---

## 1. Perbedaan Snapshot PRD vs Kode Lokal Terbaru

PRD acuan (`PRD-Gofest-Mobile.md`) disusun dari snapshot GitHub lama (`22a0a9b`). Pemeriksaan kode lokal menemukan perubahan penting berikut yang dijadikan sumber kebenaran:

| Area | Snapshot PRD | Kode Lokal Aktual | Dampak Implementasi |
|---|---|---|---|
| Struktur direktori | `apps/api`, `apps/web`, belum ada folder mobile | `gofest-be/` (`@gofest/api`), `gofest-fe/` (`@gofest/web`), `packages/shared/` (`@gofest/shared`), dan `mobile/` (Expo SDK 57) | Mobile dibangun ulang dan di-refactor di dalam `mobile/` (mempertahankan setup Expo SDK 57 & tidak mengubah struktur web/backend). |
| Native Auth Refresh | Disebut sebagai gap yang belum ada di server | Sudah terimplementasi & teruji di `gofest-be/src/modules/auth/auth.routes.ts` (`X-Gofest-Client: native` + tanpa `Origin` mengembalikan `{ user, accessToken, refreshToken }` dengan `Cache-Control: no-store`, rotasi token, dan deteksi reuse) | Reuse kontrak `X-Gofest-Client: native` tanpa mengubah kontrak cookie browser web. Tambahan kecil: pengenalan User-Agent `GoFest App` di `parseDeviceInfo()`. |
| Xendit Payment Flow | Disebut perlu spike mobile bridge | `XenditPaymentProvider` memakai Xendit Payment Sessions `mode: 'COMPONENTS'` dengan `origins: [env.WEB_URL]`. `GET /orders/:orderCode/status` mengembalikan `paymentProvider`, `paymentPageUrl` (`${WEB_URL}/order/${orderCode}?token=...`), dan `serverTime` | Mobile membuka `paymentPageUrl` lewat in-app secure browser (`expo-web-browser` Safari View Controller / Chrome Custom Tabs), lalu menyinkronkan via `POST /orders/:orderCode/payment/sync` dan polling `GET /orders/:orderCode/status` tiap 15 detik. |
| Paket Shared | `@gofest/shared` | `packages/shared/src/index.ts` murni JS/TS (`zod` + `libphonenumber-js/min`), nol dependensi DOM/Node | Mobile mengimpor langsung dari `@gofest/shared` via `metro.config.js` (`watchFolders`) dan `tsconfig.json` paths untuk single source of truth enum, validasi checkout, usia 17 tahun WIB, dan format E.164. |
| Kondisi `mobile/` eksisting | Belum ada | Berisi proyek Expo SDK 57 hasil kloning template konser lama (`seat-map`, `wristband`, `boarding-pass`, `kalender`, data dummy `dewa.jpg` / `MEN I TRUST` / `Dyandra Global`) yang baru sebagian disambungkan ke API (tanpa guest checkout, Explore/filter, Kota, Creator publik, Reset Password, Session security, Refund, Staff Scanner, Creator P1) | Arsitektur, navigasi, dan seluruh UI/UX diganti total sesuai PRD; seluruh kode/aset template lama dibersihkan agar tidak menyisakan fitur palsu atau dummy. |

---

## 2. Kontradiksi Dokumentasi vs Implementasi Server

1. **Email templates di `@gofest/shared` vs Prisma:** `gofest-be/prisma/schema.prisma` memiliki `REGISTRATION_OTP` pada enum `EmailTemplate`, sedangkan `packages/shared/src/enums.ts` belum mencantumkannya. Tidak memengaruhi mobile, dicatat sebagai minor drift.
2. **Xendit di `README.md` vs `gofest-be`:** `README.md` lama menyebut payment gateway belum ditentukan, padahal `gofest-be/src/modules/payments/xendit.provider.ts` dan `docs/xendit.md` sudah mengimplementasikan Xendit Payment Sessions (`COMPONENTS`) dan Xendit Payouts (`xendit-payout.ts`). Mobile mengikuti kode server aktual (`paymentProvider: 'mock' | 'xendit'`).
3. **Bank Accounts `reauth` di web vs server:** `gofest-be/src/modules/finance/finance.routes.ts` mewajibkan `requireReauth` pada `POST /creator/bank-accounts` dan `DELETE /creator/bank-accounts/:id` (mengembalikan `403 REAUTH_REQUIRED` bila sesi > 15 menit tanpa reauth), tetapi `gofest-fe` belum memasang dialog reauth di halaman rekening bank. Mobile WAJIB mengimplementasikan dialog reauth (`POST /auth/reauth` lalu header `x-reauth-token`) untuk mutasi rekening bank.
4. **Dual mount Creator/Organizer:** Server mem-mount rute workspace creator di `/api/v1/creator/*` dan `/api/v1/organizer/*`, sedangkan pendaftaran dan profil organisasi hanya di `/api/v1/organizer/account/*`. Mobile memakai `/creator/*` untuk workspace & finance dan `/organizer/account/*` untuk apply & profil organisasi.
5. **Active Creator sebagai Staff event lain:** `check-in.service.ts` melarang user dengan `organizerProfile.status === 'ACTIVE'` melakukan check-in di event milik organizer lain (`403 CHECK_IN_NOT_ASSIGNED`). Mobile menghormati daftar `/staff/events` dan error server tanpa override di client.
6. **Username di `/auth/me`:** `AuthUser` dari `/auth/me` mengembalikan `{ id, name, email, phone, avatarKey, roles, organizerStatus, organizerSlug }` tanpa `username`. Profil hanya mengizinkan edit `name`, `phone`, dan `avatarKey` sesuai `updateProfileSchema`.

---

## 3. Keputusan Spike Teknis

### Spike 1: Autentikasi Native Mobile
- **Keputusan:** Gunakan kontrak native yang sudah aktif di `gofest-be/src/modules/auth/auth.routes.ts` (`X-GoFest-Client: native` pada iOS/Android tanpa header `Origin`).
- **Penyimpanan kredensial:**
  - Native (iOS/Android): `refreshToken` disimpan di `expo-secure-store` (Keychain/Keystore), `accessToken` hanya di memori JS.
  - Expo Web (preview/testing lokal): `credentials: 'include'` memakai HttpOnly cookie yang sama dengan web, `accessToken` di memori; refresh token tidak pernah ditulis ke `localStorage`.
  - Guest order access token: disimpan di `expo-secure-store` pada native (dipartisi per `orderCode`, bukan session auth) dan `sessionStorage` pada web, tidak pernah di-log.
- **Single-flight refresh:** Satu promise `refreshInFlight` untuk 401; replay request sekali; bila refresh gagal / `SESSION_REUSED` / `SESSION_EXPIRED`, bersihkan sesi, wipe TanStack Query cache akun, dan kembalikan ke guest/login.
- **Patch additive backend:** Tambah pengenalan `GoFestMobile` pada `parseDeviceInfo()` di `gofest-be/src/lib/tokens.ts` agar daftar sesi aktif menampilkan `"GoFest App on iOS/Android (Mobile)"`.

### Spike 2: Pembayaran Xendit & Mock di Mobile
- **Keputusan:**
  - `PAYMENT_PROVIDER=xendit`: Tampilkan ringkasan nominal, timer dari `serverTime` & `expiresAt`, serta tombol **Lanjut ke Pembayaran Xendit** yang membuka `paymentPageUrl` lewat `expo-web-browser` (`WebBrowser.openBrowserAsync` / Chrome Custom Tabs / SFSafariViewController). Mobile tidak membangun form kartu sendiri, tidak menyimpan secret Xendit, dan tidak memodifikasi 3DS. Saat browser ditutup atau aplikasi kembali ke foreground, jalankan `POST /orders/:orderCode/payment/sync` lalu `GET /orders/:orderCode/status`.
  - `PAYMENT_PROVIDER=mock` (dev/staging only): Tampilkan banner jelas **Mode Pengembangan (Mock)** dengan aksi `POST /orders/:orderCode/payment` dan `POST /orders/:orderCode/mock-pay`.
  - Order gratis (`total === 0`): Terpenuhi otomatis oleh `POST /orders`, langsung masuk state `PAID` dan tampilkan tiket.
  - Polling: Interval 15 detik (`15_000 ms`) hanya saat `status === 'PENDING_PAYMENT'`, screen fokus, dan `AppState === 'active'`. Berhenti total pada status terminal atau background. Countdown mencapai 0 memicu query server, tidak mengasumsikan `EXPIRED` di sisi client.

---

## 4. Matriks Parity Lengkap (Web vs Mobile)

Status:
- **Reuse**: memakai endpoint & aturan bisnis server yang sudah ada tanpa perubahan.
- **Extend**: memakai endpoint eksisting dengan patch additive kecil yang backward-compatible.
- **Defer (P2)**: tetap di web v1, tidak dipasang di navigasi mobile v1.

### 4.1 Customer & Public (Guest + USER): Prioritas P0

| ID | Role | Web Route | Mobile Route (`mobile/src/app/`) | Endpoint & Method | Schema / Validasi | Permission / Guard | Edge Cases Utama | Status | Sumber & Tes |
|---|---|---|---|---|---|---|---|---|---|
| C01 | Guest/USER | Bootstrap `RootLayout` | `_layout.tsx`, `index.tsx` | `POST /auth/refresh`, `GET /auth/me`, `GET /settings`, `GET /cms/site` | `AuthUser`, `websiteSchema` | Publik / opsional sesi | Fallback guest saat 401; deep link ditahan sampai bootstrap selesai; retry saat offline/503 | Reuse | `auth.routes.ts`, `auth.test.ts` |
| C02 | Guest/USER | `/` | `(tabs)/index.tsx` (Beranda) | `GET /cms/site`, `GET /events`, `GET /categories`, `GET /settings` | `eventListQuerySchema`, `cms.schemas.ts` | Publik (hanya CMS published) | Section kosong disembunyikan; poster rasio konsisten; pull-to-refresh; maintenance banner bila aktif | Reuse | `cms.routes.ts`, `event.routes.ts` |
| C03 | Guest/USER | `/events` | `(tabs)/explore.tsx` (Jelajah) | `GET /events`, `GET /categories`, `GET /cms/site` | `eventListQuerySchema` (`q`, `category`, `city`, `citySlug`, `price`, `availability`, `dateFrom`, `dateTo`, `sort`, `page`, `limit`) | Publik | Debounce 300ms; cancel stale response (TanStack Query + AbortSignal); reset filter; pagination | Reuse | `event.routes.ts`, `events.test.ts` |
| C04 | Guest/USER | `/cities`, `/events/city/:citySlug` | `cities/index.tsx`, `cities/[slug].tsx` | `GET /cms/site`, `GET /events?citySlug=...` | `EVENT_CITIES`, `citySchema` | Publik | Tanpa permintaan GPS; tampilkan kota published dari CMS + fallback `EVENT_CITIES` | Reuse | `cms.routes.ts`, `cities.ts` |
| C05 | Guest/USER | `/events/:slug` | `events/[slug].tsx` | `GET /events/:slug` | `EventSummary`, `TicketTypeSummary` | Publik (`PUBLISHED`/`CANCELLED`/`COMPLETED`) | CTA "Pesan Tiket" ke checkout tahap 1 (bukan pilih kategori di detail); share native tanpa token; state habis/batal/belum mulai | Reuse | `event.routes.ts`, `event-detail.tsx` |
| C06 | Guest/USER | `/organizers/:slug` | `organizers/[slug].tsx` | `GET /organizers/:slug?period=active\|past&page=...` | `publicOrganizerQuerySchema` | Publik (`ACTIVE` organizer) | Tab Event Aktif & Event Lalu; pagination; tidak menampilkan badge verified palsu | Reuse | `organizer.routes.ts`, `organizer.tsx` |
| C07 | Guest | `/login` | `auth/login.tsx` | `POST /auth/login` | `loginSchema` | Publik (`authLimiter`) | Show/hide password, inline field errors, return ke intended destination tanpa hapus draft checkout | Reuse | `auth.routes.ts`, `auth.test.ts` |
| C08 | Guest | `/register` | `auth/register.tsx` | `POST /auth/register/request-otp`, `/verify-otp`, `/register` | `requestRegistrationOtpSchema`, `verifyRegistrationOtpSchema`, `registerSchema` | Publik (`registrationOtpLimiter`, `authLimiter`) | 3 tahap (Data diri -> Password -> OTP); countdown resend dari `resendAt` server; `USERNAME_TAKEN` mempertahankan proof; proof expired balik tahap OTP; testMode hanya dev | Reuse | `registration.service.ts`, `auth.routes.ts` |
| C09 | Guest | `/forgot-password`, `/reset-password` | `auth/forgot-password.tsx`, `auth/reset-password.tsx` | `POST /auth/forgot-password`, `POST /auth/reset-password` | `forgotPasswordSchema`, `resetPasswordSchema` | Publik (`passwordResetLimiter`) | Respons anti-enumeration; token reset dari deep link/input aman; hapus token dari state navigasi setelah dipakai | Reuse | `auth.routes.ts`, `auth.service.ts` |
| C10a | Guest/USER | `/checkout/:eventSlug` | `checkout/[slug].tsx` | `GET /events/:slug`, `POST /orders/quote`, `POST /orders` | `quoteOrderSchema`, `createOrderSchema`, `checkoutPersonSchema`, `ticketHolderSchema` | `optionalAuth` (`checkoutLimiter`) | Tahap 1 pilih tiket + quote debounce; Tahap 2 pemesan & holder per `(ticketTypeId, position)`, usia < 17 WIB hanya PASSPORT/STUDENT_CARD, E.164 country picker, sync copy pemesan; konfirmasi modal; idempotencyKey tunggal; handle `TICKET_SOLD_OUT`; bersihkan draft sensitif setelah sukses | Reuse | `order.routes.ts`, `checkout.ts`, `orders.test.ts` |
| C10b | Guest/USER | `/order/:orderCode` | `orders/[orderCode].tsx` | `GET /orders/:orderCode/status`, `POST /orders/:orderCode/payment`, `POST /orders/:orderCode/payment/sync`, `POST /orders/:orderCode/mock-pay` | `OrderStatus`, `PaymentStatus` | `optionalAuth` + `x-order-token` / owner | Tahap 3 metode & Tahap 4 pembayaran; polling 15 detik hanya `PENDING_PAYMENT`; sync on foreground & browser close; countdown 0 memicu cek server; semua status exhaustif (`PAID`, `PAYMENT_REVIEW`, `EXPIRED`, `CANCELLED`, `REFUND_PENDING`, `REFUNDED`, `PARTIALLY_REFUNDED`) | Reuse | `order.routes.ts`, `xendit.provider.ts` |
| C10c | Guest/USER | `/account/tickets`, `/account/orders` | `(tabs)/tickets.tsx`, `orders/history.tsx` | `GET /account/tickets`, `GET /account/history`, `GET /account/orders`, `GET /account/orders/:idOrCode`, `GET /orders/:orderCode/status` | `accountTicketQuerySchema`, `accountHistoryQuerySchema` | `requireAuth` (USER) atau `x-order-token` (Guest) | Guest melihat lookup order/tiket via kode + token & daftar order guest tersimpan lokal secara aman + CTA masuk; tidak ada tiket palsu | Reuse | `account.routes.ts`, `order.routes.ts` |
| C10d | Guest/USER | `/ticket/:ticketCode`, `/account/tickets/:ticketCode` | `tickets/[ticketCode].tsx` | `GET /tickets/:ticketCode`, `GET /account/tickets/:ticketCode`, `GET /tickets/:ticketCode/qr`, `POST /orders/:orderCode/tickets/:ticketId/qr/regenerate` | `TicketStatus` | `optionalAuth` + `x-order-token` / owner | QR diambil sebagai PNG binary dengan header auth/token (`private, no-store`, tidak disimpan disk/cache publik); layar penuh QR + brightness restore; regenerasi dengan konfirmasi; status offline jujur tanpa klaim valid realtime | Reuse | `ticket.routes.ts`, `order.routes.ts` |
| C11 | USER | `/account`, `/account/profile`, `/account/settings` | `(tabs)/account.tsx`, `account/profile.tsx`, `account/security.tsx` | `GET /account/dashboard`, `GET /account/recommendations`, `PATCH /auth/profile`, `POST /uploads` (`avatars`), `GET /auth/sessions`, `DELETE /auth/sessions/:sessionId`, `POST /auth/logout`, `POST /auth/logout-all` | `updateProfileSchema` | `requireAuth` | Edit hanya `name`, `phone`, `avatarKey`; daftar sesi + cabut sesi lain + keluar semua perangkat; wipe cache & secure storage saat logout | Extend (`parseDeviceInfo`) | `auth.routes.ts`, `account.routes.ts` |
| C12 | Guest/USER | `/terms`, `/privacy`, `/pages/:slug` | `legal/[slug].tsx`, `account/help.tsx` | `GET /cms/pages/:slug`, `GET /cms/site`, `GET /settings` | `pageSchema`, `websiteSchema` | Publik | Baca konten published CMS & kontak asli dari `/settings` & `/cms/site`; fallback teks legal dasar bila slug CMS belum dibuat; tidak hardcode kontak palsu | Reuse | `cms.routes.ts`, `routes/v1/index.ts` |
| C13 | USER | Refund customer (API) | `orders/[orderCode].tsx` (sheet ajukan refund) | `POST /account/refunds` | `refundSchema` (`orderId`, `ticketAmount`, `feeAmount`, `reason`, `idempotencyKey`) | `requireAuth` | Hanya tampil bila order milik akun & berstatus `PAID` atau `PARTIALLY_REFUNDED`; tidak menjanjikan auto-refund atau SLA waktu; idempotencyKey 16-150 char | Reuse | `finance.routes.ts`, `refund.service.ts` |

### 4.2 Staff / Check-in: Prioritas P0 Operasional

| ID | Role | Web Route | Mobile Route | Endpoint & Method | Schema / Validasi | Permission / Guard | Edge Cases Utama | Status | Sumber & Tes |
|---|---|---|---|---|---|---|---|---|---|
| S01 | STAFF / CREATOR / ADMIN | `/staff/events` | `staff/index.tsx` | `GET /staff/events` | `EventStaffRole` | `requireAuth` | Urutkan event berlangsung -> mendatang -> lalu; tampilkan peran (`OWNER`/`MANAGER`/`CHECK_IN`) dan progres kehadiran | Reuse | `check-in.routes.ts`, `check-in.service.ts` |
| S02 | STAFF / CREATOR / ADMIN | `/staff/events/:id/check-in` | `staff/scanner/[eventId].tsx` | `POST /check-in/scan`, `GET /check-in/events/:eventId/summary` | `scanTicketSchema` (`eventId`, `token` \| `ticketCode`, `gate`, `idempotencyKey`) | `requireAuth` (`checkInLimiter` 180/min) + event assignment | Izin kamera just-in-time; torch toggle; manual ticket code fallback bila kamera ditolak; frame dedup + in-flight lock (cegah scan ganda); 5 hasil (`VALID`, `ALREADY_USED`, `INVALID`, `CANCELLED`, `WRONG_EVENT`) dengan ikon+teks+haptic opsional; timeout menyimpan `idempotencyKey` untuk retry aman tanpa antre offline palsu; summary polling 15 detik | Reuse | `check-in.routes.ts`, `check-in.test.ts` |

### 4.3 Creator / Organizer Workspace: Prioritas P1

| ID | Role | Web Route | Mobile Route | Endpoint & Method | Schema / Validasi | Permission / Guard | Edge Cases Utama | Status | Sumber & Tes |
|---|---|---|---|---|---|---|---|---|---|
| CR01 | USER / CREATOR | `/organizer/apply`, `/creator/settings` | `creator/apply.tsx`, `creator/settings.tsx` | `POST /organizer/account/apply`, `GET/PATCH /organizer/account/profile`, `POST /uploads` (`organizers`) | `organizerApplicationSchema`, `organizerUpdateSchema` | `requireAuth` | Status `PENDING`/`ACTIVE`/`REJECTED`/`SUSPENDED` dari server; upload logo & banner; blokir edit saat `SUSPENDED`/`REJECTED` | Reuse | `organizer.routes.ts`, `organizer.service.ts` |
| CR02 | CREATOR | `/creator/dashboard`, `/creator/sales-report` | `creator/(tabs)/index.tsx` | `GET /creator/dashboard`, `GET /creator/analytics`, `GET /creator/sales-report/events`, `GET /creator/sales-report/:id`, `GET /creator/sales-report/:id/daily` | `periodSchema` | `requireAuth` + `requireActiveOrganizer` | KPI murni dari server; filter periode (`today`, `7d`, `30d`, `90d`, `all`); distribusi metode bayar & tren harian nyata | Reuse | `event.routes.ts`, `finance.routes.ts` |
| CR03 | CREATOR | `/creator/events`, `/creator/events/new`, `/creator/events/:id/edit` | `creator/(tabs)/events.tsx`, `creator/events/create.tsx`, `creator/events/[id]/index.tsx`, `creator/events/[id]/edit.tsx` | `GET/POST /creator/events`, `GET/PATCH/DELETE /creator/events/:id`, `POST /creator/events/:id/submit`, `POST /creator/events/:id/cancel`, `GET /creator/events/:id/history`, `POST /uploads` (`events`) | `eventInputSchema`, `eventUpdateSchema`, `eventCancelSchema` | `requireActiveOrganizer` (`events` perm) | Edit event `PUBLISHED` memperingatkan reset ke `PENDING_REVIEW`; delete hanya `DRAFT`/`REJECTED` 0 order; cancel butuh alasan >=10 karakter; tampilkan feedback review & audit history | Reuse | `event.routes.ts`, `workspace.routes.ts` |
| CR04 | CREATOR | `/creator/events/:id/tickets`, `/coupons` | `creator/events/[id]/tickets.tsx`, `creator/events/[id]/coupons.tsx` | `GET/POST /creator/events/:id/ticket-types`, `PATCH/DELETE /creator/ticket-types/:id`, `GET/POST /creator/events/:id/coupons`, `PATCH/DELETE /creator/coupons/:id` | `ticketTypeInputSchema`, `ticketTypeUpdateSchema`, `couponInputSchema`, `couponUpdateSchema` | `requireActiveOrganizer` (`tickets` perm) | Kuota tidak boleh kurang dari terjual+direservasi (server authority); soft deactivate; kupon persen/nominal | Reuse | `ticket-type.service.ts`, `coupon.service.ts` |
| CR05 | CREATOR | `/creator/events/:id/orders`, `/attendees`, `/staff`, `/check-in` | `creator/events/[id]/orders.tsx`, `creator/events/[id]/attendees.tsx`, `creator/events/[id]/staff.tsx`, `creator/events/[id]/check-in.tsx` | `GET /creator/orders`, `GET /creator/orders/:id`, `GET /creator/attendees`, `GET /creator/events/:id/attendees/export`, `GET/POST/DELETE /creator/events/:id/staff`, `GET /creator/events/:id/check-in/summary`, `GET /creator/check-in-monitoring` | `orderListQuerySchema`, `addStaffSchema` | `requireActiveOrganizer` (`orders`, `check-in` perms) | Export CSV memakai Bearer token + `expo-file-system` + `expo-sharing` (native) / Blob download (web); revoke staff dengan konfirmasi | Reuse | `event.routes.ts`, `workspace.routes.ts` |
| CR06 | CREATOR | `/creator/finance`, `/ledger`, `/event-reports`, `/bank-accounts`, `/payouts` | `creator/(tabs)/finance.tsx`, `creator/finance/ledger.tsx`, `creator/finance/reports.tsx`, `creator/finance/banks.tsx`, `creator/finance/payouts.tsx` | `GET /creator/financial-overview`, `GET /creator/ledger`, `GET /creator/event-reports`, `GET/POST/DELETE /creator/bank-accounts`, `GET/POST /creator/payouts`, `POST /auth/reauth` | `periodSchema`, `ledgerQuerySchema`, `bankSchema`, `payoutSchema` | `requireActiveOrganizer` (`finance`, `payouts`) + **`requireReauth`** untuk mutasi rekening | Saldo murni dari server (`available`, `pending H+1 WIB`, `reserved`, `totalWithdrawn`); dialog reauth password saat `REAUTH_REQUIRED`; `idempotencyKey` (16-150 char) untuk payout | Reuse | `finance.routes.ts`, `payout.service.ts` |
| CR07 | CREATOR | `/creator/support`, `/creator/notifications`, `/creator/account/*` | `creator/(tabs)/account.tsx`, `creator/support.tsx`, `creator/notifications.tsx` | `GET/POST /creator/support`, `GET /creator/notifications`, `PATCH /creator/notifications/:id/read`, `POST /creator/notifications/read-all` | `supportSchema` | `requireActiveOrganizer` (`support` perm) | Notifikasi in-app workspace terpisah dari push customer; tombol switch kembali ke Mode Pembeli | Reuse | `workspace.routes.ts`, `inbox.service.ts` |

### 4.4 Admin & Superadmin: Deferred ke P2 (Control Plane Web v1)

Seluruh fitur berikut tetap beroperasi di web (`gofest-fe`) dan secara sengaja tidak dimasukkan ke navigasi mobile v1 sesuai PRD §2 & §8:

| Web Route | Endpoint Backend | Status Mobile v1 | Catatan |
|---|---|---|---|
| `/admin/dashboard`, `/admin/users`, `/admin/organizers`, `/admin/events`, `/admin/orders`, `/admin/payments`, `/admin/refunds` | `/api/v1/admin/*` | Defer (P2) | Moderasi organizer/event, resolusi `PAYMENT_REVIEW`, review refund tetap di Admin Web. |
| `/admin/finance`, `/admin/ledger`, `/admin/payouts`, `/admin/event-reports` | `/api/v1/admin/financial-overview`, `/payouts/*` | Defer (P2) | Eksekusi & review payout tetap memerlukan kontrol web + audit log. |
| `/admin/cms/*`, `/admin/cms/preview`, `/admin/featured-events`, `/admin/content`, `/admin/categories` | `/api/v1/admin/cms/*`, `/admin/categories` | Defer (P2) | Mobile customer hanya membaca endpoint publik (`/cms/site`, `/cms/pages/:slug`, `/categories`), bukan preview admin. |
| `/admin/admins`, `/admin/permissions`, `/admin/settings`, `/admin/audit-logs`, `/admin/support`, `/admin/notifications` | `/api/v1/admin/admins`, `/permissions`, `/settings`, `/audit-logs` | Defer (P2) | Superadmin control plane tetap di web. |

---

## 5. Daftar API Gaps & Fitur Deferred (Eksplisit)

| Item | Status | Penjelasan & Rencana |
|---|---|---|
| Saved Events / Favorites | Deferred (tidak ada API backend) | Web `/account/favorites` juga menyatakan fitur belum tersedia. Tab/fitur favorit palsu dari proyek mobile lama dihapus agar tidak menyesatkan pengguna. |
| Push Notification Customer (FCM/APNs) | Deferred (butuh tabel device token & delivery worker) | Belum ada endpoint registrasi device token di backend. Hanya in-app workspace notifications (`/creator/notifications`) yang aktif. |
| Download PDF E-Ticket | Deferred (tidak ada endpoint download PDF) | `ticket-pdf.ts` hanya dipakai untuk lampiran email server (`email.service.ts`), belum ada route HTTP download PDF. Mobile menampilkan QR resmi dari `/tickets/:code/qr` dan info e-ticket dikirim ke email. |
| Penghapusan Akun Mandiri (Store Compliance Gap) | Gap dicatat sebelum rilis publik App Store / Play Store | Backend belum memiliki endpoint self-service delete account (`DELETE /account` / anonymization flow). Dicatat pada checklist pra-rilis store; tidak membuat tombol hapus akun palsu di UI. |
| Deep link Reset Password dari Email | Gap minor backend | `auth.service.ts` mengirim tautan `${WEB_URL}/reset-password?token=...`. Mobile mendukung Universal/App Link untuk `/reset-password?token=...` sekaligus input token manual agar tetap bisa diuji di development tanpa domain Apple/Android App Links terverifikasi. |
| Reserved Seating / Seat Map, Resale, Transfer Tiket, Loyalty, Wallet Customer, Social Feed, Cross-event Cart, AI Features | Out of Scope (PRD §2) | Seluruh layar/komponen `seat-map` dan `wristband` dari template lama dihapus. |
