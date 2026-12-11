'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { StrokePoint } from '../../lib/phone-links/phone-screen-api'

export interface ConsentStrokeCanvasProps {
  strokes: StrokePoint[][]
  onChange: (strokes: StrokePoint[][], canvas: { w: number; h: number }) => void
  disabled?: boolean
}

/** Cuadro para trazar con el dedo (pointer). Guarda puntos { x, y, t }. */
export function ConsentStrokeCanvas({ strokes, onChange, disabled = false }: ConsentStrokeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const drawingRef = useRef(false)
  const strokeStartRef = useRef(0)
  const liveStrokeRef = useRef<StrokePoint[]>([])
  const [size, setSize] = useState({ w: 320, h: 200 })

  const redraw = useCallback((all: StrokePoint[][], live: StrokePoint[]) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    const w = canvas.width / dpr
    const h = canvas.height / dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = '#1e3a5f'
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const drawStroke = (points: StrokePoint[]) => {
      if (points.length < 2) return
      ctx.beginPath()
      ctx.moveTo(points[0]!.x, points[0]!.y)
      for (let i = 1; i < points.length; i++) ctx.lineTo(points[i]!.x, points[i]!.y)
      ctx.stroke()
    }
    for (const stroke of all) drawStroke(stroke)
    drawStroke(live)
  }, [])

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const resize = () => {
      const rect = el.getBoundingClientRect()
      const w = Math.max(1, Math.round(rect.width))
      const h = Math.max(160, Math.round(rect.height))
      setSize({ w, h })
      const canvas = canvasRef.current
      if (canvas) {
        const dpr = window.devicePixelRatio || 1
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
        canvas.style.width = `${w}px`
        canvas.style.height = `${h}px`
      }
      redraw(strokes, liveStrokeRef.current)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [redraw, strokes])

  useEffect(() => {
    redraw(strokes, liveStrokeRef.current)
  }, [strokes, redraw])

  const pointerPos = (event: React.PointerEvent<HTMLCanvasElement>): StrokePoint => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      t: Date.now() - strokeStartRef.current,
    }
  }

  const endStroke = (final: StrokePoint[]) => {
    drawingRef.current = false
    liveStrokeRef.current = []
    const next = final.length > 0 ? [...strokes, final] : strokes
    onChange(next, size)
    redraw(next, [])
  }

  return (
    <div ref={wrapRef} className="min-h-40 w-full">
      <canvas
        ref={canvasRef}
        className="touch-none rounded-lg border-2 border-alphi-border bg-white"
        aria-label="Espacio para dibujar su trazo"
        onPointerDown={(event) => {
          if (disabled) return
          event.currentTarget.setPointerCapture(event.pointerId)
          drawingRef.current = true
          strokeStartRef.current = Date.now()
          const point = pointerPos(event)
          liveStrokeRef.current = [point]
          redraw(strokes, liveStrokeRef.current)
        }}
        onPointerMove={(event) => {
          if (!drawingRef.current || disabled) return
          liveStrokeRef.current = [...liveStrokeRef.current, pointerPos(event)]
          redraw(strokes, liveStrokeRef.current)
        }}
        onPointerUp={(event) => {
          if (!drawingRef.current) return
          event.currentTarget.releasePointerCapture(event.pointerId)
          endStroke([...liveStrokeRef.current, pointerPos(event)])
        }}
        onPointerCancel={() => {
          if (!drawingRef.current) return
          endStroke([...liveStrokeRef.current])
        }}
      />
    </div>
  )
}
