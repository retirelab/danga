/* Private Drive adapter. Never put company files or PINs in this source. */
function doGet(e) {
  var template = HtmlService.createTemplateFromFile('Index');
  template.channel = /^[a-f0-9]{64}$/.test((e.parameter || {}).channel || '') ? e.parameter.channel : '';
  return template.evaluate().setTitle('회사 비공개 단가표').addMetaTag('viewport','width=device-width, initial-scale=1').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
function doPost(e) {
  var valid = false;
  try {
    var contents = e.postData.contents;
    var ticket = contents.length <= 128 && JSON.parse(contents).expenseTicket;
    if (typeof ticket === 'string' && /^[a-f0-9]{64}$/.test(ticket)) {
      var cacheKey = 'expense:' + hash_(ticket);
      var sessionKey = CacheService.getScriptCache().get(cacheKey);
      var properties = PropertiesService.getScriptProperties();
      var raw = sessionKey && properties.getProperty(sessionKey);
      valid = !!raw && JSON.parse(raw).version === properties.getProperty('PIN_HASH');
    }
  } catch (_) {}
  return ContentService.createTextOutput(JSON.stringify({valid:valid}))
    .setMimeType(ContentService.MimeType.JSON);
}

function setupCompanyDrive() {
  var active=Session.getActiveUser().getEmail(), owner=Session.getEffectiveUser().getEmail();
  if(!active || active!==owner)throw new Error('회사 계정의 편집기에서 실행해 주세요.');
  var p=PropertiesService.getScriptProperties(), pin=p.getProperty('INITIAL_PIN');
  if(!/^\d{4}$/.test(pin || ''))throw new Error('프로젝트 설정의 스크립트 속성 INITIAL_PIN에 공용 비밀번호 4자리를 먼저 입력하세요.');
  var lock=LockService.getScriptLock();lock.waitLock(10000);
  try {
    var folder=p.getProperty('FOLDER_ID') ? DriveApp.getFolderById(p.getProperty('FOLDER_ID')) : DriveApp.createFolder('회사 비공개 단가표');
    if(!folder.getFoldersByName('pdfs').hasNext())folder.createFolder('pdfs');
    var salt=Utilities.getUuid();
    p.setProperties({FOLDER_ID:folder.getId(),PIN_SALT:salt,PIN_HASH:hash_(salt+':'+pin),FAILURES:'0',LOCK_UNTIL:'0'});
    p.deleteProperty('INITIAL_PIN');
    var all=p.getProperties();Object.keys(all).filter(k=>k.indexOf('SESSION_')===0).forEach(k=>p.deleteProperty(k));
    console.log('단가표 폴더: '+folder.getUrl());
  } finally {lock.releaseLock();}
}
function hash_(value){return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,value).map(b=>('0'+((b+256)%256).toString(16)).slice(-2)).join('');}
function fail_(message,code){var e=new Error(message);e.status=code || 400;throw e;}
function one_(iterator){if(!iterator.hasNext())fail_('등록 파일이 없습니다.',503);var f=iterator.next();if(iterator.hasNext())fail_('같은 이름의 파일이 두 개 있습니다. 중복 파일을 정리해 주세요.',503);return f;}
function json_(folder,name){return JSON.parse(one_(folder.getFilesByName(name)).getBlob().getDataAsString('UTF-8'));}
function session_(token,p){
  if(!/^[a-f0-9]{64}$/.test(token || ''))fail_('단가표 잠금을 해제해 주세요.',401);
  var key='SESSION_'+hash_(token), raw=p.getProperty(key), s=raw ? JSON.parse(raw) : null;
  if(!s || s.version!==p.getProperty('PIN_HASH'))fail_('다시 로그인해 주세요.',401);
  return key;
}
function catalog_(folder){
  var c=json_(folder,'catalog.json'), docs=json_(folder,'documents.json').documents;
  if(c.schema_version!==1 || !Array.isArray(c.items) || !Array.isArray(docs))fail_('단가표 등록 형식을 확인해 주세요.',503);
  var ids={};c.items.forEach(i=>{if(!i.id || ids[i.id])fail_('가격 ID가 중복되었습니다.',503);ids[i.id]=true;});
  c.documents=docs;return c;
}
function pdf_(folder,doc){
  if(!doc || !/^[a-zA-Z0-9_.-]+\.pdf$/i.test(doc.file || ''))fail_('원본 PDF 등록을 확인하세요.',409);
  var dir=one_(folder.getFoldersByName('pdfs')), file=one_(dir.getFilesByName(doc.file));
  if(file.getSize()>20*1024*1024)fail_('20MB 이하 PDF를 사용해 주세요.',413);
  var bytes=file.getBlob().getBytes();
  if(bytes.slice(0,5).map(b=>String.fromCharCode(b)).join('')!=='%PDF-')fail_('PDF 파일이 아닙니다.',409);
  var digest=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes).map(b=>('0'+((b+256)%256).toString(16)).slice(-2)).join('');
  if(digest!==doc.sha256)fail_('원본 PDF가 등록본과 다릅니다. 개정을 다시 확인하세요.',409);
  return bytes;
}
function serverRequest(request){
  try {
    var r=request || {}, action=r.action, p=PropertiesService.getScriptProperties();
    if(!p.getProperty('PIN_HASH') || !p.getProperty('FOLDER_ID'))fail_('관리자 초기 설정이 필요합니다.',503);
    if(action==='login') {
      var lock=LockService.getScriptLock();lock.waitLock(10000);
      try {
        var now=Date.now(),until=Number(p.getProperty('LOCK_UNTIL') || 0);
        if(until>now)fail_('로그인 실패가 누적되었습니다. 15분 뒤 다시 시도하세요.',429);
        if(until){p.setProperty('FAILURES','0');p.setProperty('LOCK_UNTIL','0');}
        var pin=(r.body || {}).pin;
        if(!/^\d{4}$/.test(pin || '') || hash_(p.getProperty('PIN_SALT')+':'+pin)!==p.getProperty('PIN_HASH')) {
          var failures=Number(p.getProperty('FAILURES') || 0)+1;p.setProperty('FAILURES',String(failures));
          if(failures>=5){p.setProperty('LOCK_UNTIL',String(now+900000));fail_('5회 실패하여 15분간 잠겼습니다.',429);}
          fail_('비밀번호를 확인해 주세요.',401);
        }
        p.setProperty('FAILURES','0');
        var sessions=Object.keys(p.getProperties()).filter(k=>k.indexOf('SESSION_')===0);
        if(sessions.length>=100)fail_('로그인 세션이 가득 찼습니다. 관리자에게 초기화를 요청하세요.',503);
        var token=(Utilities.getUuid()+Utilities.getUuid()).replace(/-/g,'');
        p.setProperty('SESSION_'+hash_(token),JSON.stringify({created:now,version:p.getProperty('PIN_HASH')}));
        return {ok:true,data:{token:token,tab_session:true}};
      } finally {lock.releaseLock();}
    }
    var key=session_(r.token,p);
    if (action === 'expense-ticket') {
      var ticket = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
      CacheService.getScriptCache().put('expense:' + hash_(ticket), key, 300);
      return {ok:true,data:{ticket:ticket}};
    }
    if(action==='logout'){p.deleteProperty(key);return {ok:true,data:{ok:true}};}
    if(action==='status')return {ok:true,data:{authenticated:true}};
    var folder=DriveApp.getFolderById(p.getProperty('FOLDER_ID')),c=catalog_(folder),params=r.params || {};
    if(action==='catalog'){
      c.documents=c.documents.map(d=>{var copy=Object.assign({},d);delete copy.file;return copy;});
      return {ok:true,data:c};
    }
    if(action==='pdf'){
      var doc=c.documents.find(d=>d.id===params.id);if(!doc)fail_('등록되지 않은 PDF입니다.',404);
      return {ok:true,pdf:Utilities.base64Encode(pdf_(folder,doc))};
    }
    if(action==='select'){
      var item=c.items.find(i=>i.id===params.id),doc=item && c.documents.find(d=>d.id===item.document_id);
      if(!item || item.status!=='available' || !Number.isSafeInteger(item.price_krw) || item.price_krw<=0 || item.currency!=='KRW' || item.vat!=='excluded' || ['list','purchase'].indexOf(item.price_type)<0)fail_('적용 가능한 가격이 아닙니다.',409);
      if(!doc || !Number.isInteger(item.source_page) || item.source_page<1 || item.source_page>doc.pages || item.source_sha256!==doc.sha256)fail_('원본 페이지 연결을 확인하세요.',409);
      if(params.revision!==c.revision || String(params.price)!==String(item.price_krw))fail_('조회 후 가격이 변경되었습니다. 다시 검색하세요.',409);
      item.revision=c.revision;item.demo=!!c.demo;return {ok:true,data:item};
    }
    fail_('지원하지 않는 요청입니다.',404);
  } catch(e) {return {ok:false,status:e.status || 503,error:e.status ? e.message : '구글 드라이브 등록 파일과 접근 권한을 확인해 주세요.'};}
}
