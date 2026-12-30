/**
 * Cloudflare Pages Function: /api/publish-social
 * POST { postId?, post?, githubToken?, facebookPageId?, facebookPageAccessToken? }
 * Publishes a queued or direct social post via configured credentials.
 *
 * Environment Variables (Cloudflare Pages):
 *   SOCIAL_WEBHOOK_URL         — Optional. Make.com / Buffer / Zapier webhook endpoint
 *   X_BEARER_TOKEN             — Optional. X/Twitter API v2 Bearer Token
 *   LINKEDIN_ACCESS_TOKEN      — Optional. LinkedIn API access token
 *   LINKEDIN_AUTHOR_URN        — Optional. LinkedIn author URN (defaults to 'me')
 *   FACEBOOK_PAGE_ID           — Optional. Facebook Page ID for Graph API posting
 *   FACEBOOK_PAGE_ACCESS_TOKEN — Optional. Facebook Page Access Token (pages_manage_posts)
 *
 * Supports: direct X posting, direct LinkedIn posting, direct Facebook Page posting, or webhook dispatch.
 * Marks queued posts as "published" with timestamp in data/social-queue.json via GitHub API.
 */

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const GH_API = 'https://api.github.com';
const REPO = 'bldsmartkenya-ctrl/WORKAREA';
const QUEUE_PATH = 'data/social-queue.json';

