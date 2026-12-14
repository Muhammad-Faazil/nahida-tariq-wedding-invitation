import { chromium, webkit } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const PORT = 3199;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ADMIN_PIN = process.env.ADMIN_PIN || "2027DEMO";

const localDataDir = path.join(process.cwd(), ".local-data");
if (fs.existsSync(localDataDir)) {
  fs.rmSync(localDataDir, { recursive: true, force: true });
}

const ARTIFACTS_DIR = path.join(process.cwd(), "tests", "artifacts");
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn("node", ["dev-server.js"], {
      env: { ...process.env, PORT: String(PORT), ADMIN_PIN, ALLOW_TEST_CLOCK: "1", GOOGLE_SHEET_ID: "" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let started = false;
    child.stdout.on("data", (d) => {
      if (!started && d.toString().includes("running")) {
        started = true;
        resolve(child);
      }
    });
    child.stderr.on("data", (d) => console.error("[server]", d.toString()));
    child.on("exit", (code) => {
      if (!started) reject(new Error(`Server exited early with code ${code}`));
    });
    setTimeout(() => {
      if (!started) reject(new Error("Server startup timed out"));
    }, 8000);
  });
}

async function checkCleanSourceAndSecurity() {
  console.log("1. Checking source cleanliness, zero-cat & admin-route isolation, auth & IST deadline...");
  const forbiddenShared = [
    "Nadia",
    "Rayan",
    "Aaliyah",
    "Siyad",
    "KTDC",
    "sundowner",
    "Dinner under",
    "digiwed161-sys",
    "yaseen-jumana",
    "faazilgenius@gmail.com",
    "shaazfathima25@gmail.com",
    "919482175616",
    "cats-bouquet",
    "cat-peek",
    "cat-walk",
    "cat-nap",
    "chandelier",
    "curtain-",
    "m45-",
    "m24-",
    "monogram_NT.webp",
    "mirror-nt"
  ];
  for (const file of ["index.html", "invitation-app.js", "admin.html", "invitation.config.js"]) {
    const content = fs.readFileSync(path.join(process.cwd(), file), "utf8");
    for (const term of forbiddenShared) {
      assert.equal(content.includes(term), false, `Found forbidden "${term}" in ${file}`);
    }
  }

  // Admin controls must NOT exist on the public guest invitation
  for (const file of ["index.html", "invitation-app.js"]) {
    const content = fs.readFileSync(path.join(process.cwd(), file), "utf8");
    for (const term of ["adminBtn", "adminPinModal", "enableEditMode", "Visual Editor"]) {
      assert.equal(content.includes(term), false, `Admin trigger "${term}" must not be in guest file ${file}`);
    }
  }

  // Protected admin endpoints must reject unauthenticated requests
  for (const [method, endpoint] of [
    ["GET", "/api/admin/rsvps"],
    ["POST", "/api/admin/rsvps/sync-sheets"],
    ["POST", "/api/admin/rsvps/restore-from-sheet"],
    ["POST", "/api/admin/rsvps/nonexistent_id/sync"],
    ["DELETE", "/api/admin/wishes/nonexistent_id"],
    ["PUT", "/api/admin/texts"],
    ["PUT", "/api/admin/bgm"],
    ["POST", "/api/upload?purpose=admin_audio"]
  ]) {
    const res = await fetch(`${BASE_URL}${endpoint}`, {
      method,
      headers: method === "PUT" ? { "Content-Type": "application/json" } : {},
      body: method === "PUT" ? "{}" : undefined
    });
    assert.equal(res.status, 401, `${method} ${endpoint} should return 401 without auth`);
  }

  const upRes = await fetch(`${BASE_URL}/api/upload?purpose=wish_photo`, { method: "POST" });
  assert.equal(upRes.status, 403, "Photo uploads must be disabled");

  const ogRes = await fetch(`${BASE_URL}/assets/og-nahida-tariq.png`);
  assert.equal(ogRes.status, 200, "WhatsApp OG preview PNG must be served");

  // IST deadline boundaries: 26 March 2027 23:59:59 accepted, 27 March 2027 00:00:00 rejected
  const beforeMidnight = await fetch(`${BASE_URL}/api/rsvp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Now": "2027-03-26T23:59:59+05:30" },
    body: JSON.stringify({
      name: "Boundary Guest",
      attending: true,
      events: ["Nikkah"],
      eventsDetail: { "Nikkah": 2 },
      message: "Just before midnight"
    })
  });
  assert.equal(beforeMidnight.status, 201);
  const created = await beforeMidnight.json();

  const atMidnightNew = await fetch(`${BASE_URL}/api/rsvp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Now": "2027-03-27T00:00:00+05:30" },
    body: JSON.stringify({
      name: "Late Guest",
      attending: true,
      events: ["Nikkah"],
      eventsDetail: { "Nikkah": 1 }
    })
  });
  assert.equal(atMidnightNew.status, 403);

  const atMidnightEdit = await fetch(`${BASE_URL}/api/rsvp/${created.id}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-RSVP-Token": created.token,
      "X-Test-Now": "2027-03-27T00:00:00+05:30"
    },
    body: JSON.stringify({
      name: "Boundary Guest",
      attending: true,
      events: ["Nikkah"],
      eventsDetail: { "Nikkah": 3 }
    })
  });
  assert.equal(atMidnightEdit.status, 403);

  const loginRes = await fetch(`${BASE_URL}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin: ADMIN_PIN })
  });
  const cookie = loginRes.headers.get("set-cookie");
  await fetch(`${BASE_URL}/api/admin/rsvps/${created.id}`, { method: "DELETE", headers: { Cookie: cookie } });

  console.log("   ✓ Cleanliness, route separation, auth, and IST deadline checks passed.");
}

async function checkDomainRestrictions(browser) {
  console.log("\n2. Checking domain allow-list, private LAN dev, and separate /admin route...");
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    ignoreHTTPSErrors: true
  });
  const page = await ctx.newPage();
  const interceptedHosts = new Set(["192.168.1.78", "10.0.0.42", "unauthorized.example.com"]);
  await page.route("**/*", async (route) => {
    const reqUrl = new URL(route.request().url());
    if (interceptedHosts.has(reqUrl.hostname)) {
      const resp = await fetch(`${BASE_URL}${reqUrl.pathname}${reqUrl.search}`);
      const body = Buffer.from(await resp.arrayBuffer());
      await route.fulfill({
        status: resp.status,
        contentType: resp.headers.get("content-type") || "application/octet-stream",
        body
      });
      return;
    }
    await route.continue();
  });

  // Public invite on private LAN (?admin=1 ignored -> shows guest invitation, zero admin prompt)
  await page.goto("http://192.168.1.78:3000/index.html?admin=1", { waitUntil: "networkidle" });
  assert.equal(
    await page.locator("text=This invitation is not authorized for this domain.").isVisible().catch(() => false),
    false
  );
  assert.equal(await page.locator("#openInviteBtn").isVisible(), true);
  assert.equal(await page.locator("#adminPinModal").count(), 0);

  // Another RFC1918 LAN IP works over HTTP
  await page.goto("http://10.0.0.42:3000/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(200);
  assert.equal(
    await page.locator("text=This invitation is not authorized for this domain.").isVisible().catch(() => false),
    false
  );

  // Separate protected /admin route requires login
  await page.goto("http://192.168.1.78:3000/admin", { waitUntil: "networkidle" });
  await page.locator("#pinInput").waitFor({ state: "visible" });
  assert.equal(await page.locator("#dashApp.show").isVisible(), false);

  // Deployed production domains outside allow-list remain blocked
  for (const blockedUrl of ["https://unauthorized.example.com/", "http://unauthorized.example.com/"]) {
    await page.goto(blockedUrl, { waitUntil: "domcontentloaded" });
    await page.locator("text=This invitation is not authorized for this domain.").waitFor({ state: "visible" });
  }
  await ctx.close();
  console.log("   ✓ Private LAN previews allowed; /admin isolated; unauthorized domains blocked.");
}

