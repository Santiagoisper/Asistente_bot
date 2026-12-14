import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['__tests__/**/*.test.ts'],
    // P2 corre en Node puro, sin DOM ni canvas: pdfjs-dist legacy no necesita
    // polyfills de navegador para getTextContent/getOperatorList.
    environment: 'node',
    // Los fixtures parsean PDFs reales con pdfjs: en el runner de CI (2 vCPU,
    // suites en paralelo vía turbo) el fixture pesado F1 supera el default de
    // 5 s (medido: 0,5 s local, > 5 s en CI con vitest 4). Margen holgado.
    testTimeout: 30_000,
  },
})
