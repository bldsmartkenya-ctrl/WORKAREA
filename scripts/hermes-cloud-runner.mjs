import { execSync } from 'node:child_process';
import fs from 'node:fs';

const repos = (process.env.TARGET_REPOS || 'buildsmart-kenya2,Gari_Smart,freight,shambashield,LEASE')
  .split(',').map(s => s.trim()).filter(Boolean);
const task = process.env.TASK_PROMPT || 'Verify and build all 5 core platforms';
const results = [];

fs.mkdirSync('/tmp/runner', { recursive: true });
for (const repo of repos) {
  const dir = '/tmp/runner/' + repo;
  try {
    execSync(`git clone https://x-access-token:${process.env.GH_TOKEN}@github.com/bldsmartkenya-ctrl/{repo}.git ${dir}`, { stdio: 'inherit' });
    execSync('npm install --legacy-peer-deps --no-audit --no-fund && npm run build', { cwd: dir, stdio: 'inherit' });
    results.push({ repo, status: 'BUILD_OK' });
  } catch (err) {
    results.push({ repo, status: 'FAILED', error: err.message.slice(0, 140) });
  }
}

const logPath = 'data/bot-chain-log.json';
const existing = fs.existsSync(logPath) ? JSON.parse(fs.readFileSync(logPath, 'utf8')) : { runs: [] };
existing.last_runner_task = { timestamp: new Date().toISOString(), task, results };
fs.writeFileSync(logPath, JSON.stringify(existing, null, 2));
console.log('Cloud Hermes Linux Runner finished:', JSON.stringify(results));
