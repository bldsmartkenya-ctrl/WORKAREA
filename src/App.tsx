/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export default function App() {
  return <div></div>;
}

// GitHub API v3 Helper - bldsmartkenya-ctrl repositories
// Use: githubGitHubWrite(token, "workspace-hub", "platforms-registry.json", JSON.stringify(data), "Commit message")
export async function githubGitHubWrite(token: string, owner: string, repo: string, path: string, content: string, message: string): Promise<boolean> {
  const headers: HeadersInit = {
    "Authorization": `Bearer ${token}`,
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json"
  };

  // First, check if file exists to get SHA
  const checkRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${path}`, { headers });
  let sha: string | undefined;
  if (checkRes.status === 200) {
    const data = await checkRes.json();
    sha = data.sha;
  } else if (checkRes.status !== 404) {
    console.warn(`GitHub check error ${checkRes.status}:`, await checkRes.text());
    return false;
  }

  // Encode content to Base64 (UTF-8)
  const encodedContent = btoa(unescape(encodeURIComponent(content)));

  // Build PUT payload
  const putPayload: { message: string; content: string; sha?: string } = {
    message,
    content: encodedContent
  };
  if (sha) {
    putPayload.sha = sha;
  }

  // Send PUT to update/create file
  const putRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${path}`, {
    method: "PUT",
    headers,
    body: JSON.stringify(putPayload)
  });

  if (putRes.status === 403 || putRes.status === 404) {
    const errData = await putRes.json();
    console.error(`GitHub PUT error ${putRes.status}:`, errData.message || putRes.statusText);
    return false;
  }

  if (!putRes.ok) {
    console.error(`GitHub PUT failed:`, await putRes.text());
    return false;
  }

  return true;
}

// GitHub API read helper
export async function githubGitHubRead(token: string, owner: string, repo: string, path: string): Promise<string | null> {
  const headers: HeadersInit = {
    "Authorization": `Bearer ${token}`,
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28"
  };

  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${path}`, { headers });
  if (!res.ok) return null;
  const data = await res.json();
  if (data.content) {
    const cleaned = String(data.content).replace(/\s/g, '');
    return decodeURIComponent(escape(atob(cleaned)));
  }
  return null;
}

// Pre-populated 5 core platforms
export const CORE_PLATFORMS = [
  "BuildSmart Kenya",
  "GariSmart",
  "FreightCheck",
  "ShambaShield",
  "LeaseShield"
] as const;

export type CorePlatform = typeof CORE_PLATFORMS[number];