import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ChartNoAxesCombined, ChevronRight, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyState } from '@/components/common/states';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { DEFAULT_TZ, formatDateShort, formatIDR, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  DataTable,
  Panel,
  QueryState,
  WorkspaceHeading,
} from '@/pages/workspace/workspace-components';
import { usePeriod } from '@/pages/workspace/workspace-hooks';

type SalesEvent = { id: string; title: string };
type PaymentMethod = { method: string; gross: number; transactions: number };
type TicketProgress = { id: string; name: string; quotaTotal: number; quantitySold: number };
type SalesSummary = {
  grossSales: number;
  paymentMethods: PaymentMethod[];
  ticketTypes: TicketProgress[];
};
type DailySale = { date: string; gross: number; transactions: number };

const palette = [
  '#0052cc',
  '#0f766e',
  '#7c3aed',
  '#b45309',
  '#be185d',
  '#0369a1',
  '#4d7c0f',
  '#a13e15',
  '#4338ca',
  '#64748b',
  '#9f1239',
  '#0e7490',
];
const paymentLabels: Record<string, string> = {
  FREE: 'Gratis',
  CARDS: 'Kartu kredit atau debit',
  QRIS: 'QRIS',
  XENDIT: 'Xendit · kanal belum tercatat',
  MOCK: 'Simulasi',
  UNKNOWN: 'Metode belum tercatat',
};
const percent = new Intl.NumberFormat('id-ID', { style: 'percent', maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 });
const progressStyle =
  'block w-full appearance-none rounded-full bg-slate-200 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-slate-200 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-blue-700 [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-blue-700';

function paymentLabel(method: string) {
  if (method.endsWith('_VIRTUAL_ACCOUNT')) {
    return `${method.replace(/_VIRTUAL_ACCOUNT$/, '').replaceAll('_', ' ')} Virtual Account`;
  }
  return paymentLabels[method] ?? method.replaceAll('_', ' ');
}

