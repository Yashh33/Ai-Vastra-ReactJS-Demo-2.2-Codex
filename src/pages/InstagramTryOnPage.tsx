// Public Instagram try-on page: /t/:code (link sent in an Instagram DM).
// No login, no Supabase: only the backend's /ig-tryon/* endpoints (see lib/igTryon.ts).
// ONE scrolling page: city pills -> product card -> "1 Your photo" -> "2 Send it to your WhatsApp".
// The camera opens as a bottom sheet over the page. After sending, cards 1 and 2 are replaced by
// a status card (creating -> sent / failed) on the same page.
// The photo lives only in this component's memory until it is submitted, then it is dropped.
// Styles and fonts are scoped to this page (.igt root, fonts added on mount, removed on unmount).

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";

import { IgCamera, cameraWindowFor, prepareGalleryPhoto } from "../components/igTryon/IgCamera";
import {
  GENERIC_ERROR,
  IgTryonError,
  POST_SUBMIT_FAILURES,
  cleanPhoneInput,
  consentText,
  errorMessage,
  failureMessage,
  getSession,
  getStatus,
  isAllowedCity,
  isValidIndianMobile,
  setCity,
  submitTryOn,
  type IgSession
} from "../lib/igTryon";
import "./InstagramTryOnPage.css";

const POLL_MS = 5_000;
const STATUS_GIVE_UP_MS = 3 * 60_000;
const PREPARING_GIVE_UP_MS = 2 * 60_000;
const PRIVACY_URL = "https://mytryonai.in/privacy.html";
const FONTS_URL =
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Space+Grotesk:wght@600;700&display=swap";
const OTHER_CITY = "Other";

type View =
  | { kind: "loading" }
  | { kind: "message"; title: string; text?: string; retry?: boolean; store?: boolean }
  | { kind: "form" } // city + product + photo + number, all on one page
  | { kind: "waiting" }
  | { kind: "slow" }
  | { kind: "success" }
  | { kind: "already_sent" }
  | { kind: "failed"; message: string };

type Outside = { address: string | null; mapsUrl: string | null };

function viewFor(session: IgSession): View {
  if (session.tryon_sent || session.status === "sent") return { kind: "already_sent" };
  if (session.status === "generating") return { kind: "waiting" };
  if (session.status === "failed" && session.error && POST_SUBMIT_FAILURES.has(session.error)) {
    return { kind: "failed", message: failureMessage(session.error) };
  }
  return { kind: "form" };
}

/** Which city pill is selected when the page opens, and the "visit the store" info for "Other". */
function cityStateFor(session: IgSession): { city: string | null; outside: Outside | null } {
  if (isAllowedCity(session.city, session.allowed_cities)) {
    const key = (session.city ?? "").trim().toLowerCase();
    const match = session.allowed_cities.find((name) => name.trim().toLowerCase() === key);
    return { city: match ?? session.city, outside: null };
  }
  if (session.status === "outside_city") {
    return { city: OTHER_CITY, outside: { address: session.store_address, mapsUrl: session.store_maps_url } };
  }
  return { city: null, outside: null };
}

function loadErrorView(err: unknown): View {
  const code = err instanceof IgTryonError ? err.code : null;
  if (code === "not_found" || code === "expired") return { kind: "message", title: errorMessage(err) };
  return { kind: "message", title: errorMessage(err) || GENERIC_ERROR, retry: true };
}

// ---------------------------------------------------------------- small pieces

function useScopedFonts() {
  useEffect(() => {
    const added: HTMLLinkElement[] = [];
    const add = (attrs: Record<string, string>) => {
      const link = document.createElement("link");
      Object.entries(attrs).forEach(([key, value]) => link.setAttribute(key, value));
      document.head.appendChild(link);
      added.push(link);
    };
    add({ rel: "preconnect", href: "https://fonts.googleapis.com" });
    add({ rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "" });
    add({ rel: "stylesheet", href: FONTS_URL });
    return () => added.forEach((link) => link.remove());
  }, []);
}

function Header({ session }: { session: IgSession | null }) {
  const [logoFailed, setLogoFailed] = useState(false);
  const name = session?.shop_name?.trim() || "";
  return (
    <header className="igt-header">
      <div className="igt-header__shop">
        {session && (
          <>
            {session.shop_logo_url && !logoFailed ? (
              <img className="igt-header__logo" src={session.shop_logo_url} alt="" onError={() => setLogoFailed(true)} />
            ) : (
              <span className="igt-header__logo igt-header__logo--initial" aria-hidden="true">
                {(name[0] || "•").toUpperCase()}
              </span>
            )}
            <span className="igt-header__name">{name}</span>
          </>
        )}
      </div>
      <span className="igt-header__badge">AI TRY-ON</span>
    </header>
  );
}

