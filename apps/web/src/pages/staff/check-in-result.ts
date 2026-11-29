import type { ScanResult } from '@/lib/models';

export const scanLabels = {
  VALID: 'Check-in berhasil',
  ALREADY_USED: 'Tiket sudah digunakan',
  INVALID: 'Tiket tidak valid',
  CANCELLED: 'Tiket sudah dibatalkan atau di-refund',
  WRONG_EVENT: 'Tiket untuk event lain',
} satisfies Record<ScanResult['result'], string>;

export type ScanPayload = { token: string } | { ticketCode: string };
export type ScanRequest = ScanPayload & { gate?: string; idempotencyKey: string };

export type ScanFeedback =
  | { kind: 'result'; result: ScanResult }
  | { kind: 'error'; message: string; request?: ScanRequest };
