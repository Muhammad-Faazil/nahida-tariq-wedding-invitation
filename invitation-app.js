/* ═══════════════════════════════════════════════════════════════════════════
 *  RED SILK WEDDING FOLIO — Nahida Bava & Tariq Rahim (Nikkah)
 *  Reads client configuration from window.INVITATION_CONFIG (invitation.config.js)
 *  and persists RSVPs & public guestbook notes via /api/*.
 * ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  "use strict";

  const CFG = window.INVITATION_CONFIG || {};
  const COUPLE = CFG.couple || {};
  const EVENT = CFG.event || {};
  const VENUE = CFG.venue || {};
  const DRESS = CFG.dressCode || {};
  const FAM = CFG.families || {};
  const MEDIA = CFG.media || {};
  const MUSIC = CFG.music || {};
  const RSVP_CFG = CFG.rsvp || {};
  const WISHES_CFG = CFG.wishes || {};
  const FOOTER = CFG.footer || {};

  const BRIDE_NAME = COUPLE.brideFirstName || "Nahida Bava";
  const GROOM_NAME = COUPLE.groomFirstName || "Tariq Rahim";
  const COUPLE_DISPLAY = `${BRIDE_NAME} & ${GROOM_NAME}`;

  /* ── Domain Allow-list (preserves deployed domain restrictions) ────────── */
  function isPrivateLanIpv4(host) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(host || "").trim());
    if (!m) return false;
    const octets = m.slice(1).map((n) => Number(n));
    if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false;
    const [a, b] = octets;
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a === 127;
  }

  (function checkHost() {
    const allow = (CFG.site && CFG.site.allowedHosts) || ["localhost", "127.0.0.1", ".vercel.app"];
    const previewOrigins = (CFG.site && CFG.site.localPreviewOrigins) || [];
    const allowPrivateLanHttp = !(CFG.site && CFG.site.allowPrivateLanHttp === false);
    if (!allow.length && !previewOrigins.length) return;
    const host = location.hostname || "";
    const origin = (location.origin || "").replace(/\/$/, "");
    const isLocalHttpPreview =
      location.protocol === "http:" &&
      (previewOrigins.some((o) => String(o || "").replace(/\/$/, "") === origin) ||
        (allowPrivateLanHttp && isPrivateLanIpv4(host)));
    const ok =
      location.protocol === "file:" ||
      isLocalHttpPreview ||
      allow.some((d) => {
        if (d.startsWith(".")) return host === d.slice(1) || host.endsWith(d);
        return host === d || host.endsWith("." + d);
      });
    if (!ok) {
      document.body.innerHTML =
        '<div style="min-height:100vh;display:grid;place-items:center;padding:32px;text-align:center;font-family:\'Cormorant Garamond\',Georgia,serif;color:#362820;background:#EADCC6"><div><h1 style="font-weight:500;letter-spacing:.16em;color:#781D2D;margin-bottom:8px">INVITATION</h1><p style="font-style:italic;color:#5C493E">This invitation is not authorized for this domain.</p></div></div>';
      throw new Error("Unauthorized host: " + host);
    }
  })();

  /* ── Helpers ──────────────────────────────────────────────────────────── */
  function esc(s) {
    const d = document.createElement("div");
    d.textContent = s == null ? "" : String(s);
    return d.innerHTML;
  }

  let _toastTimer = null;
  function showToast(msg, isErr) {
    const t = document.getElementById("toast");
    if (!t) return;
    t.textContent = msg;
    t.style.background = isErr ? "#781D2D" : "";
    t.classList.add("show");
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => t.classList.remove("show"), isErr ? 4500 : 3200);
  }
  window.showToast = showToast;

  const isCrossPortLocalPreview =
    typeof location !== "undefined" &&
    location.protocol === "http:" &&
    location.port === "5500";

  function resolveApiUrl(url) {
    if (isCrossPortLocalPreview && typeof url === "string" && url.startsWith("/api/")) {
      return `${location.protocol}//${location.hostname}:3000${url}`;
    }
    return url;
  }

  async function apiJson(url, options) {
    const extraHeaders = {};
    if (window.__RSVP_TEST_NOW_MS) {
      extraHeaders["X-Test-Now"] = new Date(window.__RSVP_TEST_NOW_MS).toISOString();
    }
    const resp = await fetch(resolveApiUrl(url), {
      credentials: isCrossPortLocalPreview ? "include" : "same-origin",
      cache: "no-store",
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...extraHeaders,
        ...((options && options.headers) || {})
      }
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(data.error || `Request failed (${resp.status})`);
      err.status = resp.status;
      throw err;
    }
    return data;
  }

  const MONOGRAM_URL = MEDIA.monogramUrl || MEDIA.monogramGoldUrl || "assets/nt_monogram.png";
  const MONOGRAM_GOLD_URL = MEDIA.monogramGoldUrl || MONOGRAM_URL;
  const MONOGRAM_OX_URL = MEDIA.monogramUrl || MONOGRAM_URL;

  function buildMonogramImg(cls, src) {
    return `<img class="${cls}" src="${esc(src)}" alt="${esc(COUPLE_DISPLAY)} monogram" decoding="async">`;
  }

  /* ── Render Config into DOM ───────────────────────────────────────────── */
  function setText(id, val) {
    const el = document.getElementById(id);
    if (el && val != null) el.textContent = val;
  }

  function renderFamilyPage(id, data, fallbackName) {
    const el = document.getElementById(id);
    if (!el) return;
    const name = data.fullName || fallbackName;
    el.innerHTML = `
      <h3 class="fam-name">${esc(name)}</h3>
      ${data.relationLine ? `<p class="fam-rel">${esc(data.relationLine)}</p>` : ""}
      ${data.address ? `<p class="fam-addr">${esc(data.address)}</p>` : ""}
    `;
  }

  function evPinSvg(cls = "ev-meta-icon") {
    return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6-5.6-6-10.5a6 6 0 1 1 12 0C18 15.4 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.2"/></svg>`;
  }

  function evClockSvg(cls = "ev-meta-icon") {
    return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v4.8l3.2 2"/></svg>`;
  }

  function evHallSvg(cls = "ev-modal-sec-icon") {
    return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10l9-6 9 6"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8"/><path d="M3.5 18h17M2.5 21h19"/></svg>`;
  }

  function buildEventHeaderSvg(theme) {
    if (theme === "rice-stalks") {
      return `<svg class="ev-card-hdr-svg" viewBox="0 0 400 92" preserveAspectRatio="xMidYMin slice" fill="none" aria-hidden="true">
        <g stroke="#B38A4D" stroke-linecap="round" stroke-linejoin="round">
          <path d="M-8 10 C42 10 92 22 142 54" stroke-width="1.15" opacity="0.88"/>
          <path d="M-4 22 C40 24 80 38 118 68" stroke-width="0.95" opacity="0.65"/>
          <path d="M22 12 C12 28 8 44 10 62" stroke-width="0.9" opacity="0.58"/>
          <path d="M56 17 C62 11 71 9 77 12 C71 17 63 18 56 17 Z" fill="#C9AE7A" fill-opacity="0.32" stroke-width="0.95"/>
          <path d="M74 22 C81 16 90 15 96 19 C89 23 81 24 74 22 Z" fill="#C9AE7A" fill-opacity="0.3" stroke-width="0.95"/>
          <path d="M92 29 C100 24 109 24 114 29 C106 32 98 32 92 29 Z" fill="#C9AE7A" fill-opacity="0.28" stroke-width="0.95"/>
          <path d="M108 38 C117 34 126 36 130 41 C122 43 114 42 108 38 Z" fill="#C9AE7A" fill-opacity="0.26" stroke-width="0.95"/>
          <path d="M68 23 C65 32 67 41 72 46 C75 39 74 30 68 23 Z" fill="#C9AE7A" fill-opacity="0.22" stroke-width="0.9"/>
          <path d="M90 31 C86 40 88 49 94 54 C97 46 96 37 90 31 Z" fill="#C9AE7A" fill-opacity="0.22" stroke-width="0.9"/>
          <path d="M114 42 C110 51 112 60 118 65 C121 57 120 48 114 42 Z" fill="#C9AE7A" fill-opacity="0.24" stroke-width="0.9"/>
          <path d="M142 54 L158 63 M118 68 L131 76" stroke-width="0.75" opacity="0.65"/>
        </g>
        <g stroke="#B38A4D" stroke-linecap="round" stroke-linejoin="round" transform="matrix(-1 0 0 1 400 0)">
          <path d="M-8 10 C42 10 92 22 142 54" stroke-width="1.15" opacity="0.88"/>
          <path d="M-4 22 C40 24 80 38 118 68" stroke-width="0.95" opacity="0.65"/>
          <path d="M22 12 C12 28 8 44 10 62" stroke-width="0.9" opacity="0.58"/>
          <path d="M56 17 C62 11 71 9 77 12 C71 17 63 18 56 17 Z" fill="#C9AE7A" fill-opacity="0.32" stroke-width="0.95"/>
          <path d="M74 22 C81 16 90 15 96 19 C89 23 81 24 74 22 Z" fill="#C9AE7A" fill-opacity="0.3" stroke-width="0.95"/>
          <path d="M92 29 C100 24 109 24 114 29 C106 32 98 32 92 29 Z" fill="#C9AE7A" fill-opacity="0.28" stroke-width="0.95"/>
          <path d="M108 38 C117 34 126 36 130 41 C122 43 114 42 108 38 Z" fill="#C9AE7A" fill-opacity="0.26" stroke-width="0.95"/>
          <path d="M68 23 C65 32 67 41 72 46 C75 39 74 30 68 23 Z" fill="#C9AE7A" fill-opacity="0.22" stroke-width="0.9"/>
          <path d="M90 31 C86 40 88 49 94 54 C97 46 96 37 90 31 Z" fill="#C9AE7A" fill-opacity="0.22" stroke-width="0.9"/>
          <path d="M114 42 C110 51 112 60 118 65 C121 57 120 48 114 42 Z" fill="#C9AE7A" fill-opacity="0.24" stroke-width="0.9"/>
          <path d="M142 54 L158 63 M118 68 L131 76" stroke-width="0.75" opacity="0.65"/>
        </g>
      </svg>`;
    }
    if (theme === "henna-vines") {
      return `<svg class="ev-card-hdr-svg" viewBox="0 0 400 92" preserveAspectRatio="xMidYMin slice" fill="none" aria-hidden="true">
        <g stroke-linecap="round" stroke-linejoin="round">
          <path d="M-4 -2 C28 16 44 42 28 66 C18 78 6 70 12 58 C17 48 28 52 24 62" stroke="#B38A4D" stroke-width="1.15"/>
          <path d="M24 14 C62 12 96 22 126 44" stroke="#B38A4D" stroke-width="1.05" opacity="0.88"/>
          <path d="M66 15 C78 6 94 6 102 15 C94 22 78 22 66 15 Z" fill="#4B4D2D" fill-opacity="0.72" stroke="#4B4D2D" stroke-width="0.85"/>
          <path d="M38 22 C44 36 56 46 68 48 C62 35 52 25 38 22 Z" fill="#4B4D2D" fill-opacity="0.65" stroke="#4B4D2D" stroke-width="0.85"/>
          <path d="M98 28 C108 18 122 18 129 28 C119 34 107 34 98 28 Z" fill="#4B4D2D" fill-opacity="0.58" stroke="#4B4D2D" stroke-width="0.85"/>
          <circle cx="52" cy="14" r="3" fill="#681F30" opacity="0.86"/>
          <circle cx="88" cy="27" r="3.4" fill="#681F30" opacity="0.86"/>
          <circle cx="128" cy="46" r="2.6" fill="#681F30" opacity="0.82"/>
          <circle cx="18" cy="40" r="2.8" fill="#681F30" opacity="0.84"/>
          <path d="M12 6 C22 10 28 18 24 26" stroke="#B38A4D" stroke-width="0.9" stroke-dasharray="2 3"/>
        </g>
        <g stroke-linecap="round" stroke-linejoin="round" transform="matrix(-1 0 0 1 400 0)">
          <path d="M-4 -2 C28 16 44 42 28 66 C18 78 6 70 12 58 C17 48 28 52 24 62" stroke="#B38A4D" stroke-width="1.15"/>
          <path d="M24 14 C62 12 96 22 126 44" stroke="#B38A4D" stroke-width="1.05" opacity="0.88"/>
          <path d="M66 15 C78 6 94 6 102 15 C94 22 78 22 66 15 Z" fill="#4B4D2D" fill-opacity="0.72" stroke="#4B4D2D" stroke-width="0.85"/>
          <path d="M38 22 C44 36 56 46 68 48 C62 35 52 25 38 22 Z" fill="#4B4D2D" fill-opacity="0.65" stroke="#4B4D2D" stroke-width="0.85"/>
          <path d="M98 28 C108 18 122 18 129 28 C119 34 107 34 98 28 Z" fill="#4B4D2D" fill-opacity="0.58" stroke="#4B4D2D" stroke-width="0.85"/>
          <circle cx="52" cy="14" r="3" fill="#681F30" opacity="0.86"/>
          <circle cx="88" cy="27" r="3.4" fill="#681F30" opacity="0.86"/>
          <circle cx="128" cy="46" r="2.6" fill="#681F30" opacity="0.82"/>
          <circle cx="18" cy="40" r="2.8" fill="#681F30" opacity="0.84"/>
          <path d="M12 6 C22 10 28 18 24 26" stroke="#B38A4D" stroke-width="0.9" stroke-dasharray="2 3"/>
        </g>
      </svg>`;
    }
    if (theme === "evening-strands") {
      return `<svg class="ev-card-hdr-svg" viewBox="0 0 400 92" preserveAspectRatio="xMidYMin slice" fill="none" aria-hidden="true">
        <defs>
          <radialGradient id="evWarmGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#FFF5DC" stop-opacity="0.95"/>
            <stop offset="45%" stop-color="#E7C888" stop-opacity="0.45"/>
            <stop offset="100%" stop-color="#681F30" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <g stroke="#D6B882" stroke-linecap="round">
          <path d="M0 12 Q100 34 200 12 Q300 34 400 12" stroke-width="0.9" opacity="0.55"/>
          <line x1="28" y1="0" x2="28" y2="56" stroke-width="0.7" opacity="0.65"/>
          <line x1="54" y1="0" x2="54" y2="42" stroke-width="0.7" opacity="0.52"/>
          <line x1="82" y1="0" x2="82" y2="62" stroke-width="0.75" opacity="0.68"/>
          <line x1="112" y1="0" x2="112" y2="46" stroke-width="0.7" opacity="0.52"/>
          <line x1="142" y1="0" x2="142" y2="36" stroke-width="0.65" opacity="0.45"/>
          <line x1="200" y1="0" x2="200" y2="28" stroke-width="1" opacity="0.85"/>
          <line x1="258" y1="0" x2="258" y2="36" stroke-width="0.65" opacity="0.45"/>
          <line x1="288" y1="0" x2="288" y2="46" stroke-width="0.7" opacity="0.52"/>
          <line x1="318" y1="0" x2="318" y2="62" stroke-width="0.75" opacity="0.68"/>
          <line x1="346" y1="0" x2="346" y2="42" stroke-width="0.7" opacity="0.52"/>
          <line x1="372" y1="0" x2="372" y2="56" stroke-width="0.7" opacity="0.65"/>
        </g>
        <path d="M170 30 Q200 16 230 30 L242 48 Q200 62 158 48 Z" fill="rgba(214,184,130,0.12)" stroke="#D6B882" stroke-width="0.9"/>
        <path d="M182 48 L182 64 M200 54 L200 72 M218 48 L218 64" stroke="#E7C888" stroke-width="0.8" opacity="0.78"/>
        <circle cx="28" cy="58" r="8" fill="url(#evWarmGlow)"/><circle cx="28" cy="58" r="2.2" fill="#FFF3D6"/>
        <circle cx="82" cy="64" r="9" fill="url(#evWarmGlow)"/><circle cx="82" cy="64" r="2.3" fill="#FFF3D6"/>
        <circle cx="182" cy="65" r="8" fill="url(#evWarmGlow)"/><circle cx="182" cy="65" r="2.1" fill="#FFF3D6"/>
        <circle cx="200" cy="73" r="12" fill="url(#evWarmGlow)"/><circle cx="200" cy="73" r="3" fill="#FFF8E6"/>
        <circle cx="218" cy="65" r="8" fill="url(#evWarmGlow)"/><circle cx="218" cy="65" r="2.1" fill="#FFF3D6"/>
        <circle cx="318" cy="64" r="9" fill="url(#evWarmGlow)"/><circle cx="318" cy="64" r="2.3" fill="#FFF3D6"/>
        <circle cx="372" cy="58" r="8" fill="url(#evWarmGlow)"/><circle cx="372" cy="58" r="2.2" fill="#FFF3D6"/>
        <circle cx="54" cy="43" r="5" fill="url(#evWarmGlow)"/><circle cx="54" cy="43" r="1.5" fill="#F4DFB6"/>
        <circle cx="112" cy="47" r="5" fill="url(#evWarmGlow)"/><circle cx="112" cy="47" r="1.5" fill="#F4DFB6"/>
        <circle cx="288" cy="47" r="5" fill="url(#evWarmGlow)"/><circle cx="288" cy="47" r="1.5" fill="#F4DFB6"/>
        <circle cx="346" cy="43" r="5" fill="url(#evWarmGlow)"/><circle cx="346" cy="43" r="1.5" fill="#F4DFB6"/>
      </svg>`;
    }
    return "";
  }

  function renderEventCardHeader(ev, isModal) {
    if (ev.headerTheme === "nikkah-monogram") {
      return isModal
        ? `<img class="ev-modal-mono" src="${esc(MONOGRAM_OX_URL)}" alt="NT monogram">`
        : `<div class="ev-card-hdr ev-card-hdr--monogram"><div class="ev-card-hdr-art"><img class="ev-card-mono" src="${esc(MONOGRAM_OX_URL)}" alt="NT monogram"></div></div>`;
    }
    const art = buildEventHeaderSvg(ev.headerTheme);
    const cls = ev.themeVariant === "maroon" ? " ev-card-hdr--evening" : "";
    if (isModal) {
      return `<div class="ev-modal-hdr-banner${cls}">${art}</div>`;
    }
    return `<div class="ev-card-hdr ev-card-hdr--banner${cls}"><div class="ev-card-hdr-art">${art}</div></div>`;
  }

  window.jumpToEventCard = function (cardId) {
    const el = document.getElementById(cardId);
    if (!el) return;
    el.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
  };

  let _modalReturnY = 0;
  let _modalReturnEl = null;

  function buildEventDressCodeHtml(ev, inModal) {
    const dc = ev && ev.dressCode;
    if (!dc || (dc.modalOnly && !inModal)) return "";
    const isWide = Boolean(dc.wide);
    const wrapCls = inModal
      ? `ev-modal-sec ev-modal-dress${isWide ? " ev-modal-dress--wide" : ""}`
      : "ev-dress-block";
    const kickerCls = inModal ? "ev-modal-kicker" : "ev-dress-kicker";
    const kicker = dc.heading ? `<p class="${kickerCls}">${esc(dc.heading)}</p>` : "";

    if (dc.imageUrl) {
      const linesHtml = (Array.isArray(dc.lines) ? dc.lines : [])
        .map((line) => `<p class="ev-attire-line">${esc(line)}</p>`)
        .join("");
      const noteHtml = dc.note ? `<p class="ev-attire-note">${esc(dc.note)}</p>` : "";
      const rowCls = [
        "ev-attire-showcase",
        inModal ? "ev-attire-showcase--modal" : "",
        isWide ? "ev-attire-showcase--wide" : ""
      ].filter(Boolean).join(" ");
      const imgCls = isWide ? "ev-attire-img ev-attire-img--wide" : "ev-attire-img";
      return `<div class="${wrapCls}">
        ${kicker}
        <div class="${rowCls}">
          <img class="${imgCls}" src="${esc(dc.imageUrl)}" alt="${esc(dc.imageAlt || "")}">
          <div class="ev-attire-copy">${linesHtml}${noteHtml}</div>
        </div>
      </div>`;
    }

    if (Array.isArray(dc.swatches) && dc.swatches.length) {
      const chipsHtml = dc.swatches
        .map((s) => `<span class="ev-green-chip" title="${esc(s.label || "")}" style="background-color:${esc(s.color)}" aria-label="${esc(s.label || "Green shade")}"></span>`)
        .join("");
      return `<div class="${wrapCls}">
        ${kicker}
        <p class="ev-dress-label">${esc(dc.label || "")}</p>
        <div class="ev-green-swatches" aria-label="Shades of green">${chipsHtml}</div>
      </div>`;
    }
    return "";
  }

  function buildEventModalHtml(ev) {
    const isNikkah = Boolean(ev.emphasis);
    const closeTop = `<div class="ev-modal-top"><button type="button" class="ev-modal-close" id="evModalCloseBtn" onclick="closeEventModal()" aria-label="Close invitation">Close ×</button></div>`;
    const hijriHtml = isNikkah
      ? `<p class="arabic ev-modal-hijri" lang="ar" dir="rtl">${esc(EVENT.hijriDateDisplay || "٢٩ شوال ١٤٤٨ هـ")}</p>`
      : "";
    const monthLine = `${ev.month || "April"} ${ev.year || "2027"}`;
    const venueSec = ev.location
      ? `<div class="ev-modal-sec">
          ${evHallSvg("ev-modal-sec-icon")}
          <p class="ev-modal-kicker">Venue</p>
          <p class="ev-modal-val">${esc(ev.location)}</p>
        </div>`
      : "";
    const timeSec = `<div class="ev-modal-sec">
      ${evClockSvg("ev-modal-sec-icon")}
      <p class="ev-modal-kicker">${esc(isNikkah ? ev.title : "Time")}</p>
      <p class="ev-modal-time-big">${esc(ev.time || "")}</p>
      ${ev.note ? `<p class="ev-modal-subnote">${esc(ev.note)}</p>` : ""}
    </div>`;
    const dressSec = isNikkah
      ? `<div class="ev-modal-sec ev-modal-dresscode" id="dresscode">
          <p class="ev-modal-kicker" id="dressEyebrow">${esc(DRESS.eyebrow || "Dress Code")}</p>
          <p class="dress-lede" id="dressLede">${esc(DRESS.lede || "We\u2019d love to see you in any of these shades.")}</p>
          <div class="ev-modal-sw-wrap">
            <div class="sw ev-modal-sw" id="dressSwatches" role="group" aria-label="Guest dress code fabric swatches"></div>
            <div class="fabric-preview" id="fabricPreview" aria-live="polite">
              <div class="fabric-preview-swatch" id="fabricPreviewChip" style="border:1px solid rgba(54,40,32,0.22)"></div>
              <div class="fabric-preview-info">
                <div class="fabric-preview-name" id="fabricPreviewName">Select a shade</div>
                <div class="fabric-preview-note" id="fabricPreviewNote">Tap any fabric sample above to inspect its colour and texture.</div>
              </div>
            </div>
          </div>
        </div>`
      : buildEventDressCodeHtml(ev, true);

    const actions = [];
    if (ev.mapsUrl) {
      actions.push(`<a class="folio-btn primary" id="detailMapsLink" href="${esc(ev.mapsUrl)}" target="_blank" rel="noopener">Open in Maps</a>`);
    }
    if (ev.hasCalendar) {
      actions.push(`<button class="folio-btn" id="detailCalendarBtn" type="button" onclick="downloadCalendarIcs()">Add to Calendar</button>`);
    }
    const actionsHtml = actions.length ? `<div class="ev-modal-actions">${actions.join("")}</div>` : "";

    if (ev.headerTheme === "nikkah-monogram") {
      return `${closeTop}
        <div class="ev-modal-body">
          ${renderEventCardHeader(ev, true)}
          <h3 class="ev-modal-title" id="evModalTitle">${esc(ev.title)}</h3>
          <p class="ev-modal-couple">${esc(COUPLE_DISPLAY)}</p>
          <div class="ev-modal-sec">
            <p class="ev-modal-kicker">${esc(ev.weekday)}</p>
            <p class="ev-modal-bigday">${esc(ev.day)}</p>
            <p class="ev-modal-monthline">${esc(monthLine)}</p>
            ${hijriHtml}
          </div>
          ${venueSec}
          ${timeSec}
          ${dressSec}
          ${actionsHtml}
        </div>`;
    }

    return `${closeTop}
      ${renderEventCardHeader(ev, true)}
      <div class="ev-modal-body">
        <h3 class="ev-modal-title" id="evModalTitle">${esc(ev.title)}</h3>
        <p class="ev-modal-couple">${esc(COUPLE_DISPLAY)}</p>
        <div class="ev-modal-sec">
          <p class="ev-modal-kicker">${esc(ev.weekday)}</p>
          <p class="ev-modal-bigday">${esc(ev.day)}</p>
          <p class="ev-modal-monthline">${esc(monthLine)}</p>
        </div>
        ${venueSec}
        ${timeSec}
        ${dressSec}
        ${actionsHtml}
      </div>`;
  }

  window.openEventModal = function (eventId, triggerBtn) {
    const events = Array.isArray(VENUE.timeline) ? VENUE.timeline : [];
    const ev = events.find((item) => item.id === eventId);
    const modal = document.getElementById("eventModal");
    const card = document.getElementById("eventModalCard");
    const content = document.getElementById("eventModalContent");
    if (!ev || !modal || !card || !content) return;

    _modalReturnY = window.scrollY;
    _modalReturnEl = triggerBtn || document.getElementById(`eventCard-${eventId}`);

    const variant = ev.themeVariant || "ivory";
    card.className = `ev-modal-card ev-modal-card--${variant}${variant === "maroon" ? " silk-weave" : ""}`;
    content.innerHTML = buildEventModalHtml(ev);
    if (ev.emphasis) {
      renderDressSwatches();
    }

    modal.setAttribute("aria-hidden", "false");
    modal.classList.add("open");
    modal.scrollTop = 0;
    document.body.style.overflow = "hidden";
    if (prefersReducedMotion()) {
      modal.classList.add("visible");
    } else {
      window.requestAnimationFrame(() => {
        modal.scrollTop = 0;
        modal.classList.add("visible");
      });
    }
    const closeBtn = document.getElementById("evModalCloseBtn");
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  };

  window.closeEventModal = function () {
    const modal = document.getElementById("eventModal");
    if (!modal || !modal.classList.contains("open")) return;
    modal.classList.remove("visible");
    modal.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";

    const finishClose = () => {
      modal.classList.remove("open");
      const content = document.getElementById("eventModalContent");
      if (content) content.innerHTML = "";
      if (typeof _modalReturnY === "number") {
        window.scrollTo({ top: _modalReturnY, behavior: "instant" });
      }
      if (_modalReturnEl && typeof _modalReturnEl.focus === "function") {
        _modalReturnEl.focus({ preventScroll: true });
      }
    };

    if (prefersReducedMotion()) {
      finishClose();
    } else {
      setTimeout(finishClose, 220);
    }
  };

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const modal = document.getElementById("eventModal");
      if (modal && modal.classList.contains("open")) window.closeEventModal();
    }
  });
  document.addEventListener("click", (e) => {
    const modal = document.getElementById("eventModal");
    if (modal && e.target === modal && modal.classList.contains("open")) {
      window.closeEventModal();
    }
  });

  function applyConfigToDom() {
    if (CFG.site && CFG.site.title) document.title = CFG.site.title;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc && CFG.site && CFG.site.description) metaDesc.setAttribute("content", CFG.site.description);

    // Bismillah
    const bText = CFG.bismillahText || "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ";
    const b1 = document.getElementById("bismillah");
    const b2 = document.getElementById("bismillahL");
    if (b1) { b1.textContent = bText; b1.hidden = !CFG.showBismillah; }
    if (b2) { b2.textContent = bText; b2.hidden = !CFG.showBismillah; }

    // Cover Folio (Warm beige backdrop, embroidered envelope, NT seal & emerging card)
    const coverMonoImg = document.getElementById("coverMonogramImg");
    if (coverMonoImg) coverMonoImg.src = MONOGRAM_URL;
    const openEnvImg = document.getElementById("envOpenImg");
    if (openEnvImg && openEnvImg.decode) openEnvImg.decode().catch(() => {});
    const coverNames = document.getElementById("coverNames");
    if (coverNames) {
      coverNames.innerHTML = `${esc(BRIDE_NAME)} <span class="c-amp">&amp;</span> ${esc(GROOM_NAME)}`;
    }
    const coverCardNames = document.getElementById("coverCardNames");
    if (coverCardNames) {
      coverCardNames.innerHTML = `${esc(BRIDE_NAME)} <span class="e-amp">&amp;</span> ${esc(GROOM_NAME)}`;
    }
    setText("coverDate", EVENT.dateDisplay || "Tuesday, 6 April 2027");
    setText("coverCardDate", EVENT.dateDisplay || "Tuesday, 6 April 2027");

    // Invitation Letter
    const monoWrap = document.getElementById("monogramWrap");
    if (monoWrap) monoWrap.innerHTML = buildMonogramImg("letter-mono", MONOGRAM_OX_URL);
    setText("heroEyebrow", COUPLE.heroEyebrow || "Together with their families,");
    const heroNames = document.getElementById("heroNames");
    if (heroNames) {
      heroNames.innerHTML = `<span class="name-line">${esc(BRIDE_NAME)}</span><span class="amp">&amp;</span><span class="name-line">${esc(GROOM_NAME)}</span>`;
    }
    setText("heroInvLine", COUPLE.invitationLine || "invite you to join them for their Nikkah.");
    setText("heroTagline", COUPLE.tagline || "Your presence and duas would mean so much to us.");
    setText("heroDateline", EVENT.dateDisplay || "Tuesday, 6 April 2027");
    setText("heroHijri", EVENT.hijriDateDisplay || "٢٩ شوال ١٤٤٨ هـ");
    setText("cdHeading", EVENT.countdownPrefix || "Inshallah in");

    // Unified 4-Card Wedding Timeline (single source: VENUE.timeline)
    setText("venueEyebrow", VENUE.eyebrow || "Wedding Timeline");
    setText("timelineMonth", VENUE.monthHeader || "April 2027");

    const cardsGrid = document.getElementById("eventCardsGrid");
    const timelineEvents = Array.isArray(VENUE.timeline) ? VENUE.timeline : [];
    if (cardsGrid && timelineEvents.length) {
      const trackHtml = '<div class="tl-track" aria-hidden="true"><div class="tl-track-fill" id="tlTrackFill"></div></div>';
      const rowsHtml = timelineEvents
        .map((ev, idx) => {
          const evId = ev.id || `event-${idx}`;
          const variant = ev.themeVariant || "ivory";
          const silkCls = variant === "maroon" ? " silk-weave" : "";
          const rowCls = ev.emphasis ? "ev-tl-row is-nikkah" : "ev-tl-row";
          const locHtml = ev.location
            ? `<p class="ev-meta-line ev-meta-loc">${evPinSvg()}<span>${esc(ev.location)}</span></p>`
            : "";
          const timeHtml = ev.time
            ? `<p class="ev-meta-line ev-meta-time">${evClockSvg()}<span>${esc(ev.time)}</span></p>`
            : "";
          const noteHtml = ev.note ? `<p class="ev-card-note">${esc(ev.note)}</p>` : "";
          const dressHtml = buildEventDressCodeHtml(ev, false);
          const subActions = [];
          if (ev.mapsUrl) {
            subActions.push(`<a class="folio-btn" id="venueMapsLink" href="${esc(ev.mapsUrl)}" target="_blank" rel="noopener">Open in Maps</a>`);
          }
          if (ev.hasCalendar) {
            subActions.push(`<button class="folio-btn" id="calendarBtn" type="button" onclick="downloadCalendarIcs()">Add to Calendar</button>`);
          }
          const subHtml = subActions.length ? `<div class="ev-card-subactions">${subActions.join("")}</div>` : "";
          return `<div class="${rowCls}" data-event-id="${esc(evId)}">
            <div class="tl-dot" aria-hidden="true"></div>
            <article class="ev-card ev-card--${esc(variant)}${silkCls}" id="eventCard-${esc(evId)}" data-event-id="${esc(evId)}">
              ${renderEventCardHeader(ev, false)}
              <div class="ev-card-body">
                <h3 class="ev-card-script">${esc(ev.title)}</h3>
                <div class="ev-card-date-row">
                  <span class="ev-card-day">${esc(ev.day)}</span>
                  <span class="ev-card-my">${esc(ev.month || "April")} · ${esc(ev.weekday)}</span>
                </div>
                <div class="ev-card-meta">
                  ${locHtml}
                  ${timeHtml}
                </div>
                ${noteHtml}
                ${dressHtml}
                <button type="button" class="ev-card-cta" onclick="openEventModal('${esc(evId)}', this)">
                  <span>${esc(ev.ctaLabel || "View Invitation")}</span>
                  <span class="ev-card-cta-arrow" aria-hidden="true">→</span>
                </button>
                ${subHtml}
              </div>
            </article>
          </div>`;
        })
        .join("");
      cardsGrid.innerHTML = trackHtml + rowsHtml;
    }

    // Our Families (Bride first)
    setText("famEyebrow", FAM.eyebrow || "Our Families");
    renderFamilyPage("familyBrideCard", FAM.bride || {}, BRIDE_NAME);
    renderFamilyPage("familyGroomCard", FAM.groom || {}, GROOM_NAME);

    // RSVP
    setText("rsvpEyebrow", RSVP_CFG.eyebrow || "Reply Card");
    setText("rsvpTitle", RSVP_CFG.title || "RSVP");
    setText("rsvpDeadline", RSVP_CFG.deadlineDisplay || "Kindly respond by Friday, 26 March 2027.");
    setText("rsvpClosedText", RSVP_CFG.closedMessage || "RSVPs closed after Friday, 26 March 2027.");
    renderRsvpEvents();
    wireWhatsAppLink();

    // Guestbook
    setText("wishesEyebrow", WISHES_CFG.eyebrow || "Guestbook");
    setText("wishesTitle", WISHES_CFG.title || "A note for Nahida & Tariq");
    setText("wishesSubtitle", WISHES_CFG.subtitle || "Leave a warm wish or prayer in their wedding guestbook.");
    const wMsg = document.getElementById("wisherMsg");
    if (wMsg) wMsg.placeholder = WISHES_CFG.placeholder || "Write a message or dua for Nahida & Tariq…";

    // Closing Folio
    const footMono = document.getElementById("footerMonoWrap");
    if (footMono) footMono.innerHTML = `<div class="closing-mono-seal">${buildMonogramImg("closing-mono", MONOGRAM_URL)}</div>`;
    setText("footerClosing", FOOTER.closingMessage || "With love from both our families.");
    setText("footerNames", FOOTER.namesLine || COUPLE_DISPLAY);
    setText("footerDatePlace", FOOTER.datePlaceLine || `${EVENT.dateDisplay || "Tuesday, 6 April 2027"} · ${VENUE.shortLocation || "Trivandrum"}`);
    const cardBtn = document.getElementById("cardDownloadBtn");
    if (cardBtn) cardBtn.textContent = FOOTER.cardButtonLabel || "Download Invitation (PDF)";
  }

  function wireWhatsAppLink() {
    const wa = document.getElementById("waRsvp");
    if (!wa) return;
    const num = String(RSVP_CFG.whatsappNumber || "").replace(/\D/g, "");
    if (!num) {
      wa.style.display = "none";
      return;
    }
    wa.href = `https://wa.me/${num}`;
    wa.textContent = RSVP_CFG.whatsappButtonLabel || "Contact on WhatsApp";
    wa.style.display = "inline-block";
  }

  const SWATCH_NOTES = {
    burgundy: "Deep crimson silk, velvet, or bridal maroon weaves.",
    "olive green": "Muted olive, moss linen, or botanical chanderi.",
    "antique gold": "Warm brushed tissue, muted zari, or metallic beige.",
    "warm ivory": "Soft ecru, raw cream silk, or heirloom cotton weaves.",
    charcoal: "Tailored slate black, charcoal wool, or dark ink silk."
  };

  function renderDressSwatches() {
    const sw = document.getElementById("dressSwatches");
    const swatches = Array.isArray(DRESS.swatches) ? DRESS.swatches : [];
    if (!sw || !swatches.length) return;

    sw.innerHTML = swatches
      .map((s, idx) => {
        const outline = s.outline || "rgba(54,40,32,0.22)";
        return `<button type="button" class="swatch-btn" data-idx="${idx}" aria-pressed="false" aria-label="${esc(s.label)} fabric swatch">
          <span class="swatch-chip-wrap">
            <span class="swatch-chip" style="background-color:${esc(s.color)};border:1.5px solid ${esc(outline)}"></span>
            <svg class="swatch-ring" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29" pathLength="100" transform="rotate(-90 32 32)"/></svg>
          </span>
          <b>${esc(s.label)}</b>
        </button>`;
      })
      .join("");

    const buttons = Array.from(sw.querySelectorAll(".swatch-btn"));
    const selectSwatch = (idx) => {
      const s = swatches[idx];
      if (!s) return;
      buttons.forEach((b, i) => {
        const active = i === idx;
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", active ? "true" : "false");
      });
      const chip = document.getElementById("fabricPreviewChip");
      const nameEl = document.getElementById("fabricPreviewName");
      const noteEl = document.getElementById("fabricPreviewNote");
      if (chip) {
        chip.style.backgroundColor = s.color;
        chip.style.border = `1.5px solid ${s.outline || "rgba(54,40,32,0.22)"}`;
        if (!prefersReducedMotion()) {
          chip.classList.remove("swatch-pop");
          void chip.offsetWidth;
          chip.classList.add("swatch-pop");
        }
      }
      if (nameEl) nameEl.textContent = s.label;
      const noteKey = String(s.label || "").trim().toLowerCase();
      if (noteEl) noteEl.textContent = s.note || SWATCH_NOTES[noteKey] || "Part of our colour guide for guests.";
    };

    buttons.forEach((btn, idx) => {
      btn.addEventListener("click", () => selectSwatch(idx));
      btn.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          const next = (idx + 1) % buttons.length;
          buttons[next].focus();
          selectSwatch(next);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          const prev = (idx - 1 + buttons.length) % buttons.length;
          buttons[prev].focus();
          selectSwatch(prev);
        }
      });
    });
  }

  /* ── Compact Single-Line Countdown (Asia/Kolkata, changed-digit crossfade) ─ */
  let cdTimer = null;
  let cdOver = false;
  let _cdInited = false;

  function renderCdSlot(el, nextStr, animate) {
    if (!el) return;
    if (!animate || prefersReducedMotion()) {
      el.textContent = nextStr;
      el.dataset.val = nextStr;
      return;
    }
    const prevStr = el.dataset.val || "";
    const chars = String(nextStr).split("");
    const existing = Array.from(el.querySelectorAll(".cd-ch"));
    if (!_cdInited || !prevStr || existing.length !== chars.length) {
      el.innerHTML = chars.map((ch) => `<span class="cd-ch">${ch}</span>`).join("");
      el.dataset.val = nextStr;
      return;
    }
    chars.forEach((ch, idx) => {
      const span = existing[idx];
      const oldCh = prevStr[idx];
      if (oldCh !== ch) {
        span.dataset.prev = oldCh;
        span.textContent = ch;
        span.classList.remove("cd-tick");
        void span.offsetWidth;
        span.classList.add("cd-tick");
      }
    });
    el.dataset.val = nextStr;
  }

  function updateCountdown(overrideNowMs) {
    const dEl = document.getElementById("cdDays");
    const hEl = document.getElementById("cdHours");
    const mEl = document.getElementById("cdMins");
    const sEl = document.getElementById("cdSecs");
    const head = document.getElementById("cdHeading");
    const line = document.getElementById("cdLine");
    if (!dEl || !head) return;

    const target = new Date(EVENT.startIso || "2027-04-06T11:00:00+05:30").getTime();
    const now = typeof overrideNowMs === "number" ? overrideNowMs : Date.now();
    const diff = target - now;
    const past = diff <= 0;
    const countupOn = EVENT.countupEnabled !== false;

    if (past && !countupOn) {
      cdOver = true;
      if (line) line.style.display = "none";
      stopCountdown();
      return;
    }

    const abs = Math.abs(diff);
    const animate = _cdInited && typeof overrideNowMs !== "number";
    renderCdSlot(dEl, String(Math.floor(abs / 86400000)).padStart(2, "0"), animate);
    renderCdSlot(hEl, String(Math.floor((abs % 86400000) / 3600000)).padStart(2, "0"), animate);
    renderCdSlot(mEl, String(Math.floor((abs % 3600000) / 60000)).padStart(2, "0"), animate);
    renderCdSlot(sEl, String(Math.floor((abs % 60000) / 1000)).padStart(2, "0"), animate);
    _cdInited = true;

    if (past) {
      head.dataset.flipped = "1";
      head.textContent = EVENT.countupPrefix || "Blessed together";
    } else if (head.dataset.flipped === "1") {
      delete head.dataset.flipped;
      head.textContent = EVENT.countdownPrefix || "Inshallah in";
    }
  }
  window.__updateCountdownAt = updateCountdown;

  function startCountdown() {
    if (cdTimer || cdOver) return;
    updateCountdown();
    if (!cdOver) cdTimer = setInterval(() => updateCountdown(), 1000);
  }
  function stopCountdown() {
    clearInterval(cdTimer);
    cdTimer = null;
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopCountdown();
    else startCountdown();
  });

  /* ── Calendar .ics Download (starts 11:00 AM IST, omits DTEND when empty) ─ */
  function toIcsUtc(isoString) {
    if (!isoString || !String(isoString).trim()) return "";
    const dt = new Date(isoString);
    if (Number.isNaN(dt.getTime())) return "";
    return dt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  }
  function escapeIcsText(s) {
    return String(s || "")
      .replace(/\\/g, "\\\\")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,")
      .replace(/\r?\n/g, "\\n");
  }

  function buildCalendarIcs() {
    const title = EVENT.calendarTitle || `${COUPLE_DISPLAY} — Nikkah`;
    const startUtc = toIcsUtc(EVENT.startIso || "2027-04-06T11:00:00+05:30");
    const endUtc = toIcsUtc(EVENT.endIso);
    const loc = VENUE.address || VENUE.name || "Al Saj International Convention Center, Trivandrum";
    const schedLines = Array.isArray(VENUE.schedule)
      ? VENUE.schedule.map((s) => (s.time ? `${s.time} · ${s.label}` : s.label))
      : ["11:00 AM · Guests are welcome", "12:00 noon · Nikkah", "Lunch follows the ceremony."];
    const descParts = [
      `${COUPLE_DISPLAY} — Nikkah`,
      ...schedLines,
      `Venue: ${loc}`,
      VENUE.mapsUrl ? `Google Maps: ${VENUE.mapsUrl}` : ""
    ].filter(Boolean);
    const stamp = toIcsUtc(new Date().toISOString());
    const uid = `nikkah-${Date.now()}@nahida-tariq.local`;

    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Nahida & Tariq Nikkah//Calendar//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${startUtc}`
    ];
    if (endUtc) lines.push(`DTEND:${endUtc}`);
    lines.push(
      `SUMMARY:${escapeIcsText(title)}`,
      `LOCATION:${escapeIcsText(loc)}`,
      `DESCRIPTION:${escapeIcsText(descParts.join("\n"))}`,
      "END:VEVENT",
      "END:VCALENDAR"
    );
    return lines.join("\r\n");
  }
  window.__buildCalendarIcs = buildCalendarIcs;

  window.downloadCalendarIcs = function () {
    const ics = buildCalendarIcs();
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Nahida-Bava-and-Tariq-Rahim-Nikkah.ics";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast("Calendar file downloaded");
  };

  /* ── Background Music with Labelled Mute Control ──────────────────────── */
  let _bgmReady = false;
  let _bgmWant = false;
  let _bgmWired = false;
  let _bgmCurrentUrl = MUSIC.defaultUrl || "assets/bgm.mp3";

  function _bgmEl() { return document.getElementById("bgmAudio"); }
  function _bgmSetUi(playing) {
    const lbl = document.getElementById("bgmLabel");
    if (lbl) lbl.textContent = playing ? "Mute music" : "Unmute music";
    const btn = document.getElementById("bgmBtn");
    if (btn) {
      btn.classList.toggle("is-muted", !playing);
      btn.setAttribute("aria-label", playing ? "Mute background music" : "Unmute background music");
      btn.setAttribute("aria-pressed", playing ? "true" : "false");
    }
  }
  function _bgmWire() {
    const a = _bgmEl();
    if (!a || _bgmWired) return;
    _bgmWired = true;
    a.addEventListener("play", () => _bgmSetUi(true));
    a.addEventListener("pause", () => _bgmSetUi(false));
    a.addEventListener("ended", () => _bgmSetUi(false));
    a.addEventListener("error", () => {
      if (MUSIC.defaultUrl && a.getAttribute("data-src") !== MUSIC.defaultUrl) {
        _bgmSetSrc(MUSIC.defaultUrl);
      }
    });
  }
  function _bgmSetSrc(url) {
    const a = _bgmEl();
    if (!a || !url) return;
    if (a.getAttribute("data-src") === url) return;
    _bgmCurrentUrl = url;
    a.setAttribute("data-src", url);
    a.src = url;
    _bgmReady = true;
    if (_bgmWant) a.play().catch(() => {});
  }
  function _bgmInit() {
    _bgmWire();
    const a = _bgmEl();
    if (!a) return;
    if (!a.getAttribute("data-src")) _bgmSetSrc(_bgmCurrentUrl);
    _bgmWant = true;
    const btn = document.getElementById("bgmBtn");
    if (btn) btn.classList.add("show");
    const p = a.play();
    if (p && p.catch) p.catch(() => _bgmSetUi(false));
  }
  window.bgmToggle = function () {
    const a = _bgmEl();
    if (!a) return;
    if (!_bgmReady) _bgmSetSrc(_bgmCurrentUrl);
    if (a.paused) {
      _bgmWant = true;
      a.play().catch(() => {});
    } else {
      _bgmWant = false;
      a.pause();
    }
  };
  document.addEventListener("visibilitychange", () => {
    const a = _bgmEl();
    if (!a) return;
    if (document.hidden) {
      if (!a.paused) a.pause();
    } else if (_bgmWant && _bgmReady) {
      a.play().catch(() => {});
    }
  });

  /* ── Cover Open Sequence, Deep-Red Envelope & Scroll-Responsive Timeline ── */
  let _inviteOpened = false;
  let _timelineWired = false;

  function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function syncCardTimelineDots(list, rows) {
    rows.forEach((row) => {
      const dayEl = row.querySelector(".ev-card-date-row") || row.querySelector(".ev-card-day");
      if (!dayEl) return;
      const rr = row.getBoundingClientRect();
      const dr = dayEl.getBoundingClientRect();
      const centerY = dr.top + dr.height / 2 - rr.top;
      row.style.setProperty("--dot-top", centerY.toFixed(1) + "px");
    });

    const listRect = list.getBoundingClientRect();
    const dotCenters = rows.map((row) => {
      const dot = row.querySelector(".tl-dot");
      if (!dot) return row.getBoundingClientRect().top + 140 - listRect.top;
      const dr = dot.getBoundingClientRect();
      return dr.top + dr.height / 2 - listRect.top;
    });

    const trackTop = Math.round(dotCenters[0]);
    const trackHeight = Math.max(1, Math.round(dotCenters[dotCenters.length - 1] - trackTop));
    list.style.setProperty("--tl-track-top", trackTop + "px");
    list.style.setProperty("--tl-track-height", trackHeight + "px");
    return { listRect, dotCenters, trackTop, trackHeight };
  }

  function updateTimelineProgress(staticMode) {
    const list = document.getElementById("eventCardsGrid");
    if (!list) return;
    const rows = Array.from(list.querySelectorAll(".ev-tl-row"));
    const fill = document.getElementById("tlTrackFill");
    if (!rows.length || !fill) return;

    const { listRect, dotCenters, trackTop, trackHeight } = syncCardTimelineDots(list, rows);

    if (staticMode) {
      rows.forEach((el) => el.classList.remove("is-active"));
      list.style.setProperty("--tl-progress", "1");
      list.dataset.fillPx = String(trackHeight);
      return;
    }

    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const midY = vh * 0.5;
    const firstRect = rows[0].getBoundingClientRect();
    const lastRect = rows[rows.length - 1].getBoundingClientRect();

    let activeIdx = -1;
    if (firstRect.top <= vh * 0.85) {
      if (lastRect.bottom < vh * 0.16) {
        activeIdx = rows.length - 1;
      } else {
        let bestDist = Infinity;
        rows.forEach((el, idx) => {
          const dotViewportY = listRect.top + dotCenters[idx];
          const dist = Math.abs(dotViewportY - midY);
          if (dist < bestDist) {
            bestDist = dist;
            activeIdx = idx;
          }
        });
      }
    }

    rows.forEach((el, idx) => {
      const shouldBeActive = idx === activeIdx;
      const wasActive = el.classList.contains("is-active");
      if (shouldBeActive && !wasActive) el.classList.add("is-active");
      else if (!shouldBeActive && wasActive) el.classList.remove("is-active");
    });

    const fillPx = activeIdx >= 0 ? Math.max(0, Math.round(dotCenters[activeIdx] - trackTop)) : 0;
    const fillProgress = trackHeight > 0 ? Math.max(0, Math.min(1, fillPx / trackHeight)) : 0;
    list.style.setProperty("--tl-progress", fillProgress.toFixed(4));
    list.dataset.fillPx = String(fillPx);
  }

  function setupTimelineScroll(reduced) {
    updateTimelineProgress(reduced);
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => updateTimelineProgress(reduced)).catch(() => {});
    }
    const grid = document.getElementById("eventCardsGrid");
    if (grid) {
      grid.querySelectorAll("img").forEach((img) => {
        if (!img.complete) img.addEventListener("load", () => updateTimelineProgress(reduced), { once: true });
      });
      if ("ResizeObserver" in window) {
        const ro = new ResizeObserver(() => updateTimelineProgress(prefersReducedMotion()));
        ro.observe(grid);
      }
    }
    if (_timelineWired || reduced) return;
    _timelineWired = true;
    let rafId = 0;
    const scheduleUpdate = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        updateTimelineProgress(prefersReducedMotion());
      });
    };
    window.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate, { passive: true });
  }

  function setupScrollObservers(reduced) {
    const letterSheet = document.getElementById("letterSheet");
    const coupleWrap = document.getElementById("letterCoupleWrap");
    const cdWrap = document.getElementById("cdWrap");
    const venue = document.getElementById("venue");
    const stitch = document.getElementById("venueStitch");
    const families = document.getElementById("families");
    const closing = document.getElementById("closingPanel");
    const motifs = Array.from(document.querySelectorAll(".motif-div"));
    const evCards = Array.from(document.querySelectorAll("#eventCardsGrid .ev-card"));

    setupTimelineScroll(reduced);

    const showAllNow = () => {
      document.querySelectorAll(".reveal").forEach((el) => el.classList.add("on"));
      motifs.forEach((el) => el.classList.add("on"));
      evCards.forEach((el) => el.classList.add("in-view"));
      if (letterSheet) letterSheet.classList.add("letter-reveal", "petals-release");
      if (coupleWrap) coupleWrap.classList.add("on");
      if (cdWrap) cdWrap.classList.add("on");
      if (venue) venue.classList.add("venue-entered");
      if (stitch) stitch.classList.add("stitched");
      if (families) families.classList.add("on");
      if (closing) closing.classList.add("closing-on");
    };

    if (reduced || !("IntersectionObserver" in window)) {
      showAllNow();
      return;
    }

    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          const el = e.target;
          if (el.id === "venueStitch") {
            el.classList.add("stitched");
          } else if (el.id === "venue") {
            el.classList.add("venue-entered");
          } else if (el.id === "closingPanel") {
            el.classList.add("closing-on");
          } else if (el.classList.contains("ev-card")) {
            el.classList.add("in-view");
          } else {
            el.classList.add("on");
          }
          io.unobserve(el);
        }),
      { threshold: 0.14 }
    );

    document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
    [coupleWrap, cdWrap, venue, stitch, families, closing, ...motifs, ...evCards].forEach((el) => {
      if (el) io.observe(el);
    });
  }

  window.openInvite = function () {
    try { _bgmInit(); } catch {}
    if (_inviteOpened) return;
    _inviteOpened = true;

    const reduced = prefersReducedMotion();
    const landing = document.getElementById("landing");
    const letterSheet = document.getElementById("letterSheet");
    const openBtn = document.getElementById("openInviteBtn");
    const sealBtn = document.getElementById("envSealBtn");

    if (reduced) {
      document.documentElement.classList.remove("covered");
      document.body.style.overflow = "";
      window.scrollTo(0, 0);
      if (landing) landing.classList.add("gone", "torn");
      setupScrollObservers(true);
      return;
    }

    // 1. Crisp 150ms inward press response on tap, then lift envelope flap from its fold (60ms)
    if (openBtn) openBtn.classList.add("pressing");
    if (sealBtn) sealBtn.classList.add("pressing");
    setTimeout(() => {
      if (openBtn) openBtn.classList.remove("pressing");
      if (sealBtn) sealBtn.classList.remove("pressing");
      if (landing) landing.classList.add("env-opening");
    }, 60);

    // 2. Slide cream invitation out from inside the open pocket (210ms)
    setTimeout(() => {
      if (landing) landing.classList.add("env-card-out");
    }, 210);

    // 3. Settle paper sheet & reveal NT monogram -> Bismillah -> names in order (~1.22s total)
    setTimeout(() => {
      document.documentElement.classList.remove("covered");
      document.body.style.overflow = "";
      window.scrollTo(0, 0);
      if (landing) {
        landing.classList.add("gone");
        setTimeout(() => { landing.classList.add("torn"); }, 420);
      }
      if (letterSheet) letterSheet.classList.add("letter-reveal", "petals-release");
      setupScrollObservers(false);
    }, 600);
  };

  /* ── RSVP Reply Card (Private, edit in place, IST midnight cutoff) ────── */
  const RSVP_TOKEN_STORAGE = "dw_nahida_tariq_rsvp_token_v1";
  let attending = true;
  let existingRsvp = null;
  let isEditingRsvp = false;
  let serverRsvpClosed = false;

  function renderRsvpEvents() {
    const container = document.getElementById("rsvpEventsContainer");
    if (!container) return;
    const events =
      Array.isArray(RSVP_CFG.events) && RSVP_CFG.events.length
        ? RSVP_CFG.events
        : [{ name: "Nikkah", sub: `${EVENT.dateDisplay || ""} · ${VENUE.address || ""}` }];
    container.innerHTML = events
      .map(
        (ev, idx) => `
      <div class="event-pick${idx === 0 ? " active" : ""}">
        <label class="chk">
          <input type="checkbox" class="ev-check" value="${esc(ev.name)}"${idx === 0 ? " checked" : ""}>
          <span class="chk-title">${esc(ev.name)}<span class="chk-sub">${esc(ev.sub || "")}</span></span>
        </label>
        <div class="ev-count" style="display:${idx === 0 ? "flex" : "none"}">
          <span class="ev-count-lbl">NO. OF GUESTS</span>
          <div class="mini-counter">
            <button type="button" class="cnt-minus" aria-label="Decrease guests">−</button>
            <span class="mini-count">1</span>
            <button type="button" class="cnt-plus" aria-label="Increase guests">+</button>
          </div>
        </div>
      </div>`
      )
      .join("");

    container.querySelectorAll(".ev-check").forEach((cb) => {
      cb.addEventListener("change", () => {
        const pick = cb.closest(".event-pick");
        const cnt = pick.querySelector(".ev-count");
        if (cb.checked) {
          pick.classList.add("active");
          cnt.style.display = "flex";
        } else {
          pick.classList.remove("active");
          cnt.style.display = "none";
          pick.querySelector(".mini-count").textContent = "1";
        }
      });
    });

    container.querySelectorAll(".cnt-minus").forEach((btn) => {
      btn.addEventListener("click", () => evCount(btn, -1));
    });
    container.querySelectorAll(".cnt-plus").forEach((btn) => {
      btn.addEventListener("click", () => evCount(btn, 1));
    });
  }

  function isRsvpDeadlinePassed(overrideNowMs) {
    if (serverRsvpClosed && typeof overrideNowMs !== "number" && !window.__RSVP_TEST_NOW_MS) {
      return true;
    }
    const closeIso = RSVP_CFG.deadlineCloseIso || "2027-03-27T00:00:00+05:30";
    const closeMs = Date.parse(closeIso);
    if (Number.isNaN(closeMs)) return false;
    const now = typeof overrideNowMs === "number"
      ? overrideNowMs
      : typeof window.__RSVP_TEST_NOW_MS === "number"
      ? window.__RSVP_TEST_NOW_MS
      : Date.now();
    return now >= closeMs;
  }

  function syncRsvpDeadlineUI(overrideNowMs) {
    const closed = isRsvpDeadlinePassed(overrideNowMs);
    const form = document.getElementById("rsvpForm");
    const closedBox = document.getElementById("rsvpClosedBox");
    const editBtn = document.getElementById("exEditBtn");
    const existingBox = document.getElementById("rsvpExisting");
    if (closed) {
      if (form) form.style.display = "none";
      if (editBtn) editBtn.style.display = "none";
      if (closedBox && (!existingBox || !existingBox.classList.contains("show"))) {
        closedBox.classList.add("show");
      }
    } else {
      if (closedBox) closedBox.classList.remove("show");
      if (editBtn) editBtn.style.display = "block";
      if (form && (!existingBox || !existingBox.classList.contains("show"))) {
        form.style.display = "block";
      }
    }
    return closed;
  }
  window.__syncRsvpDeadlineUI = syncRsvpDeadlineUI;

  function getStoredRsvpToken() {
    try { return localStorage.getItem(RSVP_TOKEN_STORAGE) || ""; } catch { return ""; }
  }
  function setStoredRsvpToken(token) {
    try {
      if (token) localStorage.setItem(RSVP_TOKEN_STORAGE, token);
      else localStorage.removeItem(RSVP_TOKEN_STORAGE);
    } catch {}
  }

  window.setAttending = function (val) {
    attending = val;
    document.getElementById("attendYes").classList.toggle("active", val);
    document.getElementById("attendNo").classList.toggle("active", !val);
    document.getElementById("fullForm").style.display = val ? "block" : "none";
  };

  function evCount(btn, delta) {
    const s = btn.parentElement.querySelector(".mini-count");
    const n = parseInt(s.textContent, 10) || 1;
    s.textContent = String(Math.max(1, Math.min(20, n + delta)));
  }

  function showExistingRsvp(r) {
    existingRsvp = r;
    document.getElementById("rsvpForm").style.display = "none";
    document.getElementById("success").classList.remove("show");
    document.getElementById("rsvpClosedBox").classList.remove("show");
    document.getElementById("rsvpExisting").classList.add("show");

    document.getElementById("exAttending").textContent = r.attending
      ? "Joyfully accepting"
      : "Unable to attend";
    document.getElementById("exTime").textContent = r.time || "—";

    const evRow = document.getElementById("exEventsRow");
    const evBox = document.getElementById("exEvents");
    if (r.attending && r.events && r.events.length) {
      evRow.style.display = "block";
      evBox.innerHTML = r.events
        .map((e) => {
          const n = (r.eventsDetail && r.eventsDetail[e]) || r.members || 1;
          return `<span class="ex-tag">${esc(e)} × ${parseInt(n, 10) || 1}</span>`;
        })
        .join("");
    } else {
      evRow.style.display = "none";
    }

    const msgRow = document.getElementById("exMsgRow");
    const msgEl = document.getElementById("exMsg");
    if (r.message) {
      msgRow.style.display = "block";
      msgEl.textContent = r.message;
    } else {
      msgRow.style.display = "none";
    }

    const sub = document.getElementById("exSubMsg");
    if (sub) sub.textContent = `${r.name}, your reply is recorded privately.`;
    syncRsvpDeadlineUI();
  }

  function setRsvpRetryError(msg) {
    const box = document.getElementById("rsvpRetryBox");
    const msgEl = document.getElementById("rsvpRetryMsg");
    if (!box || !msgEl) return;
    if (msg) {
      msgEl.textContent = msg;
      box.classList.add("show");
    } else {
      msgEl.textContent = "";
      box.classList.remove("show");
    }
  }

  window.editRsvp = function () {
    if (isRsvpDeadlinePassed()) {
      showToast(RSVP_CFG.closedMessage || "RSVPs closed after Friday, 26 March 2027.", true);
      return;
    }
    setRsvpRetryError("");
    isEditingRsvp = true;
    document.getElementById("rsvpExisting").classList.remove("show");
    const suc = document.getElementById("success");
    suc.classList.remove("show", "saved-pop");
    document.getElementById("rsvpForm").style.display = "block";

    if (existingRsvp) {
      const nameInput = document.getElementById("guestNameInput");
      if (nameInput && !GUEST_NAME) nameInput.value = existingRsvp.name || "";
      window.setAttending(Boolean(existingRsvp.attending));
      const detail = existingRsvp.eventsDetail || {};
      const selectedSet = new Set(existingRsvp.events || []);
      document.querySelectorAll(".ev-check").forEach((cb) => {
        const pick = cb.closest(".event-pick");
        const cntBox = pick.querySelector(".ev-count");
        const cntSpan = pick.querySelector(".mini-count");
        const checked = existingRsvp.attending ? selectedSet.has(cb.value) : false;
        cb.checked = checked;
        pick.classList.toggle("active", checked);
        cntBox.style.display = checked ? "flex" : "none";
        cntSpan.textContent = String(detail[cb.value] || 1);
      });
      const msgEl = document.getElementById("guestMsg");
      if (msgEl) msgEl.value = existingRsvp.message || "";
    }
    const btn = document.getElementById("submitBtn");
    if (btn) {
      btn.disabled = false;
      btn.querySelector("span").textContent = existingRsvp ? "Update RSVP" : "Confirm RSVP";
    }
  };

  window.submitRsvp = async function () {
    setRsvpRetryError("");
    if (isRsvpDeadlinePassed()) {
      syncRsvpDeadlineUI();
      showToast(RSVP_CFG.closedMessage || "RSVPs closed after Friday, 26 March 2027.", true);
      return;
    }
    const nameInput = document.getElementById("guestNameInput");
    const name = (GUEST_NAME || (nameInput && nameInput.value.trim()) || "").trim();
    if (!name) {
      showToast("Please enter your name", true);
      if (nameInput) nameInput.focus();
      return;
    }

    const events = [];
    const eventsDetail = {};
    if (attending) {
      let invalidCount = false;
      document.querySelectorAll(".ev-check:checked").forEach((cb) => {
        const ev = cb.value;
        const pick = cb.closest(".event-pick");
        const n = parseInt(pick.querySelector(".mini-count").textContent, 10);
        if (!Number.isFinite(n) || n < 1) invalidCount = true;
        else {
          events.push(ev);
          eventsDetail[ev] = Math.min(20, n);
        }
      });
      if (invalidCount) {
        showToast("Please select a valid guest count (at least 1)", true);
        return;
      }
      if (!events.length) {
        showToast("Please select the ceremony", true);
        return;
      }
    }

    const msgEl = document.getElementById("guestMsg");
    const message = msgEl ? msgEl.value.trim().slice(0, 500) : "";
    const btn = document.getElementById("submitBtn");
    const prevLabel = btn.querySelector("span").textContent;
    btn.disabled = true;
    btn.querySelector("span").textContent = "Sending…";

    try {
      const token = getStoredRsvpToken();
      let res;
      if (isEditingRsvp && existingRsvp && existingRsvp.id && token) {
        res = await apiJson(`/api/rsvp/${encodeURIComponent(existingRsvp.id)}`, {
          method: "PUT",
          headers: { "X-RSVP-Token": token },
          body: JSON.stringify({ name, attending, events, eventsDetail, message })
        });
      } else {
        res = await apiJson("/api/rsvp", {
          method: "POST",
          body: JSON.stringify({ name, attending, events, eventsDetail, message })
        });
        if (res.token) setStoredRsvpToken(res.token);
      }

      setRsvpRetryError("");
      existingRsvp = res.rsvp;
      isEditingRsvp = false;
      document.getElementById("rsvpForm").style.display = "none";
      const suc = document.getElementById("success");
      suc.classList.remove("saved-pop");
      suc.classList.add("show");
      void suc.offsetWidth;
      suc.classList.add("saved-pop");
      document.getElementById("successMsg").textContent = attending
        ? `Thank you, ${name}. We look forward to welcoming you at the Nikkah.`
        : `Thank you, ${name}. You will be remembered in our duas.`;
      showToast("RSVP recorded");
    } catch (err) {
      btn.disabled = false;
      btn.querySelector("span").textContent = prevLabel;
      if (err.status === 403) {
        serverRsvpClosed = true;
        syncRsvpDeadlineUI();
        showToast(err.message || RSVP_CFG.closedMessage || "RSVPs closed after Friday, 26 March 2027.", true);
      } else {
        const msg = err.message || "Could not save your RSVP right now.";
        setRsvpRetryError(`${msg} Your details are still here — tap Retry below to try again.`);
        showToast(msg, true);
      }
    }
  };

  window.viewSavedRsvp = function () {
    if (existingRsvp) showExistingRsvp(existingRsvp);
  };

  async function loadOwnRsvp() {
    const token = getStoredRsvpToken();
    if (!token) return;
    try {
      const res = await apiJson("/api/rsvp/mine", {
        method: "GET",
        headers: { "X-RSVP-Token": token }
      });
      if (res && res.rsvp) showExistingRsvp(res.rsvp);
    } catch {}
  }

  /* ── Wedding Guestbook (Text-only public wishes) ──────────────────────── */
  let _allWishes = [];
  let _wishesShown = 6;
  const WISH_PAGE = 6;

  function renderWishes() {
    const grid = document.getElementById("wgrid");
    if (!grid) return;
    const cnt = document.getElementById("wishCount");
    if (cnt) cnt.textContent = String(_allWishes.length);
    if (!_allWishes.length) {
      grid.innerHTML =
        '<p class="wishes-empty" style="font-style:italic;font-size:17px;color:#5C493E;text-align:center;padding:12px 0">Be the first to write a note for Nahida &amp; Tariq.</p>';
      document.getElementById("loadmore-wrap").style.display = "none";
      return;
    }
    const visible = _allWishes.slice(0, _wishesShown);
    grid.innerHTML = visible.map((w) => wishEntryHtml(w, false)).join("");
    document.getElementById("loadmore-wrap").style.display =
      _allWishes.length > _wishesShown ? "block" : "none";
  }

  function wishEntryHtml(w, isNew) {
    const likes = w.likes || 0;
    let liked = "";
    try { liked = localStorage.getItem("dw_nt_wliked_" + w.id) ? " liked" : ""; } catch {}
    const cls = isNew ? "note-entry wish-entering" : "note-entry";
    let h = `<article class="${cls}" data-key="${esc(w.id)}">
      <div class="note-head">
        <div class="note-author">${esc(w.name)}</div>
        <span class="note-time">${esc(w.time || "")}</span>
      </div>
      <div class="note-msg">${esc(w.msg)}</div>
      <div class="note-foot">
        <button type="button" class="wish-like${liked}" onclick="likeWish('${esc(w.id)}',this)" aria-label="Like note">♥ <span>${likes}</span></button>
      </div>`;
    if (w.reply && w.reply.msg) {
      h += `<div class="wish-reply"><div class="wish-reply-who">${esc(COUPLE_DISPLAY)}</div><div>${esc(w.reply.msg)}</div></div>`;
    }
    h += "</article>";
    return h;
  }

  function prependSingleWish(wish) {
    const grid = document.getElementById("wgrid");
    if (!grid) return;
    const cnt = document.getElementById("wishCount");
    if (cnt) cnt.textContent = String(_allWishes.length);
    const empty = grid.querySelector(".wishes-empty");
    if (empty) empty.remove();
    const tpl = document.createElement("template");
    tpl.innerHTML = wishEntryHtml(wish, true).trim();
    const node = tpl.content.firstElementChild;
    if (node) grid.insertBefore(node, grid.firstChild);
    document.getElementById("loadmore-wrap").style.display =
      _allWishes.length > _wishesShown ? "block" : "none";
  }

  window.loadMore = function () {
    _wishesShown += WISH_PAGE;
    renderWishes();
  };

  window.likeWish = async function (id, btn) {
    try { if (localStorage.getItem("dw_nt_wliked_" + id)) return; } catch {}
    try {
      const res = await apiJson(`/api/wishes/${encodeURIComponent(id)}/like`, { method: "POST", body: "{}" });
      try { localStorage.setItem("dw_nt_wliked_" + id, "1"); } catch {}
      if (btn) {
        btn.classList.add("liked");
        const s = btn.querySelector("span");
        if (s) s.textContent = String(res.likes);
      }
      const found = _allWishes.find((w) => w.id === id);
      if (found) found.likes = res.likes;
    } catch (err) {
      showToast(err.message || "Could not save reaction", true);
    }
  };

  window.submitWish = async function () {
    const nameEl = document.getElementById("wisherName");
    const msgEl = document.getElementById("wisherMsg");
    const name = (nameEl && nameEl.value.trim()) || "";
    const msg = (msgEl && msgEl.value.trim()) || "";
    if (!name || !msg) {
      showToast("Please enter your name and note", true);
      return;
    }
    const btn = document.querySelector(".wfl-submit");
    btn.disabled = true;
    btn.textContent = "Saving…";
    try {
      const res = await apiJson("/api/wishes", {
        method: "POST",
        body: JSON.stringify({ name, msg })
      });
      _allWishes.unshift(res.wish);
      if (!GUEST_NAME && nameEl) nameEl.value = "";
      if (msgEl) msgEl.value = "";
      prependSingleWish(res.wish);
      const ty = document.getElementById("wishThankYou");
      if (ty) {
        ty.hidden = false;
        ty.classList.remove("drawn");
        void ty.offsetWidth;
        ty.classList.add("drawn");
      }
      showToast("Note added to the guestbook");
    } catch (err) {
      showToast(err.message || "Could not save note. Please try again.", true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Sign the guestbook";
    }
  };

  /* ── Printable A4 Formal Invitation PDF (Red Silk Folio Edition) ─────── */
  function loadImg(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function drawJasmineOrnament(ctx, cx, cy, scale, color) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Horizontal stems
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-120, 0);
    ctx.lineTo(-18, 0);
    ctx.moveTo(18, 0);
    ctx.lineTo(120, 0);
    ctx.stroke();

    // Central bud stem + bud
    ctx.beginPath();
    ctx.moveTo(0, 12);
    ctx.lineTo(0, -14);
    ctx.stroke();

    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    ctx.moveTo(0, -28);
    ctx.bezierCurveTo(-8, -19, -8, -10, 0, -5);
    ctx.bezierCurveTo(8, -10, 8, -19, 0, -28);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.stroke();

    // Paired leaves
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(0, -2);
      ctx.bezierCurveTo(dir * 16, -6, dir * 24, -18, dir * 20, -28);
      ctx.bezierCurveTo(dir * 10, -22, dir * 4, -12, 0, -2);
      ctx.globalAlpha = 0.18;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  function buildPdfFromJpegBytes(jpegBytes, pxW, pxH) {
    // 595.28 x 841.89 pt = standard printable A4 portrait
    const ptW = "595.28";
    const ptH = "841.89";
    const enc = new TextEncoder();
    const parts = [];
    const offsets = [0];
    let byteLen = 0;

    const pushBytes = (u8) => {
      parts.push(u8);
      byteLen += u8.length;
    };
    const pushStr = (s) => pushBytes(enc.encode(s));

    pushStr("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

    const startObj = (num) => {
      offsets[num] = byteLen;
      pushStr(`${num} 0 obj\n`);
    };

    startObj(1);
    pushStr("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    startObj(2);
    pushStr("<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

    startObj(3);
    pushStr(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`);

    startObj(4);
    pushStr(`<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`);
    pushBytes(jpegBytes);
    pushStr("\nendstream\nendobj\n");

    const contentStream = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/Im0 Do\nQ\n`;
    startObj(5);
    pushStr(`<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`);

    const xrefStart = byteLen;
    pushStr("xref\n0 6\n0000000000 65535 f \n");
    for (let i = 1; i <= 5; i++) {
      pushStr(String(offsets[i]).padStart(10, "0") + " 00000 n \n");
    }
    pushStr(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

    return new Blob(parts, { type: "application/pdf" });
  }

  window.downloadInvitationPdf = async function (e) {
    if (e) e.preventDefault();
    showToast("Preparing printable invitation PDF…");
    try {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
    } catch {}

    const W = 1654;
    const H = 2339;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    // 1. Deep bridal-red folio border matte (#781D2D)
    ctx.fillStyle = "#781D2D";
    ctx.fillRect(0, 0, W, H);

    // 2. Champagne beige letter margin (#EADCC6) + softened Warm Ivory sheet (#FAF5EB)
    ctx.fillStyle = "#EADCC6";
    ctx.beginPath();
    ctx.roundRect(46, 46, W - 92, H - 92, 22);
    ctx.fill();
    ctx.fillStyle = "#FAF5EB";
    ctx.beginPath();
    ctx.roundRect(74, 74, W - 148, H - 148, 18);
    ctx.fill();

    // 3. Antique gold inner frame lines (#B39663)
    ctx.strokeStyle = "#B39663";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.roundRect(86, 86, W - 172, H - 172, 14);
    ctx.stroke();
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(102, 102, W - 204, H - 204, 10);
    ctx.stroke();

    const [monoImg, venueImg] = await Promise.all([
      loadImg(MONOGRAM_URL),
      loadImg(VENUE.artworkUrl || "assets/venue.webp")
    ]);

    ctx.textAlign = "center";

    // Monogram at top center (preserve aspect ratio & transparency)
    if (monoImg) {
      const mW = 204;
      const mH = (mW * (monoImg.naturalHeight || 1199)) / (monoImg.naturalWidth || 1312);
      ctx.drawImage(monoImg, (W - mW) / 2, 142, mW, mH);
    }

    // Arabic Bismillah
    ctx.fillStyle = "#781D2D";
    ctx.font = '400 44px "Amiri", Georgia, serif';
    ctx.fillText(CFG.bismillahText || "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ", W / 2, 396);

    // Together with their families,
    ctx.fillStyle = "#5C493E";
    ctx.font = 'italic 34px "Cormorant Garamond", Georgia, serif';
    ctx.fillText(COUPLE.heroEyebrow || "Together with their families,", W / 2, 474);

    // Couple Names (serif, Nahida first, calligraphic ampersand)
    ctx.fillStyle = "#781D2D";
    ctx.font = '500 66px "Cormorant Garamond", Georgia, serif';
    ctx.fillText(BRIDE_NAME.toUpperCase(), W / 2, 566);

    ctx.fillStyle = "#B39663";
    ctx.font = '400 74px "Mrs Saint Delafield", cursive';
    ctx.fillText("&", W / 2, 628);

    ctx.fillStyle = "#781D2D";
    ctx.font = '500 66px "Cormorant Garamond", Georgia, serif';
    ctx.fillText(GROOM_NAME.toUpperCase(), W / 2, 702);

    ctx.fillStyle = "#362820";
    ctx.font = 'italic 36px "Cormorant Garamond", Georgia, serif';
    ctx.fillText(COUPLE.invitationLine || "invite you to join them for their Nikkah.", W / 2, 766);

    drawJasmineOrnament(ctx, W / 2, 830, 1.35, "#B39663");

    // Dates
    ctx.fillStyle = "#781D2D";
    ctx.font = '600 42px "Cormorant Garamond", Georgia, serif';
    ctx.fillText(EVENT.dateDisplay || "Tuesday, 6 April 2027", W / 2, 912);

    ctx.fillStyle = "#362820";
    ctx.font = '400 36px "Amiri", Georgia, serif';
    ctx.fillText(EVENT.hijriDateDisplay || "٢٩ شوال ١٤٤٨ هـ", W / 2, 972);

    // Al Saj Watercolour band (soft curved corners & blend onto warm ivory)
    if (venueImg && venueImg.naturalWidth > 0) {
      const targetW = 920;
      const targetH = Math.min(Math.round((targetW * venueImg.naturalHeight) / venueImg.naturalWidth), 520);
      const vx = Math.round((W - targetW) / 2);
      const vy = 1012;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(vx, vy, targetW, targetH, 24);
      ctx.clip();
      ctx.globalAlpha = 0.92;
      ctx.drawImage(venueImg, vx, vy, targetW, targetH);
      const vFade = ctx.createLinearGradient(0, vy, 0, vy + targetH);
      vFade.addColorStop(0, "rgba(250,245,235,0.85)");
      vFade.addColorStop(0.14, "rgba(250,245,235,0)");
      vFade.addColorStop(0.86, "rgba(250,245,235,0)");
      vFade.addColorStop(1, "rgba(250,245,235,0.9)");
      ctx.fillStyle = vFade;
      ctx.fillRect(vx, vy, targetW, targetH);
      const hFade = ctx.createLinearGradient(vx, 0, vx + targetW, 0);
      hFade.addColorStop(0, "rgba(250,245,235,0.9)");
      hFade.addColorStop(0.1, "rgba(250,245,235,0)");
      hFade.addColorStop(0.9, "rgba(250,245,235,0)");
      hFade.addColorStop(1, "rgba(250,245,235,0.9)");
      ctx.fillStyle = hFade;
      ctx.fillRect(vx, vy, targetW, targetH);
      ctx.restore();
    }

    // Venue & Programme
    ctx.fillStyle = "#781D2D";
    ctx.font = '600 40px "Cormorant Garamond", Georgia, serif';
    ctx.fillText(VENUE.name || "Al Saj International Convention Center", W / 2, 1590);

    ctx.fillStyle = "#5C493E";
    ctx.font = 'italic 32px "Cormorant Garamond", Georgia, serif';
    ctx.fillText(VENUE.shortLocation || "Trivandrum", W / 2, 1636);

    // Programme hairlines
    ctx.strokeStyle = "rgba(179,150,99,0.65)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(420, 1672);
    ctx.lineTo(W - 420, 1672);
    ctx.moveTo(420, 1848);
    ctx.lineTo(W - 420, 1848);
    ctx.stroke();

    ctx.fillStyle = "#362820";
    ctx.font = '400 30px "Cormorant Garamond", Georgia, serif';
    ctx.fillText("11:00 AM  ·  Guests are welcome", W / 2, 1720);

    ctx.fillStyle = "#781D2D";
    ctx.font = '600 38px "Cormorant Garamond", Georgia, serif';
    ctx.fillText("12:00 noon  ·  Nikkah", W / 2, 1774);

    ctx.fillStyle = "#362820";
    ctx.font = 'italic 30px "Cormorant Garamond", Georgia, serif';
    ctx.fillText("Lunch follows the ceremony.", W / 2, 1824);

    // Facing Families Dedications
    const bride = FAM.bride || {};
    const groom = FAM.groom || {};
    const leftX = W * 0.305;
    const rightX = W * 0.695;

    ctx.strokeStyle = "rgba(179,150,99,0.5)";
    ctx.beginPath();
    ctx.moveTo(W / 2, 1906);
    ctx.lineTo(W / 2, 2068);
    ctx.stroke();

    ctx.fillStyle = "#781D2D";
    ctx.font = '600 32px "Cormorant Garamond", Georgia, serif';
    ctx.fillText(bride.fullName || BRIDE_NAME, leftX, 1938);
    ctx.fillText(groom.fullName || GROOM_NAME, rightX, 1938);

    const drawWrappedLines = (text, x, startY, maxW, lineH) => {
      const words = String(text || "").split(/\s+/).filter(Boolean);
      const lines = [];
      let cur = "";
      for (const w of words) {
        const next = cur ? `${cur} ${w}` : w;
        if (ctx.measureText(next).width > maxW && cur) {
          lines.push(cur);
          cur = w;
        } else {
          cur = next;
        }
      }
      if (cur) lines.push(cur);
      lines.forEach((ln, idx) => ctx.fillText(ln, x, startY + idx * lineH));
      return startY + Math.max(1, lines.length) * lineH;
    };

    ctx.fillStyle = "#362820";
    ctx.font = '400 21.5px "Cormorant Garamond", Georgia, serif';
    const bEndY = drawWrappedLines(
      bride.relationLine || "Daughter of Mohammed Ali Noon Bava and Shakkeela NoonBava",
      leftX,
      1978,
      580,
      29
    );
    const gEndY = drawWrappedLines(
      groom.relationLine || "Son of Haneefa Rahim and Safeela Rahim",
      rightX,
      1978,
      580,
      29
    );

    ctx.fillStyle = "#5C493E";
    ctx.font = 'italic 22px "Cormorant Garamond", Georgia, serif';
    ctx.fillText(bride.address || "EVRA 540, Bin House, Jagathy, Trivandrum.", leftX, Math.max(bEndY, gEndY) + 8);
    ctx.fillText(groom.address || "Manacaud, Trivandrum.", rightX, Math.max(bEndY, gEndY) + 8);

    // Dress code & RSVP Deadline footer line
    ctx.fillStyle = "#781D2D";
    ctx.font = '500 22px "Jost", sans-serif';
    ctx.fillText(
      (RSVP_CFG.deadlineDisplay || "Kindly respond by Friday, 26 March 2027.").toUpperCase(),
      W / 2,
      2134
    );

    ctx.fillStyle = "#5C493E";
    ctx.font = 'italic 26px "Cormorant Garamond", Georgia, serif';
    ctx.fillText(FOOTER.closingMessage || "With love from both our families.", W / 2, 2188);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.93);
    const b64 = dataUrl.split(",")[1];
    const binStr = atob(b64);
    const jpegBytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) jpegBytes[i] = binStr.charCodeAt(i);

    const pdfBlob = buildPdfFromJpegBytes(jpegBytes, W, H);
    const url = URL.createObjectURL(pdfBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = MEDIA.invitationCardFilename || "Nahida-Bava-and-Tariq-Rahim-Nikkah-Invitation.pdf";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast("Printable PDF downloaded");
  };

  /* ── Load Public State ────────────────────────────────────────────────── */
  async function loadPublicState() {
    try {
      const state = await apiJson("/api/public/state", { method: "GET" });
      _allWishes = Array.isArray(state.wishes) ? state.wishes : [];
      serverRsvpClosed = Boolean(state.rsvpClosed);
      renderWishes();
      syncRsvpDeadlineUI();
      if (state.bgmTrack && state.bgmTrack.url) {
        _bgmSetSrc(state.bgmTrack.url);
      }
    } catch {
      _allWishes = [];
      renderWishes();
      syncRsvpDeadlineUI();
    }
  }

  /* ── Guest Personalization (?guest=Name) ──────────────────────────────── */
  const urlParams = new URLSearchParams(window.location.search);
  const GUEST_NAME = (urlParams.get("guest") || "").trim();

  function applyGuestPersonalization() {
    if (!GUEST_NAME) return;
    const lg = document.getElementById("landingGuest");
    if (lg) lg.textContent = `Dear ${GUEST_NAME},`;
    const rg = document.getElementById("rsvpGreet");
    if (rg) rg.textContent = `${GUEST_NAME}, we would be honoured by your presence`;
    const nf = document.getElementById("nameField");
    if (nf) nf.style.display = "none";
    const wName = document.getElementById("wisherName");
    if (wName) wName.value = GUEST_NAME;
  }

  /* ── Init on DOMContentLoaded ─────────────────────────────────────────── */
  if ("scrollRestoration" in history) {
    try { history.scrollRestoration = "manual"; } catch {}
  }

  document.addEventListener("DOMContentLoaded", async () => {
    window.__dwInitOk = true;
    const reduced = prefersReducedMotion();
    document.documentElement.classList.add("covered");
    if (!reduced) {
      document.documentElement.classList.add("js-motion");
    } else {
      // Pre-reveal all sections immediately while letting the opening tap take the guest straight to the letter
      setupScrollObservers(true);
    }
    window.scrollTo(0, 0);
    applyConfigToDom();
    applyGuestPersonalization();
    startCountdown();
    syncRsvpDeadlineUI();

    const cardBtn = document.getElementById("cardDownloadBtn");
    if (cardBtn) cardBtn.addEventListener("click", window.downloadInvitationPdf);

    await Promise.all([loadPublicState(), loadOwnRsvp()]);
  });
})();
