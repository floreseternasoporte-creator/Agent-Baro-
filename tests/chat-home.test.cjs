'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root=path.resolve(__dirname,'..');
const html=readFileSync(path.join(root,'index.html'),'utf8');
const script=readFileSync(path.join(root,'script.js'),'utf8');

test('el chat abre listo para escribir y conserva las conversaciones', () => {
  const start=script.indexOf('loadSettings();\nrenderQuickCards();\nrestoreChatHistory();');
  assert.ok(start>=0);
  const end=script.indexOf('// NO llamamos initSession()',start);
  assert.ok(end>start);
  const calls=[];
  vm.runInNewContext(script.slice(start,end),{
    loadSettings:()=>calls.push('settings'),renderQuickCards:()=>calls.push('examples'),
    restoreChatHistory:()=>calls.push('history'),syncUserAvatar:()=>{},showScreen:name=>calls.push(name),
  });
  assert.deepEqual(calls,['settings','examples','history','chat']);
  assert.match(html,/showScreen\('chats'\)" aria-label="Conversaciones"/);
});

test('los ejemplos se pueden abrir y el editor muestra controles reales', () => {
  assert.match(html,/<details class="baro-start-examples">\s*<summary>Ver ejemplos/);
  assert.match(html,/id="quick-grid-create"/);
  assert.match(html,/id="quick-grid-investigate"/);
  assert.match(html,/id="quick-grid-code"/);
  assert.match(html,/id="sndbtn"[^>]+aria-label="Enviar mensaje"/);
  assert.doesNotMatch(html,/id="pill-mic"/);
});

test('usar un ejemplo prepara el mensaje sin enviarlo y actualiza el botón', () => {
  const start=script.indexOf('function doQuickPrefill(');
  const end=script.indexOf('function clearChat()',start);
  const actions=[];
  const inp={value:'',focus(){actions.push('focus');},setSelectionRange(a,b){assert.equal(a,b);}};
  const context={S:{busy:false},document:{getElementById:id=>id==='inp'?inp:null},
    showScreen:name=>actions.push(name),autoGrow:()=>actions.push('autosize')};
  vm.createContext(context);
  vm.runInContext(script.slice(start,end),context);
  context.doQuickPrefill('Crear un documento');
  assert.equal(inp.value,'Crear un documento');
  assert.deepEqual(actions,['chat','autosize','focus']);
});
