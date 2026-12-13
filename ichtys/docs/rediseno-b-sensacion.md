# Propuesta B «Índigo de guardia» — sensación y reglas de aplicación

Canon de Santiago (13/12/2026): cada pantalla es una experiencia, no solo una
herramienta; siempre lo estético es lo que prima. Este documento traduce la
sección 8 de la especificación (`state/rediseno-g/propuesta-b-especificacion-limpia.md`)
en guía permanente para migrar pantallas a la base ya construida (tokens `b-*`
en `globals.css`, íconos en `components/b/icons.tsx`).

## Regla dura antes que todo

Las opciones audaces (9.2 tarjetas sin borde, 9.3 retícula de página, 9.4
título 40/44) **NO se aplican en pantallas con datos clínicos o legales densos
si el contraste de separación baja de 3:1 en los controles**: ahí se usa la
variante segura (borde `linestrong`, retícula solo en cabecera, título 32/38)
y se anota en el PR de esa pantalla.

## Ritmo

- Todo sale de una base de 4 px: 8 dentro del botón, 12 entre botones, 16
  entre campos, 20 dentro de la tarjeta, 24 entre tarjetas, 40 de margen de
  página. Cuando todo se separa en esos pasos, el ojo deja de medir y lee.
- Cada tarjeta repite la misma forma: título a la izquierda, acción o dato a
  la derecha, una línea suave y el cuerpo. Después de dos, el usuario ya sabe
  dónde está cada cosa en todas.
- Las cifras no bailan: `tabular-nums` (ya en `b-table` y `b-vital-figure`)
  para signos vitales, fechas y códigos de sujeto.

## Aire

- Las cajas flotan: fondo índigo-gris más hondo (9.2, `#cfd5e3` + retícula al
  8 %), tarjeta blanca sin borde, solo sombra. El blanco queda solo donde hay
  algo que leer.
- Interlínea de 24 px para 15 px de letra (1,6): una evolución clínica larga
  se lee sin perder la línea.
- No llenar cada hueco: una tarjeta con poco contenido queda corta; no se
  estira para igualar a su vecina.

## Jerarquía

- Tres voces y nada más: Black de 40/44 (9.4) dice dónde estoy; Bold de 19
  dice de qué trata la caja; Regular de 15 cuenta el contenido. Si una
  pantalla pide una cuarta voz, sobra algo.
- Un solo primario por zona (en la ficha, «Cerrar visita»; en el formulario,
  «Guardar evolución»). Al lado, secundarios tintados y terciarios de texto,
  que ofrecen sin competir.
- El color se gana: el índigo marca solo lo que se toca o lo activo; el rojo
  y el ámbar aparecen solo cuando hay algo que atender, siempre con ícono y
  título.

## Cómo se siente un botón

- Al acercarse, el primario se oscurece y sube 1 px con sombra corta: se
  ofrece a la mano. El secundario solo se tiñe más: invita sin empujar.
- Al tocarlo, se hunde un 2 % en 80 ms. Responde al instante.
- Con teclado, anillo naranja de 3 px con 2 px de aire (9.1): no se confunde
  con ningún estado de color.
- «Dictar» cambia de forma y de color al grabar (`aria-pressed="true"`,
  variante peligro, punto blanco de 10 px que late cada 1,1 s): el médico sabe
  que lo están escuchando sin mirar un contador.
- Deshabilitado: borde punteado que dice «todavía no» — se distingue sin
  depender del color.
- Con `prefers-reduced-motion`, desaparece todo movimiento y queda solo el
  color (ya cableado en las clases `b-*`).

## Qué hace que alguien quiera quedarse

- Calma por defecto: sin avisos, la pantalla es serena. Cuando aparece un
  aviso se nota enseguida, porque el resto no grita.
- No parece una app clínica más: la píldora con cuerpo, el Black en los
  títulos, la retícula de puntos y los íconos dibujados para Alphi dicen que
  alguien la pensó.
- Respuesta en cada gesto, visible en menos de un parpadeo.
- Lenguaje humano: «Ventana de visita: cierra en 2 días», «Faltan los signos
  vitales» — qué pasa y qué hacer, sin códigos internos.
- Previsible: el mismo componente hace lo mismo en todas las pantallas.

## Pesos de Satoshi (importante al maquetar)

Satoshi NO tiene 600: donde el lienzo decía 600 (etiquetas de campo, chips,
datos destacados) se construye con **700**. El logo (lienzo: 800) va en
**900**. Nunca negritas sintéticas del navegador.

## Verificación de contraste

`apps/web/scripts/contraste-wcag.mjs` repite los 20 pares + 8 estados con los
valores finales de las decisiones 9 y calcula el peor punto de la retícula:
correrlo (`node scripts/contraste-wcag.mjs`, exit 1 si algo baja del mínimo)
en cada PR que toque la paleta. Última corrida: 32/32 pares PASAN. Margen más
estrecho: secundario sobre el peor punto de la retícula de página, 4,86:1.

## Riesgos visuales que las fases de pantallas deben mirar (spec sección 7)

1. Fuente cargada de verdad (`document.fonts`) — el build ya sirve Satoshi
   oficial; verificar en el navegador real, no solo en dev.
2. Confirmar que etiquetas, chips y datos se ven en Bold (700) y el logo en
   Black (900), sin negritas sintéticas.
3. La retícula de página (9.3) en dos monitores: tenue en unos, presente en
   otros. El secondary Worst-case 4,86:1 está verificado, pero mirarlo.
4. La elevación del hover (−1 px + sombra) en los botones S de tablas densas:
   si la fila «salta», la variante segura de 9.6 es solo cambio de color.
5. El peligro hover/pulsado (9.5, `#8f1c24`/`#6e151b`): ver que se lea como
   el mismo rojo más oscuro y no como marrón.
6. La tarjeta sin borde (9.2) con brillo bajo: la caja depende de la sombra;
   si no se lee, variante segura con borde `linestrong`.
7. Foco naranja sobre el fondo: 3,26:1 — pasa, pero por poco; en monitores
   lavados revisarlo donde el foco cae fuera de tarjeta.
8. B se dibujó a 1360 px: revisar angosto (botones L, tablas con
   desplazamiento horizontal, nav que se apila).
