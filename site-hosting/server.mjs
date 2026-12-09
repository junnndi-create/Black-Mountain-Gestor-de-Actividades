const types = {html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',mjs:'text/javascript; charset=utf-8',webp:'image/webp'};
const json = (value,status=200) => Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});
const fail = (status,message) => Object.assign(new Error(message),{status});
const record = 'research/workspace-v1.json';
const safe = (value,limit) => {
  if (typeof value !== 'string' || value.length > limit) throw fail(400,'Revisa los datos del formulario.');
  return value.trim();
};
function person(request) {
  const id = request.headers.get('oai-authenticated-user-id');
  if (!id) return null;
  const email = request.headers.get('oai-authenticated-user-email');
  let name = request.headers.get('oai-authenticated-user-full-name');
  if (name && request.headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8') {
    try { name = decodeURIComponent(name); } catch { name = ''; }
  }
  return {id,login:name || email?.split('@')[0] || 'Integrante ' + id.slice(-6)};
}
async function snapshot(env) {
  const object = await env.BUCKET.get(record);
  return object ? {value:await object.json(),etag:object.etag} : {value:structuredClone(initial)};
}
async function save(env,data,etag) {
  const onlyIf = etag ? {etagMatches:etag} : {etagDoesNotMatch:'*'};
  const written = await env.BUCKET.put(record,JSON.stringify(data),{onlyIf});
  if (!written) throw fail(409,'Otra persona guardó cambios. Recarga e inténtalo nuevamente.');
}
function validate(data,previous,users) {
  if (!states.includes(data.status) || !priorities.includes(data.priority) || data.division !== 'Research') throw fail(400,'Revisa estado, prioridad y división.');
  for (const key of ['title','goal','objective','project','owner']) data[key] = safe(data[key],200);
  for (const key of Object.keys(sections)) data[key] = safe(data[key],9000);
  if (['title','goal','objective','project','criteria'].some(key=>!data[key])) throw fail(400,'Completa los campos obligatorios.');
  if (['goal','objective','project'].some(key=>/[\r\n]/.test(data[key]))) throw fail(400,'Usa una línea para meta, objetivo y proyecto.');
  for (const key of ['start','due']) {
    data[key] = safe(data[key],10);
    const value = data[key];
    if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value)) throw fail(400,'Revisa las fechas.');
  }
  if (data.start && data.due && data.start > data.due) throw fail(400,'El vencimiento debe ser igual o posterior al inicio.');
  if (data.owner && !users.includes(data.owner)) throw fail(400,'El responsable debe abrir el portal antes de poder asignarle tareas.');
  for (const line of data.evidence.split('\n').map(line=>line.trim()).filter(Boolean)) {
    try {
      const url = new URL(line);
      if (url.protocol !== 'https:' || url.username || url.password) throw Error();
    } catch { throw fail(400,'Usa enlaces HTTPS válidos para las evidencias.'); }
  }
  return {title:data.title,body:renderBody(data,previous?.body ?? ''),assignees:data.owner ? [{login:data.owner}] : []};
}
async function serve(request,env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith('/api/')) {
    const key = path === '/' ? 'index.html' : path.slice(1);
    if (!Object.hasOwn(assets,key)) return new Response('Página no encontrada',{status:404});
    const entry = assets[key], suffix = key.split('.').at(-1);
    return new Response(suffix === 'webp' ? Uint8Array.from(atob(entry),c=>c.charCodeAt(0)) : entry,
      {headers:{'Content-Type':types[suffix],'X-Content-Type-Options':'nosniff'}});
  }
  const actor = person(request);
  if (!actor) return json({message:'Inicia sesión en ChatGPT para entrar al portal.'},401);
  if (!env.BUCKET) throw fail(503,'El almacenamiento del portal aún no está disponible.');
  const method = request.method;
  if (method !== 'GET' && (request.headers.get('Origin') !== url.origin || !request.headers.get('Content-Type')?.startsWith('application/json'))) throw fail(403,'Origen no autorizado.');
  const {value,etag} = await snapshot(env);
  if (path === '/api/session' && method === 'GET') return json({login:actor.login,write:true});
  if (path === '/api/tasks' && method === 'GET') return json(value.tasks);
  const users = [...new Set([actor.login,...Object.values(value.users),...value.tasks.flatMap(issue=>issue.assignees.map(a=>a.login))])];
  if (path === '/api/assignees' && method === 'GET') return json(users.sort().map(login=>({login})));
  const match = path.match(/^\/api\/tasks\/(\d+)(?:\/(comments|timeline))?$/);
  const number = Number(match?.[1]), suffix = match?.[2];
  const index = value.tasks.findIndex(issue=>issue.number===number);
  if (method === 'GET' && index >= 0 && suffix) return json((suffix === 'comments' ? value.comments : value.events)[number] ?? []);
  if (method !== 'POST' && method !== 'PATCH') throw fail(404,'Operación no disponible.');
  const raw = await request.text();
  if (raw.length > 50000) throw fail(413,'El contenido supera el tamaño permitido.');
  let data;
  try { data = JSON.parse(raw); } catch { throw fail(400,'Solicitud inválida.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw fail(400,'Solicitud inválida.');
  if (path === '/api/join' && method === 'POST') {
    if (value.users[actor.id] !== actor.login) {
      value.users[actor.id] = actor.login;
      await save(env,value,etag);
    }
    return json({ok:true});
  }
  const now = new Date().toISOString(), user = {login:actor.login};
  value.users[actor.id] = actor.login;
  if (path === '/api/tasks' && method === 'POST') {
    const issue = {...validate(data,null,users),number:value.next++,user,created_at:now,updated_at:now,
      state:data.status === 'Terminada' ? 'closed' : 'open',closed_at:data.status === 'Terminada' ? now : null};
    value.tasks.push(issue);
    await save(env,value,etag);
    return json(issue,201);
  }
  if (index < 0) throw fail(404,'No se encontró la actividad.');
  const previous = value.tasks[index];
  if (suffix === 'comments' && method === 'POST') {
    const body = safe(data.body,12000);
    if (!body) throw fail(400,'Escribe un comentario.');
    const comment = {body,user,created_at:now};
    (value.comments[number] ??= []).push(comment);
    await save(env,value,etag);
    return json(comment,201);
  }
  if (suffix || method !== 'PATCH') throw fail(404,'Operación no disponible.');
  if (!states.includes(data.status)) throw fail(400,'El estado no es válido.');
  if (data.updated !== previous.updated_at) throw fail(409,'La tarea cambió. Recarga antes de editar.');
  const before = task(previous).status;
  const body = previous.body ?? '';
  const statusLine = '**Estado:** ' + data.status;
  const statusPattern = /^\*\*Estado(?: inicial)?:\*\*[^\r\n]*/m;
  const payload = 'title' in data ? validate(data,previous,users) : {
    body:statusPattern.test(body) ? body.replace(statusPattern,statusLine) : statusLine + '\n' + body
  };
  const done = data.status === 'Terminada';
  const updated = {...previous,...payload,state:done ? 'closed' : 'open',state_reason:done ? 'completed' : null,
    closed_at:done ? (previous.closed_at || now) : null,updated_at:now};
  const entries = value.events[number] ??= [];
  entries.push({event:before !== data.status ? 'status_changed' : 'edited',actor:user,created_at:now,from:before,to:data.status});
  value.tasks[index] = updated;
  await save(env,value,etag);
  return json(updated);
}
export default {
  async fetch(request,env) {
    try { return await serve(request,env); }
    catch (error) { return json({message:error.status ? error.message : 'No fue posible completar la operación.'},error.status ?? 500); }
  }
};
