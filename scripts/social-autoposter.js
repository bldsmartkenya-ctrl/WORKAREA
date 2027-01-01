#!/usr/bin/env node
/**
 * Social Pilot 3x/Day Autoposter (07:00, 12:00, 18:00 EAT)
 * - Ensures data/social-queue.json stays stocked with fresh KES-priced posts
 * - Publishes scheduled posts across Facebook Page, LinkedIn, X, or SOCIAL_WEBHOOK_URL (Blotato/Make/Buffer)
 * - Records slot execution in data/social-queue.json and data/daily-brief.json
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { generateTiktokVideo } from './generate-tiktok-video.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '..');

const QUEUE_FILE = path.join(WORKSPACE_ROOT, 'data', 'social-queue.json');
const BRIEF_FILE = path.join(WORKSPACE_ROOT, 'data', 'daily-brief.json');
const PROJECTS_FILE = path.join(WORKSPACE_ROOT, 'data', 'client-projects.json');

const CORE_PLATFORMS = [
  { name: 'BuildSmart Kenya', url: 'https://buildsmart-kenya.pages.dev', hook: 'contractor BOQ checks & solar sizing across 50 Kenyan towns' },
  { name: 'GariSmart', url: 'https://gari-smart.pages.dev', hook: 'KRA CRSP import duty & 8-year KEBS KS 1515:2000 checks' },
  { name: 'FreightCheck', url: 'https://freight-61x.pages.dev', hook: 'Mombasa port clearing, CFS storage & cargo VAT estimates' },
  { name: 'ShambaShield', url: 'https://shambashield.pages.dev', hook: 'ArdhiSasa title red-flag screening & land stamp duty checks' },
  { name: 'LeaseShield', url: 'https://lease-dxh.pages.dev', hook: 'commercial lease review & CAM service charge audits' }
];

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n');
}

export function getEatSlotInfo(now = new Date(), forcedSlot = '') {
  const eatMs = now.getTime() + 3 * 60 * 60 * 1000;
  const eatDate = new Date(eatMs);
  const yyyy = eatDate.getUTCFullYear();
  const mm = String(eatDate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(eatDate.getUTCDate()).padStart(2, '0');
  const hour = eatDate.getUTCHours();
  const dateStr = `${yyyy}-${mm}-${dd}`;

  let slot = forcedSlot;
  if (!slot) {
    if (hour < 11) slot = '0700';
    else if (hour < 16) slot = '1200';
    else slot = '1800';
  }
  const slotLabels = {
    '0700': '07:00 EAT (Morning)',
    '1200': '12:00 EAT (Midday)',
    '1800': '18:00 EAT (Evening)'
  };
  return {
    dateStr,
    slot,
    slotKey: `${dateStr}_${slot}`,
    label: slotLabels[slot] || `${slot} EAT`,
    eatIso: eatDate.toISOString().replace('Z', '+03:00')
  };
}

async function generatePostCopyWithAi({ platform, channel, offer }) {
  const fallbackByChannel = {
    facebook: `📌 ${platform.name} — Instant Verified Checks in Kenya\n\nSkip guesswork on ${platform.hook}. Get your ${offer} before paying or signing.\n\n👉 Live tool: ${platform.url}\n💬 Custom agency setup / WhatsApp desk: +254 740 692 214\n\n#BuildSmartKenya #KenyaBusiness #Nairobi`,
    linkedin: `Kenyan operators & advisors use ${platform.name} for ${platform.hook}.\n\nStart with ${offer} before committing capital — or launch a white-label funnel for your own clients.\n\nTry ${platform.name}: ${platform.url}\nWhatsApp: +254 740 692 214`,
    x: `${platform.name}: Instant ${platform.hook} — ${offer}. Live at ${platform.url} | WhatsApp +254 740 692 214 #BuildSmartKenya`
  };

  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) return fallbackByChannel[channel] || fallbackByChannel.x;

  try {
    const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: process.env.NVIDIA_MODEL || 'meta/llama-3.3-70b-instruct',
        stream: false,
        messages: [
          {
            role: 'system',
            content: 'Write a crisp, high-converting Kenyan-market social media post for BuildSmart Systems. Always include the exact URL, exact KES offer price, and WhatsApp +254 740 692 214. Output only the post text without quotes or markdown commentary.'
          },
          {
            role: 'user',
            content: `Platform: ${platform.name} (${platform.url})\nTopic: ${platform.hook}\nChannel: ${channel}\nOffer: ${offer}`
          }
        ]
      })
    });
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    return content || fallbackByChannel[channel] || fallbackByChannel.x;
  } catch {
    return fallbackByChannel[channel] || fallbackByChannel.x;
  }
}

export async function topUpSocialQueue({ minPerChannel = 1, isDryRun = false } = {}) {
  const queueData = readJsonSafe(QUEUE_FILE, { posts: [] });
  if (!Array.isArray(queueData.posts)) queueData.posts = [];

  const targetChannels = ['facebook', 'linkedin', 'x'];
  const offers = [
    'KES 500 Single Audit (Paystack M-Pesa/Card)',
    'KES 8,000-15,000 Agency Trial Bundle',
    'KES 10,000 White-Label Funnel Activation',
    'KES 2,000/mo Care Plan'
  ];

  let added = 0;
  for (let i = 0; i < targetChannels.length; i++) {
    const ch = targetChannels[i];
    const queuedForCh = queueData.posts.filter(p => p.channel === ch && p.status === 'queued').length;
    if (queuedForCh < minPerChannel) {
      const idx = (queueData.posts.length + i) % CORE_PLATFORMS.length;
      const platform = CORE_PLATFORMS[idx];
      const offer = offers[(queueData.posts.length + i) % offers.length];
      const content = await generatePostCopyWithAi({ platform, channel: ch, offer });
      queueData.posts.unshift({
        id: `auto_${ch}_${Date.now()}_${i}`,
        platform: platform.name,
        channel: ch,
        content,
        link: platform.url,
        status: 'queued',
        generatedBy: 'Social Pilot',
        createdAt: new Date().toISOString(),
        publishedAt: null
      });
      added++;
    }
  }

  queueData.totalQueued = queueData.posts.filter(p => p.status === 'queued').length;
  queueData.totalPublished = queueData.posts.filter(p => p.status === 'published').length;
  queueData.lastGenerated = new Date().toISOString();

  if (!isDryRun && added > 0) {
    writeJsonSafe(QUEUE_FILE, queueData);
  }
  return { added, queueData };
}

async function publishPostExternal(post, latestVideoUrl = '') {
  const SOCIAL_WEBHOOK_URL = process.env.SOCIAL_WEBHOOK_URL || '';
  const X_BEARER_TOKEN = process.env.X_BEARER_TOKEN || '';
  const LINKEDIN_ACCESS_TOKEN = process.env.LINKEDIN_ACCESS_TOKEN || '';
  const LINKEDIN_AUTHOR_URN = process.env.LINKEDIN_AUTHOR_URN || 'me';
  const FACEBOOK_PAGE_ID = process.env.FACEBOOK_PAGE_ID || '';
  const FACEBOOK_PAGE_ACCESS_TOKEN = process.env.FACEBOOK_PAGE_ACCESS_TOKEN || '';

  // 1. Direct Facebook Page via Meta Graph API
  if (post.channel === 'facebook' && FACEBOOK_PAGE_ID && FACEBOOK_PAGE_ACCESS_TOKEN) {
    const fbBody = { message: post.content };
    if (post.link) fbBody.link = post.link;
    const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(FACEBOOK_PAGE_ID)}/feed`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${FACEBOOK_PAGE_ACCESS_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(fbBody)
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.id) {
      return { ok: true, method: 'facebook_api', externalPostId: data.id };
    }
    return { ok: false, method: 'facebook_api', error: data?.error?.message || `HTTP ${res.status}` };
  }

  // 2. Direct LinkedIn via UGC API
  if (post.channel === 'linkedin' && LINKEDIN_ACCESS_TOKEN) {
    const res = await fetch('https://api.linkedin.com/v2/ugcPosts', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${LINKEDIN_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
        'X-Restli-Protocol-Version': '2.0.0'
      },
      body: JSON.stringify({
        author: `urn:li:person:${LINKEDIN_AUTHOR_URN}`,
        lifecycleState: 'PUBLISHED',
        specificContent: {
          'com.linkedin.ugc.ShareContent': {
            shareCommentary: { text: post.content },
            shareMediaCategory: 'NONE'
          }
        },
        visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' }
      })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      return { ok: true, method: 'linkedin_api', externalPostId: data.id || 'published' };
    }
    return { ok: false, method: 'linkedin_api', error: data?.message || `HTTP ${res.status}` };
  }

  // 3. Direct X / Twitter API v2
  if (post.channel === 'x' && X_BEARER_TOKEN) {
    const res = await fetch('https://api.x.com/2/tweets', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${X_BEARER_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ text: post.content })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      return { ok: true, method: 'x_api', externalPostId: data?.data?.id || 'published' };
    }
    return { ok: false, method: 'x_api', error: data?.detail || data?.title || `HTTP ${res.status}` };
  }

  // 4. Universal Webhook (Blotato AI / Make.com / Buffer / Zapier)
  if (SOCIAL_WEBHOOK_URL) {
    const rawVideoUrl = post.video_url || latestVideoUrl || `https://raw.githubusercontent.com/bldsmartkenya-ctrl/WORKAREA/main/media/tiktok-latest.mp4?t=${Date.now()}`;
    const res = await fetch(SOCIAL_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        platform: post.platform,
        channel: post.channel,
        content: post.content,
        link: post.link,
        video_url: rawVideoUrl,
        timestamp: new Date().toISOString()
      })
    });
    if (res.ok) {
      return { ok: true, method: 'webhook', externalPostId: `wh_${Date.now()}` };
    }
    return { ok: false, method: 'webhook', error: `HTTP ${res.status}` };
  }

  return {
    ok: false,
    skippedNoCredentials: true,
    method: 'none',
    error: `No API token or SOCIAL_WEBHOOK_URL configured for ${post.channel}`
  };
}

export async function runSocialAutoposter({ isDryRun = false, force = false, forcedSlot = '' } = {}) {
  const slotInfo = getEatSlotInfo(new Date(), forcedSlot);
  console.log(`=== Social Pilot Autoposter (${slotInfo.label}) ===`);

  // Generate or refresh 1080x1920 vertical TikTok video with Kenyan voiceover
  let latestVideoUrl = '';
  try {
    const videoResult = await generateTiktokVideo({ isDryRun });
    if (videoResult?.video_url) {
      latestVideoUrl = videoResult.video_url;
      console.log(`✓ Automated TikTok video ready: ${latestVideoUrl}`);
    }
  } catch (videoErr) {
    console.warn(`[TikTok Video Renderer] Non-fatal notice: ${videoErr.message}`);
  }

  const { added, queueData } = await topUpSocialQueue({ minPerChannel: 1, isDryRun });
  if (added > 0) console.log(`Stocked ${added} fresh post(s) in social-queue.json`);

  if (!Array.isArray(queueData.lastPublishedSlots)) queueData.lastPublishedSlots = [];
  if (!force && queueData.lastPublishedSlots.includes(slotInfo.slotKey)) {
    console.log(`Slot ${slotInfo.slotKey} already dispatched today; skipping duplicate run.`);
    return { slotInfo, published: 0, skipped: 0, added, alreadyRanSlot: true, videoUrl: latestVideoUrl };
  }

  const channelsToDispatch = ['facebook', 'linkedin', 'x', 'tiktok', 'whatsapp'];
  let publishedCount = 0;
  let skippedNoToken = 0;
  const errors = [];

  for (const ch of channelsToDispatch) {
    const post = queueData.posts.find(p => p.channel === ch && p.status === 'queued');
    if (!post) continue;

    if (latestVideoUrl && !post.video_url) {
      post.video_url = latestVideoUrl;
    }

    if (isDryRun) {
      console.log(`[dry-run] Would publish [${ch}] (${post.platform}): ${post.content.slice(0, 70)}...`);
      continue;
    }

    try {
      const result = await publishPostExternal(post, latestVideoUrl);
      if (result.ok) {
        post.status = 'published';
        post.publishedAt = new Date().toISOString();
        post.publishMethod = result.method;
        post.externalPostId = result.externalPostId;
        post.slot = slotInfo.slotKey;
        publishedCount++;
        console.log(`✓ Published [${ch}] (${post.platform}) via ${result.method}`);
      } else if (result.skippedNoCredentials) {
        post.lastAttemptNote = result.error;
        skippedNoToken++;
        console.log(`• Held [${ch}] in queue (${result.error})`);
      } else {
        post.lastAttemptError = result.error;
        errors.push(`${ch}: ${result.error}`);
        console.error(`✗ Failed [${ch}]: ${result.error}`);
      }
    } catch (err) {
      post.lastAttemptError = err.message;
      errors.push(`${ch}: ${err.message}`);
      console.error(`✗ Error [${ch}]: ${err.message}`);
    }
  }

  if (!isDryRun) {
    if (publishedCount > 0) {
      queueData.lastPublishedSlots = [slotInfo.slotKey, ...queueData.lastPublishedSlots].slice(0, 15);
    }
    queueData.lastPublishAttempt = new Date().toISOString();
    queueData.totalQueued = queueData.posts.filter(p => p.status === 'queued').length;
    queueData.totalPublished = queueData.posts.filter(p => p.status === 'published').length;
    writeJsonSafe(QUEUE_FILE, queueData);

    const brief = readJsonSafe(BRIEF_FILE, {});
    const projects = readJsonSafe(PROJECTS_FILE, { projects: [] }).projects || [];
    brief.date = slotInfo.dateStr;
    brief.autonomous_status = {
      ...(brief.autonomous_status || {}),
      lastSocialRun: new Date().toISOString(),
      lastSocialSlot: slotInfo.label,
      publishedInLastWave: publishedCount,
      queuedRemaining: queueData.totalQueued,
      totalPublishedAllTime: queueData.totalPublished,
      activeClientSites: projects.length,
      configuredChannels: {
        facebook: Boolean(process.env.FACEBOOK_PAGE_ID && process.env.FACEBOOK_PAGE_ACCESS_TOKEN),
        linkedin: Boolean(process.env.LINKEDIN_ACCESS_TOKEN),
        x: Boolean(process.env.X_BEARER_TOKEN),
        webhook: Boolean(process.env.SOCIAL_WEBHOOK_URL)
      },
      lastSocialErrors: errors
    };
    writeJsonSafe(BRIEF_FILE, brief);
  }

  console.log(`Social Pilot summary: published=${publishedCount}, waiting_for_tokens=${skippedNoToken}, queued=${queueData.totalQueued}`);
  return { slotInfo, published: publishedCount, skippedNoToken, added, errors };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const isDryRun = process.argv.includes('--dry-run');
  const force = process.argv.includes('--force');
  const slotArg = process.argv.find(a => a.startsWith('--slot='))?.split('=')[1] || '';
  runSocialAutoposter({ isDryRun, force, forcedSlot: slotArg }).catch(err => {
    console.error('Social Autoposter fatal error:', err);
    process.exit(1);
  });
}
