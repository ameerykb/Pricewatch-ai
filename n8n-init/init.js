/**
 * PriceWatch AI - one-time n8n setup (runs in the "n8n-init" container).
 *
 * 1. Creates the n8n credentials (Postgres, read-only Postgres, Gemini, Slack, SMTP)
 *    from the values in your .env file
 * 2. Imports all workflows from ./workflows
 * 3. Publishes (activates) the scraper, the weekly report and the web chat agent
 *
 * It only runs once. To run it again: set FORCE_IMPORT=true in .env, then
 *   docker compose up -d --force-recreate n8n-init n8n
 * (this overwrites the workflows in n8n with the files from ./workflows)
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MARKER = '/home/node/.n8n/.pricewatch-imported';
const env = process.env;

function n8n(args) {
  console.log(`> n8n ${args.join(' ')}`);
  execFileSync('n8n', args, { stdio: 'inherit', env });
}

if (fs.existsSync(MARKER) && String(env.FORCE_IMPORT).toLowerCase() !== 'true') {
  console.log('PriceWatch AI already set up - skipping import (set FORCE_IMPORT=true to redo it).');
  process.exit(0);
}

const missing = ['N8N_ENCRYPTION_KEY', 'POSTGRES_USER', 'POSTGRES_PASSWORD'].filter((k) => !env[k]);
if (missing.length) {
  console.error(`Missing required settings in .env: ${missing.join(', ')}`);
  process.exit(1);
}
for (const k of ['GEMINI_API_KEY', 'SLACK_BOT_TOKEN']) {
  if (!env[k] || env[k].startsWith('xoxb-your')) {
    console.warn(`WARNING: ${k} is not set in .env - the matching nodes will fail until you add it ` +
      `(in .env + FORCE_IMPORT=true, or directly in n8n under Credentials).`);
  }
}

const credentials = [
  {
    id: 'pwCredPostgresRW', name: 'PriceWatch DB', type: 'postgres',
    data: { host: 'postgres', port: 5432, database: 'pricewatch', user: env.POSTGRES_USER,
            password: env.POSTGRES_PASSWORD, ssl: 'disable', allowUnauthorizedCerts: false, sshTunnel: false },
  },
  {
    id: 'pwCredPostgresRO', name: 'PriceWatch DB (read-only)', type: 'postgres',
    data: { host: 'postgres', port: 5432, database: 'pricewatch', user: 'pricewatch_readonly',
            password: env.READONLY_DB_PASSWORD || 'readonly_change_me', ssl: 'disable',
            allowUnauthorizedCerts: false, sshTunnel: false },
  },
  {
    id: 'pwCredGeminiApi1', name: 'Gemini API', type: 'googlePalmApi',
    data: { host: env.GEMINI_API_HOST || 'https://generativelanguage.googleapis.com', apiKey: env.GEMINI_API_KEY || 'add-your-key' },
  },
  {
    id: 'pwCredSlackBot01', name: 'Slack Bot', type: 'slackApi',
    data: { accessToken: env.SLACK_BOT_TOKEN || 'xoxb-add-your-token' },
  },
  {
    id: 'pwCredSmtpMail01', name: 'Gmail SMTP', type: 'smtp',
    data: { user: env.SMTP_USER || '', password: env.SMTP_PASSWORD || '', host: env.SMTP_HOST || 'smtp.gmail.com',
            port: Number(env.SMTP_PORT || 465), secure: true },
  },
];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-'));
const credFile = path.join(tmp, 'credentials.json');
fs.writeFileSync(credFile, JSON.stringify(credentials), { mode: 0o600 });

try {
  n8n(['import:credentials', `--input=${credFile}`]);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const WORKFLOWS_DIR = env.WORKFLOWS_DIR || '/workflows';
n8n(['import:workflow', '--separate', `--input=${WORKFLOWS_DIR}`]);

// n8n prints some import problems without failing, so verify the workflows really exist.
const listed = execFileSync('n8n', ['list:workflow'], { env, encoding: 'utf8' });
const expected = ['pw01DailyScraper', 'pw02PriceAlertAI', 'pw03WeeklyReport', 'pw04ChatAgentWeb', 'pw05SlackChatBot', 'pw06ErrorHandler'];
const notImported = expected.filter((id) => !listed.includes(id));
if (notImported.length) {
  console.error(`Workflow import failed for: ${notImported.join(', ')}`);
  process.exit(1);
}
console.log('All 6 workflows imported.');

// Sub-workflows (02, 06) must be published before the workflows that call them.
// Workflow 05 (Slack bot) needs a public URL, so it is left unpublished.
for (const id of ['pw06ErrorHandler', 'pw02PriceAlertAI', 'pw01DailyScraper', 'pw03WeeklyReport', 'pw04ChatAgentWeb']) {
  try {
    n8n(['publish:workflow', `--id=${id}`]);
  } catch (e) {
    console.warn(`Could not publish ${id} - you can activate it from the n8n editor.`);
  }
}

fs.writeFileSync(MARKER, new Date().toISOString());
console.log('\nPriceWatch AI is set up. Open http://localhost:5678');
