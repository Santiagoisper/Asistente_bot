import { UsagePanel } from '../../../components/usage/usage-panel'

export default function UsagePage() {
  return (
    <section className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-b-h1 text-alphi-ink">Consumo</h1>
        <p className="mt-1 text-b-help text-alphi-inkmuted">
          Cuánto lleva gastado tu organización este mes y qué le queda del cupo incluido.
        </p>
      </div>

      <UsagePanel />
    </section>
  )
}
