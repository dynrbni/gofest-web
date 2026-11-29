import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarDays, MapPin, Volume2, VolumeX } from 'lucide-react';
import { ErrorState, LoadingState } from '@/components/common/states';
import { EventStatusBadge } from '@/components/common/status-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api, ApiError, errorMessage } from '@/lib/api';
import { formatEventWhen, formatTimeZoneLabel } from '@/lib/format';
import { useDocumentTitle } from '@/lib/hooks';
import type { ScanResult, CheckInSummary } from '@/lib/models';
import { CheckInCamera } from './check-in-camera';
import { CheckInAttendance, CheckInFeedback, RecentCheckIns } from './check-in-feedback';
import type { ScanFeedback, ScanPayload, ScanRequest } from './check-in-result';

function readQrToken(raw: string) {
  const value = raw.trim();
  if (value.includes('token=')) {
    try {
      return new URL(value, window.location.origin).searchParams.get('token')?.trim() || value;
    } catch {
      return value;
    }
  }
  return value;
}

function playSound(audio: AudioContext | null, accepted: boolean) {
  if (audio?.state !== 'running') return;

  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  const start = audio.currentTime;
  oscillator.frequency.setValueAtTime(accepted ? 587.33 : 220, start);
  oscillator.frequency.setValueAtTime(accepted ? 880 : 164.81, start + 0.1);
  gain.gain.setValueAtTime(0.15, start);
  gain.gain.exponentialRampToValueAtTime(0.01, start + 0.3);
  oscillator.connect(gain);
  gain.connect(audio.destination);
  oscillator.onended = () => {
    oscillator.disconnect();
    gain.disconnect();
  };
  oscillator.start(start);
  oscillator.stop(start + 0.3);
}

export function StaffCheckInScannerPage() {
  const { id: eventId = '' } = useParams<{ id: string }>();
  useDocumentTitle('Scanner Check-in');
  const summaryQuery = useQuery({
    queryKey: ['staff-checkin-summary', eventId],
    queryFn: ({ signal }) => api<CheckInSummary>(`/check-in/events/${eventId}/summary`, { signal }),
    refetchInterval: 15_000,
  });
  const summary = summaryQuery.data;
  const error = summaryQuery.error;
  const accessLost = error instanceof ApiError && [401, 403, 404].includes(error.status);

  return (
    <div className="mx-auto max-w-6xl space-y-3 sm:space-y-4">
      <Button asChild variant="ghost" className="-ml-3 px-3 text-slate-600">
        <Link to="/staff/events">
          <ArrowLeft aria-hidden />
          Daftar event
        </Link>
      </Button>

      {summaryQuery.isPending ? (
        <LoadingState rows={4} label="Menyiapkan scanner check-in" />
      ) : !summary || accessLost ? (
        <ErrorState
          error={error ?? new Error('Event tidak ditemukan')}
          onRetry={() => void summaryQuery.refetch()}
        />
      ) : (
        <ScannerDesk
          key={eventId}
          summary={summary}
          refreshFailed={summaryQuery.isError}
          refresh={summaryQuery.refetch}
        />
      )}
    </div>
  );
}

