export const columns = ['일자','순번','돈나간 계좌코드','계정코드(차변)','거래처','거래처명','금액','수수료','사용처 및 사용내용'];
export const accounts = [
  ['8109','복리후생비(판)'],['8128','접대비-카드(판)'],['8279','차량유지비(판)'],['8319','지급수수료(판)'],
  ['8379','운반비(판)'],['8159','소모품비(판)'],['8299','사무용품비(판)'],['8139','통신비(판)'],['8119','여비교통비(판)']
];
export const cards = [
  ['샘플 카드 A','0000000000000001','0000000000001001'],
  ['샘플 카드 B','0000000000000002','0000000000001002'],
  ['샘플 카드 C','0000000000000003','0000000000001003']
];
export const stripCardSeparators = value => value.replace(/[\s\p{Dash}]/gu,'');
export function validAccountCode(code, sample = false) {
  const demoCode = cards.some(card => card[2] === code);
  return sample ? demoCode : /^\d{16}$/.test(code) && !demoCode;
}
const fields = {
  card:['카드번호'], day:['승인일자','승인일'], approval:['승인번호'], merchant:['가맹점명/국가명','가맹점명'],
  amount:['승인금액'], usage:['사용구분','국내외구분'], sale:['매출종류','거래구분']
};
const required = ['card','day','approval','merchant','amount'];
const clean = value => String(value ?? '').replace(/[\t\r\n]+/g,' ').trim();
const numeric = value => /^[-+]?\d+$/.test(String(value ?? '').trim().replace(/,/g,'')) ? Number(String(value).replace(/,/g,'')) : NaN;
const knownCodes = new Set(accounts.map(([code]) => code));
export const merchantKey = name => clean(name).replace(/\s+/g,' ').toLowerCase();
export function dateOf(value, date1904 = false) {
  let parts = String(value ?? '').trim().match(/^(\d{4})[-./]?(\d{1,2})[-./]?(\d{1,2})(?:T.*)?$/)?.slice(1);
  if (!parts && typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 100000) {
    parts = new Date(Date.UTC(1899,11,30) + (Math.floor(value)+(date1904 ? 1462 : 0))*86400000).toISOString().slice(0,10).split('-');
  }
  if (!parts) return '';
  const [year, month, day] = parts.map(Number);
  const date = new Date(Date.UTC(year,month-1,day));
  if (year < 1900 || date.getUTCMonth() !== month-1 || date.getUTCDate() !== day) return '';
  return [year,String(month).padStart(2,'0'),String(day).padStart(2,'0')].join('-');
}
export function parseTransactions(workbook, rules, sample = false) {
  for (const rows of workbook.sheets) {
    for (const [headerIndex, header] of rows.entries()) {
      const positions = Object.fromEntries(Object.entries(fields).map(([key,names]) =>
        [key,header.findIndex(value => names.some(name => clean(value).replace(/\s/g,'') === name))]));
      if (!required.every(key => positions[key] >= 0)) continue;
      const items = rows.slice(headerIndex+1).map((row,index) => {
        const value = key => row[positions[key]];
        const merchant = clean(value('merchant'));
        const cardCell = value('card');
        const card = typeof cardCell === 'string' ? stripCardSeparators(cardCell) : '';
        const safeCard = /^\d{16}$/.test(card) ? card : '';
        const approval = clean(value('approval'));
        const amount = numeric(value('amount'));
        const day = dateOf(value('day'), workbook.date1904);
        if ((!day && !approval && !safeCard && /^(합계|소계|총계)?$/.test(merchant)) ||
            (!merchant && !approval && !day && !clean(cardCell) && !Number.isFinite(amount))) return null;
        const usage = clean(value('usage'));
        const sale = clean(value('sale'));
        const cancel = amount < 0 || sale === '15' || /취소/.test(sale);
        const foreign = !!usage && usage !== '국내';
        const duplicateKey = safeCard && approval ? JSON.stringify([safeCard,approval]) : '';
        const account = rules[merchantKey(merchant)];
        return {
          id: index+1, day, merchant, amount, cancel, foreign, duplicateKey,
          sourceCard: safeCard, sample, cardSuffix: card.match(/\d{4}$/)?.[0] ?? '',
          card: sample ? (cards.find(c => c[1] === safeCard)?.[2] || '') : '',
          account: !cancel && !foreign && knownCodes.has(account) ? account : '', confirmed: false,
          excluded: '', issue: foreign ? '해외 거래' : cancel ? '취소 거래' : '', duplicate: false
        };
      }).filter(Boolean);
      const groups = new Map();
      for (const item of items) {
        if (!item.duplicateKey || item.foreign) continue;
        const group = groups.get(item.duplicateKey) ?? [];
        group.push(item);
        groups.set(item.duplicateKey, group);
      }
      for (const group of groups.values()) {
        const approvals = group.filter(item => !item.cancel);
        const cancellations = group.filter(item => item.cancel);
        if (approvals.length === 1 && cancellations.length === 1 && approvals[0].amount > 0 && approvals[0].amount === -cancellations[0].amount) {
          for (const item of group) item.excluded = '1:1 전액 취소';
        } else if (group.length > 1) {
          for (const item of approvals) item.duplicate = true;
        }
      }
      return items.sort((first, second) => {
        if (!first.day || !second.day) return Number(!first.day) - Number(!second.day);
        return first.day.localeCompare(second.day);
      });
    }
  }
  throw new Error('카드번호, 승인일자, 승인번호, 가맹점명/국가명, 승인금액 열을 찾지 못했습니다.');
}
export function stateOf(row) {
  if (row.excluded) return 'excluded';
  if (row.aiReview || row.issue || (row.duplicate && !row.confirmed) || !row.day || !row.merchant ||
      !Number.isSafeInteger(row.amount) || row.amount <= 0 || !validAccountCode(row.card,row.sample) ||
      !knownCodes.has(row.account)) return 'pending';
  return 'ready';
}
export function outputRows(rows, date) {
  const formattedDate = dateOf(date).replace(/-/g,'');
  if (!formattedDate) return [];
  return rows.filter(row => stateOf(row) === 'ready').map(row => {
    const [,month,day] = row.day.split('-').map(Number);
    return [formattedDate,'',row.card,row.account,'',row.merchant,String(row.amount),'',`${month}/${day} ${row.merchant}`];
  });
}
