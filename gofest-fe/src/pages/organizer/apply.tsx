import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock3,
  LayoutDashboard,
  Mail,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/auth';
import { api, fieldErrors, ApiError } from '@/lib/api';
import { formatDateLong, formatDateTime } from '@/lib/format';
import { useDocumentTitle } from '@/lib/hooks';
import type { EmailDeliveryStatus, OrganizerProfile } from '@/lib/models';
import { ErrorState, Field, InlineError, LoadingState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

async function fetchOwnOrganizerProfile(): Promise<OrganizerProfile | null> {
  try {
    const res = await api<{ organizer: OrganizerProfile }>('/organizer/account/profile');
    return res.organizer;
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.code === 'ORGANIZER_NOT_FOUND')) {
      return null;
    }
    throw err;
  }
}

export function OrganizerApplyPage() {
  useDocumentTitle('Jadi Partner Kami · Event Organizer Gofest');
  const { user, refreshMe } = useAuth();

  const [orgName, setOrgName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [lastEmailDelivery, setLastEmailDelivery] = useState<EmailDeliveryStatus | null>(null);

  const isAdmin = Boolean(user?.roles.some((role) => ['ADMIN', 'SUPERADMIN'].includes(role)));

  const profileQuery = useQuery({
    queryKey: ['own-organizer-profile', user?.id],
    queryFn: fetchOwnOrganizerProfile,
    enabled: Boolean(user) && !isAdmin,
    retry: false,
  });

  const profile = profileQuery.data ?? null;

  useEffect(() => {
    if (profile?.status === 'ACTIVE' && user && !user.roles.includes('ORGANIZER')) {
      void refreshMe();
    }
  }, [profile?.status, user, refreshMe]);

  function autoUsername(name: string) {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/(^_+|_+$)+/g, '');
  }

  function handleNameChange(value: string) {
    setOrgName(value);
    if (!slug || slug === autoUsername(orgName)) {
      setSlug(autoUsername(value));
    }
  }

  async function handleCheckStatus() {
    setRefreshingStatus(true);
    try {
      await Promise.all([profileQuery.refetch(), refreshMe()]);
      toast.success('Status pengajuan diperbarui.');
    } finally {
      setRefreshingStatus(false);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setGeneralError(null);

    if (!orgName.trim()) {
      setErrors({ organizationName: 'Nama organisasi wajib diisi' });
      return;
    }

    const normalizedUsername = slug.trim().replace(/^@+/, '') || autoUsername(orgName);
    if (!normalizedUsername) {
      setErrors({ slug: 'Username organizer wajib diisi' });
      return;
    }

    setSubmitting(true);
    try {
      const response = await api<{
        organizer: OrganizerProfile;
        emailDelivery?: EmailDeliveryStatus;
      }>('/organizer/account/apply', {
        method: 'POST',
        body: {
          organizationName: orgName.trim(),
          slug: normalizedUsername,
          description: description.trim() || undefined,
        },
      });
      setLastEmailDelivery(response.emailDelivery ?? null);
      await Promise.all([profileQuery.refetch(), refreshMe()]);

      if (response.emailDelivery?.status === 'FAILED') {
        toast.warning(
          `Form pengajuan sudah masuk ke antrean Admin, tetapi email konfirmasi gagal dikirim: ${response.emailDelivery.error ?? 'periksa konfigurasi Resend.'}`,
        );
      } else {
        toast.success(
          `Pengajuan partner berhasil dikirim. Email konfirmasi dikirim ke ${user?.email ?? 'email kamu'}.`,
        );
      }
    } catch (err) {
      if (err instanceof ApiError && err.details) {
        setErrors(fieldErrors(err));
      } else {
        setGeneralError(err);
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (isAdmin) {
    return (
      <main className="container max-w-2xl py-12">
        <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex items-start gap-4">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#0052CC]">
              <ShieldAlert className="size-5" aria-hidden />
            </div>
            <div className="space-y-2">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
                Akun Admin Tidak Mendaftar Sebagai EO
              </h1>
              <p className="text-sm leading-6 text-slate-600">
                Akun kamu memiliki akses Admin atau Superadmin untuk meninjau pengajuan Event
                Organizer dari pengguna.
              </p>
              <div className="pt-2">
                <Button asChild className="min-h-11 bg-[#0052CC] hover:bg-[#003D97]">
                  <Link to="/admin/organizers">Buka Moderasi Organizer</Link>
                </Button>
              </div>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (profileQuery.isLoading) {
    return (
      <main className="container max-w-2xl py-12">
        <LoadingState rows={4} label="Memuat status pengajuan partner" />
      </main>
    );
  }

  if (profileQuery.isError) {
    return (
      <main className="container max-w-2xl py-12">
        <ErrorState error={profileQuery.error} onRetry={() => void profileQuery.refetch()} />
      </main>
    );
  }

  if (profile?.status === 'ACTIVE') {
    return (
      <main className="container max-w-2xl py-12">
        <div className="rounded-xl border border-emerald-200 bg-white p-6 sm:p-8">
          <div className="inline-flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="size-4" aria-hidden />
            Event Organizer Aktif
          </div>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight text-slate-900">
            Akun Kamu Sudah Menjadi Event Organizer (EO)
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Pengajuan partner untuk <strong className="text-slate-900">{profile.organizationName}</strong>{' '}
            sudah disetujui. Role akun kamu telah otomatis diperbarui menjadi EO.
          </p>

          <dl className="mt-6 grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-slate-500">Nama Organisasi</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{profile.organizationName}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Username Organizer</dt>
              <dd className="mt-0.5 font-mono text-xs text-slate-800">@{profile.slug}</dd>
            </div>
          </dl>

          <div className="mt-6 flex flex-wrap gap-3">
            <Button asChild className="min-h-11 bg-[#0052CC] hover:bg-[#003D97]">
              <Link to="/creator/dashboard">
                <LayoutDashboard className="mr-2 size-4" aria-hidden />
                Buka Dashboard EO
              </Link>
            </Button>
            <Button asChild variant="outline" className="min-h-11">
              <Link to="/">Kembali ke Beranda</Link>
            </Button>
          </div>
        </div>
      </main>
    );
  }

  if (profile?.status === 'PENDING') {
    return (
      <main className="container max-w-2xl py-12">
        <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="inline-flex items-center gap-2 rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-medium text-[#0052CC]">
            <Clock3 className="size-4" aria-hidden />
            Menunggu Review Admin / Superadmin
          </div>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight text-slate-900">
            Pengajuan Partner Kamu Sedang Ditinjau
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Form pengajuan kamu sudah diterima oleh tim Admin / Superadmin Gofest. Email konfirmasi
            telah dikirim ke <strong className="text-slate-900">{user?.email}</strong>. Jika
            disetujui, kamu akan menerima email persetujuan dan role akun akan berubah otomatis
            menjadi EO.
          </p>

          {lastEmailDelivery?.status === 'FAILED' ? (
            <div className="mt-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-950">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden />
              <div>
                <p className="font-medium">Email konfirmasi belum terkirim oleh Resend</p>
                <p className="mt-1 text-amber-900">{lastEmailDelivery.error}</p>
              </div>
            </div>
          ) : null}

          <dl className="mt-6 grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-slate-500">Nama Organisasi</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{profile.organizationName}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Username Organizer</dt>
              <dd className="mt-0.5 font-mono text-xs text-slate-800">@{profile.slug}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Email Notifikasi</dt>
              <dd className="mt-0.5 text-slate-800">{user?.email}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Dikirim Pada</dt>
              <dd className="mt-0.5 text-slate-800">
                {formatDateTime(profile.updatedAt ?? profile.createdAt)}
              </dd>
            </div>
            {profile.description ? (
              <div className="sm:col-span-2">
                <dt className="text-xs text-slate-500">Deskripsi</dt>
                <dd className="mt-0.5 text-slate-700">{profile.description}</dd>
              </div>
            ) : null}
          </dl>

          <div className="mt-6 flex flex-wrap gap-3">
            <Button
              type="button"
              onClick={() => void handleCheckStatus()}
              disabled={refreshingStatus}
              className="min-h-11 bg-[#0052CC] hover:bg-[#003D97]"
            >
              <RefreshCw
                className={`mr-2 size-4 ${refreshingStatus ? 'animate-spin' : ''}`}
                aria-hidden
              />
              {refreshingStatus ? 'Memeriksa...' : 'Periksa Status Terbaru'}
            </Button>
            <Button asChild variant="outline" className="min-h-11">
              <Link to="/">Kembali ke Beranda</Link>
            </Button>
          </div>
        </div>
      </main>
    );
  }

  const blockedUntilDate =
    profile?.status === 'REJECTED' && profile.reapplyBlockedUntil
      ? new Date(profile.reapplyBlockedUntil)
      : null;
  const isReapplyBanned = Boolean(blockedUntilDate && blockedUntilDate.getTime() > Date.now());

  if (profile?.status === 'REJECTED' && isReapplyBanned && blockedUntilDate) {
    const remainingDays = Math.max(
      1,
      Math.ceil((blockedUntilDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000)),
    );

    return (
      <main className="container max-w-2xl py-12">
        <div className="rounded-xl border border-rose-200 bg-white p-6 sm:p-8">
          <div className="inline-flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700">
            <Ban className="size-4" aria-hidden />
            Pengajuan Ditolak · Ban Pengajuan EO 6 Bulan
          </div>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight text-slate-900">
            Pengajuan Event Organizer Belum Dapat Disetujui
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Pengajuan partner untuk{' '}
            <strong className="text-slate-900">{profile.organizationName}</strong> ditolak oleh
            Admin. Akun kamu tetap menggunakan role pengguna biasa (USER) dan tidak dapat
            mengajukan diri sebagai EO selama 6 bulan.
          </p>

          <div className="mt-6 space-y-3 rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-sm text-rose-950">
            <div>
              <p className="text-xs font-medium text-rose-700">Alasan Penolakan</p>
              <p className="mt-1 font-medium">
                {profile.reviewNote || 'Pengajuan belum memenuhi kriteria verifikasi partner.'}
              </p>
            </div>
            <div className="grid gap-3 border-t border-rose-200/80 pt-3 sm:grid-cols-2">
              <div>
                <p className="text-xs text-rose-700">Role Akun Saat Ini</p>
                <p className="mt-0.5 font-medium">Pengguna Biasa (USER)</p>
              </div>
              <div>
                <p className="text-xs text-rose-700">Dapat Mengajukan Kembali Mulai</p>
                <p className="mt-0.5 font-medium">
                  {formatDateLong(blockedUntilDate.toISOString())} ({remainingDays} hari lagi)
                </p>
              </div>
            </div>
          </div>

          <p className="mt-5 text-xs leading-5 text-slate-500">
            Kamu tetap bisa menggunakan akun Gofest seperti biasa untuk menjelajahi acara dan
            membeli tiket.
          </p>

          <div className="mt-6">
            <Button asChild variant="outline" className="min-h-11">
              <Link to="/">Kembali ke Beranda</Link>
            </Button>
          </div>
        </div>
      </main>
    );
  }

  if (profile?.status === 'SUSPENDED') {
    return (
      <main className="container max-w-2xl py-12">
        <div className="rounded-xl border border-rose-200 bg-white p-6 sm:p-8">
          <div className="inline-flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700">
            <ShieldAlert className="size-4" aria-hidden />
            Profil Organizer Ditangguhkan
          </div>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight text-slate-900">
            Akses Event Organizer Sedang Ditangguhkan
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            {profile.reviewNote ||
              'Profil organizer kamu sedang ditangguhkan oleh Admin. Hubungi tim dukungan Gofest untuk peninjauan lebih lanjut.'}
          </p>
          <div className="mt-6">
            <Button asChild variant="outline" className="min-h-11">
              <Link to="/">Kembali ke Beranda</Link>
            </Button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="container max-w-2xl py-12">
      <div className="space-y-2 border-b border-slate-200 pb-6">
        <p className="text-xs font-medium uppercase tracking-wider text-[#0052CC]">
          Jadi Partner Kami
        </p>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">
          Ajukan Akun Event Organizer di Gofest
        </h1>
        <p className="text-sm leading-6 text-slate-600">
          Lengkapi formulir organisasi di bawah ini. Pengajuan akan ditinjau oleh Admin atau
          Superadmin, dan hasil review akan dikirim langsung ke email akunmu.
        </p>
      </div>

      {profile?.status === 'REJECTED' ? (
        <div className="mt-6 rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-xs leading-5 text-slate-700">
          Masa tunggu 6 bulan dari pengajuan sebelumnya sudah berakhir. Kamu dapat mengajukan ulang
          profil Event Organizer sekarang.
        </div>
      ) : null}

      <div className="mt-6 flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
        <Mail className="size-4 shrink-0 text-[#0052CC]" aria-hidden />
        <span>
          Email konfirmasi dan hasil review akan dikirim ke{' '}
          <strong className="text-slate-900">{user?.email}</strong>.
        </span>
      </div>

      <form
        onSubmit={onSubmit}
        className="mt-6 space-y-5 rounded-xl border border-slate-200 bg-white p-6 sm:p-8"
      >
        <InlineError error={generalError} />

        <Field
          label="Nama Organisasi / Komunitas / Promotor"
          htmlFor="organizationName"
          required
          error={errors.organizationName}
        >
          <Input
            id="organizationName"
            value={orgName}
            onChange={(e) => handleNameChange(e.target.value)}
            placeholder="Contoh: Soundwave Entertainment"
            required
          />
        </Field>

        <Field
          label="Username Organizer"
          htmlFor="slug"
          hint={`Digunakan pada tautan profil publik: /organizers/${slug.trim().replace(/^@+/, '') || 'username_kamu'}`}
          required
          error={errors.slug}
        >
          <div className="relative flex items-center">
            <span
              className="pointer-events-none absolute left-3 select-none text-sm font-medium text-slate-400"
              aria-hidden
            >
              @
            </span>
            <Input
              id="slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value.replace(/^@+/, '').toLowerCase())}
              placeholder="soundwave_ent"
              className="pl-7"
              required
            />
          </div>
        </Field>

        <Field
          label="Deskripsi Singkat"
          htmlFor="description"
          hint="Ceritakan singkat tentang jenis acara yang kamu selenggarakan"
          error={errors.description}
        >
          <Textarea
            id="description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Penyelenggara festival musik dan workshop kreatif independen..."
            rows={4}
          />
        </Field>

        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-5 text-slate-600">
          Jika pengajuan disetujui, role akun otomatis berubah menjadi Event Organizer (EO). Jika
          ditolak, role tetap sebagai pengguna biasa dan akun akan dikenakan masa tunggu 6 bulan
          sebelum dapat mengajukan kembali.
        </div>

        <div className="pt-2">
          <Button
            type="submit"
            disabled={submitting}
            className="min-h-11 w-full bg-[#0052CC] hover:bg-[#003D97] sm:w-auto"
          >
            {submitting ? 'Mengirim Pengajuan...' : 'Kirim Pengajuan Partner'}
          </Button>
        </div>
      </form>
    </main>
  );
}
