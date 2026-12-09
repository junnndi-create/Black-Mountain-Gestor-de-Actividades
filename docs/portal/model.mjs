export const repo = 'junnndi-create/Black-Mountain-Gestor-de-Actividades';
export const states = ['Pendiente', 'En proceso', 'Bloqueada', 'Terminada'];
export const priorities = ['Crítica', 'Alta', 'Media', 'Baja'];
export const fields = {
  division: 'División', goal: 'Meta', objective: 'Objetivo', project: 'Proyecto',
  status: 'Estado', priority: 'Prioridad', start: 'Fecha de inicio', due: 'Fecha límite',
};
export const sections = {
  description: 'Descripción', criteria: 'Criterios de finalización',
  subtasks: 'Subtareas', evidence: 'Evidencias',
};
const metadata = /^\*\*(División|Meta|Objetivo|Proyecto|Estado(?: inicial)?|Prioridad|Fecha de inicio|Fecha límite):\*\*[ \t]*(.*)$/gm;
export function task(issue) {
  const body = (issue.body ?? '').replaceAll('\r\n', '\n');
  const values = Object.fromEntries([...body.matchAll(metadata)].map(([, key, value]) => [key, value.trim()]));
  const result = Object.fromEntries(Object.entries(fields).map(([key, name]) => [key, values[name] ?? '']));
  const parts = [...body.matchAll(/^## ([^\n]+)\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)];
  for (const [key, name] of Object.entries(sections)) {
    result[key] = parts.find(([, title]) => title === name)?.[2].trim() ?? '';
  }
  result.description ||= body.split(/^## /m)[0].replace(metadata, '').trim();
  result.status = issue.state === 'closed' && issue.state_reason !== 'not_planned'
    ? 'Terminada' : (states.slice(0, 3).includes(values.Estado ?? values['Estado inicial'])
      ? values.Estado ?? values['Estado inicial'] : 'Pendiente');
  result.priority = priorities.includes(result.priority) ? result.priority : 'Media';
  return {
    ...result, issue, number: issue.number, title: issue.title.replace(/^\[Research\]\s*/, ''),
    owner: issue.assignees?.[0]?.login ?? '', completed: result.status === 'Terminada' ? issue.closed_at : null,
  };
}
export function renderBody(values, previous = '') {
  const body = previous.replaceAll('\r\n', '\n');
  const prefix = Object.entries(fields).map(([key, name]) => '**' + name + ':** ' + (values[key] || '')).join('\n');
  const headings = Object.values(sections);
  const extra = body.split(/(?=^## )/m).filter(part => part.startsWith('## ') && !headings.includes(part.slice(3).split('\n')[0].trim()));
  const content = Object.entries(sections).filter(([key]) => values[key]).map(([key, name]) => '## ' + name + '\n' + values[key]);
  return [prefix, ...content, ...extra].join('\n\n');
}
export function commercial(issues) {
  return issues.filter(issue => issue.number !== 9 && !issue.pull_request).map(task);
}
export function sortTasks(a, b) {
  return priorities.indexOf(a.priority) - priorities.indexOf(b.priority)
    || (a.due || '9999').localeCompare(b.due || '9999') || a.number - b.number;
}
export function dateOffset(date, days) {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
export function today() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Guayaquil' }).format(new Date());
}
