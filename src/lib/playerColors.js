import { useEffect, useState } from 'react'
import { supabase } from './supabase'

// Each player keeps one colour everywhere (names, graph lines, face-off cards), like the F1 app.
// Assigned in the order players were added, so a new player never changes anyone else's colour.
// Green and red are left out on purpose: they mean win and loss in this app.
export const PLAYER_PALETTE = [
  '#f59e0b', // amber   (Cody)
  '#3b82f6', // blue    (Tim, blue as in the F1 app)
  '#a78bfa', // violet  (Adam)
  '#ec4899', // pink    (Wolly)
  '#22d3ee', // cyan    (Matt)
  '#f97316', // orange  (Sara)
  '#cbd5e1', // silver  (Stu)
  '#fde047', // yellow  (Jayden)
  '#2dd4bf', // teal    (Callie)
  '#818cf8', // indigo
]

// players: [{ id, created_at }]
export function buildPlayerColors(players) {
  const ordered = [...players].sort((a, b) =>
    (a.created_at ?? '').localeCompare(b.created_at ?? '') || String(a.id).localeCompare(String(b.id)))
  return Object.fromEntries(ordered.map((p, i) => [p.id, PLAYER_PALETTE[i % PLAYER_PALETTE.length]]))
}

// For pages that don't load every player themselves: one shared fetch, then the same colours as everywhere else.

let cached = null
export function usePlayerColours() {
  const [colours, setColours] = useState(() => (cached && !cached.then ? cached : {}))
  useEffect(() => {
    if (cached && !cached.then) return
    if (!cached) {
      cached = supabase.from('players').select('id, created_at')
        .then(({ data }) => (cached = buildPlayerColors(data ?? [])))
    }
    let live = true
    Promise.resolve(cached).then(c => { if (live && c && !c.then) setColours(c) })
    return () => { live = false }
  }, [])
  return colours
}
