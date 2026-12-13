import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { env } from '../../config/env';
import { logger } from '../../lib/logger';
import { prisma } from '../../lib/prisma';
import { xenditRequest } from './xendit.client';

const paymentIds = z.object({
  payment_id: z.string().startsWith('py-').nullish(),
  payment_request_id: z.string().startsWith('pr-').nullish(),
});
const channel = z.object({ channel_code: z.string().regex(/^[A-Z0-9_]{1,80}$/) });
const apiVersion = '2024-11-11';

export async function reconcileXenditPaymentMethods() {
  if (!env.XENDIT_SECRET_API_KEY) return;
  const uncategorized: Prisma.PaymentWhereInput = {
    provider: 'xendit',
    status: 'PAID',
    AND: [
      { OR: [{ method: null }, { method: { in: ['XENDIT_COMPONENTS', 'xendit'] } }] },
      {
        OR: [
          { rawPayload: { path: ['payment_id'], string_starts_with: 'py-' } },
          { rawPayload: { path: ['payment_request_id'], string_starts_with: 'pr-' } },
        ],
      },
    ],
  };
  const batch = await prisma.payment.findMany({
    where: { ...uncategorized, updatedAt: { lt: new Date(Date.now() - 30_000) } },
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    take: 12,
    select: { id: true, updatedAt: true, rawPayload: true },
  });

  await Promise.all(
    batch.map(async (payment) => {
      const where = { ...uncategorized, id: payment.id, updatedAt: payment.updatedAt };
      try {
        const ids = paymentIds.parse(payment.rawPayload);
        const path = ids.payment_id
          ? `/v3/payments/${encodeURIComponent(ids.payment_id)}`
          : `/v3/payment_requests/${encodeURIComponent(ids.payment_request_id!)}`;
        const details = await xenditRequest(path, channel, { apiVersion });
        await prisma.payment.updateMany({ where, data: { method: details.channel_code } });
      } catch {
        // Move failed lookups behind other payments and retry after a cooldown.
        await prisma.payment.updateMany({
          where,
          data: { updatedAt: new Date() },
        });
        logger.warn({ paymentId: payment.id }, 'Metode pembayaran Xendit belum bisa disinkronkan');
      }
    }),
  );
}
