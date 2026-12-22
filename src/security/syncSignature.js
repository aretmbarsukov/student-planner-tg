"use strict";

// Signs what the bot on Telegram Serverless sends to this server. Both hosts use
// this file, so they always agree on the format.
const crypto = require("crypto");

const MIN_SECRET_LENGTH = 32;
const MAX_AGE_MS = 5 * 60 * 1000;

const isUsableSecret = secret => typeof secret === "string" && secret.length >= MIN_SECRET_LENGTH;

function signSync({ secret, time, body }) {
  if (!isUsableSecret(secret)) throw new Error("The sync secret is missing or too short");
  return crypto.createHmac("sha256", secret).update(`${time}.${body}`).digest("hex");
}

/** True for a fresh body signed with the same secret; false for anything else. */
function verifySync({ secret, time, body, signature, now = Date.now() }) {
  if (!isUsableSecret(secret) || !/^\d{13}$/.test(String(time)) || !/^[0-9a-f]{64}$/.test(String(signature))) return false;
  if (Math.abs(now - Number(time)) > MAX_AGE_MS) return false;
  const expected = Buffer.from(signSync({ secret, time, body }), "hex");
  return crypto.timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

module.exports = { signSync, verifySync, isUsableSecret };
