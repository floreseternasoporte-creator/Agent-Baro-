// ═══════════════════════════════════════════════════════
// routes/agent.js
// Las acciones que hacen que esto sea un agente de verdad
// y no un generador de texto:
//   POST /api/agent/apply-diff   -> escribe el archivo real
//   POST /api/agent/run          -> corre un comando real
//   POST /api/agent/push         -> commit + push real
// Todas operan sobre session.dir, el clon real en disco.
// ═══════════════════════════════════════════════════════

const express = require('express');
const fs = require('fs');
const path = require('path');
const { getOwnedSession } = require('./sessionStore');
const { loadAuthenticatedMemory, updateAccountMemory } = require('./memoryStore');
const git = require('./gitAgent');
const { runCommand, TASK_PRESETS, ALLOWED_BINARIES } = require('./commandRunner');

const router = express.Router();

// ─────────────────────────────────────────────────────────
// Descarga de archivos generados por el agente (Document
// Studio: .docx/.pptx/.xlsx en workspaces/<sid>/docs/ y
// scripts Python en workspaces/<sid>/scripts/).
//
// Baro v6 (seguridad): ANTES servía CUALQUIER archivo dentro
// del workspace — incluido `.git/config` (que guardaba el
// token de GitHub en claro) y `memory.json`. Ahora solo se
// descargan archivos bajo `docs/` o `scripts/`, y cualquier
// segmento oculto (`.git`, `.env`, perfiles...) se bloquea
// con 403 aunque esté dentro de esas carpetas.
// ─────────────────────────────────────────────────────────
const DOWNLOAD_ALLOWED_ROOTS = new Set(['docs', 'scripts']);

router.get('/files/download', (req, res) => {
  const session = getOwnedSession(req.query.sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesión no encontrada o expirada' });
  const rel = String(req.query.file || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rel || rel.includes('\0')) return res.status(400).json({ error: 'Archivo inválido' });
  const segments = rel.split('/').filter((s) => s && s !== '.');
  if (segments.some((s) => s === '..')) {
    return res.status(403).json({ error: 'Ruta no permitida' });
  }
  if (segments.some((s) => s.startsWith('.'))) {
    return res.status(403).json({ error: 'Ruta no permitida: archivos ocultos bloqueados' });
  }
  if (!DOWNLOAD_ALLOWED_ROOTS.has(segments[0])) {
    return res.status(403).json({ error: 'Solo se pueden descargar archivos de docs/ o scripts/' });
  }
  const base = path.resolve(session.dir);
  const full = path.resolve(base, segments.join(path.sep));
  if (full !== base && !full.startsWith(base + path.sep)) {
    return res.status(403).json({ error: 'Ruta no permitida' });
  }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    return res.status(404).json({ error: 'Archivo no encontrado' });
  }
  res.download(full, path.basename(full));
});

