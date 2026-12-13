/**
 * Servidor simulado — rutas públicas 2–4 del CONTRATO ÚNICO (brief TELEFONO-QR-20261211).
 */

export interface SimulatedPublicLink {
  token: string
  purpose: 'mic' | 'consent'
  expiresAt: string
  consent?: { text: string; version: string }
  uploaded: boolean
}

export class SimulatedPhonePublicServer {
  readonly links = new Map<string, SimulatedPublicLink>()
  readonly requests: Array<{ method: string; url: string; body?: string; contentType?: string }> = []

  addLink(link: SimulatedPublicLink) {
    this.links.set(link.token, link)
  }

  readonly fetchImpl: typeof fetch = async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const method = (init?.method ?? 'GET').toUpperCase()
    const contentType = init?.headers
      ? new Headers(init.headers).get('content-type') ?? undefined
      : undefined
    const bodyText = typeof init?.body === 'string' ? init.body : undefined
    this.requests.push({ method, url: rawUrl, ...(bodyText !== undefined ? { body: bodyText } : {}), contentType })

    const parsed = new URL(rawUrl, 'https://app.ichtys.test')
    if (parsed.origin !== 'https://app.ichtys.test') {
      throw new Error(`Llamada inesperada: ${rawUrl}`)
    }

    const redeem = parsed.pathname.match(/^\/api\/phone-links\/([^/]+)$/)
    if (redeem && method === 'GET') {
      const token = decodeURIComponent(redeem[1]!)
      const link = this.links.get(token)
      if (!link) return json({ error: 'link_not_found' }, 404)
      if (Date.now() >= Date.parse(link.expiresAt)) return json({ error: 'link_expired' }, 410)
      if (link.uploaded) return json({ error: 'already_uploaded' }, 409)
      const body: Record<string, unknown> = { purpose: link.purpose, expiresAt: link.expiresAt }
      if (link.purpose === 'consent' && link.consent) body['consent'] = link.consent
      return json(body, 200)
    }

    const audio = parsed.pathname.match(/^\/api\/phone-links\/([^/]+)\/audio$/)
    if (audio && method === 'POST') {
      const token = decodeURIComponent(audio[1]!)
      const link = this.links.get(token)
      if (!link) return json({ error: 'link_not_found' }, 404)
      if (link.uploaded) return json({ error: 'already_uploaded' }, 409)
      if (link.purpose !== 'mic') return json({ error: 'purpose_mismatch' }, 409)
      link.uploaded = true
      return new Response(null, { status: 202 })
    }

    const consent = parsed.pathname.match(/^\/api\/phone-links\/([^/]+)\/consent$/)
    if (consent && method === 'POST') {
      const token = decodeURIComponent(consent[1]!)
      const link = this.links.get(token)
      if (!link) return json({ error: 'link_not_found' }, 404)
      if (link.uploaded) return json({ error: 'already_uploaded' }, 409)
      if (link.purpose !== 'consent') return json({ error: 'purpose_mismatch' }, 409)
      link.uploaded = true
      return new Response(null, { status: 202 })
    }

    return json({ error: 'unhandled' }, 404)
  }
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
