import { execSync } from 'node:child_process';
import fs from 'node:fs';

const title = (process.env.POST_TITLE || 'BuildSmart Systems Kenya').replace(/[:'"\\]/g, ' ').slice(0, 46);
const sub = (process.env.POST_SUB || 'Verified Kenyan Cost & Compliance Calculators').replace(/[:'"\\]/g, ' ').slice(0, 58);
const siteUrl = (process.env.POST_URL || 'buildsmart-kenya.pages.dev').replace(/^https?:\/\//, '');
const colors = ['#0f172a', '#111827', '#0c192c', '#131c2e', '#0a1628'];
const accents = ['#f59e0b', '#10b981', '#38bdf8', '#a3e635', '#f97316'];
const idx = Math.floor(Date.now() / 1000) % 5;
const fileName = `card-${Date.now()}.png`;

fs.mkdirSync('/tmp/social_build', { recursive: true });
execSync(`git clone https://x-access-token:${process.env.GH_TOKEN}@https://github.com /tmp/social_build/site`, { stdio: 'inherit' });
fs.mkdirSync('/tmp/social_build/site/public/social', { recursive: true });

// Keep only the 25 most recent PNGs so the repo stays lightweight forever
const existing = fs.readdirSync('/tmp/social_build/site/public/social').filter(f => f.endsWith('.png')).sort();
while (existing.length > 25) {
  fs.unlinkSync('/tmp/social_build/site/public/social/' + existing.shift());
}

const outPath = `/tmp/social_build/site/public/social/${fileName}`;
const vf = [
  `drawbox=x=36:y=36:w=1128:h=558:color=#1e293b:t=fill`,
  `drawbox=x=36:y=36:w=1128:h=10:color=${accents[idx]}:t=fill`,
  `drawtext=text='BUILDSMART SYSTEMS KENYA':fontcolor=${accents[idx]}:fontsize=26:x=80:y=95`,
  `drawtext=text='${title}':fontcolor=white:fontsize=46:x=80:y=215`,
  `drawtext=text='${sub}':fontcolor=#cbd5e1:fontsize=28:x=80:y=300`,
  `drawtext=text='${siteUrl}   |   WhatsApp +254 740 692 214':fontcolor=${accents[idx]}:fontsize=28:x=80:y=485`
].join(',');

execSync(`ffmpeg -y -f lavfi -i color=c=${colors[idx]}:s=1200x630:d=1 -vf "${vf}" -frames:v 1 "${outPath}"`, { stdio: 'inherit' });

execSync('git config user.name "Caspian Media Bot" && git config user.email "caspian@buildsmartkenya.co.ke"', { cwd: '/tmp/social_build/site' });
execSync('git add public/social && git commit -m "chore(social): fresh daily post graphic" && git push origin main', { cwd: '/tmp/social_build/site', stdio: 'inherit' });

const publicUrl = `https://pages.dev{fileName}`;
fs.writeFileSync('/tmp/latest_card_url.txt', publicUrl);
console.log('FRESH PNG PUBLISHED:', publicUrl);
