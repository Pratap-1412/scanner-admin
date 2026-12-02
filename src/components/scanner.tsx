import { Camera, Flashlight, FlashlightOff, Keyboard, ScanLine, SwitchCamera } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/field';
import { cn } from '@/lib/cn';

/*
 * Camera barcode and QR scanner. Uses the browser's own BarcodeDetector where it exists
 * (Chrome on Android and macOS, Edge, Samsung Internet) and otherwise loads ZXing on first use,
 * so the panel's main bundle doesn't carry it. The camera stream is ours either way, which keeps
 * the torch and camera switch working with both decoders.
 */

/* ---------- Minimal BarcodeDetector types (not in TypeScript's DOM library yet) ---------- */

type DetectedBarcode = { rawValue: string; format: string };
type BarcodeDetectorLike = { detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]> };
type BarcodeDetectorCtor = {
  new (opts?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
};

/** Packs, shelf labels and QR codes. Asked for only where the browser supports them. */
const WANTED_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'qr_code', 'data_matrix'];

type Decoder = { name: 'native' | 'zxing'; decode: (video: HTMLVideoElement) => Promise<DetectedBarcode | null> };

async function nativeDecoder(): Promise<Decoder | null> {
  const Ctor = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (!Ctor) return null;
  try {
    const supported = (await Ctor.getSupportedFormats?.()) ?? WANTED_FORMATS;
    const formats = WANTED_FORMATS.filter((f) => supported.includes(f));
    // Some desktop builds expose the API but support nothing; ZXing does better there.
    if (!formats.length) return null;
    const detector = new Ctor({ formats });
    return {
      name: 'native',
      decode: async (video) => {
        const found = await detector.detect(video);
        return found.find((b) => b.rawValue) ?? null;
      },
    };
  } catch {
    return null;
  }
}

let zxingLoad: Promise<Decoder> | null = null;
function zxingDecoder(): Promise<Decoder> {
  zxingLoad ??= import(/* webpackChunkName: "zxing" */ '@zxing/browser')
    .then(({ BrowserMultiFormatReader, BarcodeFormat }) => {
      const reader = new BrowserMultiFormatReader();
      reader.possibleFormats = [
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39,
        BarcodeFormat.CODE_93,
        BarcodeFormat.ITF,
        BarcodeFormat.CODABAR,
        BarcodeFormat.QR_CODE,
        BarcodeFormat.DATA_MATRIX,
      ];
      // One canvas for every frame, read often, so the browser keeps it in memory rather than on the GPU.
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      return {
        name: 'zxing' as const,
        decode: async (video: HTMLVideoElement) => {
          if (!ctx || !video.videoWidth) return null;
          const scale = Math.min(1, 960 / video.videoWidth);
          canvas.width = Math.round(video.videoWidth * scale);
          canvas.height = Math.round(video.videoHeight * scale);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          try {
            const r = reader.decodeFromCanvas(canvas);
            return { rawValue: r.getText(), format: String(BarcodeFormat[r.getBarcodeFormat()] ?? '').toLowerCase() };
          } catch {
            // Nothing readable in this frame.
            return null;
          }
        },
      };
    })
    .catch((err: unknown) => {
      zxingLoad = null;
      throw err;
    });
  return zxingLoad;
}

/* ---------- Feedback ---------- */

let audio: AudioContext | null = null;
/** A short beep, like a shop scanner. Silent where audio is blocked. */
function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio ??= new Ctx();
    if (audio.state === 'suspended') void audio.resume();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'square';
    osc.frequency.value = 1760;
    gain.gain.setValueAtTime(0.06, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.09);
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.1);
  } catch {
    /* no sound is fine */
  }
  navigator.vibrate?.(40);
}

/* ---------- Camera errors ---------- */

type Problem = 'insecure' | 'unsupported' | 'denied' | 'no_camera' | 'busy' | 'decoder' | 'other';

const PROBLEM_TEXT: Record<Problem, { title: string; body: string }> = {
  insecure: {
    title: 'The camera needs a secure connection',
    body: 'Browsers only open the camera on https:// pages (or localhost). Open the admin panel over https, or type the code below.',
  },
  unsupported: {
    title: 'This browser can’t open the camera',
    body: 'Try a recent Chrome, Edge, Safari or Firefox, or type the code below. A USB barcode scanner also works: click the box and scan.',
  },
  denied: {
    title: 'Camera access is blocked',
    body: 'Allow the camera for this site in the browser’s address bar (the camera or lock icon), then try again. Or type the code below.',
  },
  no_camera: {
    title: 'No camera found',
    body: 'Connect a camera, or type the code below. A USB barcode scanner also works: click the box and scan.',
  },
  busy: {
    title: 'The camera is in use',
    body: 'Another app or tab is using the camera. Close it and try again, or type the code below.',
  },
  decoder: {
    title: 'The scanner didn’t load',
    body: 'Check your connection and try again, or type the code below.',
  },
  other: {
    title: 'The camera didn’t start',
    body: 'Try again, or type the code below.',
  },
};

