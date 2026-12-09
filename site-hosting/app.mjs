import { repo, states, priorities, fields, sections, commercial, task, sortTasks, today, dateOffset } from './model.mjs';
const $ = (selector, root = document) => root.querySelector(selector);
const nav = $('nav'), view = $('#view'), dialog = $('dialog'), panel = $('#panel'), notice = $('#notice');
const pages = ['Inicio','Mis tareas','Todas las tareas','Metas y objetivos','Proyectos','Calendario','Hoja de ruta','Configuración'];
let issues = [], session = null, page = pages[0], kanban = false, month = today().slice(0, 7), group = 'project';
let filters = {}, order = 'priority', detail = null, panelRevision = 0;
const api = './api/';
const github = 'https://api.github.com/repos/' + repo + '/';
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const e = escape;
const opts = (items, current) => items.map(item => '<option' + (item === current ? ' selected' : '') + '>' + e(item) + '</option>').join('');
const button = (title, attrs = '') => '<button type="button" ' + attrs + '>' + e(title) + '</button>';
const badge = status => '<span class="badge" data-state="' + e(status) + '">' + e(status) + '</span>';
const format = value => value ? (value.length === 10 ? value.split('-').reverse().join('/') : new Intl.DateTimeFormat('es-EC',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Guayaquil'}).format(new Date(value))) : '—';
const taskButton = t => button(t.title, 'class="link" data-task="' + t.number + '"');
const all = () => commercial(issues).sort(sortTasks);
const safeLink = value => { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; } catch { return ''; } };
const errorText = error => error instanceof Error ? error.message : String(error);

async function get(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.message ?? ('La solicitud falló (' + response.status + ').'));
  }
  return response.json();
}
async function publicPages(path) {
  let result = [];
  for (let index = 1; ; index++) {
    const separator = path.includes('?') ? '&' : '?';
    const items = await get(github + path + separator + 'per_page=100&page=' + index);
    result = result.concat(items);
    if (items.length < 100) return result;
  }
}
function apiWrite(path, method, body) {
  return get(api + path, {method, headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
}
function replaceIssue(issue) {
  issues = [...issues.filter(item => item.number !== issue.number), issue];
}
function showNotice(text) { notice.textContent = text; }
async function load() {
  showNotice('Cargando tareas…');
  try {
    session = await get(api + 'session');
    if (session?.write) await apiWrite('join','POST',{}).catch(() => {});
    const loaded = session ? await get(api + 'tasks') : await publicPages('issues?state=all');
    issues = loaded;
    showNotice('');
  } catch (error) { showNotice(errorText(error)); }
  $('#identity').textContent = session?.login ? '@' + session.login : 'Consulta';
  $('#new').disabled = !session?.write;
  render();
}
function table(items) {
  const columns = ['Tarea','Responsable','Estado','Prioridad','Fecha límite','Proyecto','Objetivo'];
  return items.length ? '<div class="scroll"><table><thead><tr>' + columns.map(name => '<th scope="col">' + name + '</th>').join('') + '</tr></thead><tbody>'
    + items.map(t => '<tr><td>' + taskButton(t) + '</td><td>' + e(t.owner || '—') + '</td><td>' + badge(t.status) + '</td><td>' + e(t.priority) + '</td><td>' + format(t.due) + '</td><td>' + e(t.project) + '</td><td>' + e(t.objective) + '</td></tr>').join('') + '</tbody></table></div>' : '<p class="box">No hay tareas para esta vista.</p>';
}
function home(items) {
  const active = items.filter(t => t.status !== 'Terminada'), now = today();
  const stats = [['Total',items.length],...states.map(s => [s,items.filter(t => t.status === s).length]),
    ['Próximas a vencer',active.filter(t => t.due >= now && t.due <= dateOffset(now,7)).length],
    ['Cumplimiento', (items.length ? Math.round((items.length-active.length)/items.length*100) : 0) + '%']];
  return '<div class="metrics">' + stats.map(([label,value]) => '<div class="metric"><strong>' + value + '</strong><small>' + label + '</small></div>').join('') + '</div><h2>Actividades por atender</h2>' + table(active);
}
function planning(items) {
  const keys = {status: 'Estado',owner:'Responsable',priority:'Prioridad',project:'Proyecto'};
  const list = items.filter(t => Object.keys(keys).every(key => !filters[key] || t[key] === filters[key])
    && (!filters.due || t.due && t.due <= filters.due)
    && [t.title,t.description,t.objective,t.project].join(' ').toLowerCase().includes((filters.query ?? '').toLowerCase()));
  if (order === 'due') list.sort((a,b) => (a.due || '9999').localeCompare(b.due || '9999') || sortTasks(a,b));
  if (order === 'name') list.sort((a,b) => a.title.localeCompare(b.title,'es'));
  return '<div class="controls">' + button('Lista','data-layout="list" aria-pressed="' + !kanban + '"') + button('Kanban','data-layout="board" aria-pressed="' + kanban + '"') + '</div><form id="filters" class="controls">'
    + '<input name="query" aria-label="Buscar tareas" placeholder="Buscar tareas" value="' + e(filters.query) + '">'
    + Object.entries(keys).map(([key,label]) => '<select name="' + key + '" aria-label="' + label + '"><option value="">' + label + '</option>' + opts([...new Set(items.map(t => t[key]).filter(Boolean))],filters[key]) + '</select>').join('')
    + '<label>Vence hasta <input name="due" type="date" value="' + e(filters.due) + '"></label><select name="sort" aria-label="Orden">' + Object.entries({priority:'Por prioridad',due:'Por vencimiento',name:'Por nombre'}).map(([key,name]) => '<option value="' + key + '"' + (key === order ? ' selected' : '') + '>' + name + '</option>').join('') + '</select><button>Aplicar</button>' + button('Limpiar','data-reset') + '</form>'
    + (kanban ? board(list) : table(list));
}
function board(items) {
  return '<div class="board">' + states.map(status => '<section class="column" data-drop="' + status + '"><h2>' + status + ' · ' + items.filter(t => t.status === status).length + '</h2>'
    + items.filter(t => t.status === status).map(t => '<button class="card" data-task="' + t.number + '" draggable="' + Boolean(session?.write) + '"><strong>' + e(t.title) + '</strong><small>' + e([t.priority,t.owner,format(t.due)].join(' · ')) + '</small></button>').join('') + '</section>').join('') + '</div>';
}
function calendar(items) {
  const first = month + '-01', date = new Date(first + 'T00:00:00Z');
  const start = dateOffset(first,-((date.getUTCDay()+6)%7));
  const monthLabel = new Intl.DateTimeFormat('es',{month:'long',year:'numeric',timeZone:'UTC'}).format(date);
  const cells = Array.from({length:42},(_,index) => dateOffset(start,index));
  return '<div class="controls">' + button('Anterior','data-month="-1"') + '<h2>' + monthLabel + '</h2>' + button('Siguiente','data-month="1"') + '</div><div class="scroll"><div class="calendar">'
    + ['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'].map(day => '<div class="weekday">' + day + '</div>').join('')
    + cells.map(day => '<div class="day"><small>' + format(day).slice(0,5) + '</small>' + items.filter(t => t.start === day || t.due === day).map(t => button((t.start === day ? 'Inicio' : 'Vence') + (t.start === day && t.due === day ? ' y vence' : '') + ' · ' + t.title,'data-task="' + t.number + '"')).join('') + '</div>').join('') + '</div></div>';
}
const groups = (items,key) => Map.groupBy(items,t => t[key] || 'Sin definir');
function roadmap(items) {
  const scheduled = items.filter(t => t.start || t.due);
  const dates = scheduled.flatMap(t => [t.start,t.due]).filter(Boolean).sort();
  const days = (a,b) => (Date.parse(b)-Date.parse(a))/86400000;
  const total = dates.length ? days(dates[0],dates.at(-1))+1 : 1;
  return '<div class="controls"><label>Agrupar por <select id="group"><option value="project">Proyecto</option><option value="objective"' + (group === 'objective' ? ' selected' : '') + '>Objetivo</option></select></label></div>'
    + (dates.length ? '<div class="scroll"><table class="timeline"><thead><tr><th>Actividad</th><th>' + format(dates[0]) + ' → ' + format(dates.at(-1)) + '</th><th>Duración</th></tr></thead><tbody>'
    + [...groups(scheduled,group)].map(([name,entries]) => {
      const starts = entries.map(t => t.start || t.due).sort(), ends = entries.map(t => t.due || t.start).sort();
      return '<tr class="group"><th colspan="2">' + e(name) + '</th><td>' + (days(starts[0],ends.at(-1))+1) + ' días</td></tr>'
        + entries.map(t => {
          const start = t.start || t.due, end = t.due || t.start, duration = Math.max(1,days(start,end)+1);
          return '<tr><td>' + taskButton(t) + '</td><td><div class="track"><button class="bar" data-task="' + t.number + '" style="left:' + days(dates[0],start)/total*100 + '%;width:' + duration/total*100 + '%" title="' + format(start) + ' → ' + format(end) + '"> ' + format(start).slice(0,5) + '</button></div></td><td>' + duration + ' d</td></tr>';
        }).join('');
    }).join('') + '</tbody></table></div>' : '') + (items.some(t => !t.start && !t.due) ? '<h2 class="section">Sin fechas</h2>' + table(items.filter(t => !t.start && !t.due)) : '');
}
function goals(items) {
  return [...groups(items,'goal')].map(([goal,entries]) => '<section class="box goal"><h2>' + e(goal) + '</h2><ul>'
    + [...groups(entries,'objective')].map(([objective,tasks]) => '<li>' + e(objective) + ' · ' + tasks.filter(t => t.status === 'Terminada').length + '/' + tasks.length + ' terminadas<ul>'
      + [...groups(tasks,'project')].map(([name,projectTasks]) => '<li>' + e(name) + ' · ' + projectTasks.length + ' tareas</li>').join('') + '</ul></li>').join('') + '</ul></section>').join('') || '<p>Sin metas registradas.</p>';
}
function settings() {
  return '<section class="box"><h2>Apariencia</h2>' + button('Cambiar tema','data-theme') + '</section><section class="box section"><h2>Cuenta</h2>'
    + (session?.login ? '<p>@' + e(session.login) + ' · ' + (session.write ? 'Edición' : 'Consulta') + '</p>' + '<p>Sesión activa de ChatGPT.</p>' : session ? '<a href="./api/login">Iniciar sesión con GitHub</a>' : '<p>Modo de consulta. El inicio de sesión requiere el servicio de autenticación del portal.</p>')
    + '</section>';
}
function render() {
  nav.innerHTML = pages.map((name,index) => button(name,'data-nav="' + index + '"' + (name === page ? ' aria-current="page"' : ''))).join('');
  const items = all(), own = items.filter(t => t.issue.assignees?.some(a => a.login === session?.login));
  const views = [() => home(items),() => session?.login ? planning(own) : '<p>Inicia sesión desde Configuración para ver tus tareas.</p>',
    () => planning(items),() => goals(items),() => [...groups(items,'project')].map(([name,entries]) => '<section class="goal"><h2>' + e(name) + '</h2>' + table(entries) + '</section>').join(''),
    () => calendar(items),() => roadmap(items),settings];
  view.innerHTML = '<h1>' + page + '</h1>' + views[pages.indexOf(page)]();
}
function openPanel(title, html) {
  panel.innerHTML = '<div class="panel-head"><h2 id="panel-title">' + e(title) + '</h2>' + button('Cerrar','data-close') + '</div><div id="panel-error" role="status" class="error"></div>' + html;
  if (!dialog.open) dialog.showModal();
}
const textField = (key,label,value,attrs = '') => '<label>' + label + '<input name="' + key + '" value="' + e(value) + '" ' + attrs + '></label>';
const area = (key,label,value,attrs = '') => '<label class="wide">' + label + '<textarea name="' + key + '" rows="3" ' + attrs + '>' + e(value) + '</textarea></label>';
const select = (key,label,items,value) => '<label>' + label + '<select name="' + key + '">' + opts(items,value) + '</select></label>';
async function form(t) {
  if (!session?.write) return;
  const revision = ++panelRevision;
  openPanel(t ? 'Editar tarea' : 'Nueva tarea', '<p>Cargando responsables…</p>');
  try {
    const owners = (await get(api + 'assignees')).map(a => a.login);
    if (revision !== panelRevision) return;
    openPanel(t ? 'Editar tarea' : 'Nueva tarea', '<form id="task-form" class="form">'
      + textField('title','Nombre de la tarea',t?.title,'required maxlength="200"')
      + select('division','División empresarial',['Research'],t?.division)
      + area('description','Descripción detallada',t?.description)
      + ['goal','objective','project'].map(key => textField(key,fields[key],t?.[key],'required maxlength="200"')).join('')
      + select('owner','Responsable',[...new Set(['',...owners,t?.owner].filter(a => a !== undefined))],t?.owner ?? '')
      + select('priority','Prioridad',priorities,t?.priority ?? 'Media') + select('status','Estado',states,t?.status ?? 'Pendiente')
      + textField('start','Fecha de inicio',t?.start,'type="date"') + textField('due','Fecha límite',t?.due,'type="date"')
      + area('criteria','Criterios de finalización',t?.criteria,'required') + area('subtasks','Subtareas (una por línea)',t?.subtasks)
      + area('evidence','Evidencias (enlaces HTTPS, uno por línea)',t?.evidence)
      + '<p class="wide muted">Las tareas y comentarios se comparten con quienes tienen acceso al portal.</p><div class="wide"><button class="primary">Guardar tarea</button></div></form>');
    $('#task-form').onsubmit = event => submitTask(event,t);
  } catch (error) { if (revision === panelRevision) $('#panel-error').textContent = errorText(error); }
}
async function submitTask(event,t) {
  event.preventDefault();
  const submit = event.submitter, data = Object.fromEntries(new FormData(event.target));
  submit.disabled = true;
  try {
    if (data.start && data.due && data.start > data.due) throw new Error('El vencimiento debe ser igual o posterior al inicio.');
    if (data.evidence.split('\n').some(line => line.trim() && !safeLink(line.trim()))) throw new Error('Cada evidencia debe ser un enlace HTTPS válido.');
    const issue = await apiWrite(t ? 'tasks/' + t.number : 'tasks',t ? 'PATCH' : 'POST',{...data, updated: t?.issue.updated_at});
    replaceIssue(issue); render(); await openTask(issue.number);
  } catch (error) { $('#panel-error').textContent = errorText(error); }
  finally { submit.disabled = false; }
}
async function openTask(number) {
  const t = all().find(item => item.number === number);
  if (!t) return;
  detail = t;
  const revision = ++panelRevision;
  const evidence = t.evidence.split('\n').filter(Boolean).map(line => {
    const url = safeLink(line.trim());
    return url ? '<div><a href="' + e(url) + '" target="_blank" rel="noopener noreferrer">' + e(line) + '</a></div>' : '<div>' + e(line) + '</div>';
  }).join('');
  openPanel(t.title, '<small>Actividad #' + number + '</small>' + (session?.write ? '<div class="controls">' + button('Editar','data-edit') + '<label>Estado <select id="state">' + opts(states,t.status) + '</select></label></div>' : '')
    + '<div class="details">' + [...Object.entries(fields).map(([key,label]) => [label,key === 'start' || key === 'due' ? format(t[key]) : t[key]]),['Responsable',t.owner],['Finalización',format(t.completed)]].map(([label,value]) => '<div><small>' + label + '</small>' + e(value || '—') + '</div>').join('') + '</div>'
    + Object.keys(sections).filter(key => t[key]).map(key => '<section class="section"><h2>' + sections[key] + '</h2><div class="body-text">' + (key === 'evidence' ? evidence : e(t[key])) + '</div></section>').join('')
    + '<section class="section"><h2>Comentarios</h2><div id="comments">Cargando…</div>'
    + (session?.write ? '<form id="comment-form" class="form">' + area('body','Nuevo comentario','','required') + '<div class="wide"><button>Publicar comentario</button></div></form>' : '')
    + '</section><section class="section"><h2>Historial</h2><div id="history">Cargando…</div><p><a href="' + e(t.issue.html_url || '#') + '" target="_blank" rel="noopener noreferrer">Consultar referencia de origen</a></p></section>');
  if ($('#state')) $('#state').onchange = event => changeState(t,event.target.value,event.target);
  if ($('#comment-form')) $('#comment-form').onsubmit = async event => {
    event.preventDefault();
    const submit = event.submitter;
    submit.disabled = true;
    try {
      await apiWrite('tasks/' + number + '/comments','POST',{body:new FormData(event.target).get('body')});
      await openTask(number);
    } catch (error) { $('#panel-error').textContent = errorText(error); }
    finally { submit.disabled = false; }
  };
  const paths = {comments:'comments', history:'timeline'};
  const eventLabels = {edited:'Editó la tarea',status_changed:'Cambió el estado',closed:'Cerró la tarea',reopened:'Reabrió la tarea',assigned:'Asignó responsable',unassigned:'Retiró responsable',renamed:'Cambió el título',labeled:'Añadió una etiqueta',unlabeled:'Retiró una etiqueta'};
  await Promise.all(Object.entries(paths).map(async ([id,path]) => {
    try {
      const pathName = 'issues/' + number + '/' + path;
      const entries = session ? await get(api + 'tasks/' + number + '/' + path) : await publicPages(pathName);
      if (revision !== panelRevision) return;
      const lines = id === 'comments' ? entries.map(item => [item.user?.login,item.created_at,item.body]) : entries.filter(item => eventLabels[item.event]).map(item => [item.actor?.login,item.created_at,item.event === 'status_changed' ? item.from + ' → ' + item.to : eventLabels[item.event]]);
      if (id === 'history') lines.unshift([t.issue.user?.login,t.issue.created_at,'Creó la tarea']);
      $('#' + id).innerHTML = lines.map(([user,date,entry]) => '<div class="entry"><small>' + e(user ?? 'GitHub') + ' · ' + format(date) + '</small>' + e(entry) + '</div>').join('') || '<p class="muted">Sin registros.</p>';
    } catch (error) { if (revision === panelRevision) $('#' + id).textContent = errorText(error); }
  }));
}
async function changeState(t,status,control) {
  if (!session?.write || t.status === status) return;
  if (control) control.disabled = true;
  try {
    const issue = await apiWrite('tasks/' + t.number,'PATCH',{status,updated:t.issue.updated_at});
    replaceIssue(issue); render();
    if (dialog.open && detail?.number === t.number) await openTask(t.number);
    showNotice(issue.portal_warning ?? 'Estado actualizado.');
  } catch (error) {
    if (control) control.value = t.status;
    (dialog.open ? $('#panel-error') : notice).textContent = errorText(error);
  } finally { if (control) control.disabled = false; }
}
document.addEventListener('click',event => {
  const target = event.target.closest('button');
  if (!target) return;
  const d = target.dataset;
  if ('nav' in d) { page = pages[d.nav]; filters = {}; nav.classList.remove('open'); $('#menu').setAttribute('aria-expanded','false'); render(); }
  if ('layout' in d) { kanban = d.layout === 'board'; render(); }
  if ('reset' in d) { filters = {}; order = 'priority'; render(); }
  if ('task' in d) openTask(Number(d.task));
  if ('close' in d) dialog.close();
  if ('edit' in d) form(detail);
  if ('month' in d) { const value = new Date(month + '-01T00:00:00Z'); value.setUTCMonth(value.getUTCMonth()+Number(d.month)); month = value.toISOString().slice(0,7); render(); }
  if ('theme' in d) setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  if ('logout' in d) apiWrite('logout','POST',{}).then(load).catch(error => showNotice(errorText(error)));
});
dialog.addEventListener('close',() => { panelRevision++; detail = null; });
$('#new').onclick = () => { detail = null; form(); };
$('#menu').onclick = () => $('#menu').setAttribute('aria-expanded',String(nav.classList.toggle('open')));
document.addEventListener('submit',event => {
  if (event.target.id !== 'filters') return;
  event.preventDefault(); filters = Object.fromEntries(new FormData(event.target)); order = filters.sort; render();
});
document.addEventListener('change',event => { if (event.target.id === 'group') { group = event.target.value; render(); } });
let draggedNumber;
view.addEventListener('dragstart',event => {
  if (!session?.write || !event.target.matches('.card')) return;
  draggedNumber = Number(event.target.dataset.task); event.dataTransfer.setData('text/plain',String(draggedNumber)); event.dataTransfer.effectAllowed = 'move';
});
view.addEventListener('dragover',event => {
  const column = event.target.closest('[data-drop]');
  if (column && draggedNumber) { event.preventDefault(); column.classList.add('over'); }
});
view.addEventListener('dragleave',event => {
  const column = event.target.closest('[data-drop]');
  if (column && !column.contains(event.relatedTarget)) column.classList.remove('over');
});
view.addEventListener('dragend',() => { draggedNumber = null; view.querySelectorAll('.over').forEach(column => column.classList.remove('over')); });
view.addEventListener('drop',event => {
  const column = event.target.closest('[data-drop]');
  if (!column || !draggedNumber) return;
  event.preventDefault(); column.classList.remove('over');
  const t = all().find(item => item.number === draggedNumber);
  draggedNumber = null;
  if (t) changeState(t,column.dataset.drop);
});
function setTheme(theme) { document.documentElement.dataset.theme = theme; localStorage.setItem('bm-theme',theme); }
setTheme(localStorage.getItem('bm-theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
load();
