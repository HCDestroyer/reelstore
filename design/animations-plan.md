# Animaciones, galería y marcadores: plan y diseño

Estado: **construido en `claude/overlays`** (motor, variables y reloj, biblioteca con permisos, galería de ~60 diseños, panel Animaciones, Equipos, editor con
movimientos ya hechos, botones en el control, modo ligero). Pendiente: línea de tiempo con puntos clave arrastrables, los marcadores que faltan (dígitos que giran, barra de tiempo,
posesión con aviso: necesitan un ancho ligado a una variable y poder escribir un texto desde el control), importar Lottie y datos externos (fase 6). Probado solo en Chromium; **no verificado en OBS, Camerafi, PRISM ni Switcher**. Las láminas están en el artifact «ReelStore Design» (Animaciones · …).
Se construye sobre el motor de overlays que ya existe (capas, zonas, elementos, horarios, control en vivo) sin reemplazarlo.

## Idea central

Una animación **no se crea dentro del overlay**: vive en su propio apartado del panel, **Animaciones**, como las fotos y los videos viven en la
Biblioteca. Desde el overlay se **elige** (una pestaña nueva *Animaciones* en el selector de contenido, con vista previa) y se usa en una zona,
con ajustes propios de ese uso (textos, colores, equipos). La misma animación sirve en muchos overlays.

```
Animaciones (galería + mis animaciones) ──elegir──▶ zona de una capa del overlay ──▶ control en vivo (botones del widget)
         ▲                                                   │
   plantillas (paquetes)                           variables del overlay (marcador, reloj…)
```

## Piezas

1. **Motor de animación** (`overlay-core.cjs`, ES2015, probado contra un modelo ingenuo como `timeline`): una animación tiene *pistas*
   (propiedad, puntos clave con tiempo y curva) sobre sus elementos; disparadores: al entrar, al salir, en bucle, por evento (`gol`).
   Solo `transform` y `opacity` (y color/texto), nada que obligue a repintar el lienzo.
2. **Variables en vivo** por uso de la animación en un overlay (`local.goles`, `reloj`, `periodo`): el texto las enlaza (`{{local.goles}}`),
   las animaciones las observan (cuando sube `local.goles`, juega *gol*). El **reloj lo lleva el servidor** (época), no cada página, igual que las capas.
3. **Plantilla** = paquete (JSON, importable y exportable): diseño + *parámetros* (colores, textos, logos, equipos) + *controles* (los botones que
   aparecen en el control en vivo: +1, iniciar reloj, «Gol») + peso (`ligera` | `media` | `pesada`).
4. **Equipos**: biblioteca como Patrocinadores (nombre, logo, colores, jugadores con número, nombre, posición y foto) para marcadores y alineaciones.

## Apartados nuevos del panel

- **Animaciones** (menú Contenido): *Galería* (plantillas, vista previa animada en bucle, categorías, buscador, peso) y *Mis animaciones*
  (las que creaste o personalizaste; compartibles por grupos como los archivos). «Usar» pide los parámetros y la añade a un overlay.
- **Editor de animación** (una página, con vista previa real como el diseñador de overlays): lienzo, árbol de elementos, línea de tiempo con
  puntos clave, propiedades en pestañas *Estilo · Animación · Datos*, presets de un clic (entrar, salir, énfasis, rebote, máquina de escribir, cuenta ascendente).
- **Equipos** (menú Contenido).
- **En el overlay**: selector de contenido con pestaña *Animaciones*; «Ajustes de este uso»; la capa muestra en el control los botones del widget.
- **Control en vivo**: bloque por widget (marcador con +1/−1 grandes, reloj, botones de evento, cambio de alineación) con el estilo del control actual.

## Galería de marcadores (mínimo 12; el diseño trae 26)

Una galería propia de **formas y animaciones de marcador**, elegible desde el overlay y todo configurable (lámina «Animaciones · galería de marcadores»):
barra clásica, esquina compacta, barra inferior ancha, columna lateral (vertical), píldora central, dos filas tipo TV, línea mínima, neón, dígitos que giran,
escudos grandes, baloncesto completo (cuarto, reloj, faltas, tiempos muertos), sets y juegos (tenis y voleibol), con barra de tiempo, de torneo,
con estadísticas y pantalla de medio tiempo.

**Familia «estilo cadena»** (inspirada en las convenciones generales de las transmisiones deportivas de televisión; **no copia logos, colores,
tipografías ni nombres de ninguna cadena**): dos filas con escudos, bug inferior, bug que se expande, posesión y jugada, tanda de penales,
otros resultados, final, próximo partido, tabla y baloncesto con reloj de tiro.

## Eventos del partido (13 animaciones)

Gol, tarjeta amarilla, tarjeta roja, cambio, VAR, tiempo añadido, penal, repetición, inicio, medio tiempo, triple, tiempo muerto y jugador destacado
(lámina «Animaciones · eventos del partido»). Cada uno es un botón del control en vivo y se dispara también por la variable que lo observa (`local.goles`).

Cada diseño trae: su **animación** (entrada, salida y qué pasa al cambiar el marcador), sus **controles** (según el deporte), su **peso** y sus **variantes**.
Se configura sin tocar el original (se guarda como «Mis animaciones»): deporte, colores y acento, tipografía, posición, esquinas, qué muestra
(escudos, reloj, periodo, tarjetas, faltas, tiempos muertos, saque) y las tres animaciones. Fútbol y baloncesto primero; tenis y voleibol después.

