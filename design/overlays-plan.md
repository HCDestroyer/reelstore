# Overlays: plan de diseño

Estado: **aprobado; hecho: tono `emision`, página de control (claro/oscuro, chip de conexión, aviso sin conexión, botones de 48 px), márgenes al 3,5 % en los formatos. Pendiente: `RsAlert` en los avisos del panel, guía de márgenes en el lienzo, `tokens.css` generado (hoy las variables van escritas en `control.html`, copiadas de `theme.css`)**. Rama `claude/overlays`. Parte del sistema «Cine» (`design/theme.css`, `design/ui/`) y no lo cambia salvo
donde se dice (un tono nuevo y un archivo de variables para las páginas sueltas).

## 1. Para quién es cada superficie

| Superficie | Quién la usa y dónde | Lo que más importa |
|---|---|---|
| **Panel** (`#/overlays`) | Quien prepara la transmisión, en un PC; a veces desde el móvil | Entender qué se verá y cuándo sin esperar; no equivocarse al colocar una marca |
| **Control** (`/c/<clave>`) | Un operador **en directo**, con el teléfono en una mano, poca luz, prisa | Acciones grandes, estado siempre visible, nada destructivo, ningún cambio por accidente |
| **Salida** (`/o/<clave>`) | Nadie la «usa»: es lo que se ve en el stream | Lo que se dibuja ya es del cliente. Nuestro diseño son los **valores por defecto de los 7 formatos** y que **nunca** muestre un error o un recuadro vacío |

## 2. Principios

1. **Cine, no otro estilo**: HeroUI y `lucide-react`, colores solo de variables (`--accent`, `--surface`, `--muted`, `--rs-*`), islas, un tono por página.
2. **El directo no perdona**: en el control, lo que está en pantalla se ve a un golpe de vista (chip de estado + cuenta atrás) y ninguna acción borra nada.
3. **Una sola palabra para cada cosa**: Overlay · Capa · Zona · Elemento (lo que se turna) · Escena · Enlace de salida · Enlace de control · Patrocinador.
   (En el código «elemento» es `slide`: esa palabra no sale en pantalla.)
4. **Los avisos son `RsAlert`**; los estados, `Chip`. Nada de texto de color suelto.
5. **Todo se entiende con teclado y con lector de pantalla**, también el lienzo (flechas mueven; Alt+flechas cambian el tamaño).

## 3. Tono de color de la página

Las páginas tienen un tono cada una (Biblioteca magenta, Playlists violeta, Transmisiones ámbar, Pantallas azul, Grupos rosa, Resumen verde).
Overlays hoy **reutiliza «dispositivo» (azul)**, que es de Pantallas: se confunden en el menú.

Propuesta: tono nuevo **`emision`** (verde azulado) → `--rs-emision: #0f766e` sobre su tinte `rgba(20,184,166,.16)`, en oscuro `#2dd4bf`.
Contraste del icono sobre su tinte, medido: **4,73:1** (mínimo 4,5). Cuesta dos variables en `theme.css` y regenerar tokens (Android y Rust los reciben, no los usan).
Alternativa sin tocar el generador: reutilizar «estado» (4,63:1), pero es el verde de Resumen.

## 4. Pantallas y estados

**Panel — lista**: tarjetas con nombre, chips (n.º de capas, escenas, lienzo, dueño), acciones *Enlaces · Controlar · Editar · Eliminar*.
Estados: cargando (esqueleto), vacío (texto que explica para qué sirve + botón *Nuevo overlay*), error con *Reintentar*, sin permiso (solo *Controlar* y *Editar*, sin claves).
Pestaña *Patrocinadores*: tarjeta con logo (miniatura 80×56), color de marca, «En n overlays».

**Panel — editor** (modal grande en PC, hoja inferior en móvil): nombre → lienzo → compartir → **Capas** (lista + añadir por formato) → capa elegida (zonas, horario, elementos, transiciones) → **Escenas**.
Reglas: el lienzo va primero dentro de la capa; el formulario de la zona elegida, justo debajo; guardar con errores muestra el primero en un `RsAlert` arriba del pie, no solo texto rojo.

**Panel — enlaces**: dirección base editable (advertencias en `RsAlert`: *solo funciona en este equipo*, *http*), dos filas de enlace con *Copiar* (estados: normal → «Copiado» 2 s → error con instrucción de copiar a mano),
opciones (color de fondo, estirar), cómo ponerlo en cada programa, *Generar enlaces nuevos* con confirmación que **nombra qué se corta**.

**Panel — control**: igual que el enlace de control pero denso, con la línea de tiempo de 10 minutos por capa.

**Control (teléfono)**: una columna (máx. 680 px). Cabecera fija: logo (símbolo pequeño), nombre, **chip de conexión** (verde *En vivo* / ámbar *Reconectando…*).
Barra de escenas (botones de 48 px, la activa rellena con `--accent`). Tarjetas de capa: nombre y formato, **chip de estado** (*En pantalla* / *Próxima en 0:42* / *Apagada*), interruptor, *Mostrar ahora* (primario), *Ocultar*, *Siguiente*, texto editable con *Aplicar*.
Sin conexión: `RsAlert` ámbar «Sin conexión: los cambios van por la red normal y pueden tardar» (hoy el control sigue sin avisar).

**Salida**: sin interfaz. Estados que **nunca** se dibujan: error, cargando, recuadro vacío (una zona sin contenido no pinta nada).

