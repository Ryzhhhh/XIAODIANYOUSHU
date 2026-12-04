const reserved=new Set(['admin','administrator','root','support','system','service','客服','管理员','系统管理员','小店有数']);
export function normalizeUsername(value){
  if(typeof value!=='string')throw new Error('USERNAME');
  const username=value.normalize('NFKC').trim().toLowerCase();
  if(!/^[a-z0-9_\u3400-\u9fff]{3,24}$/.test(username)||reserved.has(username))throw new Error('USERNAME');
  return username;
}
export async function usernameEmail(value){
  const username=normalizeUsername(value);
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('xdys-username-v1:'+username)));
  return [...bytes].map(x=>x.toString(16).padStart(2,'0')).join('')+'@accounts.invalid';
}
export function validateRegistrationPassword(value){
  if(typeof value!=='string'||value.length<10||value.length>72||!/^[\x20-\x7e]+$/.test(value)||!/[a-zA-Z]/.test(value)||!/[0-9]/.test(value))throw new Error('PASSWORD');
  return value;
}

export function normalizeRegistrationEmail(value){
  if(typeof value!=='string')throw new Error('EMAIL');
  const email=value.trim().toLowerCase();
  if(email.length>254||!/^[-a-z0-9.!#$%&'*+/=?^_`{|}~]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/.test(email)||email.includes('..')||email.endsWith('.invalid'))throw new Error('EMAIL');
  return email;
}
