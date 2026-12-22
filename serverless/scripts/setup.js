// Sends the settings from serverless/.env to the bot this folder is linked to.
// Values are never printed: the CLI shows the arguments of a run, so only the
// line with the names is passed on.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const env = parseEnv(readFileSync(`${root}/.env`, 'utf8'));
const result = spawnSync(
  process.execPath,
  [`${root}/node_modules/@tgcloud/cli/bin/tgcloud.js`, 'run', 'tasks/setup', JSON.stringify({ env })],
  { cwd: root, encoding: 'utf8' }
);
const names = /Settings: [A-Z_, ]+/.exec(result.stdout || '');
if (names) {
  console.log(names[0]);
} else {
  console.error('The settings were not saved. Check `npx tgcloud status` and the names in serverless/.env.example.');
  process.exitCode = 1;
}