## 5. Componentes nuevos (para el catálogo)

| Componente | Estados a documentar | Medidas |
|---|---|---|
| `OverlayCanvas` | reposo, zona elegida, arrastrando, zona pequeña (solo esquinas), enfocado con teclado, ventana del programa | tirador 14 px con zona de toque de 26 px; cuadrícula de transparencia; rejilla 1 % |
| `ZoneForm` | por tipo de zona (recuadro, imagen, video, texto, ventana) | campos en rejilla de 2 / 4 columnas; píxeles reales bajo los números |
| `SlideCard` («elemento») | normal, con contenido propio, hasta que lo quites | igual que `Card` del panel |
| `TimingPicker` | siempre / en turnos / cada cierto tiempo / solo cuando lo pido, con su texto de ayuda | un `Select` + ayuda fija |
| `StatusChip` | en pantalla (verde), en espera (acento), apagada (neutro) | `Chip size="sm"` |
| `TimelineStrip` | vacío, ventanas normales (acento), forzadas (ámbar), rango 10 min con marcas 0/5/10 | 12 px de alto; `role="img"` con texto alternativo («Visible 20 % del tiempo») |
| `LinkRow` | normal, copiado, error | campo mono `text-xs`, botón con icono |
| `SponsorCard` | con logo, sin logo, color de marca | miniatura 80×56 |

## 6. Páginas sueltas (salida y control) y los tokens

Hoy tienen **colores escritos a mano** y solo tema oscuro. Plan: un archivo `server/public/overlay/tokens.css` **generado** por `design/generate.cjs` desde `tokens.json`
(`--background`, `--surface`, `--foreground`, `--muted`, `--accent`, `--border`, `--rs-success-solid`, `--rs-warning-solid`…, claro y oscuro con `prefers-color-scheme`).
La página de salida no lo carga (no tiene nada que pintar); solo el control. Un cambio de la paleta pasa a llegar solo a esta página.

## 7. Formatos: valores por defecto (lo que de verdad ve el público)

Hoy sigo mis números, no los de la lámina comercial. Propuesta, a confirmar:
- **Márgenes seguros**: ninguna zona por defecto a menos del **3,5 %** del borde (zona segura de acción; 5 % para textos). Hoy el logo recurrente está al 2 %.
- **Guía de márgenes** en el lienzo (interruptor *Mostrar márgenes seguros*).
- **Color**: las láminas usan **naranja** para «SU MARCA» y carbón para las bandas. Propongo carbón `#1f1f1f` en bandas y **sin color de marca por defecto**
  (la zona de logo queda transparente: el logo manda). La pantalla de agradecimiento queda en el rojo óxido de la lámina `#9a3412`.
- **Tipografía**: títulos con serifa y cursiva donde lo muestra la lámina (agradecimiento y patrocinio), cuerpo sin serifa.
- **Movimiento**: entradas de 500–800 ms con `ease`; la salida dura lo mismo. (El panel respeta «reducir movimiento»; la salida, no: es televisión.)

## 8. Accesibilidad y contraste (medido)

| Par | Contraste | Veredicto |
|---|---|---|
| Blanco sobre `#5b4bf0` (acento sólido del sistema) | 5,66 : 1 | cumple |
| Blanco sobre `#6c5ce7` (el botón de hoy en la página de control) | 4,86 : 1 | cumple, pero va fuera del sistema |
| Texto atenuado `#a9a6cf` sobre `#14122b` / `#1e1b3d` | 7,86 / 7,07 : 1 | cumple |
| Chip *En pantalla* (`#06240f` sobre `#2ecc71`) | 7,89 : 1 | cumple |
| Icono `emision` sobre su tinte (claro) | 4,73 : 1 | cumple |

*Corrección*: dije antes que el botón del control no llegaba al 4,5:1. **Era falso**: llega a 4,86. El problema real es que sus colores no salen de los tokens.

Además: foco visible con `--focus`; objetivos táctiles ≥ 44 px en el control y ≥ 36 px en el panel; el estado de las capas se anuncia con `aria-live="polite"`;
el lienzo es un `group` con nombre y se maneja con flechas; ningún significado se transmite solo con el color (el chip lleva texto).

## 9. Qué se entrega y cómo se comprueba

1. Tono `emision` en `theme.css` + regenerar tokens + `node design/generate.cjs --check`.
2. `tokens.css` generado y la página de control reescrita con él (logo, claro/oscuro, aviso sin conexión, botones de 48 px).
3. `RsAlert` en los avisos del panel (enlaces, errores de guardado).
4. Defaults de los formatos (márgenes, colores, tipografía) y guía de márgenes en el lienzo.
5. `design/README.md` y el catálogo «ReelStore Design» con la tabla de la sección 5.
6. Comprobación: capturas en claro/oscuro del panel (PC y 390 px), del control (390 px) y de la salida con los 7 formatos; e2e existentes en verde; contraste medido de lo nuevo.

## 10. Decisiones abiertas

1. ¿Tono propio `emision` (recomendado) o reutilizar «estado»?
2. ¿Márgenes seguros por defecto al 3,5 % y guía en el lienzo?
3. ¿Bandas en carbón y logo sin color de marca por defecto, o prefieres el naranja de la lámina como color inicial?
4. ¿La página de control en claro y oscuro según el teléfono (recomendado), o siempre oscura como hoy?
