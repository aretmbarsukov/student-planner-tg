"use strict";

const { InputFile } = require("grammy");
const { BOT_TOKEN } = require("../config");
const {
  readUsers,
  restoreUsers,
  onUsersChanged,
  getLastReportAt,
  restoreLastReportAt
} = require("../data/users");
const { readInbox, restoreInbox, onInboxChanged } = require("../data/inbox");
const { readAnswers, restoreAnswers, onAnswersChanged } = require("../data/answers");

// Free hosting wipes the disk on every sleep, restart and deploy. The user list,
// the inbox and the owner's answers for the AI are therefore mirrored into ONE
// pinned message in the owner's private chat with the bot and merged back by ID
// after each start.
const BACKUP_FILE_NAME = "student-planner-users.json";
const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15000;
const UPLOAD_TIMEOUT_MS = 60000;
const MAX_UPLOAD_RETRY_MS = 10 * 60 * 1000;

const CAPTION =
  "💾 Список користувачів, питання, побажання й відповіді для ШІ (автоматична копія).\n" +
  "Не видаляй і не відкріплюй це повідомлення та не закріплюй інших у цьому чаті: " +
  "звідси бот відновлює дані після перезапуску сервера.";

class InvalidBackupError extends Error {}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const requestSignal = () => AbortSignal.timeout(REQUEST_TIMEOUT_MS);
const uploadSignal = () => AbortSignal.timeout(UPLOAD_TIMEOUT_MS);

// Telegram descriptions are safe to log; other messages may hold the file URL with the token.
function errorReason(error) {
  return (error && (error.description || error.code || error.name)) || "unknown error";
}

