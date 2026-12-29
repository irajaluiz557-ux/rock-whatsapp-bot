export const MEMORY_HIGH=0.96;
export const RECOVERY_WINDOW=30*60*1000;
export function memoryRatio(current,inactive,limit){
  if(!Number.isFinite(current)||!Number.isFinite(limit)||limit<=0||limit>1e15)return null;
  const working=Math.max(0,current-Math.max(0,Number.isFinite(inactive)?inactive:0));
  return working/limit;
}
export function recoveryHistory(history,now=Date.now()){
  return (Array.isArray(history)?history:[]).filter(t=>Number.isFinite(t)&&t<=now&&now-t<RECOVERY_WINDOW);
}
export function canRecover(history,now=Date.now()){
  const recent=recoveryHistory(history,now);
  return recent.length<3;
}
