import { repo, states, priorities, sections, task, renderBody } from '../docs/portal/model.mjs';
const base = 'https://api.github.com/';
const repository = 'repos/' + repo;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const json = (value,status = 200,headers = {}) => Response.json(value,{status,headers:{'Cache-Control':'no-store',...headers}});
const redirect = (location,headers = {}) => new Response(null,{status:303,headers:{Location:location,'Cache-Control':'no-store',...headers}});
const fail = (status,message) => Object.assign(new Error(message),{status});
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const unb64 = value => Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),char => char.charCodeAt(0));
const random = size => crypto.getRandomValues(new Uint8Array(size));
const cookie = (name,value,age) => name + '=' + value + '; Path=/; Max-Age=' + age + '; Secure; HttpOnly; SameSite=Lax';
const readCookie = (request,name) => (request.headers.get('Cookie') ?? '').split(';').map(value => value.trim()).find(value => value.startsWith(name + '='))?.slice(name.length+1);
async function key(env) {
  if (!env.SESSION_KEY || unb64(env.SESSION_KEY).length !== 32) throw fail(503,'Falta configurar la clave del servicio.');
  return crypto.subtle.importKey('raw',unb64(env.SESSION_KEY),'AES-GCM',false,['encrypt','decrypt']);
}
async function seal(value,env) {
  const iv = random(12);
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(env),encoder.encode(JSON.stringify(value)));
  return b64(iv) + '.' + b64(new Uint8Array(encrypted));
}
async function tokenFor(request,env) {
  try {
    const [iv,data] = readCookie(request,'__Host-bm_session').split('.');
    const value = JSON.parse(decoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(iv)},await key(env),unb64(data))));
    return value.expires > Date.now() ? value.token : null;
  } catch { return null; }
}
async function gh(path,token,method = 'GET',body) {
  const headers = {'Accept':'application/vnd.github+json','User-Agent':'Black-Mountain-Portal','X-GitHub-Api-Version':'2022-11-28'};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(base + path,{method,headers,body:body && JSON.stringify(body)});
  const data = await response.json();
  if (!response.ok) {
    const messages = {401:'La sesión de GitHub venció. Vuelve a iniciar sesión.',403:'GitHub denegó el acceso o alcanzó su límite de solicitudes.',404:'GitHub no encontró el recurso o el acceso es insuficiente.',422:'GitHub rechazó los datos. Revisa los campos y el responsable.'};
    throw fail(response.status,messages[response.status] ?? 'GitHub no pudo procesar la solicitud.');
  }
  return data;
}
async function pages(path,token) {
  const separator = path.includes('?') ? '&' : '?';
  const results = [];
  for (let page = 1; ; page++) {
    const items = await gh(path + separator + 'per_page=100&page=' + page,token);
    results.push(...items);
    if (items.length < 100) return results;
  }
}
async function identity(token) {
  if (!token) return {login:null,write:false};
  const user = await gh('user',token);
  const access = await gh(repository,token).catch(error => {
    if ([403,404].includes(error.status)) return {};
    throw error;
  });
  return {login:user.login,write:Boolean(access.permissions?.push || access.permissions?.maintain || access.permissions?.admin)};
}
function validateTask(data,previous) {
  const limits = {title:200,goal:200,objective:200,project:200,description:9000,criteria:9000,subtasks:9000,evidence:9000,owner:39};
  for (const [name,limit] of Object.entries(limits)) {
    if (typeof data[name] !== 'string' || data[name].length > limit) throw fail(400,'Revisa la longitud de ' + name + '.');
    data[name] = data[name].trim();
  }
  if (['title','goal','objective','project','criteria'].some(name => !data[name])) throw fail(400,'Completa los campos obligatorios.');
  if (['goal','objective','project'].some(name => /[\r\n]/.test(data[name]))) throw fail(400,'Usa una línea para meta, objetivo y proyecto.');
  if (data.division !== 'Research' || !states.includes(data.status) || !priorities.includes(data.priority)) throw fail(400,'Revisa división, estado y prioridad.');
  if (data.owner && !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(data.owner)) throw fail(400,'El responsable no es válido.');
  for (const name of ['start','due']) {
    const value = data[name];
    if (value === '') continue;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value) throw fail(400,'Revisa las fechas.');
  }
  if (data.start && data.due && data.start > data.due) throw fail(400,'El vencimiento debe ser igual o posterior al inicio.');
  for (const value of data.evidence.split('\n').map(line => line.trim()).filter(Boolean)) {
    try {
      const link = new URL(value);
      if (link.protocol !== 'https:' || link.username || link.password) throw new Error();
    } catch { throw fail(400,'Usa enlaces HTTPS válidos para las evidencias.'); }
  }
  const knownHeadings = new Set(Object.values(sections));
  for (const name of ['description','criteria','subtasks','evidence']) {
    if ([...data[name].matchAll(/^## (.+)$/gm)].some(([, heading]) => knownHeadings.has(heading.trim()))) throw fail(400,'Usa subtítulos de nivel 3 dentro de los campos de texto.');
  }
  return {title:data.title,body:renderBody(data,previous),assignees:data.owner ? [data.owner] : []};
}
function stateFields(status) {
  return status === 'Terminada' ? {state:'closed',state_reason:'completed'} : {state:'open'};
}
function updateBodyStatus(body,status) {
  const line = '**Estado:** ' + status;
  return /^\*\*Estado(?: inicial)?:\*\*[^\r\n]*/m.test(body)
    ? body.replace(/^\*\*Estado(?: inicial)?:\*\*[^\r\n]*/m,line) : line + '\n' + body;
}
async function login(request,url,env) {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) throw fail(503,'El administrador debe instalar y configurar la GitHub App.');
  await key(env);
  const callback = url.origin + '/api/callback';
  if (url.pathname.endsWith('/login')) {
    const state = b64(random(32));
    const verify = b64(random(48));
    const challenge = b64(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(verify))));
    const query = new URLSearchParams({client_id:env.GITHUB_CLIENT_ID,redirect_uri:callback,state,code_challenge:challenge,code_challenge_method:'S256'});
    return redirect('https://github.com/login/oauth/authorize?' + query,{'Set-Cookie':cookie('__Host-bm_oauth',state + '.' + verify,600)});
  }
  const [state,verify] = (readCookie(request,'__Host-bm_oauth') ?? '').split('.');
  const code = url.searchParams.get('code');
  if (!code || !state || !verify || url.searchParams.get('state') !== state) throw fail(400,'La verificación de GitHub venció. Inicia sesión nuevamente.');
  const response = await fetch('https://github.com/login/oauth/access_token',{
    method:'POST',headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({code,client_id:env.GITHUB_CLIENT_ID,client_secret:env.GITHUB_CLIENT_SECRET,redirect_uri:callback,code_verifier:verify})
  });
  const result = await response.json();
  if (!response.ok || !result.access_token) throw fail(401,'GitHub no confirmó la sesión. Intenta de nuevo.');
  const age = Math.min(result.expires_in ?? 28800,28800);
  const session = await seal({token:result.access_token,expires:Date.now()+age*1000},env);
  const headers = new Headers();
  headers.append('Set-Cookie',cookie('__Host-bm_oauth','',0));
  headers.append('Set-Cookie',cookie('__Host-bm_session',session,age));
  headers.set('Location','/');
  headers.set('Cache-Control','no-store');
  return new Response(null,{status:303,headers});
}
async function handle(request,env) {
  const url = new URL(request.url), path = url.pathname;
  if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);
  const method = request.method;
  if (method === 'GET' && ['/api/login','/api/callback'].includes(path)) return login(request,url,env);
  if (method !== 'GET' && (request.headers.get('Origin') !== url.origin || !request.headers.get('Content-Type')?.startsWith('application/json'))) throw fail(403,'Origen de la operación no autorizado.');
  if (path === '/api/logout' && method === 'POST') return json({ok:true},200,{'Set-Cookie':cookie('__Host-bm_session','',0)});
  const token = await tokenFor(request,env);
  if (path === '/api/session' && method === 'GET') return json(await identity(token));
  if (path === '/api/tasks' && method === 'GET') return json(await pages(repository + '/issues?state=all',token));
  const match = path.match(/^\/api\/tasks\/(\d+)(?:\/(comments|timeline))?$/);
  const number = match && Number(match[1]);
  const suffix = match?.[2];
  const issuePath = repository + '/issues/' + number;
  if (number && number !== 9 && suffix && method === 'GET') return json(await pages(issuePath + '/' + suffix,token));
  if (!token || !(await identity(token)).write) throw fail(403,'Se necesita una cuenta con permiso de escritura en el repositorio.');
  if (path === '/api/assignees' && method === 'GET') return json(await pages(repository + '/assignees',token));
  const raw = await request.text();
  if (raw.length > 50000) throw fail(413,'El contenido supera el tamaño permitido.');
  let data;
  try { data = JSON.parse(raw); } catch { throw fail(400,'El contenido de la solicitud es inválido.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw fail(400,'El contenido de la solicitud es inválido.');
  if (path === '/api/tasks' && method === 'POST') {
    const payload = validateTask(data);
    if (data.status === 'Terminada') throw fail(400,'Crea primero la tarea y márcala como terminada desde su detalle.');
    return json(await gh(repository + '/issues',token,'POST',payload),201);
  }
  if (!number || number === 9) throw fail(404,'La tarea no está disponible en este portal.');
  const previous = await gh(issuePath,token);
  if (previous.pull_request) throw fail(404,'El registro no es una tarea.');
  if (suffix === 'comments' && method === 'POST') {
    if (typeof data.body !== 'string' || !data.body.trim() || data.body.length > 12000) throw fail(400,'El comentario está vacío o es demasiado largo.');
    return json(await gh(issuePath + '/comments',token,'POST',{body:data.body.trim()}),201);
  }
  if (!suffix && method === 'PATCH') {
    if (data.updated !== previous.updated_at) throw fail(409,'Otra persona actualizó la tarea. Recarga antes de editar.');
    if (!states.includes(data.status)) throw fail(400,'El estado no es válido.');
    const payload = 'title' in data ? validateTask(data,previous.body) : {body:updateBodyStatus(previous.body ?? '',data.status)};
    const oldStatus = task(previous).status;
    if (oldStatus !== data.status || (previous.state === 'closed' && data.status !== 'Terminada')) Object.assign(payload,stateFields(data.status));
    const updated = await gh(issuePath,token,'PATCH',payload);
    if (oldStatus !== data.status) {
      try {
        await gh(issuePath + '/comments',token,'POST',{body:'Estado actualizado: **' + oldStatus + '** → **' + data.status + '**.'});
      } catch { return json({...updated,portal_warning:'El estado se guardó. GitHub no registró el comentario de historial.'}); }
    }
    return json(updated);
  }
  throw fail(404,'La operación solicitada no existe.');
}
export default {
  async fetch(request,env) {
    try { return await handle(request,env); }
    catch (error) { return json({message:error.status ? error.message : 'El portal no pudo completar la solicitud.'},error.status ?? 500); }
  },
};
