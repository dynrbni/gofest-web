import { CalendarDays, MapPin, ScanLine } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { EventStatusBadge, ToneBadge } from '@/components/common/status-badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { dateParts, formatEventWhen, formatNumber, formatTimeZoneLabel } from '@/lib/format';
import { useDocumentTitle } from '@/lib/hooks';
import type { StaffEvent } from '@/lib/models';
import { useStaffEvents } from '@/lib/queries';
import { Metric, WorkspaceHeading } from '@/pages/workspace/workspace-components';

const accessLabels: Record<StaffEvent['accessRole'], string> = {
  CHECK_IN: 'Staf check-in',
  MANAGER: 'Manajer event',
  OWNER: 'Pengelola event',
};

function eventPriority(event: StaffEvent, now: number) {
  if (event.status !== 'PUBLISHED' || Date.parse(event.endsAt) < now) return 2;
  return Date.parse(event.startsAt) <= now ? 0 : 1;
}

export function StaffEventsPage() {
  useDocumentTitle('Dashboard Check-in');
  const eventsQuery = useStaffEvents();
  const events = eventsQuery.data?.events ?? [];
  const now = Date.now();
  const sortedEvents = [...events].sort((a, b) => {
    const aPriority = eventPriority(a, now);
    const bPriority = eventPriority(b, now);
    return (
      aPriority - bPriority ||
      (aPriority === 2 ? Date.parse(b.startsAt) - Date.parse(a.startsAt) : 0)
    );
  });
  const totals = events.reduce(
    (sum, { ticketCounts }) => ({
      checkedIn: sum.checkedIn + ticketCounts.checkedIn,
      remaining: sum.remaining + ticketCounts.valid,
    }),
    { checkedIn: 0, remaining: 0 },
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <WorkspaceHeading
        title="Dashboard Check-in"
        description="Pilih event untuk membuka scanner dan memantau kehadiran di pintu masuk."
      />

      {eventsQuery.isLoading ? (
        <LoadingState rows={3} label="Memuat penugasan check-in" />
      ) : eventsQuery.isError ? (
        <ErrorState error={eventsQuery.error} onRetry={() => void eventsQuery.refetch()} />
      ) : events.length === 0 ? (
        <EmptyState
          title="Belum ada penugasan check-in"
          description="Hubungi penyelenggara untuk menambahkan akunmu sebagai staf event."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
            <div className="col-span-2 sm:col-span-1">
              <Metric label="Event tersedia" value={formatNumber(events.length)} />
            </div>
            <Metric label="Sudah check-in" value={formatNumber(totals.checkedIn)} />
            <Metric label="Belum check-in" value={formatNumber(totals.remaining)} />
          </div>

          <section aria-labelledby="staff-events-title">
            <h2 id="staff-events-title" className="mb-3 text-lg font-semibold text-slate-900">
              Daftar event
            </h2>
            <ul className="workspace-surface divide-y divide-slate-200">
              {sortedEvents.map((event) => (
                <li key={event.id}>
                  <StaffEventRow event={event} inProgress={eventPriority(event, now) === 0} />
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

function StaffEventRow({ event, inProgress }: { event: StaffEvent; inProgress: boolean }) {
  const date = dateParts(event.startsAt, event.timezone);
  const location = [event.venueName, event.city].filter(Boolean).join(', ');
  const { checkedIn, valid } = event.ticketCounts;
  const issued = checkedIn + valid;
  const percent = issued ? Math.round((checkedIn / issued) * 100) : 0;

  return (
    <article className="grid items-center gap-x-6 gap-y-4 p-4 sm:p-5 xl:grid-cols-[minmax(0,1fr)_minmax(10rem,13rem)_auto]">
      <div className="flex min-w-0 items-start gap-4">
        <div
          className="flex w-14 shrink-0 flex-col items-center justify-center rounded-lg bg-blue-50 py-2 text-blue-800"
          aria-hidden
        >
          <span className="text-xl font-semibold leading-6 tabular-nums">{date.day}</span>
          <span className="text-xs font-medium">{date.month}</span>
        </div>
        <div className="min-w-0">
          <h3 className="break-words text-base font-semibold text-slate-950">{event.title}</h3>
          <p className="mt-0.5 break-words text-sm text-slate-600">
            {event.organizer.organizationName}
          </p>
          <div className="mt-2 space-y-1 text-sm text-slate-600">
            <p className="flex items-start gap-2">
              <CalendarDays className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                {formatEventWhen(event.startsAt, event.endsAt, event.timezone)}{' '}
                {formatTimeZoneLabel(event.timezone)}
              </span>
            </p>
            {location ? (
              <p className="flex items-start gap-2">
                <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">{location}</span>
              </p>
            ) : null}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {inProgress ? (
              <ToneBadge tone="info">Sedang berlangsung</ToneBadge>
            ) : (
              <EventStatusBadge status={event.status} />
            )}
            <span className="text-xs text-slate-600">{accessLabels[event.accessRole]}</span>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm text-slate-600">
          <span>Kehadiran</span>
          <span className="font-medium tabular-nums text-slate-900">
            {formatNumber(checkedIn)} / {formatNumber(issued)}
          </span>
        </p>
        <Progress
          value={percent}
          className="h-1.5 bg-slate-100"
          aria-label={`Kehadiran ${event.title}`}
        />
      </div>

      <Button asChild className="w-full xl:w-auto">
        <Link
          to={`/staff/events/${event.id}/check-in`}
          aria-label={`Buka scanner untuk ${event.title}`}
        >
          <ScanLine aria-hidden />
          Buka scanner
        </Link>
      </Button>
    </article>
  );
}
