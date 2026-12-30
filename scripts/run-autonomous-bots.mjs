/**
 * Run Autonomous Bots — ES module wrapper
 * Delegates to scripts/autonomous-bot-runner.js
 * Runs 24/7 via GitHub Actions schedule + workflow_dispatch
 */

import { execSync } from 'child_process';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const workspace = resolve(__dirname, '..');

console.log(`=== Starting Autonomous Bots at ${new Date().toISOString()} ===`);

try {
  const args = process.argv.slice(2).join(' ');
  const result = execSync(`node "${workspace}/scripts/autonomous-bot-runner.js" ${args}`, {
    cwd: workspace,
    encoding: 'utf8',
    timeout: 300000,
    env: process.env
  });

  console.log(result);
  console.log(`=== Autonomous Bots completed at ${new Date().toISOString()} ===`);
  process.exit(0);
} catch (error) {
  console.error(`=== Autonomous Bots failed: ${error.message} ===`);
  process.exit(1);
}