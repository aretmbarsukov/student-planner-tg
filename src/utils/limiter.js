"use strict";

const { BoundedMap } = require("./boundedMap");

// Counts recent actions of each person in memory.
function createLimiter({ max, windowMs }) {
  const times = new BoundedMap(10000);
  const recent = userId => {
    const since = Date.now() - windowMs;
    return (times.get(userId) || []).filter(time => time > since);
  };
  return {
    isLimited: userId => recent(userId).length >= max,
    record: userId => times.set(userId, [...recent(userId), Date.now()])
  };
}

module.exports = { createLimiter };
