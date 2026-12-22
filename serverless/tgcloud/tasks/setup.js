// Run by hand after a deploy: npx tgcloud run tasks/setup '{ env: { ADMIN_IDS: "1" } }'
// `env` holds the same settings as the .env file of the server. Only names are logged.
import { kv } from 'sdk';
import { createBotRuntime } from '../lib/bot.js';

const NAMES = ['ADMIN_IDS', 'ADMIN_USERNAME', 'WEBAPP_URL', 'PHONES_URL', 'INTERNAL_SYNC_SECRET', 'AI_ASSISTANT', 'GROQ_API_KEY', 'GITHUB_REPO', 'GITHUB_TOKEN'];

export default async function ({ env = {} }) {
  const unknown = Object.keys(env).filter(name => !NAMES.includes(name));
  if (unknown.length) throw new Error(`Unknown settings: ${unknown.join(', ')}`);
  const saved = { ...await kv.get('env'), ...env };
  await kv.set('env', saved);
  await createBotRuntime().setCommands();
  console.log(`Settings: ${Object.keys(saved).join(', ') || 'none'}`);
}
