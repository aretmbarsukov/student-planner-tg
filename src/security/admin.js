"use strict";

const { ADMIN_IDS, ADMIN_USERNAME } = require("../config");

function isAdmin(ctxOrUser) {
  const user = ctxOrUser && (ctxOrUser.from || ctxOrUser.user || ctxOrUser);
  if (!user || user.id === undefined || user.id === null) return false;
  const id = String(user.id);
  const username = String(user.username || "").replace(/^@/, "").toLowerCase();
  return ADMIN_IDS.has(id) || Boolean(ADMIN_USERNAME && username && username === ADMIN_USERNAME);
}

module.exports = { isAdmin };
