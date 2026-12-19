/**
 * Capture a local, de-identified Phase-2 browser demo for QureSight.
 *
 * Prerequisites: QureSight frontend/backend running locally, a seeded temporary
 * demo database, Node 20+, and Chrome/Edge. This script never records a login
 * form, credential, real patient record, or online deployment.
 *
 * Required environment variables:
 *   QURESIGHT_DEMO_CLINICIAN_EMAIL / QURESIGHT_DEMO_CLINICIAN_PASSWORD
 *   QURESIGHT_DEMO_ADMIN_EMAIL / QURESIGHT_DEMO_ADMIN_PASSWORD
 * Optional:
 *   QURESIGHT_FRONTEND_URL (default http://localhost:3015)
 *   QURESIGHT_BACKEND_URL (default http://localhost:8000)
 *   CHROME_PATH, FFMPEG_PATH
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = path.join(root, "results", "demo");
const FRONTEND_URL = process.env.QURESIGHT_FRONTEND_URL || "http://localhost:3015";
const BACKEND_URL = process.env.QURESIGHT_BACKEND_URL || "http://localhost:8000";
const WIDTH = 1280;
const HEIGHT = 800;
let activeStage = "startup";

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean);
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error("Chrome/Edge not found. Set CHROME_PATH to its executable.");
  return found;
}

async function waitForJson(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.eventHandlers = new Set();
    this.ws.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message || JSON.stringify(message.error)));
        else pending.resolve(message.result);
      } else if (message.method) {
        for (const handler of this.eventHandlers) handler(message);
      }
    });
  }

  async open() {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(`Browser evaluation failed: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`);
    }
    return result.result?.value;
  }

  onEvent(handler) { this.eventHandlers.add(handler); }
  offEvent(handler) { this.eventHandlers.delete(handler); }
  close() { try { this.ws.close(); } catch {} }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(cdp, predicate, label, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await cdp.eval(predicate);
    if (value) return value;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function login(role) {
  const prefix = `QURESIGHT_DEMO_${role}`;
  const email = process.env[`${prefix}_EMAIL`];
  const password = process.env[`${prefix}_PASSWORD`];
  if (!email || !password) throw new Error(`Set ${prefix}_EMAIL and ${prefix}_PASSWORD for the isolated demo account.`);
  const response = await fetch(`${BACKEND_URL}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, expectedRole: role }),
  });
  if (!response.ok) throw new Error(`${role} demo login failed with HTTP ${response.status}.`);
  const result = await response.json();
  const token = result.accessToken || result.access_token;
  if (!token) throw new Error(`${role} login response did not include an access token.`);
  return { email, token, refreshToken: result.refreshToken || result.refresh_token || "", user: result.user || {} };
}

async function seedSession(cdp, session, { showOnboarding = false } = {}) {
  await cdp.send("Page.navigate", { url: `${FRONTEND_URL}/login` });
  await waitFor(cdp, `document.readyState === "complete"`, "login page");
  await cdp.eval(`(() => {
    document.cookie = "access_token=${session.token}; path=/; SameSite=Lax";
    localStorage.setItem("quresight_access_token", ${JSON.stringify(session.token)});
    localStorage.setItem("quresight_refresh_token", ${JSON.stringify(session.refreshToken)});
    localStorage.setItem("quresight_user_data", ${JSON.stringify(JSON.stringify(session.user))});
    localStorage.setItem("quresight_user_email", ${JSON.stringify(session.email)});
    localStorage.setItem("quresight_user_name", "QureSight Demo");
    localStorage.setItem("quresight_language", "en");
    if (${showOnboarding ? "true" : "false"}) localStorage.removeItem("quresight_onboarding_v1_completed");
    else localStorage.setItem("quresight_onboarding_v1_completed", "true");
    return true;
  })()`);
}

async function navigate(cdp, route, waitMs = 1100) {
  await cdp.send("Page.navigate", { url: `${FRONTEND_URL}${route}` });
  await waitFor(cdp, `document.readyState === "complete"`, `${route} load`);
  await sleep(waitMs);
}

async function clickText(cdp, text, selector = "button") {
  const result = await cdp.eval(`(() => {
    const wanted = ${JSON.stringify(text)};
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .find((item) => (item.innerText || item.textContent || "").includes(wanted));
    if (!el) return false;
    el.click(); return true;
  })()`);
  if (!result) throw new Error(`Could not find clickable ${selector} containing: ${text}`);
}

async function screenshot(cdp, fileName, scrollSelector = null) {
  if (scrollSelector) {
    await cdp.eval(`document.querySelector(${JSON.stringify(scrollSelector)})?.scrollIntoView({block:"center",behavior:"instant"})`);
    await sleep(300);
  }
  const png = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  fs.writeFileSync(path.join(outputDir, fileName), Buffer.from(png.data, "base64"));
}

async function capturePdf(cdp, buttonText, outputName, beforeFiles) {
  await clickText(cdp, buttonText);
  const deadline = Date.now() + 12000;
  let stableCandidate = null;
  while (Date.now() < deadline) {
    const pdfs = fs.readdirSync(outputDir)
      .filter((name) => name.toLowerCase().endsWith(".pdf") && !beforeFiles.has(name));
    for (const name of pdfs) {
      const source = path.join(outputDir, name);
      if (fs.existsSync(`${source}.crdownload`)) continue;
      const stat = fs.statSync(source);
      if (stat.size < 1024) continue;
      const now = Date.now();
      if (stableCandidate?.name === name && stableCandidate.size === stat.size) {
        if (now - stableCandidate.seenAt >= 500) {
          const target = path.join(outputDir, outputName);
          fs.renameSync(source, target);
          return target;
        }
      } else {
        stableCandidate = { name, size: stat.size, seenAt: now };
      }
    }
    if (!pdfs.length) stableCandidate = null;
    await sleep(250);
  }
  throw new Error(`The ${buttonText} action did not produce a completed PDF download.`);
}

function cleanupZeroBytePdfs() {
  for (const name of fs.readdirSync(outputDir)) {
    if (!name.toLowerCase().endsWith(".pdf")) continue;
    const file = path.join(outputDir, name);
    if (fs.statSync(file).size === 0) fs.rmSync(file, { force: true });
  }
}

function startScreencast(cdp, frameDir, intervalMs = 100) {
  fs.mkdirSync(frameDir, { recursive: true });
  let frameCount = 0;
  let latestFrame = null;
  let writeQueue = Promise.resolve();
  const handler = (message) => {
    if (message.method !== "Page.screencastFrame") return;
    const { data, sessionId } = message.params;
    latestFrame = Buffer.from(data, "base64");
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  };
  cdp.onEvent(handler);
  const timer = setInterval(() => {
    if (!latestFrame) return;
    const outputPath = path.join(frameDir, `frame-${String(frameCount++).padStart(6, "0")}.jpg`);
    const frame = latestFrame;
    writeQueue = writeQueue.then(() => fs.promises.writeFile(outputPath, frame));
  }, intervalMs);
  const startPromise = cdp.send("Page.startScreencast", {
    format: "jpeg", quality: 66, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 2,
  });
  return {
    async stop() {
      clearInterval(timer);
      await cdp.send("Page.stopScreencast").catch(() => {});
      cdp.offEvent(handler);
      await startPromise.catch(() => {});
      await writeQueue;
      return frameCount;
    },
  };
}

async function makeVideo(frameDir, frameCount) {
  if (frameCount < 30) throw new Error(`Only captured ${frameCount} video frames; not enough for a demo clip.`);
  const ffmpegCandidates = [
    process.env.FFMPEG_PATH,
    "C:\\ffmpeg\\bin\\ffmpeg.exe",
    "C:\\Users\\P RUSHIDHAR\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.0.2-full_build\\bin\\ffmpeg.exe",
    "ffmpeg",
  ].filter(Boolean);
  const ffmpeg = ffmpegCandidates.find((candidate) => candidate === "ffmpeg" || fs.existsSync(candidate));
  if (!ffmpeg) throw new Error("ffmpeg not found. Set FFMPEG_PATH to the executable.");
  const args = [
    "-y", "-hide_banner", "-loglevel", "error", "-framerate", "10",
    "-i", path.join(frameDir, "frame-%06d.jpg"), "-vf",
    `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease,pad=${WIDTH}:${HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=0x111827,setsar=1`,
    "-c:v", "libx264", "-preset", "fast",
    "-crf", "24", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
    path.join(outputDir, "phase2-demo.mp4"),
  ];
  await new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, args, { stdio: ["ignore", "ignore", "pipe"] });
    let errorText = "";
    child.stderr.on("data", (chunk) => { errorText += chunk.toString(); });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`ffmpeg failed (${code}): ${errorText}`)));
  });
}

async function main() {
  await fetch(`${FRONTEND_URL}/api/health`).then((r) => { if (!r.ok) throw new Error("Frontend is not healthy."); });
  await fetch(`${BACKEND_URL}/health`).then((r) => { if (!r.ok) throw new Error("Backend is not healthy."); });
  fs.mkdirSync(outputDir, { recursive: true });
  for (const name of fs.readdirSync(outputDir)) {
    if (name.toLowerCase().endsWith(".pdf") || name === "ckd-debug.png") {
      fs.rmSync(path.join(outputDir, name), { force: true });
    }
  }

  const browserPath = findBrowserExecutable();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "quresight-phase2-capture-"));
  const frameDir = fs.mkdtempSync(path.join(os.tmpdir(), "quresight-phase2-frames-"));
  const port = 9400 + Math.floor(Math.random() * 300);
  const browser = spawn(browserPath, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-background-networking", `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`, "about:blank",
  ], { stdio: "ignore" });

  let cdp;
  let cast;
  try {
    await waitForJson(`http://127.0.0.1:${port}/json/version`);
    const targets = await waitForJson(`http://127.0.0.1:${port}/json/list`);
    const pageTarget = targets.find((target) => target.type === "page");
    cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await cdp.open();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: outputDir });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false,
    });
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    });

    const clinician = await login("CLINICIAN");
    const admin = await login("ADMIN");
    await seedSession(cdp, clinician);
    cast = startScreencast(cdp, frameDir, 100);

    activeStage = "R1 CKD screen and report";
    // R1: open the clinician workspace, using only the synthetic demo account.
    await navigate(cdp, "/doctor");
    await screenshot(cdp, "r1-clinician-workspace.png");
    await sleep(1800);
    await navigate(cdp, "/predict/chronic-kidney", 900);
    await clickText(cdp, "Evaluate Renal Panel");
    await waitFor(cdp, `document.body.innerText.toLowerCase().includes("dual-engine comparison")`, "live CKD prediction", 45000);
    await cdp.eval(`([...document.querySelectorAll("h3")].find((el) => (el.innerText || "").includes("Dual-Engine Comparison")))?.scrollIntoView({block:"center",behavior:"instant"})`);
    await sleep(3500);
    await screenshot(cdp, "r1-ckd-dual-engine-result.png");
    await sleep(2200);
    await cdp.eval(`([...document.querySelectorAll("h3")].find((el) => (el.innerText || "").includes("Top Contributing Features")))?.scrollIntoView({block:"center",behavior:"instant"})`);
    await sleep(300);
    const ckdPdfBefore = new Set(fs.readdirSync(outputDir).filter((name) => name.toLowerCase().endsWith(".pdf")));
    await capturePdf(cdp, "Download 1-Page Clinician Report", "r1-ckd-clinician-report.pdf", ckdPdfBefore);
    await sleep(1500);

    activeStage = "R1 public WDBC screen and report";
    // R1 second disease: publicly sourced Wisconsin Diagnostic Breast Cancer
    // WDBC feature inputs with a clearly synthetic demo subject.
    await navigate(cdp, "/predict/breast-cancer", 1300);
    await cdp.eval(`(() => {
      const setInput = (el, value) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        setter.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      };
      const name = [...document.querySelectorAll("input")].find(el => (el.placeholder || "").includes("Elena Vance"));
      const age = [...document.querySelectorAll("input")].find(el => (el.placeholder || "").includes("54"));
      if (name) setInput(name, "Public WDBC Demo Sample");
      if (age) setInput(age, "45");
      return { name: Boolean(name), age: Boolean(age) };
    })()`);
    await clickText(cdp, "Run Dual-Engine Screening");
    await waitFor(cdp, `document.body.innerText.includes("Download 1-Page Clinician Report")`, "WDBC inference and report", 50000);
    await cdp.eval(`([...document.querySelectorAll("button")].find(el => (el.innerText || "").includes("Download 1-Page Clinician Report")))?.scrollIntoView({block:"center",behavior:"instant"})`);
    await screenshot(cdp, "r1-wdbc-dual-engine-result.png");
    await sleep(1800);
    const wdbcPdfBefore = new Set(fs.readdirSync(outputDir).filter((name) => name.toLowerCase().endsWith(".pdf")));
    await capturePdf(cdp, "Download 1-Page Clinician Report", "r1-wdbc-clinician-report.pdf", wdbcPdfBefore);
    await sleep(1800);

    activeStage = "R2 measured CV and live predictions";
    // R2: measured 5-fold CV comparison plus real predictions from both models.
    await navigate(cdp, "/benchmarks");
    await waitFor(cdp, `Boolean(document.querySelector('[data-testid="r2-run-classical"]'))`, "R2 live controls");
    await screenshot(cdp, "r2-cross-validation-table.png", "table");
    await sleep(2200);
    await cdp.eval(`document.querySelector('[data-testid="r2-run-classical"]')?.click()`);
    await waitFor(cdp, `((document.querySelector('[data-testid="r2-classical-result"]')?.innerText)||"").includes("Malignancy Prob:")`, "live classical prediction");
    await cdp.eval(`document.querySelector('[data-testid="r2-run-quantum"]')?.click()`);
    await waitFor(cdp, `((document.querySelector('[data-testid="r2-quantum-result"]')?.innerText)||"").includes("Malignancy Prob:")`, "live VQC prediction");
    await screenshot(cdp, "r2-live-model-predictions.png", "[data-testid=\"r2-classical-result\"]");
    await sleep(2500);

    activeStage = "R3 MIT-BIH ECG analysis and report";
    // R3: run the cached, real MIT-BIH held-out public record through the model.
    await navigate(cdp, "/predict/heart-disease", 1200);
    await clickText(cdp, "PhysioNet MIT-BIH Signal (360 Hz)");
    await waitFor(cdp, `Boolean(document.querySelector('canvas'))`, "ECG waveform panel");
    await waitFor(cdp, `document.body.innerText.includes("MIT-BIH #233")`, "MIT-BIH record 233 analysis", 45000);
    await screenshot(cdp, "r3-ecg-abnormal-beats.png", "canvas");
    await sleep(2200);
    await screenshot(cdp, "r3-ecg-classification-report.png", "[class*=\"grid-cols-1\"]");
    await sleep(1800);
    const ecgPdfBefore = new Set(fs.readdirSync(outputDir).filter((name) => name.toLowerCase().endsWith(".pdf")));
    await capturePdf(cdp, "1-Page Research Report", "r3-ecg-clinician-report.pdf", ecgPdfBefore);

    activeStage = "R4 role, rate-limit and audit demonstrations";
    // R4: clinician is denied the admin-only console, then admin executes a
    // non-mutating 4-request rate-limit demo and views the resulting audit row.
    await navigate(cdp, "/admin", 1200);
    await screenshot(cdp, "r4-clinician-admin-denied.png");
    await sleep(1800);
    await seedSession(cdp, admin);
    await navigate(cdp, "/admin", 1800);
    await waitFor(cdp, `document.body.innerText.includes("Audit Trail")`, "admin audit console");
    await screenshot(cdp, "r4-admin-audit-trail.png");
    await clickText(cdp, "R4 Security Guard & 429 Demo");
    await clickText(cdp, "Run 4-Request Non-Mutating Burst");
    await waitFor(cdp, `document.body.innerText.includes("HTTP 429")`, "429 rate-limit demonstration");
    await screenshot(cdp, "r4-rate-limit-429.png");
    await sleep(1800);
    await clickText(cdp, "Audit Trail");
    await waitFor(cdp, `document.body.innerText.includes("RATE_LIMIT_EXCEEDED")`, "audit row for rate limit", 15000);
    await screenshot(cdp, "r4-admin-audit-event.png");
    await sleep(2200);

    activeStage = "R5 Telugu mobile, voice and onboarding";
    // R5: real 360px mobile layout, Telugu translation and replayable tour.
    await seedSession(cdp, clinician, { showOnboarding: true });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 360, height: 800, deviceScaleFactor: 1, mobile: true,
    });
    await navigate(cdp, "/predict/chronic-kidney", 1200);
    await waitFor(cdp, `Boolean(document.querySelector('[data-testid="onboarding-tour"]'))`, "first-run onboarding");
    await cdp.eval(`document.querySelector('[data-testid="lang-switch-compact-te"]')?.click()`);
    await waitFor(cdp, `document.documentElement.lang === "te"`, "Telugu language selection");
    await waitFor(cdp, `/[\u0C00-\u0C7F]/.test(document.querySelector("h1")?.innerText || "")`, "localized CKD main heading");
    await screenshot(cdp, "r5-telugu-onboarding-mobile-360px.png");
    await sleep(1800);
    await cdp.eval(`document.querySelector('[data-testid="onboarding-skip-btn"]')?.click()`);
    await sleep(350);
    await cdp.eval(`(() => {
      const button = [...document.querySelectorAll("button")].find((item) => /Evaluate Renal Panel|మూత్రపిండ పరీక్ష విశ్లేషించండి|किडनी पैनल/.test(item.innerText || item.textContent || ""));
      button?.click(); return Boolean(button);
    })()`);
    await waitFor(cdp, `Boolean(document.querySelector('[data-testid="speak-status-btn"]'))`, "voice status control after Telugu screening", 45000);
    await cdp.eval(`document.querySelector('[data-testid="speak-status-btn"]')?.click()`);
    const voiceMessage = await waitFor(cdp, `document.querySelector('[data-testid="voice-status-message"]')?.innerText || ""`, "voice message or missing-voice fallback", 8000);
    const mobileLayout = await cdp.eval(`({width:window.innerWidth,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth})`);
    if (mobileLayout.documentWidth > 361 || mobileLayout.bodyWidth > 361) {
      throw new Error(`CKD screen overflows at 360px: ${JSON.stringify(mobileLayout)}`);
    }
    await screenshot(cdp, "r5-telugu-result-and-voice-mobile-360px.png", '[data-testid="speak-status-btn"]');
    await sleep(2200);
    await cdp.eval(`document.querySelector('[data-testid="mobile-replay-onboarding-btn"]')?.click()`);
    await waitFor(cdp, `Boolean(document.querySelector('[data-testid="onboarding-tour"]'))`, "replayable onboarding");
    await screenshot(cdp, "r5-onboarding-replay-mobile-360px.png");
    await sleep(2000);
    cleanupZeroBytePdfs();
    fs.writeFileSync(path.join(outputDir, "capture-metadata.json"), JSON.stringify({
      generatedAt: new Date().toISOString(),
      dataScope: "Local isolated demo users, public WDBC sample and de-identified PhysioNet MIT-BIH record 233; no real patient data.",
      viewport: { desktop: `${WIDTH}x${HEIGHT}`, mobile: "360x800" },
      mobileLayout: mobileLayout,
      teluguMainHeadingVerified: true,
      voiceStatusOrFallback: voiceMessage,
      videoAudioTrack: false,
      evidence: fs.readdirSync(outputDir).filter((name) => {
        const file = path.join(outputDir, name);
        return (name.endsWith(".png") || name.endsWith(".pdf") || name.endsWith(".mp4")) && fs.statSync(file).size > 0;
      }).sort(),
    }, null, 2));

    // Return to a desktop size before finishing the recording.
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false,
    });
    await sleep(1200);
  } finally {
    let frameCount = 0;
    if (cast) frameCount = await cast.stop().catch(() => 0);
    await cdp?.send("Browser.close").catch(() => {});
    cdp?.close();
    if (browser.exitCode === null) {
      await Promise.race([
        new Promise((resolve) => browser.once("exit", resolve)),
        sleep(5000),
      ]);
    }
    if (browser.exitCode === null) browser.kill();
    await makeVideo(frameDir, frameCount);
    try { fs.rmSync(frameDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
    try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }

  const videoPath = path.join(outputDir, "phase2-demo.mp4");
  const stat = fs.statSync(videoPath);
  console.log(`Saved Phase-2 screenshots to ${outputDir}`);
  console.log(`Saved browser demo video (${(stat.size / 1024 / 1024).toFixed(1)} MiB): ${videoPath}`);
}

main().catch((error) => {
  console.error(`Capture failed during ${activeStage}: ${error.message || error}`);
  process.exitCode = 1;
});
