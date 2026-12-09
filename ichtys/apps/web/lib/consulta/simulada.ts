import { crearHuella, procesarConsulta } from '@ichtys/clinical'
import type { ResultadoConsulta, Tramo } from '@ichtys/clinical'

/**
 * Una consulta INVENTADA para probar el recorrido completo (PROTOTIPO). No hay audio de nadie:
 * el texto y las «voces» (vectores sintéticos) son fijos. Pasa por la misma lógica real de
 * etiquetado y de armado de la nota que usará una consulta de verdad, así que lo que se ve en
 * pantalla es lo que produce el sistema, no una maqueta.
 *
 * Queda marcada como simulada en el propio texto del primer tramo, para que nadie la confunda
 * con una consulta real al leer la historia.
 */
const MEDICO = [1, 0.1, 0.05]
const PACIENTE = [0.05, 1, 0.2]
const ruido = (base: number[], n: number) => base.map((v, i) => v + ((n * (i + 3)) % 7) * 0.004)

const muestras: Tramo[] = [
  { id: 'huella1', inicioMs: 0, finMs: 6000, texto: 'muestra de voz del médico', embedding: ruido(MEDICO, 1) },
  { id: 'huella2', inicioMs: 6000, finMs: 12000, texto: 'muestra de voz del médico', embedding: ruido(MEDICO, 2) },
]

const conversacion: Array<{ id: string; ms: [number, number]; texto: string; voz: number[] }> = [
  { id: 't1', ms: [0, 4000], texto: '[Consulta simulada, sin audio real] Buenos días, ¿cómo se ha sentido desde la última visita?', voz: MEDICO },
  { id: 't2', ms: [4500, 9000], texto: 'Bastante bien, doctora, aunque desde ayer tengo dolor de cabeza.', voz: PACIENTE },
  { id: 't3', ms: [9500, 13000], texto: '¿Es un dolor constante o va y viene?', voz: MEDICO },
  { id: 't4', ms: [13500, 18000], texto: 'Va y viene. Empeora por la tarde y no me dejó dormir bien.', voz: PACIENTE },
  { id: 't5', ms: [18500, 22000], texto: '¿Tomó algún medicamento para el dolor?', voz: MEDICO },
  { id: 't6', ms: [22500, 26000], texto: 'Solo un paracetamol anoche, y mejoró un poco.', voz: PACIENTE },
  { id: 't7', ms: [26500, 31000], texto: 'Bien. Vamos a registrar la cefalea y controlar la presión hoy.', voz: MEDICO },
]

export async function armarConsultaSimulada(ahora: Date, autor: string): Promise<Pick<ResultadoConsulta, 'tramos' | 'avisos' | 'revision'>> {
  const tramos: Tramo[] = conversacion.map((c, i) => ({ id: c.id, inicioMs: c.ms[0], finMs: c.ms[1], texto: c.texto, embedding: ruido(c.voz, i + 3) }))
  const r = await procesarConsulta({
    huella: crearHuella(muestras),
    tramos,
    autor,
    fecha: ahora.toISOString(),
    redactor: () => [
      { texto: 'La paciente refiere cefalea desde ayer, de carácter intermitente y peor por la tarde.', tramos: ['t2', 't4'] },
      { texto: 'Refiere mal descanso nocturno y un paracetamol anoche con mejoría parcial.', tramos: ['t4', 't6'] },
      { texto: 'Se registra la cefalea y se controla la presión arterial en la visita.', tramos: ['t7'] },
    ],
  })
  return { tramos: r.tramos, avisos: r.avisos, revision: r.revision }
}
