import type { EmailTemplate, Prisma } from '@prisma/client';
import { Prisma as PrismaNamespace } from '@prisma/client';
import nodemailer, { type Transporter } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import { env } from '../../config/env';
import { safeCompare } from '../../lib/crypto';
import { logger } from '../../lib/logger';
import { prisma } from '../../lib/prisma';
import { registrationOtpHash } from '../auth/registration-otp';
import { createOrderTicketPdf } from '../tickets/ticket-pdf';
import { renderEmail } from './email.templates';

type DbClient = Prisma.TransactionClient | typeof prisma;

export const MAX_EMAIL_ATTEMPTS = 5;
export const BASE_RETRY_DELAY_MS = 30_000;
export const MAX_RETRY_DELAY_MS = 15 * 60_000;

export type SmtpErrorCode =
  | 'SMTP_AUTH_MISSING'
  | 'SMTP_AUTH_FAILED'
  | 'SMTP_DOMAIN_ERROR'
  | 'SMTP_RATE_LIMITED'
  | 'SMTP_TIMEOUT'
  | 'SMTP_CONNECTION_ERROR'
  | 'SMTP_RECIPIENT_REJECTED'
  | 'SMTP_DELIVERY_FAILED';

export interface ClassifiedSmtpError {
  code: SmtpErrorCode;
  retryable: boolean;
  safeMessage: string;
  responseCode?: number;
}

export interface EnqueueEmailInput {
  to: string;
  subject: string;
  template: EmailTemplate;
  payload: Record<string, unknown>;
}

export interface SendMailInput {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: { filename: string; content: Buffer }[];
}

export interface SendMailResult {
  messageId?: string;
  accepted?: unknown[];
  rejected?: unknown[];
  response?: string;
}

export interface MailTransportLike {
  sendMail(mail: SendMailInput): Promise<SendMailResult>;
  verify(): Promise<true | unknown>;
}

export interface ProcessEmailQueueOptions {
  limit?: number;
  now?: Date;
  provider?: 'console' | 'smtp';
  transport?: MailTransportLike;
  baseRetryDelayMs?: number;
  maxAttempts?: number;
}

export class SmtpDeliveryError extends Error {
  readonly code: SmtpErrorCode;
  readonly retryable: boolean;
  readonly responseCode?: number;

  constructor(code: SmtpErrorCode, message: string, retryable: boolean, responseCode?: number) {
    super(message);
    this.name = 'SmtpDeliveryError';
    this.code = code;
    this.retryable = retryable;
    this.responseCode = responseCode;
  }
}

