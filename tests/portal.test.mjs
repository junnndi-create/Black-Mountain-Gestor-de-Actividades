import test from 'node:test';
import assert from 'node:assert/strict';
import { commercial, task, renderBody, dateOffset } from '../docs/portal/model.mjs';
import worker from '../worker/index.mjs';

test('lee una tarea existente con fechas y conserva las secciones originales', () => {
  const existing = {number:1,title:'[Research] Oferta',state:'open',assignees:[{login:'responsable'}],
    body:'**Estado inicial:** En proceso\n**Fecha límite:** 2027-01-15\n\n## Criterios de finalización\n- [ ] Entregar\n\n## Evidencias y comentarios\nRegistro original'};
  const current = task(existing);
  assert.equal(current.status,'En proceso');
  assert.equal(current.title,'Oferta');
  assert.equal(current.criteria,'- [ ] Entregar');
  assert.equal(current.owner,'responsable');
  const body = renderBody({...current,status:'Bloqueada'},existing.body);
  assert.match(body,/Registro original/);
  assert.equal(task({...existing,body}).status,'Bloqueada');
  assert.equal(task({...existing,body}).due,'2027-01-15');
});

test('excluye prueba #9 y PR, reconoce finalización y maneja cambio de mes', () => {
  const items = commercial([{number:9,title:'Prueba'},{number:10,pull_request:{},title:'PR'},
    {number:11,title:'Real',state:'closed',state_reason:'completed',closed_at:'2027-01-01T00:00:00Z'}]);
  assert.equal(items.length,1);
  assert.equal(items[0].status,'Terminada');
  assert.equal(items[0].completed,'2027-01-01T00:00:00Z');
  assert.equal(dateOffset('2026-12-31',1),'2027-01-01');
});

const request = (path,origin = 'https://portal.example') => new Request('https://portal.example/api/' + path,{
  method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'
});

test('rechaza escritura sin sesión, escritura desde otro origen y sesión falsificada', async () => {
  for (const req of [request('tasks'),request('tasks','https://other.example')]) {
    assert.equal((await worker.fetch(req,{})).status,403);
  }
  const forged = new Request('https://portal.example/api/session',{headers:{Cookie:'__Host-bm_session=falso.valor'}});
  assert.deepEqual(await (await worker.fetch(forged,{})).json(),{login:null,write:false});
});

test('el inicio de sesión indica que falta configurar credenciales', async () => {
  const response = await worker.fetch(new Request('https://portal.example/api/login'),{});
  assert.equal(response.status,503);
});

test('simula GitHub y verifica sesión, creación, edición, comentario, finalización y lectura compartida', async t => {
  const secret = Buffer.alloc(32,1).toString('base64url');
  const env = {SESSION_KEY:secret,GITHUB_CLIENT_ID:'test-id',GITHUB_CLIENT_SECRET:'test-secret'};
  let issue, comments = [];
  t.mock.method(globalThis,'fetch',async (url,options = {}) => {
    const path = new URL(url).pathname;
    if (path === '/login/oauth/access_token') return Response.json({access_token:'test-token',expires_in:300});
    assert.equal(options.headers.Authorization,'Bearer test-token');
    if (path === '/user') return Response.json({login:'responsable'});
    if (path.endsWith('/Black-Mountain-Gestor-de-Actividades')) return Response.json({permissions:{push:true}});
    if (path.endsWith('/assignees')) return Response.json([{login:'responsable'}]);
    const payload = options.body ? JSON.parse(options.body) : {};
    if (path.endsWith('/comments')) {
      if (options.method === 'POST') comments.push(payload);
      return Response.json(options.method === 'POST' ? payload : comments);
    }
    if (path.endsWith('/issues') && options.method === 'GET') return Response.json(issue ? [issue] : []);
    if (options.method === 'POST' || options.method === 'PATCH') {
      issue = {...issue,...payload,number:10,state:payload.state ?? issue?.state ?? 'open',
        assignees:payload.assignees?.map(login => ({login})) ?? issue?.assignees,updated_at:new Date().toISOString()};
      if (payload.state === 'closed') issue.closed_at = issue.updated_at;
    }
    return Response.json(issue);
  });
  const origin = 'https://portal.example';
  async function authorize() {
    const login = await worker.fetch(new Request(origin + '/api/login'),env);
    const state = new URL(login.headers.get('Location')).searchParams.get('state');
    const callback = await worker.fetch(new Request(origin + '/api/callback?code=test&state=' + state,{
      headers:{Cookie:login.headers.get('Set-Cookie').split(';')[0]}
    }),env);
    assert.equal(callback.status,303);
    return callback.headers.getSetCookie().find(line => line.startsWith('__Host-bm_session')).split(';')[0];
  }
  const session = await authorize();
  async function call(path,method = 'GET',data,cookie = session) {
    const result = await worker.fetch(new Request(origin + '/api/' + path,{
      method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(data)
    }),env);
    assert.equal(result.ok,true,await result.clone().text());
    return result.json();
  }
  assert.deepEqual(await call('session'),{login:'responsable',write:true});
  assert.deepEqual(await call('assignees'),[{login:'responsable'}]);
  const data = {title:'Oferta',division:'Research',goal:'Primera venta',objective:'Validar oferta',
    project:'Estrategia comercial',owner:'responsable',priority:'Alta',status:'Pendiente',start:'2026-12-10',
    due:'2026-12-12',criteria:'Oferta aprobada',description:'Primera versión',subtasks:'Preparar documento',
    evidence:'https://example.org/evidencia'};
  const created = await call('tasks','POST',data);
  assert.equal(task(created).due,'2026-12-12');
  assert.equal(task(created).owner,'responsable');
  const edited = await call('tasks/10','PATCH',{...data,title:'Oferta revisada',updated:created.updated_at});
  assert.equal(task(edited).title,'Oferta revisada');
  await call('tasks/10/comments','POST',{body:'Oferta revisada con el equipo'});
  const closed = await call('tasks/10','PATCH',{status:'Terminada',updated:edited.updated_at});
  assert.ok(task(closed).completed);
  const reread = task((await call('tasks','GET',undefined,await authorize()))[0]);
  assert.equal(reread.status,'Terminada');
  assert.equal(reread.evidence,'https://example.org/evidencia');
  assert.equal((await call('tasks/10/comments'))[0].body,'Oferta revisada con el equipo');
});