function problemOf(err: unknown): Problem {
  const name = (err as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'no_camera';
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'busy';
  return 'other';
}

type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean };

/* ---------- The scanner ---------- */

export type ScanRead = { code: string; format: string; manual: boolean };

/**
 * A dialog with the camera view, torch and camera switch, and a box to type or wedge-scan a code.
 * `continuous` keeps scanning after each read (billing); otherwise the first read is returned and
 * the caller closes the dialog. The same code is ignored for two seconds so one pack held in view
 * isn't counted again and again.
 */
export function ScannerDialog({
  onClose,
  onScan,
  title = 'Scan a barcode or QR code',
  hint,
  continuous = false,
  busy = false,
  status,
}: {
  onClose: () => void;
  /** Return false to reject the read and keep scanning. */
  onScan: (read: ScanRead) => void | boolean;
  title?: string;
  hint?: string;
  continuous?: boolean;
  /** The caller is still handling the last read; reads wait. */
  busy?: boolean;
  /** A line under the camera about the last read, e.g. "Added Maggi 70 g". */
  status?: { tone: 'success' | 'error' | 'info'; text: string } | null;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const decoderRef = useRef<Decoder | null>(null);
  const lastRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const onScanRef = useRef(onScan);
  const busyRef = useRef(busy);
  const doneRef = useRef(false);
  onScanRef.current = onScan;
  busyRef.current = busy;

  // After a read the caller handles (busy), scanning resumes, e.g. when the lookup found nothing.
  useEffect(() => {
    if (!busy) doneRef.current = false;
  }, [busy]);

  const [phase, setPhase] = useState<'starting' | 'live' | 'problem'>('starting');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [cameraId, setCameraId] = useState<string | null>(null);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [manual, setManual] = useState('');
  const [flash, setFlash] = useState(false);
  const [lastCode, setLastCode] = useState('');

  const accept = useCallback(
    (code: string, format: string, isManual: boolean) => {
      const value = code.trim();
      if (!value || doneRef.current) return false;
      const now = Date.now();
      if (!isManual && value === lastRef.current.code && now - lastRef.current.at < 2000) return false;
      lastRef.current = { code: value, at: now };
      beep();
      setFlash(true);
      setTimeout(() => setFlash(false), 220);
      setLastCode(value);
      // Returning false means "not that one": keep scanning.
      const taken = onScanRef.current({ code: value, format, manual: isManual });
      if (!continuous && taken !== false) doneRef.current = true;
      return true;
    },
    [continuous],
  );

  // Start (or restart, after a camera switch or "Try again") the camera.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function stopStream() {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }

    async function start() {
      setPhase('starting');
      setProblem(null);
      setTorchOn(false);
      setTorchAvailable(false);
      if (!window.isSecureContext) return fail('insecure');
      if (!navigator.mediaDevices?.getUserMedia) return fail('unsupported');

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: cameraId
            ? { deviceId: { exact: cameraId }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
      } catch (err) {
        return fail(problemOf(err));
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      const caps = (track?.getCapabilities?.() ?? {}) as TorchCapabilities;
      setTorchAvailable(Boolean(caps.torch));

      // Device labels are only readable once the camera is allowed.
      navigator.mediaDevices
        .enumerateDevices()
        .then((list) => !cancelled && setCameras(list.filter((d) => d.kind === 'videoinput')))
        .catch(() => undefined);

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        /* autoplay of a muted inline video is allowed; ignore odd rejections */
      }

      try {
        decoderRef.current ??= (await nativeDecoder()) ?? (await zxingDecoder());
      } catch {
        return fail('decoder');
      }
      if (cancelled) return;
      setPhase('live');
      tick();
    }

    async function tick() {
      if (cancelled) return;
      const video = videoRef.current;
      const decoder = decoderRef.current;
      if (video && decoder && video.readyState >= 2 && !busyRef.current && !doneRef.current && document.visibilityState === 'visible') {
        try {
          const hit = await decoder.decode(video);
          if (hit && !cancelled) accept(hit.rawValue, hit.format, false);
        } catch {
          /* a frame that failed to decode; try the next */
        }
      }
      if (!cancelled) timer = setTimeout(tick, decoderRef.current?.name === 'zxing' ? 200 : 120);
    }

    function fail(p: Problem) {
      if (cancelled) return;
      stopStream();
      setProblem(p);
      setPhase('problem');
    }

    void start();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      stopStream();
    };
  }, [cameraId, attempt, accept]);

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      setTorchAvailable(false);
    }
  }

  function switchCamera() {
    if (cameras.length < 2) return;
    const currentId = streamRef.current?.getVideoTracks()[0]?.getSettings().deviceId ?? cameraId;
    const i = cameras.findIndex((c) => c.deviceId === currentId);
    setCameraId(cameras[(i + 1) % cameras.length]!.deviceId);
  }

  function submitManual() {
    const value = manual.trim();
    if (!value) return;
    if (accept(value, 'manual', true)) setManual('');
  }

  function onManualKey(e: KeyboardEvent<HTMLInputElement>) {
    // USB and Bluetooth scanners type the code and press Enter.
    if (e.key === 'Enter') {
      e.preventDefault();
      submitManual();
    }
  }

  const p = problem ? PROBLEM_TEXT[problem] : null;

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      className="w-[min(100%-2rem,34rem)]!"
      footer={
        <Button variant="secondary" onClick={onClose}>
          {continuous ? 'Done' : 'Cancel'}
        </Button>
      }
    >
      {hint && <p className="mb-3 text-[15px] text-ink-2">{hint}</p>}
      <div
        className={cn(
          'relative aspect-[4/3] w-full overflow-hidden rounded-[var(--radius-card)] bg-ink',
          flash && 'ring-4 ring-success ring-offset-2 ring-offset-surface',
        )}
      >
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          aria-label="Camera view"
          className={cn('size-full object-cover', phase !== 'live' && 'opacity-0')}
        />
        {phase === 'live' && (
          // A guide for where to hold the code. Functional, so it stays plain.
          <div
            className="pointer-events-none absolute inset-x-[12%] top-1/2 h-[38%] -translate-y-1/2 rounded-lg border-2 border-paper/85"
            aria-hidden
          >
            <ScanLine size={28} strokeWidth={1.5} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-paper/60" />
          </div>
        )}
        {phase === 'starting' && (
          <p className="absolute inset-0 flex items-center justify-center gap-2 text-[15px] text-paper/85">
            <Camera size={18} strokeWidth={1.75} aria-hidden /> Starting the camera…
          </p>
        )}
        {phase === 'problem' && p && (
          <div role="alert" className="absolute inset-0 flex flex-col items-start justify-center gap-2 bg-paper-deep px-5 text-ink">
            <p className="font-semibold">{p.title}</p>
            <p className="text-[15px] text-ink-2">{p.body}</p>
            {problem !== 'insecure' && problem !== 'unsupported' && (
              <Button size="sm" variant="secondary" className="mt-1" onClick={() => setAttempt((a) => a + 1)}>
                Try again
              </Button>
            )}
          </div>
        )}
        {phase === 'live' && (torchAvailable || cameras.length > 1) && (
          <div className="absolute bottom-2 right-2 flex gap-2">
            {torchAvailable && (
              <button
                type="button"
                onClick={toggleTorch}
                aria-pressed={torchOn}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-ink/75 px-3 text-sm font-semibold text-paper hover:bg-ink"
              >
                {torchOn ? <FlashlightOff size={16} aria-hidden /> : <Flashlight size={16} aria-hidden />}
                {torchOn ? 'Light off' : 'Light'}
              </button>
            )}
            {cameras.length > 1 && (
              <button
                type="button"
                onClick={switchCamera}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-ink/75 px-3 text-sm font-semibold text-paper hover:bg-ink"
              >
                <SwitchCamera size={16} aria-hidden /> Switch camera
              </button>
            )}
          </div>
        )}
      </div>

      <div className="mt-3 min-h-6 text-[15px]" role="status" aria-live="polite">
        {status ? (
          <span className={cn('font-medium', status.tone === 'success' && 'text-success', status.tone === 'error' && 'text-danger')}>
            {status.text}
          </span>
        ) : busy ? (
          <span className="text-ink-2">Looking up {lastCode}…</span>
        ) : phase === 'live' ? (
          <span className="text-ink-2">
            Hold the barcode or QR code inside the frame.{continuous ? ' Scan the next one when you hear the beep.' : ''}
          </span>
        ) : null}
      </div>

      <div className="mt-3 border-t border-line pt-3">
        <label htmlFor="scanner-manual" className="flex items-center gap-1.5 text-[15px] font-semibold">
          <Keyboard size={16} strokeWidth={1.75} aria-hidden /> Type the code instead
        </label>
        <div className="mt-1.5 flex gap-2">
          <Input
            id="scanner-manual"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            onKeyDown={onManualKey}
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="8901234567890"
            className="num h-11 min-w-0 flex-1"
            maxLength={500}
          />
          <Button variant="secondary" className="h-11" onClick={submitManual} disabled={!manual.trim() || busy}>
            Use code
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** A small "Scan" button for next to a code field. */
export function ScanButton({ onClick, label = 'Scan', className }: { onClick: () => void; label?: string; className?: string }) {
  return (
    <Button
      variant="secondary"
      className={cn('h-12 shrink-0', className)}
      onClick={onClick}
      icon={<ScanLine size={17} strokeWidth={1.75} aria-hidden />}
    >
      {label}
    </Button>
  );
}
