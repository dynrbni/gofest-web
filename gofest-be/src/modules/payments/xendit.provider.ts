import QRCode from 'qrcode';
import { z } from 'zod';
import { env } from '../../config/env';
import { BadRequestError, ServiceUnavailableError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import type {
  CreatePaymentInput,
  PaymentProvider,
  PaymentStatusResult,
  VerifiedPaymentEvent,
  VerifyWebhookInput,
} from './payment.provider';
import { parseXenditWebhook, XenditApiError, xenditRequest } from './xendit.client';

const sessionSchema = z.object({
  payment_session_id: z.string(),
  reference_id: z.string(),
  status: z.string(),
  currency: z.string(),
  amount: z.number().int().positive(),
  updated: z.string().datetime({ offset: true }).optional(),
  payment_id: z.string().nullish(),
  payment_request_id: z.string().nullish(),
});

const createdSessionSchema = sessionSchema.extend({
  components_sdk_key: z.string().min(1),
  expires_at: z.string().datetime({ offset: true }),
});

function sessionPaymentEvent(session: z.infer<typeof sessionSchema>): VerifiedPaymentEvent | null {
  const status =
    session.status === 'COMPLETED'
      ? 'PAID'
      : ['EXPIRED', 'CANCELED', 'CANCELLED'].includes(session.status)
        ? 'EXPIRED'
        : null;
  if (!status) return null;
  return {
    providerEventId: `${session.payment_session_id}:${status}`,
    providerReference: session.payment_session_id,
    orderCode: session.reference_id,
    amount: session.amount,
    currency: session.currency,
    status,
    paidAt: status === 'PAID' && session.updated ? new Date(session.updated) : null,
    raw: session,
  };
}

export const DIRECT_XENDIT_CHANNELS = [
  'QRIS',
  'BCA_VIRTUAL_ACCOUNT',
  'BNI_VIRTUAL_ACCOUNT',
  'BRI_VIRTUAL_ACCOUNT',
  'MANDIRI_VIRTUAL_ACCOUNT',
  'PERMATA_VIRTUAL_ACCOUNT',
] as const;

export type DirectXenditChannel = (typeof DIRECT_XENDIT_CHANNELS)[number];

export interface DirectPaymentInstructions {
  channelCode: DirectXenditChannel;
  type: 'QRIS' | 'VIRTUAL_ACCOUNT';
  qrString: string | null;
  qrImageDataUri: string | null;
  virtualAccountNumber: string | null;
  accountHolderName: string | null;
  expiresAt: string;
}

const paymentRequestActionSchema = z.object({
  type: z.string(),
  descriptor: z.string().optional(),
  value: z.string().optional(),
});

const paymentRequestSchema = z.object({
  payment_request_id: z.string(),
  reference_id: z.string(),
  status: z.string(),
  currency: z.string(),
  request_amount: z.number().int().positive(),
  channel_code: z.string().optional(),
  updated: z.string().datetime({ offset: true }).optional(),
  actions: z.array(paymentRequestActionSchema).optional(),
  channel_properties: z
    .object({
      display_name: z.string().optional(),
      expires_at: z.string().datetime({ offset: true }).optional(),
    })
    .passthrough()
    .optional(),
});

const V3_API_VERSION = '2024-11-11';

function extractOrderCodeFromReference(referenceId: string): string {
  const idx = referenceId.indexOf(':');
  return idx > 0 ? referenceId.slice(0, idx) : referenceId;
}

function paymentRequestEvent(
  pr: z.infer<typeof paymentRequestSchema>,
): VerifiedPaymentEvent | null {
  const status =
    pr.status === 'SUCCEEDED'
      ? 'PAID'
      : ['EXPIRED', 'CANCELED', 'CANCELLED', 'FAILED'].includes(pr.status)
        ? 'EXPIRED'
        : null;
  if (!status) return null;
  return {
    providerEventId: `${pr.payment_request_id}:${status}`,
    providerReference: pr.payment_request_id,
    orderCode: extractOrderCodeFromReference(pr.reference_id),
    amount: pr.request_amount,
    currency: pr.currency,
    status,
    paidAt: status === 'PAID' && pr.updated ? new Date(pr.updated) : null,
    raw: pr,
  };
}

export class XenditPaymentProvider implements PaymentProvider {
  readonly name = 'xendit';

  async createPayment(input: CreatePaymentInput) {
    const web = new URL(env.WEB_URL);
    if (web.protocol !== 'https:') {
      throw new ServiceUnavailableError('Checkout Xendit memerlukan alamat HTTPS.');
    }
    try {
      const session = await xenditRequest('/sessions', createdSessionSchema, {
        body: {
          reference_id: input.orderCode,
          session_type: 'PAY',
          mode: 'COMPONENTS',
          amount: input.amount,
          currency: input.currency,
          country: 'ID',
          locale: 'id',
          description: input.description.slice(0, 1000),
          expires_at: input.expiresAt.toISOString(),
          capture_method: 'AUTOMATIC',
          allow_save_payment_method: 'DISABLED',
          customer: {
            reference_id: input.orderCode,
            type: 'INDIVIDUAL',
            email: input.customer.email,
            individual_detail: { given_names: input.customer.name.slice(0, 100) },
          },
          components_configuration: { origins: [web.origin] },
        },
      });
      if (
        session.status !== 'ACTIVE' ||
        session.amount !== input.amount ||
        session.currency !== input.currency ||
        session.reference_id !== input.orderCode
      ) {
        throw new XenditApiError(502, 'SESSION_MISMATCH');
      }
      return {
        providerReference: session.payment_session_id,
        method: 'XENDIT_COMPONENTS',
        redirectUrl: null,
        expiresAt: new Date(session.expires_at),
        componentsSdkKey: session.components_sdk_key,
        raw: {},
      };
    } catch (error) {
      logger.warn(
        {
          orderCode: input.orderCode,
          code: error instanceof XenditApiError ? error.code : undefined,
        },
        'Sesi pembayaran Xendit gagal dibuat',
      );
      throw new ServiceUnavailableError('Pembayaran Xendit belum bisa dimulai. Coba lagi.');
    }
  }

  async createDirectPaymentRequest(input: {
    orderCode: string;
    amount: number;
    currency: string;
    expiresAt: Date;
    channelCode: DirectXenditChannel;
    customerName: string;
  }): Promise<{
    providerReference: string;
    method: DirectXenditChannel;
    expiresAt: Date;
    instructions: DirectPaymentInstructions;
  }> {
    const safeDisplayName = `GoFest ${input.customerName}`
      .replace(/[^a-zA-Z0-9 .,']/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 50) || 'GoFest';
    const channelProperties =
      input.channelCode === 'QRIS'
        ? { expires_at: input.expiresAt.toISOString() }
        : {
            display_name: safeDisplayName,
            expires_at: input.expiresAt.toISOString(),
          };

    try {
      const pr = await xenditRequest('/v3/payment_requests', paymentRequestSchema, {
        apiVersion: V3_API_VERSION,
        body: {
          reference_id: `${input.orderCode}:${input.channelCode}`,
          type: 'PAY',
          country: 'ID',
          currency: input.currency,
          request_amount: input.amount,
          capture_method: 'AUTOMATIC',
          channel_code: input.channelCode,
          channel_properties: channelProperties,
        },
      });

      const actions = pr.actions ?? [];
      const qrAction = actions.find((a) => a.descriptor === 'QR_STRING' && a.value);
      const vaAction = actions.find((a) => a.descriptor === 'VIRTUAL_ACCOUNT_NUMBER' && a.value);
      const qrString = qrAction?.value ?? null;
      const virtualAccountNumber = vaAction?.value ?? null;

      if (input.channelCode === 'QRIS' && !qrString) {
        throw new XenditApiError(502, 'MISSING_QR_STRING');
      }
      if (input.channelCode !== 'QRIS' && !virtualAccountNumber) {
        throw new XenditApiError(502, 'MISSING_VA_NUMBER');
      }

      const qrImageDataUri = qrString
        ? await QRCode.toDataURL(qrString, {
            width: 440,
            margin: 2,
            color: { dark: '#111827', light: '#FFFFFF' },
          })
        : null;

      const finalExpiresAt = pr.channel_properties?.expires_at
        ? new Date(pr.channel_properties.expires_at)
        : input.expiresAt;

      const instructions: DirectPaymentInstructions = {
        channelCode: input.channelCode,
        type: input.channelCode === 'QRIS' ? 'QRIS' : 'VIRTUAL_ACCOUNT',
        qrString,
        qrImageDataUri,
        virtualAccountNumber,
        accountHolderName: pr.channel_properties?.display_name ?? `GoFest`,
        expiresAt: finalExpiresAt.toISOString(),
      };

      return {
        providerReference: pr.payment_request_id,
        method: input.channelCode,
        expiresAt: finalExpiresAt,
        instructions,
      };
    } catch (error) {
      logger.warn(
        {
          orderCode: input.orderCode,
          channelCode: input.channelCode,
          code: error instanceof XenditApiError ? error.code : undefined,
        },
        'Permintaan pembayaran langsung Xendit gagal dibuat',
      );
      throw new ServiceUnavailableError('Metode pembayaran ini sedang tidak tersedia. Coba metode lain.');
    }
  }

  async fetchPaymentRequestEvent(reference: string) {
    const pr = await xenditRequest(
      `/v3/payment_requests/${encodeURIComponent(reference)}`,
      paymentRequestSchema,
      { apiVersion: V3_API_VERSION },
    );
    if (pr.payment_request_id !== reference) throw new XenditApiError(502, 'REQUEST_MISMATCH');
    return paymentRequestEvent(pr);
  }

  async verifyWebhook(
    input: VerifyWebhookInput,
    knownReference?: (reference: string) => Promise<boolean>,
  ) {
    const webhook = parseXenditWebhook(input);
    if (
      [
        'payment.capture',
        'payment.succeeded',
        'payment_request.succeeded',
        'payment_request.expired',
        'payment_request.failed',
      ].includes(webhook.event)
    ) {
      const parsedPr = z
        .object({
          payment_request_id: z.string().optional(),
          reference_id: z.string().optional(),
          request_amount: z.number().int().positive().optional(),
          capture_amount: z.number().int().positive().optional(),
          currency: z.string().optional(),
          status: z.string().optional(),
          updated: z.string().datetime({ offset: true }).optional(),
        })
        .passthrough()
        .safeParse(webhook.data);
      const ref = parsedPr.data?.payment_request_id;
      if (!ref) return null;
      if (knownReference && !(await knownReference(ref))) return null;
      const isPaid =
        webhook.event === 'payment.capture' ||
        webhook.event === 'payment.succeeded' ||
        webhook.event === 'payment_request.succeeded';
      const amount = parsedPr.data?.request_amount ?? parsedPr.data?.capture_amount;
      if (!parsedPr.data?.reference_id || !amount || !parsedPr.data?.currency) {
        return this.fetchPaymentRequestEvent(ref);
      }
      return {
        providerEventId: `${ref}:${isPaid ? 'PAID' : 'EXPIRED'}`,
        providerReference: ref,
        orderCode: extractOrderCodeFromReference(parsedPr.data.reference_id),
        amount,
        currency: parsedPr.data.currency,
        status: isPaid ? ('PAID' as const) : ('EXPIRED' as const),
        paidAt: isPaid ? new Date(parsedPr.data.updated ?? webhook.created ?? Date.now()) : null,
        raw: parsedPr.data,
      };
    }

    if (!['payment_session.completed', 'payment_session.expired'].includes(webhook.event)) {
      return null;
    }
    const identity = z
      .object({
        payment_session_id: z.string().optional(),
        id: z.string().optional(),
      })
      .passthrough()
      .safeParse(webhook.data);
    const reference = identity.data?.payment_session_id ?? identity.data?.id;
    if (!reference) throw new BadRequestError('ID sesi pembayaran Xendit tidak ditemukan');
    if (knownReference && !(await knownReference(reference))) return null;
    const result = sessionSchema.safeParse({ ...identity.data, payment_session_id: reference });
    const completed = webhook.event === 'payment_session.completed';
    if (!result.success || result.data.status !== (completed ? 'COMPLETED' : 'EXPIRED')) {
      logger.warn(
        {
          event: webhook.event,
          fields: result.success
            ? ['status']
            : result.error.issues.map((issue) => issue.path.join('.')),
        },
        'Format webhook sesi Xendit tidak sesuai',
      );
      throw new BadRequestError('Status sesi pembayaran Xendit tidak valid');
    }
    const session = result.data;
    return sessionPaymentEvent({ ...session, updated: session.updated ?? webhook.created });
  }

  async resumeSession(reference: string) {
    const session = await xenditRequest(
      `/sessions/${encodeURIComponent(reference)}`,
      createdSessionSchema,
    );
    if (session.payment_session_id !== reference) throw new XenditApiError(502, 'SESSION_MISMATCH');
    return session.components_sdk_key;
  }

  async fetchSessionEvent(reference: string) {
    const session = await xenditRequest(
      `/sessions/${encodeURIComponent(reference)}`,
      sessionSchema,
    );
    if (session.payment_session_id !== reference) throw new XenditApiError(502, 'SESSION_MISMATCH');
    return sessionPaymentEvent(session);
  }

  async getPaymentStatus(reference: string): Promise<PaymentStatusResult> {
    const event = await this.fetchSessionEvent(reference);
    return {
      providerReference: reference,
      status: event?.status ?? 'PENDING',
      amount: event?.amount ?? null,
      paidAt: event?.paidAt ?? null,
    };
  }
}
