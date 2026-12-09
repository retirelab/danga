/* Public bridge: no PIN, token, catalog or PDF is stored in this origin. */
window.NasCatalog = function NasCatalog({onApply}) {
  const [open,setOpen]=React.useState(false);
  const [mounted,setMounted]=React.useState(false);
  const [ready,setReady]=React.useState(false);
  const frame=React.useRef(null), dialog=React.useRef(null), trigger=React.useRef(null);
  const endpoint=window.DANGA_GOOGLE_URL || '';
  const channel=React.useRef(Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('')).current;
  const sender=React.useRef(null);
  const origin='https://script.google.com';
  React.useEffect(()=>{
    if(!mounted)return;const d=dialog.current;
    if(!open){if(d.open)d.close();return;}
    d.showModal();
    const receive=event=>{
      if(!/^https:\/\/[a-zA-Z0-9-]+\.googleusercontent\.com$/.test(event.origin) || event.data?.channel!==channel)return;
      if(event.data.type==='danga:cloud-ready' && !sender.current){sender.current=event.source;setReady(true);return;}
      if(event.source!==sender.current)return;
      const message=event.data,item=message?.item;
      if(message?.type!=='danga:apply-price' || message.version!==1 || !item || item.status!=='available' || !Number.isSafeInteger(item.price_krw) || item.price_krw<=0 || item.currency!=='KRW' || item.vat!=='excluded' || !['list','purchase'].includes(item.price_type) || !['maker','model','spec','id','revision','document_id','source_sha256'].every(k=>typeof item[k]==='string' && item[k].length<2000) || !Number.isInteger(item.source_page) || item.source_page<1)return;
      onApply(item);setOpen(false);
    };
    window.addEventListener('message',receive);
    return()=>{window.removeEventListener('message',receive);d.close();trigger.current?.focus();};
  },[open,onApply,mounted]);
  return React.createElement(React.Fragment,null,
    React.createElement('button',{ref:trigger,className:'btn-outline',onClick:()=>{if(!/^https:\/\/script\.google\.com\/macros\/s\/[a-zA-Z0-9_-]+\/exec$/.test(endpoint)){alert('구글 앱 배포 주소 연결이 필요합니다.');return;}setMounted(true);setOpen(true);},style:{marginLeft:'auto',whiteSpace:'nowrap'}},'비공개 단가표 · PDF'),
    mounted && React.createElement('dialog',{ref:dialog,onCancel:()=>setOpen(false),style:{width:'96vw',maxWidth:'1350px',height:'94vh',margin:'auto',padding:'12px',border:'1px solid #cbd5e1',borderRadius:'12px'}},
      React.createElement('div',{style:{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'8px'}},React.createElement('strong',null,'회사 비공개 단가표'),React.createElement('button',{className:'btn-outline',onClick:()=>setOpen(false)},'닫기')),
      !ready && React.createElement('p',{role:'status'},'구글 서비스 연결 중입니다. 열리지 않으면 구글 앱 배포와 접속 상태를 확인하세요.'),
      React.createElement('iframe',{ref:frame,src:endpoint+'?channel='+channel,title:'비공개 단가표 검색 및 원본 PDF 대조',referrerPolicy:'no-referrer',style:{width:'100%',height:'calc(100% - 55px)',border:0}})
    ));
};

