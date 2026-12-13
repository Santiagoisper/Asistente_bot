#!/usr/bin/env node
/**
 * Verificación INDEPENDIENTE del contraste WCAG 2.x de la propuesta B
 * «Índigo de guardia» (13/12/2026). Repite los 20 pares + 8 estados de la
 * especificación con los valores FINALES tras las decisiones de la sección 9
 * (9.2 fondo #cfd5e3 sin borde de tarjeta; 9.3 retícula de página al 8 %;
 * 9.5 rojo hover/pulsado #8f1c24 / #6e151b), calcula el peor punto de la
 * retícula y compara contra los números del Architect (columna «spec»).
 *
 * Uso: node scripts/contraste-wcag.mjs   (exit 1 si algún par queda bajo su mínimo)
 */

const C = {
  ground: '#cfd5e3', // 9.2 audaz (la tabla base decía #dce1eb)
  surface: '#ffffff',
  band: '#f3f5fa',
  line: '#b3bccf',
  linesoft: '#e4e8f1',
  linestrong: '#7a849b',
  ink: '#161b2e',
  inkmuted: '#475069',
  accent: '#3341a6',
  accenthover: '#283488',
  accentpressed: '#1c2566',
  accenttint: '#e6e9fa',
  accenttinthover: '#d5daf6',
  accenttintpressed: '#c3c9f0',
  danger: '#b0222b',
  dangerhover: '#8f1c24', // 9.5 (la tabla base decía #8a1d15)
  dangerpressed: '#6e151b', // 9.5 (la tabla base decía #6b160f)
  dangersoft: '#fdeced',
  dangerline: '#e3999e',
  warning: '#764800',
  warningsoft: '#fff1d4',
  warningline: '#d29a2a',
  focus: '#c24e00',
  disabled: '#5a6175',
  disabledbg: '#e6e9f0',
  onaccent: '#ffffff',
}

/** Mezcla aditiva de a sobre b con alfa (para el punto de la retícula). */
function mix(a, b, alpha) {
  const p = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
  const [ar, ag, ab] = p(a)
  const [br, bg, bb] = p(b)
  const r = Math.round(ar * alpha + br * (1 - alpha))
  const g = Math.round(ag * alpha + bg * (1 - alpha))
  const bl = Math.round(ab * alpha + bb * (1 - alpha))
  return `#${[r, g, bl].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

function luminance(hex) {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]
}

function ratio(fg, bg) {
  const [l1, l2] = [luminance(fg), luminance(bg)].sort((a, b) => b - a)
  return (l1 + 0.05) / (l2 + 0.05)
}

// Peor punto de la retícula de página (9.3): punto índigo al 8 % sobre ground.
const puntoPagina = mix(C.accent, C.ground, 0.08)
// Peor punto de la retícula de cabecera: índigo al 15 % sobre blanco.
const puntoCabecera = mix(C.accent, C.surface, 0.15)

const pares = [
  // [nombre, fg, bg, mínimo, valor del Architect en la spec]
  ['1 texto/tarjeta', C.ink, C.surface, 4.5, 17.07],
  ['2 texto/fondo (9.2)', C.ink, C.ground, 4.5, 13.01],
  ['3 secundario/tarjeta', C.inkmuted, C.surface, 4.5, 8.02],
  ['4 secundario/fondo (9.2)', C.inkmuted, C.ground, 4.5, 6.11],
  ['5 secundario/banda', C.inkmuted, C.band, 4.5, 7.35],
  ['6 acento/tarjeta', C.accent, C.surface, 4.5, 8.58],
  ['7 acento/tinte', C.accent, C.accenttint, 4.5, 7.11],
  ['8 blanco/primario', C.onaccent, C.accent, 4.5, 8.58],
  ['9 blanco/primario hover', C.onaccent, C.accenthover, 4.5, 10.84],
  ['10 blanco/primario pulsado', C.onaccent, C.accentpressed, 4.5, 13.95],
  ['11 blanco/peligro', C.onaccent, C.danger, 4.5, 6.75],
  ['12 peligro/aviso rojo', C.danger, C.dangersoft, 4.5, 5.92],
  ['13 ámbar/aviso ámbar', C.warning, C.warningsoft, 4.5, 6.96],
  ['14 texto/aviso rojo', C.ink, C.dangersoft, 4.5, 14.95],
  ['15 texto/aviso ámbar', C.ink, C.warningsoft, 4.5, 15.27],
  ['16 deshabilitado/su fondo', C.disabled, C.disabledbg, 4.5, 5.08],
  ['17 foco/tarjeta (no texto)', C.focus, C.surface, 3.0, 4.79],
  ['18 foco/fondo (9.2, no texto)', C.focus, C.ground, 3.0, 3.65],
  ['19 borde campo/tarjeta (no texto)', C.linestrong, C.surface, 3.0, 3.75],
  ['20 borde tarjeta/tarjeta (decor)', C.line, C.surface, null, 1.91],
  // 8 estados (el peligro hover/pulsado con los valores de 9.5)
  ['E1 secundario hover', C.accenthover, C.accenttinthover, 4.5, 7.84],
  ['E2 secundario pulsado', C.accentpressed, C.accenttintpressed, 4.5, 8.59],
  ['E3 terciario hover', C.accenthover, C.accenttint, 4.5, 8.98],
  ['E4 terciario pulsado', C.accentpressed, C.accenttinthover, 4.5, 10.09],
  ['E5 blanco/peligro hover (9.5)', C.onaccent, C.dangerhover, 4.5, 9.26],
  ['E6 blanco/peligro pulsado (9.5)', C.onaccent, C.dangerpressed, 4.5, 12.02],
  ['E7 chip retirado', C.disabled, C.disabledbg, 4.5, 5.08],
  ['E8 texto/banda', C.ink, C.band, 4.5, 15.65],
  //Extras por las decisiones audaces aplicadas
  ['X1 tarjeta/fondo (9.2 audaz)', C.surface, C.ground, null, 1.31],
  ['X2 texto/peor punto retícula pág (9.3)', C.ink, puntoPagina, 4.5, 11.52],
  ['X3 secundario/peor punto retícula pág (9.3)', C.inkmuted, puntoPagina, 4.5, 5.41],
  ['X4 secundario/peor punto retícula cabecera', C.inkmuted, puntoCabecera, 4.5, 6.18],
]

let fallas = 0
console.log(`peor punto retícula página (8% sobre ${C.ground}): ${puntoPagina}`)
console.log(`peor punto retícula cabecera (15% sobre blanco): ${puntoCabecera}\n`)
console.log('par                                       mío    mín   spec    estado')
console.log('─'.repeat(78))
for (const [nombre, fg, bg, min, spec] of pares) {
  const r = ratio(fg, bg)
  const ok = min === null ? true : r >= min
  if (!ok) fallas++
  const delta = Math.abs(r - spec) > 0.06 ? ` (spec ${spec.toFixed(2).padStart(5)})` : ''
  console.log(
    `${nombre.padEnd(42)} ${r.toFixed(2).padStart(5)}  ${min === null ? '  —' : min.toFixed(1).padStart(3)}  ${ok ? 'PASA' : 'BAJO'}${delta}`,
  )
}
console.log('─'.repeat(78))
if (fallas > 0) {
  console.log(`${fallas} par(es) bajo el mínimo`)
  process.exit(1)
}
console.log(`todos los pares con mínimo definido pasan (${pares.length} verificados)`)