function Footer() {
  const [logoFailed, setLogoFailed] = useState(false);
  return (
    <footer className="igt-footer">
      <span>Powered by</span>
      {logoFailed ? (
        <span className="igt-footer__text">MyTryonAI</span>
      ) : (
        <img className="igt-footer__logo" src="/mytryonai-logo.png" alt="MyTryonAI" onError={() => setLogoFailed(true)} />
      )}
    </footer>
  );
}

function StoreInfo({ address, mapsUrl }: { address: string | null | undefined; mapsUrl: string | null | undefined }) {
  if (!address && !mapsUrl) return null;
  return (
    <div className="igt-store">
      {address && (
        <p className="igt-store__address">
          <span className="igt-store__pin" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M12 22s7-7.16 7-12.5A7 7 0 0 0 5 9.5C5 14.84 12 22 12 22Z" />
              <circle cx="12" cy="9.5" r="2.5" />
            </svg>
          </span>
          {address}
        </p>
      )}
      {mapsUrl && (
        <a className="igt-btn igt-btn--primary" href={mapsUrl} target="_blank" rel="noopener noreferrer">
          Get directions
        </a>
      )}
    </div>
  );
}

function Tick() {
  return (
    <span className="igt-tick" aria-hidden="true">
      <svg viewBox="0 0 48 48">
        <circle cx="24" cy="24" r="22" />
        <path d="M14 24.5l7 7 13-14" />
      </svg>
    </span>
  );
}

function Spinner({ small = false }: { small?: boolean }) {
  return <span className={`igt-spinner${small ? " igt-spinner--small" : ""}`} aria-hidden="true" />;
}

function StepNumber({ n, done = false }: { n: number; done?: boolean }) {
  return (
    <span className={`igt-step__num${done ? " igt-step__num--done" : ""}`} aria-hidden="true">
      {done ? (
        <svg viewBox="0 0 16 16">
          <path d="M3.5 8.5l3 3 6-7" />
        </svg>
      ) : (
        n
      )}
    </span>
  );
}

