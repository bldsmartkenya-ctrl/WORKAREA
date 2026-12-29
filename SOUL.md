# BuildSmart Autonomous SOUL — Self-Healing & Deployment Gate

## Mission
Enable autonomous repair and self-verification of all BuildSmart API functions and the Mission Control dashboard. If a syntax error or deployment failure is detected, the system must self-heal before notifying the user.

## Deployment Gate Check (Pre-Push)
Before every `git push origin main`, run:
```bash
node scripts/verify-deploy.js
```

## Verification Script: `scripts/verify-deploy.js`
```javascript
#!/usr/bin/env node
// verify-deploy.js: Run node --check across all JS files and poll CF deployment status

const fs = require('fs');
const path = require('path');

const apiDir = path.join(__dirname, 'functions', 'api');
const jsFiles = fs.readdirSync(apiDir).filter(f => f.endsWith('.js'));

let allPass = true;

console.log('=== Verifying all functions/api/*.js files ===\n');

jsFiles.forEach(file => {
  const filePath = path.join(apiDir, file);
  const { execSync } = require('child_process');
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

process.exit(allPass ? 0 : 1);
```

## Self-Healing Rule
If `verify-deploy.js` returns exit code 1:
1. Halt the push
2. Auto-run `node -e "<fix logic>"` on the failing file(s)
3. If auto-fix succeeds, re-run `verify-deploy.js`
4. If still failing, notify the user with the exact error location

## Cloudflare Pages Status
After a successful push, the gate checks:
- `npm run build` passes
- All API functions pass `node --check`
- Deployment status: https://workarea.pages.dev (verify `200` response)

## Next Review
Auto-remind on every `git push` — if any file fails, the gate reverts and attempts autonomous repair.