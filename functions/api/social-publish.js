/**
 * Cloudflare Pages Function: /api/social-publish
 * Alias endpoint matching /api/publish-social with automatic server env fallback.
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

function decodeBase64(b64) {
  const cleaned = (b64 || '').replace(/\s/g, '');
  if (!cleaned) return '';
  try {
    return decodeURIComponent(escape(atob(cleaned)));
  } catch {
    return atob(cleaned);
  }
}

function encodeBase64(str) {
  return btoa(unescape(encodeURIComponent(str)));
}

export async function onRequestPost(context) {
  const { request, env = {} } = context;
  const json = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: CORS });

  try {
    const body = await request.json().catch(() => ({}));
    const { postId, post: directPost = null } = body;

    const githubToken = (body.githubToken || env.GITHUB_TOKEN || '').trim();
    const SOCIAL_WEBHOOK_URL = (body.socialWebhookUrl || env.SOCIAL_WEBHOOK_URL || '').trim();
    const X_BEARER_TOKEN = (body.xBearerToken || env.X_BEARER_TOKEN || '').trim();
    const LINKEDIN_ACCESS_TOKEN = (body.linkedinAccessToken || env.LINKEDIN_ACCESS_TOKEN || '').trim();
    const LINKEDIN_AUTHOR_URN = (body.linkedinAuthorUrn || env.LINKEDIN_AUTHOR_URN || 'me').trim();
    const FACEBOOK_PAGE_ID = (body.facebookPageId || env.FACEBOOK_PAGE_ID || '').trim();
    const FACEBOOK_PAGE_ACCESS_TOKEN = (body.facebookPageAccessToken || env.FACEBOOK_PAGE_ACCESS_TOKEN || '').trim();

    if (!postId && (!directPost || !directPost.content)) {
      return json({ error: 'Missing required: postId or post.content' }, 400);
    }
    if (postId && !githubToken) {
      return json({ error: 'GITHUB_TOKEN must be configured server-side to publish queued posts.' }, 503);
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
      if (postIdx === -1) return json({ error: `Post not found: ${postId}` }, 404);
      post = posts[postIdx];
      if (post.status === 'published') {
        return json({ error: 'Post already published', postId, publishedAt: post.publishedAt }, 409);
      }
    }

    let published = false;
    let publishMethod = 'none';
    let publishResult = null;

    if (X_BEARER_TOKEN && post.channel === 'x') {
      const xRes = await fetch('https://api.x.com/2/tweets', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${X_BEARER_TOKEN}`, 'Content-Type': 'application/json' },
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
    }

    if (LINKEDIN_ACCESS_TOKEN && post.channel === 'linkedin' && !published) {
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
    }

    if (FACEBOOK_PAGE_ID && FACEBOOK_PAGE_ACCESS_TOKEN && post.channel === 'facebook' && !published) {
      const fbBody = { message: post.content };
      if (post.link) fbBody.link = post.link;
      const fbRes = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(FACEBOOK_PAGE_ID)}/feed`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${FACEBOOK_PAGE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(fbBody)
      });
      const fbData = await fbRes.json().catch(() => ({}));
      if (fbRes.ok && fbData.id) {
        publishResult = { method: 'facebook_api', postId: fbData.id };
        published = true;
        publishMethod = 'facebook_api';
      } else {
        publishResult = { method: 'facebook_api', error: (fbData?.error?.message || `HTTP ${fbRes.status}`).substring(0, 250) };
      }
    }

    if (SOCIAL_WEBHOOK_URL && !published) {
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
    }

    if (!published) {
      return json({
        error: publishResult?.error || 'No server-side publisher is configured for this channel.',
        postId: postId || null,
        platform: post.platform,
        channel: post.channel
      }, publishResult ? 500 : 503);
    }

    const publishedAt = new Date().toISOString();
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

    const putRes = await fetch(`${GH_API}/repos/${REPO}/contents/${QUEUE_PATH}`, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: `chore: publish social post ${postId} (${post.platform}/${post.channel})`,
        content: encodeBase64(JSON.stringify(updatedContent, null, 2)),
        sha: fileSha,
        branch: 'main'
      })
    });

    if (!putRes.ok) {
      const errData = await putRes.json().catch(() => ({}));
      return json({ error: `Failed to commit updated queue to GitHub: ${errData.message || putRes.status}` }, 500);
    }

    return json({
      success: true,
      postId,
      platform: post.platform,
      channel: post.channel,
      publishMethod,
      publishResult,
      publishedAt,
      totalQueued: updatedContent.totalQueued,
      totalPublished: updatedContent.totalPublished
    });
  } catch (error) {
    return json({ error: error.message || 'Internal error' }, 500);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}
