/**
 * Cloudflare Pages Function: /api/buyer-support
 * Migrated from n8n workflow "03 - AI Buyer Support Responder"
 * POST { question, text?, email?, nvidiaKey? }
 * Answers customer setup, API key, Paystack KES 500 / KES 10,000, and platform questions via NVIDIA NIM.
 */

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const MODELS = [
  'meta/llama-3.3-70b-instruct',
  'meta/llama-3.1-70b-instruct',
  'deepseek-ai/deepseek-r1'
];

const FAQ_KB = [
  '(1) BuildSmart Systems offers instant AI audits for KES 500 via Paystack (M-Pesa & Card) across BuildSmart Kenya (construction/solar), GariSmart (KRA import duty), FreightCheck (Mombasa clearing), ShambaShield (land title & stamp duty), and LeaseShield (lease/CAM audits).',
  '(2) Agency Trial Bundles run KES 8,000-15,000; White-Label Funnel Activation is KES 10,000; Monthly Care Plan is KES 2,000/mo; 50-Town SEO Landing Pages are KES 50,000.',
  '(3) API buyers receive a personal API key (starts with sk_). Pass it in HTTP header x-api-key to https://global-auditor-api.onrender.com/audit/{niche}.',
  '(4) For white-label installations, quota upgrades, or custom setups, contact support through the configured business channel.'
].join(' ');

export async function onRequestPost(context) {
  const { request, env = {} } = context;
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: CORS });
  try {
    const body = await request.json().catch(() => ({}));

    const question = String(body.question || body.text || '').trim().slice(0, 1000);
    if (!question) {
      return json({ error: 'Missing required: question' }, 400);
    }

    const fromEmail = String(body.email || '').trim().slice(0, 200);
    const apiKey = (body.nvidiaKey || body.apiKey || env.NVIDIA_API_KEY || '').trim();

    if (!apiKey) {
      return json({
        to_email: fromEmail,
        original_question: question,
        support_reply: `Thanks for reaching out to BuildSmart Systems. ${FAQ_KB}`,
        needs_human: false,
        mode: 'faq_fallback'
      });
    }

    const prompt = `You are BuildSmart Systems team's helpful support assistant for BuildSmart Systems (Nairobi/Kiambu, Kenya). Answer concisely and accurately using these facts. If a custom request isn't covered, invite them to reply or WhatsApp +254 740 692 214.\n\nFacts:\n${FAQ_KB}\n\nQuestion: ${question}`;

    let res;
    let data;
    for (const model of MODELS) {
      res = await fetch(NVIDIA_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [{ role: 'user', content: prompt }]
        })
      });
      data = await res.json().catch(() => ({}));
      if (res.ok || ![400, 404, 410].includes(res.status)) break;
    }

    const reply = data?.choices?.[0]?.message?.content?.trim();

    if (!res.ok || !reply) {
      return json({
        to_email: fromEmail,
        original_question: question,
        support_reply: 'Thanks for your question — Alex will reply by email or WhatsApp (+254 740 692 214) shortly.',
        needs_human: true
      });
    }

    return json({
      to_email: fromEmail,
      original_question: question,
      support_reply: reply,
      needs_human: false
    });
  } catch (error) {
    return json({ error: error.message || 'Support responder error' }, 500);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}
