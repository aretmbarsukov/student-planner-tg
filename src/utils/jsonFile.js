"use strict";

const fs = require("fs");
const path = require("path");

// Writes a private JSON file through a temporary one, so a crash never leaves half a file.
function saveJsonFile(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600
  });
  fs.renameSync(temporaryPath, filePath);
}

module.exports = { saveJsonFile };
