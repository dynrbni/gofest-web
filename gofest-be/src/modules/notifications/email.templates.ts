import type { EmailTemplate } from '@prisma/client';
import { env } from '../../config/env';

const FONT_STACK =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO_FONT_STACK =
  "'SFMono-Regular',Menlo,Monaco,Consolas,'Liberation Mono','Courier New',monospace";

export interface RenderEmailOptions {
  emailLogoUrl?: string;
  webUrl?: string;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function formatIdr(value: unknown): string {
  const number = Number(value ?? 0);
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(number) ? number : 0);
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || !host.includes('.')) {
    return true;
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.test') ||
    host.endsWith('.invalid') ||
    host.endsWith('.ngrok-free.dev') ||
    host.endsWith('.ngrok-free.app')
  ) {
    return true;
  }
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }
  return false;
}

export function resolvePublicEmailLogoUrl(options?: RenderEmailOptions): string | null {
  const explicitLogo = options?.emailLogoUrl !== undefined ? options.emailLogoUrl : env.EMAIL_LOGO_URL;
  if (explicitLogo) {
    try {
      const parsed = new URL(explicitLogo);
      if (parsed.protocol === 'https:' && !isPrivateOrLocalHostname(parsed.hostname)) {
        return parsed.href;
      }
    } catch {
      return null;
    }
  }

  const webUrl = options?.webUrl !== undefined ? options.webUrl : env.WEB_URL;
  if (!webUrl) return null;

  try {
    const parsed = new URL(webUrl);
    if (parsed.protocol !== 'https:' || isPrivateOrLocalHostname(parsed.hostname)) {
      return null;
    }
    return new URL('/assets/gofest-logo.png', parsed).href;
  } catch {
    return null;
  }
}

