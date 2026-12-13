/**
 * Íconos propios de Alphi — propuesta B «Índigo de guardia» (13/12, spec 5.2).
 *
 * Grilla de 24 px, trazo de 2 px, extremos y uniones redondeados, sin relleno,
 * en `currentColor`. Tamaños de uso: 16 (botón S), 18 (botón M, default),
 * 20 (botón L y avisos) y 28 (panel).
 *
 * Accesibilidad (spec 5.2): el ícono es decorativo y lleva `aria-hidden`;
 * el botón que solo tiene ícono lleva `aria-label` (p. ej. «Dictar»).
 */

export type IconoB = 'sujeto' | 'visita' | 'laboratorio' | 'documento' | 'signosvitales' | 'medicacion' | 'ventana' | 'avisoambar' | 'avisorojo' | 'mas' | 'confirmar' | 'telefono' | 'eliminar' | 'seguir' | 'microfono' | 'buscar'

/** SVG interno de cada ícono (viewBox 0 0 24 24). */
const TRAZOS: Record<IconoB, React.ReactNode> = {
  sujeto: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
    </>
  ),
  visita: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  laboratorio: (
    <>
      <path d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 001.3 2h12.4a1.5 1.5 0 001.3-2L14 9V3" />
      <path d="M7.5 14h9" />
    </>
  ),
  documento: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4M9 12h6M9 16h6" />
    </>
  ),
  signosvitales: <path d="M3 12h4l2-5 4 10 2-5h6" />,
  medicacion: (
    <>
      <rect x="3" y="8.5" width="18" height="7" rx="3.5" transform="rotate(-35 12 12)" />
      <path d="M9.3 8.2l5.4 7.6" />
    </>
  ),
  ventana: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  avisoambar: (
    <>
      <path d="M12 3l10 18H2L12 3z" />
      <path d="M12 10v5M12 18v.5" />
    </>
  ),
  avisorojo: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 7v6M12 16.5v.5" />
    </>
  ),
  mas: <path d="M12 5v14M5 12h14" />,
  confirmar: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  telefono: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2" />
      <path d="M11 18h2" />
    </>
  ),
  eliminar: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
  seguir: <path d="M5 12h14M13 6l6 6-6 6" />,
  microfono: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21" />
    </>
  ),
  buscar: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
}

const TAMANOS = new Set([16, 18, 20, 28])

export function IconoB({
  nombre,
  size = 18,
  className,
}: {
  nombre: IconoB
  /** 16 (botón S), 18 (botón M), 20 (botón L y avisos), 28 (panel). */
  size?: number
  className?: string
}) {
  if (!TAMANOS.has(size)) throw new Error(`IconoB: tamaño ${size} fuera de la grilla (16/18/20/28)`)
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {TRAZOS[nombre]}
    </svg>
  )
}
