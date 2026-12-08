# Baro

Agente autónomo de código e investigación de nivel élite: clona repos de verdad, lee y escribe archivos reales, ejecuta comandos reales (`npm`, `python`, `pytest`, etc.), verifica los cambios automáticamente y hace commit + push real a GitHub — todo desde una interfaz móvil con diseño Apple/iMessage cristalino. El chat es solo texto: sin funciones de audio. Piensa y trabaja con arquitectura estilo Astra: auto-revisión de cada cambio antes de aplicarlo, verificación automática con tests reales, memoria duradera de sesión que sobrevive a los resúmenes, herramientas en paralelo y hasta 12 rondas automáticas por turno.

Baro usa Groq, Pollinations u Ollama según lo que esté configurado en el servidor. Ver [Proveedores de chat](#proveedores-de-chat).

Además de código, el agente tiene herramientas generales tipo Perplexity:
- **Investigación profunda** — análisis a fondo estilo Deep Research: 4–6 búsquedas desde ángulos distintos, lectura de fuentes reales e informe estructurado con citas (ver abajo).
- **Búsqueda web en tiempo real** (Tavily) — el chat muestra en vivo qué página está visitando.
- **Fuentes desplegables** — abre los enlaces de una búsqueda sin llenar el chat.
- **Edición y animación de imágenes con IA** — describe el cambio y el agente lo genera, incluyendo lotes de varias fotos.

Ver la sección [Herramientas nuevas](#herramientas-investigación-búsqueda-e-imágenes) para configuración y límites.

## Novedades v6 «Codex»

Baro adopta el flujo de trabajo de los agentes de código modernos (estilo Codex):

- **`AGENTS.md` del repo conectado**: al conectar un repositorio, Baro lee su `AGENTS.md` (y el de los subdirectorios) y lo respeta como instrucciones del proyecto. Desde Tareas → «Crear AGENTS.md» (o `POST /api/agent/init`) genera uno inicial analizando el repo.
- **Plan visible**: cada turno emite su plan paso a paso (evento SSE `plan`) y la app lo muestra como checklist viva sobre el composer: pendiente → en curso → hecho.
- **Verificación visible**: tras aplicar cambios se ejecutan los tests del proyecto (evento `verify`) y el resultado queda como chip permanente en el turno: ✅ superados o ❌ con fallos, con el runner usado.
- **Checkpoint y Deshacer**: antes de tocar el workspace se crea un checkpoint; el botón «Deshacer» (`POST /api/agent/undo`) vuelve a él. «Ver diff» (`GET /api/agent/diff`) muestra archivos cambiados y el diff completo en un modal.
- **Revisión de código**: modo de revisión dedicado que analiza el diff/código sin editar y reporta hallazgos accionables.
- **Modo Auto / Preguntar**: control segmentado en el composer. En «Preguntar» ningún diff se aplica solo: cada bloque queda con su botón Aplicar/Descartar.
- **La evidencia no desaparece**: al terminar un turno, el log de actividad y la vista de computadora quedan colapsados pero consultables, no se borran.
- **Conversación persistente**: el chat se guarda en el navegador y se restaura al volver. Si un repo se reconecta solo, la app pregunta antes de analizarlo (ya no dispara análisis autónomos sin avisar).
- **Diseño Apple / iMessage cristalino**: superficies de cristal (`backdrop-filter: blur(20px) saturate(180%)`), azul sistema `#007AFF`, burbujas estilo iMessage (azul con degradado para ti, gris cristalino para Baro), tipografía del sistema, modo oscuro iOS según `prefers-color-scheme` e iconos SVG propios uniformes (24px, trazo 1.8). El logo ya no depende de ninguna imagen externa.
- **Sin función de audio**: se eliminaron el dictado por voz, la lectura en voz alta (TTS) y el modo conversación por voz. El chat es solo texto; el frontend ya no usa la capacidad `voiceMode`.

## Arquitectura

El backend y el frontend viven en la raíz, sin build ni frameworks; las pruebas se guardan en `tests/`:

```
index.html         → Frontend: markup responsive (tabs móviles y sidebar en escritorio)
script.js           → Frontend: chat, tareas, archivos y llamadas a /api/*
app-shell.js        → Frontend: acción de nueva conversación, JSDoc con @ts-check
style.css           → Frontend: workspace cristalino, azul #007AFF y modo oscuro
AGENTS.md           → Instrucciones de este repo para agentes (Baro lo lee al conectar)
.env.example        → Plantilla de variables de entorno (incluye FIREBASE_PROJECT_ID)

server.js           → Backend: entry point, sirve el frontend + monta la API (esto arranca "npm start")
firebaseTokenVerifier.js → Backend: verifica firma y claims de ID tokens Firebase con certificados públicos
authMiddleware.js   → Backend: autentica API y adjunta el UID verificado a cada solicitud
sessionStore.js      → Backend: sesiones/workspaces en memoria + disco
memoryStore.js       → Backend: memoria persistente separada por UID autenticado
gitAgent.js          → Backend: clonado, lectura/escritura, aplicacion segura de diffs, commit+push
commandRunner.js     → Backend: ejecucion automatica de comandos reales con lista blanca de seguridad
groqClient.js        → Backend: cliente de Groq (streaming SSE) con el prompt del agente Baro
repoRoutes.js        → Backend: conectar repo, listar/leer archivos
chatRoutes.js        → Backend: chat con streaming, enriquecido con archivos reales
agentRoutes.js       → Backend: aplicar diffs, ejecutar comandos, push
toolsClient.js        → Backend: búsqueda web y edición de imágenes
toolsRoutes.js        → Backend: endpoints /api/tools/* en streaming (SSE) para cada herramienta
toolCommands.js        → Backend: detecta "Buscar:", "Investigación profunda:", "Editar imagen:" en las respuestas de la IA
tests/               → Pruebas nativas de Node para interfaz, tokens y aislamiento de sesiones

workspaces/          → Clones reales de repos (uno por sesion, no se versiona — ver .gitignore)
```

El servidor filtra explícitamente qué archivos pueden servirse: `index.html`, `script.js`, `app-shell.js`, `style.css`, `firebase-auth.js` y assets de imagen/fuente. El resto de los `.js` (el código del backend) no se expone vía GET aunque viva en la misma carpeta.

Al conectar un repositorio, el agente crea un perfil estructural leyendo manifiestos, documentación, puntos de entrada y archivos de pruebas. Los diffs seguros se aplican y se verifican automáticamente dentro del workspace; el push a GitHub sigue siendo una acción explícita del usuario.

El frontend nunca habla directo con Groq o GitHub — todo pasa por `/api/*`, que es quien realmente clona, lee, escribe y ejecuta contra un contenedor Linux real (el mismo principio que usan Codex, Claude Code o Copilot Agent, a menor escala).

## Desarrollo local

```bash
npm install
cp .env.example .env   # FIREBASE_PROJECT_ID debe coincidir con firebase-auth.js
npm start
```

Abre `http://localhost:3000`.

## Uso rápido

En escritorio, usa la barra lateral para cambiar entre Chat, Archivos, Tareas y Configuración; en móvil, esas secciones siguen en la navegación inferior. Pulsa **Nueva conversación** para volver al inicio. Un ejemplo de petición para un repositorio conectado:

```text
Analiza la estructura del proyecto, detecta un caso extremo que no esté probado y propón una corrección pequeña. Ejecuta las pruebas relacionadas y explícame los archivos que cambiaste.
```

Las pruebas del shell usan las utilidades incluidas con Node.js y no requieren dependencias adicionales:

```bash
npm test
```

El agente puede ejecutar proyectos JavaScript y Python. En Replit se incluye Python 3.11 para permitir `python`, `python3`, `pytest` y validaciones como `python -m compileall`. Los comandos siguen ejecutándose sin `shell: true`, dentro del workspace aislado y con límites de tiempo y salida.

## Desplegar en Railway

1. Sube este proyecto (el contenido de esta carpeta) a un repositorio de GitHub.
2. En Railway: **New Project → Deploy from GitHub repo**, elige ese repositorio.
3. Railway detecta `package.json` y usa Nixpacks automaticamente (confirmado por `railway.json`: build con `npm install`, arranque con `npm start`).
4. En **Variables**, configura `FIREBASE_PROJECT_ID` con el ID del proyecto que usa Firebase Auth en el frontend. Es obligatorio para verificar usuarios. Para usar el chat, configura al menos un proveedor:
   - `FIREBASE_PROJECT_ID` — ID público del mismo proyecto Firebase declarado en `firebase-auth.js`
   - `GROQ_API_KEY` — tu clave gratuita de [console.groq.com/keys](https://console.groq.com/keys)
   - `GITHUB_TOKEN` — un Personal Access Token con permiso `repo` (Settings → Developer settings → Personal access tokens en GitHub)
   - `AGENT_GIT_NAME` / `AGENT_GIT_EMAIL` — nombre/email que apareceran en los commits que haga el agente
   - `TAVILY_API_KEY` — clave gratuita de [tavily.com](https://tavily.com) para busqueda web en tiempo real
5. Railway asigna la variable `PORT` automaticamente; el servidor ya la lee (`process.env.PORT`), no hay que tocarla.
6. Deploy. El healthcheck vive en `/api/health` y Railway lo usa para saber cuando el servicio esta listo.

Las claves viven **solo** como variables de entorno del servidor: la app no tiene ningún campo para pegar claves en Configuración. GitHub se conecta desde la propia app con OAuth (Device Flow, sin contraseñas), y en Configuración solo se ajusta el comportamiento del agente (multi-agente, modo plan, archivos por turno y modo Auto/Preguntar).

## Proveedores de chat

Configura al menos uno en las variables privadas de tu servidor:

1. **Groq:** `GROQ_API_KEY`. Modelo inicial: `openai/gpt-oss-120b` (ajustable con `GROQ_MODEL`).
2. **Pollinations:** `POLLINATIONS_API_KEY`. Modelo inicial: `openai/gpt-4o-mini` (ajustable con `POLLINATIONS_MODEL`). Este respaldo requiere cuenta y cuota o saldo.
3. **Ollama:** activa `OLLAMA_ENABLED=true` si ya corre en el mismo servidor, o define `OLLAMA_HOST` si corre en otro servicio. No hace falta en Railway si usas un proveedor alojado.

No pongas claves en GitHub ni en el navegador. `GET /api/config` indica si algún proveedor configurado está disponible.

## Lo que Baro toma de Astra (sin pagar Astra)

Investigamos la arquitectura publicada de GPT-6 Astra y la reimplementamos a nivel de harness sobre el stack gratuito:

- **Auto-review**: cada diff pasa por un segundo pase del modelo como revisor senior ANTES de aplicarse. Un rechazo no rompe el turno: el motivo vuelve al loop y el agente corrige.
- **Verificación automática**: tras aplicar cambios, se ejecutan los tests del proyecto (Node, Python, etc. según el repo) y el resultado vuelve al loop para auto-corrección en el mismo turno; la app lo muestra como chip permanente del turno (evento `verify`).
- **Memoria de dos capas**: historial de trabajo + notas duraderas de sesión (`Nota: ...`) donde el agente guarda decisiones, intentos fallidos y evidencia verificada — sobreviven a la compactación del contexto.
- **Herramientas en paralelo**: búsquedas, Wikipedia e imágenes independientes se ejecutan a la vez.
- **Auto-reparación**: los diffs que fallan se regeneran contra el contenido real del archivo, nunca se reenvían igual.

## Herramientas: investigación, búsqueda e imágenes

Estas herramientas funcionan de dos maneras:
1. **Dentro del chat**, la propia IA decide usarlas cuando hacen falta (por ejemplo, si preguntas algo sobre noticias actuales, escribe `Buscar: ...` en su respuesta y el backend ejecuta la busqueda real, mostrando en vivo cada pagina visitada en el log de la conversacion).
2. **Como endpoints directos** en streaming (SSE) bajo `/api/tools/*`, por si el frontend quiere una UI dedicada (por ejemplo un boton "Investigar" o un editor de fotos separado del chat).

Las llamadas directas deben enviar `Authorization: Bearer <ID token Firebase>` y un `sessionId` vigente propiedad de esa cuenta. El UID no se toma de un parámetro del cliente; se deriva del token validado.

### Investigación profunda (estilo Deep Research)
- Para preguntas que merecen análisis en serio, no un dato puntual: el usuario toca la tarjeta **"Investigación profunda"** en la pantalla inicial, o la IA escribe `Investigación profunda: <tema>` en su respuesta.
- El backend lanza **4–6 búsquedas Tavily en paralelo** desde ángulos complementarios (panorama, análisis, datos, actualidad, explicación), **lee las fuentes reales**, deduplica por URL y le pide a la IA que redacte un **informe estructurado con citas [n]** ancladas a las fuentes.
- El chat muestra en vivo el progreso: inicio, cada ángulo, cada fuente leída y la síntesis final. **Nunca inventa fuentes**: si falta `TAVILY_API_KEY`, informa el bloqueo en vez de simular resultados.
- Requiere `TAVILY_API_KEY` (gratis, 1000 búsquedas/mes en tavily.com).

### Busqueda web en tiempo real — Tavily
- Gratis: **1000 busquedas al mes, sin tarjeta de credito**. Se creo especificamente para agentes de IA (a diferencia de Google/Bing, ya devuelve el contenido extraido y limpio de cada pagina, no solo el enlace).
- Consigue tu clave en [tavily.com](https://tavily.com) y ponla en `TAVILY_API_KEY`.
- Endpoint: `POST /api/tools/search` `{ sessionId, query, topic }` → eventos `step` (`search_start`, `search_visit`, `search_done`) y `done` con `{ answer, results }`.

### Edición de imágenes con IA
- Usa Pollinations (modelo `kontext`, **gratis y sin clave**). Sirve para "edita esta foto", "quitale el fondo".
- Soporta lotes: si le pasas una lista de fotos con la misma instruccion, las procesa una por una y reporta el progreso en vivo.
- Endpoint: `POST /api/tools/image-edit` `{ sessionId, imageUrl, instruction }` o `{ sessionId, images: [...], instruction }` para lotes.

## Seguridad

- Toda ruta `/api/*` exige un ID token Firebase en `Authorization: Bearer …`; el servidor verifica su firma RS256 y las claims de proyecto, emisor y vigencia. Solo `/api/health` permanece público. Si configuras `AGENT_API_TOKEN`, también se exige `x-agent-token`: es una capa adicional, no reemplaza la identidad Firebase.
- Las sesiones se vinculan al UID validado en el servidor. Un `uid` o `clientId` enviado en el body no demuestra identidad ni puede cambiar el dueño de una sesión; el acceso a workspaces, archivos, chat, herramientas y memoria comprueba propiedad.
- La memoria nueva se guarda en un espacio separado derivado del UID validado. Los archivos legacy indexados por `clientId` quedan intactos y no se migran ni reasignan automáticamente.
- Ejemplo mínimo para iniciar una sesión desde el frontend autenticado:

  ```js
  const idToken = await window.FB.getIdToken();
  const response = await fetch('/api/session', {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const { sessionId } = await response.json();
  ```

- Los comandos que el agente puede ejecutar estan en una lista blanca explicita (`commandRunner.js`): `npm`, `npx`, `node`, `python`/`python3`, `pip`, `pytest`, `yarn`, `go`, `cargo`, y subcomandos de solo lectura de `git`. Cualquier otro binario se rechaza.
- `Ejecuta:` tambien es un comando directo del usuario (no solo del modelo): escribir `Crear script: x.py :: ...` y en la linea siguiente `Ejecuta: python3 scripts/x.py` crea y corre el script en el mismo turno, en orden y con la salida real — sin depender de que el modelo repita el comando.
- Cada sesion tiene su propia carpeta de workspace; dos personas usando la misma instancia nunca comparten archivos.
- Las sesiones inactivas por mas de 6 horas se limpian solas (memoria y disco).
- El backend nunca ejecuta comandos con `shell: true` ni concatena strings a un shell — todo va como arrays de argumentos a `execFile`, evitando inyeccion de comandos.
