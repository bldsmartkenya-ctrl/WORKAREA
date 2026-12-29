// verify-deploy.cjs — Pre-commit syntax guard and Cloudflare deployment verification
// Runs node --check on every .js file in functions/api/ + <script> blocks in index.html
// If all valid, does: git add . && git commit -m "feat: autonomous self-healing deployment verification"
// Then checks Cloudflare Pages deployment status

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const workspaceRoot = path.resolve(__dirname, '..');
const apiDir = path.join(workspaceRoot, 'functions', 'api');
let allValid = true;

console.log(`Working from: ${workspaceRoot}`);

// 1. Validate .js files in functions/api/ using node --check
console.log(`Checking JavaScript files in ${apiDir}...`);

if (!fs.existsSync(apiDir)) {
  console.error(`❌ Directory not found: ${apiDir}`);
  process.exit(1);
}

const jsFiles = fs.readdirSync(apiDir)
  .filter(f => f.endsWith('.js'))
  .map(f => path.join(apiDir, f));

console.log(`Checking ${jsFiles.length} JavaScript files...`);

for (const file of jsFiles) {
  try {
    // Use node --check to validate syntax (fails on errors)
    const result = execSync(`node --check "${file}"`, {
      cwd: workspaceRoot,
      encoding: 'utf8',
      timeout: 30000
    });
    console.log(`  ✓ ${path.basename(file)} — syntax valid`);
  } catch (err) {
    // node --check exits with code 1 on syntax error, output goes to stderr
    const errMsg = err.message || 'Syntax error';
    console.error(`  ✗ ${path.basename(file)} — SYNTAX ERROR: ${errMsg}`);
    allValid = false;
  }
}

// 2. Validate <script> blocks in index.html
const indexHtmlPath = path.join(workspaceRoot, 'index.html');
if (fs.existsSync(indexHtmlPath)) {
  console.log(`\nChecking <script> blocks in index.html...`);
  const htmlContent = fs.readFileSync(indexHtmlPath, 'utf8');
  const scriptPattern = /<script[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  let scriptNum = 0;
  // Write each script block to a temp file and check with node --check
  const tmpDir = path.join(os.tmpdir(), 'hermes-verify');
  if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

  while ((match = scriptPattern.exec(htmlContent)) !== null) {
    scriptNum++;
    try {
      const scriptBody = match[1];
      // Strip shebang and wrapper
      const cleanBody = scriptBody.replace(/^\#![^\n]*/, '').trim();
      // Write to temp file
      const tmpFile = path.join(tmpDir, `script_${scriptNum}.js`);
      fs.writeFileSync(tmpFile, cleanBody);
      // Check with node --check
      execSync(`node --check "${tmpFile}"`, {
        cwd: workspaceRoot,
        encoding: 'utf8',
        timeout: 30000
      });
      console.log(`  ✓ <script> block ${scriptNum} — syntax valid`);
    } catch (err) {
      const errMsg = err.message || 'Syntax error';
      console.error(`  ✗ <script> block ${scriptNum} — SYNTAX ERROR: ${errMsg}`);
      allValid = false;
    }
  }
  if (scriptNum === 0) console.log('  No <script> blocks found.');
  // Cleanup temp files
  try { fs.rmSync(tmpDir, { recursive: true }); } catch {}

}

// 3. If all valid, run git add/commit/push
if (allValid) {
  console.log('\n✓ All syntax checks passed. Proceeding with git operations...');

  try {
    // Git add all (from workspace root)
    execSync('git add .', { cwd: workspaceRoot, stdio: 'inherit' });
    console.log('  ✓ git add . complete');

    // Git commit
    const commitMsg = 'feat: add autonomous self-healing and deployment verification for local Hermes and Cloud Caspian';
    execSync(`git commit -m "${commitMsg}"`, { cwd: workspaceRoot, stdio: 'inherit' });
    console.log('  ✓ git commit complete');

    // Git push
    execSync('git push origin main', { cwd: workspaceRoot, stdio: 'inherit' });
    console.log('  ✓ git push origin main complete');

    // 4. Check Cloudflare Pages deployment
    console.log('\nChecking Cloudflare Pages deployment status...');
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const apiToken = process.env.CLOUDFLARE_API_TOKEN;

    if (accountId && apiToken) {
      try {
        // List deployments
        const listCmd = `curl -s -X GET "https://api.cloudflare.com/client/v4/accounts/${accountId}/pages/projects/workarea/deployments?per_page=1" -H "Authorization: Bearer ${apiToken}"`;
        const listOutput = execSync(listCmd, { encoding: 'utf8' });
        const listData = JSON.parse(listOutput);

        if (listData.ok) {
          const deployments = listData.result || [];
          const latest = deployments[0];
          console.log(`  ✓ Latest deployment: ${latest.status?.status || 'unknown'}`);

          if (latest.status?.status === 'pending' || latest.status?.status === 'processing') {
            console.log('  ⏳ Deployment still in progress...');
          } else if (latest.status?.status === 'success') {
            console.log('  ✓ Cloudflare Pages deployment SUCCESS — site is live!');
          } else if (latest.status?.status === 'failure') {
            // Fetch error logs
            const logsCmd = `curl -s "https://api.cloudflare.com/client/v4/accounts/${accountId}/pages/projects/workarea/deployments/${latest.id}/logs" -H "Authorization: Bearer ${apiToken}"`;
            const logsOutput = execSync(logsCmd, { encoding: 'utf8' });
            console.log('  ❌ Cloudflare Pages deployment FAILED — fetching logs:');
            console.log(`    ${logsOutput.substring(0, 500)}...`);
          }
        } else {
          console.log('  ⚠ Could not fetch Cloudflare deployment status (check CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN)');
        }
      } catch (cfErr) {
        console.log('  ⚠ Cloudflare API call failed:', cfErr.message);
      }
    } else {
      console.log('  ⚠ CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN not set — skipping CF status check');
    }

    console.log('\n🎉 All operations complete!');

  } catch (gitErr) {
    console.error('\n❌ Git operation failed:', gitErr.message);
    process.exit(1);
  }
} else {
  console.error('\n❌ Syntax validation failed — aborting git operations. Fix the errors above and re-run verify-deploy.cjs');
  process.exit(1);
}