function CameraIcon() {
  return (
    <svg className="igt-btn__icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

function PictureIcon() {
  return (
    <svg className="igt-btn__icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <circle cx="9" cy="10" r="2" />
      <path d="M21 16l-5-5-8 9" />
    </svg>
  );
}

/** Product card picture: the shop's own photo first, else the AI model image, else nothing.
 *  A picture that fails to load falls through to the next one. */
function ProductThumb({ pieceImageUrl, modelImageUrl }: { pieceImageUrl: string | null; modelImageUrl: string | null }) {
  const [failed, setFailed] = useState<string[]>([]);
  const src = [pieceImageUrl, modelImageUrl].find((url): url is string => !!url && !failed.includes(url));
  if (!src) return null;
  return (
    <img
      className="igt-product__thumb"
      src={src}
      alt="The piece"
      onError={() => setFailed((list) => [...list, src])}
    />
  );
}

/** The camera as a bottom sheet over the page. Page scrolling is locked while it is open;
 *  closing it unmounts IgCamera, which stops the camera. */
function CameraSheet({
  title,
  pieceType,
  onClose,
  onUsePhoto
}: {
  title: string;
  pieceType: string | null;
  onClose: () => void;
  onUsePhoto: (photo: Blob, mirrored: boolean) => void;
}) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const previousHtml = html.style.overflow;
    const previousBody = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => {
      html.style.overflow = previousHtml;
      body.style.overflow = previousBody;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <div className="igt-sheet-backdrop" onClick={onClose} aria-hidden="true" />
      <div className="igt-sheet" role="dialog" aria-modal="true" aria-labelledby="igt-sheet-title">
        <span className="igt-sheet__handle" aria-hidden="true" />
        <div className="igt-sheet__bar">
          <h2 id="igt-sheet-title" className="igt-sheet__title">
            {title}
          </h2>
          <button ref={closeRef} type="button" className="igt-sheet__close" onClick={onClose} aria-label="Close camera">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <IgCamera pieceType={pieceType} onUsePhoto={onUsePhoto} />
      </div>
    </>
  );
}

// ---------------------------------------------------------------- the page

export function InstagramTryOnPage() {
  const { code = "" } = useParams();
  useScopedFonts();

  const [session, setSession] = useState<IgSession | null>(null);
  const [view, setView] = useState<View>({ kind: "loading" });

  const [city, setCityChoice] = useState<string | null>(null); // the selected pill
  const [outside, setOutside] = useState<Outside | null>(null); // set when "Other" was chosen
  const [cityBusy, setCityBusy] = useState<string | null>(null);
  const [cityError, setCityError] = useState<string | null>(null);
  const [prepTimedOut, setPrepTimedOut] = useState(false);

  const [selfie, setSelfie] = useState<Blob | null>(null); // memory only
  const [selfieMirrored, setSelfieMirrored] = useState(false);
  const [selfieUrl, setSelfieUrl] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [galleryBusy, setGalleryBusy] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);

  const [phone, setPhone] = useState("");
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [consent, setConsent] = useState(false);
  const [consentError, setConsentError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const shopName = session?.shop_name?.trim() || "this shop";
  const handWindow = cameraWindowFor(session?.piece_type ?? null) === "hand";
  const photoTitle = handWindow ? "Take a photo of your hand" : "Take a selfie";
  const cityAllowed = !!session && isAllowedCity(city, session.allowed_cities);

  const load = useCallback(async () => {
    setView({ kind: "loading" });
    setPrepTimedOut(false);
    try {
      const data = await getSession(code);
      const initial = cityStateFor(data);
      setSession(data);
      setCityChoice(initial.city);
      setOutside(initial.outside);
      setView(viewFor(data));
    } catch (err) {
      setView(loadErrorView(err));
    }
  }, [code]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const previous = document.title;
    document.title = session?.shop_name ? `Try it on · ${session.shop_name}` : "Try it on";
    return () => {
      document.title = previous;
    };
  }, [session?.shop_name]);

  // Never keep the photo once the page is past the form (sent, waiting, error...).
  useEffect(() => {
    if (view.kind !== "form") {
      setSelfie(null);
      setSheetOpen(false);
    }
  }, [view.kind]);

  // Thumbnail URL of the chosen photo (memory only), revoked when it changes.
  useEffect(() => {
    if (!selfie) {
      setSelfieUrl(null);
      return undefined;
    }
    const url = URL.createObjectURL(selfie);
    setSelfieUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selfie]);

  // The piece is still being prepared -> re-check every 5 s, for up to 2 minutes.
  const preparing = view.kind === "form" && session?.post_status === "preparing" && !prepTimedOut;
  useEffect(() => {
    if (!preparing) return undefined;
    let stopped = false;
    let timer: number | undefined;
    const startedAt = Date.now();
    const tick = async () => {
      if (stopped) return;
      if (Date.now() - startedAt >= PREPARING_GIVE_UP_MS) {
        setPrepTimedOut(true);
        return;
      }
      try {
        const data = await getSession(code);
        if (stopped) return;
        setSession(data);
        if (data.post_status !== "preparing") return;
      } catch {
        // keep trying until the time limit
      }
      if (!stopped) timer = window.setTimeout(tick, POLL_MS);
    };
    timer = window.setTimeout(tick, POLL_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [preparing, code]);

  // WAITING: poll the status every 5 s (never faster); give up after 3 minutes.
  useEffect(() => {
    if (view.kind !== "waiting") return undefined;
    let stopped = false;
    let timer: number | undefined;
    const startedAt = Date.now();
    const tick = async () => {
      if (stopped) return;
      try {
        const result = await getStatus(code);
        if (stopped) return;
        if (result.status === "sent") {
          setView({ kind: "success" });
          return;
        }
        if (result.status === "failed") {
          setView({ kind: "failed", message: failureMessage(result.error) });
          return;
        }
      } catch {
        // a missed poll (network, rate limit) is fine: try again next time
      }
      if (stopped) return;
      if (Date.now() - startedAt >= STATUS_GIVE_UP_MS) {
        setView({ kind: "slow" });
        return;
      }
      timer = window.setTimeout(tick, POLL_MS);
    };
    timer = window.setTimeout(tick, POLL_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [view.kind, code]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [view.kind]);

  async function chooseCity(choice: string) {
    if (cityBusy || view.kind !== "form") return;
    setCityBusy(choice);
    setCityError(null);
    try {
      const result = await setCity(code, choice);
      setCityChoice(choice);
      if (result.allowed) {
        setSession((current) => (current ? { ...current, city: choice } : current));
        setOutside(null);
      } else {
        setOutside({
          address: result.store_address ?? session?.store_address ?? null,
          mapsUrl: result.store_maps_url ?? session?.store_maps_url ?? null
        });
      }
    } catch (err) {
      const errCode = err instanceof IgTryonError ? err.code : null;
      if (errCode === "not_found" || errCode === "expired") setView(loadErrorView(err));
      else if (errCode === "already_sent") setView({ kind: "already_sent" });
      else if (errCode === "already_generating") setView({ kind: "waiting" });
      else setCityError(errorMessage(err));
    } finally {
      setCityBusy(null);
    }
  }

  function acceptPhoto(photo: Blob, mirrored: boolean) {
    setSelfie(photo);
    setSelfieMirrored(mirrored);
    setCameraError(null);
    setSubmitError(null);
    setSheetOpen(false);
  }

  const closeSheet = useCallback(() => setSheetOpen(false), []);

  function openSheet() {
    setCameraError(null);
    setSheetOpen(true);
  }

  async function onGalleryFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ""; // the same file can be picked again
    if (!file) return;
    setGalleryBusy(true);
    setCameraError(null);
    try {
      acceptPhoto(await prepareGalleryPhoto(file), false);
    } catch {
      setCameraError("Please use a JPG or PNG photo.");
    } finally {
      setGalleryBusy(false);
    }
  }

  // "Send to my WhatsApp": check the number and the consent box, then submit straight away.
  async function send() {
    if (!selfie || !cityAllowed || submitting) return;
    setPhoneTouched(true);
    setSubmitError(null);
    setConsentError(!consent);
    if (!isValidIndianMobile(phone) || !consent) return;
    setSubmitting(true);
    try {
      await submitTryOn(code, { selfie, phoneDigits: phone, consentText: consentText(shopName) });
      setSelfie(null);
      setView({ kind: "waiting" });
    } catch (err) {
      const errCode = err instanceof IgTryonError ? err.code : null;
      switch (errCode) {
        case "already_sent":
          setView({ kind: "already_sent" });
          break;
        case "already_generating":
          setView({ kind: "waiting" });
          break;
        case "selfie_too_large":
        case "selfie_type":
        case "selfie_unreadable":
        case "selfie_required":
          setSelfie(null);
          setCameraError(errorMessage(err));
          break;
        case "city_required":
        case "outside_city":
        case "preparing":
          void load();
          break;
        case "piece_unavailable":
          setView({ kind: "failed", message: failureMessage(errCode) });
          break;
        case "not_found":
        case "expired":
          setView(loadErrorView(err));
          break;
        case "unavailable":
          setView({ kind: "message", title: errorMessage(err), store: true });
          break;
        case "already_used":
          setView({ kind: "message", title: errorMessage(err) });
          break;
        default:
          setSubmitError(errorMessage(err)); // includes the backend's daily-limit text
      }
    } finally {
      setSubmitting(false);
    }
  }

  const phoneInvalid = phoneTouched && !isValidIndianMobile(phone);
  const sendBlocked = !cityAllowed || !selfie;
  const voucher = session?.voucher_text?.trim() || null;
  const mapsUrl = session?.store_maps_url || null;

  // ---------------------------------------------------------------- sections

  function citySection(s: IgSession) {
    const locked = view.kind !== "form" || submitting;
    return (
      <section className="igt-city" aria-labelledby="igt-city-label">
        <p id="igt-city-label" className="igt-city__label">
          Your city
        </p>
        <div className="igt-pills">
          {[...s.allowed_cities, OTHER_CITY].map((name) => (
            <button
              key={name}
              type="button"
              className={`igt-pill${(cityBusy ?? city) === name ? " igt-pill--selected" : ""}`}
              onClick={() => void chooseCity(name)}
              disabled={!!cityBusy || locked}
              aria-pressed={city === name}
            >
              {name}
            </button>
          ))}
        </div>
        {cityError && <p className="igt-error">{cityError}</p>}
        {view.kind === "form" && outside && (
          <div className="igt-card igt-card--center igt-outside">
            <h2 className="igt-h igt-h--small">Thank you! Visit us whenever you're in town.</h2>
            <span className="igt-bar igt-bar--center" aria-hidden="true" />
            <StoreInfo address={outside.address} mapsUrl={outside.mapsUrl} />
          </div>
        )}
      </section>
    );
  }

  function productCard(s: IgSession) {
    return (
      <section className="igt-card igt-product">
        <ProductThumb pieceImageUrl={s.piece_image_url ?? null} modelImageUrl={s.model_image_url ?? null} />
        <div>
          <h1 className="igt-product__title">See this piece on you</h1>
          {voucher && <p className="igt-product__voucher">Try on to get {voucher}</p>}
        </div>
      </section>
    );
  }

  function photoCard() {
    return (
      <section className="igt-card igt-step" aria-labelledby="igt-photo-head">
        <h2 id="igt-photo-head" className="igt-step__head">
          <StepNumber n={1} done={!!selfie} />
          Your photo
        </h2>
        <p className="igt-step__text">
          {handWindow ? "Hand flat, fingers apart." : "Face straight, neck visible."} Your photo is used only for this
          try-on and deleted right after.
        </p>
        {cameraError && <p className="igt-error">{cameraError}</p>}
        {selfie && selfieUrl ? (
          <div className="igt-photo">
            <img
              className={`igt-photo__thumb${selfieMirrored ? " igt-cam__media--mirror" : ""}`}
              src={selfieUrl}
              alt="Your photo"
            />
            <div>
              <p className="igt-photo__ready">Photo ready</p>
              <button type="button" className="igt-link" onClick={openSheet} disabled={submitting}>
                Retake
              </button>
            </div>
          </div>
        ) : (
          <div className="igt-actions">
            <button type="button" className="igt-btn igt-btn--gold" onClick={openSheet} disabled={galleryBusy}>
              <CameraIcon />
              {photoTitle}
            </button>
            <button
              type="button"
              className="igt-btn igt-btn--secondary igt-btn--outline"
              onClick={() => galleryRef.current?.click()}
              disabled={galleryBusy}
            >
              {galleryBusy ? (
                "Preparing your photo…"
              ) : (
                <>
                  <PictureIcon />
                  Choose from gallery
                </>
              )}
            </button>
          </div>
        )}
        {/* No "capture" attribute: that would force the camera and hide the photo library. */}
        <input ref={galleryRef} className="igt-hidden" type="file" accept="image/*" onChange={onGalleryFile} />
      </section>
    );
  }

  function numberCard() {
    return (
      <section className="igt-card igt-step" aria-labelledby="igt-number-head">
        <h2 id="igt-number-head" className="igt-step__head">
          <StepNumber n={2} />
          Send it to your WhatsApp
        </h2>
        <div>
          <label className="igt-field-label" htmlFor="igt-phone">
            Your WhatsApp number
          </label>
          <div className={`igt-phone${phoneInvalid ? " igt-phone--invalid" : ""}`}>
            <span className="igt-phone__prefix">+91</span>
            <input
              id="igt-phone"
              className="igt-phone__input"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              placeholder="98765 43210"
              value={phone}
              onChange={(event) => setPhone(cleanPhoneInput(event.target.value))}
              onBlur={() => phone && setPhoneTouched(true)}
              aria-invalid={phoneInvalid}
              disabled={submitting}
            />
          </div>
          {phoneInvalid && <p className="igt-inline-error">Please enter a 10-digit mobile number starting with 6–9.</p>}
        </div>

        <div className="igt-consent">
          <label className="igt-check">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => {
                setConsent(event.target.checked);
                if (event.target.checked) setConsentError(false);
              }}
              disabled={submitting}
            />
            <span className="igt-check__box" aria-hidden="true">
              <svg viewBox="0 0 16 16">
                <path d="M3.5 8.5l3 3 6-7" />
              </svg>
            </span>
            <span className="igt-check__text">{consentText(shopName)}</span>
          </label>
          <a className="igt-privacy" href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">
            Privacy policy
          </a>
          {consentError && <p className="igt-inline-error">Please tick the box to continue.</p>}
        </div>

        {submitError && (
          <p className="igt-error" role="alert">
            {submitError}
          </p>
        )}
        <button
          type="button"
          className={`igt-btn igt-btn--primary igt-send${sendBlocked ? " igt-send--blocked" : ""}`}
          onClick={() => void send()}
          disabled={sendBlocked || submitting}
        >
          {submitting ? "Sending…" : "Send to my WhatsApp"}
        </button>
        {sendBlocked && <p className="igt-hint">{cityAllowed ? "Add your photo first" : "Choose your city first"}</p>}
      </section>
    );
  }

  /** What goes under the product card while the form is open. */
  function formBody(s: IgSession) {
    if (outside) return null; // "Other": only the visit-the-store message (under the pills)
    if (s.post_status === "failed") {
      return (
        <section className="igt-card igt-card--center">
          <h2 className="igt-h igt-h--small">This piece isn't available for try-on right now.</h2>
          <span className="igt-bar igt-bar--center" aria-hidden="true" />
        </section>
      );
    }
    if (s.post_status === "preparing") {
      return (
        <section className="igt-card igt-card--center">
          {prepTimedOut ? (
            <>
              <h2 className="igt-h igt-h--small">This is taking longer than usual.</h2>
              <span className="igt-bar igt-bar--center" aria-hidden="true" />
              <p className="igt-text">Please check again in a few minutes.</p>
              <button type="button" className="igt-btn igt-btn--primary" onClick={() => void load()}>
                Check again
              </button>
            </>
          ) : (
            <>
              <Spinner />
              <h2 className="igt-h igt-h--small">Getting this piece ready…</h2>
              <p className="igt-text">This page will update by itself.</p>
            </>
          )}
        </section>
      );
    }
    return (
      <>
        {photoCard()}
        {numberCard()}
      </>
    );
  }

  /** Replaces cards 1 and 2 once the try-on was sent (or is being made, or failed). */
  function statusCard() {
    switch (view.kind) {
      case "waiting":
        return (
          <section className="igt-card igt-card--center igt-status" aria-live="polite">
            <Spinner small />
            <h2 className="igt-h igt-h--small">Creating your look…</h2>
            <p className="igt-text">About 30 seconds. You can close this page.</p>
          </section>
        );
      case "slow":
        return (
          <section className="igt-card igt-card--center igt-status">
            <h2 className="igt-h igt-h--small">This is taking longer than usual.</h2>
            <p className="igt-text">Please check WhatsApp in a few minutes — your look will arrive there.</p>
            <button type="button" className="igt-btn igt-btn--secondary" onClick={() => setView({ kind: "waiting" })}>
              Check again
            </button>
          </section>
        );
      case "success":
      case "already_sent":
        return (
          <section className="igt-card igt-card--center igt-status" aria-live="polite">
            <Tick />
            <h2 className="igt-h igt-h--small">
              {view.kind === "success" ? "Sent to your WhatsApp" : "Your try-on was already sent to your WhatsApp"}
            </h2>
            <p className="igt-text">Open WhatsApp to see your look.</p>
            {voucher && <p className="igt-status__voucher">Show the voucher at the store to get {voucher}.</p>}
            {mapsUrl && (
              <a className="igt-btn igt-btn--primary" href={mapsUrl} target="_blank" rel="noopener noreferrer">
                Get directions
              </a>
            )}
          </section>
        );
      case "failed":
        return (
          <section className="igt-card igt-card--center igt-status">
            <h2 className="igt-h igt-h--small">{view.message}</h2>
            <span className="igt-bar igt-bar--center" aria-hidden="true" />
            <StoreInfo address={session?.store_address} mapsUrl={session?.store_maps_url} />
          </section>
        );
      default:
        return null;
    }
  }

  return (
    <div className="igt">
      <Header session={session} />
      <main className="igt-main">
        {view.kind === "loading" && (
          <div className="igt-center">
            <Spinner />
          </div>
        )}

        {view.kind === "message" && (
          <section className="igt-card igt-card--center">
            <h1 className="igt-h igt-h--small">{view.title}</h1>
            <span className="igt-bar igt-bar--center" aria-hidden="true" />
            {view.text && <p className="igt-text">{view.text}</p>}
            {view.store && <StoreInfo address={session?.store_address} mapsUrl={session?.store_maps_url} />}
            {view.retry && (
              <button type="button" className="igt-btn igt-btn--primary" onClick={() => void load()}>
                Try again
              </button>
            )}
          </section>
        )}

        {session && view.kind !== "loading" && view.kind !== "message" && (
          <>
            {citySection(session)}
            {productCard(session)}
            {view.kind === "form" ? formBody(session) : statusCard()}
          </>
        )}
      </main>
      <Footer />
      {sheetOpen && view.kind === "form" && session && (
        <CameraSheet title={photoTitle} pieceType={session.piece_type} onClose={closeSheet} onUsePhoto={acceptPhoto} />
      )}
    </div>
  );
}
