import type { Metadata } from 'next'
import Link from 'next/link'
import { IconoB } from '../../../components/b/icons'
import { MarketingShell, DEMO_MAILTO } from '../../../components/marketing/marketing-shell'

export const metadata: Metadata = {
  title: 'Precios — Ichtys/ALPHI',
  description: 'Modelo comercial para asistente documental clínico en ensayos regulados.',
}

interface PricingTier {
  name: string
  audience: string
  price: string
  features: string[]
  note: string
  highlighted?: boolean
}

const TIERS: PricingTier[] = [
  {
    name: 'Pilot',
    audience: '1 estudio, hasta 10 documentos',
    price: 'Contactar',
    features: [
      'Chat RAG con citas obligatorias',
      'Extracción de study spec',
      'Screening orientativo (determinista)',
      'Onboarding asistido',
    ],
    note: 'Ideal para evaluación en sitio único antes de escalar.',
  },
  {
    name: 'Site / Red',
    audience: 'Por sitio activo o red de sitios',
    price: 'Contactar',
    features: [
      'Multi-estudio por organización',
      'Config RAG por org',
      'Audit log y aislamiento tenant',
      'Soporte operacional',
    ],
    note: 'Pricing negociado por contrato — no self-serve en v1.',
    highlighted: true,
  },
  {
    name: 'Enterprise',
    audience: 'Sponsor / CRO',
    price: 'Custom',
    features: [
      'DPA/BAA con subprocesadores',
      'Trust center y políticas bajo NDA',
      'Roadmap CSV / validación formal',
      'SLA y despliegue dedicado',
    ],
    note: 'Incluye acompañamiento compliance pre-PHI.',
  },
]

export default function PricingPage() {
  return (
    <MarketingShell
      eyebrow="Comercial"
      title="Precios"
      description="Modelo B2B para trial-ops regulado. Precios indicativos sujetos a contrato — no checkout self-serve en esta fase del producto."
    >
      <div className="b-alert b-alert-warning mb-8" role="status">
        <IconoB nombre="avisoambar" size={20} className="mt-0.5 shrink-0 text-alphi-warning" />
        <p>
          <strong className="b-alert-title">Estado honesto:</strong> MVP pre-validación,
          pre-revenue. Billing automatizado (Stripe) planificado post go-live con PHI. Hoy el
          acceso es por acuerdo comercial.
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-3">
        {TIERS.map((tier) => (
          <section key={tier.name} className="b-card">
            <div className={`b-card-head ${tier.highlighted ? 'bg-alphi-band' : ''}`}>
              <h2 className="text-b-h2 text-alphi-ink">{tier.name}</h2>
              <p className="mt-0.5 text-b-help text-alphi-inkmuted">{tier.audience}</p>
            </div>
            <div className="b-card-body">
              <p className="text-b-figure text-alphi-accent">{tier.price}</p>
              <ul className="mt-4 space-y-2 text-b-body text-alphi-ink">
                {tier.features.map((f) => (
                  <li key={f} className="flex gap-2">
                    <IconoB
                      nombre="confirmar"
                      size={16}
                      className="mt-1 shrink-0 text-alphi-accent"
                    />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
              <p className="b-help mt-4">{tier.note}</p>
            </div>
          </section>
        ))}
      </div>

      <section className="b-card mt-10">
        <div className="b-card-body">
          <h2 className="text-b-h2 text-alphi-ink">Unidad de valor</h2>
          <p className="mt-3 text-b-body leading-relaxed text-alphi-ink">
            Cobramos por <strong>estudio activo</strong> o <strong>sitio en red</strong>, no por
            usuario individual. El coordinador accede con credenciales provistas por el sponsor —
            el buyer es sponsor, CRO o red de sitios.
          </p>
          <p className="b-help mt-3">
            Referencia de mercado general (no pricing ALPHI): herramientas self-serve de
            documentación clínica pueden cobrar por uso; nosotros priorizamos contratos regulados
            con trazabilidad.
          </p>
          <Link href={DEMO_MAILTO} className="b-btn b-btn-m b-btn-primary mt-6">
            Solicitar demo o cotización
          </Link>
        </div>
      </section>
    </MarketingShell>
  )
}
