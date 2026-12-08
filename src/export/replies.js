"use strict";

const { InputFile } = require("grammy");
const { readUsers } = require("../data/users");
const { buildUsersCsv } = require("./csv");
const { buildUsersXlsx } = require("./xlsx");

function usersCsvFilename() {
  return `users_${new Date().toISOString().slice(0, 10)}.csv`;
}

function usersXlsxFilename() {
  return `users_${new Date().toISOString().slice(0, 10)}.xlsx`;
}

async function replyWithUsersCsv(ctx) {
  const users = readUsers();
  await ctx.replyWithDocument(
    new InputFile(Buffer.from(buildUsersCsv(users), "utf8"), usersCsvFilename()),
    { caption: `📊 Користувачі: ${users.length}` }
  );
}

async function replyWithUsersXlsx(ctx) {
  const users = readUsers();
  await ctx.replyWithDocument(
    new InputFile(buildUsersXlsx(users), usersXlsxFilename()),
    { caption: `📊 Користувачі: ${users.length}` }
  );
}

module.exports = { usersCsvFilename, usersXlsxFilename, replyWithUsersCsv, replyWithUsersXlsx };
