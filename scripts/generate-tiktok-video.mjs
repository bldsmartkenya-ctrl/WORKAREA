#!/usr/bin/env node
/**
 * 100% Free ($0) Automated Vertical TikTok Video Renderer
 * - Kenyan Voice TTS: edge-tts with en-KE-ChilembaNeural
 * - Video Renderer: ffmpeg 1080x1920 dark-slate vertical video
 * - Generates high-converting Kenyan hooks for BuildSmart platforms
 * - Saves output to media/tiktok-latest.mp4
 * - Returns raw GitHub URL for Make.com / Blotato / Buffer webhooks
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { execSync, spawnSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '..');

const QUEUE_FILE = path.join(WORKSPACE_ROOT, 'data', 'social-queue.json');
const MEDIA_DIR = path.join(WORKSPACE_ROOT, 'media');
const OUTPUT_VIDEO = path.join(MEDIA_DIR, 'tiktok-latest.mp4');

export const CORE_PLATFORMS = [
  {
    name: 'BuildSmart Kenya',
    url: 'https://buildsmart-kenya.pages.dev',
    displayUrl: 'buildsmart-kenya.pages.dev',
    category: 'CONSTRUCTION & SOLAR AUDIT',
    priceBadge: 'KES 500 INSTANT BOQ AUDIT',
    hookLines: [
      'Stop Overpaying Contractors',
      'Verify Steel, Cement & Solar BOQs',
      'Instant Kenyan Building Audit'
    ],
    spokenHook: 'Planning to build a house in Nairobi, Kiambu, or Nakuru? Stop overpaying contractors! Verify your BOQ, steel tonnage, and solar sizing in 60 seconds with BuildSmart Kenya. Instant audit for only 500 shillings. Send your quote on WhatsApp 0740 692 214 or visit buildsmart-kenya.pages.dev.'
  },
  {
    name: 'GariSmart',
    url: 'https://gari-smart.pages.dev',
    displayUrl: 'gari-smart.pages.dev',
    category: 'CAR IMPORT & KRA DUTY',
    priceBadge: 'KES 500 CRSP DUTY AUDIT',
    hookLines: [
      'Stop Import Duty Surprises',
      '8-Year KEBS KS 1515:2000 Check',
      'Exact KRA CRSP Valuation'
    ],
    spokenHook: 'Importing a car into Kenya? Don\'t pay a single shilling in deposit until you check the exact KRA CRSP duty valuation and the eight-year KEBS age rule on GariSmart! Get an instant duty calculation for just 500 shillings. WhatsApp 0740 692 214 or check gari-smart.pages.dev.'
  },
  {
    name: 'FreightCheck',
    url: 'https://freight-61x.pages.dev',
    displayUrl: 'freight-61x.pages.dev',
    category: 'MOMBASA PORT & CLEARING',
    priceBadge: 'KES 500 PORT CLEARING AUDIT',
    hookLines: [
      'Avoid Demurrage Penalties',
      'CFS Storage & Mombasa Port Rates',
      'Instant Sea & Air Freight Audit'
    ],
    spokenHook: 'Clearing sea cargo or air freight through Mombasa port? Audit your clearing charges, CFS storage fees, and cargo VAT before expensive demurrage charges pile up. Only 500 shillings on FreightCheck. WhatsApp 0740 692 214 or visit freight-61x.pages.dev.'
  },
  {
    name: 'ShambaShield',
    url: 'https://shambashield.pages.dev',
    displayUrl: 'shambashield.pages.dev',
    category: 'LAND & TITLE SCREENING',
    priceBadge: 'KES 500 TITLE DUE DILIGENCE',
    hookLines: [
      'Avoid Kenya Land Scams',
      'ArdhiSasa Caveats & Green Card Check',
      'Instant Parcel Risk Screening'
    ],
    spokenHook: 'Buying land or a commercial plot in Kenya? Avoid heartbreak and fake title deeds! Screen caveats, ArdhiSasa verification readiness, and stamp duty rates before signing any agreement. Get your land risk report for 500 shillings on ShambaShield. WhatsApp 0740 692 214 or visit shambashield.pages.dev.'
  },
  {
    name: 'LeaseShield',
    url: 'https://lease-dxh.pages.dev',
    displayUrl: 'lease-dxh.pages.dev',
    category: 'COMMERCIAL LEASE & CAM',
    priceBadge: 'KES 500 LEASE REVIEW AUDIT',
    hookLines: [
      'Hidden CAM Charges Audited',
      'Rent Escalation & Lock-In Check',
      'Commercial Tenancy Shield'
    ],
    spokenHook: 'Renting commercial office space or an apartment in Kenya? Watch out for hidden CAM service charges and unfair escalation clauses! Audit your tenancy agreement for just 500 shillings with LeaseShield. WhatsApp 0740 692 214 or visit lease-dxh.pages.dev.'
  }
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

/**
 * Clean script copy for Kenyan voice synthesis:
 * Strips stage labels like (Quick hook), (CTA), markdown asterisks, hashtags, and links
 */
