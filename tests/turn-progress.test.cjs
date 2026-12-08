'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','script.js'),'utf8');
const start=source.indexOf('const turnCards = new WeakMap()');
const end=source.indexOf('function mkStream()',start);
assert.ok(start>=0 && end>start);
function makeEl(){
  return {textContent:'',dataset:{},children:[],open:true,append(...nodes){this.children.push(...nodes);},replaceChildren(...nodes){this.children=nodes;}};
}
function harness(){
  const ctx=vm.createContext({document:{createElement:makeEl}});
  vm.runInContext(source.slice(start,end),ctx);
  function message(){
    const map=new Map();
    const card=Object.assign(makeEl(),{querySelector:(match)=>{if(!map.has(match))map.set(match,makeEl());return map.get(match);}});
    const el={querySelector:()=>card};
    ctx.mountTurnCard(el);
    return {el,card,caption:()=>card.querySelector('.turn-progress-caption').textContent,
      checks:()=>card.querySelector('.turn-progress-checks').textContent,
      labels:()=>card.querySelector('.turn-progress-steps').children.map(r=>r.children.map(x=>x.textContent)),
      changes:()=>card.querySelector('.turn-progress-changes').textContent};
  }
  return {ctx,message};
}
test('cada mensaje recibe su propio progreso a partir de eventos',()=>{
  const {ctx,message}=harness(), a=message(), b=message();
  assert.equal(a.caption(),'Preparando respuesta…');
  ctx.updateTurnCard(a.el,'plan',{steps:[{id:'analizar',label:'Leer el proyecto',status:'active'},{id:'actuar',label:'Ejecutar y editar',status:'pending'}]});
  assert.equal(a.caption(),'Leer el proyecto');
  assert.equal(b.caption(),'Preparando respuesta…');
  assert.deepEqual(a.labels(),[['Leer el proyecto','En curso'],['Trabajar en la respuesta','Pendiente']]);
});
test('no marca las pruebas como hechas sin confirmación de verificación',()=>{
  const {ctx,message}=harness(), a=message();
  ctx.updateTurnCard(a.el,'plan',{steps:[{id:'verificar',label:'Verificar con tests',status:'done'}]});
  ctx.updateTurnCard(a.el,'terminal',{status:'done'});
  ctx.finishTurnCard(a.el);
  assert.equal(a.caption(),'Respuesta lista');
  assert.equal(a.card.open,false);
  assert.equal(a.checks(),'No se registraron pruebas en este turno.');
  assert.deepEqual(a.labels(),[['Verificar con tests','Sin comprobar']]);
});
test('muestra fallos reales y conserva lo pendiente en el detalle',()=>{
  const {ctx,message}=harness(), a=message();
  ctx.updateTurnCard(a.el,'plan',{steps:[{id:'verificar',label:'Verificar con tests',status:'done'},{id:'otro',label:'Publicar cambios',status:'pending'}]});
  ctx.updateTurnCard(a.el,'verify',{ok:false});
  ctx.updateTurnCard(a.el,'done',{autoAppliedPaths:['src.js','src.js','page.html']});
  ctx.updateTurnCard(a.el,'terminal',{status:'done'});
  ctx.finishTurnCard(a.el);
  assert.equal(a.card.dataset.state,'attention');
  assert.match(a.caption(),/fallos/);
  assert.equal(a.checks(),'Las pruebas registraron fallos.');
  assert.equal(a.changes(),'Cambios aplicados: 2.');
  assert.deepEqual(a.labels(),[['Verificar con tests','Falló'],['Publicar cambios','Pendiente']]);
});
test('una desconexión y una respuesta detenida no aparecen como éxito',()=>{
  const {ctx,message}=harness(), a=message(), b=message();
  ctx.finishTurnCard(a.el);
  ctx.finishTurnCard(b.el,{name:'AbortError'});
  assert.equal(a.caption(),'Se cortó la conexión');
  assert.equal(b.caption(),'Respuesta detenida');
  assert.equal(a.card.open,false);
});