export function sanitizeEmailErrorMessage(message: string): string {
  return message
    .replace(/\bre_[A-Za-z0-9_]{8,}\b/g, '[REDACTED_API_KEY]')
    .replace(/\b\d{6}\b/g, '[REDACTED_CODE]')
    .replace(/(password|pass|api[_-]?key|token|authorization)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .trim()
    .slice(0, 900);
}

export function classifySmtpError(error: unknown): ClassifiedSmtpError {
  if (error instanceof SmtpDeliveryError) {
    return {
      code: error.code,
      retryable: error.retryable,
      safeMessage: sanitizeEmailErrorMessage(error.message),
      responseCode: error.responseCode,
    };
  }

  const errObj = (error && typeof error === 'object' ? error : {}) as {
    code?: string;
    command?: string;
    responseCode?: number;
    response?: string;
    message?: string;
  };
  const code = typeof errObj.code === 'string' ? errObj.code.toUpperCase() : '';
  const responseCode = typeof errObj.responseCode === 'number' ? errObj.responseCode : undefined;
  const rawMessage = [errObj.message, errObj.response].filter(Boolean).join(' ') || 'Email gagal dikirim';
  const lower = rawMessage.toLowerCase();

  if (
    code === 'EAUTH' ||
    responseCode === 530 ||
    responseCode === 534 ||
    responseCode === 535 ||
    /authentication failed|invalid api key|invalid credentials|username and password not accepted|535\b/.test(
      lower,
    )
  ) {
    return {
      code: 'SMTP_AUTH_FAILED',
      retryable: false,
      safeMessage:
        'Autentikasi SMTP gagal. Periksa SMTP_USER dan API key Resend pada SMTP_PASSWORD.',
      responseCode,
    };
  }

  if (
    (responseCode && [403, 550, 553, 554].includes(responseCode)) &&
    /verify a domain|testing emails|only send testing|not verified|domain|from address|sender/.test(
      lower,
    )
  ) {
    return {
      code: 'SMTP_DOMAIN_ERROR',
      retryable: false,
      safeMessage: sanitizeEmailErrorMessage(
        `Domain pengirim atau alamat penerima ditolak SMTP (${responseCode}): ${rawMessage}`,
      ),
      responseCode,
    };
  }

  if (
    /verify a domain|only send testing emails to your own email|domain is not verified/.test(lower)
  ) {
    return {
      code: 'SMTP_DOMAIN_ERROR',
      retryable: false,
      safeMessage: sanitizeEmailErrorMessage(
        `Domain pengirim belum terverifikasi atau terbatas mode testing Resend: ${rawMessage}`,
      ),
      responseCode,
    };
  }

  if (
    responseCode === 429 ||
    responseCode === 421 ||
    responseCode === 450 ||
    responseCode === 451 ||
    responseCode === 452 ||
    /rate limit|too many requests|throttl|try again later/.test(lower)
  ) {
    return {
      code: 'SMTP_RATE_LIMITED',
      retryable: true,
      safeMessage: sanitizeEmailErrorMessage(
        `SMTP sedang membatasi laju pengiriman: ${rawMessage}`,
      ),
      responseCode,
    };
  }

  if (
    code === 'ETIMEDOUT' ||
    /timed?\s*out|timeout/.test(lower)
  ) {
    return {
      code: 'SMTP_TIMEOUT',
      retryable: true,
      safeMessage: sanitizeEmailErrorMessage(`Koneksi SMTP habis waktu: ${rawMessage}`),
      responseCode,
    };
  }

  if (
    ['ECONNECTION', 'ESOCKET', 'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH'].includes(
      code,
    ) ||
    /connection refused|connection reset|socket close|dns/.test(lower)
  ) {
    return {
      code: 'SMTP_CONNECTION_ERROR',
      retryable: true,
      safeMessage: sanitizeEmailErrorMessage(`Koneksi ke server SMTP gagal: ${rawMessage}`),
      responseCode,
    };
  }

  if (responseCode && responseCode >= 500 && responseCode < 600) {
    return {
      code: 'SMTP_RECIPIENT_REJECTED',
      retryable: false,
      safeMessage: sanitizeEmailErrorMessage(
        `Server SMTP menolak pengiriman (${responseCode}): ${rawMessage}`,
      ),
      responseCode,
    };
  }

  return {
    code: 'SMTP_DELIVERY_FAILED',
    retryable: true,
    safeMessage: sanitizeEmailErrorMessage(rawMessage),
    responseCode,
  };
}

export function getRetryDelayMs(attempts: number, baseDelayMs = BASE_RETRY_DELAY_MS): number {
  if (attempts <= 0) return 0;
  const delay = baseDelayMs * 2 ** (attempts - 1);
  return Math.min(delay, MAX_RETRY_DELAY_MS);
}

export function isDueForRetry(
  email: { attempts: number; updatedAt: Date },
  now: Date,
  baseDelayMs = BASE_RETRY_DELAY_MS,
): boolean {
  if (email.attempts <= 0) return true;
  const waitMs = getRetryDelayMs(email.attempts, baseDelayMs);
  return now.getTime() - email.updatedAt.getTime() >= waitMs;
}

export interface SmtpConfigInput {
  host?: string;
  port?: number;
  user?: string;
  password?: string;
}

export function buildSmtpTransportOptions(
  config: SmtpConfigInput = {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    user: env.SMTP_USER,
    password: env.SMTP_PASSWORD,
  },
): SMTPTransport.Options {
  const port = config.port ?? 587;
  const isImplicitTls = port === 465;

  if (!config.host) {
    throw new SmtpDeliveryError(
      'SMTP_AUTH_MISSING',
      'SMTP_HOST belum dikonfigurasi untuk pengiriman email.',
      false,
    );
  }
  if (!config.user || !config.password) {
    throw new SmtpDeliveryError(
      'SMTP_AUTH_MISSING',
      'Kredensial SMTP belum lengkap. Isi SMTP_USER dan SMTP_PASSWORD (API key Resend) pada backend .env.',
      false,
    );
  }

  return {
    host: config.host,
    port,
    secure: isImplicitTls,
    requireTLS: !isImplicitTls,
    auth: {
      user: config.user,
      pass: config.password,
    },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    tls: {
      minVersion: 'TLSv1.2',
    },
  };
}

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport(buildSmtpTransportOptions());
  }
  return transporter;
}

export function resetEmailTransporter(): void {
  transporter = null;
}

export async function verifySmtpConnection(
  customTransport?: MailTransportLike,
): Promise<
  | { ok: true; host: string; port: number; secure: boolean; requireTLS: boolean }
  | { ok: false; errorCode: SmtpErrorCode; message: string; retryable: boolean }
