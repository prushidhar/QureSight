/**
 * QureSight R5 + NFR Real Headless Chrome E2E, 360px Mobile & axe-core Accessibility Scanner
 * Zero extra npm packages: uses Node 24 native WebSocket + Chrome DevTools Protocol (CDP)
 * + installed `node_modules/axe-core/axe.min.js`.
 *
 * Prerequisites: Local backend (:8000) and frontend (:3000) running.
 * Usage: node scripts/e2e-and-a11y.mjs
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_URL = process.env.E2E_FRONTEND_URL || "http://localhost:3000";
const BACKEND_URL = process.env.E2E_BACKEND_URL || "http://localhost:8000";
const AXE_SOURCE = fs.readFileSync(path.resolve(__dirname, "../node_modules/axe-core/axe.min.js"), "utf8");
const REPORT_OUT = path.resolve(__dirname, "../../results/e2e_a11y_report.json");

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error("No Chrome/Chromium/Edge binary found. Set CHROME_PATH.");
}

async function waitForJson(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {}
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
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
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${res.exceptionDetails.text} ${JSON.stringify(res.exceptionDetails.exception?.description || "")}`);
    }
    return res.result?.value;
  }

  async close() {
    try { this.ws.close(); } catch {}
  }
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForSelector(cdp, selector, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await cdp.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    if (found) return true;
    await sleep(250);
  }
  return false;
}

async function registerAndLoginTempUser() {
  const configuredEmail = (process.env.E2E_CLINICIAN_EMAIL || "").trim();
  const configuredPassword = process.env.E2E_CLINICIAN_PASSWORD || "";

  // Verify fb67ba1 least-privilege default on self-registration when running against an isolated DB
  let selfRegDefaultRole = null;
  if (configuredEmail && configuredPassword) {
    if (process.env.E2E_VERIFY_SELF_REG_PATIENT === "1") {
      const pTag = crypto.randomBytes(4).toString("hex");
      const patReg = await fetch(`${BACKEND_URL}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: `e2e_pat_${pTag}@example.org`, password: `E2ePat!${pTag}9`, full_name: "E2E Least Priv" }),
      });
      if (patReg.status === 201) {
        const patBody = await patReg.json();
        selfRegDefaultRole = patBody?.user?.role || null;
        if (selfRegDefaultRole !== "PATIENT") {
          throw new Error(`Expected self-registration default role PATIENT, got: ${selfRegDefaultRole}`);
        }
      }
    }
    const login = await fetch(`${BACKEND_URL}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: configuredEmail, password: configuredPassword, expectedRole: "CLINICIAN" }),
    });
    if (!login.ok) {
      throw new Error(`Clinician login failed (${login.status}): ${await login.text()}`);
    }
    const data = await login.json();
    const token = data.accessToken || data.access_token;
    const refreshToken = data.refreshToken || data.refresh_token || "";
    if (!token) throw new Error("Login did not return access token");
    return {
      email: configuredEmail,
      password: configuredPassword,
      token,
      refreshToken,
      selfRegDefaultRole,
      user: data.user || { email: configuredEmail, fullName: "E2E Clinician", role: "CLINICIAN" },
    };
  }

  // Fallback check: self-registration now defaults to least-privilege PATIENT (fb67ba1).
  const tag = crypto.randomBytes(4).toString("hex");
  const email = `e2e_${tag}@example.org`;
  const password = `E2ePass!${tag}9`;
  const reg = await fetch(`${BACKEND_URL}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, full_name: "E2E Verifier" }),
  });
  if (!reg.ok && reg.status !== 201 && reg.status !== 409) {
    throw new Error(`Register failed (${reg.status}): ${await reg.text()}`);
  }
  const login = await fetch(`${BACKEND_URL}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!login.ok) {
    throw new Error(`Login failed (${login.status}): ${await login.text()}`);
  }
  const data = await login.json();
  const role = data?.user?.role || "";
  if (role !== "CLINICIAN") {
    throw new Error(
      `Self-registration correctly defaulted to least-privilege role '${role}'. Set E2E_CLINICIAN_EMAIL and E2E_CLINICIAN_PASSWORD to run clinician inference E2E checks.`
    );
  }
  const token = data.accessToken || data.access_token;
  const refreshToken = data.refreshToken || data.refresh_token || "";
  if (!token) throw new Error("Login did not return access token");
  return { email, password, token, refreshToken, selfRegDefaultRole: role, user: data.user };
}

async function runAxeAndOverflow(cdp, route, viewportWidth = 360, viewportHeight = 800) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: viewportWidth,
    height: viewportHeight,
    deviceScaleFactor: 1,
    mobile: viewportWidth <= 500,
  });
  await cdp.send("Page.navigate", { url: `${FRONTEND_URL}${route}` });
  await sleep(2200);

  const layout = await cdp.eval(`(() => ({
    url: location.href,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyScrollWidth: document.body ? document.body.scrollWidth : 0,
    lang: document.documentElement.lang,
    hasMain: Boolean(document.querySelector('main, #main-content')),
    hasH1: Boolean(document.querySelector('h1')),
  }))()`);

  // Inject axe-core & run WCAG 2.1 A/AA checks
  await cdp.eval(AXE_SOURCE);
  const axeResult = await cdp.eval(`(async () => {
    const res = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
    return {
      passes: res.passes.length,
      violations: res.violations.map(v => ({
        id: v.id,
        impact: v.impact,
        description: v.help,
        nodes: v.nodes.length,
        targets: v.nodes.slice(0, 3).map(n => n.target.join(' ')),
      })),
    };
  })()`);

  const seriousOrCritical = axeResult.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  const totalRules = axeResult.passes + axeResult.violations.length;
  const estScore = totalRules > 0 ? Math.round((axeResult.passes / totalRules) * 100) : 100;

  return {
    route,
    viewport: `${viewportWidth}x${viewportHeight}`,
    scrollWidth: layout.scrollWidth,
    innerWidth: layout.innerWidth,
    overflowPx: Math.max(0, layout.scrollWidth - layout.innerWidth),
    horizontalOverflow: layout.scrollWidth > layout.innerWidth + 1,
    hasMain: layout.hasMain,
    hasH1: layout.hasH1,
    axePasses: axeResult.passes,
    axeRuleScorePct: estScore,
    criticalOrSeriousCount: seriousOrCritical.length,
    violations: axeResult.violations,
  };
}

async function main() {
  const browserPath = findBrowserExecutable();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "quresight_chrome_e2e_"));
  const port = 9222 + Math.floor(Math.random() * 500);

  const proc = spawn(
    browserPath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  let cdp = null;
  try {
    await waitForJson(`http://127.0.0.1:${port}/json/version`, 15000);
    const targets = await waitForJson(`http://127.0.0.1:${port}/json/list`, 10000);
    const pageTarget = targets.find((t) => t.type === "page") || targets[0];
    cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await cdp.open();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");

    const outboundRequests = [];
    const consoleEntries = [];
    cdp.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.method === "Network.requestWillBeSent" && msg.params?.request) {
        outboundRequests.push({
          url: String(msg.params.request.url || ""),
          postData: String(msg.params.request.postData || ""),
        });
      } else if (msg.method === "Runtime.consoleAPICalled" && Array.isArray(msg.params?.args)) {
        const text = msg.params.args.map((a) => String(a.value ?? a.description ?? "")).join(" ");
        consoleEntries.push(text);
      }
    });

    // 1. Register/login clinician & seed session in browser
    const tempUser = await registerAndLoginTempUser();
    const publicRoutes = ["/", "/login", "/register"];
    const routeResults = [];

    for (const r of publicRoutes) {
      routeResults.push(await runAxeAndOverflow(cdp, r, 360, 800));
    }

    // Seed authenticated session cleanly using exact TOKEN_KEYS from src/lib/api.ts
    await cdp.send("Page.navigate", { url: `${FRONTEND_URL}/login` });
    await sleep(600);
    await cdp.eval(`(() => {
      document.cookie = "access_token=${tempUser.token}; path=/; SameSite=Lax";
      localStorage.setItem("quresight_access_token", ${JSON.stringify(tempUser.token)});
      if (${JSON.stringify(tempUser.refreshToken)}) {
        localStorage.setItem("quresight_refresh_token", ${JSON.stringify(tempUser.refreshToken)});
      }
      localStorage.setItem("quresight_user_data", ${JSON.stringify(JSON.stringify(tempUser.user))});
      localStorage.setItem("quresight_user_email", ${JSON.stringify(tempUser.email)});
      localStorage.setItem("quresight_user_name", ${JSON.stringify(tempUser.user.fullName || tempUser.user.username || "E2E Verifier")});
      localStorage.setItem("quresight_language", "en");
      localStorage.removeItem("quresight_onboarding_v1_completed");
      return true;
    })()`);

    // 2. Scan authenticated routes (including R4 role portals, R2 /benchmarks, and R5 /evidence-matrix & /vault) at 360x800
    const appRoutes = ["/home", "/doctor", "/lab", "/patient", "/admin", "/predict", "/predict/chronic-kidney", "/predict/breast-cancer", "/predict/heart-disease", "/benchmarks", "/evidence-matrix", "/vault", "/history", "/settings"];
    for (const r of appRoutes) {
      routeResults.push(await runAxeAndOverflow(cdp, r, 360, 800));
    }

    // 3. R5 Demo Acceptance E2E Flow at 360x800
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
    await cdp.send("Page.navigate", { url: `${FRONTEND_URL}/predict/chronic-kidney` });
    await sleep(1500);

    // 3a. Verify Onboarding auto-opens (first run) & replay button works
    const onboardingAutoShown = await waitForSelector(cdp, '[data-testid="onboarding-tour"]', 5000);
    if (onboardingAutoShown) {
      await cdp.eval(`document.querySelector('[data-testid="onboarding-skip-btn"]')?.click()`);
      await sleep(300);
    }
    await cdp.eval(`document.querySelector('[data-testid="mobile-replay-onboarding-btn"]')?.click()`);
    const onboardingReplayed = await waitForSelector(cdp, '[data-testid="onboarding-tour"]', 5000);
    const onboardingStepText = await cdp.eval(`document.querySelector('[data-testid="onboarding-tour"]')?.innerText || ''`);
    await cdp.eval(`document.querySelector('[data-testid="onboarding-skip-btn"]')?.click()`);
    await sleep(250);

    // 3b. Switch UI to Telugu (te) and verify persistence across reload
    await cdp.eval(`document.querySelector('[data-testid="lang-switch-compact-te"]')?.click()`);
    await sleep(500);
    const teLangBeforeReload = await cdp.eval(`document.documentElement.lang`);
    const hasTeluguBefore = await cdp.eval(`/[\u0C00-\u0C7F]/.test(document.body.innerText)`);
    await cdp.send("Page.reload", { ignoreCache: false });
    await sleep(1600);
    const teLangAfterReload = await cdp.eval(`document.documentElement.lang`);
    const hasTeluguAfter = await cdp.eval(`/[\u0C00-\u0C7F]/.test(document.body.innerText)`);

    // 3c. Complete real CKD screening flow (calls live backend model!)
    const clickedEval = await cdp.eval(`(() => {
      const btns = [...document.querySelectorAll('button')];
      const b = btns.find(el => /Evaluate Renal Panel|మూత్రపిండ పరీక్ష విశ్లేషించండి|किडनी पैनल/.test(el.textContent || ''));
      if (b) { b.click(); return true; }
      return false;
    })()`);
    const gotVoiceControls = await waitForSelector(cdp, '[data-testid="speak-status-btn"]', 20000);
    const overflowAfterResult = await cdp.eval(`Math.max(0, document.documentElement.scrollWidth - window.innerWidth)`);

    // 3d. Speak non-sensitive Telugu status cue (with honest voice fallback check)
    let voiceMsg = "";
    if (gotVoiceControls) {
      await cdp.eval(`document.querySelector('[data-testid="speak-status-btn"]')?.click()`);
      await waitForSelector(cdp, '[data-testid="voice-status-message"]', 4000);
      voiceMsg = await cdp.eval(`document.querySelector('[data-testid="voice-status-message"]')?.innerText || ''`);
    }

    // 3e. Switch to Hindi (hi) and confirm Devanagari script renders
    await cdp.eval(`document.querySelector('[data-testid="lang-switch-compact-hi"]')?.click()`);
    await sleep(500);
    const hiLang = await cdp.eval(`document.documentElement.lang`);
    const hasHindi = await cdp.eval(`/[\u0900-\u097F]/.test(document.body.innerText)`);

    const e2eSummary = {
      onboardingAutoShown,
      onboardingReplayed,
      onboardingSample: onboardingStepText.slice(0, 120),
      teluguBeforeReload: { lang: teLangBeforeReload, hasTeluguScript: hasTeluguBefore },
      teluguAfterReload: { lang: teLangAfterReload, hasTeluguScript: hasTeluguAfter },
      clickedEvaluateRenal: clickedEval,
      realResultAndVoiceRendered: gotVoiceControls,
      overflowPxAfterResult360: overflowAfterResult,
      voiceStatusCueOrFallback: voiceMsg,
      hindiSwitch: { lang: hiLang, hasDevanagariScript: hasHindi },
      passed:
        onboardingReplayed &&
        teLangAfterReload === "te" &&
        hasTeluguAfter &&
        clickedEval &&
        gotVoiceControls &&
        overflowAfterResult <= 1 &&
        Boolean(voiceMsg) &&
        hiLang === "hi" &&
        hasHindi,
    };

    // 4. R2 /benchmarks Live Dual-Model Prediction Check & Stale-Claim Guard
    await cdp.send("Page.navigate", { url: `${FRONTEND_URL}/benchmarks` });
    await waitForSelector(cdp, '[data-testid="r2-run-classical"]', 10000);
    await sleep(600);
    const benchBodyText = await cdp.eval(`document.body.innerText || ''`);
    const forbiddenStaleFound = ["ResNet-34 96.8%", "+6.7%", "+10.6%", "1,840 ms", "1,240 ms"].filter((s) =>
      benchBodyText.includes(s)
    );
    await cdp.eval(`document.querySelector('[data-testid="r2-run-classical"]')?.click()`);
    const gotClassicalLive = await (async () => {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        const txt = await cdp.eval(`document.querySelector('[data-testid="r2-classical-result"]')?.innerText || ''`);
        if (txt.includes("Malignancy Prob:")) return txt;
        await sleep(300);
      }
      return "";
    })();
    await cdp.eval(`document.querySelector('[data-testid="r2-run-quantum"]')?.click()`);
    const gotQuantumLive = await (async () => {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        const txt = await cdp.eval(`document.querySelector('[data-testid="r2-quantum-result"]')?.innerText || ''`);
        if (txt.includes("Malignancy Prob:")) return txt;
        await sleep(300);
      }
      return "";
    })();
    const r2LiveCheck = {
      forbiddenStaleFound,
      classicalRendered: Boolean(gotClassicalLive),
      classicalExcerpt: gotClassicalLive.replace(/\s+/g, " ").slice(0, 180),
      quantumRendered: Boolean(gotQuantumLive),
      quantumExcerpt: gotQuantumLive.replace(/\s+/g, " ").slice(0, 180),
      passed:
        forbiddenStaleFound.length === 0 &&
        Boolean(gotClassicalLive) &&
        Boolean(gotQuantumLive) &&
        gotClassicalLive.includes("Classical") &&
        gotQuantumLive.includes("VQC"),
    };

    // 5. R5 Localization E2E Check on /evidence-matrix and /vault at 360x800
    const checkResearchRouteI18n = async (route, expectedTe, expectedHi, expandAudit = false) => {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
      await cdp.send("Page.navigate", { url: `${FRONTEND_URL}${route}` });
      await sleep(1400);

      await cdp.eval(`document.querySelector('[data-testid="lang-switch-compact-te"]')?.click()`);
      await sleep(1200);
      const teState = await cdp.eval(`(() => {
        const mainText = document.querySelector('main, #main-content')?.innerText || document.body.innerText || '';
        return {
          lang: document.documentElement.lang,
          h1: document.querySelector('h1')?.innerText?.trim() || '',
          hasExpected: mainText.includes(${JSON.stringify(expectedTe)}),
          hasTeluguScript: /[\u0C00-\u0C7F]/.test(mainText),
          leakedKeys: (mainText.match(/\\b(evidence|vault|research)\\.[a-z0-9_.]+/gi) || []).slice(0, 5),
          overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        };
      })()`);

      await cdp.eval(`document.querySelector('[data-testid="lang-switch-compact-hi"]')?.click()`);
      await sleep(1600);
      let expandedOk = !expandAudit;
      if (expandAudit) {
        await cdp.eval(`(() => {
          const btn = [...document.querySelectorAll('button')].find(b => b.hasAttribute('aria-expanded'));
          if (btn) btn.click();
        })()`);
        await sleep(300);
        expandedOk = await cdp.eval(`(document.querySelector('main, #main-content')?.innerText || '').includes('परीक्षित परिकल्पना')`);
      }
      const hiState = await cdp.eval(`(() => {
        const mainText = document.querySelector('main, #main-content')?.innerText || document.body.innerText || '';
        return {
          lang: document.documentElement.lang,
          h1: document.querySelector('h1')?.innerText?.trim() || '',
          hasExpected: mainText.includes(${JSON.stringify(expectedHi)}),
          hasDevanagariScript: /[\u0900-\u097F]/.test(mainText),
          leakedKeys: (mainText.match(/\\b(evidence|vault|research)\\.[a-z0-9_.]+/gi) || []).slice(0, 5),
          overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
          expandedHypothesisLocalized: ${JSON.stringify(expandedOk)},
        };
      })()`);

      await cdp.eval(`document.querySelector('[data-testid="lang-switch-compact-en"]')?.click()`);
      await sleep(300);

      return {
        route,
        te: teState,
        hi: hiState,
        passed:
          teState.lang === "te" &&
          teState.hasExpected &&
          teState.hasTeluguScript &&
          teState.leakedKeys.length === 0 &&
          teState.overflowPx <= 1 &&
          hiState.lang === "hi" &&
          hiState.hasExpected &&
          hiState.hasDevanagariScript &&
          hiState.leakedKeys.length === 0 &&
          hiState.overflowPx <= 1 &&
          hiState.expandedHypothesisLocalized,
      };
    };

    const evidenceI18n = await checkResearchRouteI18n(
      "/evidence-matrix",
      "బహుమితీయ క్లినికల్ ఆధారాల పట్టిక",
      "बहुआयामी क्लिनिकल साक्ष्य तालिका",
      false
    );
    const vaultI18n = await checkResearchRouteI18n(
      "/vault",
      "క్లినికల్ స్టడీ & ప్రయోగ వాల్ట్",
      "क्लिनिकल अध्ययन एवं प्रयोग वॉल्ट",
      true
    );
    const r5ResearchRoutesI18n = {
      evidenceMatrix: evidenceI18n,
      vault: vaultI18n,
      passed: evidenceI18n.passed && vaultI18n.passed,
    };

    // 6. R4 Privacy Regression Check: zero outbound translation/canary leaks during language switches
    const canaries = ["CANARY_PATIENT_R4_9912", "Creatinine 9.87 mg/dL", "PVC_CANARY_ECG_7721"];
    const reqStartIdx = outboundRequests.length;
    const logStartIdx = consoleEntries.length;

    await cdp.send("Page.navigate", { url: `${FRONTEND_URL}/predict/chronic-kidney` });
    await sleep(1200);
    await cdp.eval(`(() => {
      const host = document.createElement('div');
      host.id = 'r4-privacy-canary';
      host.textContent = 'Patient: CANARY_PATIENT_R4_9912 | Lab: Creatinine 9.87 mg/dL | ECG: PVC_CANARY_ECG_7721';
      (document.querySelector('main, #main-content') || document.body).appendChild(host);
    })()`);
    await cdp.eval(`document.querySelector('[data-testid="lang-switch-compact-te"], [data-testid="lang-switch-header-te"]')?.click()`);
    await sleep(700);
    await cdp.eval(`document.querySelector('[data-testid="lang-switch-compact-hi"], [data-testid="lang-switch-header-hi"]')?.click()`);
    await sleep(700);
    await cdp.eval(`document.querySelector('[data-testid="lang-switch-compact-en"], [data-testid="lang-switch-header-en"]')?.click()`);
    await sleep(400);

    const switchReqs = outboundRequests.slice(reqStartIdx);
    const switchLogs = consoleEntries.slice(logStartIdx);
    const forbiddenUrls = switchReqs.filter((r) =>
      /\/api\/ai\/translate|translate\.googleapis\.com|mymemory\.translated\.net|generativelanguage\.googleapis\.com/i.test(r.url)
    );
    const leakedInRequests = switchReqs.filter((r) =>
      canaries.some((c) => r.url.includes(c) || r.postData.includes(c))
    );
    const leakedInLogs = switchLogs.filter((l) => canaries.some((c) => l.includes(c)));
    const legacyCachesPresent = await cdp.eval(
      `Boolean(localStorage.getItem('quresight_i18n_v1_te') || localStorage.getItem('quresight_i18n_v1_hi'))`
    );

    // Direct unauthenticated call to /api/ai/translate-batch must now be rejected (401)
    const unauthBatchResp = await fetch(`${FRONTEND_URL}/api/ai/translate-batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        texts: ["Clinical Workstation", ...canaries],
        targetLanguage: "te",
      }),
    });
    const directBatchResp = await fetch(`${FRONTEND_URL}/api/ai/translate-batch`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tempUser.token}`,
      },
      body: JSON.stringify({
        texts: ["Clinical Workstation", ...canaries],
        targetLanguage: "te",
      }),
    });
    const directBatchJson = await directBatchResp.json();
    const batchLocalOnly =
      unauthBatchResp.status === 401 &&
      directBatchResp.status === 200 &&
      directBatchJson.provider === "local-catalog" &&
      directBatchJson.translations?.["Clinical Workstation"] === "క్లినికల్ వర్క్‌స్టేషన్" &&
      canaries.every((c) => directBatchJson.translations?.[c] === c);

    const r4TranslationPrivacy = {
      forbiddenTranslationRequests: forbiddenUrls.length,
      canaryLeaksInRequests: leakedInRequests.length,
      canaryLeaksInConsoleLogs: leakedInLogs.length,
      legacyCachesPresent,
      batchLocalCatalogOnly: batchLocalOnly,
      passed:
        forbiddenUrls.length === 0 &&
        leakedInRequests.length === 0 &&
        leakedInLogs.length === 0 &&
        !legacyCachesPresent &&
        batchLocalOnly,
    };

    const report = {
      timestampUtc: new Date().toISOString(),
      browser: path.basename(browserPath),
      viewport: "360x800",
      routes: routeResults,
      e2eDemoFlow: e2eSummary,
      r2LiveCheck,
      r5ResearchRoutesI18n,
      r4TranslationPrivacy,
    };

    fs.mkdirSync(path.dirname(REPORT_OUT), { recursive: true });
    fs.writeFileSync(REPORT_OUT, JSON.stringify(report, null, 2), "utf8");

    console.log("=== 360px Mobile & axe-core Summary ===");
    for (const rr of routeResults) {
      console.log(
        `${rr.route.padEnd(28)} | overflow=${String(rr.overflowPx).padStart(3)}px | axe=${rr.axeRuleScorePct}% | crit/ser=${rr.criticalOrSeriousCount} | totalViol=${rr.violations.length}`
      );
    }
    console.log("=== R5 E2E Demo Acceptance Flow ===");
    console.log(JSON.stringify(e2eSummary, null, 2));
    console.log("=== R2 Live Same-Input Prediction Check ===");
    console.log(JSON.stringify(r2LiveCheck, null, 2));
    console.log("=== R5 /evidence-matrix & /vault i18n Switch Check ===");
    console.log(JSON.stringify(r5ResearchRoutesI18n, null, 2));
    console.log("=== R4 Translation Privacy Regression Check ===");
    console.log(JSON.stringify(r4TranslationPrivacy, null, 2));
    console.log(`Saved report to: ${REPORT_OUT}`);

    const anyOverflow = routeResults.some((r) => r.horizontalOverflow);
    const anyCritSer = routeResults.some((r) => r.criticalOrSeriousCount > 0);
    if (
      !e2eSummary.passed ||
      !r2LiveCheck.passed ||
      !r5ResearchRoutesI18n.passed ||
      !r4TranslationPrivacy.passed ||
      anyOverflow ||
      anyCritSer
    ) {
      process.exitCode = 1;
    }
  } finally {
    if (cdp) await cdp.close();
    try { proc.kill(); } catch {}
    await sleep(300);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error("E2E/A11y script error:", err);
  process.exit(1);
});