function PaymentMix({ summary }: { summary: SalesSummary }) {
  const [metric, setMetric] = useState<'gross' | 'transactions'>('gross');
  const count = summary.paymentMethods.reduce((sum, row) => sum + row.transactions, 0);
  const rows = summary.paymentMethods.map((row, index) => ({
    ...row,
    name: paymentLabel(row.method),
    color: palette[index % palette.length]!,
    value: row[metric],
  }));
  const slices = rows.filter((row) => row.value > 0);
  const total = metric === 'gross' ? summary.grossSales : count;
  const formatValue = metric === 'gross' ? formatIDR : formatNumber;

  return (
    <Panel
      title="Penjualan kotor"
      description="Setelah diskon, sebelum refund, di luar biaya layanan."
    >
      <p className="break-words text-3xl font-semibold tracking-tight text-slate-950 tabular-nums">
        {formatIDR(summary.grossSales)}
      </p>
      <p className="mt-1 text-sm text-slate-600">{formatNumber(count)} transaksi terkonfirmasi</p>
      {rows.length ? (
        <div className="mt-5 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-semibold text-slate-900">Metode pembayaran</h3>
            <div
              aria-label="Ukuran distribusi"
              role="group"
              className="inline-flex rounded-lg bg-slate-100 p-1"
            >
              {(
                [
                  ['gross', 'Nilai penjualan'],
                  ['transactions', 'Transaksi'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={metric === value}
                  onClick={() => setMetric(value)}
                  className={cn(
                    'min-h-9 rounded-md px-2.5 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-blue-600',
                    metric === value ? 'bg-white text-blue-800 shadow-sm' : 'text-slate-700',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-4 grid min-w-0 items-center gap-4 sm:grid-cols-[minmax(8rem,0.85fr)_minmax(0,1.15fr)]">
            {slices.length ? (
              <div
                className="mx-auto h-44 w-full min-w-0 max-w-52"
                role="img"
                aria-label="Diagram lingkaran metode pembayaran"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={slices}
                      dataKey="value"
                      nameKey="name"
                      outerRadius="86%"
                      stroke={slices.length > 1 ? '#fff' : 'none'}
                      strokeWidth={2}
                      isAnimationActive={false}
                    >
                      {slices.map((row) => (
                        <Cell key={row.method} fill={row.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(value) => formatValue(Number(value))} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="text-sm text-slate-600">
                Belum ada nilai penjualan. Pilih Transaksi untuk melihat distribusi.
              </p>
            )}
            <ul className="min-w-0 space-y-2.5" aria-label="Rincian metode pembayaran">
              {rows.map((row) => (
                <li key={row.method} className="flex items-start justify-between gap-3 text-sm">
                  <span className="flex min-w-0 items-start gap-2 text-slate-700">
                    <span
                      aria-hidden="true"
                      className="mt-1.5 size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: row.color }}
                    />
                    <span className="break-words">{row.name}</span>
                  </span>
                  <span className="shrink-0 text-right text-xs font-medium text-slate-800 tabular-nums">
                    {formatValue(row.value)}
                    <span className="block text-slate-600">
                      {percent.format(total ? row.value / total : 0)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <p className="mt-4 border-t border-slate-200 pt-4 text-sm text-slate-600">
          Belum ada transaksi terkonfirmasi.
        </p>
      )}
    </Panel>
  );
}

function TicketSalesProgress({ ticketTypes }: { ticketTypes: TicketProgress[] }) {
  const sold = ticketTypes.reduce((sum, ticket) => sum + ticket.quantitySold, 0);
  const capacity = ticketTypes.reduce((sum, ticket) => sum + ticket.quotaTotal, 0);

  return (
    <Panel title="Progres penjualan tiket" description="Tiket terjual dibandingkan kuota event.">
      <div className="mb-2 flex flex-wrap justify-between gap-x-3 gap-y-1">
        <p className="text-3xl font-semibold tracking-tight text-slate-950 tabular-nums">
          {percent.format(capacity ? sold / capacity : 0)}
        </p>
        <p className="self-end text-sm text-slate-600 tabular-nums">
          {formatNumber(sold)} / {formatNumber(capacity)} tiket
        </p>
      </div>
      <progress
        aria-label="Progres seluruh tiket"
        className={cn(progressStyle, 'h-2.5')}
        max={Math.max(capacity, 1)}
        value={sold}
      />
      {ticketTypes.length ? (
        <ul className="mt-5 space-y-4 border-t border-slate-200 pt-4">
          {ticketTypes.map((ticket) => (
            <li key={ticket.id}>
              <div className="mb-1.5 flex items-start justify-between gap-3 text-sm">
                <span className="min-w-0 break-words font-medium text-slate-900">
                  {ticket.name}
                </span>
                <span className="shrink-0 text-right text-slate-600 tabular-nums">
                  {formatNumber(ticket.quantitySold)} / {formatNumber(ticket.quotaTotal)}
                  {' · '}
                  {percent.format(ticket.quotaTotal ? ticket.quantitySold / ticket.quotaTotal : 0)}
                </span>
              </div>
              <progress
                aria-label={`Progres ${ticket.name}`}
                className={cn(progressStyle, 'h-2')}
                max={Math.max(ticket.quotaTotal, 1)}
                value={ticket.quantitySold}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-slate-600">Belum ada kategori tiket.</p>
      )}
    </Panel>
  );
}

function dayLabel(day: string) {
  return formatDateShort(`${day}T12:00:00+07:00`, DEFAULT_TZ);
}

function DailySales({ eventId }: { eventId: string }) {
  const period = usePeriod({ initialPeriod: '7d', includeAll: false });
  const sales = useQuery({
    queryKey: ['creator-sales-daily', eventId, period.query],
    queryFn: ({ signal }) =>
      api<DailySale[]>(`/creator/sales-report/${encodeURIComponent(eventId)}/daily`, {
        query: period.query,
        signal,
      }),
    enabled: period.enabled,
  });
  const rows = sales.data ?? [];

  return (
    <Panel
      title="Grafik penjualan harian"
      description="Dikelompokkan berdasarkan tanggal pembayaran (WIB)."
      action={period.controls}
    >
      {period.enabled ? (
        <QueryState query={sales}>
          {rows.some((row) => row.transactions > 0) ? (
            <>
              <div
                className="h-64 w-full min-w-0 sm:h-72"
                role="img"
                aria-label="Grafik nilai penjualan kotor harian"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={rows} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                    <CartesianGrid vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="date"
                      tickFormatter={(date: string) => dayLabel(date).replace(/ \d{4}$/, '')}
                      minTickGap={24}
                      tickMargin={8}
                      tick={{ fontSize: 11, fill: '#475569' }}
                    />
                    <YAxis
                      tickFormatter={(value: number) => compact.format(value)}
                      width={42}
                      tick={{ fontSize: 11, fill: '#475569' }}
                    />
                    <Tooltip
                      labelFormatter={(value) => dayLabel(String(value))}
                      formatter={(value) => formatIDR(Number(value))}
                    />
                    <Area
                      dataKey="gross"
                      name="Penjualan kotor"
                      stroke="#0052cc"
                      strokeWidth={2}
                      fill="#dbeafe"
                      isAnimationActive={false}
                      dot={rows.length === 1}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <details className="mt-3 text-sm text-slate-700">
                <summary className="mb-2 w-fit cursor-pointer py-2 font-medium focus-visible:outline-2 focus-visible:outline-blue-600">
                  Lihat angka harian
                </summary>
                <DataTable
                  caption="Angka penjualan harian"
                  headers={['Tanggal (WIB)', 'Penjualan kotor', 'Transaksi']}
                >
                  {rows.map((row) => (
                    <tr key={row.date}>
                      <td>{dayLabel(row.date)}</td>
                      <td>{formatIDR(row.gross)}</td>
                      <td>{formatNumber(row.transactions)}</td>
                    </tr>
                  ))}
                </DataTable>
              </details>
            </>
          ) : (
            <EmptyState
              title="Belum ada transaksi di periode ini"
              description="Pilih rentang tanggal lain untuk melihat penjualan."
            />
          )}
        </QueryState>
      ) : null}
    </Panel>
  );
}

function EventSalesReport({ eventId }: { eventId: string }) {
  const summary = useQuery({
    queryKey: ['creator-sales-summary', eventId],
    queryFn: ({ signal }) =>
      api<SalesSummary>(`/creator/sales-report/${encodeURIComponent(eventId)}`, { signal }),
  });

  return (
    <>
      <QueryState query={summary}>
        {summary.data ? (
          <div className="grid gap-5 lg:grid-cols-2">
            <PaymentMix summary={summary.data} />
            <TicketSalesProgress ticketTypes={summary.data.ticketTypes} />
          </div>
        ) : null}
      </QueryState>
      <DailySales eventId={eventId} />
    </>
  );
}

function SalesEventList({ events }: { events: SalesEvent[] }) {
  const [search, setSearch] = useState('');
  const keyword = search.trim().toLocaleLowerCase('id-ID');
  const matches = events.filter((event) =>
    event.title.toLocaleLowerCase('id-ID').includes(keyword),
  );

  return (
    <Panel
      title="Daftar event"
      description={`${formatNumber(matches.length)}${keyword ? ` dari ${formatNumber(events.length)}` : ''} event`}
      className="[container-type:inline-size]"
      action={
        <div className="relative w-full sm:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500"
            aria-hidden="true"
          />
          <Input
            type="search"
            aria-label="Cari nama event"
            placeholder="Cari nama event"
            className="pl-9"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      }
    >
      <p className="sr-only" role="status">
        {formatNumber(matches.length)} event ditemukan
      </p>
      {matches.length ? (
        <ul
          className="grid gap-3 [@container_(min-width:42rem)]:grid-cols-2"
          aria-label="Pilih event"
        >
          {matches.map((item) => (
            <li key={item.id} className="min-w-0 only:col-span-full">
              <Link
                to={encodeURIComponent(item.id)}
                className="group flex h-full min-h-[72px] items-center gap-3 rounded-lg border border-slate-200 px-3 py-3 text-slate-950 transition-colors hover:border-blue-200 hover:bg-blue-50/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:px-4"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-md bg-blue-50 text-blue-700">
                  <ChartNoAxesCombined className="size-[18px]" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1 break-words text-sm font-medium">{item.title}</span>
                <ChevronRight
                  className="size-4 shrink-0 text-slate-500 group-hover:text-blue-700"
                  aria-hidden="true"
                />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-6 text-center text-sm text-slate-600">
          Tidak ada event yang cocok. Coba cari dengan kata lain.
        </p>
      )}
    </Panel>
  );
}

export function SalesReportPage() {
  const { id } = useParams();
  const events = useQuery({
    queryKey: ['creator-sales-events'],
    queryFn: ({ signal }) => api<SalesEvent[]>('/creator/sales-report/events', { signal }),
  });
  const event = events.data?.find((item) => item.id === id);

  return (
    <div className="space-y-5">
      {id ? (
        <Link
          to="/creator/sales-report"
          className="inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-medium text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Pilih event lain
        </Link>
      ) : null}
      <WorkspaceHeading
        title="Laporan Penjualan"
        description={id ? (event?.title ?? '') : 'Pilih event untuk melihat laporan penjualannya.'}
      />
      <QueryState query={events}>
        {id ? (
          event ? (
            <EventSalesReport key={event.id} eventId={event.id} />
          ) : (
            <EmptyState
              title="Event tidak ditemukan"
              description="Pilih event dari daftar laporan."
            />
          )
        ) : events.data?.length ? (
          <SalesEventList events={events.data} />
        ) : (
          <EmptyState
            title="Belum ada event"
            description="Laporan tersedia setelah event dibuat."
          />
        )}
      </QueryState>
    </div>
  );
}
