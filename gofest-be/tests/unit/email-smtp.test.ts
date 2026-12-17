import { describe, expect, it, vi } from 'vitest';
import {
  BASE_RETRY_DELAY_MS,
  MAX_RETRY_DELAY_MS,
  SmtpDeliveryError,
  buildSmtpTransportOptions,
  classifySmtpError,
  getRetryDelayMs,
  isDueForRetry,
  sanitizeEmailErrorMessage,
  verifySmtpConnection,
  type MailTransportLike,
} from '../../src/modules/notifications/email.service';
import {
  renderEmail,
  resolvePublicEmailLogoUrl,
} from '../../src/modules/notifications/email.templates';
import { addCalendarMonths } from '../../src/modules/organizers/organizer-ban';

describe('Resend SMTP transport configuration', () => {
  it('builds STARTTLS options for Resend SMTP on port 587', () => {
    const options = buildSmtpTransportOptions({
      host: 'smtp.resend.com',
      port: 587,
      user: 'resend',
      password: 're_test_api_key_placeholder',
    });

    expect(options.host).toBe('smtp.resend.com');
    expect(options.port).toBe(587);
    expect(options.secure).toBe(false);
    expect(options.requireTLS).toBe(true);
    expect(options.auth).toEqual({
      user: 'resend',
      pass: 're_test_api_key_placeholder',
    });
    expect(options.tls).toEqual({ minVersion: 'TLSv1.2' });
    expect(options.connectionTimeout).toBeGreaterThan(0);
    expect(options.socketTimeout).toBeGreaterThan(0);
  });

  it('uses implicit TLS when port 465 is configured', () => {
    const options = buildSmtpTransportOptions({
      host: 'smtp.resend.com',
      port: 465,
      user: 'resend',
      password: 're_test_api_key_placeholder',
    });

    expect(options.secure).toBe(true);
    expect(options.requireTLS).toBe(false);
  });

  it('rejects missing SMTP credentials with non-retryable SMTP_AUTH_MISSING', () => {
    expect(() =>
      buildSmtpTransportOptions({
        host: 'smtp.resend.com',
        port: 587,
        user: 'resend',
        password: '',
      }),
    ).toThrowError(SmtpDeliveryError);

    try {
      buildSmtpTransportOptions({
        host: 'smtp.resend.com',
        port: 587,
        user: 'resend',
        password: undefined,
      });
    } catch (error) {
      expect(error).toBeInstanceOf(SmtpDeliveryError);
      expect((error as SmtpDeliveryError).code).toBe('SMTP_AUTH_MISSING');
      expect((error as SmtpDeliveryError).retryable).toBe(false);
    }
  });
});

describe('SMTP error classification and redaction', () => {
  it('classifies SMTP 535 authentication failure as non-retryable without leaking credentials', () => {
    const classified = classifySmtpError({
      code: 'EAUTH',
      responseCode: 535,
      message: 'Invalid login: 535 API key re_superSecretKey123456 is invalid',
    });

    expect(classified.code).toBe('SMTP_AUTH_FAILED');
    expect(classified.retryable).toBe(false);
    expect(classified.responseCode).toBe(535);
    expect(classified.safeMessage).not.toContain('re_superSecretKey123456');
  });

  it('classifies Resend sandbox or unverified domain rejection as non-retryable', () => {
    const classified = classifySmtpError({
      responseCode: 403,
      message:
        'You can only send testing emails to your own email address. To send emails to other recipients, please verify a domain at resend.com/domains.',
    });

    expect(classified.code).toBe('SMTP_DOMAIN_ERROR');
    expect(classified.retryable).toBe(false);
  });

  it('classifies rate limit and timeout errors as retryable', () => {
    const rateLimited = classifySmtpError({
      responseCode: 429,
      message: 'Too many requests; rate limit exceeded',
    });
    expect(rateLimited.code).toBe('SMTP_RATE_LIMITED');
    expect(rateLimited.retryable).toBe(true);

    const timedOut = classifySmtpError({
      code: 'ETIMEDOUT',
      message: 'Connection timed out',
    });
    expect(timedOut.code).toBe('SMTP_TIMEOUT');
    expect(timedOut.retryable).toBe(true);

    const connRefused = classifySmtpError({
      code: 'ECONNREFUSED',
      message: 'connect ECONNREFUSED 127.0.0.1:587',
    });
    expect(connRefused.code).toBe('SMTP_CONNECTION_ERROR');
    expect(connRefused.retryable).toBe(true);
  });

  it('sanitizes Resend API keys, six-digit OTP codes, and passwords from error strings', () => {
    const sanitized = sanitizeEmailErrorMessage(
      'Failed sending OTP 482913 with password=mySecretValue and key re_live_abcdef1234567890',
    );

    expect(sanitized).not.toContain('482913');
    expect(sanitized).not.toContain('mySecretValue');
    expect(sanitized).not.toContain('re_live_abcdef1234567890');
    expect(sanitized).toContain('[REDACTED_CODE]');
    expect(sanitized).toContain('[REDACTED_API_KEY]');
  });
});

