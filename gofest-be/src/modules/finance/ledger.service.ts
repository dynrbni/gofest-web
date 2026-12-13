import type { Prisma } from '@prisma/client';
import { ConflictError } from '../../lib/errors';

export async function postOrderPayment(tx: Prisma.TransactionClient, orderId: string) {
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { event: true },
  });
  const organizerId = order.event.organizerId;
  const proceeds = order.subtotal - order.discount;
  // The unique reference and wallet update commit together, including on webhook retries.
  const posted = await tx.financialLedger.createMany({
    data: [
      {
        organizerId,
        orderId,
        transactionType: 'TICKET_SALE',
        debit: 'PAYMENT_CLEARING',
        credit: 'ORGANIZER_PENDING',
        amount: proceeds,
        referenceId: `sale:${orderId}`,
        description: `Penjualan tiket ${order.orderCode}`,
      },
    ],
    skipDuplicates: true,
  });
  if (!posted.count) return;
  await tx.organizerWallet.upsert({
    where: { organizerId },
    create: { organizerId, pending: proceeds },
    update: { pending: { increment: proceeds } },
  });
  if (order.platformFee > 0)
    await tx.financialLedger.create({
      data: {
        organizerId,
        orderId,
        transactionType: 'SERVICE_FEE',
        debit: 'PAYMENT_CLEARING',
        credit: 'PLATFORM_FEE_REVENUE',
        amount: order.platformFee,
        referenceId: `fee:${orderId}`,
        description: `Service fee ${order.orderCode}`,
      },
    });
}

export async function reserveFunds(
  tx: Prisma.TransactionClient,
  organizerId: string,
  amount: number,
) {
  const updated = await tx.organizerWallet.updateMany({
    where: { organizerId, available: { gte: amount } },
    data: { available: { decrement: amount }, reserved: { increment: amount } },
  });
  if (updated.count !== 1)
    throw new ConflictError('Saldo tersedia tidak mencukupi', 'INSUFFICIENT_BALANCE');
}
