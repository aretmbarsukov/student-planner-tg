"use strict";

const { Bot } = require("grammy");
const { BOT_TOKEN } = require("../config");
const { registerHandlers } = require("./handlers");

function createBot() {
  if (!BOT_TOKEN) return null;
  const bot = new Bot(BOT_TOKEN);
  registerHandlers(bot);
  return bot;
}

module.exports = { createBot };
