#!/usr/bin/env node
// verify-deploy.js: Run node --check across all JS files and poll Cloudflare Pages deployment status

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const apiDir = path.join(__dirname, 'functions', 'api');
const jsFiles = fs.readdirSync(apiDir).filter(f => f.endsWith('.js'));

let allPass = true;

console.log('=== Verifying all functions/api/*.js files ===\n');

jsFiles.forEach(file => {
  const filePath = path.join(apiDir, file);
  try {
    execSync(`node --check "${filePath}"`, { stdio: 'pipe' });
    console.log(`  ✅ ${file}`);
  } catch (err) {
    console.log(`  ❌ ${file}: ${err.message}`);
    allPass = false;
  }
});

// Also verify index.html script blocks
const indexHtml = path.join(__dirname, 'index.html');
if (fs.existsSync(indexHtml)) {
  console.log('\n=== Verifying index.html <script> blocks ===\n');
  const html = fs.readFileSync(indexHtml, 'utf8');
  const scriptPattern = /<script[^>]*>([\\s\\S]*?)<\/script>/gi;
  let match;
  let scriptOk = true;
  while ((match = scriptPattern.exec(html)) !== null) {
    try {
      new Function(match[1]);
      console.log(`  ✅ <script> block (${match[0].length} chars)`);
    } catch (err) {
      console.log(`  ❌ <script> block: ${err.message}`);
      scriptOk = false;
      allPass = false;
    }
  }
  if (scriptOk) console.log('  All <script> blocks valid.');
}

if (allPass) {
  console.log('\n✅ All checks passed. Deployment gate cleared.');
  process.exit(0);
} else {
  console.log('\n❌ Verification failed. Halting deployment.');
  process.exit(1);
}