describe('exponential backoff and SMTP connection verification', () => {
  it('computes exponential retry delays capped at MAX_RETRY_DELAY_MS', () => {
    expect(getRetryDelayMs(0)).toBe(0);
    expect(getRetryDelayMs(1)).toBe(BASE_RETRY_DELAY_MS);
    expect(getRetryDelayMs(2)).toBe(BASE_RETRY_DELAY_MS * 2);
    expect(getRetryDelayMs(3)).toBe(BASE_RETRY_DELAY_MS * 4);
    expect(getRetryDelayMs(4)).toBe(BASE_RETRY_DELAY_MS * 8);
    expect(getRetryDelayMs(10)).toBe(MAX_RETRY_DELAY_MS);
  });

  it('determines retry eligibility strictly after backoff duration elapses', () => {
    const updatedAt = new Date('2026-01-01T10:00:00.000Z');
    expect(
      isDueForRetry({ attempts: 0, updatedAt }, new Date('2026-01-01T10:00:00.000Z')),
    ).toBe(true);
    expect(
      isDueForRetry({ attempts: 1, updatedAt }, new Date('2026-01-01T10:00:29.000Z')),
    ).toBe(false);
    expect(
      isDueForRetry({ attempts: 1, updatedAt }, new Date('2026-01-01T10:00:30.000Z')),
    ).toBe(true);
    expect(
      isDueForRetry({ attempts: 2, updatedAt }, new Date('2026-01-01T10:00:59.000Z')),
    ).toBe(false);
    expect(
      isDueForRetry({ attempts: 2, updatedAt }, new Date('2026-01-01T10:01:00.000Z')),
    ).toBe(true);
  });

  it('verifies SMTP connection via transport and reports classified errors cleanly', async () => {
    const okTransport: MailTransportLike = {
      sendMail: vi.fn(),
      verify: vi.fn().mockResolvedValue(true),
    };
    const okResult = await verifySmtpConnection(okTransport);
    expect(okResult.ok).toBe(true);

    const badAuthTransport: MailTransportLike = {
      sendMail: vi.fn(),
      verify: vi.fn().mockRejectedValue({
        code: 'EAUTH',
        responseCode: 535,
        message: 'Invalid API key re_bad_key_123456',
      }),
    };
    const failResult = await verifySmtpConnection(badAuthTransport);
    expect(failResult).toMatchObject({
      ok: false,
      errorCode: 'SMTP_AUTH_FAILED',
      retryable: false,
    });
    if (!failResult.ok) {
      expect(failResult.message).not.toContain('re_bad_key_123456');
    }
  });
});

