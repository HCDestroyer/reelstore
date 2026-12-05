# Overlays: probar en las apps reales

Hace falta: el servidor con una dirección que el teléfono o el PC de la transmisión alcance (https con dominio es lo ideal) y un overlay creado en el panel.
Cada paso dice qué debe pasar; apunta lo que no.

## Paso 0 en cada app: la página de prueba
1. Añade una fuente de navegador con `https://TU-SERVIDOR/o/assets/check.html`.
2. Pulsa «Copiar resultado» (o selecciona el texto) y envíalo. Debe decir **Sí** en JavaScript básico, WebSocket, HTTP y «WebSocket llega al servidor».

## OBS (PC)
- Fuente de navegador con el **enlace de salida**, 1920×1080. Fondo transparente por defecto; si se ve un fondo, quita «CSS personalizado».
- Muestra una capa con el control (`/c/…` en el móvil): aparece y desaparece con la transición.
- Corta el Wi-Fi 20 s en el PC: la capa recurrente sigue su ciclo sola; al volver se sincroniza.

## Camerafi Live / Prism Live / Switcher Studio (teléfono)
- Añade el enlace de salida como **fuente web / navegador**. Mira: ¿se ve el fondo del vídeo detrás (transparente)? Si se ve blanco o negro, prueba `?bg=00FF00` y recorta ese verde (chroma).
- ¿Cargan las imágenes (logos)? ¿Se ven las transiciones? ¿Los vídeos del overlay se reproducen? (suelen exigir silencio).
- Abre el **enlace de control** en otro teléfono; cambia de escena y mira que la salida responde en menos de un segundo.
- Sin señal en el teléfono de transmisión 20 s, con la salida cargada: ¿sigue el ciclo? ¿Se recupera sola?

## Qué enviar si algo falla
El resultado de `check.html` de esa app, una captura de lo que se ve, y la versión de la app y del teléfono.
