const endpointKey = 'danga-expense-gemini-host';

function normalizeHost(value) {
  let url;
  try {
    const address = value.trim();
    url = new URL(address.startsWith('https://') ? address : 'https://' + address);
  } catch {
    throw new Error('Netlify 사이트 주소를 입력해 주세요.');
  }
  if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.netlify\.app$/i.test(url.hostname) ||
      url.username || url.password || url.port || url.search || url.hash ||
      !['/', '/.netlify/functions/expense-accounts'].includes(url.pathname)) {
    throw new Error('Netlify 사이트 주소를 입력해 주세요.');
  }
  return url.origin;
}

export function savedGeminiHost() {
  try { return localStorage.getItem(endpointKey) || ''; } catch { return ''; }
}

export async function requestGemini(hostValue, token, merchants) {
  const host = normalizeHost(hostValue);
  if (token.length < 32) throw new Error('Netlify에 설정한 접속 암호를 입력해 주세요.');
  let response;
  try {
    response = await fetch(host + '/.netlify/functions/expense-accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ merchants }),
      signal: AbortSignal.timeout(22000),
      redirect: 'error'
    });
  } catch {
    throw new Error('추천 서버에 연결하지 못했습니다. Netlify 주소와 배포 상태를 확인해 주세요.');
  }
  if (response.status === 429) throw new Error('추천 요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.');
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || '추천 서버에 연결하지 못했습니다.');
  if (!merchants.length) {
    if (data.connected !== true) throw new Error('Gemini 연결 확인 응답이 올바르지 않습니다.');
    try { localStorage.setItem(endpointKey, host); } catch {}
    return data;
  }
  if (!Array.isArray(data.recommendations) || data.recommendations.length !== merchants.length) {
    throw new Error('추천 결과의 항목 수가 맞지 않습니다.');
  }
  return data;
}
