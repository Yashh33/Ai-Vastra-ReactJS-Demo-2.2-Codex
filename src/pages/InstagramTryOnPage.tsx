// Public Instagram try-on page: /t/:code (link sent in an Instagram DM).
// No login, no Supabase: only the backend's /ig-tryon/* endpoints (see lib/igTryon.ts).
// One screen at a time: city -> preview -> selfie -> WhatsApp number -> waiting -> sent.
// The selfie lives only in this component's memory until it is submitted, then it is dropped.
// Styles and fonts are scoped to this page (.igt root, fonts added on mount, removed on unmount).

import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";

import { IgCamera } from "../components/igTryon/IgCamera";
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
  maskPhone,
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

type View =
  | { kind: "loading" }
  | { kind: "message"; title: string; text?: string; retry?: boolean; store?: boolean }
  | { kind: "already_sent" }
  | { kind: "city" }
  | { kind: "outside"; address: string | null; mapsUrl: string | null }
  | { kind: "preview" }
  | { kind: "camera" }
  | { kind: "number" }
  | { kind: "waiting" }
  | { kind: "slow" }
  | { kind: "success" }
  | { kind: "failed"; message: string };

function viewFor(session: IgSession): View {
  if (session.tryon_sent || session.status === "sent") return { kind: "already_sent" };
  if (session.status === "generating") return { kind: "waiting" };
  if (session.status === "failed" && session.error && POST_SUBMIT_FAILURES.has(session.error)) {
    return { kind: "failed", message: failureMessage(session.error) };
  }
  if (isAllowedCity(session.city, session.allowed_cities)) return { kind: "preview" };
  if (session.status === "outside_city") {
    return { kind: "outside", address: session.store_address, mapsUrl: session.store_maps_url };
  }
  return { kind: "city" };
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

function Heading({ label, children, step }: { label?: string; children: React.ReactNode; step?: number }) {
  return (
    <div className="igt-heading">
      {step ? (
        <div className="igt-steps">
          <span className="igt-label">STEP {step} OF 4</span>
          <span className="igt-dots" aria-hidden="true">
            {[1, 2, 3, 4].map((n) => (
              <span key={n} className={`igt-dot${n === step ? " igt-dot--active" : ""}`} />
            ))}
          </span>
        </div>
      ) : (
        label && <span className="igt-label">{label}</span>
      )}
      <h1 className="igt-h">{children}</h1>
      <span className="igt-bar" aria-hidden="true" />
    </div>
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

function Spinner() {
  return <span className="igt-spinner" aria-hidden="true" />;
}

// ---------------------------------------------------------------- the page

export function InstagramTryOnPage() {
  const { code = "" } = useParams();
  useScopedFonts();

  const [session, setSession] = useState<IgSession | null>(null);
  const [view, setView] = useState<View>({ kind: "loading" });

  const [cityBusy, setCityBusy] = useState<string | null>(null);
  const [cityError, setCityError] = useState<string | null>(null);
  const [prepTimedOut, setPrepTimedOut] = useState(false);

  const [selfie, setSelfie] = useState<Blob | null>(null); // memory only
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [phone, setPhone] = useState("");
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [consent, setConsent] = useState(false);
  const [consentError, setConsentError] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const shopName = session?.shop_name?.trim() || "this shop";

  const load = useCallback(async () => {
    setView({ kind: "loading" });
    setPrepTimedOut(false);
    try {
      const data = await getSession(code);
      setSession(data);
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

  // Never keep the selfie once the flow is past the number step.
  useEffect(() => {
    if (view.kind !== "camera" && view.kind !== "number") setSelfie(null);
  }, [view.kind]);

  // PREVIEW: the piece is still being prepared -> re-check every 5 s, for up to 2 minutes.
  const preparing = view.kind === "preview" && session?.post_status === "preparing" && !prepTimedOut;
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

  async function chooseCity(city: string) {
    if (cityBusy) return;
    setCityBusy(city);
    setCityError(null);
    try {
      const result = await setCity(code, city);
      if (result.allowed) {
        setSession((current) => (current ? { ...current, city } : current));
        setView({ kind: "preview" });
      } else {
        setView({
          kind: "outside",
          address: result.store_address ?? session?.store_address ?? null,
          mapsUrl: result.store_maps_url ?? session?.store_maps_url ?? null
        });
      }
    } catch (err) {
      const code = err instanceof IgTryonError ? err.code : null;
      if (code === "not_found" || code === "expired") setView(loadErrorView(err));
      else if (code === "already_sent") setView({ kind: "already_sent" });
      else if (code === "already_generating") setView({ kind: "waiting" });
      else setCityError(errorMessage(err));
    } finally {
      setCityBusy(null);
    }
  }

  function handlePhoto(photo: Blob) {
    setSelfie(photo);
    setCameraError(null);
    setSubmitError(null);
    setConfirming(false);
    setView({ kind: "number" });
  }

  function askToConfirm() {
    setPhoneTouched(true);
    setSubmitError(null);
    const phoneOk = isValidIndianMobile(phone);
    setConsentError(!consent);
    if (phoneOk && consent) setConfirming(true);
  }

  async function send() {
    if (!selfie || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await submitTryOn(code, { selfie, phoneDigits: phone, consentText: consentText(shopName) });
      setSelfie(null);
      setView({ kind: "waiting" });
    } catch (err) {
      const errCode = err instanceof IgTryonError ? err.code : null;
      setConfirming(false);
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
          setView({ kind: "camera" });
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
          setSubmitError(errorMessage(err));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const phoneInvalid = phoneTouched && !isValidIndianMobile(phone);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [view.kind]);

  return (
    <div className={`igt${view.kind === "camera" ? " igt--dark" : ""}`}>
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

        {view.kind === "already_sent" && (
          <section className="igt-card igt-card--center">
            <Tick />
            <h1 className="igt-h igt-h--small">
              Your try-on was already sent to your WhatsApp <span className="igt-gold">✓</span>
            </h1>
            <span className="igt-bar igt-bar--center" aria-hidden="true" />
            <StoreInfo address={session?.store_address} mapsUrl={session?.store_maps_url} />
          </section>
        )}

        {view.kind === "city" && session && (
          <section>
            <Heading step={1}>Where are you located?</Heading>
            <div className="igt-pills">
              {[...session.allowed_cities, "Other"].map((city) => (
                <button
                  key={city}
                  type="button"
                  className={`igt-pill${cityBusy === city ? " igt-pill--selected" : ""}`}
                  onClick={() => void chooseCity(city)}
                  disabled={!!cityBusy}
                >
                  {city}
                </button>
              ))}
            </div>
            {cityError && <p className="igt-error">{cityError}</p>}
          </section>
        )}

        {view.kind === "outside" && (
          <section className="igt-card igt-card--center">
            <h1 className="igt-h igt-h--small">Thank you! Visit us whenever you're in town.</h1>
            <span className="igt-bar igt-bar--center" aria-hidden="true" />
            <StoreInfo address={view.address} mapsUrl={view.mapsUrl} />
            <button type="button" className="igt-link" onClick={() => setView({ kind: "city" })}>
              Choose a different city
            </button>
          </section>
        )}

        {view.kind === "preview" && session && (
          <section>
            {session.post_status === "failed" ? (
              <div className="igt-card igt-card--center">
                <h1 className="igt-h igt-h--small">This piece isn't available for try-on right now.</h1>
                <span className="igt-bar igt-bar--center" aria-hidden="true" />
              </div>
            ) : session.post_status === "preparing" ? (
              <div className="igt-card igt-card--center">
                {prepTimedOut ? (
                  <>
                    <h1 className="igt-h igt-h--small">This is taking longer than usual.</h1>
                    <span className="igt-bar igt-bar--center" aria-hidden="true" />
                    <p className="igt-text">Please check again in a few minutes.</p>
                    <button type="button" className="igt-btn igt-btn--primary" onClick={() => void load()}>
                      Check again
                    </button>
                  </>
                ) : (
                  <>
                    <Spinner />
                    <h1 className="igt-h igt-h--small">Getting this piece ready…</h1>
                    <p className="igt-text">This page will update by itself.</p>
                  </>
                )}
              </div>
            ) : (
              <>
                <Heading step={2}>See it on you before you buy.</Heading>
                <figure className="igt-card igt-preview">
                  {session.model_image_url ? (
                    <img className="igt-preview__img" src={session.model_image_url} alt="AI preview of the piece" />
                  ) : (
                    <div className="igt-preview__img igt-preview__img--empty" />
                  )}
                  <figcaption className="igt-preview__caption">
                    AI preview — the real piece may look slightly different
                  </figcaption>
                </figure>
                {session.voucher_text && (
                  <p className="igt-voucher">
                    <span className="igt-voucher__mark" aria-hidden="true" />
                    Try it on to get: <strong>{session.voucher_text}</strong>
                  </p>
                )}
                <button type="button" className="igt-btn igt-btn--primary" onClick={() => setView({ kind: "camera" })}>
                  Try it on yourself
                </button>
              </>
            )}
          </section>
        )}

        {view.kind === "camera" && session && (
          <section>
            <Heading step={3}>Take a selfie</Heading>
            {cameraError && <p className="igt-error igt-error--on-dark">{cameraError}</p>}
            <IgCamera pieceType={session.piece_type} onUsePhoto={handlePhoto} />
          </section>
        )}

        {view.kind === "number" && session && (
          <section>
            <Heading step={4}>Where should we send it?</Heading>
            <div className="igt-card">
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
                  onChange={(event) => {
                    setPhone(cleanPhoneInput(event.target.value));
                    setConfirming(false);
                  }}
                  onBlur={() => phone && setPhoneTouched(true)}
                  aria-invalid={phoneInvalid}
                  disabled={submitting}
                />
              </div>
              {phoneInvalid && <p className="igt-inline-error">Please enter a 10-digit mobile number starting with 6–9.</p>}

              <div className="igt-consent">
                <label className="igt-check">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(event) => {
                      setConsent(event.target.checked);
                      if (event.target.checked) setConsentError(false);
                      setConfirming(false);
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
            </div>

            {submitError && <p className="igt-error">{submitError}</p>}

            {confirming ? (
              <div className="igt-confirm">
                <p className="igt-confirm__text">
                  We'll send it to <strong>{maskPhone(phone)}</strong> — correct?
                </p>
                <div className="igt-actions">
                  <button type="button" className="igt-btn igt-btn--primary" onClick={() => void send()} disabled={submitting}>
                    {submitting ? "Sending…" : "Yes, send"}
                  </button>
                  <button
                    type="button"
                    className="igt-btn igt-btn--secondary"
                    onClick={() => setConfirming(false)}
                    disabled={submitting}
                  >
                    Edit
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="igt-btn igt-btn--primary" onClick={askToConfirm}>
                Send to my WhatsApp
              </button>
            )}
            <button
              type="button"
              className="igt-link"
              onClick={() => setView({ kind: "camera" })}
              disabled={submitting}
            >
              Change photo
            </button>
          </section>
        )}

        {view.kind === "waiting" && (
          <section className="igt-card igt-card--center">
            <Spinner />
            <h1 className="igt-h igt-h--small">Creating your look…</h1>
            <p className="igt-text">This takes about 30 seconds. We'll send it to your WhatsApp.</p>
          </section>
        )}

        {view.kind === "slow" && (
          <section className="igt-card igt-card--center">
            <h1 className="igt-h igt-h--small">This is taking longer than usual.</h1>
            <span className="igt-bar igt-bar--center" aria-hidden="true" />
            <p className="igt-text">Please check WhatsApp in a few minutes — your look will arrive there.</p>
            <button type="button" className="igt-btn igt-btn--secondary" onClick={() => setView({ kind: "waiting" })}>
              Check again
            </button>
          </section>
        )}

        {view.kind === "success" && (
          <section className="igt-card igt-card--center">
            <Tick />
            <h1 className="igt-h igt-h--small">
              Sent to your WhatsApp <span className="igt-gold">✓</span>
            </h1>
            <span className="igt-bar igt-bar--center" aria-hidden="true" />
            <p className="igt-text">Open WhatsApp to see your look.</p>
            <StoreInfo address={session?.store_address} mapsUrl={session?.store_maps_url} />
          </section>
        )}

        {view.kind === "failed" && (
          <section className="igt-card igt-card--center">
            <h1 className="igt-h igt-h--small">{view.message}</h1>
            <span className="igt-bar igt-bar--center" aria-hidden="true" />
            <StoreInfo address={session?.store_address} mapsUrl={session?.store_maps_url} />
          </section>
        )}
      </main>
      <Footer />
    </div>
  );
}
