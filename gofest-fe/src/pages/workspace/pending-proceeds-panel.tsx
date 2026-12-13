import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, api, apiPage } from '@/lib/api';
import { DEFAULT_TZ, formatDateTime, formatIDR } from '@/lib/format';
import { EmptyState, Field, InlineError } from '@/components/common/states';
import { Pagination } from '@/components/common/pagination';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Panel, QueryState } from './workspace-components';

interface PendingProceeds {
  id: string;
  orderCode: string;
  proceedsReleaseAt: string;
  amount: number;
  event: { title: string; organizer: { organizationName: string } };
}

export function PendingProceedsPanel({ apiBase }: { apiBase: string }) {
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<PendingProceeds | null>(null);
  const [passwordRequired, setPasswordRequired] = useState(false);
  const query = useQuery({
    queryKey: ['pending-proceeds', apiBase, page],
    queryFn: () =>
      apiPage<PendingProceeds>(`${apiBase}/payouts/pending-proceeds`, { query: { page } }),
    refetchInterval: 30_000,
  });
  const release = useMutation({
    gcTime: 0,
    mutationFn: ({ id, password }: { id: string; password: string | undefined }) =>
      api<{ released: boolean }>(`${apiBase}/payouts/pending-proceeds/${id}/release`, {
        method: 'POST',
        body: { password },
      }),
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'REAUTH_REQUIRED') setPasswordRequired(true);
    },
    onSuccess: ({ released }) => {
      setSelected(null);
      setPage(1);
      void client.invalidateQueries({ queryKey: ['pending-proceeds'] });
      void client.invalidateQueries({ queryKey: ['finance'] });
      void client.invalidateQueries({ queryKey: ['workspace-analytics'] });
      void client.invalidateQueries({ queryKey: ['payout-detail'] });
      toast.success(
        released ? 'Dana sudah masuk ke saldo tersedia.' : 'Saldo order ini sudah dilepas.',
      );
    },
  });
  return (
    <Panel
      title="Pelepasan saldo penjualan"
      description="Pembayaran terkonfirmasi masuk ke saldo tersedia mulai pukul 00.00 WIB pada H+1. Admin bisa melepas saldo lebih awal."
    >
      <QueryState query={query}>
        {query.data?.data.length ? (
          <ul className="divide-y divide-slate-200">
            {query.data.data.map((row) => (
              <li
                key={row.id}
                className="grid gap-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center"
              >
                <div className="min-w-0 break-words">
                  <p className="font-medium text-slate-900">
                    {row.event.organizer.organizationName}
                  </p>
                  <p className="mt-1 text-sm text-slate-600">
                    {row.orderCode} · {row.event.title}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="font-semibold tabular-nums text-slate-900">
                    {formatIDR(row.amount)}
                  </p>
                  <p className="mt-1 text-sm text-slate-600">
                    Jadwal {formatDateTime(row.proceedsReleaseAt, DEFAULT_TZ)} WIB
                  </p>
                </div>
                {row.amount > 0 && (
                  <Button
                    variant="outline"
                    className="justify-self-start"
                    aria-label={`Lepas sekarang untuk ${row.orderCode}`}
                    onClick={() => {
                      setSelected(row);
                      setPasswordRequired(false);
                      release.reset();
                    }}
                  >
                    Lepas sekarang
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            title="Tidak ada saldo penjualan yang menunggu pelepasan"
            description="Pembayaran yang bisa dilepas lebih awal akan muncul setelah tiket terbit."
          />
        )}
        <Pagination meta={query.data?.meta} onPageChange={setPage} className="mt-4" />
        {page > (query.data?.meta.totalPages ?? page) && (
          <Button variant="outline" onClick={() => setPage(1)}>
            Kembali ke halaman pertama
          </Button>
        )}
      </QueryState>
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open && !release.isPending) {
            setSelected(null);
            release.reset();
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Lepas saldo penjualan?</DialogTitle>
            <DialogDescription>
              Dana order {selected?.orderCode} sebesar {formatIDR(selected?.amount)} akan langsung
              masuk ke saldo tersedia {selected?.event.organizer.organizationName}.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!selected) return;
              const password = new FormData(event.currentTarget).get('password');
              release.mutate({
                id: selected.id,
                password: typeof password === 'string' ? password : undefined,
              });
            }}
          >
            {passwordRequired && (
              <Field label="Password admin" htmlFor="release-proceeds-password" required>
                <Input
                  id="release-proceeds-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                />
              </Field>
            )}
            <InlineError error={release.error} />
            <Button type="submit" disabled={release.isPending}>
              {release.isPending ? 'Melepas saldo…' : 'Lepas saldo'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
