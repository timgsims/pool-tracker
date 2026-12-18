// Head-to-head between two chosen players, in the F1 app's style: a picker, two face-off cards,
// a side-by-side comparison, match-by-match bars, and the running head-to-head graph.
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts'
import Avatar from '../ui/Avatar'
import { formatDateShort } from '../../lib/dateUtils'
import { playNight } from '../../lib/playNight'

// Season matches between a and b, oldest first. matches: non-tournament, ascending.
export function pairMatches(matches, a, b) {
  return matches.filter(m =>
    (m.player1_id === a && m.player2_id === b) || (m.player1_id === b && m.player2_id === a))
}

// The pair who have played each other most (ties: the higher-rated pair). Returns [a, b] or [].
export function busiestPair(h2hData, standings) {
  const rank = id => standings.findIndex(s => s.player_id === id)
  const best = [...h2hData].sort((x, y) =>
    y.matches_played - x.matches_played ||
    (rank(x.player_a_id) + rank(x.player_b_id)) - (rank(y.player_a_id) + rank(y.player_b_id)))[0]
  if (!best) return standings.length >= 2 ? [standings[0].player_id, standings[1].player_id] : []
  return [best.player_a_id, best.player_b_id].sort((x, y) => rank(x) - rank(y))
}

function gamesWon(m, id) {
  if (m.games?.length) return m.games.filter(g => g.winner_id === id).length
  return m.winner_id === id ? 1 : 0
}

export function PairPicker({ players, nameMap, a, b, onChange }) {
  const opts = players.map(p => <option key={p.player_id} value={p.player_id}>{nameMap[p.player_id]}</option>)
  return (
    <div className="flex items-center gap-2">
      <select className="select flex-1" value={a} onChange={e => onChange(e.target.value === b ? [e.target.value, a] : [e.target.value, b])}
        aria-label="First player">{opts}</select>
      <span className="text-slate-500 text-sm font-semibold shrink-0">vs</span>
      <select className="select flex-1" value={b} onChange={e => onChange(e.target.value === a ? [b, e.target.value] : [a, e.target.value])}
        aria-label="Second player">{opts}</select>
    </div>
  )
}

function FaceCard({ id, name, colour, avatar, wins, standing, rank, leads }) {
  return (
    <div className="stat-tile flex-1 min-w-0 text-center py-5 px-3 border-2"
      style={{ borderColor: leads ? colour : 'transparent' }}>
      <div className="flex justify-center mb-2"><Avatar name={name} src={avatar} size="lg" /></div>
      <p className="font-bold text-lg truncate" style={{ color: colour }}>{name}</p>
      <p className="text-5xl font-extrabold tabular-nums leading-none mt-3" style={{ color: colour }}>{wins}</p>
      <p className="text-slate-500 text-xs mt-1">match{wins === 1 ? '' : 'es'} won</p>
      <p className="text-slate-400 text-sm mt-3">
        {standing ? (standing.isProvisional ? `Provisional · ~${standing.rating}` : `P${rank} · ${standing.rating}`) : '—'}
      </p>
    </div>
  )
}

