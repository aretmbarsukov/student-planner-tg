"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");

const {
  normalizeConfig,
  verifyInitData,
  buildUsersCsv,
  jsonForInlineScript,
  escapeHtml
} = require("../server.js");

const BOT_TOKEN = "123456:TEST-TOKEN";

function signedInitData({ authDate = Math.floor(Date.now() / 1000), user = { id: 42, username: "tester" } } = {}) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    user: JSON.stringify(user),
    query_id: "AAH"
  });
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  params.set("hash", crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex"));
  return params.toString();
}

test("initData rejects tampering, expiry, future dates, and missing secrets", () => {
  const now = Math.floor(Date.now() / 1000);
  assert.equal(verifyInitData(signedInitData(), BOT_TOKEN).ok, true);
  assert.equal(verifyInitData(signedInitData().replace("tester", "attacker"), BOT_TOKEN).ok, false);
  assert.equal(verifyInitData(signedInitData({ authDate: now - 90_000 }), BOT_TOKEN).ok, false);
  assert.equal(verifyInitData(signedInitData({ authDate: now + 3600 }), BOT_TOKEN).ok, false);
  assert.equal(verifyInitData(signedInitData(), "").ok, false);
  assert.equal(verifyInitData("x".repeat(9000), BOT_TOKEN).ok, false);
  assert.equal(verifyInitData("auth_date=1&hash=zz", BOT_TOKEN).ok, false);
});

test("normalizeConfig clamps hostile lesson indexes and declared counts", () => {
  const result = normalizeConfig({
    profile: { group: "10-A" },
    schedule: {
      slotsCount: 1_000_000_000,
      timetable: {
        "1": [
          { period: 1_000_000_000, subject: "Math" },
          { period: 2, subject: "Physics" }
        ]
      },
      subjects: [{ name: "Math" }, { name: "Physics" }]
    }
  }, "en");

  assert.ok(result.schedule.slots.length <= 24);
  assert.ok(result.schedule.timetable["1"].length <= 24);
});

test("normalizeConfig caps subjects, exams, grades, and attendance", () => {
  const result = normalizeConfig({
    schedule: {
      subjects: Array.from({ length: 5000 }, (_, index) => ({ name: `Subject ${index}` }))
    },
    exams: Array.from({ length: 5000 }, (_, index) => ({ subject: `Exam ${index}` })),
    grades: Array.from({ length: 50000 }, () => 5),
    attendance: Object.fromEntries(
      Array.from({ length: 5000 }, (_, index) => [`subject_${index}`, { present: 1, absent: 2 }])
    )
  }, "en");

  assert.ok(result.schedule.subjects.length <= 300);
  assert.ok(result.exams.length <= 800);
  assert.ok(Object.keys(result.attendance).length <= 300);
});

test("CSV export neutralizes spreadsheet formulas", () => {
  const csv = buildUsersCsv([{
    id: "=cmd|' /C calc'!A0",
    username: "+SUM(1,1)",
    firstName: "@evil",
    lastName: "-2+3",
    lang: "en",
    platform: "ios",
    firstSeen: "2026-01-01T00:00:00.000Z",
    lastSeen: "2026-01-01T00:00:00.000Z",
    configsGenerated: 1
  }]);

  assert.match(csv, /'=cmd/);
  assert.match(csv, /'\+SUM/);
  assert.match(csv, /'@evil/);
  assert.match(csv, /'-2\+3/);
});

test("inline-script JSON cannot break out of a script element", () => {
  const payload = "</script><script>alert(1)</script>";
  const encoded = jsonForInlineScript(payload);
  assert.ok(!encoded.includes("</script>"));
  assert.ok(encoded.includes("\\u003c/script\\u003e"));
});

test("HTML escaping encodes attribute-breaking characters", () => {
  assert.equal(escapeHtml('<a href="x">&'), "&lt;a href=&quot;x&quot;&gt;&amp;");
});
