import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { NotFoundError } from '../../lib/errors';
import { periodRange } from './analytics.service';
import type { PeriodQuery } from './finance.schemas';
import { moneyNumber } from './money';

const wib = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta', dateStyle: 'short' });
const dayMs = 24 * 60 * 60 * 1000;

export function listSalesReportEvents(organizerId: string) {
  return prisma.event.findMany({
    where: { organizerId },
    orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
    select: { id: true, title: true },
  });
}

async function requireOwnedEvent(organizerId: string, eventId: string) {
  const event = await prisma.event.findFirst({
    where: { id: eventId, organizerId },
    select: { id: true },
  });
  if (!event) throw new NotFoundError('Event tidak ditemukan');
}

function confirmedSales(organizerId: string, eventId: string) {
  return Prisma.sql`
    SELECT o.id, o.total, o."paidAt", l.amount
    FROM orders o
    JOIN financial_ledger l ON l."orderId" = o.id AND l."transactionType" = 'TICKET_SALE'
    WHERE o."eventId" = ${eventId} AND l."organizerId" = ${organizerId} AND o."paidAt" IS NOT NULL
  `;
}

export async function salesReportSummary(organizerId: string, eventId: string) {
  await requireOwnedEvent(organizerId, eventId);
  const [methods, ticketTypes] = await Promise.all([
    prisma.$queryRaw<{ method: string; gross: bigint; transactions: bigint }[]>`
      WITH confirmed AS (${confirmedSales(organizerId, eventId)})
      SELECT
        CASE
          WHEN c.total = 0 THEN 'FREE'
          WHEN p.provider = 'xendit' AND (p.method IS NULL OR p.method IN ('xendit', 'XENDIT_COMPONENTS')) THEN 'XENDIT'
          ELSE COALESCE(UPPER(p.method), UPPER(p.provider), 'UNKNOWN')
        END AS method,
        SUM(c.amount) AS gross,
        COUNT(*) AS transactions
      FROM confirmed c
      LEFT JOIN LATERAL (
        SELECT provider, method
        FROM payments p
        WHERE p."orderId" = c.id AND p.status = 'PAID'
        ORDER BY (p."paidAt" = c."paidAt") DESC NULLS LAST, p."paidAt" ASC NULLS LAST, p.id
        LIMIT 1
      ) p ON TRUE
      GROUP BY 1
      ORDER BY gross DESC, transactions DESC, method
    `,
    prisma.ticketType.findMany({
      where: { eventId, event: { organizerId } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, quotaTotal: true, quantitySold: true },
    }),
  ]);
  const paymentMethods = methods.map((row) => ({
    method: row.method,
    gross: moneyNumber(row.gross),
    transactions: moneyNumber(row.transactions),
  }));
  return {
    grossSales: paymentMethods.reduce((sum, row) => sum + row.gross, 0),
    paymentMethods,
    ticketTypes,
  };
}

export async function salesReportDaily(organizerId: string, eventId: string, query: PeriodQuery) {
  await requireOwnedEvent(organizerId, eventId);
  const { from, to } = periodRange(query);
  const rows = await prisma.$queryRaw<{ date: string; gross: bigint; transactions: bigint }[]>`
    WITH confirmed AS (${confirmedSales(organizerId, eventId)})
    SELECT to_char("paidAt" AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS date,
      SUM(amount) AS gross, COUNT(*) AS transactions
    FROM confirmed
    WHERE "paidAt" >= ${from} AND "paidAt" <= ${to}
    GROUP BY 1
  `;
  const salesByDate = new Map(rows.map((row) => [row.date, row]));
  const start = Date.parse(wib.format(from));
  const end = Date.parse(wib.format(to));
  return Array.from({ length: (end - start) / dayMs + 1 }, (_, index) => {
    const date = new Date(start + index * dayMs).toISOString().slice(0, 10);
    const sales = salesByDate.get(date);
    return {
      date,
      gross: moneyNumber(sales?.gross),
      transactions: moneyNumber(sales?.transactions),
    };
  });
}
