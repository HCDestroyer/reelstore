# Overlays: siguiente fase (plan)

**Estado**: 0 (página de prueba y guía), 1 (enlaces de disparo), 2 (informe) y 3 (calendario) hechos, con pruebas. Pendiente real: probar en OBS, Camerafi Live, Prism Live y Switcher Studio con `design/overlays-testing.md`.

Orden acordado: 0 probar en las apps reales · 1 enlaces de disparo · 2 informe de emisión · 3 programación por calendario.

## 0. Probar con las apps reales
Aquí solo hay Chromium, así que no se puede verificar OBS, Camerafi Live, Prism Live ni Switcher Studio. Lo que sí se entrega:
- Página **`/o/assets/check.html`**: se abre como fuente de navegador en cada app y muestra qué soporta ese motor (JavaScript moderno, WebSocket, transparencia, vídeo,
  tamaño real de la fuente, zona horaria) y si alcanza al servidor por HTTP y WebSocket. Se copia el resultado con un toque y se pega aquí.
- **`design/overlays-testing.md`**: lista de comprobación paso a paso por app, en español.

## 1. Enlaces de disparo
- `POST|GET /c/<enlace-de-control>/do/<capa>/<acción>` con acción `show|hide|toggle|next|reset`; `/do/scene/<escena>`; `/do/<capa>/text?text=...`.
  La capa o escena se nombra por su id o por su nombre. Usa la orden con `cid` (reintentos seguros) y los mismos límites.
- GET existe porque Stream Deck y los atajos del teléfono lo usan; la respuesta no se cachea. Aviso en el panel: no pegar estos enlaces en chats (una vista previa podría dispararlos).
- Panel: sección «Disparadores» en Enlaces, una fila con Copiar por capa y escena. Pruebas: enlace equivocado, GET y POST, nombres, texto, límite, segundo usuario.

## 2. Informe de emisión
- El servidor guarda un **historial** (cada orden con el estado resultante y los cambios de salidas conectadas; máx. 5000 entradas por overlay).
- Informe = repetir ese historial con las reglas de `overlay-core`: tiempo real en pantalla por capa y por patrocinador, **solo mientras hay una salida conectada**.
- `GET /api/admin/overlays/<id>/report?from=&to=` (JSON y CSV). Panel: pestaña «Informe» con rango y descarga. Límite honesto: usa la definición actual de la capa.

## 3. Programación por calendario
- Por capa: `schedule { from?, to?, days[]?, daily { start, end }? , utcOffsetMin }` (fechas, días de la semana y franja diaria). Fuera de ella la capa no se ve, sea cual sea su modo.
- Va en `overlay-core` (lo comparten servidor y páginas): `layerView`, `nextChange` y `timeline` respetan la franja y el contador «Próxima en» la tiene en cuenta.
  Pruebas contra un oráculo ingenuo, como el resto del núcleo. Límite: el desfase horario es fijo (no sigue el cambio de hora de verano).
- Panel: editor de horario en la capa; control: chip «Fuera de horario hasta 20:00».
