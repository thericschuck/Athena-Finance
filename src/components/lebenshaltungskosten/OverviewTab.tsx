'use client'

import { ArrowRight, FileText, Link2, PiggyBank, TrendingDown, TrendingUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LeerZustand } from '@/components/leer/LeerZustand'
import { useFormat } from '@/lib/hooks/use-format'
import { cn } from '@/lib/utils'
import type { KategorieZeile, Uebersicht } from '@/lib/budget/rechnen'
import { Abschnitt, AmpelPill, FortschrittsBalken, ampelFarbe } from './budget-ui'

export type BudgetTab = 'übersicht' | 'kategorien' | 'vertraege' | 'einstellungen'

interface Props {
  uebersicht: Uebersicht
  heute: string
  kategorieNamen: Record<string, string>
  onTab?: (t: BudgetTab) => void
}

const FARBE = {
  fix: 'var(--chart-cat-1)',
  variabel: 'var(--chart-cat-4)',
  puffer: 'var(--chart-cat-3)',
  sparen: 'var(--chart-cat-2)',
}

export function OverviewTab({ uebersicht: u, heute, kategorieNamen, onTab }: Props) {
  const { fmtBetragEuro: fmt } = useFormat()
  const k = u.kalkulation
  const fixVertraege = u.vertraege.filter(v => v.zaehlt && v.art === 'fix')
  const sparVertraege = u.vertraege.filter(v => v.zaehlt && v.art === 'sparen')
  const anzahlPosten = u.kategorien.reduce((s, c) => s + c.anzahlPosten, 0)

  if (anzahlPosten === 0 && fixVertraege.length === 0) {
    return (
      <LeerZustand
        icon={PiggyBank}
        titel="Noch nichts im Budget"
        text="Das Budget rechnet aus deinen Fixkosten (Verträge) und variablen Kosten (Posten wie Lebensmittel) das Mindestgehalt aus und vergleicht es mit deinen echten Ausgaben."
        aktionNode={onTab ? <Button type="button" onClick={() => onTab('kategorien')}>Posten anlegen</Button> : undefined}
        sekundaer={{ label: 'Verträge anlegen', href: '/finance/contracts' }}
      />
    )
  }

  const segmente = [
    { key: 'fix', label: 'Fixkosten', wert: k.fixkosten, farbe: FARBE.fix,
      detail: `${fixVertraege.length} ${fixVertraege.length === 1 ? 'Vertrag' : 'Verträge'}` },
    { key: 'variabel', label: 'Variable Kosten', wert: k.variabel, farbe: FARBE.variabel,
      detail: `${anzahlPosten} Posten` },
    { key: 'puffer', label: 'Puffer', wert: k.puffer, farbe: FARBE.puffer,
      detail: `${fmtPct(k.ziel.buffer_pct)} auf variable Kosten` },
    { key: 'sparen', label: 'Sparen', wert: k.sparen, farbe: FARBE.sparen,
      detail: k.sparenFest >= k.sparenQuote && k.sparenFest > 0
        ? `${sparVertraege.length} ${sparVertraege.length === 1 ? 'Sparvertrag' : 'Sparverträge'}, über der Quote von ${fmtPct(k.ziel.savings_pct)}`
        : `Quote ${fmtPct(k.ziel.savings_pct)}${k.sparenFest > 0 ? ` · davon ${fmt(k.sparenFest)} per Vertrag` : ''}` },
  ]

  const monatsName = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(new Date(`${heute}T12:00:00`))
  const ek = u.einkommen
  const m = u.monat

  return (
    <div className="space-y-8">
      {/* ── Mindestgehalt ─────────────────────────────────────────────── */}
      <div className="grid overflow-hidden rounded-xl border border-border bg-card lg:grid-cols-5">
        <div className="space-y-6 p-6 lg:col-span-2 lg:border-r lg:border-border">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Mindestgehalt netto</p>
            <p className="mt-2 text-4xl font-semibold tabular-nums tracking-tight">{fmt(k.netto)}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              pro Monat · brutto ca. <span className="font-medium tabular-nums text-foreground">{fmt(k.brutto)}</span>
            </p>
          </div>

          {ek ? (
            <div className="space-y-2.5 rounded-lg bg-muted/40 p-4">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-xs text-muted-foreground">
                  Ø Nettoeinkommen ({ek.monate} {ek.monate === 1 ? 'Monat' : 'Monate'})
                </span>
                <span className="text-sm font-semibold tabular-nums">{fmt(ek.schnitt)}</span>
              </div>
              <FortschrittsBalken
                wert={ek.schnitt}
                rahmen={k.netto}
                ampel={ek.deckung == null ? 'neutral' : ek.deckung >= 1 ? 'gruen' : ek.deckung >= 0.85 ? 'gelb' : 'rot'}
                label="Einkommen gegen Mindestgehalt"
              />
              <p className="flex items-center gap-1.5 text-xs">
                {ek.spielraum >= 0
                  ? <TrendingUp className="size-3.5 text-success" aria-hidden />
                  : <TrendingDown className="size-3.5 text-danger" aria-hidden />}
                <span className={cn('font-medium tabular-nums', ek.spielraum >= 0 ? 'text-success' : 'text-danger')}>
                  {ek.spielraum >= 0 ? '+' : '−'}{fmt(Math.abs(ek.spielraum))}
                </span>
                <span className="text-muted-foreground">
                  {ek.spielraum >= 0 ? 'Spielraum pro Monat' : 'fehlen pro Monat'}
                  {ek.deckung != null && ` · ${Math.round(ek.deckung * 100)} % gedeckt`}
                </span>
              </p>
            </div>
          ) : (
            <p className="rounded-lg bg-muted/40 p-4 text-xs text-muted-foreground">
              Noch keine Einnahmen der letzten Monate gebucht: der Vergleich mit deinem Einkommen erscheint, sobald Buchungen da sind.
            </p>
          )}
        </div>

        <div className="space-y-4 p-6 lg:col-span-3">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">So setzt es sich zusammen</p>
          <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            {segmente.filter(s => s.wert > 0).map(s => (
              <div key={s.key} style={{ width: `${(s.wert / Math.max(k.netto, 1e-9)) * 100}%`, background: s.farbe }} className="h-full" />
            ))}
          </div>
          <dl className="divide-y divide-border text-sm">
            {segmente.map(s => (
              <div key={s.key} className="flex items-center gap-3 py-2">
                <span className="size-2.5 shrink-0 rounded-sm" style={{ background: s.farbe }} aria-hidden />
                <dt className="min-w-0 flex-1">
                  <span className="font-medium">{s.label}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{s.detail}</span>
                </dt>
                <dd className="tabular-nums">{fmt(s.wert)}</dd>
              </div>
            ))}
            <div className="flex items-center gap-3 py-2 font-semibold">
              <span className="size-2.5 shrink-0" />
              <dt className="flex-1">Netto-Mindestgehalt</dt>
              <dd className="tabular-nums">{fmt(k.netto)}</dd>
            </div>
            <div className="flex items-center gap-3 py-2 text-muted-foreground">
              <span className="size-2.5 shrink-0" />
              <dt className="flex-1">+ Steuern & Abgaben <span className="text-xs">({fmtPct(k.ziel.tax_pct)} Planwert)</span></dt>
              <dd className="tabular-nums">{fmt(k.steuer)}</dd>
            </div>
            <div className="flex items-center gap-3 py-2 font-semibold">
              <span className="size-2.5 shrink-0" />
              <dt className="flex-1">Brutto-Mindestgehalt</dt>
              <dd className="tabular-nums">{fmt(k.brutto)}</dd>
            </div>
          </dl>
        </div>
      </div>

      {/* ── Laufender Monat ───────────────────────────────────────────── */}
      <Abschnitt
        titel={`${monatsName}`}
        beschreibung={`Tag ${m.tag} von ${m.tageImMonat} · echte private Ausgaben gegen den Plan (Fixkosten + variable Kosten)`}
      >
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
            <div>
              <p className="text-xs text-muted-foreground">Ausgegeben</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight" style={{ color: ampelFarbe(m.ampel) }}>
                {fmt(m.ist)}
                <span className="ml-2 text-sm font-normal text-muted-foreground">von {fmt(m.plan)}</span>
              </p>
            </div>
            <AmpelPill ampel={m.ampel} label={m.plan > 0 ? undefined : 'kein Plan'} />
          </div>
          <FortschrittsBalken
            className="mt-4"
            wert={m.ist}
            rahmen={m.plan}
            ampel={m.ampel}
            marker={m.anteil}
            hochrechnung={m.hochrechnung}
            label="Ausgaben im laufenden Monat"
          />
          <p className="mt-3 text-xs text-muted-foreground">
            {m.hochrechnung != null ? (
              <>
                Beim aktuellen Tempo ca. <span className="font-medium tabular-nums text-foreground">{fmt(m.hochrechnung)}</span>{' '}bis Monatsende (Fixkosten nach Abbuchungstermin, Rest im Tagestempo)
                {m.plan > 0 && (m.hochrechnung > m.plan
                  ? <> — <span className="font-medium text-danger tabular-nums">{fmt(m.hochrechnung - m.plan)}</span> über Plan.</>
                  : <> — <span className="font-medium text-success tabular-nums">{fmt(m.plan - m.hochrechnung)}</span> Luft.</>)}
                {' '}Der Strich zeigt, wo du heute anteilig stehen dürftest ({fmt(m.sollBisHeute)}).
              </>
            ) : (
              <>Die Hochrechnung startet ab dem 5. Tag des Monats.</>
            )}
          </p>
        </div>
      </Abschnitt>

      {/* ── Kategorien ────────────────────────────────────────────────── */}
      <Abschnitt
        titel="Kategorien"
        beschreibung="Plan aus Posten und zugeordneten Verträgen, Ist aus den Buchungen dieses Monats"
        aktion={onTab && (
          <Button variant="ghost" size="sm" onClick={() => onTab('kategorien')}>
            Bearbeiten <ArrowRight className="size-3.5" />
          </Button>
        )}
      >
        {u.kategorien.length === 0 ? (
          <p className="text-sm text-muted-foreground">Noch keine Kategorien angelegt.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {u.kategorien.map(c => (
              <KategorieKarte key={c.id} k={c} anteil={m.anteil} kategorieNamen={kategorieNamen} fmt={fmt} onTab={onTab} />
            ))}
          </div>
        )}
      </Abschnitt>

      {/* ── Fixkosten ohne Kategorie ──────────────────────────────────── */}
      {u.fixOhneKategorie.length > 0 && (
        <Abschnitt
          titel="Weitere Fixkosten"
          beschreibung="Verträge im Budget ohne Budgetkategorie — zählen voll ins Mindestgehalt"
          aktion={onTab && (
            <Button variant="ghost" size="sm" onClick={() => onTab('vertraege')}>
              Verträge verwalten <ArrowRight className="size-3.5" />
            </Button>
          )}
        >
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {u.fixOhneKategorie.map(v => (
              <li key={v.vertrag.id} className="flex items-center gap-3 px-4 py-2.5">
                <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-sm">{v.vertrag.name}</span>
                <span className="text-sm tabular-nums">{fmt(v.monatlich)}</span>
              </li>
            ))}
          </ul>
        </Abschnitt>
      )}
    </div>
  )
}

