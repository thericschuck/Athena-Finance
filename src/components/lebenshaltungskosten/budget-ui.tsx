import { cn } from '@/lib/utils'
import type { Ampel } from '@/lib/budget/rechnen'

/** Ampel → semantisches Token (Kontrast als Text geprüft). */
export const ampelFarbe = (a: Ampel): string =>
  a === 'rot' ? 'var(--danger)' : a === 'gelb' ? 'var(--warning)' : a === 'gruen' ? 'var(--success)' : 'var(--muted-foreground)'

const AMPEL_TEXT: Record<Ampel, string> = {
  gruen: 'im Rahmen',
  gelb: 'knapp',
  rot: 'drüber',
  neutral: 'ohne Ist',
}

export function AmpelPill({ ampel, label, className }: { ampel: Ampel; label?: string; className?: string }) {
  return (
    <span
      className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium', className)}
      style={{ color: ampelFarbe(ampel), background: `color-mix(in oklab, ${ampelFarbe(ampel)} 12%, transparent)` }}
    >
      <span className="size-1.5 rounded-full" style={{ background: ampelFarbe(ampel) }} aria-hidden />
      {label ?? AMPEL_TEXT[ampel]}
    </span>
  )
}

/**
 * Fortschrittsbalken Ist gegen Rahmen, optional mit einem Marker „so weit dürfte man heute sein“ (Monatsanteil)
 * und einem helleren Segment für die Hochrechnung bis Monatsende.
 */
export function FortschrittsBalken({
  wert, rahmen, ampel, marker, hochrechnung, className, label,
}: {
  wert: number
  rahmen: number | null
  ampel: Ampel
  /** 0..1: Position des Tempo-Markers. */
  marker?: number | null
  hochrechnung?: number | null
  className?: string
  label?: string
}) {
  const r = rahmen && rahmen > 0 ? rahmen : null
  const pct = r ? Math.min(wert / r, 1) * 100 : 0
  const hPct = r && hochrechnung != null ? Math.min(hochrechnung / r, 1) * 100 : null
  const farbe = ampelFarbe(ampel)
  return (
    <div
      className={cn('relative h-2 w-full rounded-full bg-muted', className)}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={r ?? 0}
      aria-valuenow={wert}
    >
      {hPct != null && hPct > pct && (
        <div
          className="absolute inset-y-0 left-0 rounded-full opacity-25"
          style={{ width: `${hPct}%`, background: farbe }}
          aria-hidden
        />
      )}
      <div
        className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500"
        style={{ width: `${pct}%`, background: farbe }}
        aria-hidden
      />
      {marker != null && (
        <div
          className="absolute -top-1 -bottom-1 w-0.5 rounded-full bg-foreground/60"
          style={{ left: `calc(${Math.min(Math.max(marker, 0), 1) * 100}% - 1px)` }}
          title="Stand heute im Monat"
          aria-hidden
        />
      )}
    </div>
  )
}

/** Kleine Kennzahl-Kachel. */
export function Kennzahl({
  label, wert, sub, className, wertClassName,
}: { label: string; wert: React.ReactNode; sub?: React.ReactNode; className?: string; wertClassName?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('mt-1 text-xl font-semibold tabular-nums tracking-tight', wertClassName)}>{wert}</p>
      {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
    </div>
  )
}

/** Abschnittsüberschrift mit optionaler Aktion rechts. */
export function Abschnitt({
  titel, beschreibung, aktion, children, className,
}: { titel: string; beschreibung?: React.ReactNode; aktion?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('space-y-3', className)}>
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{titel}</h2>
          {beschreibung && <p className="mt-0.5 text-xs text-muted-foreground">{beschreibung}</p>}
        </div>
        {aktion}
      </div>
      {children}
    </section>
  )
}
