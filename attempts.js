// Independent journal, so a long history does not exhaust the bank's localStorage quota.
let database;
function open() {
  return database ??= new Promise((resolve,reject)=>{
    const req=indexedDB.open("gsat-vocabulary:attempts",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("events",{keyPath:"id"}).createIndex("pending","pending");
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>{database=null;reject(req.error);};
  });
}
async function transaction(action,mode="readwrite") {
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("events",mode);
    const request=action(tx.objectStore("events"));
    tx.oncomplete=()=>resolve(request?.result);
    tx.onabort=()=>reject(tx.error||Error("作答紀錄未保存"));
  });
}
export const saveAttempt=row=>transaction(s=>s.add({id:row[0],pending:1,row}));
export const pending=()=>transaction(s=>s.index("pending").getAll(1,50),"readonly");
export const markSent=events=>transaction(s=>{for (const e of events) s.put({...e,pending:0});});
export const historyRows=()=>transaction(s=>s.getAll(),"readonly");
export const pendingCount=()=>transaction(s=>s.index("pending").count(1),"readonly");
