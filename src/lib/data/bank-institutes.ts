/**
 * Lesezugriff auf das Bankenverzeichnis (public.bank_institutes, oeffentliche Referenzdaten, RLS: lesen fuer Angemeldete).
 * Logik (IBAN, Normalisierung, Sortierung) in src/lib/fints/institute.ts; Konzept docs/bankensuche.md.
 */
import { createClient } from '@/lib/supabase/server'
import { deuteSuche, sortiereTreffer, type BankGruppe, type Institut } from '@/lib/fints/institute'
import { lies } from './lies'

const SPALTEN = 'blz, name, city, bic, fints_url, fints_blz, bank_group, merged'

type Zeile = {
  blz: string; name: string; city: string | null; bic: string | null
  fints_url: string | null; fints_blz: string | null; bank_group: string | null; merged: boolean
}

function zuInstitut(z: Zeile): Institut {
  return {
    blz: z.blz, name: z.name, ort: z.city, bic: z.bic, fintsUrl: z.fints_url, fintsBlz: z.fints_blz,
    gruppe: (z.bank_group as BankGruppe | null) ?? null, fusioniert: z.merged,
  }
}

export interface Suchergebnis {
  treffer: Institut[]
  /** Hinweis fuer die Anzeige, z. B. Tippfehler in der IBAN oder „BLZ unbekannt“. */
  hinweis: string | null
}

const MAX_TREFFER = 12

export async function sucheInstitute(eingabe: string): Promise<Suchergebnis> {
  const anfrage = deuteSuche(eingabe)
  if (anfrage.art === 'leer') return { treffer: [], hinweis: null }
  if (anfrage.art === 'fehler') return { treffer: [], hinweis: anfrage.text }

  const supabase = await createClient()
  if (anfrage.art === 'blz') {
    const zeilen = await lies(supabase.from('bank_institutes').select(SPALTEN).eq('blz', anfrage.blz).limit(1), 'bank_institutes')
    if (zeilen.length === 0) {
      return { treffer: [], hinweis: `Zur BLZ ${anfrage.blz} kennt das Verzeichnis keine Bank. Bitte nach dem Namen suchen.` }
    }
    return { treffer: zeilen.map(zuInstitut), hinweis: null }
  }

  // Alle Begriffe muessen vorkommen. deuteSuche laesst nur [a-z0-9] durch, ILIKE-Sonderzeichen sind ausgeschlossen.
  let q = supabase.from('bank_institutes').select(SPALTEN)
  for (const b of anfrage.begriffe) q = q.ilike('search_text', `%${b}%`)
  const zeilen = await lies(q.limit(60), 'bank_institutes')
  const treffer = sortiereTreffer(zeilen.map(zuInstitut), anfrage.begriffe).slice(0, MAX_TREFFER)
  return { treffer, hinweis: treffer.length === 0 ? 'Keine Bank gefunden. Am einfachsten: die IBAN eines Kontos einfügen.' : null }
}

/** Ein Institut per BLZ (fuer den Server-Check: die URL kommt aus dem Verzeichnis, nie vom Browser). */
export async function ladeInstitut(blz: string): Promise<Institut | null> {
  const supabase = await createClient()
  const zeilen = await lies(supabase.from('bank_institutes').select(SPALTEN).eq('blz', blz).limit(1), 'bank_institutes')
  return zeilen[0] ? zuInstitut(zeilen[0]) : null
}