function ScannerDesk({
  summary,
  refreshFailed,
  refresh,
}: {
  summary: CheckInSummary;
  refreshFailed: boolean;
  refresh: () => void;
}) {
  const queryClient = useQueryClient();
  const scanLock = useRef(false);
  const lastCameraToken = useRef('');
  const audioRef = useRef<AudioContext | null>(null);
  const [gate, setGate] = useState('Pintu Utama');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [manualCode, setManualCode] = useState('');
  const [scanning, setScanning] = useState(false);
  const [feedback, setFeedback] = useState<ScanFeedback | null>(null);
  const [sessionCount, setSessionCount] = useState(0);
  const event = summary.event;
  const location = [event.venueName, event.city].filter(Boolean).join(', ');

  useEffect(() => {
    return () => {
      const audio = audioRef.current;
      audioRef.current = null;
      if (audio) void audio.close().catch(() => {});
    };
  }, []);

  function prepareSound() {
    const AudioContextClass =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    try {
      const audio = (audioRef.current ??= new AudioContextClass());
      if (audio.state === 'suspended') void audio.resume().catch(() => {});
    } catch {
      audioRef.current = null;
    }
  }

  const submitScan = useCallback(
    async (request: ScanRequest) => {
      if (scanLock.current) return;
      scanLock.current = true;
      setScanning(true);

      try {
        const result = await api<ScanResult>('/check-in/scan', {
          method: 'POST',
          body: { ...request, eventId: event.id },
          signal: AbortSignal.timeout?.(12_000),
        });
        setFeedback({ kind: 'result', result });
        if (soundEnabled) playSound(audioRef.current, result.accepted);
        if (result.accepted) {
          setSessionCount((count) => count + 1);
          void queryClient.invalidateQueries({ queryKey: ['staff-events'] });
        }
        refresh();
      } catch (error) {
        const canRetry =
          !(error instanceof ApiError) ||
          error.status === 0 ||
          error.status === 429 ||
          error.status >= 500;
        if (soundEnabled) playSound(audioRef.current, false);
        setFeedback({
          kind: 'error',
          message: errorMessage(error),
          request: canRetry ? request : undefined,
        });
      } finally {
        scanLock.current = false;
        setScanning(false);
      }
    },
    [event.id, queryClient, refresh, soundEnabled],
  );

  const scan = useCallback(
    (payload: ScanPayload) => {
      const idempotencyKey =
        crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
      void submitScan({ ...payload, gate: gate.trim() || undefined, idempotencyKey });
    },
    [gate, submitScan],
  );

  const handleDecode = useCallback(
    (raw: string) => {
      const token = readQrToken(raw);
      if (!token || scanLock.current || token === lastCameraToken.current) return;

      // QR Scanner can report the same ticket on consecutive frames.
      lastCameraToken.current = token;
      scan({ token });
    },
    [scan],
  );

  function handleManualSubmit(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const ticketCode = manualCode.trim().toUpperCase();
    if (scanLock.current || ticketCode.length < 4) return;
    if (soundEnabled) prepareSound();
    scan({ ticketCode });
    setManualCode('');
  }

  return (
    <>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="min-w-0 break-words text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">
            {event.title}
          </h1>
          <EventStatusBadge status={event.status} />
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
          <p className="flex items-start gap-2">
            <CalendarDays className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {formatEventWhen(event.startsAt, event.endsAt, event.timezone)}{' '}
              {formatTimeZoneLabel(event.timezone)}
            </span>
          </p>
          {location ? (
            <p className="flex min-w-0 items-start gap-2">
              <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{location}</span>
            </p>
          ) : null}
        </div>
      </header>

      <div className="workspace-surface flex flex-wrap items-end gap-3 p-3 sm:p-4">
        <div className="min-w-0 flex-1 basis-40 sm:max-w-xs">
          <label htmlFor="check-in-gate" className="mb-1.5 block text-sm font-medium">
            Pintu masuk
          </label>
          <Input
            id="check-in-gate"
            value={gate}
            maxLength={40}
            placeholder="Contoh Pintu VIP"
            onChange={(event) => setGate(event.target.value)}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          aria-label="Suara hasil check-in"
          aria-pressed={soundEnabled}
          disabled={scanning}
          onClick={() => {
            if (!soundEnabled) prepareSound();
            setSoundEnabled(!soundEnabled);
          }}
        >
          {soundEnabled ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
          {soundEnabled ? 'Suara aktif' : 'Suara mati'}
        </Button>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <CheckInCamera
            scanning={scanning}
            feedback={feedback}
            onDecode={handleDecode}
            onStart={() => {
              lastCameraToken.current = '';
              if (soundEnabled) prepareSound();
            }}
          />
          <form
            aria-label="Check-in manual"
            onSubmit={handleManualSubmit}
            className="workspace-surface space-y-2 p-4 sm:p-5"
          >
            <label htmlFor="manual-ticket-code" className="block text-sm font-semibold">
              Kode tiket manual
            </label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="manual-ticket-code"
                className="min-w-0 flex-1 basis-36 font-mono"
                value={manualCode}
                onChange={(event) => setManualCode(event.target.value.toUpperCase())}
                placeholder="TKT-89AB12CD"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={40}
                readOnly={scanning}
              />
              <Button
                type="submit"
                className="grow sm:grow-0"
                disabled={scanning || manualCode.trim().length < 4}
              >
                Validasi tiket
              </Button>
            </div>
          </form>
          <CheckInFeedback
            feedback={feedback}
            scanning={scanning}
            timezone={event.timezone}
            onRetry={(request) => {
              if (soundEnabled) prepareSound();
              void submitScan(request);
            }}
          />
        </div>

        <div className="space-y-4">
          <CheckInAttendance
            summary={summary}
            sessionCount={sessionCount}
            refreshFailed={refreshFailed}
          />
          <RecentCheckIns scans={summary.recentScans} timezone={event.timezone} />
        </div>
      </div>
    </>
  );
}
