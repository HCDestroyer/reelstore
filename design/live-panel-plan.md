# Panel en vivo de cada animación: plan y propuesta de diseño

Estado: **decisiones aprobadas; fases 1 (servidor) y 2 (panel en la página de control) , 3 (diseño del panel: duraciones y periodos; fútbol y baloncesto, que son los únicos que se quieren por ahora) y 4 (enlace de anotador, atajos) hechas** — ajustes en vivo, reloj con ±tiempo, deshacer, equipos del control y «guardar como predeterminado».  El plan queda completo para fútbol y baloncesto. Lámina: artifact «ReelStore Design» → «Animaciones · panel en vivo».

## El problema (lo que se vio usando el control)

1. Los botones de una animación están dentro de la hoja de su capa (detrás de los tres puntos): hay que abrir la capa para verlos.
2. El **reloj no se puede escribir ni configurar**: solo iniciar, parar y reiniciar; el límite (20, 30, 45 min) lo fija el diseño.
3. **Nombres de equipo, colores, torneo y jornada** solo se cambian en el diseñador del overlay (con sesión), no durante la transmisión.
4. Un marcador de verdad se opera sin pensar: goles enormes, tiempo a la vista, un toque para cada cosa. Hoy son botones iguales a los de cualquier capa.

## La idea

Una animación con controles **abre su propio panel**. El pad de la capa en el control muestra un botón **Panel ▸** bien visible (no escondido en la hoja);
al tocarlo se abre a pantalla completa en el teléfono y como cajón a la derecha en tablet o computadora, con los pads de siempre a la izquierda.
El panel se **genera solo** a partir de lo que la animación ya declara (variables, relojes, controles, parámetros) y cada diseño puede traer su propia disposición.

```
Control (pads)  ──toca «Panel ▸»──▶  Panel de la animación
                                       ├─ Marcador   (goles grandes, nombre, color, deshacer)
                                       ├─ Reloj      (escribir tiempo, 20/30/45/90, sube/baja, ±1 min, añadido)
                                       ├─ Eventos    (gol, tarjetas, cambio, VAR, avisos de jugada)
                                       └─ Ajustes    (equipos, colores, torneo, jornada, logo)
```

## Propuesta de diseño (ver la lámina)

- **Cabecera fija**: nombre del diseño, volver, y el **interruptor de la animación** siempre a la vista, en cualquier pestaña:
  **Mostrar / Ocultar** (la capa entra o sale con su propia animación de entrada y de salida) y, debajo, **Automática: activada / desactivada**
  (si la capa sigue su horario o ciclo, o se queda quieta hasta que alguien la muestre). Un toque, con el estado en verde («En pantalla») o gris («Oculta»).
  Ocultar con un gol en curso no se pierde: el marcador sigue contando y vuelve igual al mostrarla. Ocultar pide confirmación solo si lleva más de 5 min en pantalla (evita un toque accidental en directo).
- **Pestañas** (Marcador · Reloj · Eventos · Ajustes) en el teléfono; en pantalla ancha todo a la vista en columnas.
- **Marcador**: una columna por equipo con escudo, nombre (se toca para cambiarlo), cifra de 52 px, **+1** de 52 px de alto en verde y **−1** pequeño; para baloncesto +1 / +2 / +3.
  Debajo, cinco puntos de color (colores del equipo y una paleta). Tocar la cifra abre un teclado para escribirla. **Deshacer** y la última acción siempre visibles.
- **Reloj**: el tiempo en grande; tocarlo abre un teclado numérico (mm:ss). Una fila de **duraciones** (20, 30, 45, 90 min y «Otro»), el selector **Sube / Baja**, ±1 min, +10 s, **Tiempo añadido +N**,
  y chips de **periodo** (1T, 2T, prórroga, penales) que ponen el reloj en el tiempo de ese periodo. Iniciar y parar es un botón grande.
- **Eventos y avisos**: rejilla de botones (gol, amarilla, roja, cambio, VAR) y avisos de un toque («saque de esquina»…), más un campo para escribir uno.
- **Ajustes**: equipo local y visitante (de la biblioteca o escrito a mano), colores, torneo, jornada, logo. Todo se ve al instante; **Guardar como predeterminado** lo deja también en el diseño del overlay.
- **Pantalla ancha**: pads a la izquierda, panel a la derecha. Atajos: espacio = iniciar/parar reloj, ← y → = gol al local o al visitante.
- Mismo lenguaje visual del control actual (pads, verde de «en pantalla», teclas grandes), sin tablas ni formularios largos.

