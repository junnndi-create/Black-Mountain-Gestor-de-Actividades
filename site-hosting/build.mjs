import {readFileSync as read, writeFileSync as write, mkdirSync} from 'node:fs';
const names = ['index.html','logo.webp','app.mjs','styles.css','model.mjs'];
const assets = Object.fromEntries(names.map(name=>[name,read(name === 'app.mjs' ? 'site-hosting/app.mjs' : 'docs/portal/'+name,name.endsWith('.webp')?'base64':'utf8')]));
const model = assets['model.mjs'].replace(/^export /gm,'');
mkdirSync('dist/.openai',{recursive:true});
mkdirSync('dist/server',{recursive:true});
write('dist/.openai/hosting.json',read('site-hosting/hosting.json'));
write('dist/server/index.js',model+'\nconst assets = '+JSON.stringify(assets)+';\nconst initial = '+read('site-hosting/initial.json','utf8')+';\n'+read('site-hosting/server.mjs','utf8'));
