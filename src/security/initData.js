"use strict";

const crypto = require("crypto");
const { MAX_INIT_DATA_LENGTH } = require("../config");

function verifyInitData(initData, botToken, maxAgeSeconds = 24 * 60 * 60) {
  // Fail closed: without a bot token there is no way to verify the signature,
  // so no caller may be treated as authenticated.
  if (!botToken) return { ok: false, error: "Mini App authentication is unavailable" };

  if (!initData || typeof initData !== "string") {
    return { ok: false, error: "initData is required" };
  }
  if (initData.length > MAX_INIT_DATA_LENGTH) {
    return { ok: false, error: "initData is too large" };
  }

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) {
    return { ok: false, error: "initData hash is missing or malformed" };
  }
  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  // Telegram WebApp initData signature per official docs:
  //   secret_key = HMAC_SHA256(key = "WebAppData", message = botToken)
  //   hash       = HMAC_SHA256(key = secret_key, message = data_check_string)
  const secretKey = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const expected = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  const expectedBuffer = Buffer.from(expected, "utf8");
  const actualBuffer = Buffer.from(hash, "utf8");
  const valid =
    expectedBuffer.length === actualBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, actualBuffer);

  if (!valid) return { ok: false, error: "invalid initData signature" };

  const authDate = Number(params.get("auth_date"));
  const age = Date.now() / 1000 - authDate;
  if (!Number.isFinite(authDate) || authDate <= 0 || age > maxAgeSeconds || age < -300) {
    return { ok: false, error: "initData has expired" };
  }

  let user = null;
  try {
    user = JSON.parse(params.get("user") || "null");
  } catch (error) {
    user = null;
  }
  if (!user || typeof user !== "object" || Array.isArray(user)) user = null;

  return { ok: true, user };
}

module.exports = { verifyInitData };
