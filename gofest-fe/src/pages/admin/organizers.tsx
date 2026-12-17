import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Search } from 'lucide-react';
import { api, apiPage, errorMessage } from '@/lib/api';
import { formatDateLong, formatDateTime } from '@/lib/format';
import { useDebouncedValue, useDocumentTitle } from '@/lib/hooks';
import type { AdminOrganizer, EmailDeliveryStatus } from '@/lib/models';
import { pageMeta } from '@/lib/queries';
import { Pagination } from '@/components/common/pagination';
import { EmptyState, ErrorState, Field, LoadingState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';

const STATUS_FILTERS = [
  { value: '', label: 'Semua' },
  { value: 'PENDING', label: 'Menunggu Review' },
  { value: 'ACTIVE', label: 'Aktif (EO)' },
  { value: 'REJECTED', label: 'Ditolak' },
  { value: 'SUSPENDED', label: 'Ditangguhkan' },
] as const;

function statusLabel(status: AdminOrganizer['status']) {
  switch (status) {
    case 'ACTIVE':
      return 'Aktif';
    case 'PENDING':
      return 'Menunggu Review';
    case 'REJECTED':
      return 'Ditolak';
    case 'SUSPENDED':
      return 'Ditangguhkan';
    default:
      return status;
  }
}

export function AdminOrganizersPage() {
  useDocumentTitle('Moderasi Organizer · Admin');
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const page = Math.max(1, Number(searchParams.get('page') ?? '1'));
  const statusFilter = searchParams.get('status') ?? '';
  const initialQ = searchParams.get('q') ?? '';
  const [search, setSearch] = useState(initialQ);
  const debouncedSearch = useDebouncedValue(search, 400);

  const [reviewModal, setReviewModal] = useState<{
    organizer: AdminOrganizer;
    action: 'ACTIVE' | 'REJECTED' | 'SUSPENDED';
  } | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const organizersQuery = useQuery({
    queryKey: ['admin-organizers', page, statusFilter, debouncedSearch],
    queryFn: () =>
      apiPage<AdminOrganizer>('/admin/organizers', {
        query: {
          page,
          limit: 10,
          status: statusFilter || undefined,
          q: debouncedSearch.trim() || undefined,
        },
      }),
  });

  const organizers = organizersQuery.data?.data ?? [];
  const meta = pageMeta(organizersQuery.data?.meta);

  function setPage(newPage: number) {
    const next = new URLSearchParams(searchParams);
    next.set('page', String(newPage));
    setSearchParams(next);
  }

  function setStatus(nextStatus: string) {
    const next = new URLSearchParams(searchParams);
    next.delete('page');
    if (nextStatus) next.set('status', nextStatus);
    else next.delete('status');
    setSearchParams(next);
  }

  async function handleSubmitReview() {
    if (!reviewModal) return;
    const { organizer, action } = reviewModal;

    if ((action === 'REJECTED' || action === 'SUSPENDED') && !reviewNote.trim()) {
      toast.error('Alasan wajib diisi untuk penolakan atau penangguhan');
      return;
    }

    setSubmitting(true);
    try {
      const response = await api<{
        organizer: AdminOrganizer;
        emailDelivery?: EmailDeliveryStatus | null;
      }>(`/admin/organizers/${organizer.id}/status`, {
        method: 'PATCH',
        body: {
          status: action,
          note: reviewNote.trim() || undefined,
        },
      });
      await queryClient.invalidateQueries({ queryKey: ['admin-organizers'] });
      await queryClient.invalidateQueries({ queryKey: ['admin-dashboard'] });

      if (response.emailDelivery?.status === 'FAILED') {
        toast.warning(
          `Status organizer diperbarui menjadi ${statusLabel(action)}, namun email ke ${organizer.user.email} gagal dikirim: ${response.emailDelivery.error ?? 'periksa konfigurasi Resend.'}`,
        );
      } else if (action === 'ACTIVE') {
        toast.success(
          `Organizer disetujui. Role ${organizer.user.name} otomatis menjadi EO dan email persetujuan telah dikirim.`,
        );
      } else if (action === 'REJECTED') {
        toast.success(
          `Pengajuan ditolak. Role tetap USER, ban pengajuan EO 6 bulan aktif, dan email penolakan telah dikirim.`,
        );
      } else {
        toast.success(`Status organizer diperbarui menjadi ${statusLabel(action)}`);
      }
      setReviewModal(null);
      setReviewNote('');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-warm-border pb-6 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tightest">
            Moderasi Penyelenggara (Organizer)
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Tinjau pengajuan partner EO. Persetujuan mengubah role ke EO otomatis; penolakan
            mempertahankan role USER dengan ban pengajuan ulang 6 bulan.
          </p>
        </div>

        <div className="relative w-full max-w-xs">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              const next = new URLSearchParams(searchParams);
              next.delete('page');
              if (e.target.value.trim()) next.set('q', e.target.value.trim());
              else next.delete('q');
              setSearchParams(next);
            }}
            placeholder="Cari nama organisasi, username, atau email..."
            className="h-10 w-full rounded-md border border-ink/20 bg-card pl-9 pr-3 text-xs outline-none placeholder:text-muted-foreground focus-visible:border-ink"
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter status organizer">
        {STATUS_FILTERS.map((item) => {
          const active = statusFilter === item.value;
          return (
            <button
              key={item.value || 'ALL'}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setStatus(item.value)}
              className={`min-h-9 rounded-lg border px-3.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-[#0052CC] bg-[#0052CC] text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {organizersQuery.isLoading ? (
        <LoadingState rows={4} label="Memuat organizer" />
      ) : organizersQuery.isError ? (
        <ErrorState error={organizersQuery.error} onRetry={() => void organizersQuery.refetch()} />
      ) : organizers.length === 0 ? (
        <EmptyState
          title="Tidak ada organizer ditemukan"
          description={
            debouncedSearch || statusFilter
              ? 'Tidak ada pengajuan organizer yang sesuai dengan filter saat ini.'
              : 'Belum ada organizer yang mendaftar di platform.'
          }
        />
      ) : (
        <div className="space-y-4">
          <div
            tabIndex={0}
            role="region"
            aria-label="Daftar organizer"
            className="overflow-x-auto rounded-md border border-warm-border bg-card"
          >
            <table className="w-full text-left text-xs">
              <thead className="border-b border-warm-border bg-warm-muted/40 font-medium text-ink">
                <tr>
                  <th className="px-4 py-3">Organisasi</th>
                  <th className="px-4 py-3">Pemilik / Akun</th>
                  <th className="px-4 py-3 text-center">Acara</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Tanggal</th>
                  <th className="px-4 py-3 text-right">Moderasi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-warm-border text-ink">
                {organizers.map((org) => (
                  <tr key={org.id} className="hover:bg-warm-muted/20">
                    <td className="max-w-xs px-4 py-3">
                      <p className="font-medium text-ink">{org.organizationName}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">@{org.slug}</p>
                      {org.description ? (
                        <p className="mt-1 line-clamp-2 text-[11px] text-slate-500">
                          {org.description}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium">{org.user?.name ?? '-'}</p>
                      <p className="text-[11px] text-muted-foreground">{org.user?.email}</p>
                      {org.user?.role ? (
                        <span className="mt-1 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                          Role: {org.user.role === 'CREATOR' ? 'EO (CREATOR)' : org.user.role}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-center font-medium tabular-nums">
                      {org._count?.events ?? 0}
                    </td>
                    <td className="max-w-xs px-4 py-3">
                      <span
                        className={`inline-block rounded px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider ${
                          org.status === 'ACTIVE'
                            ? 'bg-emerald-100 text-emerald-900'
                            : org.status === 'PENDING'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-rose-100 text-rose-900'
                        }`}
                      >
                        {statusLabel(org.status)}
                      </span>
                      {org.status === 'REJECTED' && org.reapplyBlockedUntil ? (
                        <p className="mt-1 text-[11px] font-medium text-rose-700">
                          Ban EO s/d {formatDateLong(org.reapplyBlockedUntil)}
                        </p>
                      ) : null}
                      {org.reviewNote ? (
                        <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">
                          Catatan: {org.reviewNote}
                        </p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                      {formatDateTime(org.updatedAt ?? org.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {org.status === 'PENDING' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setReviewModal({ organizer: org, action: 'ACTIVE' });
                                setReviewNote('');
                              }}
                              className="rounded bg-[#0052CC] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#003D97]"
                            >
                              Setujui
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setReviewModal({ organizer: org, action: 'REJECTED' });
                                setReviewNote('');
                              }}
                              className="rounded border border-brick px-2.5 py-1.5 text-[11px] font-medium text-brick hover:bg-brick/10"
                            >
                              Tolak
                            </button>
                          </>
                        ) : org.status === 'ACTIVE' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setReviewModal({ organizer: org, action: 'SUSPENDED' });
                              setReviewNote('');
                            }}
                            className="text-[11px] font-medium text-brick hover:underline"
                          >
                            Suspend
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setReviewModal({ organizer: org, action: 'ACTIVE' });
                              setReviewNote('');
                            }}
                            className="text-[11px] font-medium text-[#0052CC] hover:underline"
                          >
                            Aktifkan Kembali
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination meta={meta} onPageChange={setPage} />
        </div>
      )}

      <Dialog open={Boolean(reviewModal)} onOpenChange={(open) => !open && setReviewModal(null)}>
        <DialogContent className="max-w-md border-warm-border bg-paper">
          <DialogHeader>
            <DialogTitle>
              {reviewModal?.action === 'ACTIVE'
                ? 'Setujui Event Organizer'
                : reviewModal?.action === 'REJECTED'
                  ? 'Tolak Pengajuan Event Organizer'
                  : 'Suspend Akun Organizer'}
            </DialogTitle>
            <DialogDescription>
              Organisasi: <strong>{reviewModal?.organizer.organizationName}</strong> (
              {reviewModal?.organizer.user.email})
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 pt-2">
            {reviewModal?.action === 'ACTIVE' ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs leading-5 text-emerald-950">
                Persetujuan akan mengubah role akun secara otomatis menjadi{' '}
                <strong>Event Organizer (EO)</strong> dan mengirim email persetujuan ke{' '}
                <strong>{reviewModal.organizer.user.email}</strong>.
              </div>
            ) : reviewModal?.action === 'REJECTED' ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs leading-5 text-rose-950">
                Penolakan akan mempertahankan role akun sebagai <strong>USER</strong>, mengirim
                email penolakan ke <strong>{reviewModal.organizer.user.email}</strong>, dan{' '}
                <strong>memblokir pengajuan EO ulang selama 6 bulan</strong>.
              </div>
            ) : (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950">
                Penangguhan akan menonaktifkan akses organizer dan mencabut sesi login aktif akun
                tersebut.
              </div>
            )}

            <Field
              label="Catatan / Alasan Moderasi"
              htmlFor="reviewNote"
              hint={
                reviewModal?.action === 'ACTIVE'
                  ? 'Opsional, akan dicantumkan di email persetujuan dan audit log'
                  : 'Wajib diisi, alasan penolakan atau penangguhan akan dikirim ke email pengguna'
              }
              required={reviewModal?.action !== 'ACTIVE'}
            >
              <Input
                id="reviewNote"
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Tuliskan catatan atau alasan..."
              />
            </Field>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setReviewModal(null)}>
                Batal
              </Button>
              <Button
                type="button"
                onClick={handleSubmitReview}
                disabled={submitting}
                className={
                  reviewModal?.action !== 'ACTIVE'
                    ? 'bg-brick hover:bg-brick/90'
                    : 'bg-[#0052CC] hover:bg-[#003D97]'
                }
              >
                {submitting ? 'Menyimpan...' : 'Konfirmasi Status'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