// Two face-off cards, the comparison, and match-by-match bars.
export function FaceOff({ a, b, matches, standings, nameMap, colours, avatars, streaks }) {
  const meet = pairMatches(matches, a, b)
  const aW = meet.filter(m => m.winner_id === a).length
  const bW = meet.length - aW
  const established = standings.filter(s => !s.isProvisional)
  const st = id => standings.find(s => s.player_id === id)
  const rank = id => established.findIndex(s => s.player_id === id) + 1
  const sa = st(a), sb = st(b)
  const pct = s => (s && s.wins + s.losses ? Math.round(100 * s.wins / (s.wins + s.losses)) : null)
  const stk = id => streaks[id]?.count ? `${streaks[id].type}${streaks[id].count}` : '—'
  const stkVal = id => streaks[id]?.count ? (streaks[id].type === 'W' ? streaks[id].count : -streaks[id].count) : 0

  const rows = [
    ['Matches won', aW, bW, aW, bW],
    ['Games won', meet.reduce((n, m) => n + gamesWon(m, a), 0), meet.reduce((n, m) => n + gamesWon(m, b), 0)],
    ['Season win %', pct(sa) != null ? `${pct(sa)}%` : '—', pct(sb) != null ? `${pct(sb)}%` : '—', pct(sa) ?? -1, pct(sb) ?? -1],
    ['Rating', sa?.rating ?? '—', sb?.rating ?? '—', sa?.rating ?? 0, sb?.rating ?? 0],
    ['Current streak', stk(a), stk(b), stkVal(a), stkVal(b)],
  ].map(([label, av, bv, an = av, bn = bv]) => ({ label, av, bv, aBetter: an > bn, bBetter: bn > an }))

  const last = meet[meet.length - 1]
  return (
    <div className="space-y-6">
      <div className="flex items-stretch gap-3">
        <FaceCard id={a} name={nameMap[a]} colour={colours[a]} avatar={avatars[a]} wins={aW} standing={sa} rank={rank(a)} leads={aW > bW} />
        <div className="self-center text-slate-500 font-bold text-sm shrink-0">vs</div>
        <FaceCard id={b} name={nameMap[b]} colour={colours[b]} avatar={avatars[b]} wins={bW} standing={sb} rank={rank(b)} leads={bW > aW} />
      </div>
      <p className="text-center text-slate-500 text-sm -mt-2">
        {meet.length === 0 ? 'They haven’t played each other this season'
          : `${meet.length} match${meet.length === 1 ? '' : 'es'} this season · last played ${formatDateShort(last.played_at)}, ${nameMap[last.winner_id]} won`}
      </p>

      <div>
        <p className="section-header">Season stats</p>
        <div className="grid grid-cols-[1fr_auto_1fr] gap-2 items-center">
          {rows.map(r => (
            <Row key={r.label} {...r} ca={colours[a]} cb={colours[b]} />
          ))}
        </div>
      </div>

      {meet.length > 0 && (
        <div>
          <p className="section-header">Match by match</p>
          <div className="card px-4 py-1">
            {[...meet].reverse().map(m => {
              const ga = gamesWon(m, a), gb = gamesWon(m, b)
              const max = Math.max(2, ga, gb)
              return (
                <div key={m.id} className="grid grid-cols-[1fr_4.5rem_1fr] items-center gap-3 py-3 border-t border-pool-border/50 first:border-t-0">
                  <Bar value={ga} max={max} colour={colours[a]} won={m.winner_id === a} align="right" />
                  <span className="text-slate-500 text-xs text-center">{formatDateShort(m.played_at)}</span>
                  <Bar value={gb} max={max} colour={colours[b]} won={m.winner_id === b} align="left" />
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

function Row({ label, av, bv, aBetter, bBetter, ca, cb }) {
  const tile = 'stat-tile py-3 text-center text-lg font-bold tabular-nums border-2'
  return (
    <>
      <div className={tile} style={{ borderColor: aBetter ? ca : 'transparent' }}>{av}</div>
      <div className="text-slate-500 text-sm text-center px-1 whitespace-nowrap">{label}</div>
      <div className={tile} style={{ borderColor: bBetter ? cb : 'transparent' }}>{bv}</div>
    </>
  )
}

function Bar({ value, max, colour, won, align }) {
  return (
    <div className={`flex flex-col gap-1.5 ${align === 'right' ? 'items-end' : 'items-start'}`}>
      <span className="text-xl font-bold tabular-nums leading-none" style={{ color: won ? colour : '#64748b' }}>{value}</span>
      <div className="h-2.5 rounded-full" style={{ width: `${Math.max(6, 100 * value / max)}%`, background: colour, opacity: won ? 1 : 0.35 }} />
    </div>
  )
}

// Running head-to-head: each player's wins against the other, meeting by meeting.
export function H2HGraph({ a, b, matches, nameMap, colours }) {
  const meet = pairMatches(matches, a, b)
  if (meet.length === 0) {
    return <p className="text-slate-500 text-sm text-center py-8">{nameMap[a]} and {nameMap[b]} haven’t played each other this season.</p>
  }
  let wa = 0, wb = 0, lastNight = null
  const data = [{ n: 0, date: 'Start', a: 0, b: 0 }]
  meet.forEach(m => {   // one point per game night, for a smooth curve
    if (m.winner_id === a) wa++; else wb++
    const night = playNight(m.played_at)
    if (night === lastNight) Object.assign(data[data.length - 1], { a: wa, b: wb })
    else { lastNight = night; data.push({ n: data.length, date: formatDateShort(m.played_at), a: wa, b: wb }) }
  })
  const lead = wa === wb ? `All square at ${wa}–${wb}` : `${nameMap[wa > wb ? a : b]} leads ${Math.max(wa, wb)}–${Math.min(wa, wb)}`
  return (
    <div>
      <p className="text-slate-300 text-sm mb-3"><span className="font-semibold">{lead}</span>
        <span className="text-slate-500"> · {meet.length} match{meet.length === 1 ? '' : 'es'}</span></p>
      <ResponsiveContainer width="100%" height={240}>
        <LineChart data={data} margin={{ top: 8, right: 12, left: -8, bottom: 6 }}>
          <CartesianGrid stroke="#242424" vertical={false} />
          <XAxis dataKey="n" type="number" domain={[0, data.length - 1]} allowDecimals={false}
            tick={{ fill: '#64748b', fontSize: 11 }} tickLine={false} axisLine={{ stroke: '#2a2a2a' }} />
          <YAxis allowDecimals={false} tick={{ fill: '#64748b', fontSize: 11 }} tickLine={false} axisLine={false} width={36} />
          <Tooltip content={({ active, payload }) => active && payload?.length ? (
            <div className="bg-pool-elevated border border-pool-border rounded-lg px-3 py-2 text-xs shadow-lg">
              <p className="text-slate-400 mb-1">{payload[0].payload.n ? `Night ${payload[0].payload.n} · ${payload[0].payload.date}` : 'Start'}</p>
              <p style={{ color: colours[a] }}>{nameMap[a]}: {payload[0].payload.a}</p>
              <p style={{ color: colours[b] }}>{nameMap[b]}: {payload[0].payload.b}</p>
            </div>) : null} />
          <Line type="basis" dataKey="a" stroke={colours[a]} strokeWidth={2.5} dot={false} activeDot={{ r: 5 }} isAnimationActive={false} />
          <Line type="basis" dataKey="b" stroke={colours[b]} strokeWidth={2.5} dot={false} activeDot={{ r: 5 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      <p className="text-slate-600 text-xs text-center mt-1">Matches between them, in order played</p>
    </div>
  )
}
