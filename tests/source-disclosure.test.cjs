'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const source = readFileSync(require.resolve('../script.js'), 'utf8');
const span = (a, b) => source.slice(source.indexOf('function '+a+'('), source.indexOf('function '+b+'('));
const ctx = vm.createContext({ URL });
vm.runInContext(span('esc','unescapeHtml') + '\n' + span('renderSourceList','renderVideoCard') + '\n' + span('scrollToSource','rejectDiff'), ctx);

test('muestra respuesta y fuentes plegadas y no genera enlaces con protocolos inseguros', () => {
  const html = ctx.renderSearchCard('### Resultado de búsqueda web: "ejemplo"\nRespuesta directa: Resumen.\n\n1. **Fuente válida** — https://example.org/articulo\n   Detalle.\n\n2. **No enlazar** — javascript:alert(1)\n   Descartar.');
  assert.match(html, /<p>Resumen\.<\/p>/);
  assert.match(html, /<details class="source-disclosure"><summary>Fuentes \(1\)/);
  assert.match(html, /href="https:\/\/example.org\/articulo"/);
  assert.doesNotMatch(html, /javascript:|No enlazar/);
});

test('los mensajes antiguos mantienen el artículo como fuente sin tarjeta separada', () => {
  const html = ctx.renderWikiCard('### Wikipedia: Un artículo\nTexto del artículo.\n\nFuente: https://es.wikipedia.org/wiki/Un_artículo');
  assert.match(html, /Texto del artículo/);
  assert.match(html, /Fuentes \(1\)/);
  assert.doesNotMatch(html, /Enciclopedia/);
  assert.doesNotMatch(source, /id: '(?:wikipedia|video)'/);
});

test('tocar una cita abre el grupo de fuentes y lleva el foco al enlace', () => {
  const panel = { open: false };
  let focused = false;
  let behavior;
  const target = { closest: () => panel, focus() { focused = true; },
    scrollIntoView(options) { behavior = options.behavior; },
    classList: { add() {}, remove() {} } };
  Object.assign(ctx, { window: { matchMedia: () => ({ matches: true }) }, setTimeout: () => {} });
  ctx.scrollToSource({ closest: () => ({ querySelectorAll: () => [target] }) }, 1);
  assert.equal(panel.open, true);
  assert.equal(focused, true);
  assert.equal(behavior, 'auto');
});
