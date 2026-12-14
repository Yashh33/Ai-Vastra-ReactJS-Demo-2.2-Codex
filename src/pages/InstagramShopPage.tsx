// The shop's "Instagram" tab (/instagram): connect the shop's Instagram, see its posts, set a post
// up for try-on (piece photo + offer), and see the leads. Only for shops whose Instagram switch is
// on (me.ig_enabled). Backend: /shop/instagram/* (see lib/igShop.ts).
// After the Instagram login the backend sends the browser back to /instagram?connected=1 or
// /instagram?connect_error=<reason>.

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";

import { useAuth } from "../lib/auth";
import { normalizeToJpeg } from "../lib/compressImage";
import {
  IG_LEADS_KEY,
  IG_POSTS_KEY,
  IG_STATUS_KEY,
  OFFER_MAX_CHARS,
  VALID_DAY_CHOICES,
  connectErrorMessage,
  formatPhone,
  formatWhen,
  getConnectUrl,
  igErrorMessage,
  phoneDigits,
  plural,
  readLastOffer,
  refreshPosts,
  rememberLastOffer,
  setupPost,
  useIgConnection,
  useIgLeads,
  useIgPosts,
  type IgLead,
  type IgPost
} from "../lib/igShop";
import { shopModules, useMe } from "../lib/queries";
import "./InstagramShopPage.css";

const TOAST_MS = 3500;
const NOTICE_MS = 6000;

// ---------------------------------------------------------------- icons

function RefreshIcon() {
  return (
    <svg className="igs-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20 11a8 8 0 0 0-14.6-4.5M4 4v4h4" />
      <path d="M4 13a8 8 0 0 0 14.6 4.5M20 20v-4h-4" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg className="igs-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" />
      <path d="M13.5 6.5l4 4" />
    </svg>
  );
}

