import type { OrderStatus } from '@prisma/client';
import type { Request } from 'express';
import { writeAudit } from '../../lib/audit';
import { ConflictError, NotFoundError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { prisma } from '../../lib/prisma';
import type { ListQuery } from './finance.schemas';

const jakartaOffsetMs = 7 * 60 * 60 * 1000;
const dayMs = 24 * 60 * 60 * 1000;
const releasableStatuses: OrderStatus[] = ['PAID', 'PARTIALLY_REFUNDED'];
const pendingRefund = { transactionType: 'REFUND_RESERVED', debit: 'ORGANIZER_PENDING' };

export function nextProceedsReleaseAt(paidAt: Date) {
  const paymentDay = Math.floor((paidAt.getTime() + jakartaOffsetMs) / dayMs);
  return new Date((paymentDay + 1) * dayMs - jakartaOffsetMs);
}

export async function listPendingProceeds({ page, limit }: Pick<ListQuery, 'page' | 'limit'>) {
  const where = { status: { in: releasableStatuses }, proceedsReleaseAt: { not: null } };
  const [total, orders] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      orderBy: [{ proceedsReleaseAt: 'asc' }, { id: 'asc' }],
      take: limit,
      skip: (page - 1) * limit,
      select: {
        id: true,
        orderCode: true,
        paidAt: true,
        proceedsReleaseAt: true,
        event: { select: { title: true, organizer: { select: { organizationName: true } } } },
        ledgerEntries: {
          where: {
            OR: [{ transactionType: 'TICKET_SALE', credit: 'ORGANIZER_PENDING' }, pendingRefund],
          },
          select: { transactionType: true, amount: true },
        },
      },
    }),
  ]);
  return {
    data: orders.map(({ ledgerEntries, ...order }) => ({
      ...order,
      amount: ledgerEntries.reduce(
        (amount, entry) =>
          amount + (entry.transactionType === 'TICKET_SALE' ? entry.amount : -entry.amount),
        0,
      ),
    })),
    meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

function releaseProceeds(orderId: string, source: { now: Date } | { req: Request }) {
  return prisma.$transaction(async (tx) => {
    // Refund approvals also lock the order before deciding which wallet balance to debit.
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: { status: true, proceedsReleaseAt: true, event: { select: { organizerId: true } } },
    });
    const manual = 'req' in source;
    if (!order) {
      if (manual) throw new NotFoundError('Order tidak ditemukan');
      return { released: false };
    }
    const referenceId = `settle:${orderId}`;
    if (!order.proceedsReleaseAt || !releasableStatuses.includes(order.status)) {
      if (manual && !(await tx.financialLedger.findUnique({ where: { referenceId } }))) {
        throw new ConflictError('Saldo order ini belum bisa dilepas');
      }
      return { released: false };
    }
    if (!manual && order.proceedsReleaseAt > source.now) return { released: false };

    const sale = await tx.financialLedger.findUniqueOrThrow({
      where: { referenceId: `sale:${orderId}` },
    });
    const organizerId = order.event.organizerId;
    const refunds = await tx.financialLedger.aggregate({
      where: { orderId, ...pendingRefund },
      _sum: { amount: true },
    });
    const amount = sale.amount - (refunds._sum.amount ?? 0);
    if (amount < 0 || sale.credit !== 'ORGANIZER_PENDING' || sale.organizerId !== organizerId)
      throw new ConflictError('Saldo penjualan tidak konsisten');

    if (amount > 0) {
      const moved = await tx.organizerWallet.updateMany({
        where: { organizerId, pending: { gte: amount } },
        data: { pending: { decrement: amount }, available: { increment: amount } },
      });
      if (!moved.count) throw new ConflictError('Saldo penjualan tertahan tidak mencukupi');
    }
    await tx.financialLedger.create({
      data: {
        organizerId,
        orderId,
        transactionType: 'PROCEEDS_RELEASED',
        debit: 'ORGANIZER_PENDING',
        credit: 'ORGANIZER_AVAILABLE',
        amount,
        referenceId,
        description: manual ? 'Pelepasan saldo oleh admin' : 'Pelepasan saldo H+1 pembayaran',
      },
    });
    await tx.order.update({ where: { id: orderId }, data: { proceedsReleaseAt: null } });
    if (manual) {
      await writeAudit(
        {
          actorUserId: source.req.auth!.userId,
          action: 'PROCEEDS_RELEASED',
          resourceType: 'ORDER',
          resourceId: orderId,
          metadata: { amount, organizerId },
          req: source.req,
        },
        tx,
      );
    }
    return { released: true, amount };
  });
}

export function approveProceeds(orderId: string, req: Request) {
  return releaseProceeds(orderId, { req });
}

export async function releaseDueProceeds(now = new Date(), limit = 50) {
  const orders = await prisma.order.findMany({
    where: { status: { in: releasableStatuses }, proceedsReleaseAt: { lte: now } },
    orderBy: [{ proceedsReleaseAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
    take: limit,
  });
  let released = 0;
  for (const { id } of orders) {
    try {
      if ((await releaseProceeds(id, { now })).released) released += 1;
    } catch (error) {
      logger.error({ err: error, orderId: id }, 'Gagal melepas saldo penjualan');
    }
  }
  return released;
}