## Lo que hay que construir

### Servidor
1. **Ajustes en vivo** (`live.uses[<capa>:<zona>].params`): un comando `param { layerId, zoneId, id, value | teamId }` que pisa los ajustes guardados mientras dura la transmisión.
   Se valida como hoy (`parseAnimationParams`: tipo, largo, color) y se manda en las vistas de salida y de control. Sobrevive a reinicios (vive en `live`, que ya se guarda).
2. **Equipos disponibles en el control**: el control no tiene cuenta, así que no ve la biblioteca. El diseñador del overlay elige una lista corta de equipos «disponibles en el control»
   (máx. 20) y solo esos viajan en la vista de control (nombre, corto, colores, escudo). Un equipo elegido así se usa con la misma regla de acceso de hoy.
3. **Reloj completo**: `set` desde un teclado (ms), `config` para cambiar dirección y límite en vivo, `add` (±ms) y periodos con su tiempo (`panel.periods`). Todo con el `cid` de siempre.
4. **Deshacer**: una pila de las últimas 10 acciones por overlay (variable, reloj, ajuste) para revertir la última; no deshace mostrar/ocultar.
5. **Mostrar/ocultar y activar/desactivar desde el panel**: usa los comandos de siempre (`show`, `hide`, `toggle`), así que el reenvío, la protección contra repetidos y el informe de emisión funcionan igual; el panel solo los pone dentro de la cabecera.
6. **Disposición del panel**: `animation.panel` opcional (secciones y campos); si falta, se genera de `params`, `controls`, `vars` y `clocks`. Validado como todo lo demás (nombres, límites).

### Página de control (`control.html/js`)
7. Botón **Panel ▸** en el pad de toda capa con animación; el panel (pestañas, teclado numérico, selector de equipo, paleta) con el mismo reenvío robusto de comandos.
8. Teclas grandes (≥ 52 px), sin teclado del sistema para números, atajos en pantalla ancha, nada que obligue a hacer zoom.

### Diseñador de animaciones
8. Pestaña **Panel**: ordenar secciones, elegir qué campos muestra, escribir las **duraciones** del reloj (20, 30, 45…) y los **periodos**, y la vista previa del panel.
10. Las animaciones de la galería traen su panel hecho (fútbol, baloncesto, tenis/voleibol, penales, tercios con lista de personas).

## Fases

| # | Entrega | Verificación |
|---|---------|--------------|
| 1 | Ajustes en vivo (`param`), reloj completo (set/config/add), deshacer, equipos disponibles en el control | pruebas del servidor con segundo usuario y enlace sin cuenta; el reloj contra una simulación |
| 2 | Panel generado en la página de control (marcador, reloj, eventos, ajustes), teclado, paleta, selector de equipo | e2e en Chromium a 390 px y a pantalla ancha; red mala como hoy |
| 3 | Pestaña **Panel** del diseñador y paneles hechos para la galería | e2e con ratón |
| 4 | Opcional: enlace de **anotador** (solo opera esa animación, no oculta capas) y atajos de teclado | permisos y e2e |

## Decisiones que necesito de ti

1. **¿Los cambios en vivo se quedan?** Propuesta: sí durante la transmisión (y tras un reinicio), y «Guardar como predeterminado» los pasa al diseño. ¿O prefieres que vuelvan al diseño al terminar?
2. **Equipos en el control**: ¿te sirve la lista corta elegida en el diseñador, o quieres poder pegar un nombre cualquiera a mano (también disponible)?
3. **Enlace de anotador** (fase 4): ¿una persona distinta que solo lleva el marcador, sin poder ocultar capas ni tocar el resto?
4. **Tiempos**: ¿qué duraciones y periodos quieres de serie? (propuesta: 20, 30, 45 y 90 min; fútbol 1T/2T/prórroga/penales; baloncesto 4 cuartos de 10 o 12 min).

## Riesgos y límites

- Probado solo en Chromium; el control en las apps de transmisión del teléfono no se ha visto (el panel es la misma página de control).
- Un teclado numérico propio evita el del sistema, pero los campos de texto (nombres) lo abren: ya se cuida la altura con el teclado en el resto del control.
- Cambiar nombres y colores en vivo no puede tocar imágenes de la biblioteca (el control no ve la biblioteca): los escudos salen de los equipos disponibles.
