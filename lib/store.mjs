import {getStore} from '@netlify/blobs';
import {defaults} from './flow.mjs';
export const db=()=>getStore({name:'rock-bot',consistency:'strong'});
export const read=(key)=>db().getWithMetadata(key,{type:'json',consistency:'strong'});
export async function config(){ return {...defaults,...((await read('config'))?.data||{})}; }
export const leadKey=id=>'lead/'+id;
export async function cas(key,value,entry) {
  return (await db().setJSON(key,value,entry?{onlyIfMatch:entry.etag}:{onlyIfNew:true})).modified;
}
export async function leads(){
  const all=[];
  for await(const page of db().list({prefix:'lead/',paginate:true})){
    const rows=await Promise.all(page.blobs.map(b=>db().get(b.key,{type:'json'})));
    all.push(...rows.filter(Boolean));
  }
  return all.sort((a,b)=>b.updatedAt-a.updatedAt);
}
