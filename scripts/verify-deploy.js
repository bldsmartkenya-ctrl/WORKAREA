#!/usr/bin/env node
// verify-deploy.js: Pre-commit syntax guard and deployment verification for BuildSmart OS
// Validates functions/api/*.js, scripts/*.js, scripts/*.mjs, and index.html <script> blocks

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workspaceRoot = path.resolve(__dirname, '..');

const apiDir = path.join(workspaceRoot, 'functions', 'api');
const scriptsDir = path.join(workspaceRoot, 'scripts');

let allPass = true;

console.log(`=== BuildSmart OS Deployment Verification ===`);
console.log(`Workspace root: ${workspaceRoot}\n`);

// 1. Verify functions/api/*.js
if (fs.existsSync(apiDir)) {
  console.log('--- Verifying functions/api/*.js ---');
  const apiFiles = fs.readdirSync(apiDir).filter(f => f.endsWith('.js'));
  for (const file of apiFiles) {
    const filePath = path.join(apiDir, file);
    try {
      execSync(`node --check "${filePath}"`, { stdio: 'pipe' });
      console.log(`  ✅ functions/api/${file}`);
    } catch (err) {
      console.error(`  ❌ functions/api/${file}: ${err.message}`);
      allPass = false;
    }
  }
}

// 2. Verify scripts/*.mjs and scripts/*.js (except legacy CommonJS scripts)
if (fs.existsSync(scriptsDir)) {
  console.log('\n--- Verifying scripts/*.js and scripts/*.mjs ---');
  const scriptFiles = fs.readdirSync(scriptsDir)
    .filter(f => (f.endsWith('.js') || f.endsWith('.mjs')) && f !== 'verify-deploy.js' && !f.endsWith('.cjs'));
  for (const file of scriptFiles) {
    const filePath = path.join(scriptsDir, file);
    try {
      execSync(`node --check "${filePath}"`, { stdio: 'pipe' });
      console.log(`  ✅ scripts/${file}`);
    } catch (err) {
      console.error(`  ❌ scripts/${file}: ${err.message}`);
      allPass = false;
    }
  }
}

// 3. Verify index.html script blocks
const indexHtml = path.join(workspaceRoot, 'index.html');
if (fs.existsSync(indexHtml)) {
  console.log('\n--- Verifying index.html <script> blocks ---');
  const html = fs.readFileSync(indexHtml, 'utf8');
  const scriptPattern = /<script[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  let count = 0;
  while ((match = scriptPattern.exec(html)) !== null) {
    count++;
    try {
      // Test parse syntax
      new Function(match[1]);
      console.log(`  ✅ <script> block #${count} (${match[1].length} chars)`);
    } catch (err) {
      console.error(`  ❌ <script> block #${count}: ${err.message}`);
      allPass = false;
    }
  }
}

// 4. Check media/tiktok-latest.mp4 existence
const mediaMp4 = path.join(workspaceRoot, 'media', 'tiktok-latest.mp4');
if (fs.existsSync(mediaMp4)) {
  const stat = fs.statSync(mediaMp4);
  console.log(`\n--- Verifying Media Assets ---`);
  console.log(`  ✅ media/tiktok-latest.mp4 (${(stat.size / 1024).toFixed(1)} KB)`);
}

// 5. Check Git status if git repository is present
try {
  execSync('git rev-parse --is-inside-work-tree', { cwd: workspaceRoot, stdio: 'pipe' });
  console.log('\n--- Git Repository Status ---');
  const status = execSync('git status --short', { cwd: workspaceRoot, encoding: 'utf8' });
  console.log(status ? status : '  Working tree clean.');
} catch {
  // Git repo not initialized in container workspace, harmless
}

if (allPass) {
  console.log('\n🎉 All syntax checks passed. Deployment gate cleared.');
  process.exit(0);
} else {
  console.log('\n❌ Verification failed. Halting deployment.');
  process.exit(1);
}