import type { Metadata } from 'next'
import Link from 'next/link'
import { IconoB } from '../../components/b/icons'
import { MarketingShell } from '../../components/marketing/marketing-shell'
import { aiDataFlows, flowChoiceNote, SELECTABLE_PROVIDER_NAMES } from '../../lib/trust/ai-data-flows'

export const metadata: Metadata = {
  title: 'Trust Center — Ichtys/ALPHI',
  description: 'Procesadores de datos, cifrado y cumplimiento del asistente documental clínico Ichtys.',
}

const SUBPROCESSORS = [
  {
    name: 'Neon',
    service: 'PostgreSQL (datos de aplicación)',
    region: 'US/EU (confirmar proyecto)',
    phi: 'Metadatos de estudio, perfiles cifrados, audit logs',
    baa: 'DPA pendiente',
  },
  {
    name: 'Vercel',
    service: 'Hosting, Blob storage',
    region: 'Global (edge + US)',
    phi: 'PDFs de protocolo (privados), tráfico TLS',
    baa: 'DPA disponible',
  },
  {
    name: 'Clerk',
    service: 'Autenticación y organizaciones',
    region: 'US',
    phi: 'Identidad de usuarios del site (no pacientes)',
    baa: 'N/A (no procesa PHI clínica)',
  },
  {
    name: 'Anthropic',
    service: 'Modelos de lenguaje',
    region: 'US',
    phi: 'Ver «Qué proveedor de IA recibe qué dato», más abajo',
    baa: 'Acuerdo pendiente de firma',
  },
  {
    name: 'OpenAI',
    service: 'Vectores de búsqueda de los documentos',
    region: 'US',
    phi: 'Ver «Qué proveedor de IA recibe qué dato», más abajo',
    baa: 'Acuerdo pendiente de firma',
  },
  {
    name: 'Upstash',
    service: 'Rate limiting Redis',
    region: 'EU/US',
    phi: 'Solo metadata — sin contenido clínico',
    baa: 'N/A',
  },
] as const

const POLICY_INDEX = [
  {
    title: 'Clasificación de datos',
    bullets: ['Niveles D1–D7', 'PHI vs metadatos vs mock', 'Controles por clase'],
  },
  {
    title: 'Manejo de PHI',
    bullets: ['AES-256-GCM at-rest', 'Pre-redacción antes de LLM', 'Sin PHI real en prod Fase 0'],
  },
  {
    title: 'Control de acceso',
    bullets: ['RBAC por org/study', 'Clerk Organizations', 'Audit log de acciones'],
  },
  {
    title: 'Retención y purga',
    bullets: ['Política por contrato sponsor', 'Purga bajo solicitud', 'Backups Neon PITR'],
  },
  {
    title: 'Gobernanza de IA',
    bullets: ['Grounding-only', 'Screening determinista post-LLM', 'Sin decision support generativo'],
  },
  {
    title: 'CSV / Validación',
    bullets: ['Plan GAMP 5 definido', 'Validación formal en progreso', 'No certificado Part 11 hoy'],
  },
  {
    title: 'ISMS / Seguridad',
    bullets: ['Framework ISO 27001 lite', 'Breach notification 72h GDPR', 'RPO ≤24h / RTO ≤4h'],
  },
] as const

/**
 * Texto denso de cumplimiento: el contenido vive sobre tarjetas blancas planas
 * (b-card), nunca sobre la retícula de fondo — la regla dura del doc B para
 * pantallas de lectura densa. Solo el marco (cabecera/pie/título) lleva retícula.
 */
