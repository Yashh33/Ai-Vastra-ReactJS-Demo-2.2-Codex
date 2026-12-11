// Photo step of the public Instagram try-on page: live camera with a "spotlight window" (the
// outside is dimmed, the window is clear, gold edge), a Gallery button and a Flip button.
// If the camera is blocked or missing (some in-app browsers) the customer picks a photo from
// the gallery instead. The photo stays in memory only (a Blob handed to the parent). The camera
// is released when a photo is taken, when the page is hidden and when this component unmounts.

import { useCallback, useEffect, useRef, useState } from "react";

import { normalizeToJpeg } from "../../lib/compressImage";

const MAX_EDGE = 1536;
const JPEG_QUALITY = 0.9;
const FRAME_RATIO = 3 / 4; // width / height of the camera frame (and of the saved photo)

export type CameraWindow = "neck" | "hand";
type Facing = "user" | "environment";

/** Ring and bangle get the hand window; necklace, set, earrings and anything else the neck window. */
export function cameraWindowFor(pieceType: string | null): CameraWindow {
  return pieceType === "ring" || pieceType === "bangle" ? "hand" : "neck";
}

function tipFor(pieceType: string | null): string {
  if (pieceType === "ring" || pieceType === "bangle") return "Hand flat, fingers apart";
  if (pieceType === "earrings") return "Face straight · tuck your hair behind your ears";
  return "Face straight · show your neck, no scarf";
}

const CHIPS: Record<CameraWindow, string[]> = {
  neck: ["Face inside the line", "Neck visible", "Good light"],
  hand: ["Hand inside the line", "Fingers apart", "Good light"]
};

// Window shapes in a 300 x 400 box (same 3:4 as the frame).
// Neck: head oval joined to the neck, widening into the shoulders, open at the bottom edge.
const NECK_EDGE =
  "M14 400 L14 350 C14 312 44 296 82 288 C104 283 112 270 112 248 L112 203 " +
  "A64 84 0 1 1 188 203 L188 248 C188 270 196 283 218 288 C256 296 286 312 286 350 L286 400";
const NECK_FILL = `${NECK_EDGE} L286 404 L14 404 Z`;
// The same edge drawn as two parts: the head oval (solid, the main guide) and the neck +
// shoulders (thin dots). Both neck sides start where the oval ends, so the parts meet cleanly.
const NECK_HEAD_EDGE = "M112 203 A64 84 0 1 1 188 203";
const NECK_BODY_EDGE =
  "M112 203 L112 248 C112 270 104 283 82 288 C44 296 14 312 14 350 L14 400 " +
  "M188 203 L188 248 C188 270 196 283 218 288 C256 296 286 312 286 350 L286 400";
// Hand: a tall window, fully rounded top and bottom.
const HAND_X = 52;
const HAND_Y = 36;
const HAND_W = 196;
const HAND_H = 344;

function SpotlightWindow({ shape, pieceType }: { shape: CameraWindow; pieceType: string | null }) {
  const maskId = `igt-cam-mask-${shape}`;
  const hole =
    shape === "neck" ? (
      <path d={NECK_FILL} fill="#000" />
    ) : (
      <rect x={HAND_X} y={HAND_Y} width={HAND_W} height={HAND_H} rx={HAND_W / 2} fill="#000" />
    );
  return (
    <svg className="igt-cam__window" viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="300" height="400">
          <rect x="0" y="0" width="300" height="400" fill="#fff" />
          {hole}
        </mask>
      </defs>
      <rect className="igt-cam__dim" x="0" y="0" width="300" height="400" mask={`url(#${maskId})`} />
      {shape === "neck" ? (
        <>
          <path className="igt-cam__edge igt-cam__edge--dots" d={NECK_BODY_EDGE} vectorEffect="non-scaling-stroke" />
          <path className="igt-cam__edge" d={NECK_HEAD_EDGE} vectorEffect="non-scaling-stroke" />
        </>
      ) : (
        <>
          <rect
            className="igt-cam__edge"
            x={HAND_X}
            y={HAND_Y}
            width={HAND_W}
            height={HAND_H}
            rx={HAND_W / 2}
            vectorEffect="non-scaling-stroke"
          />
          {pieceType === "ring" && <rect className="igt-cam__marker" x="114" y="192" width="24" height="9" rx="4.5" />}
          {pieceType === "bangle" && (
            <path className="igt-cam__dash" d="M82 334 Q150 350 218 334" vectorEffect="non-scaling-stroke" />
          )}
        </>
      )}
    </svg>
  );
}