async function runGuestJourney(browser, label, viewport, isMobile) {
  console.log(`\n3. Running Guest Journey (${label} · ${viewport.width}x${viewport.height})...`);
  const context = await browser.newContext({ viewport, isMobile, acceptDownloads: true });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  let allowSimulated503 = false;
  page.on("console", (m) => {
    if (m.type() === "error") {
      if (allowSimulated503 && m.text().includes("503 (Service Unavailable)")) return;
      consoleErrors.push(m.text());
    }
  });
  page.on("pageerror", (e) => pageErrors.push(e.message));

  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.reload({ waitUntil: "networkidle" });

  // Cover + deep-red envelope + NT seal + jasmine bud + open button checks
  assert.equal(await page.locator("#bismillahL").textContent(), "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ");
  const coverTxt = await page.locator("#landing").textContent();
  assert.match(coverTxt, /Nahida Bava\s*&\s*Tariq Rahim/);
  assert.match(coverTxt, /Tuesday, 6 April 2027/);
  assert.equal((await page.locator("#openInviteBtn").textContent()).trim(), "Open invitation");
  assert.equal(await page.locator("#coverMonogramImg").getAttribute("src"), "assets/nt_monogram.png");
  const sealCheck = await page.evaluate(() => {
    const btn = document.getElementById("envSealBtn");
    const img = document.getElementById("coverMonogramImg");
    const br = btn.getBoundingClientRect();
    const ir = img.getBoundingClientRect();
    return {
      ok: img.complete && img.naturalWidth > 0,
      sealW: br.width,
      padRight: br.right - ir.right,
      padBottom: br.bottom - ir.bottom
    };
  });
  assert.equal(sealCheck.ok, true, "Seal monogram image must load");
  assert.ok(sealCheck.sealW >= 74 && sealCheck.padRight >= 12 && sealCheck.padBottom >= 12, `Seal needs space around jasmine bud: ${JSON.stringify(sealCheck)}`);
  assert.equal(await page.locator("#envSealBtn").isVisible(), true);
  assert.equal(await page.locator("#openInviteBtn").isVisible(), true);
  const coverCheck = await page.evaluate(() => {
    const landing = document.getElementById("landing");
    const env = document.getElementById("folioEnvelope");
    const btn = document.getElementById("openInviteBtn");
    const closedEnv = document.querySelector(".env-img-closed");
    const openEnv = document.getElementById("envOpenImg");
    const curtainCount = document.querySelectorAll(".cover-curtains, .curtain-center, .curtain-left, .curtain-right").length;
    const br = btn.getBoundingClientRect();
    const er = env.getBoundingClientRect();
    return {
      curtainCount,
      landingBg: getComputedStyle(landing).backgroundColor,
      closedOk: Boolean(closedEnv && closedEnv.complete && closedEnv.naturalWidth > 0),
      openSrc: openEnv?.getAttribute("src"),
      openOk: Boolean(openEnv && openEnv.complete && openEnv.naturalWidth > 0),
      btnVisibleInViewport: br.top >= 0 && br.bottom <= window.innerHeight,
      envVisibleInViewport: er.top >= 0 && er.bottom <= window.innerHeight
    };
  });
  assert.equal(coverCheck.curtainCount, 0, "All opening curtains and drapes must be removed");
  assert.equal(coverCheck.landingBg, "rgb(234, 220, 198)", "Opening cover background must be warm beige (#EADCC6)");
  assert.equal(coverCheck.closedOk, true, "Closed envelope must load");
  assert.equal(coverCheck.openSrc, "assets/m53-env-o-nt.webp");
  assert.equal(coverCheck.openOk, true, "Open envelope artwork must preload cleanly");
  assert.equal(coverCheck.btnVisibleInViewport, true, "Open invitation button must be visible without scrolling");
  assert.equal(coverCheck.envVisibleInViewport, true, "Envelope must fit cleanly in initial viewport");
  assert.equal(await page.locator('#landing img[src*="nt_monogram.png"]').count(), 1, "NT monogram should appear once on closed cover");
  assert.equal(await page.locator('link[href*="curtain-"]').count(), 0, "No curtain preload links should remain");

  if (label === "chrome-mobile") {
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-cover.png") });
  }

  // Open envelope invitation (no PIN required) + verify double tap plays once
  await page.locator("#openInviteBtn").dblclick();
  await page.waitForTimeout(1350);
  assert.equal(await page.locator("#letterSheet.letter-reveal.petals-release").count(), 1, "Letter stagger & petals trigger cleanly once");
  assert.equal(await page.locator("#monogramWrap img").getAttribute("src"), "assets/nt_monogram.png");

  // Scroll cleanly so both couple illustration and countdown fade in once on entry
  await page.locator("#cdWrap").scrollIntoViewIfNeeded();
  await page.waitForTimeout(950);

  const coupleCheck = await page.evaluate(() => {
    const wrap = document.getElementById("letterCoupleWrap");
    const img = document.getElementById("letterCoupleImg");
    const tag = document.getElementById("heroTagline");
    const date = document.getElementById("heroDateline");
    const sheet = document.getElementById("letterSheet");
    const wr = wrap?.getBoundingClientRect();
    const ir = img?.getBoundingClientRect();
    const tr = tag?.getBoundingClientRect();
    const dr = date?.getBoundingClientRect();
    const sr = sheet?.getBoundingClientRect();
    return {
      hasOn: Boolean(wrap && wrap.classList.contains("on")),
      src: img?.getAttribute("src"),
      ok: Boolean(img && img.complete && img.naturalWidth > 0),
      pe: img ? getComputedStyle(img).pointerEvents : null,
      betweenWordingAndDate: Boolean(tr && wr && dr && tr.bottom <= wr.top + 4 && wr.bottom <= dr.top + 4),
      trainFitsInsideCard: Boolean(ir && sr && ir.left >= sr.left + 8 && ir.right <= sr.right - 8),
      countOutsideLetter: document.querySelectorAll('img[src*="couple-back-nt"]').length,
      namesOnceInLetter: (sheet?.textContent.match(/Nahida Bava/g) || []).length,
      dateOnceInLetter: (sheet?.textContent.match(/Tuesday, 6 April 2027/g) || []).length
    };
  });
  assert.equal(coupleCheck.hasOn, true, "Couple illustration wrap must fade in on entry");
  assert.ok(coupleCheck.src && coupleCheck.src.startsWith("assets/couple-back-nt."), `Unexpected couple illustration src: ${coupleCheck.src}`);
  assert.equal(coupleCheck.ok, true, "Couple transparent artwork must load cleanly");
  assert.equal(coupleCheck.pe, "none", "Couple illustration must not intercept pointer events");
  assert.equal(coupleCheck.betweenWordingAndDate, true, `Couple must sit between wording and date: ${JSON.stringify(coupleCheck)}`);
  assert.equal(coupleCheck.trainFitsInsideCard, true, `Both figures and bride train must fit inside card: ${JSON.stringify(coupleCheck)}`);
  assert.equal(coupleCheck.countOutsideLetter, 1, "Couple illustration must appear scoped only inside #letter");
  assert.equal(coupleCheck.namesOnceInLetter, 1, "Couple names must appear only once in main invitation");
  assert.equal(coupleCheck.dateOnceInLetter, 1, "Event date must appear only once in main invitation");

  await page.locator("#letter").scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const letterRoses = await page.evaluate(() => {
    const tl = document.querySelector("#letterSheet .letter-rose-tl");
    const br = document.querySelector("#letterSheet .letter-rose-br");
    const cue = document.querySelector("#letterSheet .scroll-cue");
    const secs = document.getElementById("cdLine");
    const mono = document.querySelector("#monogramWrap img");
    const bism = document.getElementById("bismillah");
    const sheet = document.getElementById("letterSheet");
    const bgm = document.getElementById("bgmBtn");
    const tlR = tl?.getBoundingClientRect();
    const brR = br?.getBoundingClientRect();
    const brInk = brR ? { left: brR.left + brR.width * 0.11, top: brR.top + brR.height * 0.06, right: brR.right, bottom: brR.bottom } : null;
    const tlInk = tlR ? { left: tlR.left, top: tlR.top, right: tlR.right - tlR.width * 0.05, bottom: tlR.bottom - tlR.height * 0.09 } : null;
    const cueR = cue?.getBoundingClientRect();
    const secsR = secs?.getBoundingClientRect();
    const monoR = mono?.getBoundingClientRect();
    const bismR = bism?.getBoundingClientRect();
    const shR = sheet?.getBoundingClientRect();
    const bgmR = bgm?.getBoundingClientRect();
    const overlaps = (a, b) => Boolean(a && b && a.right > b.left + 2 && a.left < b.right - 2 && a.bottom > b.top + 2 && a.top < b.bottom - 2);
    return {
      tlOk: Boolean(tl && tl.complete && tl.naturalWidth > 0 && tl.getAttribute("src") === "assets/roses-top-left-D0RRxzlV.webp" && getComputedStyle(tl).pointerEvents === "none"),
      brOk: Boolean(br && br.complete && br.naturalWidth > 0 && br.getAttribute("src") === "assets/roses-bottom-right-C-Wj2fia.webp" && getComputedStyle(br).pointerEvents === "none"),
      tlRatio: tlR && shR ? tlR.width / shR.width : 0,
      brRatio: brR && shR ? brR.width / shR.width : 0,
      clearOfCue: !overlaps(brInk, cueR),
      clearOfCountdown: !overlaps(brInk, secsR),
      tlClearOfMono: !overlaps(tlInk, monoR),
      tlClearOfBism: !overlaps(tlInk, bismR),
      bgmW: bgmR ? bgmR.width : 0,
      bgmAria: bgm ? bgm.getAttribute("aria-label") : "",
      bgmClearOfFlowersAndText: Boolean(
        bgmR &&
        !overlaps(bgmR, tlR) &&
        !overlaps(bgmR, brR) &&
        !overlaps(bgmR, monoR) &&
        !overlaps(bgmR, secsR) &&
        !overlaps(bgmR, cueR)
      )
    };
  });
  assert.equal(letterRoses.tlOk, true, "Letter top-left roses must load cleanly with pointer-events: none");
  assert.equal(letterRoses.brOk, true, "Letter bottom-right roses must load cleanly with pointer-events: none");
  assert.ok(letterRoses.tlRatio >= 0.31 && letterRoses.tlRatio <= 0.44, `TL bouquet should span ~1/3 card width (got ${letterRoses.tlRatio.toFixed(2)})`);
  assert.ok(letterRoses.brRatio >= 0.31 && letterRoses.brRatio <= 0.44, `BR bouquet should span ~1/3 card width (got ${letterRoses.brRatio.toFixed(2)})`);
  assert.equal(letterRoses.clearOfCue, true, `Bottom-right roses must not overlap Scroll cue: ${JSON.stringify(letterRoses)}`);
  assert.equal(letterRoses.clearOfCountdown, true, `Bottom-right roses must not overlap Countdown: ${JSON.stringify(letterRoses)}`);
  assert.equal(letterRoses.tlClearOfMono, true, `Top-left roses must not overlap monogram: ${JSON.stringify(letterRoses)}`);
  assert.equal(letterRoses.tlClearOfBism, true, `Top-left roses must not overlap Bismillah: ${JSON.stringify(letterRoses)}`);
  assert.ok(/mute/i.test(letterRoses.bgmAria || ""), "Music toggle must have an accessible mute/unmute aria-label");
  if (isMobile) {
    assert.ok(letterRoses.bgmW <= 44, `Narrow mobile toggle should be compact speaker icon (got ${letterRoses.bgmW}px)`);
  }
  assert.equal(letterRoses.bgmClearOfFlowersAndText, true, `Music button must be clear of flowers and text: ${JSON.stringify(letterRoses)}`);

  // Music labelled Mute/Play toggle
  await page.locator("#bgmBtn").waitFor({ state: "visible" });
  const bgmSrc = await page.evaluate(() => document.getElementById("bgmAudio")?.src || "");
  assert.ok(bgmSrc.includes("bgm.mp3"), `Background music track must load configured assets/bgm.mp3 (got "${bgmSrc}")`);
  await page.locator("#bgmBtn").click();
  await page.waitForTimeout(100);
  await page.locator("#bgmBtn").click();

  // Horizontal overflow check
  const layout = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth
  }));
  assert.ok(layout.sw <= layout.iw, `Horizontal overflow: ${layout.sw} > ${layout.iw}`);

  // 2. Invitation Letter checks
  const letterTxt = await page.locator("#letter").textContent();
  assert.match(letterTxt, /Together with their families,/);
  assert.match(letterTxt, /Nahida Bava\s*&\s*Tariq Rahim/);
  assert.match(letterTxt, /invite you to join them for their Nikkah\./);
  assert.match(letterTxt, /Your presence and duas would mean so much to us\./);
  assert.match(letterTxt, /Tuesday, 6 April 2027/);
  assert.match(letterTxt, /٢٩ شوال ١٤٤٨ هـ/);
  assert.match(letterTxt, /Scroll for details/);

  // 4-unit serif countdown with equal-width columns and dark-brown labels
  const cdCheck = await page.evaluate(() => {
    const el = document.getElementById("cdLine");
    const units = Array.from(el.querySelectorAll(".cd-unit"));
    const rects = units.map((u) => u.getBoundingClientRect());
    const labels = units.map((u) => u.querySelector(".cd-lbl")?.textContent?.trim());
    const numStyle = getComputedStyle(document.getElementById("cdDays"));
    const widthsEqual = rects.every((r) => Math.abs(r.width - rects[0].width) < 1.5);
    const singleRow = rects.every((r) => Math.abs(r.top - rects[0].top) < 2);
    return {
      count: units.length,
      labels,
      widthsEqual,
      singleRow,
      numFontSize: parseFloat(numStyle.fontSize),
      numColor: numStyle.color,
      numFamily: numStyle.fontFamily,
      scrollW: el.scrollWidth,
      clientW: el.clientWidth
    };
  });
  assert.equal(cdCheck.count, 4, "Countdown must show 4 units");
  assert.deepEqual(cdCheck.labels, ["Days", "Hours", "Minutes", "Seconds"]);
  assert.equal(cdCheck.singleRow, true, "Countdown units must sit in one centred row");
  assert.equal(cdCheck.widthsEqual, true, "Countdown columns must have equal widths");
  assert.ok(cdCheck.numFontSize >= 26, `Countdown numerals should be enlarged serif (got ${cdCheck.numFontSize}px)`);
  assert.equal(cdCheck.numColor, "rgb(120, 29, 45)", "Countdown numerals must be bridal maroon");
  assert.ok(cdCheck.scrollW <= cdCheck.clientW + 2, "Countdown row must not overflow");

  await page.evaluate(() => window.__updateCountdownAt(new Date("2027-04-06T11:05:00+05:30").getTime()));
  assert.equal(await page.locator("#cdHeading").textContent(), "Blessed together");
  await page.evaluate(() => window.__updateCountdownAt());

  if (label === "chrome-mobile") {
    await page.locator("#letterSheet").screenshot({ path: path.join(ARTIFACTS_DIR, "folio-letter-full.png") });
    await page.locator("#letterCoupleWrap").scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-letter.png") });
  } else if (label === "chrome-desktop") {
    await page.locator("#letterCoupleWrap").scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-letter-desktop.png") });
  }

  // 3. Unified 4-Card Wedding Timeline (markers anchored to card date rows, track start->end exact, Nikkah Maps + Calendar)
  const beforeScrollTl = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll("#eventCardsGrid .ev-tl-row"));
    const fillRect = document.getElementById("tlTrackFill").getBoundingClientRect();
    return {
      allVisible: rows.every((el) => parseFloat(getComputedStyle(el).opacity) > 0.9),
      fillPx: fillRect.height || 0
    };
  });
  assert.equal(beforeScrollTl.allVisible, true, "All 4 timeline cards must stay readable before/during scroll");

  await page.locator("#venue").scrollIntoViewIfNeeded();
  await page.waitForTimeout(900);
  assert.equal((await page.locator("#venueEyebrow").textContent()).trim(), "Wedding Timeline");
  assert.equal((await page.locator("#timelineMonth").textContent()).trim(), "April 2027");
  assert.equal(await page.locator("#scheduleList, #venueArtwork, .venue-art-wrap, #venue .day-lantern").count(), 0, "Separate timeline list, venue photo and lanterns must be removed");
  assert.equal(await page.locator("#venueStitch.stitched").count(), 1, "Gold-thread divider stitch must play on venue scroll");

  const timelineCheck = await page.evaluate(() => {
    const grid = document.getElementById("eventCardsGrid");
    const gridRect = grid.getBoundingClientRect();
    const trackRect = grid.querySelector(".tl-track").getBoundingClientRect();
    const rows = Array.from(grid.querySelectorAll(".ev-tl-row"));
    const cards = Array.from(grid.querySelectorAll(".ev-card"));
    const mapsLinks = Array.from(document.querySelectorAll("#venue a[href*='maps.app.goo.gl']"));
    const nikkahMaps = document.querySelectorAll("#eventCard-nikkah #venueMapsLink");
    const nikkahCal = document.querySelectorAll("#eventCard-nikkah #calendarBtn");
    const txt = document.getElementById("venue")?.textContent || "";
    const alSajCount = (txt.match(/Al Saj International Convention Center, Trivandrum/g) || []).length;

    const markerAlignments = rows.map((row) => {
      const dot = row.querySelector(".tl-dot").getBoundingClientRect();
      const dateRow = row.querySelector(".ev-card-date-row").getBoundingClientRect();
      const dotMidY = dot.top + dot.height / 2;
      const dateMidY = dateRow.top + dateRow.height / 2;
      return {
        id: row.dataset.eventId,
        diffPx: Math.abs(dotMidY - dateMidY),
        dotMidRel: dotMidY - gridRect.top
      };
    });

    const trackStartDiff = Math.abs((trackRect.top - gridRect.top) - markerAlignments[0].dotMidRel);
    const trackEndDiff = Math.abs((trackRect.bottom - gridRect.top) - markerAlignments[markerAlignments.length - 1].dotMidRel);

    return {
      rowCount: rows.length,
      cardCount: cards.length,
      days: cards.map((c) => c.querySelector(".ev-card-day")?.textContent?.trim()),
      titles: cards.map((c) => c.querySelector(".ev-card-script")?.textContent?.trim()),
      allVisible: cards.every((el) => parseFloat(getComputedStyle(el).opacity) > 0.9),
      markerAlignments,
      allAligned: markerAlignments.every((m) => m.diffPx <= 2.5),
      trackStartDiff,
      trackEndDiff,
      mapsCount: mapsLinks.length,
      nikkahMapsCount: nikkahMaps.length,
      nikkahCalCount: nikkahCal.length,
      mapsHref: mapsLinks[0]?.getAttribute("href"),
      alSajCount,
      hasHostedBy: /hosted by/i.test(txt),
      hasForbiddenBadges: /celebrated|\btoday\b/i.test(txt)
    };
  });
  assert.equal(timelineCheck.rowCount, 4);
  assert.equal(timelineCheck.cardCount, 4);
  assert.deepEqual(timelineCheck.days, ["04", "05", "06", "07"]);
  assert.deepEqual(timelineCheck.titles, ["Arikuth Kalyaanam", "Mehendi", "Nikkah", "Reception"]);
  assert.equal(timelineCheck.allVisible, true);
  assert.equal(timelineCheck.allAligned, true, `${label}: Each marker center must align horizontally with its card date row (${JSON.stringify(timelineCheck.markerAlignments)})`);
  assert.ok(timelineCheck.trackStartDiff <= 3 && timelineCheck.trackEndDiff <= 3,
    `${label}: Line must begin at first marker and end at last (startDiff=${timelineCheck.trackStartDiff}, endDiff=${timelineCheck.trackEndDiff})`);
  assert.equal(timelineCheck.mapsCount, 1, "Open in Maps must appear once in card timeline");
  assert.equal(timelineCheck.nikkahMapsCount, 1);
  assert.equal(timelineCheck.nikkahCalCount, 1);
  assert.equal(timelineCheck.mapsHref, "https://maps.app.goo.gl/mSBtvd9M39xbJdez9?g_st=iw");
  assert.equal(timelineCheck.alSajCount, 1, "Guests should read Nikkah venue once on the card timeline");
  assert.equal(timelineCheck.hasHostedBy, false);
  assert.equal(timelineCheck.hasForbiddenBadges, false);

  // Test bidirectional scroll progression across the 4 cards (line fills to active card's marker; recedes on scroll up)
  async function centerCardAndMeasure(index) {
    await page.evaluate((idx) => {
      const row = document.querySelectorAll("#eventCardsGrid .ev-tl-row")[idx];
      const dot = row.querySelector(".tl-dot").getBoundingClientRect();
      const targetY = window.scrollY + dot.top + dot.height / 2 - window.innerHeight * 0.5;
      window.scrollTo({ top: Math.max(0, targetY), behavior: "instant" });
    }, index);
    await page.waitForTimeout(480);
    return page.evaluate((idx) => {
      const rows = Array.from(document.querySelectorAll("#eventCardsGrid .ev-tl-row"));
      const fillH = document.getElementById("tlTrackFill").getBoundingClientRect().height || 0;
      const activeIdx = rows.findIndex((el) => el.classList.contains("is-active"));
      const row = rows[idx];
      const dot = row.querySelector(".tl-dot").getBoundingClientRect();
      const dateEl = row.querySelector(".ev-card-date-row");
      const dateRow = dateEl.getBoundingClientRect();
      const alignDiff = Math.abs((dot.top + dot.height / 2) - (dateRow.top + dateRow.height / 2));
      const art = row.querySelector(".ev-card-hdr-art");
      const artTransform = art ? getComputedStyle(art).transform : "none";
      const dateTransform = getComputedStyle(dateEl).transform;
      return { activeIdx, fillH, alignDiff, artTransform, dateTransform };
    }, index);
  }
  const down0 = await centerCardAndMeasure(0);
  const down1 = await centerCardAndMeasure(1);
  const down2 = await centerCardAndMeasure(2);
  const mapsClickCheck = await page.evaluate(() => {
    const map = document.getElementById("venueMapsLink");
    if (!map) return { ok: false };
    const r = map.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { ok: Boolean(hit && (hit === map || map.contains(hit))) };
  });
  assert.equal(mapsClickCheck.ok, true, `${label}: Maps button on Nikkah card must remain directly tappable`);
  const down3 = await centerCardAndMeasure(3);
  const up1 = await centerCardAndMeasure(1);
  assert.equal(down0.activeIdx, 0, `${label}: Card 04 must focus near viewport middle`);
  assert.equal(down1.activeIdx, 1, `${label}: Card 05 must focus near viewport middle`);
  assert.equal(down2.activeIdx, 2, `${label}: Card 06 must focus near viewport middle`);
  assert.equal(down3.activeIdx, 3, `${label}: Card 07 must focus near viewport middle`);
  assert.equal(up1.activeIdx, 1, `${label}: Scrolling back up must re-focus Card 05`);
  assert.ok(down0.fillH >= 0 && down1.fillH > down0.fillH && down2.fillH > down1.fillH && down3.fillH > down2.fillH,
    `${label}: Gold fill height must grow marker by marker (${JSON.stringify({ down0, down1, down2, down3 })})`);
  assert.ok(up1.fillH < down3.fillH && up1.fillH > down0.fillH,
    `${label}: Gold fill height must recede when scrolling back up (${JSON.stringify({ up1, down3, down0 })})`);
  assert.ok(Math.abs(up1.fillH - down1.fillH) <= 2, `${label}: Marker fill at Card 05 should match scrolling down & up`);
  assert.ok(down0.alignDiff <= 2.5 && down2.alignDiff <= 2.5 && down3.alignDiff <= 2.5,
    `${label}: Date and marker must stay aligned throughout artwork zoom`);
  assert.equal(down2.dateTransform, "none", `${label}: Date row must stay steady without zoom transform`);

  // Verify Arikuth attire illustration & Girls/Boys dress code (no location), Mehendi green swatches, Nikkah, Reception
  const cardsMetaCheck = await page.evaluate(() => {
    const a = document.getElementById("eventCard-arikuth");
    const m = document.getElementById("eventCard-mehendi");
    const n = document.getElementById("eventCard-nikkah");
    const r = document.getElementById("eventCard-reception");
    const aImg = a?.querySelector(".ev-attire-img");
    const mSwatches = Array.from(m?.querySelectorAll(".ev-green-chip") || []);
    const nMono = n?.querySelector(".ev-card-mono");
    return {
      arikHasLoc: (a?.querySelectorAll(".ev-meta-loc").length || 0) > 0,
      arikTime: a?.querySelector(".ev-meta-time")?.textContent?.trim(),
      arikText: a?.textContent || "",
      arikImgOk: Boolean(aImg && aImg.complete && aImg.naturalWidth > 0 && aImg.getAttribute("src") === "assets/arikuth-attire.webp"),
      mehLoc: m?.querySelector(".ev-meta-loc")?.textContent?.trim(),
      mehText: m?.textContent || "",
      mehSwatchCount: mSwatches.length,
      mehCircular: mSwatches.every((s) => {
        const b = s.getBoundingClientRect();
        return Math.abs(b.width - b.height) < 1 && getComputedStyle(s).borderTopLeftRadius === "50%";
      }),
      nikMonoLoaded: Boolean(nMono && nMono.complete && nMono.naturalWidth > 0 && nMono.getAttribute("src") === "assets/nt_monogram.png"),
      nikNote: n?.querySelector(".ev-card-note")?.textContent?.trim(),
      recLoc: r?.querySelector(".ev-meta-loc")?.textContent?.trim(),
      recBg: getComputedStyle(r).backgroundColor
    };
  });
  assert.equal(cardsMetaCheck.arikHasLoc, false, "Arikuth Kalyaanam must omit location row");
  assert.equal(cardsMetaCheck.arikTime, "6:30 PM");
  assert.match(cardsMetaCheck.arikText, /Girls: Pattu saree/);
  assert.match(cardsMetaCheck.arikText, /Boys: Mundu and shirt/);
  assert.equal(cardsMetaCheck.arikImgOk, true, "Arikuth card must display transparent outfit illustration");
  assert.equal(cardsMetaCheck.mehLoc, "Golf Links");
  assert.match(cardsMetaCheck.mehText, /Dress code: Any shade of green/);
  assert.ok(cardsMetaCheck.mehSwatchCount >= 4 && cardsMetaCheck.mehCircular, "Mehendi card must show circular green swatches");
  assert.equal(cardsMetaCheck.nikMonoLoaded, true, "Nikkah card must show nt_monogram.png above title");
  assert.equal(cardsMetaCheck.nikNote, "Guests are welcome from 11:00 AM. Lunch follows the ceremony.");
  assert.equal(cardsMetaCheck.recLoc, "Al Saj Arena");
  assert.equal(cardsMetaCheck.recBg, "rgb(104, 31, 48)", "Reception card must use bridal maroon");

  for (const id of ["arikuth", "mehendi", "nikkah", "reception"]) {
    const cardLoc = page.locator(`#eventCard-${id}`);
    await cardLoc.scrollIntoViewIfNeeded();
    await page.waitForTimeout(320);
    const hdrSettled = await cardLoc.evaluate((el) => {
      const art = el.querySelector(".ev-card-hdr-art");
      const tr = art ? getComputedStyle(art).transform : "none";
      return el.classList.contains("in-view") && (tr === "none" || tr.includes("1, 0, 0, 1"));
    });
    assert.equal(hdrSettled, true, `${label}: ${id} card header should enter view and settle naturally`);
    const beforeY = await page.evaluate(() => window.scrollY);
    await cardLoc.locator(".ev-card-cta").click();
    await page.locator("#eventModal.visible").waitFor({ state: "visible" });
    await page.waitForTimeout(180);
    const modalData = await page.evaluate(() => {
      const mc = document.getElementById("eventModalContent");
      return {
        title: document.getElementById("evModalTitle")?.textContent?.trim(),
        text: mc?.textContent || "",
        mapsCount: mc?.querySelectorAll("a[href*='maps.app.goo.gl']").length || 0,
        mapsHref: document.getElementById("detailMapsLink")?.getAttribute("href") || "",
        calCount: mc?.querySelectorAll("#detailCalendarBtn").length || 0
      };
    });
    if (id === "arikuth") {
      assert.equal(modalData.title, "Arikuth Kalyaanam");
      assert.equal(/Venue/i.test(modalData.text), false, "Arikuth modal must omit unprovided venue section");
      assert.match(modalData.text, /Girls: Pattu saree/);
      assert.match(modalData.text, /Boys: Mundu and shirt/);
      await page.waitForTimeout(380);
      const arikLayout = await page.evaluate(() => {
        const kicker = document.querySelector("#eventModal .ev-modal-dress .ev-modal-kicker")?.getBoundingClientRect();
        const imgEl = document.querySelector("#eventModal .ev-attire-img");
        const img = imgEl?.getBoundingClientRect();
        const copy = document.querySelector("#eventModal .ev-attire-copy")?.getBoundingClientRect();
        const op = imgEl ? parseFloat(getComputedStyle(imgEl).opacity) : 0;
        return {
          ok: Boolean(kicker && img && copy && op > 0.9),
          belowAttire: Boolean(kicker && img && img.top >= kicker.bottom - 2),
          aboveText: Boolean(img && copy && copy.top >= img.bottom - 2),
          centered: Boolean(img && copy && Math.abs((img.left + img.width / 2) - (copy.left + copy.width / 2)) <= 3)
        };
      });
      assert.equal(arikLayout.ok && arikLayout.belowAttire && arikLayout.aboveText && arikLayout.centered, true,
        `${label}: Arikuth illustration must be centered below Attire and above outfits (${JSON.stringify(arikLayout)})`);
      assert.equal(modalData.mapsCount, 0);
    } else if (id === "mehendi") {
      assert.equal(modalData.title, "Mehendi");
      assert.match(modalData.text, /Golf Links/);
      assert.match(modalData.text, /Dress code: Any shade of green/);
      assert.ok((await page.locator("#eventModal .ev-green-chip").count()) >= 4, "Mehendi detail panel must include green swatches");
      assert.equal(modalData.mapsCount, 0);
    } else if (id === "nikkah") {
      assert.equal(modalData.title, "Nikkah");
      assert.match(modalData.text, /Al Saj International Convention Center, Trivandrum/);
      assert.match(modalData.text, /12:00 noon/);
      assert.match(modalData.text, /Guests are welcome from 11:00 AM\. Lunch follows the ceremony\./);
      assert.ok(modalData.text.includes("We’d love to see you in any of these shades."));
      const lunchIdx = modalData.text.indexOf("Lunch follows the ceremony.");
      const dressIdx = modalData.text.indexOf("We’d love to see you in any of these shades.");
      const mapsIdx = modalData.text.indexOf("Open in Maps");
      assert.ok(lunchIdx !== -1 && dressIdx > lunchIdx && mapsIdx > dressIdx,
        "Nikkah Dress Code must sit directly below 'Lunch follows the ceremony.' and above Maps/Calendar");
      const swatchLabels = await page.locator("#eventModal #dressSwatches .swatch-btn b").allTextContents();
      assert.deepEqual(swatchLabels, ["Burgundy", "Olive Green", "Antique Gold", "Warm Ivory", "Charcoal"]);
      const modalDressCheck = await page.evaluate(() => {
        const items = Array.from(document.querySelectorAll("#eventModal #dressSwatches .swatch-btn"));
        const xs = items.map((d) => d.getBoundingClientRect().left);
        const orderedLeftToRight = xs.every((x, i) => i === 0 || x > xs[i - 1]);
        const chips = items.map((d) => {
          const ch = d.querySelector(".swatch-chip");
          const r = ch.getBoundingClientRect();
          return { w: r.width, h: r.height, br: getComputedStyle(ch).borderTopLeftRadius, border: getComputedStyle(ch).borderStyle };
        });
        const equalCircles = chips.every((c) => Math.abs(c.w - chips[0].w) < 1 && Math.abs(c.w - c.h) < 1 && (c.br === "50%" || parseFloat(c.br) >= c.w * 0.49));
        const labels = items.map((d) => {
          const r = d.querySelector("b").getBoundingClientRect();
          return { left: r.left, right: r.right };
        });
        return {
          orderedLeftToRight,
          equalCircles,
          ivoryBorder: chips[3]?.border,
          noOverlap: labels.every((l, i) => i === 0 || l.left >= labels[i - 1].right - 0.5)
        };
      });
      assert.equal(modalDressCheck.orderedLeftToRight && modalDressCheck.equalCircles && modalDressCheck.noOverlap, true,
        `${label}: Nikkah swatches check failed (${JSON.stringify(modalDressCheck)})`);
      assert.equal(modalDressCheck.ivoryBorder, "solid");
      await page.locator("#eventModal #dressSwatches .swatch-btn").nth(1).click();
      assert.equal((await page.locator("#eventModal #fabricPreviewName").textContent()).trim(), "Olive Green");
      await page.locator("#eventModal #dressSwatches .swatch-btn").nth(1).press("ArrowRight");
      assert.equal((await page.locator("#eventModal #fabricPreviewName").textContent()).trim(), "Antique Gold");
      assert.equal(modalData.mapsCount, 1);
      assert.equal(modalData.mapsHref, "https://maps.app.goo.gl/mSBtvd9M39xbJdez9?g_st=iw");
      assert.equal(modalData.calCount, 1);
    } else if (id === "reception") {
      assert.equal(modalData.title, "Reception");
      assert.match(modalData.text, /Al Saj Arena/);
      assert.equal(modalData.mapsCount, 0);
      assert.equal(await page.locator("#eventCard-reception .ev-attire-img").count(), 0,
        "Reception dress code must live in one place inside the opened Reception invitation card");
      await page.waitForTimeout(380);
      const recCheck = await page.evaluate(() => {
        const card = document.getElementById("eventModalCard");
        const body = document.querySelector("#eventModal .ev-modal-body");
        const sec = document.querySelector("#eventModal .ev-modal-dress--wide");
        const kicker = sec?.querySelector(".ev-modal-kicker");
        const img = sec?.querySelector(".ev-attire-img--wide");
        const lines = Array.from(sec?.querySelectorAll(".ev-attire-line") || []);
        const secRect = sec?.getBoundingClientRect();
        const bodyRect = body?.getBoundingClientRect();
        const imgRect = img?.getBoundingClientRect();
        const lineRects = lines.map((l) => l.getBoundingClientRect());
        const ratio = imgRect ? imgRect.width / imgRect.height : 0;
        const text = modalDataText();
        function modalDataText() { return document.getElementById("eventModalContent")?.textContent || ""; }
        return {
          hasVenueTimeAbove: text.indexOf("Al Saj Arena") !== -1 && text.indexOf("6:00 PM") > text.indexOf("Al Saj Arena") && text.indexOf("Dress Code") > text.indexOf("6:00 PM"),
          maroonBg: card ? getComputedStyle(card).backgroundColor : "",
          dividerTop: sec ? getComputedStyle(sec).borderTopStyle : "",
          kickerText: kicker?.textContent?.trim(),
          imgOk: Boolean(img && img.complete && img.naturalWidth > 0 && img.getAttribute("src") === "assets/reception-attire.webp"),
          imgVisible: Boolean(img && parseFloat(getComputedStyle(img).opacity) > 0.9),
          aspectOk: Math.abs(ratio - (1024 / 672)) < 0.05,
          wideFill: Boolean(imgRect && bodyRect && secRect && imgRect.width >= secRect.width * 0.92),
          centered: Boolean(imgRect && secRect && Math.abs((imgRect.left + imgRect.width / 2) - (secRect.left + secRect.width / 2)) <= 3),
          linesCount: lines.length,
          lineTexts: lines.map((l) => l.textContent.trim()),
          separateRows: lineRects.length === 2 && lineRects[1].top >= lineRects[0].bottom - 2,
          belowImage: Boolean(imgRect && lineRects[0] && lineRects[0].top >= imgRect.bottom - 2),
          ivoryText: lines[0] ? getComputedStyle(lines[0]).color : ""
        };
      });
      assert.equal(recCheck.hasVenueTimeAbove, true, "Reception Dress Code must sit below Venue & Time");
      assert.equal(recCheck.maroonBg, "rgb(104, 31, 48)", "Reception card must keep maroon background");
      assert.equal(recCheck.dividerTop, "solid", "Reception Dress Code must keep antique-gold divider");
      assert.equal(recCheck.kickerText, "Dress Code");
      assert.equal(recCheck.imgOk && recCheck.imgVisible && recCheck.aspectOk && recCheck.wideFill && recCheck.centered, true,
        `${label}: Reception 3-couples illustration layout check failed: ${JSON.stringify(recCheck)}`);
      assert.deepEqual(recCheck.lineTexts, [
        "Men: Smart casual suits or tailored trousers with stylish shirts and blazers.",
        "Women: Elegant sarees, designer gowns or contemporary fusion wear."
      ]);
      assert.equal(recCheck.separateRows && recCheck.belowImage, true, "Men & Women lines must sit separately below the illustration");
      assert.equal(recCheck.ivoryText, "rgb(250, 245, 235)", "Reception dress code text must use ivory");
    }
    await page.locator("#evModalCloseBtn").click();
    await page.locator("#eventModal.open").waitFor({ state: "hidden" });
    await page.waitForTimeout(120);
    const afterY = await page.evaluate(() => window.scrollY);
    assert.ok(Math.abs(afterY - beforeY) <= 3, `${label}: Closing ${id} modal must return to same scroll position (${beforeY} vs ${afterY})`);
  }

  if (label === "chrome-desktop") {
    const deskClear = await page.evaluate(() => {
      const map = document.getElementById("venueMapsLink")?.getBoundingClientRect();
      const cal = document.getElementById("calendarBtn")?.getBoundingClientRect();
      const bgm = document.getElementById("bgmBtn")?.getBoundingClientRect();
      const overlaps = (a, b) => Boolean(a && b && a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom);
      return { clearMaps: !overlaps(bgm, map), clearCal: !overlaps(bgm, cal) };
    });
    assert.equal(deskClear.clearMaps && deskClear.clearCal, true, "Desktop music button must clear both buttons");
  }

  if (label === "chrome-mobile") {
    await centerCardAndMeasure(2);
    await page.locator("#venue").screenshot({ path: path.join(ARTIFACTS_DIR, "folio-venue.png") });
    await page.locator("#eventCardsGrid").screenshot({ path: path.join(ARTIFACTS_DIR, "folio-timeline-full.png") });

    // Narrow 360px viewport check: marker alignment, retained card width, clean wrapping & music button clear
    await page.setViewportSize({ width: 360, height: 780 });
    const mobDown2 = await centerCardAndMeasure(2);
    const mobUp0 = await centerCardAndMeasure(0);
    assert.equal(mobDown2.activeIdx, 2);
    assert.equal(mobUp0.activeIdx, 0);
    assert.ok(mobDown2.fillH > mobUp0.fillH, "360px bidirectional scroll fill must increase and recede");
    await centerCardAndMeasure(2);
    const check360 = await page.evaluate(() => {
      const sw = document.documentElement.scrollWidth;
      const iw = window.innerWidth;
      const rows = Array.from(document.querySelectorAll("#eventCardsGrid .ev-tl-row"));
      const align360 = rows.every((row) => {
        const dot = row.querySelector(".tl-dot").getBoundingClientRect();
        const dr = row.querySelector(".ev-card-date-row").getBoundingClientRect();
        return Math.abs((dot.top + dot.height / 2) - (dr.top + dr.height / 2)) <= 2.5;
      });
      const nCard = document.getElementById("eventCard-nikkah").getBoundingClientRect();
      const nLoc = document.querySelector("#eventCard-nikkah .ev-meta-loc")?.getBoundingClientRect();
      const cta = document.querySelector("#eventCard-nikkah .ev-card-cta")?.getBoundingClientRect();
      const map = document.getElementById("venueMapsLink")?.getBoundingClientRect();
      const cal = document.getElementById("calendarBtn")?.getBoundingClientRect();
      const bgm = document.getElementById("bgmBtn")?.getBoundingClientRect();
      const overlaps = (a, b) => Boolean(a && b && a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom);
      return {
        sw,
        iw,
        align360,
        cardWidth: nCard.width,
        venueFits: Boolean(nLoc && nLoc.right <= iw - 6),
        ctaClear: !overlaps(bgm, cta),
        bgmClearOfMaps: !overlaps(bgm, map),
        bgmClearOfCal: !overlaps(bgm, cal)
      };
    });
    assert.ok(check360.sw <= check360.iw, `360px overflow: ${check360.sw} > ${check360.iw}`);
    assert.equal(check360.align360, true, `360px markers must align with card dates: ${JSON.stringify(check360)}`);
    assert.ok(check360.cardWidth >= 306, `360px cards must retain generous width with narrow gutter (got ${check360.cardWidth}px)`);
    assert.equal(check360.venueFits, true, `Nikkah venue must wrap cleanly inside 360px card: ${JSON.stringify(check360)}`);
    assert.equal(check360.ctaClear && check360.bgmClearOfMaps && check360.bgmClearOfCal, true,
      `Music button must clear card buttons at 360px: ${JSON.stringify(check360)}`);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-timeline-360.png") });

    // Capture 360px screenshots of all 4 individual event cards + Arikuth illustration + Nikkah swatches & detail modal
    await page.locator("#eventCard-arikuth").scrollIntoViewIfNeeded();
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-cards-1-360.png") });
    await page.locator("#eventCard-arikuth .ev-card-cta").click();
    await page.locator("#eventModal.visible").waitFor({ state: "visible" });
    await page.waitForTimeout(550);
    const arik360Modal = await page.evaluate(() => {
      const m = document.getElementById("eventModal");
      const cls = document.getElementById("evModalCloseBtn")?.getBoundingClientRect();
      const bgm = document.getElementById("bgmBtn")?.getBoundingClientRect();
      const imgEl = document.querySelector("#eventModal .ev-attire-img");
      const img = imgEl?.getBoundingClientRect();
      const copy = document.querySelector("#eventModal .ev-attire-copy")?.getBoundingClientRect();
      const overlaps = (a, b) => Boolean(a && b && a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom);
      return {
        clearClose: Boolean(cls && cls.top >= 0 && !overlaps(bgm, cls)),
        imgVisible: Boolean(imgEl && parseFloat(getComputedStyle(imgEl).opacity) > 0.9),
        centered: Boolean(img && copy && Math.abs((img.left + img.width / 2) - (copy.left + copy.width / 2)) <= 3),
        scrollH: m ? m.scrollHeight : 0,
        clientH: m ? m.clientHeight : 0
      };
    });
    assert.equal(arik360Modal.clearClose && arik360Modal.imgVisible && arik360Modal.centered, true,
      `360px Arikuth modal check failed: ${JSON.stringify(arik360Modal)}`);
    await page.locator("#eventModal .ev-modal-dress").scrollIntoViewIfNeeded();
    await page.waitForTimeout(180);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-arikuth-modal-360.png") });
    await page.locator("#evModalCloseBtn").click();
    await page.locator("#eventModal.open").waitFor({ state: "hidden" });

    await page.locator("#eventCard-mehendi").scrollIntoViewIfNeeded();
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-mehendi-360.png") });

    await page.locator("#eventCard-reception").scrollIntoViewIfNeeded();
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-cards-2-360.png") });
    await page.locator("#eventCard-reception .ev-card-cta").click();
    await page.locator("#eventModal.visible").waitFor({ state: "visible" });
    await page.waitForTimeout(500);
    const rec360Top = await page.evaluate(() => {
      const m = document.getElementById("eventModal");
      const cls = document.getElementById("evModalCloseBtn")?.getBoundingClientRect();
      const bgm = document.getElementById("bgmBtn")?.getBoundingClientRect();
      const img = document.querySelector("#eventModal .ev-attire-img--wide")?.getBoundingClientRect();
      const overlaps = (a, b) => Boolean(a && b && a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom);
      return {
        clearClose: Boolean(cls && cls.top >= 0 && !overlaps(bgm, cls)),
        imgWidth: img ? img.width : 0,
        noOverflow: Boolean(m && m.scrollWidth <= m.clientWidth + 1)
      };
    });
    assert.equal(rec360Top.clearClose && rec360Top.imgWidth >= 270 && rec360Top.noOverflow, true,
      `360px Reception modal layout check failed: ${JSON.stringify(rec360Top)}`);
    await page.evaluate(() => {
      const m = document.getElementById("eventModal");
      if (m) m.scrollTop = m.scrollHeight - m.clientHeight;
    });
    await page.waitForTimeout(240);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-reception-modal-360.png") });
    await page.locator("#evModalCloseBtn").click();
    await page.locator("#eventModal.open").waitFor({ state: "hidden" });

    await page.locator("#eventCard-nikkah").scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await page.locator("#eventCard-nikkah .ev-card-cta").click();
    await page.locator("#eventModal.visible").waitFor({ state: "visible" });
    await page.waitForTimeout(350);
    const modal360Top = await page.evaluate(() => {
      const m = document.getElementById("eventModal");
      const cls = document.getElementById("evModalCloseBtn")?.getBoundingClientRect();
      const val = document.querySelector("#eventModal .ev-modal-val")?.getBoundingClientRect();
      const bgm = document.getElementById("bgmBtn")?.getBoundingClientRect();
      const items = Array.from(document.querySelectorAll("#eventModal #dressSwatches .swatch-btn"));
      const labels = items.map((d) => {
        const r = d.querySelector("b").getBoundingClientRect();
        return { left: r.left, right: r.right };
      });
      const overlaps = (a, b) => Boolean(a && b && a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom);
      return {
        venueFits: Boolean(val && val.right <= window.innerWidth - 10),
        clearClose: Boolean(cls && cls.top >= 0 && !overlaps(bgm, cls)),
        scrollable: Boolean(m && m.scrollHeight > m.clientHeight),
        swatchNoOverlap360: items.length === 5 && labels.every((l, i) => i === 0 || l.left >= labels[i - 1].right - 0.5)
      };
    });
    assert.ok(modal360Top.venueFits && modal360Top.clearClose && modal360Top.swatchNoOverlap360,
      `360px Nikkah detail modal top/swatch check failed: ${JSON.stringify(modal360Top)}`);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-nikkah-modal-360.png") });

    // Scroll comfortably down to inspect Nikkah Dress Code swatches, preview, Maps & Calendar
    await page.locator("#eventModal #dressSwatches .swatch-btn").nth(0).scrollIntoViewIfNeeded();
    await page.locator("#eventModal #dressSwatches .swatch-btn").nth(0).click();
    await page.evaluate(() => {
      const m = document.getElementById("eventModal");
      if (m) m.scrollTop = m.scrollHeight - m.clientHeight;
    });
    await page.waitForTimeout(260);
    const modal360Bottom = await page.evaluate(() => {
      const m = document.getElementById("eventModal");
      const map = document.getElementById("detailMapsLink")?.getBoundingClientRect();
      const cal = document.getElementById("detailCalendarBtn")?.getBoundingClientRect();
      const bgm = document.getElementById("bgmBtn")?.getBoundingClientRect();
      const overlaps = (a, b) => Boolean(a && b && a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom);
      return {
        scrolled: Boolean(m && (m.scrollHeight <= m.clientHeight || m.scrollTop > 20)),
        clearMaps: !overlaps(bgm, map),
        clearCal: !overlaps(bgm, cal)
      };
    });
    assert.ok(modal360Bottom.scrolled && modal360Bottom.clearMaps && modal360Bottom.clearCal,
      `360px Nikkah detail modal scroll/bottom clearance failed: ${JSON.stringify(modal360Bottom)}`);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-nikkah-modal-swatches-360.png") });
    await page.locator("#evModalCloseBtn").click();
    await page.locator("#eventModal.open").waitFor({ state: "hidden" });

    await page.setViewportSize(viewport);
  }

  const [icsDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#calendarBtn").click()
  ]);
  const icsText = fs.readFileSync(await icsDownload.path(), "utf8");
  assert.match(icsText, /DTSTART:20270406T053000Z/);
  assert.equal(/DTEND:/.test(icsText), false, "DTEND must be omitted when no end time");
  assert.match(icsText, /SUMMARY:Nahida Bava & Tariq Rahim — Nikkah/);
  assert.match(icsText, /12:00 noon/);
  assert.match(icsText, /Lunch follows the ceremony\./);
  assert.match(icsText, /https:\/\/maps\.app\.goo\.gl\/mSBtvd9M39xbJdez9\?g_st=iw/);

  // 4. Our Families (exact text & order)
  await page.locator("#families").scrollIntoViewIfNeeded();
  await page.waitForTimeout(3300); // let calendar toast fade cleanly
  const famTxt = await page.locator("#families").textContent();
  assert.ok(famTxt.indexOf("Nahida Bava") < famTxt.indexOf("Tariq Rahim"));
  assert.ok(famTxt.includes("Daughter of Mohammed Ali Noon Bava and Shakkeela NoonBava"));
  assert.ok(famTxt.includes("EVRA 540, Bin House, Jagathy, Trivandrum."));
  assert.ok(famTxt.includes("Son of Haneefa Rahim and Safeela Rahim"));
  assert.ok(famTxt.includes("Manacaud, Trivandrum."));
  assert.equal(/sibling/i.test(famTxt), false);

  if (label === "chrome-mobile") {
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-families.png") });
  }

  // 5. Verify standalone Dress Code section removed (Our Families flows straight into RSVP) & softened corner radii
  const layoutCheck = await page.evaluate(() => {
    const fam = document.getElementById("families");
    const nextEl = fam?.nextElementSibling;
    const cardRadius = parseFloat(getComputedStyle(document.getElementById("eventCard-nikkah")).borderTopLeftRadius);
    const inputRadius = parseFloat(getComputedStyle(document.getElementById("guestNameInput")).borderTopLeftRadius);
    const panelRadius = parseFloat(getComputedStyle(document.querySelector(".reply-card")).borderTopLeftRadius);
    return {
      standaloneDressCount: document.querySelectorAll("#main #dresscode").length,
      nextIdAfterFamilies: nextEl ? nextEl.id : "",
      cardRadius,
      inputRadius,
      panelRadius
    };
  });
  assert.equal(layoutCheck.standaloneDressCount, 0, "Standalone Dress Code block must be removed from main flow");
  assert.equal(layoutCheck.nextIdAfterFamilies, "rsvp-sec", "Our Families must flow directly into RSVP without gap");
  assert.ok(layoutCheck.cardRadius > layoutCheck.panelRadius && layoutCheck.panelRadius > layoutCheck.inputRadius && layoutCheck.inputRadius >= 4,
    `Expected card radius > panel radius > input radius, got ${JSON.stringify(layoutCheck)}`);

  // 6. RSVP Reply Card
  await page.locator("#rsvp-sec").scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  assert.equal(await page.locator("#waRsvp").isVisible(), true);
  assert.equal((await page.locator("#waRsvp").textContent()).trim(), "Contact on WhatsApp");
  const waHref = await page.locator("#waRsvp").getAttribute("href");
  assert.equal(waHref, "https://wa.me/917736489177");
  assert.match(await page.locator("#rsvpDeadline").textContent(), /Kindly respond by Friday, 26 March 2027\./);

  if (label === "chrome-mobile") {
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-rsvp.png") });

    await page.locator("#guestNameInput").fill("Faisal Guest");
    await page.locator("#rsvpEventsContainer .cnt-plus").first().click();
    await page.locator("#guestMsg").fill("Mubarak to both families!");

    // Simulated DB save failure -> confirmation stays hidden and retry button appears; retry succeeds
    allowSimulated503 = true;
    await page.route("**/api/rsvp", (route) =>
      route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Simulated database outage" }) }),
      { times: 1 }
    );
    await page.locator("#submitBtn").click();
    await page.locator("#rsvpRetryBox.show").waitFor({ state: "visible" });
    allowSimulated503 = false;
    assert.equal(await page.locator("#success.show").count(), 0, "Confirmation must not appear on failed DB save");
    await page.locator("#rsvpRetryBtn").click();
    await page.locator("#success.show.saved-pop").waitFor({ state: "visible" });
    assert.equal(await page.locator("#rsvpRetryBox.show").count(), 0, "Retry banner clears after successful save");

    await page.reload({ waitUntil: "networkidle" });
    await page.locator("#openInviteBtn").click();
    await page.waitForTimeout(900);
    await page.locator("#rsvpExisting.show").waitFor({ state: "visible" });
    assert.match(await page.locator("#exEvents").textContent(), /× 2/);

    await page.locator("#exEditBtn").click();
    await page.locator("#rsvpEventsContainer .cnt-plus").first().click();
    await page.locator("#guestMsg").fill("Updated to 3 guests, InshaAllah!");
    await page.locator("#submitBtn").click();
    await page.locator("#success.show").waitFor({ state: "visible" });

    await page.reload({ waitUntil: "networkidle" });
    await page.locator("#openInviteBtn").click();
    await page.waitForTimeout(900);
    await page.locator("#rsvpExisting.show").waitFor({ state: "visible" });
    assert.match(await page.locator("#exEvents").textContent(), /× 3/);
    assert.equal((await page.locator("#exMsg").textContent()).trim(), "Updated to 3 guests, InshaAllah!");

    // Private RSVP isolation check on second browser session
    const g2Ctx = await browser.newContext({ viewport, isMobile });
    const g2Page = await g2Ctx.newPage();
    await g2Page.goto(`${BASE_URL}/?guest=Faisal%20Guest`, { waitUntil: "networkidle" });
    await g2Page.locator("#openInviteBtn").click();
    await g2Page.waitForTimeout(900);
    assert.equal(await g2Page.locator("#rsvpExisting.show").isVisible(), false);
    await g2Ctx.close();

    // 7. Wedding Guestbook (thank-you hidden on failed validation, shown & signed after save)
    await page.locator("#wishes").scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    assert.equal((await page.locator("#wishesTitle").textContent()).trim(), "A note for Nahida & Tariq");
    assert.equal(await page.locator("#wishThankYou").isVisible(), false, "Thank-you signature must stay hidden before saving");
    await page.locator(".wfl-submit").click(); // empty validation failure
    assert.equal(await page.locator("#wishThankYou").isVisible(), false, "Thank-you must stay hidden on failed submission");

    await page.locator("#wisherName").fill("Amina Aunty");
    await page.locator("#wisherMsg").fill("Barakallahu lakuma from Amina Aunty!");
    await page.locator(".wfl-submit").click();
    await page.locator("#wishThankYou.drawn").waitFor({ state: "visible" });
    assert.equal(await page.locator("#wishJasmineBlossom").isVisible(), true, "Tiny jasmine blossom must open beside thank-you");
    const tyTxt = await page.locator("#wishThankYou").textContent();
    assert.ok(tyTxt.includes("Thank you for your duas") && tyTxt.includes("Nahida & Tariq"));

    // Preserve first wish DOM node in place when settling a second wish above it
    await page.evaluate(() => {
      window.__firstWishNode = document.querySelector("#wgrid .note-entry");
    });
    await page.locator("#wisherName").fill("Yusuf Uncle");
    await page.locator("#wisherMsg").fill("Warm duas for a blessed marriage!");
    await page.locator(".wfl-submit").click();
    await page.waitForTimeout(350);
    assert.equal((await page.locator("#wishCount").textContent()).trim(), "2");
    const settledInPlace = await page.evaluate(() => {
      const entries = Array.from(document.querySelectorAll("#wgrid .note-entry"));
      return entries.length === 2 && entries[0].classList.contains("wish-entering") && entries[1] === window.__firstWishNode;
    });
    assert.equal(settledInPlace, true, "Only new wish note should animate in while existing notes stay untouched");

    await page.locator("#wishes").scrollIntoViewIfNeeded();
    await page.waitForTimeout(3300); // let toast fade for clean guestbook screenshot
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-guestbook.png") });

    const pubCtx = await browser.newContext({ viewport, isMobile });
    const pubPage = await pubCtx.newPage();
    await pubPage.goto(BASE_URL, { waitUntil: "networkidle" });
    await pubPage.locator("#openInviteBtn").click();
    await pubPage.waitForTimeout(600);
    assert.equal((await pubPage.locator("#wishCount").textContent()).trim(), "2");
    const wallTxt = await pubPage.locator("#wgrid").textContent();
    assert.ok(wallTxt.includes("Amina Aunty") && wallTxt.includes("Yusuf Uncle"));
    const pubState = await (await fetch(`${BASE_URL}/api/public/state`)).text();
    assert.equal(pubState.includes("Faisal Guest"), false);
    await pubCtx.close();

    await page.evaluate(() => {
      window.__RSVP_TEST_NOW_MS = new Date("2027-03-27T00:00:00+05:30").getTime();
      window.__syncRsvpDeadlineUI();
    });
    assert.equal(await page.locator("#exEditBtn").isVisible(), false);
  }

  // 8. Closing Folio Panel (clean maroon footer without bottom-right roses) & Printable PDF Download
  await page.locator("footer").scrollIntoViewIfNeeded();
  await page.waitForTimeout(950);
  assert.equal(await page.locator("#closingPanel.closing-on").count(), 1, "Closing panel sign-off should settle on scroll");
  const footTxt = await page.locator("footer").textContent();
  assert.ok(footTxt.includes("With love from both our families."));
  assert.equal(await page.locator("#footerMonoWrap img").getAttribute("src"), "assets/nt_monogram.png");
  assert.equal(await page.locator("#closingPanel img[src*='roses-']").count(), 0, "Footer must contain no rose images");
  assert.equal(await page.locator("#closingPanel .closing-rose-br").count(), 0);
  const footerLinksCheck = await page.evaluate(() => {
    const dl = document.getElementById("cardDownloadBtn");
    const adm = document.getElementById("footerAdminLink");
    const cred = document.getElementById("footerCreditLink");
    const icon = document.querySelector("#footerCreditLink .credit-ig-icon");
    const handle = document.querySelector("#footerCreditLink .credit-handle");
    const bgm = document.getElementById("bgmBtn");
    const foot = document.getElementById("closingPanel");
    const dlR = dl.getBoundingClientRect();
    const admR = adm.getBoundingClientRect();
    const credR = cred.getBoundingClientRect();
    const iconR = icon.getBoundingClientRect();
    const handleR = handle.getBoundingClientRect();
    const bgmR = bgm.getBoundingClientRect();
    const footCx = foot.getBoundingClientRect().left + foot.getBoundingClientRect().width / 2;
    const cx = (r) => r.left + r.width / 2;
    const overlaps = (a, b) => Boolean(a && b && a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom);
    return {
      orderOk: dlR.bottom <= admR.top && admR.bottom <= credR.top,
      admH: admR.height,
      credH: credR.height,
      centered: [dlR, admR, credR].every((r) => Math.abs(cx(r) - footCx) <= 2),
      admHref: adm.getAttribute("href"),
      admText: adm.textContent.trim(),
      credHref: cred.getAttribute("href"),
      credTarget: cred.getAttribute("target"),
      credText: cred.textContent.replace(/\s+/g, " ").trim(),
      iconSameLineAsHandle: Math.abs(iconR.top + iconR.height / 2 - (handleR.top + handleR.height / 2)) < 4,
      bgmClearOfLinks: !overlaps(bgmR, dlR) && !overlaps(bgmR, admR) && !overlaps(bgmR, credR),
      pinInputsOnGuestPage: document.querySelectorAll("#pinInput").length
    };
  });
  assert.equal(footerLinksCheck.orderOk, true, `Footer items must be stacked Download -> Admin -> Credit: ${JSON.stringify(footerLinksCheck)}`);
  assert.ok(footerLinksCheck.admH >= 44 && footerLinksCheck.credH >= 44, `Footer tap targets must be >= 44px high: ${JSON.stringify(footerLinksCheck)}`);
  assert.equal(footerLinksCheck.centered, true, "Download button, Admin link, and creator credit must be centered");
  assert.equal(footerLinksCheck.admText, "Admin");
  assert.equal(footerLinksCheck.admHref, "/admin");
  assert.equal(footerLinksCheck.credHref, "https://www.instagram.com/shazneen_fathimaaaa/");
  assert.equal(footerLinksCheck.credTarget, "_blank");
  assert.equal(footerLinksCheck.credText, "Invitation by @shazneen_fathimaaaa");
  assert.equal(footerLinksCheck.iconSameLineAsHandle, true, "Instagram icon and handle must sit on the same line");
  assert.equal(footerLinksCheck.bgmClearOfLinks, true, `Music button must clear footer links: ${JSON.stringify(footerLinksCheck)}`);
  assert.equal(footerLinksCheck.pinInputsOnGuestPage, 0, "Guest page must never mount or show PIN login");
  if (label === "chrome-mobile") {
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "folio-closing.png") });
  }

  const [pdfDl] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#cardDownloadBtn").click()
  ]);
  assert.equal(pdfDl.suggestedFilename(), "Nahida-Bava-and-Tariq-Rahim-Nikkah-Invitation.pdf");
  const pdfPath = path.join(ARTIFACTS_DIR, "downloaded-nikkah-invitation.pdf");
  await pdfDl.saveAs(pdfPath);
  const pdfBuf = fs.readFileSync(pdfPath);
  assert.equal(pdfBuf.subarray(0, 8).toString("latin1"), "%PDF-1.4", "Exported file must be a real PDF 1.4 document");
  assert.ok(pdfBuf.length > 50000, `PDF should contain crisp rendered invitation artwork (got ${pdfBuf.length} bytes)`);

  // Extract embedded JPEG page image from PDF stream for visual inspection
  if (label === "chrome-mobile") {
    const markerStart = Buffer.from("/Filter /DCTDecode /Length ");
    const streamTag = Buffer.from("\nstream\n");
    const endStreamTag = Buffer.from("\nendstream");
    const mIdx = pdfBuf.indexOf(markerStart);
    const sIdx = pdfBuf.indexOf(streamTag, mIdx) + streamTag.length;
    const eIdx = pdfBuf.indexOf(endStreamTag, sIdx);
    if (mIdx > 0 && eIdx > sIdx) {
      fs.writeFileSync(path.join(ARTIFACTS_DIR, "exported-pdf-page.jpg"), pdfBuf.subarray(sIdx, eIdx));
    }

    // Verify tapping creator credit opens new tab to Instagram URL (route intercepted locally)
    await context.route("https://www.instagram.com/**", (route) => route.fulfill({ status: 200, body: "ok" }));
    const [igPopup] = await Promise.all([
      page.waitForEvent("popup"),
      page.locator("#footerCreditLink").click()
    ]);
    assert.ok(igPopup.url().startsWith("https://www.instagram.com/shazneen_fathimaaaa"), `Credit link popup URL mismatch: ${igPopup.url()}`);
    await igPopup.close();

    // Verify tapping Admin navigates to /admin login prompt, and refreshing / never shows PIN prompt
    await page.locator("#footerAdminLink").click();
    await page.waitForURL("**/admin");
    await page.locator("#pinInput").waitFor({ state: "visible" });
    await page.goBack({ waitUntil: "networkidle" });
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.locator("#pinInput").count(), 0, "Refreshing guest link must never show admin PIN prompt");
    assert.equal(await page.locator("#landing").isVisible(), true);
  }

  // All visible images loaded cleanly
  const brokenImgs = await page.evaluate(() =>
    Array.from(document.querySelectorAll("img"))
      .filter((img) => img.offsetParent !== null && (!img.complete || img.naturalWidth === 0))
      .map((img) => img.src)
  );
  assert.deepEqual(brokenImgs, [], `Broken images: ${brokenImgs.join(", ")}`);
  assert.deepEqual(consoleErrors, [], `Console errors in ${label}: ${consoleErrors.join(" | ")}`);
  assert.deepEqual(pageErrors, [], `Page errors in ${label}: ${pageErrors.join(" | ")}`);
  await context.close();
  console.log(`   ✓ Guest Journey (${label}) passed cleanly.`);
}

