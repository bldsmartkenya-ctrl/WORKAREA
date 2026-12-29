/**
 * Run Autonomous Bots — ES module wrapper
 * Delegates to the main autonomous-bot-runner.js implementation
 * Runs 24/7 via GitHub Actions schedule (every 6 hours) + workflow_dispatch
 */

import { execSync } from 'child_process';
import { resolve } from 'path';

const workspace = resolve(__dirname, '..');

// Run the autonomous bot runner script
console.log(`=== Starting Autonomous Bots at ${new Date().toISOString()} ===`);

try {
  // Execute the main runner script
  const result = execSync(`node "${workspace}/scripts/autonomous-bot-runner.js"`, {
    cwd: workspace,
    encoding: 'utf8',
    timeout: 300000 // 5 min timeout
  });

  console.log(result);
  console.log(`=== Autonomous Bots completed at ${new Date().toISOString()} ===`);
  process.exit(0);
} catch (error) {
  console.error(`=== Autonomous Bots failed: ${error.message} ===`);
  process.exit(1);
}