// Selfie step of the public Instagram try-on page: front camera with a gold pose outline, or
// an upload fallback when the camera is blocked or missing (some in-app browsers).
// The photo stays in memory only (a Blob handed to the parent). The camera is released when
// a photo is taken and when this component unmounts.

import { useCallback, useEffect, useRef, useState } from "react";

import { normalizeToJpeg } from "../../lib/compressImage";

const MAX_EDGE = 1536;
const JPEG_QUALITY = 0.9;
const FRAME_RATIO = 3 / 4; // width / height of the camera frame (and of the saved photo)

type Pose = "face" | "neck" | "hand";

function poseFor(pieceType: string | null): Pose {
  switch (pieceType) {
    case "earrings":
      return "face";
    case "ring":
    case "bangle":
      return "hand";
    default:
      return "neck"; // necklace, set and anything else
  }
}

const HINTS: Record<Pose, string> = {
  face: "Face straight, tuck your hair behind your ears",
  neck: "Face straight, show your neck and collarbone, no scarf",
  hand: "Show your hand clearly, palm down"
};

function PoseOutline({ pose, pieceType }: { pose: Pose; pieceType: string | null }) {
  return (
    <svg className="igt-cam__outline" viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {pose === "face" && (
        <>
          <ellipse cx="150" cy="170" rx="74" ry="98" />
          <circle className="igt-cam__marker" cx="72" cy="182" r="7" />
          <circle className="igt-cam__marker" cx="228" cy="182" r="7" />
        </>
      )}
      {pose === "neck" && (
        <>
          <ellipse cx="150" cy="118" rx="54" ry="72" />
          <path d="M126 186 Q128 222 98 238 Q42 254 16 312" />
          <path d="M174 186 Q172 222 202 238 Q258 254 284 312" />
          <path className="igt-cam__dash" d="M106 246 Q150 300 194 246" />
        </>
      )}
      {pose === "hand" && (
        <>
          <path
            d="M116 392 L113 304 Q109 274 93 254 L62 210 Q54 196 66 189 Q77 183 86 195 L113 230
               L113 140 Q113 124 125 124 Q137 124 137 140 L137 204 L139 114 Q139 98 151 98 Q163 98 163 114
               L163 204 L165 124 Q165 109 177 109 Q189 109 189 124 L189 208 L191 150 Q191 136 202 136
               Q213 136 213 150 L211 254 Q207 282 193 302 L190 392"
          />
          {pieceType === "ring" && <circle className="igt-cam__marker" cx="177" cy="176" r="7" />}
          {pieceType === "bangle" && <ellipse className="igt-cam__dash" cx="152" cy="336" rx="44" ry="12" />}
        </>
      )}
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

type Props = {
  pieceType: string | null;
  onUsePhoto: (photo: Blob) => void;
};

export function IgCamera({ pieceType, onUsePhoto }: Props) {
  const pose = poseFor(pieceType);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const pausedRef = useRef(false);

  const [mode, setMode] = useState<"starting" | "live" | "upload">("starting");
  const [uploadReason, setUploadReason] = useState<string | null>(null);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [photoFromCamera, setPhotoFromCamera] = useState(false);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0); // bump to (re)start the camera

  const release = useCallback(() => {
    stopStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  // Start the front camera (again after "Retake"); always released on cleanup.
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
      .getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stopStream(stream);
          return;
        }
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
  }, [attempt, photo, release]);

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
      setPhotoFromCamera(true);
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
      const jpeg = await normalizeToJpeg(file, { maxEdge: MAX_EDGE });
      setPhotoFromCamera(false);
      setPhoto(jpeg);
    } catch {
      setError("Please use a JPG or PNG photo.");
    } finally {
      setBusy(false);
    }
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
            className={`igt-cam__media${photoFromCamera ? " igt-cam__media--mirror" : ""}`}
            src={photoUrl}
            alt="Your selfie"
          />
        </div>
        <div className="igt-actions">
          <button type="button" className="igt-btn igt-btn--primary" onClick={() => onUsePhoto(photo)}>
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
            <video ref={videoRef} className="igt-cam__media igt-cam__media--mirror" playsInline muted autoPlay />
            <PoseOutline pose={pose} pieceType={pieceType} />
            {mode === "starting" && <div className="igt-cam__starting">Opening your camera…</div>}
            <p className="igt-cam__hint">{HINTS[pose]}</p>
          </div>
          <button
            type="button"
            className="igt-cam__shutter"
            onClick={takePhoto}
            disabled={mode !== "live" || busy}
            aria-label="Take photo"
          >
            <span />
          </button>
          <button type="button" className="igt-link igt-link--on-dark" onClick={() => fileRef.current?.click()}>
            Upload a selfie instead
          </button>
        </>
      ) : (
        <div className="igt-cam__upload">
          {uploadReason && <p className="igt-cam__reason">{uploadReason}</p>}
          <p className="igt-cam__hint igt-cam__hint--static">{HINTS[pose]}</p>
          <button
            type="button"
            className="igt-btn igt-btn--primary"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
          >
            {busy ? "Preparing your photo…" : "Upload a selfie instead"}
          </button>
          {uploadReason && (
            <button type="button" className="igt-link igt-link--on-dark" onClick={() => setAttempt((n) => n + 1)}>
              Try the camera again
            </button>
          )}
        </div>
      )}
      {error && <p className="igt-error igt-error--on-dark">{error}</p>}
      <input
        ref={fileRef}
        className="igt-hidden"
        type="file"
        accept="image/*"
        capture="user"
        onChange={onFile}
      />
      {privacyLine}
    </div>
  );
}