async function runAdminCheck(browser) {
  console.log("\n4. Verifying Private Admin Dashboard (/admin & confirmed guestbook deletion)...");
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(`${BASE_URL}/admin`, { waitUntil: "networkidle" });
  await page.locator("#pinInput").fill(ADMIN_PIN);
  await page.locator("#loginBtn").click();
  await page.locator("#dashApp.show").waitFor({ state: "visible" });
  await page.locator("#rsvpTableBody tr").first().waitFor({ state: "visible" });
  assert.equal(await page.locator("#rsvpTableBody tr").count(), 1);
  assert.ok((await page.locator("#rsvpTableBody").textContent()).includes("Updated to 3 guests, InshaAllah!"));

  await page.locator("#wishesTabBtn").click();
  await page.locator("#panel-wishes.active").waitFor({ state: "visible" });
  assert.equal(await page.locator("#adminWishesList .item-card").count(), 2);

  const aminaCard = page.locator("#adminWishesList .item-card", { hasText: "Amina Aunty" });
  await aminaCard.locator("button", { hasText: "Delete" }).click();
  await page.locator("#wishConfirmBox.show").waitFor({ state: "visible" });
  assert.equal((await page.locator("#confirmWishAuthor").textContent()).trim(), "Amina Aunty");
  assert.equal((await page.locator("#confirmWishMsg").textContent()).trim(), "Barakallahu lakuma from Amina Aunty!");
  await page.locator("#confirmWishYes").click();
  await page.waitForTimeout(500);

  assert.equal((await page.locator("#stWishes").textContent()).trim(), "1");
  assert.equal(await page.locator("#adminWishesList .item-card").count(), 1);

  // Confirm deleted note is gone publicly while remaining note persists
  const verifyCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const verifyPage = await verifyCtx.newPage();
  await verifyPage.goto(BASE_URL, { waitUntil: "networkidle" });
  await verifyPage.locator("#openInviteBtn").click();
  await verifyPage.waitForTimeout(500);
  assert.equal((await verifyPage.locator("#wishCount").textContent()).trim(), "1");
  const afterTxt = await verifyPage.locator("#wgrid").textContent();
  assert.equal(afterTxt.includes("Amina Aunty"), false);
  assert.ok(afterTxt.includes("Yusuf Uncle"));
  await verifyCtx.close();

  await ctx.close();
  console.log("   ✓ Private Admin Dashboard & confirmed guestbook deletion verified.");
}

