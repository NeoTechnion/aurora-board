'use strict';
// Shared with the desktop. Only ciphertext, random transport credentials,
// versions and liveness metadata cross the network. Never attach keys to URLs.
(function(root){
  const bytes=new TextEncoder();
  function encode(b){
    let s='';
    for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));
    return btoa(s).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  }
  function decode(s){
    if(typeof s!=='string'||!s.length||s.length>262144||!/^[A-Za-z0-9_-]+$/.test(s))throw Error('数据格式不符');
    return Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
  }
  async function codec(code){
    const parts=String(code).trim().split('.');
    if(parts.length!==2||!parts.every(s=>/^[A-Za-z0-9_-]{43}$/.test(s)&&encode(decode(s))===s))throw Error('请粘贴完整配对密串');
    const [phone,secret]=parts;
    const key=await crypto.subtle.importKey('raw',decode(secret),'AES-GCM',false,['encrypt','decrypt']);
    const params=(purpose,iv)=>({name:'AES-GCM',iv,additionalData:bytes.encode('aurora.v1/'+purpose),tagLength:128});
    async function seal(purpose,obj){
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const data=await crypto.subtle.encrypt(params(purpose,iv),key,bytes.encode(JSON.stringify(obj)));
      const full=new Uint8Array(12+data.byteLength);
      full.set(iv);full.set(new Uint8Array(data),12);
      return encode(full);
    }
    async function open(purpose,box){
      try{
        const raw=decode(box);
        const data=await crypto.subtle.decrypt(params(purpose,raw.slice(0,12)),key,raw.slice(12));
        const json=bytes=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
        const value=json(data);
        if(purpose==='snapshot'&&value?.more&&typeof DecompressionStream==='function'){
          const stream=new Blob([decode(value.more.gzip)]).stream().pipeThrough(new DecompressionStream('gzip'));
          const reader=stream.getReader(),pieces=[];
          let n=0;
          for(;;){
            const part=await reader.read();
            if(part.done)break;
            n+=part.value.byteLength;
            if(n>8*1024*1024){await reader.cancel();throw Error();}
            pieces.push(part.value);
          }
          const rest=json(await new Blob(pieces).arrayBuffer());
          if(!Array.isArray(rest)||rest.length!==value.more.n)throw Error();
          value.threads=value.threads.concat(rest);
          delete value.more;
        }
        return value;
      }catch{throw Error('无法验证数据，请核对配对密串和项目');}
    }
    return {phone,seal,open};
  }
  function endpoint(ref,publicKey){
    if(!/^[a-z0-9]{20}$/.test(ref)||!/^sb_publishable_[a-zA-Z0-9_-]{16,128}$/.test(publicKey))throw Error('请核对 Supabase 项目标识和公开密钥');
    return {url:'https://'+ref+'.supabase.co/rest/v1/rpc/aurora_sync',publicKey};
  }
  async function call(route,token,payload,signal){
    const url=typeof route==='string'?route:route.url;
    const supa=!!route.publicKey;
    const timer=new AbortController();
    const cancel=()=>timer.abort();
    if(signal?.aborted)cancel();
    signal?.addEventListener('abort',cancel,{once:true});
    const deadline=setTimeout(cancel,12000);
    try{
      const res=await fetch(url,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
        referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json',...(supa?{apikey:route.publicKey}:{'X-Aurora-Key':token})},
        body:JSON.stringify(supa?{ticket:token,payload}:payload),signal:timer.signal});
      if(res.status===409)throw Error('已有待处理修改，请先刷新');
      if([401,403].includes(res.status))throw Error('配对未通过，请检查当前云端配置');
      if(!res.ok||!res.headers.get('content-type')?.includes('application/json'))throw Error('未连接看板，请核对云端路由和免费额度');
      const text=await res.text();
      if(text.length>300000)throw Error('响应过大');
      let data;try{data=JSON.parse(text);}catch{throw Error('云端响应格式异常');}
      if(!data||typeof data!=='object'||data.error)throw Error('云端操作未确认');
      return data;
    }finally{clearTimeout(deadline);signal?.removeEventListener('abort',cancel);}
  }
  async function connect(code){
    const parts=String(code).trim().split('.');
    if(![2,4].includes(parts.length))throw Error('配对密串格式不符');
    const {phone,seal,open}=await codec(parts.slice(0,2).join('.'));
    const route=parts.length===4?endpoint(parts[2],parts[3]):'/aurora-sync';
    const post=b=>call(route,phone,b);
    return {
      async read(known){
        const r=await post({op:'read',known:known||undefined});
        if(typeof r.version!=='string'||!Number.isFinite(r.at))throw Error('云端格式不符');
        return {snapshot:r.box?await open('snapshot',r.box):null,version:r.version,at:r.at,pending:r.pending};
      },
      async queue(id,action){
        const box=await seal('task/'+id,{action,createdAt:Date.now()});
        const r=await post({op:'queue',id,box});
        if(r.ok!==true)throw Error('未收到请求确认');
        return r;
      }
    };
  }
  if(typeof module==='object'&&module.exports)module.exports={codec,call,endpoint};
  else root.AuroraWire=Object.freeze({connect});
})(globalThis);