describe('email logo resolution and OTP template rendering', () => {
  it('suppresses broken localhost or tunnel logo URLs and allows public HTTPS URLs', () => {
    expect(resolvePublicEmailLogoUrl({ webUrl: 'http://localhost:5173', emailLogoUrl: '' })).toBeNull();
    expect(resolvePublicEmailLogoUrl({ webUrl: 'https://localhost:5443', emailLogoUrl: '' })).toBeNull();
    expect(resolvePublicEmailLogoUrl({ webUrl: 'https://127.0.0.1:5443', emailLogoUrl: '' })).toBeNull();
    expect(resolvePublicEmailLogoUrl({ webUrl: 'https://192.168.1.5', emailLogoUrl: '' })).toBeNull();
    expect(
      resolvePublicEmailLogoUrl({
        webUrl: 'https://demo.ngrok-free.dev',
        emailLogoUrl: '',
      }),
    ).toBeNull();

    expect(resolvePublicEmailLogoUrl({ webUrl: 'https://gofest.id', emailLogoUrl: '' })).toBe(
      'https://gofest.id/assets/gofest-logo.png',
    );
    expect(
      resolvePublicEmailLogoUrl({
        webUrl: 'http://localhost:5173',
        emailLogoUrl: 'https://cdn.gofest.id/brand/logo.png',
      }),
    ).toBe('https://cdn.gofest.id/brand/logo.png');
  });

  it('renders responsive Gofest OTP email without broken localhost image or em dashes', () => {
    const rendered = renderEmail(
      'REGISTRATION_OTP',
      { code: '654321', expiresMinutes: 10 },
      { webUrl: 'https://localhost:5443', emailLogoUrl: '' },
    );

    expect(rendered.html).toContain('Verifikasi email Gofest');
    expect(rendered.html).toContain('654321');
    expect(rendered.html).toContain('#0052CC');
    expect(rendered.html).toContain('#101828');
    expect(rendered.html).toContain('10 menit');
    expect(rendered.html).toContain('jangan bagikan kode ini');
    expect(rendered.html).not.toContain('<img');
    expect(rendered.html).not.toContain('—');

    expect(rendered.text).toContain('654321');
    expect(rendered.text).toContain('10 menit');
    expect(rendered.text).toContain('jangan bagikan kode ini');
    expect(rendered.text).not.toContain('—');
  });

  it('includes public HTTPS logo image when deployed on a public HTTPS domain', () => {
    const rendered = renderEmail(
      'REGISTRATION_OTP',
      { code: '123456', expiresMinutes: 10 },
      { webUrl: 'https://gofest.id', emailLogoUrl: '' },
    );

    expect(rendered.html).toContain('src="https://gofest.id/assets/gofest-logo.png"');
    expect(rendered.html).toContain('alt="Gofest"');
  });

  it('renders all transactional templates cleanly without em dashes', () => {
    const reset = renderEmail('PASSWORD_RESET', {
      name: 'Rina',
      resetUrl: 'https://gofest.id/reset-password?token=abc',
      expiresMinutes: 30,
    });
    expect(reset.html).toContain('Atur ulang password');
    expect(reset.text).toContain('https://gofest.id/reset-password?token=abc');
    expect(reset.html).not.toContain('—');

    const orderCreated = renderEmail('ORDER_CREATED', {
      buyerName: 'Rina',
      orderCode: 'GF-20260001',
      eventTitle: 'Konser Jakarta',
      total: 250000,
      expiresAtFormatted: '10 Des 2026 15:00 WIB',
      paymentUrl: 'https://gofest.id/orders/GF-20260001',
    });
    expect(orderCreated.html).toContain('GF-20260001');
    expect(orderCreated.html).not.toContain('—');

    const paymentSuccess = renderEmail('PAYMENT_SUCCESS', {
      buyerName: 'Rina',
      orderCode: 'GF-20260001',
      eventTitle: 'Konser Jakarta',
      ticketCount: 2,
      ticketUrl: 'https://gofest.id/orders/GF-20260001/tickets',
    });
    expect(paymentSuccess.html).toContain('Pembayaran diterima');
    expect(paymentSuccess.html).not.toContain('—');

    const cancelled = renderEmail('EVENT_CANCELLED', {
      buyerName: 'Rina',
      orderCode: 'GF-20260001',
      eventTitle: 'Konser Jakarta',
      reason: 'Cuaca ekstrem',
    });
    expect(cancelled.html).toContain('Event dibatalkan');
    expect(cancelled.html).not.toContain('—');

    const submitted = renderEmail('ORGANIZER_APPLICATION_SUBMITTED', {
      name: 'Rina',
      organizationName: 'Soundwave <Live>',
      slug: 'soundwave-live',
      submittedAtFormatted: '17 Desember 2026',
      statusUrl: 'https://gofest.id/organizer/apply',
    });
    expect(submitted.html).toContain('Pengajuan partner Gofest diterima');
    expect(submitted.html).toContain('Soundwave &lt;Live&gt;');
    expect(submitted.html).toContain('Menunggu Review Admin');
    expect(submitted.html).not.toContain('—');
    expect(submitted.text).not.toContain('—');

    const approved = renderEmail('ORGANIZER_APPLICATION_APPROVED', {
      name: 'Rina',
      organizationName: 'Soundwave Live',
      note: 'Dokumen lengkap.',
      dashboardUrl: 'https://gofest.id/creator/dashboard',
    });
    expect(approved.html).toContain('Event Organizer (EO)');
    expect(approved.html).toContain('Dokumen lengkap.');
    expect(approved.html).toContain('https://gofest.id/creator/dashboard');
    expect(approved.html).not.toContain('—');
    expect(approved.text).not.toContain('—');

    const rejected = renderEmail('ORGANIZER_APPLICATION_REJECTED', {
      name: 'Rina',
      organizationName: 'Soundwave Live',
      reason: 'Portofolio acara belum sesuai.',
      reapplyBlockedUntilFormatted: '17 Juni 2027',
      banMonths: 6,
    });
    expect(rejected.html).toContain('Ditolak');
    expect(rejected.html).toContain('Portofolio acara belum sesuai.');
    expect(rejected.html).toContain('17 Juni 2027');
    expect(rejected.html).toContain('6 bulan');
    expect(rejected.html).not.toContain('—');
    expect(rejected.text).not.toContain('—');
  });

  it('adds 6 calendar months cleanly without overflowing shorter months', () => {
    const aug31 = new Date('2026-08-31T10:00:00.000Z');
    const plus6 = addCalendarMonths(aug31, 6);
    expect(plus6.toISOString()).toBe('2027-02-28T10:00:00.000Z');

    const dec17 = new Date('2026-12-17T03:00:00.000Z');
    expect(addCalendarMonths(dec17, 6).toISOString()).toBe('2027-06-17T03:00:00.000Z');
  });
});