async function recordOpeningAndReducedMotion(browser) {
  console.log("\n5. Recording mobile walkthrough (load -> opening -> countdown -> venue -> dress code) & testing reduced motion...");
  // 5a. Narrow mobile viewport (390x844): capture first page load (~600ms), opening (~1.2s), countdown, venue, dress code
  const recCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    recordVideo: { dir: ARTIFACTS_DIR, size: { width: 390, height: 844 } }
  });
  const curtainRequests = [];
  const p = await recCtx.newPage();
  p.on("request", (req) => {
    if (req.url().includes("curtain")) curtainRequests.push(req.url());
  });
  await p.goto(BASE_URL, { waitUntil: "domcontentloaded" });
  // Verify envelope, NT monogram, and Open invitation button are immediately visible on warm beige without scrolling
  await p.locator("#openInviteBtn").waitFor({ state: "visible" });
  await p.locator("#folioEnvelope").waitFor({ state: "visible" });
  const immediateFit = await p.evaluate(() => {
    const b = document.getElementById("openInviteBtn").getBoundingClientRect();
    return { inView: b.top >= 0 && b.bottom <= window.innerHeight, curtains: document.querySelectorAll("[class*='curtain']").length };
  });
  assert.equal(immediateFit.inView, true, "Button must be visible without scrolling right on domcontentloaded");
  assert.equal(immediateFit.curtains, 0, "No curtain elements can flash during load");
  assert.deepEqual(curtainRequests, [], "No curtain assets should be requested");
  await p.waitForTimeout(350);
  await p.screenshot({ path: path.join(ARTIFACTS_DIR, "open-kf-0-closed.png") });

  await p.locator("#openInviteBtn").click();
  await p.waitForTimeout(210);
  await p.screenshot({ path: path.join(ARTIFACTS_DIR, "open-kf-1-flap.png") });
  await p.waitForTimeout(1150);
  await p.screenshot({ path: path.join(ARTIFACTS_DIR, "open-kf-2-letter.png") });
  assert.equal(await p.locator("#bgmBtn.show").isVisible(), true);
  assert.equal(await p.locator("#letterSheet.letter-reveal.petals-release").count(), 1);

  // Scroll through countdown, venue, families, and dress code cleanly
  await p.locator("#cdWrap").scrollIntoViewIfNeeded();
  await p.waitForTimeout(700);
  assert.equal(await p.locator("#cdWrap.on").count(), 1, "Countdown entrance triggers cleanly");
  await p.screenshot({ path: path.join(ARTIFACTS_DIR, "open-kf-3-countdown.png") });

  await p.locator("#venue").scrollIntoViewIfNeeded();
  await p.waitForTimeout(450);
  // Smooth mobile scroll walkthrough from Arikuth Kalyaanam (04) through Reception (07) & back up
  await p.evaluate(async () => {
    const stepScroll = (targetY, steps = 20, delay = 55) =>
      new Promise((resolve) => {
        const startY = window.scrollY;
        let step = 0;
        const tick = () => {
          step++;
          const t = step / steps;
          window.scrollTo(0, startY + (targetY - startY) * t);
          if (step < steps) setTimeout(tick, delay);
          else resolve();
        };
        tick();
      });
    const rows = Array.from(document.querySelectorAll("#eventCardsGrid .ev-tl-row"));
    const yFor = (el) => {
      const r = el.querySelector(".tl-dot").getBoundingClientRect();
      return window.scrollY + r.top + r.height / 2 - window.innerHeight * 0.5;
    };
    await stepScroll(yFor(rows[0]), 18, 60);
    await new Promise((r) => setTimeout(r, 260));
    await stepScroll(yFor(rows[1]), 18, 60);
    await new Promise((r) => setTimeout(r, 260));
    await stepScroll(yFor(rows[2]), 20, 60);
    await new Promise((r) => setTimeout(r, 260));
    await stepScroll(yFor(rows[3]), 20, 60);
    await new Promise((r) => setTimeout(r, 320));
    // Scroll back up to Nikkah card to show receding gold fill & marker switch
    await stepScroll(yFor(rows[2]), 18, 60);
  });
  await p.waitForTimeout(450);
  assert.equal(await p.locator("#venueStitch.stitched").count(), 1, "Gold divider stitch should complete");
  await p.screenshot({ path: path.join(ARTIFACTS_DIR, "open-kf-4-venue-lanterns.png") });

  // Open Nikkah card invitation modal -> inspect swatches -> close back to exact Nikkah card position
  const yAtCard = await p.evaluate(() => window.scrollY);
  await p.locator("#eventCard-nikkah .ev-card-cta").click();
  await p.locator("#eventModal.visible").waitFor({ state: "visible" });
  await p.waitForTimeout(350);
  await p.locator("#eventModal #dressSwatches .swatch-btn").nth(2).scrollIntoViewIfNeeded();
  await p.locator("#eventModal #dressSwatches .swatch-btn").nth(2).click();
  await p.waitForTimeout(450);
  await p.locator("#evModalCloseBtn").click();
  await p.locator("#eventModal.open").waitFor({ state: "hidden" });
  await p.waitForTimeout(450);
  const yAfterReturn = await p.evaluate(() => window.scrollY);
  assert.ok(Math.abs(yAfterReturn - yAtCard) <= 3, `Video walkthrough return scroll mismatch: ${yAtCard} vs ${yAfterReturn}`);
  await p.locator("#eventCard-reception").scrollIntoViewIfNeeded();
  await p.waitForTimeout(550);

  await p.locator("#families").scrollIntoViewIfNeeded();
  await p.waitForTimeout(750);
  assert.equal(await p.locator("#families.on").count(), 1, "Families reading-order fade should trigger");

  // Include normal-speed mobile RSVP & guestbook wish interaction in walkthrough video
  await p.locator("#rsvp-sec").scrollIntoViewIfNeeded();
  await p.waitForTimeout(450);
  await p.locator("#attendNo").click();
  await p.waitForTimeout(260);
  await p.locator("#attendYes").click();
  await p.waitForTimeout(260);
  await p.locator("#guestNameInput").fill("Motion Preview Guest");
  await p.locator("#submitBtn").click();
  await p.locator("#success.show.saved-pop").waitFor({ state: "visible" });
  await p.waitForTimeout(650);

  await p.locator("#wishes").scrollIntoViewIfNeeded();
  await p.waitForTimeout(400);
  await p.locator("#wisherName").fill("Motion Reviewer");
  await p.locator("#wisherMsg").fill("Wishing Nahida & Tariq every blessing.");
  await p.locator(".wfl-submit").click();
  await p.locator("#wishThankYou.drawn").waitFor({ state: "visible" });
  await p.waitForTimeout(750);

  const videoPath = await p.video().path();
  await recCtx.close();
  const destVideo = path.join(ARTIFACTS_DIR, "folio-motion-mobile.webm");
  try { fs.copyFileSync(videoPath, destVideo); fs.unlinkSync(videoPath); } catch {}
  try { fs.copyFileSync(destVideo, path.join(ARTIFACTS_DIR, "folio-timeline-mobile.webm")); } catch {}

  // Clean up walkthrough synthetic entries so subsequent guest journeys start clean
  const admLogin = await fetch(`${BASE_URL}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin: ADMIN_PIN })
  });
  const admCookie = admLogin.headers.get("set-cookie");
  const admRsvps = await (await fetch(`${BASE_URL}/api/admin/rsvps`, { headers: { Cookie: admCookie } })).json();
  for (const r of admRsvps.rsvps || []) {
    if (r.name === "Motion Preview Guest") {
      await fetch(`${BASE_URL}/api/admin/rsvps/${encodeURIComponent(r.id)}`, { method: "DELETE", headers: { Cookie: admCookie } });
    }
  }
  const admWishes = await (await fetch(`${BASE_URL}/api/public/state`)).json();
  for (const w of admWishes.wishes || []) {
    if (w.name === "Motion Reviewer") {
      await fetch(`${BASE_URL}/api/admin/wishes/${encodeURIComponent(w.id)}`, { method: "DELETE", headers: { Cookie: admCookie } });
    }
  }

  // Script-failure fallback: content must remain visible even if invitation-app.js fails to load
  const failCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const failPage = await failCtx.newPage();
  await failPage.route("**/invitation-app.js", (route) => route.abort());
  await failPage.goto(BASE_URL, { waitUntil: "domcontentloaded" });
  await failPage.waitForTimeout(2000);
  const failVisible = await failPage.evaluate(() => {
    const names = document.getElementById("heroNames");
    const tl = document.getElementById("timelineMonth");
    return Boolean(
      names && tl &&
      getComputedStyle(document.getElementById("main")).visibility === "visible" &&
      parseFloat(getComputedStyle(names).opacity) > 0.9 &&
      parseFloat(getComputedStyle(tl).opacity) > 0.9
    );
  });
  assert.equal(failVisible, true, "Main content must become visible if animation script fails");
  await failCtx.close();

  // 5b. Reduced motion: cover static on load; tap takes guest straight to letter & static timeline immediately
  const rmCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    reducedMotion: "reduce"
  });
  const rmPage = await rmCtx.newPage();
  await rmPage.goto(BASE_URL, { waitUntil: "networkidle" });
  assert.equal(await rmPage.locator("#landing").isVisible(), true, "Cover must be visible immediately under reduced motion");
  await rmPage.locator("#openInviteBtn").click();
  await rmPage.waitForTimeout(80);
  assert.equal(await rmPage.locator("#landing").isVisible(), false, "Tap must take guest straight to letter under reduced motion");
  assert.equal(await rmPage.locator("#letter").isVisible(), true, "Letter must be immediately visible under reduced motion");
  assert.equal(await rmPage.locator("#letterSheet.letter-reveal").count(), 1);
  assert.equal(await rmPage.locator("#letterCoupleWrap.on").count(), 1);
  assert.equal(await rmPage.locator("#cdWrap.on").count(), 1);
  assert.equal(await rmPage.locator("#venue.venue-entered").count(), 1);
  assert.equal(await rmPage.locator("#venueStitch.stitched").count(), 1);
  assert.equal(await rmPage.locator("#eventCardsGrid .ev-card.in-view").count(), 4, "Reduced motion must immediately settle all 4 card headers");
  const rmTimelineStatic = await rmPage.evaluate(() => {
    const rows = Array.from(document.querySelectorAll("#eventCardsGrid .ev-tl-row"));
    const cards = Array.from(document.querySelectorAll("#eventCardsGrid .ev-card"));
    return {
      allOpaque: cards.every((el) => parseFloat(getComputedStyle(el).opacity) > 0.99),
      noArtScale: cards.every((el) => {
        const a = el.querySelector(".ev-card-hdr-art");
        return !a || getComputedStyle(a).transform === "none";
      }),
      allAligned: rows.every((row) => {
        const dot = row.querySelector(".tl-dot").getBoundingClientRect();
        const dr = row.querySelector(".ev-card-date-row").getBoundingClientRect();
        return Math.abs((dot.top + dot.height / 2) - (dr.top + dr.height / 2)) <= 2.5;
      })
    };
  });
  assert.equal(rmTimelineStatic.allOpaque && rmTimelineStatic.noArtScale && rmTimelineStatic.allAligned, true, "Reduced motion must render static aligned card timeline");
  assert.equal(await rmPage.locator("#families.on").count(), 1);
  assert.equal(await rmPage.locator("#closingPanel.closing-on").count(), 1);
  assert.equal(await rmPage.locator("#bgmBtn.show").isVisible(), true);
  await rmCtx.close();
  console.log("   ✓ Mobile walkthrough recording & reduced-motion folio verified.");
}

async function main() {
  const server = await startServer();
  let bChrome, bWebkit;
  try {
    await checkCleanSourceAndSecurity();
    bChrome = await chromium.launch({ channel: "chrome", headless: true }).catch(() => chromium.launch({ headless: true }));
    await checkDomainRestrictions(bChrome);
    await recordOpeningAndReducedMotion(bChrome);
    await runGuestJourney(bChrome, "chrome-mobile", { width: 390, height: 844 }, true);
    await runGuestJourney(bChrome, "chrome-desktop", { width: 1280, height: 800 }, false);
    await runAdminCheck(bChrome);

    bWebkit = await webkit.launch({ headless: true });
    await runGuestJourney(bWebkit, "webkit-iphone", { width: 390, height: 844 }, true);
    console.log("\nALL RED SILK WEDDING FOLIO CHECKS PASSED!");
  } finally {
    try { server.kill("SIGKILL"); } catch {}
    await Promise.race([
      Promise.allSettled([
        bChrome ? bChrome.close() : Promise.resolve(),
        bWebkit ? bWebkit.close() : Promise.resolve()
      ]),
      new Promise((r) => setTimeout(r, 2000))
    ]);
    try {
      if (fs.existsSync(localDataDir)) fs.rmSync(localDataDir, { recursive: true, force: true });
    } catch {}
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("\nE2E FAILED:", err);
  process.exit(1);
});