export default function TrustPage() {
  return (
    <MarketingShell
      eyebrow="Compliance"
      title="Trust Center"
      description="Transparencia para equipos de calidad, monitores y compradores enterprise. Ichtys es el asistente del site durante el ensayo — no epicrisis de consultorio ni matching externo."
    >
      <div className="b-alert b-alert-warning mb-8" role="status">
        <IconoB nombre="avisoambar" size={20} className="mt-0.5 shrink-0 text-alphi-warning" />
        <div>
          <h2 className="b-alert-title">Estado de validación (honesto)</h2>
          <ul className="mt-2 space-y-2">
            <li>
              <strong>Fase 0 (actual):</strong> MVP pre-validación · 13 políticas documentadas ·
              implementación técnica (cifrado, audit, tenant isolation) ·{' '}
              <strong>sin PHI real en producción</strong>.
            </li>
            <li>
              <strong>CSV / Part 11:</strong> marco definido (URS→RTM, IQ/OQ/PQ planificado) ·{' '}
              <strong>validación formal no completada</strong> · no presentar como certificado.
            </li>
            <li>
              <strong>DPAs/BAAs:</strong> tracker activo · acuerdos con subprocesadores{' '}
              <strong>pendientes de firma</strong> pre go-live PHI.
            </li>
          </ul>
        </div>
      </div>

      <section className="b-card mb-8">
        <div className="b-card-head">
          <h2 className="text-b-h2 text-alphi-ink">Cifrado y manejo de PHI</h2>
        </div>
        <div className="b-card-body">
          <ul className="space-y-3 text-b-body leading-relaxed text-alphi-ink">
            <li>
              <strong>Evoluciones y perfiles:</strong> cifrado field-level <strong>AES-256-GCM</strong>{' '}
              at-rest con clave{' '}
              <code className="rounded-sm bg-alphi-band px-1 py-0.5">PHI_ENCRYPTION_KEY</code>.
            </li>
            <li>
              <strong>En tránsito:</strong> TLS 1.2+ entre cliente, Vercel y proveedores.
            </li>
            <li>
              <strong>Antes de enviar una evolución a un modelo:</strong> se reemplazan algunos
              formatos de documento, correo y teléfono. No se garantiza que se quite todo dato
              personal. <strong>Los nombres propios no se quitan.</strong>
            </li>
            <li>
              <strong>Dictado:</strong> la transcripción corre en el navegador de quien dicta; el
              audio no va a ningún proveedor de IA.
            </li>
            <li>
              <strong>Importante:</strong> no ofrecemos E2EE cuando hay procesamiento por proveedores
              de IA — formulación criptográfica precisa.
            </li>
          </ul>
        </div>
      </section>

      <section className="b-card mb-8">
        <div className="b-card-body">
          <h2 className="text-b-h2 text-alphi-ink">Marcos alineados (no certificados)</h2>
          <p className="b-help mt-2">
            Framework documental alineado a: FDA 21 CFR Part 11, EMA Annex 11, ICH E6 GCP, GDPR,
            HIPAA, ISO 27001/27701 lite. <strong>Alineación ≠ certificación formal.</strong>
          </p>
        </div>
      </section>

      <section className="b-card mb-8">
        <div className="b-card-head">
          <h2 className="text-b-h2 text-alphi-ink">Índice de políticas</h2>
        </div>
        <div className="b-card-body">
          <p className="b-help">
            Extractos públicos. Documentos completos disponibles bajo NDA para due diligence.
          </p>
          <ul className="mt-4 space-y-4">
            {POLICY_INDEX.map((p) => (
              <li key={p.title} className="border-b border-alphi-linesoft pb-3 last:border-0">
                <p className="text-b-data text-alphi-ink">{p.title}</p>
                <ul className="mt-1 list-inside list-disc text-b-body text-alphi-inkmuted">
                  {p.bullets.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="b-card mb-8">
        <div className="b-card-head">
          <h2 className="text-b-h2 text-alphi-ink">Subprocesadores</h2>
        </div>
        <div className="b-card-body">
          <div className="overflow-x-auto">
            <table className="b-table">
              <thead>
                <tr>
                  <th>Proveedor</th>
                  <th>Servicio</th>
                  <th>Región</th>
                  <th>PHI / BAA</th>
                </tr>
              </thead>
              <tbody>
                {SUBPROCESSORS.map((row) => (
                  <tr key={row.name} className="align-top">
                    <th scope="row">{row.name}</th>
                    <td>{row.service}</td>
                    <td className="text-alphi-inkmuted">{row.region}</td>
                    <td>
                      {row.phi}
                      <br />
                      <span className="text-alphi-inkmuted">{row.baa}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="b-card mb-8" data-testid="flujos-de-ia">
        <div className="b-card-head">
          <h2 className="text-b-h2 text-alphi-ink">Qué proveedor de IA recibe qué dato</h2>
        </div>
        <div className="b-card-body">
          <p className="b-help">
            Esta tabla sale de la misma configuración que decide el destino en el sistema. Si un
            proveedor no responde, la función falla: el dato no se envía a otro.
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="b-table">
              <thead>
                <tr>
                  <th>Para qué</th>
                  <th>Qué se envía</th>
                  <th>A quién</th>
                </tr>
              </thead>
              <tbody>
                {aiDataFlows().map((flow) => (
                  <tr key={flow.purpose} className="align-top">
                    <th scope="row">{flow.use}</th>
                    <td>{flow.data}</td>
                    <td>
                      {flow.providers.join(', ')}
                      <br />
                      <span className="text-alphi-inkmuted">{flowChoiceNote(flow)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="b-help mt-3">
            Proveedores que una organización puede elegir en Ajustes para el asistente:{' '}
            {SELECTABLE_PROVIDER_NAMES.join(', ')}. Lo que una persona escribe en el asistente
            puede incluir datos de un paciente: va al proveedor de ese uso tal como se escribió.
          </p>
        </div>
      </section>

      <section className="b-card mb-8">
        <div className="b-card-body">
          <h2 className="text-b-h2 text-alphi-ink">Gobernanza de IA</h2>
          <p className="mt-3 text-b-body leading-relaxed text-alphi-ink">
            La IA <strong>extrae</strong> datos estructurados del texto libre; las{' '}
            <strong>reglas deterministas</strong> evalúan elegibilidad contra el study spec
            aprobado. El LLM no decide inclusión/exclusión final — el investigador sí. Sin
            evidencia → sin respuesta.
          </p>
        </div>
      </section>

      <section className="b-card">
        <div className="b-card-body text-b-body">
          <h2 className="text-b-h2 text-alphi-ink">Contacto compliance</h2>
          <p className="mt-3 text-alphi-ink">
            Due diligence y pack completo de políticas:{' '}
            <a href="mailto:sisbert@cinme.com.ar" className="b-link hover:underline">
              sisbert@cinme.com.ar
            </a>
          </p>
          <p className="b-help mt-4">
            Última actualización: noviembre 2026 (la tabla de proveedores de IA) · Ver también{' '}
            <Link href="/privacy" className="b-link hover:underline">
              Privacidad
            </Link>{' '}
            y{' '}
            <Link href="/terms" className="b-link hover:underline">
              Términos
            </Link>
          </p>
        </div>
      </section>
    </MarketingShell>
  )
}
