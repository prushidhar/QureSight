/**
 * QureSight R4 Regression Suite for Next.js /api/ai/* and /api/chat Routes
 * Verifies:
 *   1. 401 unauthenticated rejection across all 9 routes
 *   2. 403 wrong-role rejection for PATIENT, LAB_TECH, and ADMIN across all 8 /api/ai/* routes
 *   3. 400 malformed JSON & Zod schema rejection (no canary input echoed)
 *   4. 413 oversized payload rejection (raw byte limit)
 *   5. 200 clinician allow path with X-RateLimit-* headers
 *   6. 429 rate limiting + Retry-After on translate-batch, ask-consultation, and synthesize-analysis
 *
 * Requires running Next.js (:3000) and FastAPI (:8000) plus env creds:
 *   R4_CLINICIAN_EMAIL / R4_CLINICIAN_PASSWORD
 *   R4_PATIENT_EMAIL   / R4_PATIENT_PASSWORD
 *   R4_LAB_EMAIL       / R4_LAB_PASSWORD
 *   R4_ADMIN_EMAIL     / R4_ADMIN_PASSWORD
 *
 * Usage: node scripts/test-next-api-r4.mjs
 */

import assert from "node:assert/strict";

const FRONTEND = process.env.R4_FRONTEND_URL || "http://localhost:3000";
const BACKEND = process.env.R4_BACKEND_URL || "http://127.0.0.1:8000";

const CLINICIAN_ONLY_ROUTES = [
  "/api/ai/translate-batch",
  "/api/ai/translate",
  "/api/ai/ask-consultation",
  "/api/ai/synthesize-analysis",
  "/api/ai/cardiac-consultation",
  "/api/ai/clinical-advice",
  "/api/ai/parse-report",
  "/api/ai/validate-upload",
];

const ALL_ROUTES = [...CLINICIAN_ONLY_ROUTES, "/api/chat"];

async function loginRole(email, password, expectedRole) {
  assert.ok(email && password, `Missing credentials for role ${expectedRole}`);
  const r = await fetch(`${BACKEND}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, expectedRole }),
  });
  assert.equal(r.status, 200, `Login failed for ${expectedRole}: ${r.status}`);
  const data = await r.json();
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${data.accessToken}`,
  };
}