router.post('/agent/apply-diff', async (req, res) => {
  const { sessionId, diff } = req.body || {};
  const session = getOwnedSession(sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  if (!session.repoFullName) return res.status(400).json({ error: 'No hay repositorio conectado en esta sesion' });
  if (!diff) return res.status(400).json({ error: 'Falta el contenido del diff' });

  try {
    const results = await git.applyUnifiedDiff(session.dir, diff);
    const failed = results.filter((r) => !r.applied);

    for (const r of results) {
      session.addLog(
        r.applied
          ? r.alreadyApplied
            ? { type: 'info', title: `Ya aplicado: ${r.path}`, detail: 'El archivo real ya tenia este cambio' }
            : { type: 'ok', title: `Aplicado: ${r.path}`, detail: `${r.bytes} bytes escritos en disco real` }
          : { type: 'err', title: `No aplicado: ${r.path || '(desconocido)'}`, detail: r.reason }
      );
    }

    res.json({ results, allApplied: failed.length === 0 });
  } catch (e) {
    session.addLog({ type: 'err', title: 'Error aplicando diff', detail: e.message });
    res.status(500).json({ error: e.message });
  }
});

router.get('/agent/allowed-commands', (_req, res) => {
  res.json({ allowed: ALLOWED_BINARIES, presets: Object.keys(TASK_PRESETS) });
});

router.post('/agent/run', async (req, res) => {
  const { sessionId, preset, binary, args } = req.body || {};
  const session = getOwnedSession(sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  if (!session.repoFullName) return res.status(400).json({ error: 'No hay repositorio conectado en esta sesion' });

  let cmdBinary = binary;
  let cmdArgs = Array.isArray(args) ? args : [];

  if (preset) {
    const p = TASK_PRESETS[preset];
    if (!p) return res.status(400).json({ error: `Preset desconocido: ${preset}` });
    cmdBinary = p.binary;
    cmdArgs = p.args;
  }

  if (!cmdBinary) return res.status(400).json({ error: 'Falta "binary" o "preset"' });

  session.addLog({ type: 'run', title: `Ejecutando: ${cmdBinary} ${cmdArgs.join(' ')}` });
  const result = await runCommand(cmdBinary, cmdArgs, session.dir);

  session.addLog(
    result.ok
      ? { type: 'ok', title: `${cmdBinary} completado`, detail: `codigo de salida 0` }
      : { type: 'err', title: `${cmdBinary} fallo`, detail: result.error || `codigo de salida ${result.code}` }
  );

  res.json(result);
});

router.post('/agent/push', async (req, res) => {
  const { sessionId, message, branch, githubToken } = req.body || {};
  const session = getOwnedSession(sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  if (!session.repoFullName) return res.status(400).json({ error: 'No hay repositorio conectado en esta sesion' });

  const token = githubToken || session.githubToken || process.env.GITHUB_TOKEN;
  if (!token) {
    return res.status(400).json({ error: 'Se necesita un GitHub Token con permiso "repo" para hacer push. Agregalo en Configuracion.' });
  }

  try {
    // H3: el push sube la rama de tarea de la sesión, nunca main
    // directo (salvo que el usuario pida main explícitamente en
    // `branch`). La rama de tarea ya existe desde el primer diff.
    const effectiveBranch = branch || session.taskBranch || session.branch;
    // El token viaja SOLO en memoria a commitAndPush, que lo usa
    // durante el push y deja el remoto limpio al terminar. Nunca
    // queda el remoto con credencial persistido en .git/config.
    const parsed = git.parseRepoUrl(`https://github.com/${session.repoFullName}`);
    const result = await git.commitAndPush({
      dir: session.dir,
      message: message || `fix: update via Baro ${new Date().toISOString().slice(0, 10)}`,
      branch: effectiveBranch,
      name: process.env.AGENT_GIT_NAME || 'Baro',
      email: process.env.AGENT_GIT_EMAIL || 'baro@users.noreply.github.com',
      token,
      owner: parsed && parsed.owner,
      repo: parsed && parsed.repo,
    });

    session.addLog(
      result.pushed
        ? { type: 'ok', title: `Push exitoso: ${result.files.length} archivo(s)`, detail: result.files.join(', ') }
        : { type: 'info', title: result.reason }
    );

    res.json(result);
  } catch (e) {
    session.addLog({ type: 'err', title: 'Error en push', detail: e.message });
    res.status(500).json({ error: e.message });
  }
});

// ── Pull requests estilo Codex (H3) ──────────────────────
// POST /api/agent/pr { sessionId, title?, body?, githubToken? }
// Abre el PR de la rama de tarea contra su rama base. Sin token
// NO finge haberlo creado: responde 400 con code 'no-token' y el
// motivo honesto (la rama con los cambios ya existe).
router.post('/agent/pr', async (req, res) => {
  const { sessionId, title, body, githubToken } = req.body || {};
  const session = getOwnedSession(sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  if (!session.repoFullName) return res.status(400).json({ error: 'No hay repositorio conectado en esta sesion' });

  const parsed = git.parseRepoUrl(`https://github.com/${session.repoFullName}`);
  if (!parsed) return res.status(400).json({ error: 'Repositorio conectado inválido' });

  let head = session.taskBranch;
  if (!head) {
    try {
      head = await git.getCurrentBranch(session.dir);
    } catch {
      head = null;
    }
  }
  const base = session.baseBranch || session.branch || 'main';
  if (!head || head === base) {
    return res.status(400).json({ error: 'No hay rama de tarea con cambios para abrir el PR. Trabaja primero un turno con diffs y vuelve a intentarlo.' });
  }

  const token = githubToken || session.githubToken || process.env.GITHUB_TOKEN;
  try {
    const pr = await git.createPullRequest({
      owner: parsed.owner,
      repo: parsed.repo,
      head,
      base,
      title: title || `Baro: cambios en ${head}`,
      body: body || `Cambios propuestos por Baro en la rama \`${head}\` (base \`${base}\`).`,
      token,
    });
    if (!pr.ok) {
      const status = pr.code === 'no-token' ? 400 : 502;
      session.addLog({ type: 'err', title: 'No se pudo abrir el PR', detail: pr.error });
      return res.status(status).json({ error: pr.error, code: pr.code, head, base });
    }
    session.addLog({ type: 'ok', title: pr.alreadyExists ? `PR ya existente: #${pr.number}` : `PR abierto: #${pr.number}`, detail: pr.url });
    res.json({ ok: true, alreadyExists: !!pr.alreadyExists, url: pr.url, number: pr.number, title: pr.title, head, base });
  } catch (e) {
    session.addLog({ type: 'err', title: 'Error abriendo el PR', detail: e.message });
    res.status(500).json({ error: e.message });
  }
});

// ── Entorno reproducible por repo (H6) ───────────────────
// POST /api/agent/env-setup { sessionId, force? } -> prepara el
// entorno (setup + healthcheck) y devuelve session.envHealth.
// GET  /api/agent/env-health?sessionId= -> estado actual.
router.post('/agent/env-setup', async (req, res) => {
  const { sessionId, force } = req.body || {};
  const session = getOwnedSession(sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  if (!session.repoFullName) return res.status(400).json({ error: 'No hay repositorio conectado en esta sesion' });
  try {
    const { runEnvSetup } = require('./envSetup');
    const health = await runEnvSetup(session, null, { force: !!force });
    res.json({ ok: true, envHealth: health });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/agent/env-health', (req, res) => {
  const session = getOwnedSession(req.query.sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  res.json({ envHealth: session.envHealth || { status: 'pending' } });
});

router.get('/agent/status', async (req, res) => {
  const session = getOwnedSession(req.query.sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  if (!session.repoFullName) return res.json({ hasChanges: false, files: [] });

  try {
    const simpleGit = require('simple-git')(session.dir);
    const status = await simpleGit.status();
    const changed = [...status.modified, ...status.not_added, ...status.created, ...status.deleted];
    res.json({ hasChanges: changed.length > 0, files: changed });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/agent/log', (req, res) => {
  const session = getOwnedSession(req.query.sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  res.json({ log: session.actionLog });
});

// ═════════════════════════════════════════════════════════
// Endpoints estilo Codex (Baro v6)
//   GET  /api/agent/diff       → diff completo contra HEAD
//   POST /api/agent/checkpoint → guarda un checkpoint (stash)
//   POST /api/agent/undo       → restaura el último checkpoint
//   POST /api/agent/init       → genera AGENTS.md (como /init)
// Contrato fijo para el frontend: ver baro-v6/seguridad-RESUMEN.md
// ═════════════════════════════════════════════════════════
router.get('/agent/diff', async (req, res) => {
  const session = getOwnedSession(req.query.sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  if (!fs.existsSync(path.join(session.dir, '.git'))) {
    return res.json({ files: [], diff: '' });
  }
  try {
    const { files, diff } = await git.gitStatusDiff(session.dir);
    res.json({ files, diff });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/agent/checkpoint', async (req, res) => {
  const { sessionId, label } = req.body || {};
  const session = getOwnedSession(sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  if (!fs.existsSync(path.join(session.dir, '.git'))) {
    return res.status(400).json({ error: 'No hay repositorio conectado en esta sesion' });
  }
  try {
    const checkpoint = await git.createCheckpoint(session.dir, label);
    if (!checkpoint) {
      return res.json({ ok: false, error: 'Sin cambios para guardar en un checkpoint' });
    }
    if (typeof session.addCheckpoint === 'function') session.addCheckpoint(checkpoint);
    else { session.checkpoints = session.checkpoints || []; session.checkpoints.push(checkpoint); }
    session.addLog({ type: 'ok', title: `Checkpoint creado: ${checkpoint.label}`, detail: `ref ${checkpoint.ref}` });
    res.json({ ok: true, checkpoint });
  } catch (e) {
    session.addLog({ type: 'err', title: 'Error creando checkpoint', detail: e.message });
    res.status(500).json({ error: e.message });
  }
});

router.post('/agent/undo', async (req, res) => {
  const { sessionId, checkpointId } = req.body || {};
  const session = getOwnedSession(sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  const checkpoints = session.checkpoints || [];
  if (!checkpoints.length) return res.json({ ok: false, error: 'Sin checkpoints' });
  const target = checkpointId
    ? checkpoints.find((c) => c.id === checkpointId)
    : checkpoints[checkpoints.length - 1];
  if (!target) return res.json({ ok: false, error: 'Checkpoint no encontrado' });
  try {
    const result = await git.restoreCheckpoint(session.dir, target.ref);
    session.addLog({ type: 'ok', title: `Checkpoint restaurado: ${target.label}`, detail: `ref ${target.ref}` });
    res.json({ ok: true, restored: target.id, ref: target.ref, safetyStash: result.safetyStash });
  } catch (e) {
    session.addLog({ type: 'err', title: 'Error restaurando checkpoint', detail: e.message });
    res.status(500).json({ error: e.message });
  }
});

router.post('/agent/init', async (req, res) => {
  const { sessionId } = req.body || {};
  const session = getOwnedSession(sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  const target = path.join(session.dir, 'AGENTS.md');
  if (fs.existsSync(target)) {
    return res.json({ ok: false, exists: true, error: 'Ya existe un AGENTS.md en este repo; no se sobrescribe.' });
  }
  try {
    // agentsMd.js lo mantiene el carril principal de v6; se importa
    // aquí dentro para no tumbar el arranque si aún no estuviera.
    const agentsMd = require('./agentsMd');
    const content = await agentsMd.buildAgentsMdSkeleton(session.dir);
    await fs.promises.mkdir(session.dir, { recursive: true });
    await fs.promises.writeFile(target, content, 'utf8');
    session.addLog({ type: 'ok', title: 'AGENTS.md generado', detail: 'Esqueleto estilo Codex en la raíz del repo' });
    res.json({ ok: true, path: 'AGENTS.md', bytes: Buffer.byteLength(content, 'utf8') });
  } catch (e) {
    session.addLog({ type: 'err', title: 'Error generando AGENTS.md', detail: e.message });
    res.status(500).json({ error: e.message });
  }
});

// ── Memoria a largo plazo ─────────────────────────────────
// GET  /api/agent/memory?sessionId=        -> { memory: [...] }
// POST /api/agent/memory { sessionId, text } -> guarda un dato
// DELETE /api/agent/memory { sessionId, index } -> olvida un dato
// La clave persistente se deriva exclusivamente del UID Firebase verificado.
// La gestión desde Ajustes funciona sin abrir un chat ni un repositorio.
const accountMemoryPath = '/agent/memory/preferences';
router.get(accountMemoryPath, (req, res) => {
  res.set('Cache-Control', 'no-store').json({ memory: loadAuthenticatedMemory(req.auth.uid) });
});

for (const [method, action] of [['post', 'add'], ['patch', 'edit'], ['delete', 'delete']]) {
  router[method](accountMemoryPath, (req, res) => {
    const { previous, text } = req.body || {};
    const clean = typeof text === 'string' ? text.trim() : '';
    res.set('Cache-Control', 'no-store');
    if ((action !== 'delete' && (!clean || clean.length > 500)) ||
        (action !== 'add' && (typeof previous !== 'string' || !previous))) {
      return res.status(400).json({ error: 'Escribe un recuerdo de hasta 500 caracteres.' });
    }
    const result = updateAccountMemory(req.auth.uid, action, previous, clean);
    if (result.status === 'full') return res.status(409).json({ error: 'La memoria está llena. Borra un recuerdo antes de añadir otro.' });
    if (result.status === 'conflict') return res.status(409).json({
      error: 'Ese recuerdo ya existe o cambió. Revisa la lista antes de volver a intentarlo.',
      memory: loadAuthenticatedMemory(req.auth.uid),
    });
    if (result.status !== 'saved') return res.status(503).json({ error: 'No se guardó el cambio. Inténtalo de nuevo.' });
    return res.json({ memory: result.memory });
  });
}

router.get('/agent/memory', (req, res) => {
  const session = getOwnedSession(req.query.sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  res.json({ memory: session.memory, persistent: Boolean(session.ownerUid) });
});

router.post('/agent/memory', (req, res) => {
  const { sessionId, text } = req.body || {};
  const session = getOwnedSession(sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  if (!text || !String(text).trim()) return res.status(400).json({ error: 'Falta "text"' });
  const saved = session.addMemory(text);
  res.json({ saved, memory: session.memory, persistent: Boolean(session.ownerUid) });
});

router.delete('/agent/memory', (req, res) => {
  const { sessionId, index } = req.body || {};
  const session = getOwnedSession(sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  const ok = session.forgetMemory(Number(index));
  if (!ok) return res.status(400).json({ error: 'Índice inválido' });
  res.json({ ok: true, memory: session.memory });
});

// ── Aprobación de acciones sensibles del modo computadora ──
// POST /api/computer/confirm { sessionId, confirmId, approved }
// El agente emite action:'confirm' y se queda esperando; el
// frontend muestra el diálogo y responde aquí.
router.post('/computer/confirm', (req, res) => {
  const { sessionId, confirmId, approved } = req.body || {};
  if (!sessionId || !confirmId) return res.status(400).json({ error: 'Faltan sessionId/confirmId' });
  const session = getOwnedSession(sessionId, req.auth.uid);
  if (!session) return res.status(404).json({ error: 'Sesion no encontrada' });
  const { resolveConfirmation } = require('./computerUse');
  const ok = resolveConfirmation(session.id, String(confirmId), !!approved);
  if (!ok) return res.status(404).json({ error: 'Confirmación no encontrada o expirada' });
  res.json({ ok: true, approved: !!approved });
});

module.exports = router;