function renderBrandHeader(logoUrl: string | null): string {
  if (logoUrl) {
    return `<img src="${escapeHtml(logoUrl)}" alt="Gofest" width="128" height="40" style="display:block;border:0;outline:none;text-decoration:none;width:128px;max-width:100%;height:auto;" />`;
  }

  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
    <tr>
      <td align="center" valign="middle" width="28" height="28" style="width:28px;height:28px;background-color:#0052CC;border-radius:7px;font-family:${FONT_STACK};font-size:16px;font-weight:700;line-height:28px;color:#FFFFFF;text-align:center;">G</td>
      <td width="10" style="width:10px;font-size:0;line-height:0;">&nbsp;</td>
      <td valign="middle" style="font-family:${FONT_STACK};font-size:20px;font-weight:700;letter-spacing:-0.3px;line-height:1;color:#101828;">Gofest</td>
    </tr>
  </table>`;
}

function layout(
  title: string,
  body: string,
  preheader: string,
  options?: RenderEmailOptions,
): string {
  const logoUrl = resolvePublicEmailLogoUrl(options);

  return `<!doctype html>
<html lang="id">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1.0" />
    <meta name="color-scheme" content="light" />
    <meta name="supported-color-schemes" content="light" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#F8FAFC;color:#101828;font-family:${FONT_STACK};-webkit-font-smoothing:antialiased;">
    <div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#F8FAFC;mso-hide:all;">${escapeHtml(preheader)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;background-color:#F8FAFC;">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;border-collapse:separate;background-color:#FFFFFF;border:1px solid #E4E7EC;border-radius:12px;overflow:hidden;">
            <tr>
              <td height="3" style="height:3px;background-color:#0052CC;font-size:0;line-height:0;">&nbsp;</td>
            </tr>
            <tr>
              <td style="padding:28px 28px 20px 28px;border-bottom:1px solid #EAECF0;">
                ${renderBrandHeader(logoUrl)}
                <h1 style="margin:18px 0 0 0;font-family:${FONT_STACK};font-size:22px;line-height:1.3;font-weight:700;color:#101828;">${escapeHtml(title)}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;font-family:${FONT_STACK};font-size:15px;line-height:1.65;color:#344054;">
                ${body}
              </td>
            </tr>
            <tr>
              <td style="padding:18px 28px;background-color:#F9FAFB;border-top:1px solid #EAECF0;font-family:${FONT_STACK};font-size:12px;line-height:1.6;color:#667085;">
                Email ini dikirim otomatis oleh sistem Gofest. Mohon tidak membalas email ini.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function button(label: string, url: string): string {
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0 14px 0;border-collapse:collapse;">
    <tr>
      <td align="center" bgcolor="#0052CC" style="background-color:#0052CC;border-radius:8px;">
        <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;font-family:${FONT_STACK};font-size:14px;font-weight:600;line-height:1.2;color:#FFFFFF;text-decoration:none;border-radius:8px;">${escapeHtml(label)}</a>
      </td>
    </tr>
  </table>
  <p style="margin:0 0 16px 0;font-family:${FONT_STACK};font-size:12px;line-height:1.5;color:#667085;word-break:break-all;">${escapeHtml(url)}</p>`;
}

export function renderEmail(
  template: EmailTemplate,
  payload: Record<string, unknown>,
  options?: RenderEmailOptions,
): { html: string; text: string } {
  switch (template) {
    case 'REGISTRATION_OTP': {
      const rawCode = String(payload.code ?? '').trim();
      const code = escapeHtml(rawCode);
      const minutes = escapeHtml(payload.expiresMinutes ?? 10);
      const body = `<p style="margin:0 0 20px 0;color:#344054;">Gunakan kode verifikasi berikut untuk melanjutkan pendaftaran akun Gofest Anda.</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 22px 0;border-collapse:separate;background-color:#F4F7FC;border:1px solid #D9E4F5;border-radius:10px;">
          <tr>
            <td align="center" style="padding:22px 16px;">
              <p style="margin:0 0 8px 0;font-family:${FONT_STACK};font-size:12px;font-weight:600;line-height:1.4;color:#475467;">Kode verifikasi</p>
              <p style="margin:0;padding-left:10px;font-family:${MONO_FONT_STACK};font-size:36px;font-weight:700;line-height:1.2;letter-spacing:10px;color:#0052CC;">${code}</p>
              <p style="margin:12px 0 0 0;font-family:${FONT_STACK};font-size:13px;line-height:1.5;color:#475467;">Berlaku selama ${minutes} menit dan hanya dapat digunakan satu kali.</p>
            </td>
          </tr>
        </table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;border-top:1px solid #EAECF0;">
          <tr>
            <td style="padding-top:18px;font-family:${FONT_STACK};font-size:13px;line-height:1.6;color:#475467;">
              <p style="margin:0 0 10px 0;">Demi keamanan akun, jangan bagikan kode ini kepada siapa pun, termasuk pihak yang mengaku dari Gofest.</p>
              <p style="margin:0;">Jika Anda tidak merasa melakukan pendaftaran di Gofest, abaikan saja email ini.</p>
            </td>
          </tr>
        </table>`;

      return {
        html: layout(
          'Verifikasi email Gofest',
          body,
          `Kode verifikasi pendaftaran akun Gofest berlaku selama ${minutes} menit.`,
          options,
        ),
        text: [
          'Verifikasi email Gofest',
          '',
          'Gunakan kode verifikasi berikut untuk melanjutkan pendaftaran akun Gofest Anda:',
          '',
          rawCode,
          '',
          `Kode berlaku selama ${minutes} menit dan hanya dapat digunakan satu kali.`,
          '',
          'Demi keamanan akun, jangan bagikan kode ini kepada siapa pun, termasuk pihak yang mengaku dari Gofest.',
          'Jika Anda tidak merasa melakukan pendaftaran di Gofest, abaikan saja email ini.',
          '',
          'Email ini dikirim otomatis oleh sistem Gofest. Mohon tidak membalas email ini.',
        ].join('\n'),
      };
    }
    case 'PASSWORD_RESET': {
      const name = escapeHtml(payload.name ?? 'Pengguna Gofest');
      const resetUrl = String(payload.resetUrl ?? '');
      const minutes = escapeHtml(payload.expiresMinutes ?? 30);
      const html = layout(
        'Atur ulang password',
        `<p style="margin:0 0 14px 0;">Halo ${name},</p>
         <p style="margin:0 0 8px 0;">Kami menerima permintaan untuk mengatur ulang password akun Gofest Anda. Tautan ini berlaku selama ${minutes} menit dan hanya dapat dipakai satu kali.</p>
         ${button('Atur password baru', resetUrl)}
         <p style="margin:8px 0 0 0;font-size:13px;color:#475467;">Jika Anda tidak meminta perubahan password, abaikan email ini. Password lama tetap berlaku.</p>`,
        `Tautan atur ulang password akun Gofest berlaku selama ${minutes} menit.`,
        options,
      );
      return {
        html,
        text: `Halo ${payload.name ?? 'Pengguna Gofest'}, buka tautan berikut untuk mengatur ulang password: ${resetUrl}. Tautan berlaku ${minutes} menit.`,
      };
    }
    case 'ORDER_CREATED': {
      const html = layout(
        'Pesanan menunggu pembayaran',
        `<p style="margin:0 0 14px 0;">Halo ${escapeHtml(payload.buyerName)},</p>
         <p style="margin:0 0 14px 0;">Pesanan <strong style="color:#101828;">${escapeHtml(payload.orderCode)}</strong> untuk <strong style="color:#101828;">${escapeHtml(payload.eventTitle)}</strong> sudah dibuat.</p>
         <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 8px 0;background-color:#F8FAFC;border:1px solid #EAECF0;border-radius:8px;">
           <tr>
             <td style="padding:14px 16px;font-size:14px;line-height:1.6;color:#344054;">
               Total pembayaran: <strong style="color:#101828;">${formatIdr(payload.total)}</strong><br />
               Batas waktu pembayaran: <strong style="color:#101828;">${escapeHtml(payload.expiresAtFormatted)}</strong>
             </td>
           </tr>
         </table>
         ${button('Buka halaman pembayaran', String(payload.paymentUrl ?? ''))}
         <p style="margin:0;font-size:13px;color:#475467;">Status pesanan dapat dicek kapan saja melalui halaman yang sama.</p>`,
        `Pesanan ${String(payload.orderCode ?? '')} menunggu pembayaran sebesar ${formatIdr(payload.total)}.`,
        options,
      );
      return {
        html,
        text: `Pesanan ${payload.orderCode} untuk ${payload.eventTitle} menunggu pembayaran. Total ${formatIdr(payload.total)}. Buka ${payload.paymentUrl}.`,
      };
    }
    case 'PAYMENT_SUCCESS': {
      const html = layout(
        'Pembayaran diterima',
        `<p style="margin:0 0 14px 0;">Halo ${escapeHtml(payload.buyerName)},</p>
         <p style="margin:0 0 8px 0;">Pembayaran untuk pesanan <strong style="color:#101828;">${escapeHtml(payload.orderCode)}</strong> sudah kami terima. ${escapeHtml(payload.ticketCount)} tiket untuk <strong style="color:#101828;">${escapeHtml(payload.eventTitle)}</strong> sudah diterbitkan.</p>
         ${button('Buka tiket digital', String(payload.ticketUrl ?? ''))}
         <p style="margin:0;font-size:13px;color:#475467;">Simpan halaman tiket atau lampiran PDF sebelum datang ke venue. Setiap QR hanya dapat dipakai satu kali.</p>`,
        `Pembayaran pesanan ${String(payload.orderCode ?? '')} diterima dan tiket sudah diterbitkan.`,
        options,
      );
      return {
        html,
        text: `Pembayaran diterima. ${payload.ticketCount} tiket untuk ${payload.eventTitle} sudah terbit. Buka ${payload.ticketUrl}.`,
      };
    }
    case 'EVENT_CANCELLED': {
      const html = layout(
        'Event dibatalkan',
        `<p style="margin:0 0 14px 0;">Halo ${escapeHtml(payload.buyerName)},</p>
         <p style="margin:0 0 12px 0;">Event <strong style="color:#101828;">${escapeHtml(payload.eventTitle)}</strong> dibatalkan oleh organizer.</p>
         <p style="margin:0 0 12px 0;">Pesanan <strong style="color:#101828;">${escapeHtml(payload.orderCode)}</strong> akan ditinjau untuk proses pengembalian dana. Tim Gofest akan menghubungi Anda melalui email terdaftar.</p>
         <p style="margin:0;font-size:13px;color:#475467;">Alasan: ${escapeHtml(payload.reason ?? 'Tidak disebutkan')}</p>`,
        `Pemberitahuan pembatalan event ${String(payload.eventTitle ?? '')}.`,
        options,
      );
      return {
        html,
        text: `Event ${payload.eventTitle} dibatalkan. Pesanan ${payload.orderCode} akan ditinjau untuk pengembalian dana. Alasan: ${payload.reason ?? 'Tidak disebutkan'}.`,
      };
    }
    case 'ORGANIZER_APPLICATION_SUBMITTED': {
      const name = String(payload.name ?? 'Pengguna Gofest');
      const organizationName = String(payload.organizationName ?? 'Organisasi Kamu');
      const slug = String(payload.slug ?? '');
      const submittedAtFormatted = String(payload.submittedAtFormatted ?? '');
      const statusUrl = String(payload.statusUrl ?? '');
      const body = `<p style="margin:0 0 14px 0;">Halo ${escapeHtml(name)},</p>
        <p style="margin:0 0 16px 0;">Pengajuan kamu untuk menjadi Partner Event Organizer (EO) di Gofest sudah kami terima dan masuk ke antrean peninjauan Admin.</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 18px 0;background-color:#F4F7FC;border:1px solid #D9E4F5;border-radius:10px;">
          <tr>
            <td style="padding:16px 18px;font-size:14px;line-height:1.7;color:#344054;">
              Nama Organisasi: <strong style="color:#101828;">${escapeHtml(organizationName)}</strong><br />
              ${slug ? `Username Organizer: <strong style="color:#101828;">@${escapeHtml(slug)}</strong><br />` : ''}${submittedAtFormatted ? `Tanggal Pengajuan: <strong style="color:#101828;">${escapeHtml(submittedAtFormatted)}</strong><br />` : ''}Status: <strong style="color:#0052CC;">Menunggu Review Admin</strong>
            </td>
          </tr>
        </table>
        <p style="margin:0 0 8px 0;">Tim Admin atau Superadmin Gofest akan meninjau data pengajuan kamu. Kami akan mengirimkan email kembali segera setelah keputusan peninjauan selesai.</p>
        ${statusUrl ? button('Lihat status pengajuan', statusUrl) : ''}`;

      return {
        html: layout(
          'Pengajuan partner Gofest diterima',
          body,
          `Pengajuan Event Organizer untuk ${organizationName} sudah diterima dan menunggu review Admin.`,
          options,
        ),
        text: [
          'Pengajuan partner Gofest diterima',
          '',
          `Halo ${name},`,
          '',
          `Pengajuan kamu untuk menjadi Partner Event Organizer (EO) atas nama "${organizationName}" sudah kami terima dan sedang menunggu review Admin atau Superadmin Gofest.`,
          ...(slug ? [`Username Organizer: @${slug}`] : []),
          ...(submittedAtFormatted ? [`Tanggal Pengajuan: ${submittedAtFormatted}`] : []),
          'Status: Menunggu Review Admin',
          '',
          'Kami akan mengirimkan email pemberitahuan segera setelah proses review selesai.',
          ...(statusUrl ? ['', `Cek status pengajuan: ${statusUrl}`] : []),
        ].join('\n'),
      };
    }
    case 'ORGANIZER_APPLICATION_APPROVED': {
      const name = String(payload.name ?? 'Pengguna Gofest');
      const organizationName = String(payload.organizationName ?? 'Organisasi Kamu');
      const note = typeof payload.note === 'string' && payload.note.trim() ? payload.note.trim() : null;
      const dashboardUrl = String(payload.dashboardUrl ?? '');
      const body = `<p style="margin:0 0 14px 0;">Halo ${escapeHtml(name)},</p>
        <p style="margin:0 0 16px 0;">Selamat! Pengajuan kamu untuk menjadi Partner Event Organizer (EO) di Gofest telah <strong style="color:#067647;">disetujui</strong>.</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 18px 0;background-color:#ECFDF3;border:1px solid #ABEFC6;border-radius:10px;">
          <tr>
            <td style="padding:16px 18px;font-size:14px;line-height:1.7;color:#067647;">
              Organisasi: <strong style="color:#054F31;">${escapeHtml(organizationName)}</strong><br />
              Status Akun: <strong style="color:#054F31;">Aktif sebagai Event Organizer (EO)</strong>${note ? `<br />Catatan Admin: <span style="color:#065F46;">${escapeHtml(note)}</span>` : ''}
            </td>
          </tr>
        </table>
        <p style="margin:0 0 8px 0;">Role akun Gofest kamu sudah berubah secara otomatis menjadi Event Organizer. Sekarang kamu dapat membuka dashboard EO untuk membuat event, mengatur tipe tiket, dan memantau penjualan.</p>
        ${dashboardUrl ? button('Buka Dashboard EO', dashboardUrl) : ''}`;

      return {
        html: layout(
          'Pengajuan Event Organizer disetujui',
          body,
          `Selamat, pengajuan Event Organizer untuk ${organizationName} disetujui dan role akun kamu kini menjadi EO.`,
          options,
        ),
        text: [
          'Pengajuan Event Organizer disetujui',
          '',
          `Halo ${name},`,
          '',
          `Selamat! Pengajuan partner Event Organizer untuk "${organizationName}" telah disetujui.`,
          'Role akun Gofest kamu sudah berubah otomatis menjadi Event Organizer (EO).',
          ...(note ? [`Catatan Admin: ${note}`] : []),
          '',
          'Kamu sekarang dapat masuk ke Dashboard EO untuk membuat event dan mengelola penjualan tiket.',
          ...(dashboardUrl ? ['', `Buka Dashboard EO: ${dashboardUrl}`] : []),
        ].join('\n'),
      };
    }
    case 'ORGANIZER_APPLICATION_REJECTED': {
      const name = String(payload.name ?? 'Pengguna Gofest');
      const organizationName = String(payload.organizationName ?? 'Organisasi Kamu');
      const reason = String(payload.reason ?? 'Pengajuan belum memenuhi kriteria verifikasi partner Gofest.');
      const blockedUntilFormatted = String(payload.reapplyBlockedUntilFormatted ?? '');
      const banMonths = Number(payload.banMonths ?? 6);
      const body = `<p style="margin:0 0 14px 0;">Halo ${escapeHtml(name)},</p>
        <p style="margin:0 0 16px 0;">Terima kasih telah mengajukan diri sebagai Partner Event Organizer (EO) di Gofest. Setelah dilakukan peninjauan, pengajuan untuk <strong style="color:#101828;">${escapeHtml(organizationName)}</strong> belum dapat kami setujui saat ini.</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 18px 0;background-color:#FEF3F2;border:1px solid #FECDCA;border-radius:10px;">
          <tr>
            <td style="padding:16px 18px;font-size:14px;line-height:1.7;color:#912018;">
              Status Pengajuan: <strong style="color:#7A271A;">Ditolak</strong><br />
              Alasan Penolakan: <strong style="color:#7A271A;">${escapeHtml(reason)}</strong><br />
              Role Akun: <strong style="color:#7A271A;">Tetap Pengguna Biasa (USER)</strong>${blockedUntilFormatted ? `<br />Masa Ban Pengajuan EO: <strong style="color:#7A271A;">${escapeHtml(banMonths)} bulan (dapat mengajukan lagi mulai ${escapeHtml(blockedUntilFormatted)})</strong>` : `<br />Masa Ban Pengajuan EO: <strong style="color:#7A271A;">${escapeHtml(banMonths)} bulan</strong>`}
            </td>
          </tr>
        </table>
        <p style="margin:0 0 10px 0;">Sesuai kebijakan verifikasi partner Gofest, akun yang pengajuannya ditolak tetap memiliki role pengguna biasa dan tidak dapat mengajukan permohonan Event Organizer kembali selama ${escapeHtml(banMonths)} bulan${blockedUntilFormatted ? ` (hingga ${escapeHtml(blockedUntilFormatted)})` : ''}.</p>
        <p style="margin:0;font-size:13px;color:#475467;">Kamu tetap dapat menggunakan akun Gofest seperti biasa untuk menjelajahi dan membeli tiket event.</p>`;

      return {
        html: layout(
          'Pengajuan Event Organizer ditolak',
          body,
          `Pengajuan Event Organizer untuk ${organizationName} ditolak. Role akun tetap USER dengan masa ban pengajuan ulang ${banMonths} bulan.`,
          options,
        ),
        text: [
          'Pengajuan Event Organizer ditolak',
          '',
          `Halo ${name},`,
          '',
          `Pengajuan partner Event Organizer untuk "${organizationName}" belum dapat disetujui.`,
          `Alasan Penolakan: ${reason}`,
          'Role Akun: Tetap Pengguna Biasa (USER)',
          blockedUntilFormatted
            ? `Masa Ban Pengajuan EO: ${banMonths} bulan. Kamu tidak dapat mengajukan menjadi EO lagi hingga ${blockedUntilFormatted}.`
            : `Masa Ban Pengajuan EO: ${banMonths} bulan.`,
          '',
          'Kamu tetap dapat menggunakan akun Gofest seperti biasa untuk membeli tiket event.',
        ].join('\n'),
      };
    }
    default: {
      const html = layout(
        'Informasi Gofest',
        '<p style="margin:0;">Ada informasi baru terkait akun Gofest Anda.</p>',
        'Informasi terbaru dari Gofest.',
        options,
      );
      return { html, text: 'Ada informasi baru terkait akun Gofest Anda.' };
    }
  }
}
