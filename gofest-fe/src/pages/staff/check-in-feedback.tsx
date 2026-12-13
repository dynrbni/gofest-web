import { CircleAlert, CircleCheck, CircleX, History, ScanLine } from 'lucide-react';
import { CheckInResultBadge } from '@/components/common/status-badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { formatDateTime, formatNumber } from '@/lib/format';
import type { CheckInSummary } from '@/lib/models';
import { cn } from '@/lib/utils';
import { Panel } from '@/pages/workspace/workspace-components';

import { scanLabels, type ScanFeedback, type ScanRequest } from './check-in-result';

export function CheckInFeedback({
  feedback,
  scanning,
  timezone,
  onRetry,
}: {
  feedback: ScanFeedback | null;
  scanning: boolean;
  timezone: string;
  onRetry: (request: ScanRequest) => void;
}) {
  const result = feedback?.kind === 'result' ? feedback.result : null;
  const error = feedback?.kind === 'error' ? feedback : null;
  const retryRequest = error?.request;
  const duplicate = result?.result === 'ALREADY_USED';
  const Icon = scanning
    ? ScanLine
    : result?.accepted
      ? CircleCheck
      : error || duplicate
        ? CircleAlert
        : result
          ? CircleX
          : ScanLine;

  return (
    <section
      aria-label="Hasil validasi"
      className={cn(
        'rounded-xl border p-4 sm:p-5',
        scanning || (!result && !error)
          ? 'border-slate-200 bg-white text-slate-900'
          : result?.accepted
            ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
            : duplicate
              ? 'border-amber-200 bg-amber-50 text-amber-950'
              : 'border-rose-200 bg-rose-50 text-rose-950',
      )}
    >
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div role="status" aria-atomic="true" className="min-w-0 flex-1 space-y-1">
          <h2 className="text-base font-semibold">
            {scanning
              ? 'Memvalidasi tiket…'
              : error
                ? 'Validasi belum terkonfirmasi'
                : result
                  ? scanLabels[result.result]
                  : 'Siap menerima tiket'}
          </h2>
          {!scanning && error ? <p className="text-sm">{error.message}</p> : null}
          {!scanning && result?.ticket ? (
            <>
              <p className="break-words text-sm font-medium">{result.ticket.holderName}</p>
              <p className="break-words text-xs">
                {result.ticket.ticketTypeName} · {result.ticket.ticketCode}
              </p>
              {duplicate && result.ticket.checkedInAt ? (
                <p className="text-xs">
                  Check-in pertama {formatDateTime(result.ticket.checkedInAt, timezone)}
                </p>
              ) : null}
            </>
          ) : null}
          {!scanning && result ? (
            <time dateTime={result.scannedAt} className="block text-xs">
              {formatDateTime(result.scannedAt, timezone)}
            </time>
          ) : null}
        </div>
      </div>
      {retryRequest && !scanning ? (
        <Button
          type="button"
          variant="outline"
          className="mt-3"
          onClick={() => onRetry(retryRequest)}
        >
          Coba lagi
        </Button>
      ) : null}
    </section>
  );
}

export function CheckInAttendance({
  summary,
  sessionCount,
  refreshFailed,
}: {
  summary: CheckInSummary;
  sessionCount: number;
  refreshFailed: boolean;
}) {
  return (
    <Panel title="Kehadiran event">
      <div className="space-y-4">
        {refreshFailed ? (
          <p role="status" className="text-sm text-amber-900">
            Angka kehadiran belum bisa diperbarui.
          </p>
        ) : null}
        <div>
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-slate-600">
            <strong className="text-3xl font-semibold tabular-nums text-slate-950">
              {formatNumber(summary.counts.checkedIn)}
            </strong>
            <span>dari {formatNumber(summary.issued)} tiket</span>
          </p>
          <Progress
            value={summary.attendanceRate}
            aria-label="Progres kehadiran event"
            className="mt-2 h-1.5 bg-slate-100"
          />
        </div>
        <dl className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-slate-600">
          <div>
            <dt className="text-sm">Belum masuk</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-slate-950">
              {formatNumber(summary.counts.valid)}
            </dd>
          </div>
          <div>
            <dt className="text-sm">Berhasil di sesi ini</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-slate-950">
              {formatNumber(sessionCount)}
            </dd>
          </div>
        </dl>
      </div>
    </Panel>
  );
}

export function RecentCheckIns({
  scans,
  timezone,
}: {
  scans: CheckInSummary['recentScans'];
  timezone: string;
}) {
  return (
    <Panel title="Pemindaian terbaru">
      {scans.length ? (
        <ul className="divide-y divide-slate-100">
          {scans.slice(0, 5).map((scan) => (
            <li key={scan.id} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="break-all text-sm font-medium text-slate-900">
                  {scan.ticketCode ?? scanLabels[scan.result]}
                </span>
                <CheckInResultBadge result={scan.result} />
              </div>
              <p className="break-words text-xs text-slate-600">
                {scan.gate || 'Pintu Utama'} ·{' '}
                <time dateTime={scan.scannedAt}>{formatDateTime(scan.scannedAt, timezone)}</time>
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="flex items-center gap-2 text-sm text-slate-600">
          <History className="size-4 shrink-0" aria-hidden />
          Belum ada pemindaian.
        </p>
      )}
    </Panel>
  );
}