## Galería de tercios inferiores (29 diseños)

Otra galería propia, para nombres, cargos, titulares y patrocinios (lámina «Animaciones · galería de tercios inferiores»): barra deslizante, línea fina,
con foto redonda, banda completa, etiqueta flotante, dos colores, cinta, con logo del canal, redes sociales, última hora, cita, marquesina,
cristal, «en vivo + lugar», patrocinador e invitado grande.

**Grandes eventos (13 diseños, familia «Eventos»)**: moda (colección y diseñador), desfile (número de look + modelo), exposición (ficha de obra: título,
artista, técnica, año, sala), concierto (artista y gira; canción en curso con barra de avance), inauguración y protocolo (autoridad, acto y lugar, en dorado sobrio),
actividad pública (fecha, lugar, horario, «entrada libre»), conferencia (ponente), programa «ahora y luego», premio (ganador), lugar y sala, etiqueta de redes del
evento y «gracias a los aliados» con logos. Se filtran por categoría (Moda, Música, Arte, Protocolo, Comunidad). Para un evento largo, la **lista de personas** se
convierte en un **guion del evento**: filas ordenadas (look 1…n, artistas, oradores) y el control en vivo avanza con «Siguiente».

Cada uno trae su animación de entrada y salida, se configura como los marcadores (nombre, segunda línea, colores, tipografía, posición, logo o foto,
cuánto se queda: «8 s», «hasta que lo quites») y se guarda como versión propia. **Lista de personas y titulares**: se carga una vez (a mano, pegando una
lista o, más adelante, desde una hoja de cálculo) y en el control en vivo cada persona es un botón: un toque la muestra, sin escribir.
Los cuatro más simples entran en la galería inicial (fase 2); la galería completa y la lista llegan en la fase 5.

## Galería inicial

Marcadores (fútbol, baloncesto, genérico: reloj que sube o baja, periodos, faltas, tiempos muertos, tarjetas), eventos con animación (gol, canasta de 2 y de 3,
tarjeta, cambio, fin de periodo), alineaciones (campo con formación, plantel), estadísticas (barras comparativas, posesión, contadores animados),
logos y gráficos (entrada de logo, tercio inferior, motion graphics de fondo), pantallas (espera con cuenta atrás, carga, «vuelvo enseguida», salvapantallas).

## Restricciones que mandan (lo aprendido con Camerafi y PRISM)

- **Rendimiento**: el teléfono decodifica, dibuja y emite a la vez y la app captura la página con retraso. Cada plantilla declara su peso; el enlace
  `?para=camerafi` activa un **modo ligero** (menos cuadros por segundo, sin efectos pesados). Presupuesto: sin lienzos grandes, sin video por defecto.
- **Compatibilidad**: las páginas siguen en ES2015, sin bibliotecas ni CDN. Se prueba en Chromium; **OBS, Camerafi, PRISM y Switcher no están verificados**: cada fase lo dice.
- **Lottie** (After Effects) es pesado y no está comprobado en esas apps: fase opcional, detrás de una advertencia de peso.
- **Seguridad**: los parámetros de texto se pintan con `textContent` (nunca como marcado); las plantillas importadas se validan como todo (`parseTemplate`),
  con límites de tamaño, de pistas y de puntos clave; una plantilla no puede cargar archivos de fuera ni ejecutar código.
- **Permisos**: animaciones y equipos tienen dueño y grupos (`canSee`/`canManage` de `access.js`); cada endpoint nuevo lleva su prueba de «un segundo usuario no la ve ni la toca».

## Fases

| # | Entrega | Verificación |
|---|---------|--------------|
| 1 | Motor y variables: pistas de animación, variables, texto enlazado, reloj del servidor | pruebas puras contra un modelo ingenuo; e2e de lo dibujado en Chromium |
| 2 | Apartado Animaciones + formato de plantilla + galería de ~10 plantillas + selector en el overlay | API con permisos; e2e del panel con ratón |
| 3 | Galería de marcadores (16 diseños; fútbol y baloncesto primero) con su control, eventos (gol, canasta) y biblioteca de Equipos | control en red mala como hoy; e2e |
| 4 | Editor de línea de tiempo (crear y editar) | e2e con ratón; vista previa real |
| 5 | Alineaciones, estadísticas, pantallas de espera/carga/salvapantallas, galería completa de tercios inferiores con su lista de personas | e2e |
| 6 | Opcionales: importar Lottie, datos externos (hoja de cálculo, webhook), más deportes | según el caso |

Primer entregable útil: fases 1 a 3 (marcador funcionando con control y animación de gol).

## Decisiones tomadas (recomendaciones)

1. Deportes primero: **fútbol y baloncesto** (comparten reloj y marcador).
2. Plantillas: las hacemos nosotros **y** los usuarios pueden crear y editar las suyas (de ahí el editor, fase 4); importar y exportar paquetes.
3. Lottie: **después**, opcional.
4. Datos externos: **después** (fase 6).
5. Las animaciones son **un apartado propio**, no parte del diseñador del overlay.

## Preguntas abiertas

- ¿Un marcador es una animación o una capa especial? (Propuesta: una animación con *estado*; el overlay solo la coloca.)
- ¿El mismo marcador en varios overlays comparte el estado o cada uso tiene el suyo? (Propuesta: **cada uso tiene el suyo**; compartirlo sería una opción.)
- Límites: puntos clave por pista, pistas por animación, tamaño de un paquete.
