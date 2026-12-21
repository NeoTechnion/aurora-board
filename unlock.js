'use strict';
// Optional local unlock. A passkey protects this browser's copy of the
// pairing code. Neither the credential nor its PRF output is sent to a server.
(function(){
  const storeKey='aurora.unlock.v1';
  const messages={
    AbortError:'操作已取消',
    NotAllowedError:'验证已取消或未获允许，请重试',
    NotSupportedError:'此浏览器或通行密钥不支持加密解锁，请使用配对密串',
    NoPrfError:'系统未提供通行密钥加密结果',
    PlatformError:'请在当前设备上选择本机通行密钥',
    SecurityError:'请在原来的安全站点打开看板并允许本地存储',
    InvalidStateError:'已有本地解锁记录，请先确认是否要移除',
    NotFoundError:'没有本地解锁记录，请使用配对密串',
    DataError:'本地解锁记录无效，请使用配对密串',
    QuotaExceededError:'本地存储空间不足，未保存解锁记录',
    OperationError:'未能验证本地解锁记录，请重试或使用配对密串'
  };
  let drafts=new WeakMap();
  function failure(name){
    if(!Object.hasOwn(messages,name))name='OperationError';
    const error=new Error(messages[name]);
    error.name=name;
    return error;
  }
  function available(){
    try{
      return !!(window.top===window&&window.isSecureContext&&location.protocol==='https:'&&
        window.PublicKeyCredential&&navigator.credentials?.create&&navigator.credentials?.get&&
        window.crypto?.subtle&&crypto.getRandomValues&&window.TextEncoder&&window.TextDecoder);
    }catch{return false;}
  }
  function saved(){
    try{return localStorage.getItem(storeKey)!==null;}catch{return false;}
  }
  function requireEmpty(){
    if(localStorage.getItem(storeKey)!==null)throw failure('InvalidStateError');
  }
  function check(signal){
    if(signal?.aborted)throw failure('AbortError');
    if(!available())throw failure('NotSupportedError');
  }
  function random(size){return crypto.getRandomValues(new Uint8Array(size));}
  function encode(bytes){
    return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  }
  function decode(text,min,max=min){
    if(typeof text!=='string'||text.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(text))
      throw failure('DataError');
    const bytes=Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
    if(bytes.length<min||bytes.length>max||encode(bytes)!==text)throw failure('DataError');
    return bytes;
  }
  function credentialId(cred){
    const raw=new Uint8Array(cred?.rawId);
    if(cred?.authenticatorAttachment==='cross-platform')throw failure('PlatformError');
    if(!raw.length||raw.length>1023)throw failure('DataError');
    return encode(raw);
  }
  function verified(data){
    const auth=new Uint8Array(data);
    return auth.length>=37&&(auth[32]&5)===5;
  }
  async function importResult(output,usage){
    if(output?.byteLength!==32)throw failure('NoPrfError');
    try{return await crypto.subtle.importKey('raw',output,'AES-GCM',false,[usage]);}
    finally{new Uint8Array(output).fill(0);}
  }
  async function begin(signal){
    try{
      check(signal);requireEmpty();
      const salt=random(32);
      // No await before the system prompt. The RP ID defaults to this host,
      // including the individual owner label on GitHub Pages.
      const cred=await navigator.credentials.create({signal,publicKey:{
        rp:{name:'Aurora Guard'},challenge:random(32),
        user:{id:random(32),name:'Aurora Guard',displayName:'Aurora 看板本地解锁'},
        pubKeyCredParams:[{type:'public-key',alg:-7}],
        authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'required',userVerification:'required'},
        timeout:60000,attestation:'none',extensions:{prf:{eval:{first:salt}}}
      }});
      check(signal);
      const prf=cred?.getClientExtensionResults?.()?.prf;
      const draft=Object.freeze({credentialId:credentialId(cred),salt:encode(salt)});
      // Some providers return the result at registration. Others require
      // a second assertion. Never persist a half-complete registration.
      const key=prf?.results?.first && verified(cred.response.getAuthenticatorData?.()) ?
        await importResult(prf.results.first,'encrypt') : null;
      drafts.set(draft,key);
      return draft;
    }catch(error){throw failure(error?.name);}
  }
  async function assertKey(record,signal,usage){
    const first=decode(record.salt,32);
    const allow=record.credentialId ?
      {allowCredentials:[{type:'public-key',id:decode(record.credentialId,1,1023),transports:['internal']}]} : {};
    const cred=await navigator.credentials.get({signal,publicKey:{
      challenge:random(32),timeout:60000,userVerification:'required',...allow,
      extensions:{prf:{eval:{first}}}
    }});
    check(signal);
    const id=credentialId(cred);
    if((record.credentialId && id!==record.credentialId)||!verified(cred.response?.authenticatorData))throw failure('OperationError');
    if(!record.credentialId && cred.response?.userHandle?.byteLength!==32)throw failure('NotFoundError');
    const output=cred.getClientExtensionResults?.()?.prf?.results?.first;
    return {key:await importResult(output,usage),credentialId:id};
  }
  // Re-bind an existing discoverable passkey after the user has manually
  // connected. This never retrieves a pairing secret from a passkey alone.
  async function existing(signal){
    try {
      check(signal);requireEmpty();
      const salt=encode(random(32));
      const {credentialId,key}=await assertKey({salt},signal,'encrypt');
      const draft=Object.freeze({credentialId,salt});
      drafts.set(draft,key);
      return draft;
    }catch(error){throw failure(error?.name);}
  }
  function params(record,iv){
    const context=JSON.stringify([storeKey,location.origin,record.credentialId,record.salt]);
    return {name:'AES-GCM',iv,additionalData:new TextEncoder().encode(context),tagLength:128};
  }
  async function save(draft,code,signal){
    let bytes;
    try{
      check(signal);requireEmpty();
      if(!drafts.has(draft)||typeof code!=='string'||!code.length||code.length>1024)throw failure('DataError');
      const key=drafts.get(draft)||(await assertKey(draft,signal,'encrypt')).key;
      check(signal);
      const iv=random(12);
      bytes=new TextEncoder().encode(code);
      const box=await crypto.subtle.encrypt(params(draft,iv),key,bytes);
      const record=JSON.stringify({v:1,...draft,iv:encode(iv),box:encode(new Uint8Array(box))});
      function commit(){
        check(signal);
        if(!drafts.has(draft))throw failure('AbortError');
        requireEmpty();
        localStorage.setItem(storeKey,record);
        if(localStorage.getItem(storeKey)!==record)throw failure('OperationError');
        drafts.delete(draft);
      }
      // Serialize competing tabs only after the user gesture and encryption.
      if(navigator.locks?.request)await navigator.locks.request(storeKey,{signal},commit);
      else commit();
    }catch(error){throw failure(signal?.aborted?'AbortError':error?.name);}
    finally{bytes?.fill(0);}
  }
  async function open(signal){
    let bytes;
    try{
      check(signal);
      const raw=localStorage.getItem(storeKey);
      if(raw===null)throw failure('NotFoundError');
      if(raw.length>8192)throw failure('DataError');
      const record=JSON.parse(raw);
      if(record?.v!==1)throw failure('DataError');
      const iv=decode(record.iv,12),box=decode(record.box,17,4112);
      const {key}=await assertKey(record,signal,'decrypt');
      check(signal);
      bytes=new Uint8Array(await crypto.subtle.decrypt(params(record,iv),key,box));
      check(signal);
      if(localStorage.getItem(storeKey)!==raw)throw failure('AbortError');
      return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    }catch(error){throw failure(signal?.aborted?'AbortError':error?.name);}
    finally{bytes?.fill(0);}
  }
  function forget(){
    drafts=new WeakMap();
    try{localStorage.removeItem(storeKey);}catch(error){throw failure(error?.name);}
  }
  window.AuroraUnlock=Object.freeze({available,saved,begin,existing,save,open,forget});
})();
