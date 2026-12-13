ALTER TABLE orders ADD COLUMN "proceedsReleaseAt" TIMESTAMPTZ(3);

UPDATE orders o
SET "proceedsReleaseAt" = (date_trunc('day', o."paidAt" AT TIME ZONE 'Asia/Jakarta') + INTERVAL '1 day') AT TIME ZONE 'Asia/Jakarta'
FROM financial_ledger sale
WHERE sale."referenceId" = 'sale:' || o.id
  AND sale.credit = 'ORGANIZER_PENDING'
  AND sale.amount > 0
  AND o.status IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUND_PENDING')
  AND o."paidAt" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM financial_ledger release WHERE release."referenceId" = 'settle:' || o.id);

CREATE INDEX "orders_proceedsReleaseAt_id_idx" ON orders ("proceedsReleaseAt", id);
