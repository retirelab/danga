const endpoint = 'https://ephemeral-genie-a8114f.netlify.app/.netlify/functions/expense-accounts';

export async function requestGemini(transactions) {
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transactions }),
      signal: AbortSignal.timeout(22000),
      redirect: 'error'
    });
  } catch {
    throw new Error('추천 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
  if (response.status === 429) throw new Error('추천 요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.');
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || '추천 서버에 연결하지 못했습니다.');
  if (!Array.isArray(data.recommendations) || data.recommendations.length !== transactions.length) {
    throw new Error('검토 결과의 거래 수가 맞지 않습니다.');
  }
  return data;
}
