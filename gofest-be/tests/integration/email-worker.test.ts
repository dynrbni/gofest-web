import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import {
  enqueueEmail,
  processEmailQueue,
  type MailTransportLike,
  type SendMailInput,
} from '../../src/modules/notifications/email.service';
import {
  checkoutCustomerDetails,
  setupPublishedEvent,
  uniqueEmail,
} from '../helpers';

const app = createApp();

function createMockTransport(
  impl?: (mail: SendMailInput) => Promise<{
    messageId?: string;
    accepted?: unknown[];
    rejected?: unknown[];
    response?: string;
  }>,
) {
  const sent: SendMailInput[] = [];
  const sendMail = vi.fn(async (mail: SendMailInput) => {
    sent.push(mail);
    if (impl) return impl(mail);
    return {
      messageId: `<msg-${sent.length}@resend.dev>`,
      accepted: [mail.to],
      rejected: [],
      response: '250 OK',
    };
  });
  const verify = vi.fn().mockResolvedValue(true);
  const transport: MailTransportLike = { sendMail, verify };
  return { transport, sent, sendMail, verify };
}

describe('email queue worker and Resend SMTP delivery flow', () => {
  it('delivers registration OTP via SMTP and completes full verify + register flow', async () => {
    const email = uniqueEmail('otp-smtp');
    const mock = createMockTransport();

    const reqRes = await request(app)
      .post('/api/v1/auth/register/request-otp')
      .send({ email });
    expect(reqRes.status).toBe(200);
    expect(reqRes.body.data).not.toHaveProperty('code');
    expect(reqRes.body.data.testMode).toBe(false);

    const processed = await processEmailQueue({
      provider: 'smtp',
      transport: mock.transport,
    });
    expect(processed).toBe(1);
    expect(mock.sent).toHaveLength(1);
    expect(mock.sent[0]!.from).toBe(env.EMAIL_FROM);
    expect(mock.sent[0]!.to).toBe(email);
    expect(mock.sent[0]!.subject).toBe('Kode verifikasi akun Gofest');
    expect(mock.sent[0]!.html).toContain('Verifikasi email Gofest');

    const codeMatch = mock.sent[0]!.text.match(/\b(\d{6})\b/);
    expect(codeMatch).not.toBeNull();
    const deliveredCode = codeMatch![1]!;

    const outbox = await prisma.emailNotification.findFirstOrThrow({
      where: { to: email, template: 'REGISTRATION_OTP' },
    });
    expect(outbox.status).toBe('SENT');
    expect(outbox.provider).toBe('smtp');
    expect(outbox.attempts).toBe(1);
    expect(outbox.error).toBeNull();
    expect(outbox.sentAt).toBeInstanceOf(Date);

    const wrongCode = deliveredCode === '000000' ? '111111' : '000000';
    const invalidVerify = await request(app)
      .post('/api/v1/auth/register/verify-otp')
      .send({ challengeId: reqRes.body.data.challengeId, code: wrongCode });
    expect(invalidVerify.status).toBe(400);

    const validVerify = await request(app)
      .post('/api/v1/auth/register/verify-otp')
      .send({ challengeId: reqRes.body.data.challengeId, code: deliveredCode });
    expect(validVerify.status).toBe(200);
    expect(validVerify.body.data.verificationToken).toBeTruthy();
  });

  it('cancels previous pending OTP on resend and only dispatches the latest OTP', async () => {
    const email = uniqueEmail('resend-otp');
    const mock = createMockTransport();

    const first = await request(app)
      .post('/api/v1/auth/register/request-otp')
      .send({ email });
    expect(first.status).toBe(200);

    await prisma.registrationChallenge.update({
      where: { id: first.body.data.challengeId },
      data: { resendAt: new Date(0) },
    });

    const second = await request(app)
      .post('/api/v1/auth/register/request-otp')
      .send({ email });
    expect(second.status).toBe(200);

    const processed = await processEmailQueue({
      provider: 'smtp',
      transport: mock.transport,
    });
    expect(processed).toBe(1);
    expect(mock.sent).toHaveLength(1);

    const notifications = await prisma.emailNotification.findMany({
      where: { to: email, template: 'REGISTRATION_OTP' },
      orderBy: { createdAt: 'asc' },
    });
    expect(notifications).toHaveLength(2);
    expect(notifications[0]!.status).toBe('FAILED');
    expect(notifications[1]!.status).toBe('SENT');
  });

  it('skips sending expired OTP emails and marks them FAILED without calling SMTP', async () => {
    const email = uniqueEmail('expired-otp');
    const mock = createMockTransport();

    const res = await request(app)
      .post('/api/v1/auth/register/request-otp')
      .send({ email });
    expect(res.status).toBe(200);

    const afterExpiry = new Date(Date.now() + 11 * 60_000);
    const processed = await processEmailQueue({
      provider: 'smtp',
      transport: mock.transport,
      now: afterExpiry,
    });

    expect(processed).toBe(1);
    expect(mock.sendMail).not.toHaveBeenCalled();

    const outbox = await prisma.emailNotification.findFirstOrThrow({
      where: { to: email, template: 'REGISTRATION_OTP' },
    });
    expect(outbox.status).toBe('FAILED');
    expect(outbox.attempts).toBe(0);
    expect(outbox.error).toContain('kedaluwarsa');
  });

  it('skips sending OTP email if the challenge was already verified', async () => {
    const email = uniqueEmail('verified-otp');
    const mock = createMockTransport();

    const res = await request(app)
      .post('/api/v1/auth/register/request-otp')
      .send({ email });
    const outbox = await prisma.emailNotification.findFirstOrThrow({
      where: { to: email, template: 'REGISTRATION_OTP' },
    });
    const code = (outbox.payload as { code: string }).code;

    const verifyRes = await request(app)
      .post('/api/v1/auth/register/verify-otp')
      .send({ challengeId: res.body.data.challengeId, code });
    expect(verifyRes.status).toBe(200);

    const processed = await processEmailQueue({
      provider: 'smtp',
      transport: mock.transport,
    });
    expect(processed).toBe(1);
    expect(mock.sendMail).not.toHaveBeenCalled();

    const updated = await prisma.emailNotification.findUniqueOrThrow({ where: { id: outbox.id } });
    expect(updated.status).toBe('FAILED');
    expect(updated.error).toContain('diverifikasi');
  });

  it('marks email FAILED immediately on SMTP 535 auth error without exposing API key', async () => {
    const email = uniqueEmail('auth-fail');
    const mock = createMockTransport(async () => {
      throw Object.assign(new Error('535 Authentication failed for re_live_secret999999'), {
        code: 'EAUTH',
        responseCode: 535,
      });
    });

    const record = await enqueueEmail({
      to: email,
      subject: 'Tes Auth SMTP',
      template: 'PASSWORD_RESET',
      payload: {
        name: 'Pengguna',
        resetUrl: 'https://gofest.id/reset?token=test',
        expiresMinutes: 30,
      },
    });

    const processed = await processEmailQueue({
      provider: 'smtp',
      transport: mock.transport,
    });
    expect(processed).toBe(1);
    expect(mock.sendMail).toHaveBeenCalledTimes(1);

    const updated = await prisma.emailNotification.findUniqueOrThrow({ where: { id: record.id } });
    expect(updated.status).toBe('FAILED');
    expect(updated.attempts).toBe(1);
    expect(updated.sentAt).toBeNull();
    expect(updated.error).toContain('[SMTP_AUTH_FAILED]');
    expect(updated.error).not.toContain('re_live_secret999999');
  });

  it('never marks email SENT when SMTP rejects the recipient', async () => {
    const email = uniqueEmail('rejected-rcpt');
    const mock = createMockTransport(async (mail) => ({
      accepted: [],
      rejected: [mail.to],
      response: '550 Recipient rejected',
    }));

    const record = await enqueueEmail({
      to: email,
      subject: 'Tes Reject',
      template: 'PASSWORD_RESET',
      payload: {
        name: 'Pengguna',
        resetUrl: 'https://gofest.id/reset?token=test',
        expiresMinutes: 30,
      },
    });

    await processEmailQueue({
      provider: 'smtp',
      transport: mock.transport,
    });

    const updated = await prisma.emailNotification.findUniqueOrThrow({ where: { id: record.id } });
    expect(updated.status).toBe('FAILED');
    expect(updated.sentAt).toBeNull();
    expect(updated.error).toContain('[SMTP_RECIPIENT_REJECTED]');
  });

  it('retries transient SMTP failures with exponential backoff and succeeds once SMTP recovers', async () => {
    const email = uniqueEmail('retry-backoff');
    let attempt = 0;
    const mock = createMockTransport(async (mail) => {
      attempt += 1;
      if (attempt <= 2) {
        throw Object.assign(new Error('429 Too many requests'), {
          responseCode: 429,
        });
      }
      return {
        messageId: '<recovered@resend.dev>',
        accepted: [mail.to],
        rejected: [],
        response: '250 OK',
      };
    });

    const record = await enqueueEmail({
      to: email,
      subject: 'Tes Retry',
      template: 'PASSWORD_RESET',
      payload: {
        name: 'Pengguna',
        resetUrl: 'https://gofest.id/reset?token=retry',
        expiresMinutes: 30,
      },
    });

    const t0 = new Date('2026-06-01T12:00:00.000Z');
    await processEmailQueue({
      provider: 'smtp',
      transport: mock.transport,
      now: t0,
      baseRetryDelayMs: 30_000,
    });

    let state = await prisma.emailNotification.findUniqueOrThrow({ where: { id: record.id } });
    expect(state.status).toBe('PENDING');
    expect(state.attempts).toBe(1);
    expect(state.error).toContain('[SMTP_RATE_LIMITED]');

    // Too early (10s < 30s backoff) -> must NOT retry yet
    const skippedEarly = await processEmailQueue({
      provider: 'smtp',
      transport: mock.transport,
      now: new Date(t0.getTime() + 10_000),
      baseRetryDelayMs: 30_000,
    });
    expect(skippedEarly).toBe(0);
    expect(mock.sendMail).toHaveBeenCalledTimes(1);

    // At +30s -> attempt 2 fails -> next backoff is 60s
    await processEmailQueue({
      provider: 'smtp',
      transport: mock.transport,
      now: new Date(t0.getTime() + 30_000),
      baseRetryDelayMs: 30_000,
    });
    state = await prisma.emailNotification.findUniqueOrThrow({ where: { id: record.id } });
    expect(state.status).toBe('PENDING');
    expect(state.attempts).toBe(2);

    // At +70s (only 40s since attempt 2, < 60s) -> must NOT retry yet
    const skippedSecondBackoff = await processEmailQueue({
      provider: 'smtp',
      transport: mock.transport,
      now: new Date(t0.getTime() + 70_000),
      baseRetryDelayMs: 30_000,
    });
    expect(skippedSecondBackoff).toBe(0);
    expect(mock.sendMail).toHaveBeenCalledTimes(2);

    // At +90s (60s since attempt 2) -> attempt 3 succeeds
    const tSuccess = new Date(t0.getTime() + 90_000);
    await processEmailQueue({
      provider: 'smtp',
      transport: mock.transport,
      now: tSuccess,
      baseRetryDelayMs: 30_000,
    });
    state = await prisma.emailNotification.findUniqueOrThrow({ where: { id: record.id } });
    expect(state.status).toBe('SENT');
    expect(state.attempts).toBe(3);
    expect(state.error).toBeNull();
    expect(state.sentAt?.toISOString()).toBe(tSuccess.toISOString());
    expect(mock.sendMail).toHaveBeenCalledTimes(3);
  });

  it('prevents duplicate email delivery when multiple worker runs overlap concurrently', async () => {
    const email = uniqueEmail('dedup-concurrent');
    const mock = createMockTransport(async (mail) => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return {
        messageId: '<single-delivery@resend.dev>',
        accepted: [mail.to],
        rejected: [],
        response: '250 OK',
      };
    });

    const record = await enqueueEmail({
      to: email,
      subject: 'Tes Dedup',
      template: 'PASSWORD_RESET',
      payload: {
        name: 'Pengguna',
        resetUrl: 'https://gofest.id/reset?token=dedup',
        expiresMinutes: 30,
      },
    });

    const results = await Promise.all([
      processEmailQueue({ provider: 'smtp', transport: mock.transport }),
      processEmailQueue({ provider: 'smtp', transport: mock.transport }),
      processEmailQueue({ provider: 'smtp', transport: mock.transport }),
    ]);

    expect(results.reduce((sum, count) => sum + count, 0)).toBe(1);
    expect(mock.sendMail).toHaveBeenCalledTimes(1);

    const updated = await prisma.emailNotification.findUniqueOrThrow({ where: { id: record.id } });
    expect(updated.status).toBe('SENT');
    expect(updated.attempts).toBe(1);
  });

  it('delivers PAYMENT_SUCCESS email with PDF e-ticket attachment over SMTP', async () => {
    const { event, ticketType } = await setupPublishedEvent(app, { price: 0 });
    const buyerEmail = uniqueEmail('ticket-pdf');

    const checkout = await request(app)
      .post('/api/v1/orders')
      .send({
        eventId: event.id,
        buyerName: 'Budi Santoso',
        buyerEmail,
        buyerPhone: '081234567890',
        items: [{ ticketTypeId: ticketType.id, quantity: 1 }],
        acceptTerms: true,
        idempotencyKey: randomUUID(),
        ...checkoutCustomerDetails([{ ticketTypeId: ticketType.id, quantity: 1 }], 'Budi Santoso', buyerEmail),
      });
    expect(checkout.status).toBe(201);
    const orderCode = checkout.body.data.order.orderCode as string;

    const mock = createMockTransport();
    await processEmailQueue({ provider: 'smtp', transport: mock.transport });

    const orderCreatedMail = mock.sent.find(
      (mail) => mail.to === buyerEmail && mail.subject.includes(orderCode),
    );
    expect(orderCreatedMail).toBeDefined();

    const paymentMail = mock.sent.find(
      (mail) => mail.to === buyerEmail && mail.subject.includes('sudah terbit'),
    );
    expect(paymentMail).toBeDefined();
    expect(paymentMail!.html).toContain(orderCode);
    expect(paymentMail!.attachments).toHaveLength(1);
    expect(paymentMail!.attachments![0]!.filename).toBe(`Gofest-${orderCode}.pdf`);
    expect(paymentMail!.attachments![0]!.content.subarray(0, 4).toString('utf8')).toBe('%PDF');
  });
});
