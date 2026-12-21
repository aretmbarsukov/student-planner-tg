"use strict";

const { BoundedMap } = require("../utils/boundedMap");

// Enough for every real visitor; a flood of new addresses evicts the oldest.
const MAX_TRACKED_CLIENTS = 20000;

function rateLimit({ windowMs, max, maxClients = MAX_TRACKED_CLIENTS }) {
  const hits = new BoundedMap(maxClients);
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.reset <= now) hits.delete(key);
  }, windowMs);
  if (typeof timer.unref === "function") timer.unref();

  return (req, res, next) => {
    // Key by the route pattern (not the concrete URL) so varying an ID cannot
    // create an unlimited number of independent buckets.
    const route = (req.route && req.route.path) || req.baseUrl || req.path;
    const key = `${req.ip || "unknown"}|${route}`;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((entry.reset - now) / 1000))));
      return res.status(429).json({ ok: false, error: "Too many requests" });
    }
    return next();
  };
}

module.exports = { rateLimit };