function CameraIcon() {
  return (
    <svg className="igs-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

function PictureIcon() {
  return (
    <svg className="igs-icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <circle cx="9" cy="10" r="2" />
      <path d="M21 16l-5-5-8 9" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg className="igs-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

// ---------------------------------------------------------------- small pieces

function Spinner({ small = false }: { small?: boolean }) {
  return <span className={`spinner${small ? " spinner-small" : ""}`} aria-hidden="true" />;
}

/** The post's picture as on Instagram; opens the post in a new tab when there is a link. */
function PostPicture({ post, className }: { post: Pick<IgPost, "display_url" | "permalink">; className: string }) {
  const [failed, setFailed] = useState(false);
  const picture =
    post.display_url && !failed ? (
      <img className={className} src={post.display_url} alt="" loading="lazy" onError={() => setFailed(true)} />
    ) : (
      <span className={`${className} igs-picture--empty`} aria-hidden="true" />
    );
  if (!post.permalink) return picture;
  return (
    <a className="igs-picture-link" href={post.permalink} target="_blank" rel="noopener noreferrer" aria-label="Open this post on Instagram">
      {picture}
    </a>
  );
}

/** Which Instagram account is connected: its picture (or the username's first letter) and @username. */
function AccountCard({ username, pictureUrl }: { username: string; pictureUrl?: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <div className="igs-card igs-account">
      {pictureUrl && pictureUrl !== failedUrl ? (
        <img className="igs-account__picture" src={pictureUrl} alt="" onError={() => setFailedUrl(pictureUrl)} />
      ) : (
        <span className="igs-account__picture igs-account__picture--letter" aria-hidden="true">
          {(username.match(/[a-z0-9]/i)?.[0] ?? username.charAt(0)).toUpperCase()}
        </span>
      )}
      <div className="igs-account__text">
        <p className="igs-muted">Connected as</p>
        <p className="igs-account__name">@{username}</p>
      </div>
    </div>
  );
}

function PostCard({ post, onSetup }: { post: IgPost; onSetup: (post: IgPost) => void }) {
  const live = post.status === "live";
  const when = formatWhen(post.posted_at);
  return (
    <li className="igs-card igs-post">
      <PostPicture post={post} className="igs-post__picture" />
      <div className="igs-post__body">
        <div className="igs-post__top">
          <span className="igs-muted">{[when, post.media_type].filter(Boolean).join(" · ")}</span>
          <span className={`igs-badge ${live ? "igs-badge--live" : "igs-badge--off"}`}>{live ? "Live" : "Try-on off"}</span>
        </div>
        {live ? (
          <div className="igs-post__bottom">
            {post.piece_photo_url ? (
              <img className="igs-post__piece" src={post.piece_photo_url} alt="Piece photo" loading="lazy" />
            ) : (
              <span className="igs-post__piece igs-picture--empty" aria-hidden="true" />
            )}
            <div className="igs-post__offer">
              <p className="igs-offer">
                {post.offer_text || "No offer"} · {plural(post.valid_days, "day", "days")}
              </p>
              <p className="igs-muted">
                {plural(post.tryons_sent_count, "try-on", "try-ons")} · {plural(post.leads_count, "lead", "leads")}
              </p>
            </div>
            <button type="button" className="igs-icon-btn" onClick={() => onSetup(post)} aria-label="Edit this post">
              <PencilIcon />
            </button>
          </div>
        ) : (
          <div className="igs-post__bottom">
            <p className="igs-post__todo">Add piece photo to go live</p>
            <button type="button" className="igs-btn igs-btn--navy igs-btn--small" onClick={() => onSetup(post)}>
              Set up
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

function LeadRow({ lead }: { lead: IgLead }) {
  const digits = phoneDigits(lead.phone_number);
  const when = formatWhen(lead.created_at);
  return (
    <li className="igs-lead">
      <PostPicture
        post={{ display_url: lead.post_display_url, permalink: lead.post_permalink }}
        className="igs-lead__picture"
      />
      <div className="igs-lead__body">
        <p className="igs-lead__phone">{formatPhone(lead.phone_number) || "—"}</p>
        <p className="igs-muted">{[when, lead.city].filter(Boolean).join(" · ")}</p>
      </div>
      <div className="igs-lead__side">
        {lead.voucher_code && <span className="igs-lead__code">{lead.voucher_code}</span>}
        {digits && (
          <a className="igs-wa" href={`https://wa.me/${digits}`} target="_blank" rel="noopener noreferrer">
            WhatsApp
          </a>
        )}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------- set up sheet

function SetupSheet({
  post,
  initialOffer,
  onClose,
  onSaved
}: {
  post: IgPost;
  initialOffer: string;
  onClose: () => void;
  onSaved: (offer: string) => void;
}) {
  const { accessToken } = useAuth();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);

  const live = post.status === "live";
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [offer, setOffer] = useState(initialOffer.slice(0, OFFER_MAX_CHARS));
  const [validDays, setValidDays] = useState<number>(
    live && (VALID_DAY_CHOICES as readonly number[]).includes(post.valid_days) ? post.valid_days : 7
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Lock the page behind the sheet; Escape closes it.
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
      if (event.key === "Escape" && !saving) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  useEffect(() => {
    if (!photo) {
      setPhotoUrl(null);
      return undefined;
    }
    const url = URL.createObjectURL(photo);
    setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  async function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ""; // the same file can be picked again
    if (!file) return;
    setPreparing(true);
    setError(null);
    try {
      setPhoto(await normalizeToJpeg(file)); // HEIC and rotation handled
    } catch (err) {
      setError(igErrorMessage(err));
    } finally {
      setPreparing(false);
    }
  }

  const shownPhoto = photoUrl ?? post.piece_photo_url;
  const canSave = !!shownPhoto && !preparing && !saving;

  async function save() {
    if (!canSave || !accessToken) return;
    setSaving(true);
    setError(null);
    const offerText = offer.trim();
    try {
      await setupPost(accessToken, post.id, { photo, offerText, validDays });
      onSaved(offerText);
    } catch (err) {
      setError(igErrorMessage(err));
      setSaving(false);
    }
  }

  const when = formatWhen(post.posted_at);

  return (
    <>
      <div className="igs-sheet-backdrop" onClick={() => !saving && onClose()} aria-hidden="true" />
      <div className="igs-sheet" role="dialog" aria-modal="true" aria-labelledby="igs-sheet-title">
        <span className="igs-sheet__handle" aria-hidden="true" />
        <div className="igs-sheet__bar">
          <h2 id="igs-sheet-title" className="igs-sheet__title">
            Set up this post
          </h2>
          <button
            ref={closeRef}
            type="button"
            className="igs-sheet__close"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="igs-card igs-sheet__post">
          <PostPicture post={post} className="igs-sheet__post-picture" />
          <div>
            <p className="igs-muted">{[when, post.media_type].filter(Boolean).join(" · ")}</p>
            <p className="igs-strong">This post</p>
          </div>
        </div>

        <section className="igs-card igs-setup">
          <h3 className="igs-setup__label">1 · PHOTO OF THE PIECE · REQUIRED</h3>
          <button
            type="button"
            className={`igs-drop${shownPhoto ? " igs-drop--filled" : ""}`}
            onClick={() => galleryRef.current?.click()}
            disabled={preparing || saving}
            aria-label={shownPhoto ? "Change the piece photo" : "Choose a photo of the piece"}
          >
            {preparing ? (
              <Spinner small />
            ) : shownPhoto ? (
              <img className="igs-drop__img" src={shownPhoto} alt="" />
            ) : (
              <PictureIcon />
            )}
          </button>
          <p className="igs-setup__text">Only one piece in the photo. This is what customers will try on.</p>
          <div className="igs-row">
            <button
              type="button"
              className="igs-btn igs-btn--navy"
              onClick={() => cameraRef.current?.click()}
              disabled={preparing || saving}
            >
              <CameraIcon />
              Take photo
            </button>
            <button
              type="button"
              className="igs-btn igs-btn--outline"
              onClick={() => galleryRef.current?.click()}
              disabled={preparing || saving}
            >
              <PictureIcon />
              Gallery
            </button>
          </div>
          <input ref={cameraRef} className="igs-hidden" type="file" accept="image/*" capture="environment" onChange={onFile} />
          {/* No "capture": the phone offers the photo library. */}
          <input ref={galleryRef} className="igs-hidden" type="file" accept="image/*" onChange={onFile} />
        </section>

        <section className="igs-card igs-setup">
          <h3 className="igs-setup__label">2 · OFFER · OPTIONAL</h3>
          <div className="igs-field">
            <div className="igs-field__top">
              <label htmlFor="igs-offer" className="igs-strong">
                Offer
              </label>
              <span className="igs-muted igs-small">
                {offer.length}/{OFFER_MAX_CHARS}
              </span>
            </div>
            <input
              id="igs-offer"
              className="igs-input"
              type="text"
              value={offer}
              maxLength={OFFER_MAX_CHARS}
              placeholder="e.g. 10% off making charges"
              onChange={(event) => setOffer(event.target.value.slice(0, OFFER_MAX_CHARS))}
              disabled={saving}
            />
            <p className="igs-muted igs-small">Customers see this on WhatsApp. Leave empty for no offer.</p>
          </div>
          <div className="igs-field">
            <span className="igs-strong" id="igs-days-label">
              Valid for
            </span>
            <div className="igs-days" role="group" aria-labelledby="igs-days-label">
              {VALID_DAY_CHOICES.map((days) => (
                <button
                  key={days}
                  type="button"
                  className={`igs-day${validDays === days ? " igs-day--on" : ""}`}
                  onClick={() => setValidDays(days)}
                  aria-pressed={validDays === days}
                  disabled={saving}
                >
                  {days} days
                </button>
              ))}
            </div>
          </div>
        </section>

        {error && (
          <p className="igs-error" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="igs-btn igs-btn--gold igs-btn--big" onClick={() => void save()} disabled={!canSave}>
          {saving ? "Saving…" : live ? "Save changes" : "Save and turn try-on on"}
        </button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- the page

export function InstagramShopPage() {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data: me, isLoading: meLoading } = useMe();
  const igOn = shopModules(me).instagram;

  const connection = useIgConnection(igOn);
  const connected = !!connection.data?.connected && !connection.data.token_expired;
  const [tab, setTab] = useState<"posts" | "leads">("posts");
  const posts = useIgPosts(igOn && connected);
  const leads = useIgLeads(igOn && connected && tab === "leads");

  const [notice, setNotice] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [setupFor, setSetupFor] = useState<IgPost | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const handledParams = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    if (!accessToken) return;
    setRefreshing(true);
    setRefreshError(null);
    try {
      await refreshPosts(accessToken);
    } catch (err) {
      setRefreshError(igErrorMessage(err));
    }
    // Reload the list either way (a failed Instagram read still leaves the saved posts).
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: IG_POSTS_KEY }),
      queryClient.invalidateQueries({ queryKey: IG_LEADS_KEY })
    ]);
    setRefreshing(false);
  }, [accessToken, queryClient]);

  // Back from the Instagram login: ?connected=1 or ?connect_error=<reason>.
  useEffect(() => {
    if (!accessToken || !igOn) return;
    const ok = params.get("connected") === "1";
    const reason = params.get("connect_error");
    if (!ok && !reason) return;
    const key = params.toString();
    if (handledParams.current === key) return;
    handledParams.current = key;
    setParams({}, { replace: true });
    if (reason) {
      setConnectError(connectErrorMessage(reason));
      void queryClient.invalidateQueries({ queryKey: IG_STATUS_KEY });
      return;
    }
    setConnectError(null);
    setNotice("Instagram connected. Loading your posts…");
    void (async () => {
      await queryClient.invalidateQueries({ queryKey: IG_STATUS_KEY });
      await refresh();
    })();
  }, [accessToken, igOn, params, setParams, queryClient, refresh]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function connect() {
    if (!accessToken || connecting) return;
    setConnecting(true);
    setConnectError(null);
    try {
      const { authorize_url } = await getConnectUrl(accessToken);
      window.location.assign(authorize_url); // Instagram sends the browser back to /instagram
    } catch (err) {
      setConnectError(igErrorMessage(err));
      setConnecting(false);
    }
  }

  const allPosts = posts.data?.pages.flatMap((page) => page.posts) ?? [];
  const leadPages = leads.data?.pages ?? [];
  const allLeads = leadPages.flatMap((page) => page.leads);
  const leadStats = leadPages[0];

  function openSetup(post: IgPost) {
    setSetupFor(post);
  }

  /** Offer to prefill: the post's own when it is live, else the most recently set-up post's. */
  function initialOfferFor(post: IgPost): string {
    if (post.status === "live") return post.offer_text ?? "";
    const remembered = readLastOffer(me?.shop_id);
    if (remembered !== null) return remembered;
    return allPosts.find((item) => item.status === "live")?.offer_text ?? "";
  }

  const closeSetup = useCallback(() => setSetupFor(null), []);

  function onSaved(offer: string) {
    rememberLastOffer(me?.shop_id, offer);
    setSetupFor(null);
    setToast("Try-on is live for this post");
    void queryClient.invalidateQueries({ queryKey: IG_POSTS_KEY });
  }

  if (meLoading) {
    return (
      <main className="screen screen-centered">
        <Spinner />
      </main>
    );
  }
  if (me && !igOn) return <Navigate to="/" replace />;

  const connectErrorBox = connectError && (
    <div className="igs-card igs-alert igs-alert--error" role="alert">
      <p>{connectError}</p>
      <button type="button" className="igs-btn igs-btn--outline igs-btn--small" onClick={() => void connect()} disabled={connecting}>
        Try again
      </button>
    </div>
  );

  return (
    <main className="screen igs">
      {connection.isLoading ? (
        <div className="igs-center">
          <Spinner />
        </div>
      ) : connection.isError ? (
        <div className="igs-card igs-empty">
          <p>{igErrorMessage(connection.error)}</p>
          <button type="button" className="igs-btn igs-btn--outline" onClick={() => void connection.refetch()}>
            Try again
          </button>
        </div>
      ) : !connected ? (
        <>
          {connectErrorBox}
          <section className="igs-card igs-connect">
            <h1 className="igs-title">Connect your Instagram</h1>
            <p className="igs-muted">
              Connect your shop's Instagram so customers who comment can try your jewellery on.
            </p>
            {connection.data?.token_expired && (
              <p className="igs-post__todo">Your Instagram login has expired. Please connect again.</p>
            )}
            <button type="button" className="igs-btn igs-btn--navy igs-btn--big" onClick={() => void connect()} disabled={connecting}>
              {connecting ? "Opening Instagram…" : "Connect Instagram"}
            </button>
          </section>
        </>
      ) : (
        <>
          {connection.data?.ig_username && (
            <AccountCard username={connection.data.ig_username} pictureUrl={connection.data.profile_picture_url} />
          )}
          {notice && (
            <div className="igs-card igs-alert igs-alert--ok" role="status">
              <p>{notice}</p>
            </div>
          )}
          {connectErrorBox}

          <div className="igs-head">
            <div>
              <h1 className="igs-title">Instagram try-on</h1>
              <p className="igs-muted igs-small">Posted just now? Tap Refresh.</p>
            </div>
            <button type="button" className="igs-btn igs-btn--outline igs-btn--small" onClick={() => void refresh()} disabled={refreshing}>
              {refreshing ? <Spinner small /> : <RefreshIcon />}
              Refresh
            </button>
          </div>
          {refreshError && (
            <p className="igs-error" role="alert">
              {refreshError}
            </p>
          )}

          <div className="igs-switch" role="tablist" aria-label="Posts or leads">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "posts"}
              className={`igs-switch__btn${tab === "posts" ? " igs-switch__btn--on" : ""}`}
              onClick={() => setTab("posts")}
            >
              Posts
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "leads"}
              className={`igs-switch__btn${tab === "leads" ? " igs-switch__btn--on" : ""}`}
              onClick={() => setTab("leads")}
            >
              Leads
            </button>
          </div>

          {tab === "posts" ? (
            posts.isLoading ? (
              <div className="igs-center">
                <Spinner />
              </div>
            ) : posts.isError ? (
              <div className="igs-card igs-empty">
                <p>{igErrorMessage(posts.error)}</p>
                <button type="button" className="igs-btn igs-btn--outline" onClick={() => void posts.refetch()}>
                  Try again
                </button>
              </div>
            ) : allPosts.length === 0 ? (
              <div className="igs-card igs-empty">
                <p>No posts yet. Post on Instagram, then tap Refresh.</p>
              </div>
            ) : (
              <>
                <ul className="igs-list">
                  {allPosts.map((post) => (
                    <PostCard key={post.id} post={post} onSetup={openSetup} />
                  ))}
                </ul>
                {posts.hasNextPage && (
                  <button
                    type="button"
                    className="igs-btn igs-btn--outline"
                    onClick={() => void posts.fetchNextPage()}
                    disabled={posts.isFetchingNextPage}
                  >
                    {posts.isFetchingNextPage ? "Loading…" : "Show more"}
                  </button>
                )}
              </>
            )
          ) : leads.isLoading ? (
            <div className="igs-center">
              <Spinner />
            </div>
          ) : leads.isError ? (
            <div className="igs-card igs-empty">
              <p>{igErrorMessage(leads.error)}</p>
              <button type="button" className="igs-btn igs-btn--outline" onClick={() => void leads.refetch()}>
                Try again
              </button>
            </div>
          ) : (
            <>
              <div className="igs-stats">
                <div className="igs-card igs-stat">
                  <span className="igs-stat__value">{leadStats?.leads_last_7_days ?? 0}</span>
                  <span className="igs-muted igs-small">Leads this week</span>
                </div>
                <div className="igs-card igs-stat">
                  <span className="igs-stat__value">{leadStats?.tryons_sent_last_7_days ?? 0}</span>
                  <span className="igs-muted igs-small">Try-ons sent</span>
                </div>
              </div>
              {allLeads.length === 0 ? (
                <div className="igs-card igs-empty">
                  <p>No leads yet. They'll appear here when customers try on your posts.</p>
                </div>
              ) : (
                <>
                  <ul className="igs-card igs-leads">
                    {allLeads.map((lead) => (
                      <LeadRow key={lead.id} lead={lead} />
                    ))}
                  </ul>
                  {leads.hasNextPage && (
                    <button
                      type="button"
                      className="igs-btn igs-btn--outline"
                      onClick={() => void leads.fetchNextPage()}
                      disabled={leads.isFetchingNextPage}
                    >
                      {leads.isFetchingNextPage ? "Loading…" : "Show more"}
                    </button>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}

      {setupFor && (
        <SetupSheet post={setupFor} initialOffer={initialOfferFor(setupFor)} onClose={closeSetup} onSaved={onSaved} />
      )}
      {toast && (
        <div className="igs-toast" role="status">
          {toast}
        </div>
      )}
    </main>
  );
}