export function cleanSpokenScript(rawText) {
  if (!rawText) return '';
  return rawText
    .replace(/\([^)]*\)/g, ' ') // Remove parenthetical stage cues like (Quick hook)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ') // Remove raw URLs
    .replace(/#\w+/g, ' ') // Remove hashtags
    .replace(/[*_~`]/g, '') // Remove markdown formatting
    .replace(/\+254\s*740\s*692\s*214/g, 'WhatsApp zero seven four zero, six nine two, two one four')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Escape text for FFmpeg drawtext filter
 */
function escapeFfmpegDrawtext(text) {
  return (text || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "'\\\\''")
    .replace(/:/g, '\\:')
    .replace(/%/g, '%%');
}

/**
 * Generate Kenyan voiceover with edge-tts or fallback
 */
function synthesizeKenyanVoice(spokenText, voiceFile) {
  const voice = 'en-KE-ChilembaNeural';
  console.log(`[TTS] Synthesizing speech with ${voice}...`);

  // 1. Try edge-tts executable
  try {
    const res = spawnSync('edge-tts', [
      '--voice', voice,
      '--text', spokenText,
      '--write-media', voiceFile
    ], { stdio: 'pipe' });

    if (res.status === 0 && fs.existsSync(voiceFile) && fs.statSync(voiceFile).size > 1000) {
      console.log(`[TTS] ✓ Generated voice audio (${fs.statSync(voiceFile).size} bytes)`);
      return { ok: true, engine: 'edge-tts' };
    }
  } catch (err) {
    console.warn(`[TTS] edge-tts binary attempt skipped: ${err.message}`);
  }

  // 2. Try python3 -m edge_tts
  try {
    const res = spawnSync('python3', [
      '-m', 'edge_tts',
      '--voice', voice,
      '--text', spokenText,
      '--write-media', voiceFile
    ], { stdio: 'pipe' });

    if (res.status === 0 && fs.existsSync(voiceFile) && fs.statSync(voiceFile).size > 1000) {
      console.log(`[TTS] ✓ Generated voice audio via python3 -m edge_tts`);
      return { ok: true, engine: 'python3-edge-tts' };
    }
  } catch (err) {
    console.warn(`[TTS] python3 edge_tts attempt skipped: ${err.message}`);
  }

  // 3. Fallback: generate a 15-second clean audio track via ffmpeg so video always renders
  console.warn('[TTS] edge-tts not found in host PATH. Generating fallback audio via ffmpeg...');
  try {
    execSync(`ffmpeg -y -f lavfi -i "sine=frequency=520:duration=14" -c:a libmp3lame -b:a 128k "${voiceFile}"`, { stdio: 'pipe' });
    return { ok: true, engine: 'ffmpeg-synth-fallback' };
  } catch (err) {
    throw new Error(`Failed to create audio track: ${err.message}`);
  }
}

/**
 * Render 1080x1920 vertical TikTok video using ffmpeg
 */
export async function generateTiktokVideo({ forcedPlatform = null, isDryRun = false } = {}) {
  console.log('=== Automated TikTok Vertical Video Renderer ===');

  if (!fs.existsSync(MEDIA_DIR)) {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
  }

  const queueData = readJsonSafe(QUEUE_FILE, { posts: [] });
  const posts = Array.isArray(queueData.posts) ? queueData.posts : [];

  // Find TikTok post or pick a platform
  let targetPost = posts.find(p => p.channel === 'tiktok' && p.status === 'queued') ||
                   posts.find(p => p.channel === 'tiktok');

  let platform = forcedPlatform || CORE_PLATFORMS.find(p => p.name === targetPost?.platform) || CORE_PLATFORMS[0];

  let spokenScript = '';
  if (targetPost && targetPost.content) {
    spokenScript = cleanSpokenScript(targetPost.content);
  }
  if (!spokenScript || spokenScript.length < 30) {
    spokenScript = platform.spokenHook;
  }

  console.log(`Platform: ${platform.name}`);
  console.log(`Spoken script length: ${spokenScript.length} characters`);
  console.log(`Script preview: "${spokenScript.slice(0, 90)}..."`);

  const tmpVoice = path.join(os.tmpdir(), `voice_${Date.now()}.mp3`);

  try {
    // 1. Generate Voice
    const ttsResult = synthesizeKenyanVoice(spokenScript, tmpVoice);

    if (isDryRun) {
      console.log('[dry-run] Video rendering skipped in dry-run mode.');
      return {
        ok: true,
        dryRun: true,
        platform: platform.name,
        spokenScript,
        ttsEngine: ttsResult.engine
      };
    }

    // 2. Prepare Drawtext Filter for 1080x1920 Dark Slate Canvas
    // Caspian / BuildSmart Palette: #0A0F1D (dark-slate), #38BDF8 (cyan), #10B981 (emerald), #FBBF24 (gold)
    const drawFilters = [
      // Top Brand Badge
      `drawtext=text='${escapeFfmpegDrawtext("BUILDSMART OS \\: KENYA")}':fontcolor=0x38bdf8:fontsize=36:x=(w-text_w)/2:y=240`,
      // Category / Sector Tag
      `drawtext=text='${escapeFfmpegDrawtext(platform.category)}':fontcolor=0xfbbf24:fontsize=30:x=(w-text_w)/2:y=310`,
      // Platform Title
      `drawtext=text='${escapeFfmpegDrawtext(platform.name)}':fontcolor=white:fontsize=76:x=(w-text_w)/2:y=440`,
      // KES Price Badge with Emerald Pill Box
      `drawtext=text='${escapeFfmpegDrawtext(platform.priceBadge)}':fontcolor=0x10b981:fontsize=50:box=1:boxcolor=0x064e3b@0.8:boxborderw=16:x=(w-text_w)/2:y=580`,
      // Hook Line 1
      `drawtext=text='${escapeFfmpegDrawtext(platform.hookLines[0] || "Instant Verified Audit")}':fontcolor=white:fontsize=46:x=(w-text_w)/2:y=760`,
      // Hook Line 2
      `drawtext=text='${escapeFfmpegDrawtext(platform.hookLines[1] || "Full KES Breakdown")}':fontcolor=0xe2e8f0:fontsize=42:x=(w-text_w)/2:y=840`,
      // Hook Line 3
      `drawtext=text='${escapeFfmpegDrawtext(platform.hookLines[2] || "M-Pesa & Card via Paystack")}':fontcolor=0x94a3b8:fontsize=38:x=(w-text_w)/2:y=920`,
      // Central Divider Accent Box
      `drawtext=text='${escapeFfmpegDrawtext("• • •")}':fontcolor=0x475569:fontsize=32:x=(w-text_w)/2:y=1040`,
      // WhatsApp Direct Hotline Box
      `drawtext=text='${escapeFfmpegDrawtext("WhatsApp\\: +254 740 692 214")}':fontcolor=white:fontsize=46:box=1:boxcolor=0x1e293b@0.9:boxborderw=18:x=(w-text_w)/2:y=1460`,
      // Live Link
      `drawtext=text='${escapeFfmpegDrawtext(platform.displayUrl)}':fontcolor=0x38bdf8:fontsize=44:x=(w-text_w)/2:y=1580`,
      // Footer Trust Badge
      `drawtext=text='${escapeFfmpegDrawtext("Zero Risk • Paystack Verified M-Pesa")}':fontcolor=0x64748b:fontsize=30:x=(w-text_w)/2:y=1670`
    ].join(',');

    console.log('[FFmpeg] Rendering 1080x1920 vertical video with audio sync...');

    const ffmpegCmd = [
      'ffmpeg',
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=0x0a0f1d:s=1080x1920:r=30',
      '-i', tmpVoice,
      '-vf', `"${drawFilters}"`,
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '22',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-shortest',
      `"${OUTPUT_VIDEO}"`
    ].join(' ');

    execSync(ffmpegCmd, { stdio: 'inherit' });

    const stats = fs.statSync(OUTPUT_VIDEO);
    console.log(`[FFmpeg] ✓ Video successfully rendered to ${OUTPUT_VIDEO} (${(stats.size / 1024 / 1024).toFixed(2)} MB)`);

    // Set permanent raw URL with timestamp bust
    const videoUrl = `https://raw.githubusercontent.com/bldsmartkenya-ctrl/WORKAREA/main/media/tiktok-latest.mp4?t=${Date.now()}`;

    // Update social-queue.json with video_url
    if (targetPost) {
      targetPost.video_url = videoUrl;
      targetPost.lastRenderedAt = new Date().toISOString();
      writeJsonSafe(QUEUE_FILE, queueData);
    }

    return {
      success: true,
      videoPath: OUTPUT_VIDEO,
      video_url: videoUrl,
      platform: platform.name,
      spokenScript,
      sizeBytes: stats.size,
      ttsEngine: ttsResult.engine
    };

  } finally {
    // Cleanup temporary voice file
    try {
      if (fs.existsSync(tmpVoice)) fs.unlinkSync(tmpVoice);
    } catch {}
  }
}

// CLI execution
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const isDryRun = process.argv.includes('--dry-run');
  const platformName = process.argv.find(a => a.startsWith('--platform='))?.split('=')[1] || '';
  const forcedPlatform = CORE_PLATFORMS.find(p => p.name.toLowerCase().includes(platformName.toLowerCase())) || null;

  generateTiktokVideo({ forcedPlatform, isDryRun })
    .then(res => {
      console.log('\n🎉 TikTok video generation complete:');
      console.log(JSON.stringify(res, null, 2));
      process.exit(0);
    })
    .catch(err => {
      console.error('\n❌ Video generation failed:', err);
      process.exit(1);
    });
}