function TickIcon() {
  return (
    <svg className="igt-cam__chip-tick" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

function GalleryIcon() {
  return (
    <svg className="igt-cam__tool-icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <circle cx="9" cy="10" r="2" />
      <path d="M21 16l-5-5-8 9" />
    </svg>
  );
}

function FlipIcon() {
  return (
    <svg className="igt-cam__tool-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9V7a2 2 0 0 1 2-2h2l1.5-2h5L16 5h2a2 2 0 0 1 2 2v2" />
      <path d="M20 15v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2" />
      <path d="M7 12a5 5 0 0 1 9-2.5M17 12a5 5 0 0 1-9 2.5" />
      <path d="M16.5 7.5v2h-2M7.5 16.5v-2h2" />
    </svg>
  );
}

function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob && blob.size > 0 ? resolve(blob) : reject(new Error("Could not save the photo"))),
      "image/jpeg",
      JPEG_QUALITY
    );
  });
}

/** The part of the video the 3:4 frame shows (object-fit: cover), un-mirrored, long side <= 1536. */
async function captureFrame(video: HTMLVideoElement): Promise<Blob> {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) throw new Error("Camera not ready");
  let sw = vw;
  let sh = vh;
  if (vw / vh > FRAME_RATIO) sw = vh * FRAME_RATIO;
  else sh = vw / FRAME_RATIO;
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;
  const scale = Math.min(1, MAX_EDGE / Math.max(sw, sh));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  try {
    return await canvasToJpeg(canvas);
  } finally {
    canvas.width = 0; // free the pixels right away
    canvas.height = 0;
  }
}

function stopStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

/** A photo picked from the gallery -> upright JPEG, long side <= 1536 (same limit as the camera). */
export function prepareGalleryPhoto(file: File): Promise<Blob> {
  return normalizeToJpeg(file, { maxEdge: MAX_EDGE });
}

type Props = {
  pieceType: string | null;
  /** `mirrored`: a front-camera photo, shown mirrored in previews (the photo itself is not). */
  onUsePhoto: (photo: Blob, mirrored: boolean) => void;
};

