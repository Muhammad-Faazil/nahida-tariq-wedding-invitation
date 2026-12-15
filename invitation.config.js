/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  CLIENT INVITATION CONFIGURATION — Nahida Bava & Tariq Rahim (Nikkah)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  Edit this single file for client-facing text, dates, schedule, venue,
 *  family details, dress code, RSVP settings, and music.
 *
 *  ITEMS FLAGGED FOR CLIENT CONFIRMATION BEFORE PUBLISHING:
 *   1. event.hijriDateDisplay ("٢٩ شوال ١٤٤٨ هـ") — confirm exact Hijri date with both families.
 *   2. venue.artworkUrl ("assets/venue.webp") — confirm exact hall depiction with client.
 *   3. rsvp.events — configured as Nikkah-only RSVP (confirm if separate counts for all 4 events are needed later).
 *   4. .env RSVP_NOTIFY_EMAIL — replace temporary notification email with client's email (+ Resend sender).
 *
 *  Security note:
 *   - Do NOT put ADMIN_PIN or API secrets in this file.
 *   - Admin access is restricted to /admin (or /admin.html) and .env / Vercel env vars.
 */
window.INVITATION_CONFIG = {
  /* ── Page & Domain Security ────────────────────────────────────────────── */
  site: {
    title: "Nahida Bava & Tariq Rahim — Nikkah · 6 April 2027",
    description:
      "Together with their families, Nahida Bava & Tariq Rahim invite you to join them for their Nikkah on Tuesday, 6 April 2027 at Al Saj International Convention Center, Trivandrum.",
    siteName: "Nahida Bava & Tariq Rahim — Nikkah",
    ogImage: "assets/og-nahida-tariq.png",
    /* Hostnames allowed to render the deployed invitation. */
    allowedHosts: ["localhost", "127.0.0.1", ".vercel.app"],
    /* Exact HTTP local-network origins + private LAN IPv4 permitted during HTTP dev only.
       Ignored over HTTPS so deployed domain restrictions remain intact. */
    localPreviewOrigins: [
      "http://192.168.1.78:3000",
      "http://192.168.1.78:5500",
      "http://192.168.0.105:5500",
      "http://192.168.0.105:3000"
    ],
    allowPrivateLanHttp: true
  },

  photoFree: true,
  showBismillah: true,
  bismillahText: "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ",

  /* ── Couple Details (Nahida Bava ALWAYS first) ─────────────────────────── */
  couple: {
    brideFirstName: "Nahida Bava",
    groomFirstName: "Tariq Rahim",
    brideInitial: "N",
    groomInitial: "T",
    initials: "NT",
    heroEyebrow: "Together with their families,",
    invitationLine: "invite you to join them for their Nikkah.",
    tagline: "Your presence and duas would mean so much to us."
  },

  /* ── Event Date, Hijri Date & Countdown (Asia/Kolkata) ─────────────────── */
  event: {
    type: "Nikkah",
    calendarTitle: "Nahida Bava & Tariq Rahim — Nikkah",
    dateDisplay: "Tuesday, 6 April 2027",
    dateCompact: "06 · 04 · 2027",
    /* PROVISIONAL — confirm exact Hijri date with both families before publishing */
    hijriDateDisplay: "٢٩ شوال ١٤٤٨ هـ",
    /* Countdown & .ics start: 6 April 2027 at 11:00 AM IST (+05:30) */
    startIso: "2027-04-06T11:00:00+05:30",
    /* Empty end time — omitted from downloaded .ics calendar file */
    endIso: "",
    countdownPrefix: "Inshallah in",
    countupEnabled: true,
    countupPrefix: "Blessed together"
  },

  /* ── Wedding Timeline, Individual Event Cards & Detail Panels (Single Source) ─ */
  venue: {
    eyebrow: "Wedding Timeline",
    monthHeader: "April 2027",
    cardsHeading: "Celebrations",
    name: "Al Saj International Convention Center",
    shortLocation: "Trivandrum",
    address: "Al Saj International Convention Center, Trivandrum",
    mapsUrl: "https://maps.app.goo.gl/mSBtvd9M39xbJdez9?g_st=iw",
    timeline: [
      {
        id: "arikuth",
        day: "04",
        month: "April",
        year: "2027",
        monthYear: "April 2027",
        weekday: "Sunday",
        title: "Arikuth Kalyaanam",
        time: "6:30 PM",
        location: "Bride's Residence",
        note: "",
        dressCode: {
          heading: "Attire",
          lines: [
            "Girls: Pattu saree",
            "Boys: Mundu and shirt"
          ],
          note: "Colours shown are illustrative — wear any shade you like.",
          imageUrl: "assets/arikuth-attire.webp",
          imageAlt: "Illustration showing Pattu saree for girls and Mundu and shirt for boys"
        },
        details: ["6:30 PM"],
        headerTheme: "rice-stalks",
        themeVariant: "ivory",
        ctaLabel: "View Invitation"
      },
      {
        id: "mehendi",
        day: "05",
        month: "April",
        year: "2027",
        monthYear: "April 2027",
        weekday: "Monday",
        title: "Mehendi",
        time: "6:30 PM",
        location: "Golf Links",
        note: "",
        dressCode: {
          heading: "Dress code",
          label: "Any shades of green",
          swatches: [
            { color: "#C5D4B8", label: "Light sage" },
            { color: "#93AB82", label: "Sage green" },
            { color: "#688255", label: "Leaf green" },
            { color: "#4B5D38", label: "Olive green" },
            { color: "#274128", label: "Deep green" }
          ]
        },
        details: ["6:30 PM · Golf Links"],
        headerTheme: "henna-vines",
        themeVariant: "ivory",
        ctaLabel: "View Invitation"
      },
      {
        id: "nikkah",
        day: "06",
        month: "April",
        year: "2027",
        monthYear: "April 2027",
        weekday: "Tuesday",
        title: "Nikkah",
        emphasis: true,
        time: "12:00 noon",
        location: "Al Saj International Convention Center, Trivandrum",
        note: "Guests are welcome from 11:00 AM. Lunch follows the ceremony.",
        details: [
          "12:00 noon",
          "Al Saj International Convention Center, Trivandrum",
          "Guests are welcome from 11:00 AM. Lunch follows the ceremony."
        ],
        headerTheme: "nikkah-monogram",
        themeVariant: "double-gold",
        ctaLabel: "View Invitation",
        mapsUrl: "https://maps.app.goo.gl/mSBtvd9M39xbJdez9?g_st=iw",
        hasCalendar: true
      },
      {
        id: "reception",
        day: "07",
        month: "April",
        year: "2027",
        monthYear: "April 2027",
        weekday: "Wednesday",
        title: "Reception",
        time: "6:00 PM",
        location: "Al Saj Arena",
        note: "",
        dressCode: {
          modalOnly: true,
          wide: true,
          heading: "Dress Code",
          imageUrl: "assets/reception-attire.webp",
          imageAlt: "Reception attire inspiration featuring three couples in saree, gown, fusion wear, and smart casual suits",
          lines: [
            "Men: Smart casual suits or tailored trousers with stylish shirts and blazers.",
            "Women: Elegant sarees, designer gowns or contemporary fusion wear."
          ]
        },
        details: ["6:00 PM · Al Saj Arena"],
        headerTheme: "evening-strands",
        themeVariant: "maroon",
        ctaLabel: "View Invitation"
      }
    ],
    schedule: [
      { time: "11:00 AM", label: "Guests are welcome" },
      { time: "12:00 noon", label: "Nikkah", emphasis: true },
      { time: "", label: "Lunch follows the ceremony." }
    ]
  },

  /* ── Our Families (Text-only dedications, Bride first, exact spellings) ── */
  families: {
    eyebrow: "Our Families",
    bride: {
      fullName: "Nahida Bava",
      relationLine: "Daughter of Mohammed Ali Noon Bava and Shakeela Noon Bava",
      address: "EVRA 540, Bin House, Jagathy, Trivandrum."
    },
    groom: {
      fullName: "Tariq Rahim",
      relationLine: "Son of Haneefa Rahim and Safeela Rahim",
      address: "Manacaud, Trivandrum."
    }
  },

  /* ── Dress Code (Separate 5-colour guest palette only) ─────────────────── */
  dressCode: {
    eyebrow: "Dress Code",
    lede: "We’d love to see you in any of these shades.",
    swatches: [
      { color: "#68101D", label: "Burgundy", outline: "rgba(54,40,32,0.18)" },
      { color: "#4B4D2D", label: "Olive Green", outline: "rgba(54,40,32,0.18)" },
      { color: "#B18A50", label: "Antique Gold", outline: "rgba(54,40,32,0.18)" },
      { color: "#EFE6D4", label: "Warm Ivory", outline: "rgba(54,40,32,0.45)" },
      { color: "#2B2823", label: "Charcoal", outline: "rgba(54,40,32,0.18)" }
    ]
  },

  /* ── Folio Artwork, Cat-Free Monogram & Printable PDF ───────────────────── */
  media: {
    monogramGoldUrl: "assets/nt_monogram.png",
    monogramUrl: "assets/nt_monogram.png",
    invitationCardFilename: "Nahida-Bava-and-Tariq-Rahim-Nikkah-Invitation.pdf"
  },

  /* ── Background Music ──────────────────────────────────────────────────── */
  music: {
    defaultUrl: "assets/bgm.mp3",
    title: "Background Music"
  },

  /* ── RSVP Configuration (Closes at midnight beginning 27 March 2027 IST) ─ */
  rsvp: {
    eyebrow: "Reply Card",
    title: "RSVP",
    deadlineDisplay: "Kindly respond by Friday, 26 March 2027.",
    deadlineCloseIso: "2027-03-27T00:00:00+05:30",
    closedMessage: "RSVPs closed after Friday, 26 March 2027.",
    /* Nahida's WhatsApp contact */
    whatsappNumber: "+917736489177",
    whatsappButtonLabel: "Contact on WhatsApp",
    events: [
      {
        name: "Nikkah",
        sub: "Tuesday, 6 April 2027 · 11:00 AM Guests Welcome · 12:00 noon Nikkah · Lunch follows · Al Saj International Convention Center, Trivandrum"
      }
    ]
  },

  /* ── Guestbook / Written Wishes (Text-only) ────────────────────────────── */
  wishes: {
    eyebrow: "Guestbook",
    title: "A note for Nahida & Tariq",
    subtitle: "Leave a warm wish or prayer in their wedding guestbook.",
    placeholder: "Write a message or dua for Nahida & Tariq…"
  },

  /* ── Closing Panel & Download ──────────────────────────────────────────── */
  footer: {
    closingMessage: "With love from both our families.",
    namesLine: "Nahida Bava & Tariq Rahim",
    datePlaceLine: "Tuesday, 6 April 2027 · Trivandrum",
    cardButtonLabel: "Download Invitation (PDF)"
  }
};
