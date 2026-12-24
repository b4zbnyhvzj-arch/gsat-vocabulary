import {production} from "./environment.js";
import {request} from "./sheets.js";
const service="https://script.google.com/macros/s/AKfycbxyAJJa04bETXZzVEGjataFuP75ggQgN7J02WoQNi_IvLbcq5WJEkNtNrKHXxf5NvzA/exec";
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");

export async function registerDevice(access) {
  const key=hex(crypto.getRandomValues(new Uint8Array(32)));
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key));
  const namedRange={name:"gsat_device_"+hex(new Uint8Array(digest)),
    range:{sheetId:21002503,startRowIndex:0,endRowIndex:1,startColumnIndex:0,endColumnIndex:1}};
  await request(access,":batchUpdate",{requests:[{addNamedRange:{namedRange}}]});
  return key;
}

// Only the device-specific, revocable capability survives a reload.
export function deviceStore(value) {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open("gsat-vocabulary:connection",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("device");
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result;
      const tx=db.transaction("device",value===undefined?"readonly":"readwrite");
      const store=tx.objectStore("device");
      const operation=value===undefined?store.get("key"):value===null?store.delete("key"):store.put(value,"key");
      tx.oncomplete=()=>{db.close();resolve(operation.result);};
      tx.onabort=()=>{db.close();reject(tx.error||Error("無法保存裝置授權。"));};
    };
  });
}

export async function syncService(key,op,events) {
  if (!production) throw Error("DEV 不使用正式同步服務。");
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error("裝置尚未連結。");
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),45000);
  try {
    const response=await fetch(service,{method:"POST",credentials:"omit",cache:"no-store",
      referrerPolicy:"no-referrer",signal:controller.signal,
      headers:{"Content-Type":"text/plain;charset=UTF-8"},body:JSON.stringify({key,op,events})});
    if (!response.ok) throw Error("同步服務暫時無法使用。");
    const data=await response.json();
    if (data.error==="denied") throw Object.assign(Error("此裝置授權已撤銷，請重新連結。"),{revoked:true});
    if (data.error==="columns") throw Error("作答紀錄欄位有變更，已停止寫入。");
    if (data.ok!==true) throw Error("同步未完成，稍後會重試。");
    if (op==="append" && JSON.stringify(data.ids)!==JSON.stringify(events.map(row=>row[0])))
      throw Error("作答未完整確認，保留待傳紀錄。");
    if (op==="read" && (!Array.isArray(data.data)||data.data.length!==3)) throw Error("題庫回應不完整。");
    return data.data;
  } finally {clearTimeout(timeout);}
}