function fmtPct(n: number): string {
  return `${Number.isInteger(n) ? n : n.toFixed(1).replace('.', ',')} %`
}

function KategorieKarte({
  k, anteil, kategorieNamen, fmt, onTab,
}: {
  k: KategorieZeile
  anteil: number
  kategorieNamen: Record<string, string>
  fmt: (n: number) => string
  onTab?: (t: BudgetTab) => void
}) {
  const quelle = k.zuordnung ? kategorieNamen[k.zuordnung.kategorieId] : null
  return (
    <div className="card-hover flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-lg" aria-hidden>
          {k.icon ?? '📦'}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{k.name}</p>
          <p className="text-xs text-muted-foreground">
            Plan {fmt(k.plan)}
            {k.limit != null && <> · Limit {fmt(k.limit)}</>}
          </p>
          {k.limit != null && k.plan > k.limit && (
            <p className="mt-0.5 text-[11px] text-danger">Plan liegt {fmt(k.plan - k.limit)} über dem Limit</p>
          )}
        </div>
        {k.ist != null && <AmpelPill ampel={k.ampel} />}
      </div>

      {k.ist != null ? (
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="font-semibold tabular-nums">{fmt(k.ist)}</span>
            <span className="text-xs tabular-nums text-muted-foreground">
              {k.rahmen != null ? `von ${fmt(k.rahmen)}` : 'kein Rahmen'}
            </span>
          </div>
          <FortschrittsBalken
            wert={k.ist}
            rahmen={k.rahmen}
            ampel={k.ampel}
            marker={k.rahmen != null ? anteil : null}
            hochrechnung={k.hochrechnung}
            label={`${k.name}: Ist gegen Rahmen`}
          />
          {k.hochrechnung != null && k.rahmen != null && (
            <p className="text-[11px] tabular-nums text-muted-foreground">Hochrechnung {fmt(k.hochrechnung)}</p>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onTab?.('kategorien')}
          className="flex items-center gap-1.5 self-start text-left text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          <Link2 className="size-3.5" aria-hidden />
          Mit Buchungskategorie verknüpfen, um das Ist zu sehen
        </button>
      )}

      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2.5 text-[11px] text-muted-foreground">
        <span>{k.anzahlPosten} Posten · {fmt(k.posten)}</span>
        {k.anzahlVertraege > 0 && <span>{k.anzahlVertraege} {k.anzahlVertraege === 1 ? 'Vertrag' : 'Verträge'} · {fmt(k.vertraege)}</span>}
        {quelle && (
          <span className="ml-auto truncate" title={k.zuordnung?.art === 'name' ? 'automatisch über den Namen zugeordnet' : 'verknüpft'}>
            Ist: {quelle}{k.zuordnung?.art === 'name' ? ' (auto)' : ''}
          </span>
        )}
      </div>
    </div>
  )
}