async function main() {
  // 1. Unauthenticated 401 across all 9 routes
  for (const ep of ALL_ROUTES) {
    const r = await fetch(`${FRONTEND}${ep}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(r.status, 401, `Expected 401 unauth on ${ep}, got ${r.status}`);
  }

  // 2. Log in all 4 roles
  const clinHdr = await loginRole(process.env.R4_CLINICIAN_EMAIL, process.env.R4_CLINICIAN_PASSWORD, "CLINICIAN");
  const patHdr = await loginRole(process.env.R4_PATIENT_EMAIL, process.env.R4_PATIENT_PASSWORD, "PATIENT");
  const labHdr = await loginRole(process.env.R4_LAB_EMAIL, process.env.R4_LAB_PASSWORD, "LAB_TECH");
  const adminHdr = await loginRole(process.env.R4_ADMIN_EMAIL, process.env.R4_ADMIN_PASSWORD, "ADMIN");

  // 3. Wrong-role 403 matrix (PATIENT, LAB_TECH, ADMIN denied on all 8 /api/ai/* routes)
  let denied403Count = 0;
  for (const [role, hdr] of [["PATIENT", patHdr], ["LAB_TECH", labHdr], ["ADMIN", adminHdr]]) {
    for (const ep of CLINICIAN_ONLY_ROUTES) {
      const r = await fetch(`${FRONTEND}${ep}`, {
        method: "POST",
        headers: hdr,
        body: "{}",
      });
      assert.equal(r.status, 403, `Expected 403 for ${role} on ${ep}, got ${r.status}`);
      denied403Count++;
    }
  }

  // 4. Malformed JSON (400), Zod schema errors (400, no canary echo), oversized body (413)
  const canary = "CANARY_SECRET_PATIENT_9911";
  const badJsonChecks = [
    ["/api/ai/translate-batch", `{${canary}`],
    ["/api/ai/ask-consultation", `{${canary}`],
    ["/api/ai/synthesize-analysis", `{${canary}`],
    ["/api/chat", `{${canary}`],
  ];
  for (const [ep, body] of badJsonChecks) {
    const r = await fetch(`${FRONTEND}${ep}`, { method: "POST", headers: clinHdr, body });
    assert.equal(r.status, 400, `Expected 400 malformed JSON on ${ep}, got ${r.status}`);
    const txt = await r.text();
    assert.ok(!txt.includes(canary), `Canary leaked in 400 response from ${ep}`);
  }

  const zodChecks = [
    ["/api/ai/translate-batch", { texts: [canary], targetLanguage: "fr" }],
    ["/api/ai/ask-consultation", { question: "", patientInfo: { name: canary } }],
    ["/api/ai/synthesize-analysis", { risk_score: 999, patient_info: { name: canary } }],
    ["/api/chat", { message: "" }],
  ];
  for (const [ep, payload] of zodChecks) {
    const r = await fetch(`${FRONTEND}${ep}`, {
      method: "POST",
      headers: clinHdr,
      body: JSON.stringify(payload),
    });
    assert.equal(r.status, 400, `Expected 400 Zod error on ${ep}, got ${r.status}`);
    const txt = await r.text();
    assert.ok(!txt.includes(canary), `Canary leaked in Zod error from ${ep}`);
  }

  const sizeChecks = [
    ["/api/ai/translate-batch", JSON.stringify({ texts: ["a".repeat(25000)], targetLanguage: "te" })],
    ["/api/ai/ask-consultation", JSON.stringify({ question: "a".repeat(25000) })],
    ["/api/ai/synthesize-analysis", JSON.stringify({ prediction: "a".repeat(33000) })],
  ];
  for (const [ep, body] of sizeChecks) {
    const r = await fetch(`${FRONTEND}${ep}`, { method: "POST", headers: clinHdr, body });
    assert.equal(r.status, 413, `Expected 413 oversized on ${ep}, got ${r.status}`);
  }

  // 5. Verify /api/chat strips/ignores client-supplied patient context and returns 200
  const chatResp = await fetch(`${FRONTEND}/api/chat`, {
    method: "POST",
    headers: patHdr,
    body: JSON.stringify({ message: "Show my patient history", userContext: { recentScreenings: [{ patientName: canary }] } }),
  });
  assert.equal(chatResp.status, 200);
  const chatText = await chatResp.text();
  assert.ok(!chatText.includes(canary), "/api/chat echoed client-supplied patient context");

  // 6. Rate-limit 429 + Retry-After on translate-batch, ask-consultation, synthesize-analysis
  const rateResults = {};
  const targets = [
    ["/api/ai/translate-batch", { texts: ["Clinical Workstation"], targetLanguage: "te" }],
    ["/api/ai/ask-consultation", { question: "Compare classical vs quantum" }],
    ["/api/ai/synthesize-analysis", { condition: "breast-cancer", prediction: "Benign", confidence: 85, risk_score: 18 }],
  ];
  for (const [ep, payload] of targets) {
    let saw200 = 0;
    let saw429 = false;
    let retryAfter = null;
    // Account for earlier malformed/zod/size requests already consuming bucket slots (up to 25 total)
    for (let i = 0; i < 25; i++) {
      const r = await fetch(`${FRONTEND}${ep}`, {
        method: "POST",
        headers: clinHdr,
        body: JSON.stringify(payload),
      });
      if (r.status === 200) {
        saw200++;
        assert.ok(r.headers.get("x-ratelimit-limit"), `Missing X-RateLimit-Limit on ${ep}`);
      } else if (r.status === 429) {
        saw429 = true;
        retryAfter = r.headers.get("retry-after");
        break;
      } else {
        throw new Error(`Unexpected status ${r.status} during rate-limit test on ${ep}`);
      }
    }
    assert.ok(saw200 >= 1, `Expected at least one 200 on ${ep}`);
    assert.ok(saw429, `Expected 429 rate limit on ${ep}`);
    assert.ok(retryAfter && Number(retryAfter) >= 1, `Missing valid Retry-After on ${ep}`);
    rateResults[ep] = { ok200BeforeLimit: saw200, hit429: saw429, retryAfter };
  }

  console.log(JSON.stringify({
    unauth401Checked: ALL_ROUTES.length,
    wrongRole403Checked: denied403Count,
    malformedJson400Checked: badJsonChecks.length,
    zod400Checked: zodChecks.length,
    oversized413Checked: sizeChecks.length,
    rateLimit429: rateResults,
    passed: true,
  }, null, 2));
}

main().catch((err) => {
  console.error("Next.js API R4 test failed:", err.message);
  process.exit(1);
});
