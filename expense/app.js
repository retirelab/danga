import { requestGemini } from './gemini.js?v=transaction-review';
import { readWorkbook } from './xlsx.js';
import { accounts, merchantKey, outputRows, parseTransactions, stateOf, stripCardSeparators, validAccountCode } from './expense.js?v=account-groups';

export async function mountExpense(root) {
  const response = await fetch(new URL('./panel.html?v=account-totals', import.meta.url));
  if (!response.ok) throw new Error('지출결의서 화면을 읽을 수 없습니다.');
  root.innerHTML = await response.text();
  const $ = id => root.querySelector('#'+id);
  const price = n => Number.isFinite(n) ? n.toLocaleString('ko-KR')+'원' : '—';
  const labels = { ready:'복사 가능', pending:'확인 필요', excluded:'제외', unselected:'카드 미선택' };
  const localDate = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
  let filter = 'all', transactions = [], importVersion = 0;
  let aiBusy = false;
  let published = null;
  let dirty = false;
  const reviewCards = new Set();
  const accountLabels = new Map(accounts);
  const selected = new Set();
  const mappingStorage = 'danga-expense-card-mappings';
  let mapping = {};
  let fingerprintSalt = crypto.randomUUID();
  try {
    mapping = JSON.parse(localStorage.getItem(mappingStorage) || '{}') || {};
    fingerprintSalt = localStorage.getItem(mappingStorage+'-salt') || fingerprintSalt;
  } catch {}
  let importedCards = new Map(), activeCard = '';
  const accountOptions = accounts.map(([code,name]) => [code,code+' · '+name]);
  let rules = Object.create(null);
  try { rules = Object.assign(rules, JSON.parse(localStorage.getItem('danga-expense-merchant-rules') || '{}')); } catch {}
  function element(tag,value = '', className = '') {
    const node = document.createElement(tag);
    node.textContent = value;
    if (className) node.className = className;
    return node;
  }
  function btn(label, action) {
    const b = element('button',label,'row-action');
    b.type = 'button'; b.addEventListener('click',action);
    return b;
  }
  function select(label, options, value, action, suffix = []) {
    const s = element('select');
    s.setAttribute('aria-label',label);
    s.add(new Option('선택',''));
    for (const [code,name] of options) s.add(new Option(name,code));
    if (suffix.length) {
      const group = element('optgroup');
      group.label = '기타 계정';
      for (const [code,name] of suffix) group.append(new Option(name,code));
      s.append(group);
    }
    s.value = value;
    s.addEventListener('change',() => action(s.value));
    return s;
  }
  const batchAccount = select('일괄 계정과목',accountOptions.slice(0,8),'',updateBatchControls,accountOptions.slice(8));
  batchAccount.options[0].text = '계정과목 선택';
  $('batch-fields').prepend(batchAccount);

  async function identifyCards(items) {
    const numbers = [...new Set(items.map(row=>row.sourceCard).filter(Boolean))];
    const keys = new Map(await Promise.all(numbers.map(async number=>{
      const data = new TextEncoder().encode(fingerprintSalt+':'+number);
      const digest = await crypto.subtle.digest('SHA-256',data);
      const key = [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
      return [number,key];
    })));
    const groups = new Map();
    for (const row of items) {
      const key = keys.get(row.sourceCard);
      delete row.sourceCard;
      delete row.duplicateKey;
      if (!key) continue;
      row.cardKey = key;
      const group = groups.get(key) ?? { suffix: row.cardSuffix, count: 0, day: row.day, merchant: row.merchant };
      group.count++;
      groups.set(key,group);
    }
    return groups;
  }
  function refreshCardSummary() {
    const unlinked = [...importedCards.keys()].filter(key=>!mapping[key]).length;
    const unreadable = transactions.filter(row=>!row.sample && !row.excluded && !row.issue && !row.cardKey).length;
    const parts = ['저장한 카드 '+Object.keys(mapping).length+'개'];
    if (importedCards.size) parts.push('이번 엑셀의 카드 '+importedCards.size+'개', '연결 필요 '+unlinked+'개');
    if (unreadable) parts.push('카드번호 확인 필요 '+unreadable+'건');
    $('card-link-summary').textContent = parts.join(' · ');
  }
  function renderReviewCards() {
    const list = $('review-cards');
    list.replaceChildren();
    for (const [key, group] of importedCards) {
      const entry = mapping[key];
      const label = element('label','','review-card');
      const input = element('input');
      input.type = 'checkbox';
      input.checked = reviewCards.has(key);
      input.disabled = !validAccountCode(entry?.code);
      input.addEventListener('change', () => {
        if (input.checked) reviewCards.add(key);
        else reviewCards.delete(key);
        for (const row of transactions) if (row.cardKey === key) row.card = input.checked ? entry.code : '';
        published = null;
        dirty = false;
        $('ai-status').textContent = '';
        refresh();
      });
      const name = entry?.name ? entry.name+' · ' : '';
      const similar = [...importedCards.values()].some(other=>other!==group && other.suffix===group.suffix);
      const description = name+'카드 끝 '+group.suffix+' · '+group.count+'건'+
        (input.disabled ? ' · 계좌 등록 필요' : '')+(similar ? ' · '+group.day+' '+group.merchant : '');
      label.append(input,element('span',description));
      list.append(label);
    }
  }
  function renderCardLinks() {
    const list = $('card-link-list');
    list.replaceChildren();
    const keys = new Set([...importedCards.keys(),...Object.keys(mapping)]);
    for (const key of keys) {
      const group = importedCards.get(key);
      const entry = mapping[key];
      const name = entry?.name ? entry.name+' · ' : '';
      const button = element('button',name+'카드 끝 '+(group?.suffix ?? entry.suffix),'btn-outline');
      button.type = 'button';
      button.append(element('small',group ? group.count+'건'+(entry ? ' · 연결됨' : ' · 연결 필요')
        : '저장된 연결'));
      if (group && [...importedCards.values()].some(other=>other!==group && other.suffix===group.suffix)) {
        button.append(element('small',group.day+' '+group.merchant));
      }
      button.setAttribute('aria-pressed',String(activeCard===key));
      button.addEventListener('click',()=>{
        activeCard = key;
        $('card-link-notice').textContent = '';
        renderCardLinks();
        $('card-name').focus();
      });
      list.append(button);
    }
    $('card-link-form').hidden = !keys.has(activeCard);
    if (!keys.size) list.append(element('p','엑셀을 먼저 불러오면 연결할 카드가 표시됩니다.','muted'));
    if (!keys.has(activeCard)) return;
    const group = importedCards.get(activeCard);
    const entry = mapping[activeCard];
    $('card-link-title').textContent = '카드 끝 '+(group?.suffix ?? entry.suffix);
    $('card-code').value = entry?.code ?? '';
    $('card-name').value = entry?.name ?? '';
  }
  $('card-code').addEventListener('input',event=>{
    const field = event.target;
    const cursor = stripCardSeparators(field.value.slice(0,field.selectionStart)).length;
    const normalized = stripCardSeparators(field.value);
    if (normalized!==field.value) {
      field.value = normalized;
      field.setSelectionRange(cursor,cursor);
    }
  });
  $('card-link-form').addEventListener('submit',event=>{
    event.preventDefault();
    const group = importedCards.get(activeCard);
    const entry = mapping[activeCard];
    if (!group && !entry) return;
    const code = stripCardSeparators($('card-code').value);
    if (!validAccountCode(code)) {
      $('card-link-notice').textContent = '이카운트의 실제 계좌코드 숫자 16자리를 입력해 주세요.';
      $('card-code').focus();
      return;
    }
    const suffix = group?.suffix ?? entry.suffix;
    const name = $('card-name').value.trim();
    mapping[activeCard] = {code,suffix,name};
    if (reviewCards.has(activeCard)) {
      for (const row of transactions) if (row.cardKey===activeCard) row.card = code;
      dirty = !!published;
    }
    let message = group ? '연결을 저장했습니다. 목록에서 사용할 카드·계좌를 선택하세요.' : '카드 연결을 저장했습니다.';
    try {
      localStorage.setItem(mappingStorage+'-salt',fingerprintSalt);
      localStorage.setItem(mappingStorage,JSON.stringify(mapping));
    } catch {
      message = '현재 페이지에 적용했습니다. 브라우저에서 연결을 저장할 수 없습니다.';
    }
    renderCardLinks();
    renderReviewCards();
    refresh();
    $('card-link-notice').textContent = message;
  });
  function displayState(row) {
    const state = stateOf(row);
    if (state === 'pending' && !row.issue && !row.card && row.cardKey &&
        validAccountCode(mapping[row.cardKey]?.code)) return 'unselected';
    return state;
  }
  function needsConfirmation(row) {
    return displayState(row) === 'pending' && (!published || reviewCards.has(row.cardKey));
  }
  function visibleRows() {
    const query = merchantKey($('transaction-search').value);
    return transactions.filter(row => (filter==='all' || (filter==='pending' ? needsConfirmation(row) : displayState(row)===filter)) &&
      (!query || merchantKey(row.merchant).includes(query) || row.cardSuffix.includes(query) || merchantKey(mapping[row.cardKey]?.name).includes(query)));
  }
  function canSelect(row) {
    return !row.excluded && !row.issue;
  }
  function updateBatchControls() {
    const checks = [...$('rows').querySelectorAll('input[type=checkbox]')];
    const all = $('select-visible');
    all.disabled = checks.length===0;
    all.checked = checks.length>0 && checks.every(input=>input.checked);
    all.indeterminate = !all.checked && checks.some(input=>input.checked);
    $('selected-count').textContent = selected.size+'건 선택';
    if (!selected.size) batchAccount.value = '';
    batchAccount.disabled = selected.size===0;
    $('apply-selected').disabled = !selected.size || !batchAccount.value;
  }
  function resetSelection() {
    selected.clear();
    batchAccount.value = '';
    $('batch-status').textContent = '';
  }
  function setRowSelection(input, checked) {
    input.checked = checked;
    const id = Number(input.value);
    if (checked) selected.add(id);
    else selected.delete(id);
    input.closest('tr').classList.toggle('is-selected',checked);
  }
  function applySelected() {
    const targets = visibleRows().filter(row => canSelect(row) && selected.has(row.id));
    const account = batchAccount.value;
    if (!targets.length || !account) return;
    for (const row of targets) setAccount(row, account);
    dirty = !!published;
    resetSelection();
    refresh();
    $('batch-status').textContent = targets.length+'건에 계정과목을 적용했습니다.';
  }

  function setAccount(row, code, fromGemini = false) {
    row.account = code;
    row.geminiAccount = fromGemini;
  }

  function reviewInput(row) {
    return {
      name: row.merchant.replace(/\d(?:[\s\p{Dash}]?\d){12,18}/gu,'[번호]').slice(0,160),
      day: row.day,
      amount: row.amount,
      kind: row.cancel ? 'cancelled' : row.foreign ? 'foreign' : row.excluded ? 'excluded' : 'domestic',
      duplicate: row.duplicate,
      account: row.account || null
    };
  }

  function reviewSnapshot() {
    const rows = transactions.filter(row => reviewCards.has(row.cardKey));
    const valid = rows.filter(row => row.day && row.merchant && Number.isSafeInteger(row.amount));
    const input = valid.map(reviewInput);
    const signature = JSON.stringify([rows.map(row=>[row.id,row.card,row.account,row.excluded,row.confirmed]),$('date').value]);
    return { rows, valid, input, signature };
  }

  function updateRecommendationControls() {
    $('ai-recommend').disabled = aiBusy || !reviewCards.size || !$('date').value;
    $('apply-review').disabled = aiBusy || !published || !dirty || !$('date').value;
  }

  function publishOutput() {
    const output = outputRows(transactions,$('date').value);
    const accountTotals = new Map();
    let sum = 0;
    for (const row of output) {
      const accountCode = row[3];
      const amount = Number(row[6]);
      const total = accountTotals.get(accountCode) ?? { count:0, amount:0 };
      total.count++;
      total.amount += amount;
      accountTotals.set(accountCode,total);
      sum += amount;
    }
    published = { text:output.map(row=>row.join('\t')).join('\n'), count:output.length, sum, accountTotals };
    dirty = false;
  }

  async function reviewTransactions() {
    const {rows, valid, input, signature} = reviewSnapshot();
    if (aiBusy || !rows.length || !$('date').value) return;
    const startedWith = transactions, version = importVersion;
    const unchanged = () => transactions === startedWith && version === importVersion && reviewSnapshot().signature === signature;
    aiBusy = true;
    updateRecommendationControls();
    $('copy').disabled = true;
    $('ai-status').textContent = '선택한 카드의 거래를 검토하는 중…';
    let showPending = false;
    try {
      const codes = [];
      for (let start = 0; start < input.length; start += 25) {
        if (!unchanged()) throw new Error('검토 중 입력이 바뀌었습니다. Gemini 검토를 다시 눌러 주세요.');
        const result = await requestGemini(input.slice(start, start + 25));
        codes.push(...result.recommendations);
      }
      if (!unchanged()) throw new Error('검토 중 입력이 바뀌었습니다. Gemini 검토를 다시 눌러 주세요.');
      valid.forEach((row, index) => {
        const code = accountLabels.has(codes[index]) ? codes[index] : null;
        if (row.issue || row.excluded) return;
        if (code) setAccount(row, code, true);
        else if (row.geminiAccount) setAccount(row, '');
      });
      $('transaction-view').value = 'account';
      resetSelection();
      publishOutput();
      const pending = rows.filter(needsConfirmation).length;
      showPending = pending > 0;
      filter = showPending ? 'pending' : 'all';
      if (showPending) $('transaction-search').value = '';
      $('ai-status').textContent = '검토 '+rows.length+'건 · 복사 가능 '+published.count+'건 · 확인 필요 '+pending+'건';
    } catch (error) {
      if (transactions === startedWith) $('ai-status').textContent = error.message;
    } finally {
      aiBusy = false;
      refresh();
      const heading = $('list-title');
      if (showPending && heading.getClientRects().length) {
        root.querySelector('[data-filter="pending"]').focus({preventScroll:true});
        heading.scrollIntoView({block:'start'});
      }
    }
  }

  $('ai-recommend').addEventListener('click',reviewTransactions);
  $('apply-review').addEventListener('click',()=>{
    if (!published || aiBusy || !$('date').value) return;
    publishOutput();
    refresh('수정사항을 반영했습니다. 복사 대상 '+published.count+'건');
  });

  function renderAccountGroups(rows) {
    const groups = new Map(accountLabels);
    groups.set('unclassified', '미분류');
    groups.set('unselected', '카드 미선택');
    groups.set('excluded', '제외');
    const byAccount = new Map();
    for (const row of rows) {
      const state = displayState(row);
      const key = state === 'excluded' || state === 'unselected' ? state
        : accountLabels.has(row.account) ? row.account : 'unclassified';
      if (!byAccount.has(key)) byAccount.set(key, []);
      byAccount.get(key).push(row);
    }
    for (const [key, title] of groups) {
      const group = byAccount.get(key);
      if (!group?.length) continue;
      const heading = element('tr','','account-group');
      const cell = element('th');
      cell.scope = 'row';
      cell.colSpan = 6;
      cell.append(element('strong',title),element('span',group.length+'건'));
      heading.append(cell);
      $('rows').append(heading);
      for (const row of group) renderRow(row);
    }
  }

  function renderAccountTotals() {
    const list = $('account-totals-list');
    list.replaceChildren();
    $('account-totals').hidden = !published?.count;
    if (!published?.count) return;
    for (const [code,name] of accountLabels) {
      const total = published.accountTotals.get(code);
      if (!total) continue;
      const item = element('div');
      item.append(element('dt',name),element('dd',total.count+'건','muted'),element('dd',price(total.amount),'account-total-amount'));
      list.append(item);
    }
  }

  function refresh(message = '') {
    refreshCardSummary();
    const pending = transactions.filter(needsConfirmation);
    $('total').textContent = transactions.length+'건';
    $('pending').textContent = pending.length+'건';
    $('count').textContent = (published?.count ?? 0)+'건';
    $('sum').textContent = price(published?.sum ?? 0);
    $('raw').value = published?.text ?? '';
    renderAccountTotals();
    $('copy').disabled = aiBusy || dirty || !published?.count;
    $('notice').textContent = message || (dirty ? '수정사항 적용을 누르면 복사용 텍스트가 갱신됩니다.'
      : !$('date').value ? '전표생성일자를 선택해 주세요.'
      : !published && transactions.length ? '카드·계좌를 선택한 뒤 Gemini 검토를 실행하세요.'
      : published && !published.count ? '거래 내역에서 확인 필요 항목을 검토해 주세요.' : '');
    for (const button of root.querySelectorAll('[data-filter]')) button.setAttribute('aria-pressed',String(button.dataset.filter===filter));
    const visible = visibleRows();
    const selectable = new Set(visible.filter(canSelect).map(row=>row.id));
    for (const id of selected) if (!selectable.has(id)) selected.delete(id);
    $('rows').replaceChildren();
    if (!visible.length) {
      const tr = element('tr'), td = element('td',transactions.length ? '표시할 거래가 없습니다.' : '카드사 엑셀을 선택해 주세요.','empty');
      td.colSpan = 6; tr.append(td); $('rows').append(tr);
    }
    if ($('transaction-view').value === 'account') renderAccountGroups(visible);
    else for (const row of visible) renderRow(row);
    updateBatchControls();
    updateRecommendationControls();
  }
  function renderRow(row) {
    const state = displayState(row), tr = element('tr');
    const checkCell = element('td','','row-check');
    if (canSelect(row)) {
      const input = element('input');
      input.type = 'checkbox';
      input.value = row.id;
      input.setAttribute('aria-label',row.day+' '+row.merchant+' 거래 선택');
      input.addEventListener('change',()=>{
        setRowSelection(input,input.checked);
        $('batch-status').textContent = '';
        updateBatchControls();
      });
      checkCell.append(input);
      tr.append(checkCell);
      setRowSelection(input,selected.has(row.id));
    } else tr.append(checkCell);
    const merchant = element('td',row.merchant || '가맹점 없음','merchant');
    const cardName = mapping[row.cardKey]?.name;
    if (row.cardSuffix) merchant.append(element('small',(cardName ? cardName+' · ' : '')+'카드 끝 '+row.cardSuffix));
    const account = element('td'), status = element('td');
    const updateField = (field,value) => {
      if (field === 'account') setAccount(row, value);
      else row[field] = value;
      dirty = !!published;
      refresh();
      const refreshed = $(field+'-'+row.id);
      if (refreshed) refreshed.focus(); else root.querySelector('[data-filter="'+filter+'"]').focus();
    };
    if (state==='excluded') {
      account.textContent = '—';
    } else {
      const accountSelect = select(row.merchant+' 계정과목',accountOptions.slice(0,8),row.account,value=>updateField('account',value),accountOptions.slice(8));
      accountSelect.id = 'account-'+row.id;
      account.append(accountSelect);
      if (row.geminiAccount) account.append(element('small','Gemini 분류','ai-suggestion'));
      if (row.account && !row.issue && row.merchant) {
        const same = transactions.filter(other => other.id!==row.id && !other.excluded && !other.issue && merchantKey(other.merchant)===merchantKey(row.merchant));
        if (same.length) account.append(btn('같은 가맹점에 적용',()=>{ for (const other of same) setAccount(other,row.account); dirty = !!published; refresh('같은 가맹점 '+same.length+'건에 적용했습니다.'); }));
        account.append(btn('다음에도 적용',()=>saveRule(row)));
      }
    }
    status.append(element('span',labels[state],'pill '+state));
    const detail = row.excluded || row.issue || (!row.sample && !row.card ? (row.cardKey ? '카드·계좌 선택 필요' : '카드번호 확인 필요') : '') || (row.duplicate && !row.confirmed ? '중복·취소 후보' : !row.day || !row.merchant || !Number.isSafeInteger(row.amount) || row.amount<=0 ? '원본 값 확인' : !row.account ? '계정과목 선택 필요' : '');
    if (detail) status.append(element('small',detail));
    if (state !== 'excluded' && !row.issue && row.duplicate && !row.confirmed) {
      status.append(btn('포함 확인',()=>{row.confirmed=true;dirty=!!published;refresh();}));
    }
    if (state !== 'excluded') status.append(btn('제외',()=>{row.excluded='검토 후 제외';dirty=!!published;refresh();}));
    if (row.excluded === '검토 후 제외') status.append(btn('제외 취소',()=>{row.excluded='';dirty=!!published;refresh();}));
    tr.append(element('td',row.day || '—','day'),merchant,element('td',price(row.amount),'amount'),account,status);
    $('rows').append(tr);
  }
  function saveRule(row) {
    const key = merchantKey(row.merchant);
    rules[key] = row.account;
    try {
      localStorage.setItem('danga-expense-merchant-rules',JSON.stringify(rules));
      refresh('이 브라우저에서 다음 파일에도 해당 계정을 적용합니다.');
    } catch { refresh('브라우저 저장을 사용할 수 없어 이번 페이지에서만 규칙을 적용합니다.'); }
  }
  function setFile(name, items, detected) {
    $('source').textContent = name; $('import-error').hidden = true;
    transactions = items; importedCards = detected; filter = 'all';
    $('transaction-view').value = 'date';
    reviewCards.clear();
    published = null;
    dirty = false;
    renderReviewCards();
    $('ai-status').textContent = '';
    $('transaction-search').value = '';
    resetSelection(); refresh();
  }
  async function importFile(name, getBuffer) {
    const version = ++importVersion;
    $('import-error').hidden = true;
    $('file-note').textContent = '엑셀 읽는 중…';
    try {
      const buffer = await getBuffer();
      if (!/\.xlsx$/i.test(name) || buffer.byteLength > 10000000) throw new Error('10MB 이하의 .xlsx 파일을 선택해 주세요.');
      const items = parseTransactions(await readWorkbook(buffer),rules);
      if (!items.length) throw new Error('불러올 승인 내역이 없습니다.');
      const detected = await identifyCards(items);
      if (version!==importVersion) return;
      setFile(name,items,detected);
    } catch (error) {
      if (version!==importVersion) return;
      $('import-error').textContent = error instanceof RangeError ? '엑셀 파일을 읽을 수 없습니다.' : error.message;
      $('import-error').hidden = false;
    } finally { if (version===importVersion) $('file-note').textContent='카드사 엑셀 · .xlsx'; }
  }
  $('file').addEventListener('change',event=>{const file=event.target.files[0];if(file)importFile(file.name,()=>{if(file.size>10000000)throw new Error('10MB 이하의 .xlsx 파일을 선택해 주세요.');return file.arrayBuffer();});event.target.value='';});
  $('date').addEventListener('input',()=>{dirty=!!published;refresh();});
  for (const button of root.querySelectorAll('[data-filter]')) button.addEventListener('click',()=>{
    if (filter===button.dataset.filter) return;
    filter=button.dataset.filter; resetSelection(); refresh();
  });
  $('transaction-view').addEventListener('change',()=>refresh());
  $('transaction-search').addEventListener('input',()=>{resetSelection();refresh();});
  $('select-visible').addEventListener('change',event=>{
    for (const input of $('rows').querySelectorAll('input[type=checkbox]')) setRowSelection(input,event.target.checked);
    $('batch-status').textContent = '';
    updateBatchControls();
  });
  $('apply-selected').addEventListener('click',applySelected);
  $('manage-card-links').addEventListener('click',()=>{
    activeCard = [...importedCards.keys()].find(key=>!mapping[key]) ?? '';
    renderCardLinks();
    $('card-link-notice').textContent='';
    $('card-dialog').showModal();
  });
  $('copy').addEventListener('click',async()=>{
    if (!published?.count || dirty || aiBusy) return;
    const {text, count} = published;
    try {
      await navigator.clipboard.writeText(text);
      $('notice').textContent = count+'건을 복사했습니다.';
    } catch {
      $('raw').focus(); $('raw').select();
      $('notice').textContent='선택된 텍스트를 복사하세요.';
    }
  });
  $('date').value = localDate();
  refresh();
}
