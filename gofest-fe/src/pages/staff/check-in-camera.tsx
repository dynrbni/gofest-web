import { Camera, CameraOff, LoaderCircle, ScanLine } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import QrScanner from 'qr-scanner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { scanLabels, type ScanFeedback } from './check-in-result';

export function CheckInCamera({
  scanning,
  feedback,
  onDecode,
  onStart,
}: {
  scanning: boolean;
  feedback: ScanFeedback | null;
  onDecode: (raw: string) => void;
  onStart: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const decode = useRef(onDecode);
  const [enabled, setEnabled] = useState(false);
  const [ready, setReady] = useState(false);
  const [cameraError, setCameraError] = useState(false);
  const [dismissedFeedback, setDismissedFeedback] = useState<ScanFeedback | null>(null);
  const currentFeedback = feedback === dismissedFeedback ? null : feedback;
  const result = currentFeedback?.kind === 'result' ? currentFeedback.result : undefined;
  const failed = currentFeedback?.kind === 'error';

  useEffect(() => {
    decode.current = onDecode;
  }, [onDecode]);

  useEffect(() => {
    if (!enabled || !feedback) return;
    const timeout = window.setTimeout(() => setDismissedFeedback(feedback), 3000);
    return () => window.clearTimeout(timeout);
  }, [enabled, feedback]);

  useEffect(() => {
    const video = videoRef.current;
    if (!enabled || !video) return;

    let disposed = false;
    const scanner = new QrScanner(video, ({ data }) => decode.current(data), {
      returnDetailedScanResult: true,
      preferredCamera: 'environment',
      maxScansPerSecond: 5,
      highlightScanRegion: true,
      highlightCodeOutline: true,
    });

    void scanner
      .start()
      .then(() => {
        if (!disposed) setReady(true);
      })
      .catch(() => {
        if (disposed) return;
        setCameraError(true);
        setEnabled(false);
      });

    return () => {
      disposed = true;
      scanner.destroy();
    };
  }, [enabled]);

  function toggleCamera() {
    setReady(false);
    setCameraError(false);
    setDismissedFeedback(feedback);
    if (!enabled) onStart();
    setEnabled(!enabled);
  }

  return (
    <section className="workspace-surface overflow-hidden" aria-labelledby="camera-title">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
        <h2 id="camera-title" className="flex items-center gap-2 text-base font-semibold">
          <ScanLine className="size-5 text-blue-700" aria-hidden />
          Scanner QR
        </h2>
        {enabled ? (
          <Button type="button" variant="outline" onClick={toggleCamera}>
            <CameraOff aria-hidden />
            Matikan kamera
          </Button>
        ) : null}
      </div>
      <div className="relative m-3 mt-0 flex min-h-44 items-center justify-center overflow-hidden rounded-lg bg-slate-950 text-white sm:m-4 sm:mt-0 sm:min-h-52">
        {enabled ? (
          <>
            <video
              ref={videoRef}
              className="aspect-[4/3] w-full max-h-80 object-contain"
              playsInline
              muted
              aria-label="Pratinjau kamera untuk pemindaian QR"
            />
            <div
              className={cn(
                'pointer-events-none absolute inset-x-2 top-2 rounded-md px-3 py-2 text-center text-sm font-medium sm:inset-x-3',
                !scanning && result?.accepted
                  ? 'bg-emerald-100 text-emerald-950'
                  : !scanning && result?.result === 'ALREADY_USED'
                    ? 'bg-amber-100 text-amber-950'
                    : !scanning && (failed || result)
                      ? 'bg-rose-100 text-rose-950'
                      : 'bg-slate-950/85 text-white',
              )}
              aria-hidden={ready}
            >
              {!ready
                ? 'Menyiapkan kamera…'
                : scanning
                  ? 'Memvalidasi tiket…'
                  : failed
                    ? 'Validasi belum terkonfirmasi'
                    : result
                      ? scanLabels[result.result]
                      : 'Arahkan kamera ke QR tiket'}
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-3 px-4 py-6 text-center">
            <Camera className="size-7 text-slate-300" aria-hidden />
            {cameraError ? (
              <p role="alert" className="max-w-xs text-sm text-rose-200">
                Kamera tidak bisa dibuka. Periksa izin kamera atau gunakan kode tiket.
              </p>
            ) : (
              <p className="text-sm text-slate-300">Arahkan kamera belakang ke QR tiket.</p>
            )}
            <Button type="button" onClick={toggleCamera}>
              Aktifkan kamera
            </Button>
          </div>
        )}
        {enabled && !ready ? (
          <LoaderCircle className="absolute size-6 motion-safe:animate-spin" aria-hidden />
        ) : null}
      </div>
    </section>
  );
}