> {
  try {
    if (customTransport) {
      await customTransport.verify();
      const port = env.SMTP_PORT ?? 587;
      return {
        ok: true,
        host: env.SMTP_HOST ?? 'custom',
        port,
        secure: port === 465,
        requireTLS: port !== 465,
      };
    }

    const options = buildSmtpTransportOptions();
    const client = getTransporter();
    await client.verify();
    return {
      ok: true,
      host: options.host ?? '',
      port: options.port ?? 587,
      secure: Boolean(options.secure),
      requireTLS: Boolean(options.requireTLS),
    };
  } catch (error) {
    const classified = classifySmtpError(error);
    return {
      ok: false,
      errorCode: classified.code,
      message: classified.safeMessage,
      retryable: classified.retryable,
    };
  }
}

export async function enqueueEmail(input: EnqueueEmailInput, db: DbClient = prisma) {
  const record = await db.emailNotification.create({
    data: {
      to: input.to,
      subject: input.subject,
      template: input.template,
      payload: input.payload as PrismaNamespace.InputJsonValue,
    },
  });
  logger.info(
    {
      stage: 'queued',
      emailId: record.id,
      template: record.template,
      to: record.to,
    },
    'Email masuk antrean pengiriman',
  );
  return record;
}

async function deliver(
  input: {
    to: string;
    subject: string;
    template: EmailTemplate;
    html: string;
    text: string;
    attachment?: { filename: string; content: Buffer };
  },
  options: { provider: 'console' | 'smtp'; transport?: MailTransportLike },
): Promise<{ messageId: string | null }> {
  if (options.provider === 'console') {
    logger.info(
      {
        stage: 'console_delivered',
        to: input.to,
        template: input.template,
        subject: input.subject,
        preview:
          input.template === 'REGISTRATION_OTP'
            ? '[OTP disembunyikan dari log]'
            : input.attachment
              ? 'E-ticket PDF dilampirkan'
              : sanitizeEmailErrorMessage(input.text.slice(0, 300)),
      },
      'Email dikirim melalui console provider',
    );
    return { messageId: null };
  }

  const mailTransport = options.transport ?? getTransporter();
  const info = await mailTransport.sendMail({
    from: env.EMAIL_FROM,
    to: input.to,
    subject: input.subject,
    html: input.html,
    text: input.text,
    attachments: input.attachment ? [input.attachment] : undefined,
  });

  const rejectedCount = Array.isArray(info.rejected) ? info.rejected.length : 0;
  const acceptedCount = Array.isArray(info.accepted) ? info.accepted.length : 1;

  if (rejectedCount > 0 || acceptedCount === 0) {
    throw new SmtpDeliveryError(
      'SMTP_RECIPIENT_REJECTED',
      `Server SMTP menolak pengiriman ke penerima (${info.response ?? 'rejected'}).`,
      false,
    );
  }

  return { messageId: typeof info.messageId === 'string' ? info.messageId : null };
}

async function checkRegistrationOtpValidity(
  emailTo: string,
  payload: Record<string, unknown>,
  now: Date,
): Promise<{ valid: true } | { valid: false; reason: string }> {
  const expiresAtRaw = typeof payload.expiresAt === 'string' ? payload.expiresAt : null;
  if (expiresAtRaw) {
    const expiresAt = new Date(expiresAtRaw);
    if (Number.isFinite(expiresAt.getTime()) && expiresAt <= now) {
      return { valid: false, reason: 'OTP sudah kedaluwarsa sebelum dikirim' };
    }
  }

  const challengeId = typeof payload.challengeId === 'string' ? payload.challengeId : null;
  const code = typeof payload.code === 'string' ? payload.code : null;
  if (!challengeId) {
    return { valid: true };
  }

  const challenge = await prisma.registrationChallenge.findUnique({
    where: { id: challengeId },
    select: { email: true, codeHash: true, expiresAt: true, verifiedAt: true },
  });

  if (!challenge) {
    return { valid: false, reason: 'Tantangan OTP sudah tidak berlaku atau selesai' };
  }
  if (challenge.verifiedAt) {
    return { valid: false, reason: 'OTP sudah diverifikasi sebelumnya' };
  }
  if (challenge.expiresAt <= now) {
    return { valid: false, reason: 'OTP sudah kedaluwarsa sebelum dikirim' };
  }
  if (code && !safeCompare(challenge.codeHash, registrationOtpHash(emailTo, code))) {
    return { valid: false, reason: 'OTP sudah digantikan oleh kode baru' };
  }

  return { valid: true };
}

const inFlightEmailIds = new Set<string>();