export async function onRequestPost(context) {
  try {
    const body = await context.request.json();
    const {
      postId,
      post: directPost = null,
      githubToken = '',
      facebookPageId = '',
      facebookPageAccessToken = ''
    } = body;

    const env = context.env || {};
    const SOCIAL_WEBHOOK_URL = env.SOCIAL_WEBHOOK_URL || '';
    const X_BEARER_TOKEN = env.X_BEARER_TOKEN || '';
    const LINKEDIN_ACCESS_TOKEN = env.LINKEDIN_ACCESS_TOKEN || '';
    const LINKEDIN_AUTHOR_URN = env.LINKEDIN_AUTHOR_URN || 'me';
    const FACEBOOK_PAGE_ID = facebookPageId || env.FACEBOOK_PAGE_ID || '';
    const FACEBOOK_PAGE_ACCESS_TOKEN = facebookPageAccessToken || env.FACEBOOK_PAGE_ACCESS_TOKEN || '';

    if (!postId && (!directPost || !directPost.content)) {
      return json({ error: 'Missing required: postId or post.content' }, 400);
    }

    const headers = {
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'BuildSmart-Agent/1.0'
    };
    if (githubToken) headers['Authorization'] = `Bearer ${githubToken}`;

    let fileSha = '';
    let queueContent = {};
    let posts = [];
    let postIdx = -1;
    let post = directPost;

    if (postId) {
      const queueRes = await fetch(`${GH_API}/repos/${REPO}/contents/${QUEUE_PATH}`, { headers });
      if (!queueRes.ok) {
        return json({ error: `Failed to fetch social queue from GitHub: HTTP ${queueRes.status}` }, 500);
      }

      const queueData = await queueRes.json();
      fileSha = queueData.sha;
      queueContent = JSON.parse(decodeBase64(queueData.content || ''));
      posts = queueContent.posts || [];

      postIdx = posts.findIndex(p => p.id === postId);
      if (postIdx === -1) {
        return json({ error: `Post not found: ${postId}` }, 404);
      }

      post = posts[postIdx];
      if (post.status === 'published') {
        return json({ error: 'Post already published', postId, publishedAt: post.publishedAt }, 409);
      }
    }

    let published = false;
    let publishMethod = 'none';
    let publishResult = null;

    // Option 1: Direct X/Twitter posting
    if (X_BEARER_TOKEN && post.channel === 'x') {
      try {
        const xRes = await fetch('https://api.x.com/2/tweets', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${X_BEARER_TOKEN}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ text: post.content })
        });
        if (xRes.ok) {
          const xData = await xRes.json();
          publishResult = { method: 'x_api', tweetId: xData.data?.id };
          published = true;
          publishMethod = 'x_api';
        } else {
          const errText = await xRes.text();
          publishResult = { method: 'x_api', error: `HTTP ${xRes.status}: ${errText.substring(0, 200)}` };
        }
      } catch (e) {
        publishResult = { method: 'x_api', error: e.message };
      }
    }

    // Option 2: Direct LinkedIn posting
    if (LINKEDIN_ACCESS_TOKEN && post.channel === 'linkedin' && !published) {
      try {
        const liRes = await fetch('https://api.linkedin.com/v2/ugcPosts', {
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
        if (liRes.ok) {
          const liData = await liRes.json();
          publishResult = { method: 'linkedin_api', postId: liData.id };
          published = true;
          publishMethod = 'linkedin_api';
        } else {
          const errText = await liRes.text();
          publishResult = { method: 'linkedin_api', error: `HTTP ${liRes.status}: ${errText.substring(0, 200)}` };
        }
      } catch (e) {
        publishResult = { method: 'linkedin_api', error: e.message };
      }
    }

    // Option 3: Direct Facebook Page posting via Meta Graph API
    if (FACEBOOK_PAGE_ID && FACEBOOK_PAGE_ACCESS_TOKEN && post.channel === 'facebook' && !published) {
      try {
        const fbBody = { message: post.content };
        if (post.link) fbBody.link = post.link;
        const fbRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(FACEBOOK_PAGE_ID)}/feed`,
          {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${FACEBOOK_PAGE_ACCESS_TOKEN}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify(fbBody)
          }
        );
        const fbData = await fbRes.json().catch(() => ({}));
        if (fbRes.ok && fbData.id) {
          publishResult = { method: 'facebook_api', postId: fbData.id };
          published = true;
          publishMethod = 'facebook_api';
        } else {
          const errMsg = fbData?.error?.message || `HTTP ${fbRes.status}`;
          publishResult = { method: 'facebook_api', error: errMsg.substring(0, 250) };
        }
      } catch (e) {
        publishResult = { method: 'facebook_api', error: e.message };
      }
    }

    // Option 4: Webhook (Make.com / Buffer / Zapier)
    if (SOCIAL_WEBHOOK_URL && !published) {
      try {
        const whRes = await fetch(SOCIAL_WEBHOOK_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: post.platform,
            channel: post.channel,
            content: post.content,
            link: post.link,
            timestamp: new Date().toISOString()
          })
        });
        if (whRes.ok) {
          publishResult = { method: 'webhook', status: whRes.status };
          published = true;
          publishMethod = 'webhook';
        } else {
          publishResult = { method: 'webhook', error: `HTTP ${whRes.status}` };
        }
      } catch (e) {
        publishResult = { method: 'webhook', error: e.message };
      }
    }

    const hasChannelCredential =
      Boolean(SOCIAL_WEBHOOK_URL) ||
      (post.channel === 'x' && Boolean(X_BEARER_TOKEN)) ||
      (post.channel === 'linkedin' && Boolean(LINKEDIN_ACCESS_TOKEN)) ||
      (post.channel === 'facebook' && Boolean(FACEBOOK_PAGE_ID && FACEBOOK_PAGE_ACCESS_TOKEN));

    // If no publisher configured for queue items, mark as published manually; direct API posts require credentials
    if (!published && !hasChannelCredential) {
      if (!postId && post.channel === 'facebook') {
        return json({
          error: 'Add your Facebook Page ID and Page Access Token in Social Studio (or set FACEBOOK_PAGE_ID / FACEBOOK_PAGE_ACCESS_TOKEN) to auto-publish via API.',
          postId: null,
          platform: post.platform,
          channel: post.channel
        }, 400);
      }
      published = true;
      publishMethod = 'manual_mark';
      publishResult = { method: 'manual_mark', note: 'No credentials configured — marked published manually' };
    }

    if (!published) {
      return json({
        error: publishResult?.error || 'Publishing failed',
        postId: postId || null,
        platform: post.platform,
        channel: post.channel,
        publishResult
      }, 500);
    }

    const publishedAt = new Date().toISOString();

    // Direct post mode (no queue commit needed)
    if (!postId) {
      return json({
        success: true,
        postId: publishResult?.postId || `fb_${Date.now()}`,
        platform: post.platform,
        channel: post.channel,
        publishMethod,
        publishResult,
        publishedAt
      });
    }

    // Update post status in the queue
    posts[postIdx].status = 'published';
    posts[postIdx].publishedAt = publishedAt;
    posts[postIdx].publishMethod = publishMethod;

    const updatedContent = {
      ...queueContent,
      posts,
      lastPublishAttempt: publishedAt,
      totalQueued: posts.filter(p => p.status === 'queued').length,
      totalPublished: posts.filter(p => p.status === 'published').length
    };

    // Commit updated queue back to GitHub
    const encodedContent = encodeBase64(JSON.stringify(updatedContent, null, 2));
    const putRes = await fetch(`${GH_API}/repos/${REPO}/contents/${QUEUE_PATH}`, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: `chore: publish social post ${postId} (${post.platform}/${post.channel})`,
        content: encodedContent,
        sha: fileSha,
        branch: 'main'
      })
    });

    if (!putRes.ok) {
      const errData = await putRes.json().catch(() => ({}));
      return json({
        error: `Failed to commit updated queue to GitHub: ${errData.message || putRes.status}`,
        postId,
        publishMethod,
        publishResult
      }, 500);
    }

    return json({
      success: true,
      postId,
      platform: post.platform,
      channel: post.channel,
      publishMethod,
      publishResult,
      publishedAt: posts[postIdx].publishedAt,
      totalQueued: updatedContent.totalQueued,
      totalPublished: updatedContent.totalPublished
    });

  } catch (error) {
    return json({ error: error.message || 'Internal error' }, 500);
  }
}

export async function onRequestGet(context) {
  // Return current queue status
  try {
    const headers = {
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'BuildSmart-Agent/1.0'
    };
    const githubToken = context.request.headers.get('Authorization')?.replace('Bearer ', '') || '';
    if (githubToken) headers['Authorization'] = `Bearer ${githubToken}`;

    const res = await fetch(`${GH_API}/repos/${REPO}/contents/${QUEUE_PATH}`, { headers });
    if (!res.ok) {
      return json({ error: `Failed to fetch queue: HTTP ${res.status}` }, 500);
    }
    const data = await res.json();
    const content = JSON.parse(decodeBase64(data.content || ''));
    return json({
      totalQueued: (content.posts || []).filter(p => p.status === 'queued').length,
      totalPublished: (content.posts || []).filter(p => p.status === 'published').length,
      lastGenerated: content.lastGenerated,
      posts: content.posts || []
    });
  } catch (error) {
    return json({ error: error.message }, 500);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}

function decodeBase64(b64) {
  const cleaned = (b64 || '').replace(/\s/g, '');
  if (!cleaned) return '';
  try {
    return decodeURIComponent(escape(atob(cleaned)));
  } catch (e) {
    return atob(cleaned);
  }
}

function encodeBase64(str) {
  return btoa(unescape(encodeURIComponent(str)));
}