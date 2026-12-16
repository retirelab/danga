const endpoint = 'https://ephemeral-genie-a8114f.netlify.app/.netlify/functions/expense-accounts';

export async function requestGemini(ticket, merchants) {
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'DangaSession ' + ticket },
      body: JSON.stringify({ merchants }),
      signal: AbortSignal.timeout(28000),
      redirect: 'error'
    });
  } catch {
    throw new Error('추천 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
  if (response.status === 429) throw new Error('추천 요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.');
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || '추천 서버에 연결하지 못했습니다.');
  if (!Array.isArray(data.recommendations) || data.recommendations.length !== merchants.length) {
    throw new Error('추천 결과의 항목 수가 맞지 않습니다.');
  }
  return data;
}