export async function processEmailQueue(
  limitOrOptions: number | ProcessEmailQueueOptions = 20,
): Promise<number> {
  const opts: ProcessEmailQueueOptions =
    typeof limitOrOptions === 'number' ? { limit: limitOrOptions } : limitOrOptions;
  const limit = opts.limit ?? 20;
  const now = opts.now ?? new Date();
  const provider = opts.provider ?? env.EMAIL_PROVIDER;
  const baseRetryDelayMs = opts.baseRetryDelayMs ?? BASE_RETRY_DELAY_MS;
  const maxAttempts = opts.maxAttempts ?? MAX_EMAIL_ATTEMPTS;

  const candidates = await prisma.emailNotification.findMany({
    where: {
      status: 'PENDING',
      attempts: { lt: maxAttempts },
    },
    orderBy: { createdAt: 'asc' },
    take: limit * 3,
  });

  const due = candidates.filter((item) => isDueForRetry(item, now, baseRetryDelayMs)).slice(0, limit);

  let processed = 0;
  for (const candidate of due) {
    if (inFlightEmailIds.has(candidate.id)) continue;
    inFlightEmailIds.add(candidate.id);

    try {
      const claimAttempt = candidate.attempts + 1;
      const claimed = await prisma.emailNotification.updateMany({
        where: {
          id: candidate.id,
          status: 'PENDING',
          attempts: candidate.attempts,
        },
        data: {
          attempts: claimAttempt,
          provider,
          updatedAt: now,
        },
      });
      if (claimed.count === 0) {
        continue;
      }

      const payload = (candidate.payload ?? {}) as Record<string, unknown>;

      if (candidate.template === 'REGISTRATION_OTP') {
        const otpStatus = await checkRegistrationOtpValidity(candidate.to, payload, now);
        if (!otpStatus.valid) {
          await prisma.emailNotification.update({
            where: { id: candidate.id },
            data: {
              status: 'FAILED',
              attempts: candidate.attempts,
              error: otpStatus.reason,
              updatedAt: now,
            },
          });
          logger.info(
            {
              stage: 'skipped_stale_otp',
              emailId: candidate.id,
              template: candidate.template,
              to: candidate.to,
              reason: otpStatus.reason,
            },
            'OTP kedaluwarsa atau digantikan; pengiriman dibatalkan',
          );
          processed += 1;
          continue;
        }
      }

      const rendered = renderEmail(candidate.template, payload);
      const orderCode = payload.orderCode;
      const ticketPdf =
        candidate.template === 'PAYMENT_SUCCESS' && typeof orderCode === 'string'
          ? await createOrderTicketPdf(orderCode, candidate.to)
          : null;

      const delivery = await deliver(
        {
          to: candidate.to,
          subject: candidate.subject,
          template: candidate.template,
          html: rendered.html,
          text: rendered.text,
          attachment: ticketPdf
            ? { filename: `Gofest-${orderCode}.pdf`, content: ticketPdf }
            : undefined,
        },
        { provider, transport: opts.transport },
      );

      await prisma.emailNotification.update({
        where: { id: candidate.id },
        data: {
          status: 'SENT',
          provider,
          sentAt: now,
          error: null,
          updatedAt: now,
        },
      });

      logger.info(
        {
          stage: provider === 'smtp' ? 'smtp_accepted' : 'console_delivered',
          emailId: candidate.id,
          template: candidate.template,
          to: candidate.to,
          provider,
          messageId: delivery.messageId,
          attempts: claimAttempt,
        },
        provider === 'smtp'
          ? 'Email diterima oleh server SMTP'
          : 'Email diproses oleh console provider',
      );
      processed += 1;
    } catch (error) {
      const classified = classifySmtpError(error);
      const currentAttempt = candidate.attempts + 1;
      const shouldFailPermanently = !classified.retryable || currentAttempt >= maxAttempts;
      const nextRetryDelayMs = shouldFailPermanently
        ? 0
        : getRetryDelayMs(currentAttempt, baseRetryDelayMs);

      await prisma.emailNotification.update({
        where: { id: candidate.id },
        data: {
          status: shouldFailPermanently ? 'FAILED' : 'PENDING',
          provider,
          error: `[${classified.code}] ${classified.safeMessage}`.slice(0, 1000),
          updatedAt: now,
        },
      });

      logger.error(
        {
          stage: shouldFailPermanently ? 'delivery_failed' : 'retry_scheduled',
          emailId: candidate.id,
          template: candidate.template,
          to: candidate.to,
          provider,
          errorCode: classified.code,
          responseCode: classified.responseCode,
          retryable: classified.retryable,
          attempts: currentAttempt,
          nextRetryInMs: nextRetryDelayMs || undefined,
          message: classified.safeMessage,
        },
        shouldFailPermanently
          ? 'Pengiriman email gagal permanen'
          : 'Pengiriman email gagal sementara; dijadwalkan ulang dengan exponential backoff',
      );
      processed += 1;
    } finally {
      inFlightEmailIds.delete(candidate.id);
    }
  }
  return processed;
}