export function IgCamera({ pieceType, onUsePhoto }: Props) {
  const shape = cameraWindowFor(pieceType);
  const tip = tipFor(pieceType);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const pausedRef = useRef(false);

  const [mode, setMode] = useState<"starting" | "live" | "upload">("starting");
  const [uploadReason, setUploadReason] = useState<string | null>(null);
  const [facing, setFacing] = useState<Facing>(shape === "hand" ? "environment" : "user"); // asked for
  const [liveFacing, setLiveFacing] = useState<Facing>(facing); // what the browser actually opened
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [photoMirrored, setPhotoMirrored] = useState(false);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0); // bump to (re)start the camera

  const release = useCallback(() => {
    stopStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  // Start the camera (again after "Retake" or "Flip"); always released on cleanup.
  useEffect(() => {
    if (photo) return undefined;
    let cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      setMode("upload");
      setUploadReason("Your browser can't open the camera here.");
      return undefined;
    }
    setMode("starting"); // renders the <video> before the stream arrives
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stopStream(stream);
          return;
        }
        const opened = stream.getVideoTracks()[0]?.getSettings?.().facingMode;
        setLiveFacing(opened === "user" || opened === "environment" ? opened : facing);
        streamRef.current = stream;
        setMode("live");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const name = err instanceof DOMException ? err.name : "";
        setMode("upload");
        setUploadReason(
          name === "NotAllowedError" || name === "SecurityError"
            ? "Camera access was blocked."
            : "We couldn't open your camera."
        );
      });
    return () => {
      cancelled = true;
      release();
    };
  }, [attempt, facing, photo, release]);

  // Show the stream once the <video> is on screen.
  useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (mode === "live" && video && stream && video.srcObject !== stream) {
      video.srcObject = stream;
      void video.play().catch(() => undefined);
    }
  }, [mode]);

  // Leaving the page or switching apps: release the camera; reopen it when the page is back.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden" && streamRef.current) {
        release();
        pausedRef.current = true;
      } else if (document.visibilityState === "visible" && pausedRef.current) {
        pausedRef.current = false;
        setAttempt((n) => n + 1);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", release);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", release);
    };
  }, [release]);

  // Preview URL of the taken photo (memory only), revoked when it changes.
  useEffect(() => {
    if (!photo) {
      setPhotoUrl(null);
      return undefined;
    }
    const url = URL.createObjectURL(photo);
    setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  async function takePhoto() {
    const video = videoRef.current;
    if (!video || busy) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await captureFrame(video);
      release();
      setPhotoMirrored(liveFacing === "user");
      setPhoto(blob);
    } catch {
      setError("Couldn't take the photo. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ""; // the same file can be picked again
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const jpeg = await prepareGalleryPhoto(file);
      release();
      setPhotoMirrored(false);
      setPhoto(jpeg);
    } catch {
      setError("Please use a JPG or PNG photo.");
    } finally {
      setBusy(false);
    }
  }

  function openGallery() {
    if (!busy) fileRef.current?.click();
  }

  function flip() {
    if (busy) return;
    setError(null);
    setFacing((current) => (current === "user" ? "environment" : "user"));
  }

  function retake() {
    setPhoto(null);
    setError(null);
    if (mode !== "upload") setAttempt((n) => n + 1);
  }

  const privacyLine = <p className="igt-cam__privacy">Your photo is used only to create this try-on and deleted right after.</p>;

  if (photo && photoUrl) {
    return (
      <div className="igt-cam">
        <div className="igt-cam__frame">
          <img
            className={`igt-cam__media${photoMirrored ? " igt-cam__media--mirror" : ""}`}
            src={photoUrl}
            alt="Your photo"
          />
        </div>
        <div className="igt-actions">
          <button type="button" className="igt-btn igt-btn--primary" onClick={() => onUsePhoto(photo, photoMirrored)}>
            Use this photo
          </button>
          <button type="button" className="igt-btn igt-btn--secondary igt-btn--on-dark" onClick={retake}>
            Retake
          </button>
        </div>
        {privacyLine}
      </div>
    );
  }

  return (
    <div className="igt-cam">
      {mode !== "upload" ? (
        <>
          <div className="igt-cam__frame">
            <video
              ref={videoRef}
              className={`igt-cam__media${liveFacing === "user" ? " igt-cam__media--mirror" : ""}`}
              playsInline
              muted
              autoPlay
            />
            <SpotlightWindow shape={shape} pieceType={pieceType} />
            {mode === "starting" && <div className="igt-cam__starting">Opening your camera…</div>}
            <p className="igt-cam__tip">
              <span className="igt-cam__tip-dot" aria-hidden="true" />
              {tip}
            </p>
            <ul className="igt-cam__chips">
              {CHIPS[shape].map((text) => (
                <li key={text} className="igt-cam__chip">
                  <TickIcon />
                  {text}
                </li>
              ))}
            </ul>
          </div>
          <div className="igt-cam__controls">
            <button type="button" className="igt-cam__tool" onClick={openGallery} disabled={busy}>
              <span className="igt-cam__tool-box">
                <GalleryIcon />
              </span>
              <span className="igt-cam__tool-label">Gallery</span>
            </button>
            <button
              type="button"
              className="igt-cam__shutter"
              onClick={takePhoto}
              disabled={mode !== "live" || busy}
              aria-label="Take photo"
            >
              <span />
            </button>
            <button type="button" className="igt-cam__tool" onClick={flip} disabled={busy} aria-label="Flip camera">
              <span className="igt-cam__tool-box">
                <FlipIcon />
              </span>
              <span className="igt-cam__tool-label">Flip</span>
            </button>
          </div>
        </>
      ) : (
        <div className="igt-cam__upload">
          <p className="igt-cam__reason">{uploadReason ?? "We couldn't open your camera."}</p>
          <p className="igt-cam__reason-text">You can still continue with a photo from your gallery.</p>
          <p className="igt-cam__tip igt-cam__tip--static">
            <span className="igt-cam__tip-dot" aria-hidden="true" />
            {tip}
          </p>
          <button type="button" className="igt-btn igt-btn--gold" onClick={openGallery} disabled={busy}>
            {busy ? "Preparing your photo…" : "Choose from gallery"}
          </button>
          <button type="button" className="igt-link igt-link--on-dark" onClick={() => setAttempt((n) => n + 1)}>
            Try the camera again
          </button>
        </div>
      )}
      {error && <p className="igt-error igt-error--on-dark">{error}</p>}
      {/* No "capture" attribute: that would force the camera and hide the photo library. */}
      <input ref={fileRef} className="igt-hidden" type="file" accept="image/*" onChange={onFile} />
      {privacyLine}
    </div>
  );
}