async function downloadTelegramFile(filePath) {
  const response = await fetch(
    `https://api.telegram.org/file/bot${BOT_TOKEN}/${filePath}`,
    { signal: requestSignal() }
  );
  if (!response.ok) throw new Error(`File download failed: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

function createUsersBackup({
  api,
  ownerId,
  botId,
  fetchFile = downloadTelegramFile,
  debounceMs = 10000,
  retryDelaysMs = [1000, 2000, 4000, 8000],
  backgroundRetryMs = 60000,
  // Longer than the time a host keeps the old server running during a deploy.
  settleMs = 3 * 60 * 1000,
  logger = console
}) {
  let ready = false;
  let dirty = false;
  let messageId = null;
  let pinned = false;
  // Identity of the saved file this process last read or wrote.
  let knownFileId = null;
  let timer = null;
  let failedUploads = 0;
  let running = Promise.resolve();

  function isOwnBackup(message) {
    return Boolean(
      message &&
      message.document &&
      message.document.file_name === BACKUP_FILE_NAME &&
      message.from &&
      Number(message.from.id) === Number(botId)
    );
  }

  async function findBackupMessage() {
    let chat;
    try {
      chat = await api.getChat(ownerId, requestSignal());
    } catch (error) {
      // The owner has never opened the bot, so nothing can be saved there yet.
      if (error && error.error_code === 400) return null;
      throw error;
    }
    const message = chat && chat.pinned_message;
    if (isOwnBackup(message)) return message;
    if (message) logger.warn("Users backup: the latest pinned message is not a backup.");
    return null;
  }

  function parseBackup(data) {
    if (data.length > MAX_BACKUP_BYTES) throw new InvalidBackupError("file is too large");
    let list;
    try {
      list = JSON.parse(data.toString("utf8"));
    } catch {
      throw new InvalidBackupError("file is not valid JSON");
    }
    // The first version of the file was a bare list without the report time.
    const backup = Array.isArray(list) ? { users: list } : list;
    if (!backup || !Array.isArray(backup.users)) throw new InvalidBackupError("file is not a user list");
    return backup;
  }

  async function mergeFrom(message) {
    if (Number(message.document.file_size || 0) > MAX_BACKUP_BYTES) {
      throw new InvalidBackupError("file is too large");
    }
    const file = await api.getFile(message.document.file_id, requestSignal());
    const backup = parseBackup(await fetchFile(file.file_path));
    const total = restoreUsers(backup.users);
    restoreLastReportAt(backup.lastReportAt);
    restoreInbox(backup.inbox);
    restoreAnswers(backup.answers);
    messageId = message.message_id;
    pinned = true;
    knownFileId = message.document.file_unique_id;
    return total;
  }

  async function restoreOnce() {
    const message = await findBackupMessage();
    if (!message) return "empty";
    const total = await mergeFrom(message);
    logger.log(`Users backup: restored, ${total} users.`);
    return "restored";
  }

  // During a deploy the old server may save people after this one has started.
  // Take them in before writing, so that an upload never drops anyone.
  async function syncWithSaved() {
    const message = await findBackupMessage();
    if (message) {
      if (message.document.file_unique_id !== knownFileId) await mergeFrom(message);
    } else if (pinned) {
      // Deleted, unpinned or covered by another pin: only a new message can be
      // found again after a restart.
      messageId = null;
    }
  }

  // Until the saved list is loaded `ready` stays false and nothing is uploaded:
  // an empty list after a failed start must never replace the saved one.
  async function restoreWithRetries(delays) {
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await restoreOnce();
        ready = true;
        if (dirty) scheduleUpload(debounceMs);
        setTimeout(() => {
          dirty = true;
          flush();
        }, settleMs).unref();
        return result;
      } catch (error) {
        if (error instanceof InvalidBackupError) {
          logger.error(`Users backup: ${error.message}. It is left untouched and saving is off; unpin it to start a new list.`);
          return "invalid";
        }
        if (attempt >= delays.length) {
          logger.error("Users backup: could not load the saved list, will keep trying:", errorReason(error));
          setTimeout(() => restoreWithRetries([]), backgroundRetryMs).unref();
          return "unavailable";
        }
        await delay(delays[attempt]);
      }
    }
  }

  function rememberFile(message) {
    knownFileId = (message && message.document && message.document.file_unique_id) || null;
  }

  async function editBackupMessage(file) {
    try {
      const message = await api.editMessageMedia(
        ownerId,
        messageId,
        { type: "document", media: file, caption: CAPTION },
        undefined,
        uploadSignal()
      );
      rememberFile(message);
      return true;
    } catch (error) {
      if (/not modified/i.test(error.description || "")) return true;
      // Only a 400 means the message is gone; anything else is temporary.
      if (error.error_code !== 400) throw error;
      return false;
    }
  }

  async function upload() {
    await syncWithSaved();
    const snapshot = { users: readUsers(), lastReportAt: getLastReportAt(), inbox: readInbox(), answers: readAnswers() };
    const json = `${JSON.stringify(snapshot, null, 2)}\n`;
    const createFile = () => new InputFile(Buffer.from(json, "utf8"), BACKUP_FILE_NAME);

    if (messageId === null || !(await editBackupMessage(createFile()))) {
      pinned = false;
      const message = await api.sendDocument(
        ownerId,
        createFile(),
        { caption: CAPTION, disable_notification: true },
        uploadSignal()
      );
      messageId = message.message_id;
      rememberFile(message);
    }
    if (!pinned) {
      await api.pinChatMessage(ownerId, messageId, { disable_notification: true }, requestSignal());
      pinned = true;
    }
  }

  function scheduleUpload(waitMs) {
    // An upload that is already planned also covers newer changes, so steady
    // traffic cannot postpone it forever.
    if (timer) return;
    timer = setTimeout(flush, waitMs);
    timer.unref();
  }

  // Uploads run one after another; calling this again while idle is harmless.
  // Resolves to true when everything known so far is in the saved copy.
  function flush() {
    clearTimeout(timer);
    timer = null;
    running = running.then(async () => {
      if (!ready) return false;
      if (!dirty) return true;
      dirty = false;
      try {
        await upload();
        failedUploads = 0;
        return true;
      } catch (error) {
        dirty = true;
        failedUploads += 1;
        logger.error("Users backup: upload failed, will retry:", errorReason(error));
        scheduleUpload(Math.min(backgroundRetryMs * 2 ** (failedUploads - 1), MAX_UPLOAD_RETRY_MS));
        return false;
      }
    });
    return running;
  }

  function start() {
    const onChange = () => {
      dirty = true;
      if (ready) scheduleUpload(debounceMs);
    };
    onUsersChanged(onChange);
    onInboxChanged(onChange);
    onAnswersChanged(onChange);
    return restoreWithRetries(retryDelaysMs);
  }

  return { start, flush, isReady: () => ready };
}

module.exports = { createUsersBackup, BACKUP_FILE_NAME };
