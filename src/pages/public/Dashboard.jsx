import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { buildDisplayNames } from '../../lib/nameUtils'
import { computeEloRatings, buildEloStandings } from '../../lib/eloUtils'
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, ResponsiveContainer,
} from 'recharts'
import Avatar from '../../components/ui/Avatar'
import { buildPlayerColors } from '../../lib/playerColors'
import BracketView from '../../components/tournament/BracketView'
import { playNight } from '../../lib/playNight'

const NZ_TZ = 'Pacific/Auckland'

function matchTimestamp(iso) {
  const d = new Date(iso)
  const date = d.toLocaleDateString('en-NZ', { timeZone: NZ_TZ, day: 'numeric', month: 'short' })
  const time = d.toLocaleTimeString('en-GB', { timeZone: NZ_TZ, hour: '2-digit', minute: '2-digit' })
  return `${date} · ${time}`
}

const SLIDE_MS = 15000
const REFRESH_MS = 60000

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getBracketRoundName(roundNumber, totalRounds) {
  const fromEnd = totalRounds - roundNumber
  if (fromEnd === 0) return 'Final'
  if (fromEnd === 1) return 'Semi-Final'
  if (fromEnd === 2) return 'Quarter-Final'
  return `Round ${roundNumber}`
}

function computeStandings(participantIds, matches) {
  const stats = {}
  for (const pid of participantIds) stats[pid] = { wins: 0, losses: 0 }
  for (const m of matches) {
    if (!m.winner_id) continue
    const loserId = m.winner_id === m.player1_id ? m.player2_id : m.player1_id
    if (stats[m.winner_id] !== undefined) stats[m.winner_id].wins++
    if (stats[loserId] !== undefined) stats[loserId].losses++
  }
  return stats
}

// matches must be descending (most-recent first) as returned by the query
function computeSeasonStats(matches, pid) {
  const pm = matches.filter(m => m.player1_id === pid || m.player2_id === pid)
  if (!pm.length) return null
  const ascending = [...pm].sort((a, b) => a.played_at.localeCompare(b.played_at))
  const wins = ascending.filter(m => m.winner_id === pid).length
  const total = ascending.length
  let curW = 0, maxW = 0
  for (const m of ascending) {
    if (m.winner_id === pid) { curW++; if (curW > maxW) maxW = curW } else curW = 0
  }
  let comebacks = 0
  for (const m of ascending) {
    if (m.winner_id !== pid || m.format !== 'best_of_3' || !m.games?.length) continue
    const sorted = [...m.games].sort((a, b) => a.game_number - b.game_number)
    if (sorted[0]?.winner_id !== pid) comebacks++
  }
  const lastTen = pm.slice(0, 10).map(m => m.winner_id === pid ? 'W' : 'L')
  return { total, wins, losses: total - wins, winRate: total > 0 ? wins / total : 0, maxWin: maxW, comebacks, lastTen }
}

function getMatchDisplay(m, nameMap) {
  const n1 = nameMap[m.player1_id] ?? ''
  const n2 = nameMap[m.player2_id] ?? ''
  const p1First = n1.localeCompare(n2) <= 0
  const leftId = p1First ? m.player1_id : m.player2_id
  const rightId = p1First ? m.player2_id : m.player1_id
  const leftWon = m.winner_id === leftId
  const isBo3 = m.format === 'best_of_3'
  const games = [...(m.games ?? [])].sort((a, b) => (a.game_number ?? 0) - (b.game_number ?? 0))
  const leftScore = games.filter(g => g.winner_id === leftId).length
  const rightScore = games.filter(g => g.winner_id === rightId).length
  const gameSeq = isBo3 && games.length
    ? games.map(g => g.winner_id === leftId ? 'W' : 'L').join('-')
    : null
  const rightSeq = gameSeq
    ? gameSeq.split('-').map(r => r === 'W' ? 'L' : 'W').join('-')
    : null
  return { leftId, rightId, leftWon, rightWon: !leftWon, leftScore, rightScore, isBo3, gameSeq, rightSeq }
}

function LastTenBadges({ results }) {
  if (!results?.length) return <span className="text-slate-700 text-2xl">—</span>
  return (
    <div className="flex gap-1">
      {results.map((r, i) => (
        <span
          key={i}
          className={`w-9 h-9 flex items-center justify-center rounded text-sm font-bold ${
            r === 'W'
              ? 'bg-green-900/50 text-pool-win border border-green-800/60'
              : 'bg-red-900/50 text-pool-loss border border-red-900/60'
          }`}
        >
          {r}
        </span>
      ))}
    </div>
  )
}

// ─── Shared header ────────────────────────────────────────────────────────────
// Design refresh (Dec 2026), after the F1 app: icon tile, small app name over a big title, a pill, the clock.

function ViewHeader({ title, subtitle, clock, pill }) {
  return (
    <div className="flex items-center justify-between mb-7 shrink-0">
      <div className="flex items-center gap-5">
        <span className="w-16 h-16 rounded-2xl bg-pool-card border border-white/[0.06] flex items-center justify-center shrink-0">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="w-11 h-11 rounded-lg" />
        </span>
        <div>
          <p className="text-slate-400 text-lg font-semibold">8-Ball Pool Tracker · <span className="text-green-400">{subtitle}</span></p>
          <h2 className="text-5xl font-bold text-slate-100 leading-tight">{title}</h2>
        </div>
      </div>
      <div className="flex items-center gap-6">
        {pill && (
          <span className="text-slate-300 text-xl bg-pool-card border border-white/[0.06] rounded-full px-5 py-2">{pill}</span>
        )}
        {clock && <p className="text-slate-300 text-6xl font-bold tabular-nums">{clock}</p>}
      </div>
    </div>
  )
}

function useClock() {
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  )
  useEffect(() => {
    const t = setInterval(() =>
      setClock(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))
    , 10000)
    return () => clearInterval(t)
  }, [])
  return clock
}

function BigTile({ big, label }) {
  return (
    <div className="stat-tile px-7 py-5 min-w-0">
      <p className="text-5xl font-bold text-slate-100 tabular-nums truncate leading-tight">{big}</p>
      <p className="text-slate-400 text-xl mt-1 truncate">{label}</p>
    </div>
  )
}

const Name = ({ id, nameMap, colours, dim, className = '' }) => (
  <span className={`font-bold truncate ${className}`} style={{ color: colours?.[id] ?? '#e2e8f0', opacity: dim ? 0.55 : 1 }}>
    {nameMap[id] ?? '—'}
  </span>
)

function GameChips({ seq }) {
  if (!seq) return null
  return (
    <span className="flex gap-1.5">
      {seq.split('-').map((r, i) => (
        <span key={i} className={`w-3 h-3 rounded-full ${r === 'W' ? 'bg-pool-win' : 'bg-pool-loss/70'}`} />
      ))}
    </span>
  )
}

// ─── Bo3 views ────────────────────────────────────────────────────────────────

function ResultCard({ m, nameMap, avatarMap, colours, timeOnly }) {
  const { leftId, rightId, leftWon, rightWon, leftScore, rightScore, isBo3, gameSeq, rightSeq } = getMatchDisplay(m, nameMap)
  return (
            <div className="card px-8 py-4 flex flex-col justify-center gap-2 min-h-0">
              <div className="flex items-center justify-between text-slate-500 text-lg">
                <span>{timeOnly ? matchTimestamp(m.played_at).split(' · ')[1] : matchTimestamp(m.played_at)}</span>
                <span>{isBo3 ? 'Best of 3' : 'Single game'}</span>
              </div>
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-6">
                <div className="flex items-center gap-4 justify-end min-w-0">
                  <div className="flex flex-col items-end min-w-0">
                    <Name id={leftId} nameMap={nameMap} colours={colours} dim={!leftWon} className="text-3xl" />
                    <GameChips seq={isBo3 ? gameSeq : null} />
                  </div>
                  <Avatar name={nameMap[leftId]} src={avatarMap?.[leftId]} size="xl" className={leftWon ? '' : 'opacity-60'} />
                </div>
                <div className="text-5xl font-extrabold tabular-nums whitespace-nowrap">
                  <span className={leftWon ? 'text-slate-100' : 'text-slate-600'}>{isBo3 ? leftScore : leftWon ? 1 : 0}</span>
                  <span className="text-slate-700 mx-2">–</span>
                  <span className={rightWon ? 'text-slate-100' : 'text-slate-600'}>{isBo3 ? rightScore : rightWon ? 1 : 0}</span>
                </div>
                <div className="flex items-center gap-4 min-w-0">
                  <Avatar name={nameMap[rightId]} src={avatarMap?.[rightId]} size="xl" className={rightWon ? '' : 'opacity-60'} />
                  <div className="flex flex-col items-start min-w-0">
                    <Name id={rightId} nameMap={nameMap} colours={colours} dim={!rightWon} className="text-3xl" />
                    <GameChips seq={isBo3 ? rightSeq : null} />
                  </div>
                </div>
              </div>
            </div>
  )
}

function RecentResultsView({ matches, nameMap, avatarMap, colours }) {
  const clock = useClock()
  const recent = matches.slice(0, 10)

  return (
    <div className="h-full px-14 py-10 flex flex-col">
      <ViewHeader title="Recent Results" subtitle="Latest matches" clock={clock} pill={`Last ${recent.length} matches`} />
      <div className="grid grid-cols-2 grid-rows-5 gap-4 flex-1 min-h-0">
        {recent.map(m => <ResultCard key={m.id} m={m} nameMap={nameMap} avatarMap={avatarMap} colours={colours} />)}
        {recent.length === 0 && (
          <div className="col-span-2 row-span-5 flex items-center justify-center">
            <p className="text-slate-600 text-3xl">No recent matches</p>
          </div>
        )}
      </div>
    </div>
  )
}

// One table for Today and the Season: rows keep a fixed height (no stretching when only two have played)
function StandingsTable({ rows, nameMap, avatarMap, colours, ratingMap, lastLabel, fullNames }) {
  const th = 'py-4 text-slate-500 text-base font-semibold uppercase tracking-widest'
  return (
    <div className="card overflow-hidden min-h-0">
      <table className="w-full">
        <thead>
          <tr className="border-b border-pool-border">
            <th className={`pl-8 pr-4 text-left ${th} w-16`}>#</th>
            <th className={`pl-2 text-left ${th}`}>Player</th>
            <th className={`text-center ${th} w-20`}>P</th>
            <th className={`text-center ${th} w-20`}>W</th>
            <th className={`text-center ${th} w-20`}>L</th>
            <th className={`text-center ${th} w-28`}>W%</th>
            <th className={`text-center ${th} w-28`}>Rating</th>
            <th className={`text-center ${th} w-24`}>Best</th>
            <th className={`text-center ${th} w-36`}>Comebacks</th>
            <th className={`pr-8 text-right ${th}`}>
              {lastLabel} <span className="text-slate-600 font-normal normal-case tracking-normal text-sm">← recent</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const s = ratingMap[r.id]
            return (
              <tr key={r.id} className="border-b border-pool-border/30 last:border-0 h-[70px]">
                <td className="pl-8 pr-4 text-slate-500 text-2xl tabular-nums">
                  {i === 0 && !s?.isProvisional && r.wins > 0 ? '👑' : i + 1}
                </td>
                <td className="pl-2">
                  <div className="flex items-center gap-4">
                    <Avatar name={nameMap[r.id]} src={avatarMap?.[r.id]} size="lg" />
                    <span className="text-3xl font-bold" style={{ color: colours[r.id] }}>{fullNames?.[r.id] ?? nameMap[r.id]}</span>
                  </div>
                </td>
                <td className="text-center text-2xl text-slate-400 tabular-nums">{r.total ?? '—'}</td>
                <td className="text-center text-2xl win-text font-bold tabular-nums">{r.wins ?? 0}</td>
                <td className="text-center text-2xl loss-text tabular-nums">{r.losses ?? 0}</td>
                <td className="text-center text-2xl text-slate-300 tabular-nums">{r.total ? `${Math.round(r.winRate * 100)}%` : '—'}</td>
                <td className="text-center text-2xl tabular-nums">
                  {s ? (s.isProvisional ? <span className="text-slate-600">~{s.rating}</span> : <span className="text-slate-100">{s.rating}</span>) : <span className="text-slate-700">—</span>}
                </td>
                <td className="text-center text-2xl tabular-nums">
                  {r.maxWin > 0 ? <span className="win-text">W{r.maxWin}</span> : <span className="text-slate-700">—</span>}
                </td>
                <td className="text-center text-2xl text-slate-300 tabular-nums">
                  {r.comebacks > 0 ? r.comebacks : <span className="text-slate-700">—</span>}
                </td>
                <td className="pr-8"><div className="flex justify-end"><LastTenBadges results={r.lastTen} /></div></td>
              </tr>
            )
          })}
          {rows.length === 0 && (
            <tr><td colSpan={10} className="text-center py-16 text-slate-600 text-3xl">No matches today yet</td></tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

function DayLeaderboardView({ todayMatches, nameMap, avatarMap, standings, colours }) {
  const clock = useClock()
  const ratingMap = Object.fromEntries((standings ?? []).map(s => [s.player_id, s]))
  const playerIds = [...new Set(todayMatches.flatMap(m => [m.player1_id, m.player2_id]))]
  const rows = playerIds
    .map(id => ({ id, ...computeSeasonStats(todayMatches, id) }))
    .filter(r => r.total > 0)
    .sort((a, b) => b.wins - a.wins || a.losses - b.losses)
  const last = todayMatches[0]
  const hot = [...rows].sort((a, b) => b.maxWin - a.maxWin)[0]
  const today = new Date().toLocaleDateString('en-NZ', { timeZone: NZ_TZ, weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <div className="h-full px-14 py-10 flex flex-col">
      <ViewHeader title="Today's Standings" subtitle="Day leaderboard" clock={clock} pill={today} />
      <div className="grid grid-cols-4 gap-4 mb-6 shrink-0">
        <BigTile big={todayMatches.length} label="Matches today" />
        <BigTile big={rows[0] ? <Name id={rows[0].id} nameMap={nameMap} colours={colours} /> : '—'} label={rows[0] ? `Leading today · ${rows[0].wins}–${rows[0].losses}` : 'Nobody has played yet'} />
        <BigTile big={hot?.maxWin ? <span className="win-text">W{hot.maxWin}</span> : '—'} label={hot?.maxWin ? `Best run today · ${nameMap[hot.id]}` : 'No wins yet'} />
        <BigTile big={last ? <Name id={last.winner_id} nameMap={nameMap} colours={colours} /> : '—'} label={last ? `Won the last match · ${matchTimestamp(last.played_at).split(' · ')[1]}` : 'Last match'} />
      </div>
      <StandingsTable rows={rows} nameMap={nameMap} avatarMap={avatarMap} colours={colours} ratingMap={ratingMap} lastLabel="Today" />
      {todayMatches.length > 0 && rows.length <= 5 && (
        <div className="mt-6 flex-1 min-h-0 flex flex-col">
          <p className="text-slate-500 text-base font-semibold uppercase tracking-widest mb-3 shrink-0">Today's matches · latest first</p>
          <div className="grid grid-cols-2 auto-rows-[150px] gap-4 overflow-hidden flex-1 min-h-0">
            {todayMatches.slice(0, 2 * Math.max(1, 5 - rows.length)).map(m => (
              <ResultCard key={m.id} m={m} nameMap={nameMap} avatarMap={avatarMap} colours={colours} timeOnly />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function SeasonLeaderboardView({ standings, activeSeason, playerSeasonStats, avatarMap, nameMap, colours, seasonMatches, fullNames }) {
  const clock = useClock()
  const ratingMap = Object.fromEntries(standings.map(s => [s.player_id, s]))
  const rows = standings.map(s => {
    const ps = playerSeasonStats?.[s.player_id]
    return { id: s.player_id, ...(ps ?? {}), wins: s.wins, losses: s.losses }
  })
  const leader = standings.find(s => !s.isProvisional) ?? standings[0]
  const hot = rows.map(r => {
    const lt = r.lastTen ?? []
    let n = 0; while (n < lt.length && lt[n] === 'W') n++
    return { id: r.id, n }
  }).sort((a, b) => b.n - a.n)[0]

  return (
    <div className="h-full px-14 py-10 flex flex-col">
      <ViewHeader title={activeSeason?.name ?? 'Leaderboard'} subtitle="Season standings" clock={clock} pill="Best of 3" />
      <div className="grid grid-cols-4 gap-4 mb-6 shrink-0">
        <BigTile big={seasonMatches.length} label="Matches played" />
        <BigTile big={leader ? <Name id={leader.player_id} nameMap={nameMap} colours={colours} /> : '—'} label={leader ? `Top of the table · ${leader.rating}` : ''} />
        <BigTile big={hot?.n ? <span className="win-text">W{hot.n}</span> : '—'} label={hot?.n ? `Hottest streak · ${nameMap[hot.id]}` : 'No win streaks right now'} />
        <BigTile big={seasonMatches[0] ? matchTimestamp(seasonMatches[0].played_at).split(' · ')[0] : '—'} label="Last played" />
      </div>
      <StandingsTable rows={rows} nameMap={nameMap} avatarMap={avatarMap} colours={colours} ratingMap={ratingMap} lastLabel="Last 10" fullNames={fullNames} />
    </div>
  )
}

// New (Dec 2026): the season's cumulative wins, and the closest rivalry's running score beside it
function SeasonGraphView({ standings, seasonMatches, nameMap, colours, activeSeason }) {
  const clock = useClock()
  const asc = [...seasonMatches].sort((a, b) => a.played_at.localeCompare(b.played_at))
  const wins = Object.fromEntries(standings.map(s => [s.player_id, 0]))
  const ticks = [0], labels = { 0: '' }
  let lastMonth = null
  const points = [{ i: 0, ...wins }]
  let lastNight = null
  asc.forEach(m => {
    if (wins[m.winner_id] === undefined) return
    wins[m.winner_id]++
    const night = playNight(m.played_at)
    if (night === lastNight) { Object.assign(points[points.length - 1], wins); return }
    lastNight = night
    const i = points.length, mk = m.played_at.slice(0, 7)
    if (mk !== lastMonth) { lastMonth = mk; ticks.push(i); labels[i] = new Date(m.played_at).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }) }
    points.push({ i, ...wins })
  })
  const shown = standings.filter(s => wins[s.player_id] > 0)

  // Rivalry: the pair who have played each other most this season
  const pairs = {}
  asc.forEach(m => {
    const k = [m.player1_id, m.player2_id].sort().join('|')
    pairs[k] = (pairs[k] ?? 0) + 1
  })
  const top = Object.entries(pairs).sort((x, y) => y[1] - x[1])[0]
  let rival = null
  if (top) {
    const [a, b] = top[0].split('|')
    let wa = 0, wb = 0, lastNight = null, count = 0
    const pts = [{ n: 0, a: 0, b: 0 }]
    asc.filter(m => [m.player1_id, m.player2_id].sort().join('|') === top[0]).forEach(m => {
      if (m.winner_id === a) wa++; else wb++
      count++
      const night = playNight(m.played_at)
      if (night === lastNight) Object.assign(pts[pts.length - 1], { a: wa, b: wb })
      else { lastNight = night; pts.push({ n: pts.length, a: wa, b: wb }) }
    })
    rival = { a, b, wa, wb, pts, count }
  }
  const axis = { fill: '#64748b', fontSize: 18 }

  return (
    <div className="h-full px-14 py-10 flex flex-col">
      <ViewHeader title="Season Graph" subtitle={activeSeason?.name ?? 'All time'} clock={clock} pill="Cumulative wins" />
      <div className="grid grid-cols-[1.6fr_1fr] gap-5 flex-1 min-h-0">
        <div className="card p-6 flex flex-col min-h-0">
          <div className="flex-1 min-h-0">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ top: 10, right: 20, left: 0, bottom: 4 }}>
                <CartesianGrid stroke="#242424" vertical={false} />
                <XAxis dataKey="i" type="number" domain={[0, points.length - 1]} ticks={ticks} tickFormatter={i => labels[i] ?? ''}
                  tick={axis} tickLine={false} axisLine={{ stroke: '#2a2a2a' }} />
                <YAxis tick={axis} allowDecimals={false} width={50} tickLine={false} axisLine={false} />
                {shown.map(s => (
                  <Line key={s.player_id} type="basis" dataKey={s.player_id} stroke={colours[s.player_id]} strokeWidth={4} dot={false} isAnimationActive={false} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap gap-x-8 gap-y-2 justify-center mt-4 shrink-0">
            {[...shown].sort((x, y) => wins[y.player_id] - wins[x.player_id]).map(s => (
              <span key={s.player_id} className="flex items-center gap-2 text-2xl">
                <span className="w-4 h-4 rounded-full" style={{ background: colours[s.player_id] }} />
                <span className="text-slate-300">{nameMap[s.player_id]}</span>
                <span className="text-slate-500 tabular-nums">{wins[s.player_id]}</span>
              </span>
            ))}
          </div>
        </div>
        <div className="card p-6 flex flex-col min-h-0">
          <p className="text-slate-500 text-base font-semibold uppercase tracking-widest">Biggest rivalry</p>
          {rival ? (
            <>
              <div className="grid grid-cols-[1fr_auto_1fr] items-center my-4">
                <div className="text-center min-w-0">
                  <Name id={rival.a} nameMap={nameMap} colours={colours} className="text-3xl block" />
                  <p className="text-7xl font-extrabold tabular-nums mt-1" style={{ color: colours[rival.a] }}>{rival.wa}</p>
                </div>
                <span className="text-slate-600 text-2xl font-bold">vs</span>
                <div className="text-center min-w-0">
                  <Name id={rival.b} nameMap={nameMap} colours={colours} className="text-3xl block" />
                  <p className="text-7xl font-extrabold tabular-nums mt-1" style={{ color: colours[rival.b] }}>{rival.wb}</p>
                </div>
              </div>
              <div className="flex-1 min-h-0">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={rival.pts} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                    <CartesianGrid stroke="#242424" vertical={false} />
                    <XAxis dataKey="n" type="number" domain={[0, rival.pts.length - 1]} allowDecimals={false} tick={axis} tickLine={false} axisLine={{ stroke: '#2a2a2a' }} />
                    <YAxis allowDecimals={false} tick={axis} width={40} tickLine={false} axisLine={false} />
                    <Line type="basis" dataKey="a" stroke={colours[rival.a]} strokeWidth={4} dot={false} isAnimationActive={false} />
                    <Line type="basis" dataKey="b" stroke={colours[rival.b]} strokeWidth={4} dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <p className="text-slate-500 text-lg text-center mt-2 shrink-0">{rival.count} matches over {rival.pts.length - 1} nights this season</p>
            </>
          ) : <p className="text-slate-600 text-2xl mt-6">No matches yet</p>}
        </div>
      </div>
    </div>
  )
}

// ─── Tournament views ─────────────────────────────────────────────────────────

function TournamentStructureView({ tournament, matches, rounds, nameMap }) {
  const clock = useClock()
  const isBracket = tournament.format !== 'round_robin'
  const parts = tournament.tournament_participants ?? []
  const participantIds = parts.map(p => p.player_id)
  const standings = computeStandings(participantIds, matches)
  const hasPositions = parts.some(p => p.final_position !== null)
  const winner = parts.find(p => p.final_position === 1)

  const sortedParts = [...parts].sort((a, b) => {
    if (hasPositions) return (a.final_position ?? 99) - (b.final_position ?? 99)
    const wa = standings[a.player_id]?.wins ?? 0
    const wb = standings[b.player_id]?.wins ?? 0
    return wb - wa || (standings[a.player_id]?.losses ?? 0) - (standings[b.player_id]?.losses ?? 0)
  })

  const roundGroups = []
  if (isBracket && rounds.length) {
    const maxR = Math.max(...rounds.map(r => r.round_number))
    for (let r = 1; r <= maxR; r++) roundGroups.push(rounds.filter(b => b.round_number === r))
  }

  return (
    <div className="h-full px-14 py-10 flex flex-col">
      <ViewHeader title={tournament.name} subtitle={isBracket ? 'Single elimination' : 'Round robin'} clock={clock}
        pill={winner ? `🏆 ${nameMap[winner.player_id] ?? ''}` : 'In progress'} />

      {isBracket && roundGroups.length > 0 && (
        <div className="flex-1 overflow-auto">
          <div className="transform scale-150 origin-top-left" style={{ width: '66.67%' }}>
            <BracketView rounds={roundGroups} nameOf={pid => nameMap[pid] ?? ''} readOnly />
          </div>
        </div>
      )}

      {!isBracket && (
        <div className="card overflow-hidden flex-1">
          <table className="w-full">
            <thead>
              <tr className="border-b border-pool-border">
                <th className="pl-10 py-6 text-left text-slate-500 text-lg uppercase tracking-widest w-16">#</th>
                <th className="pl-6 py-6 text-left text-slate-500 text-lg uppercase tracking-widest">Player</th>
                <th className="py-6 text-center text-slate-500 text-lg uppercase tracking-widest w-32">W</th>
                <th className="py-6 text-center text-slate-500 text-lg uppercase tracking-widest w-32">L</th>
                <th className="pr-10 py-6 text-right text-slate-500 text-lg uppercase tracking-widest w-32">Win%</th>
              </tr>
            </thead>
            <tbody>
              {sortedParts.map((p, i) => {
                const s = standings[p.player_id]
                const total = (s?.wins ?? 0) + (s?.losses ?? 0)
                const pos = hasPositions ? (p.final_position ?? i + 1) : i + 1
                return (
                  <tr key={p.player_id} className="border-b border-pool-border/30 last:border-0">
                    <td className="pl-10 py-6 text-slate-600 font-mono text-2xl">{pos}</td>
                    <td className={`pl-6 py-6 text-4xl font-bold ${pos === 1 ? 'text-amber-300' : 'text-slate-100'}`}>
                      {nameMap[p.player_id] ?? ''}
                    </td>
                    <td className="py-6 text-center text-3xl win-text font-bold tabular-nums">{s?.wins ?? 0}</td>
                    <td className="py-6 text-center text-3xl loss-text tabular-nums">{s?.losses ?? 0}</td>
                    <td className="pr-10 py-6 text-right text-slate-400 font-mono text-3xl tabular-nums">
                      {total > 0 ? `${Math.round((s.wins / total) * 100)}%` : '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function TournamentResultsView({ tournament, matches, rounds, nameMap, avatarMap }) {
  const clock = useClock()
  const isBracket = tournament.format !== 'round_robin'
  const totalRounds = rounds.length > 0 ? Math.max(...rounds.map(r => r.round_number)) : 0

  const getStage = (m) => {
    if (!isBracket) return 'Round Robin'
    const round = rounds.find(r =>
      (r.player1_id === m.player1_id && r.player2_id === m.player2_id) ||
      (r.player1_id === m.player2_id && r.player2_id === m.player1_id)
    )
    return round ? getBracketRoundName(round.round_number, totalRounds) : ''
  }

  const recent = [...matches]
    .filter(m => m.winner_id)
    .sort((a, b) => b.played_at.localeCompare(a.played_at))
    .slice(0, 10)

  return (
    <div className="h-full px-14 py-10 flex flex-col">
      <ViewHeader title="Recent Results" subtitle={tournament.name} clock={clock} pill="Tournament" />
      <div className="grid grid-cols-2 gap-4 flex-1 content-start">
        {recent.map(m => {
          const { leftId, rightId, leftWon, rightWon, leftScore, rightScore, isBo3, gameSeq, rightSeq } = getMatchDisplay(m, nameMap)
          const stage = getStage(m)
          return (
            <div key={m.id} className="card px-8 py-5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {stage && <span className="text-slate-500 text-sm font-bold uppercase tracking-widest">{stage}</span>}
                  <span className="badge-green px-3 py-1 text-sm font-bold">{nameMap[m.winner_id] ?? '—'} wins</span>
                </div>
                <span className="text-slate-600 text-lg font-mono">{matchTimestamp(m.played_at)}</span>
              </div>
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-3 flex-1 justify-end min-w-0">
                  {isBo3 && gameSeq && <span className="text-slate-600 text-base shrink-0">({gameSeq})</span>}
                  {isBo3 && <span className={`text-3xl font-bold tabular-nums shrink-0 ${leftWon ? 'win-text' : 'loss-text'}`}>{leftScore}</span>}
                  <p className={`text-2xl font-bold truncate text-right ${leftWon ? 'text-slate-100' : 'text-slate-500'}`}>{nameMap[leftId] ?? '—'}</p>
                  <Avatar name={nameMap[leftId]} src={avatarMap?.[leftId]} size="xl" />
                </div>
                <span className="text-slate-600 text-xl shrink-0 font-bold">vs</span>
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <Avatar name={nameMap[rightId]} src={avatarMap?.[rightId]} size="xl" />
                  <p className={`text-2xl font-bold truncate ${rightWon ? 'text-slate-100' : 'text-slate-500'}`}>{nameMap[rightId] ?? '—'}</p>
                  {isBo3 && <span className={`text-3xl font-bold tabular-nums shrink-0 ${rightWon ? 'win-text' : 'loss-text'}`}>{rightScore}</span>}
                  {isBo3 && rightSeq && <span className="text-slate-600 text-base shrink-0">({rightSeq})</span>}
                </div>
              </div>
              <p className="text-slate-600 text-base">{isBo3 ? 'Best of 3' : 'Single game'}</p>
            </div>
          )
        })}
        {recent.length === 0 && (
          <div className="col-span-2 flex items-center justify-center">
            <p className="text-slate-700 text-3xl">No results yet</p>
          </div>
        )}
      </div>
    </div>
  )
}

function TournamentStandingsView({ tournament, matches, nameMap }) {
  const clock = useClock()
  const parts = tournament.tournament_participants ?? []
  const participantIds = parts.map(p => p.player_id)
  const standings = computeStandings(participantIds, matches)
  const hasPositions = parts.some(p => p.final_position !== null)

  const rows = [...parts].sort((a, b) => {
    if (hasPositions) return (a.final_position ?? 99) - (b.final_position ?? 99)
    return (standings[b.player_id]?.wins ?? 0) - (standings[a.player_id]?.wins ?? 0)
  })

  return (
    <div className="h-full px-14 py-10 flex flex-col">
      <ViewHeader title="Standings" subtitle={tournament.name} clock={clock} pill="Tournament" />
      <div className="card overflow-hidden flex-1">
        <table className="w-full">
          <thead>
            <tr className="border-b border-pool-border">
              <th className="pl-10 py-6 text-left text-slate-500 text-lg uppercase tracking-widest w-16">#</th>
              <th className="pl-6 py-6 text-left text-slate-500 text-lg uppercase tracking-widest">Player</th>
              <th className="py-6 text-center text-slate-500 text-lg uppercase tracking-widest w-32">Played</th>
              <th className="py-6 text-center text-slate-500 text-lg uppercase tracking-widest w-32">Won</th>
              <th className="pr-10 py-6 text-center text-slate-500 text-lg uppercase tracking-widest w-32">Lost</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p, i) => {
              const s = standings[p.player_id]
              const played = (s?.wins ?? 0) + (s?.losses ?? 0)
              const pos = hasPositions ? (p.final_position ?? i + 1) : i + 1
              return (
                <tr key={p.player_id} className="border-b border-pool-border/30 last:border-0">
                  <td className="pl-10 py-6 text-slate-600 font-mono text-2xl">{pos}</td>
                  <td className={`pl-6 py-6 text-4xl font-bold ${pos === 1 ? 'text-amber-300' : 'text-slate-100'}`}>
                    {nameMap[p.player_id] ?? ''}
                  </td>
                  <td className="py-6 text-center text-3xl text-slate-400 tabular-nums">{played}</td>
                  <td className="py-6 text-center text-3xl win-text font-bold tabular-nums">{s?.wins ?? 0}</td>
                  <td className="pr-10 py-6 text-center text-3xl loss-text tabular-nums">{s?.losses ?? 0}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function TournamentBreakdownView({ tournament, matches, nameMap }) {
  const clock = useClock()
  const parts = tournament.tournament_participants ?? []
  const participantIds = parts.map(p => p.player_id)
  const standings = computeStandings(participantIds, matches)

  const rows = [...parts]
    .map(p => {
      const s = standings[p.player_id] ?? { wins: 0, losses: 0 }
      const played = s.wins + s.losses
      return { id: p.player_id, ...s, played, winPct: played > 0 ? Math.round((s.wins / played) * 100) : null }
    })
    .sort((a, b) => b.wins - a.wins || a.losses - b.losses)

  return (
    <div className="h-full px-14 py-10 flex flex-col">
      <ViewHeader title="Player Breakdown" subtitle={tournament.name} clock={clock} pill="Tournament" />
      <div className="card overflow-hidden flex-1">
        <table className="w-full">
          <thead>
            <tr className="border-b border-pool-border">
              <th className="pl-10 py-6 text-left text-slate-500 text-lg uppercase tracking-widest">Player</th>
              <th className="py-6 text-center text-slate-500 text-lg uppercase tracking-widest w-40">Played</th>
              <th className="py-6 text-center text-slate-500 text-lg uppercase tracking-widest w-40">Won</th>
              <th className="py-6 text-center text-slate-500 text-lg uppercase tracking-widest w-40">Lost</th>
              <th className="pr-10 py-6 text-right text-slate-500 text-lg uppercase tracking-widest w-40">Win%</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id} className="border-b border-pool-border/30 last:border-0">
                <td className="pl-10 py-6 text-4xl font-bold text-slate-100">{nameMap[r.id] ?? ''}</td>
                <td className="py-6 text-center text-3xl text-slate-400 tabular-nums">{r.played}</td>
                <td className="py-6 text-center text-3xl win-text font-bold tabular-nums">{r.wins}</td>
                <td className="py-6 text-center text-3xl loss-text tabular-nums">{r.losses}</td>
                <td className="pr-10 py-6 text-right font-mono text-3xl text-slate-300 tabular-nums">
                  {r.winPct !== null ? `${r.winPct}%` : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────

// A fixed page from the address, e.g. #/dashboard?view=season (HomeLab's garage screen, Dec 2026). No view,
// or "cycle", rotates as before. Tournament mode maps each name to its closest page.
const PIN = {
  bo3: { recent: 0, day: 1, season: 2, graph: 3 },
  tournament: { recent: 1, day: 2, season: 0, bracket: 0, results: 1, standings: 2, breakdown: 3 },
}

export default function Dashboard() {
  const [searchParams] = useSearchParams()
  const [data, setData] = useState(null)
  const [currentView, setCurrentView] = useState(0)
  const [lastRefresh, setLastRefresh] = useState(null)
  const numViewsRef = useRef(3)
  const intervalRef = useRef(null)
  const pinName = searchParams.get('view')
  const pinned = data && pinName && pinName !== 'cycle' ? PIN[data.mode]?.[pinName] : undefined

  const startInterval = useCallback(() => {
    if (intervalRef.current) clearInterval(intervalRef.current)
    intervalRef.current = setInterval(() => setCurrentView(v => (v + 1) % numViewsRef.current), SLIDE_MS)
  }, [])

  const goToView = useCallback((i) => {
    setCurrentView(i)
    if (pinned === undefined) startInterval()
  }, [startInterval, pinned])

  const loadData = useCallback(async () => {
    const { data: cfg } = await supabase
      .from('dashboard_config')
      .select('*')
      .eq('id', 1)
      .single()

    if (!cfg) return

    if (cfg.mode === 'tournament' && cfg.tournament_id) {
      const [{ data: tournament }, { data: matches }, { data: rounds }] = await Promise.all([
        supabase.from('tournaments').select(`
          id, name, format, date,
          tournament_participants(player_id, final_position, player:player_id(id, name, avatar_url))
        `).eq('id', cfg.tournament_id).single(),
        supabase.from('matches')
          .select('id, played_at, format, player1_id, player2_id, winner_id, games(game_number, winner_id)')
          .eq('tournament_id', cfg.tournament_id)
          .order('played_at').order('created_at'),
        supabase.from('tournament_rounds')
          .select('*')
          .eq('tournament_id', cfg.tournament_id)
          .order('round_number').order('position'),
      ])

      const allPlayers = (tournament?.tournament_participants ?? []).map(p => p.player).filter(Boolean)
      const avatarMap = Object.fromEntries(allPlayers.map(p => [p.id, p.avatar_url]))
      setData({ mode: 'tournament', tournament, matches: matches ?? [], rounds: rounds ?? [], nameMap: buildDisplayNames(allPlayers), avatarMap })
    } else {
      // Tonight's game night in NZ time (played_at is UTC; the UTC date kept last night's games on "Today" until 1 pm NZ).
      const tonight = playNight(new Date().toISOString())
      const [{ data: season }, { data: allMatches }, { data: players }] = await Promise.all([
        supabase.from('seasons').select('id, name, start_date, end_date').eq('is_active', true).maybeSingle(),
        supabase.from('matches')
          .select('id, played_at, format, player1_id, player2_id, winner_id, tournament_id, games(game_number, winner_id)')
          .not('winner_id', 'is', null)
          .order('played_at', { ascending: false }),
        supabase.from('players').select('id, name, avatar_url, active, created_at'),
      ])
      // Colours come from every player (as in the app); the tables list active players only
      const colours = buildPlayerColors(players ?? [])
      const activePlayers = (players ?? []).filter(p => p.active)

      const nonTournament = (allMatches ?? []).filter(m => !m.tournament_id)
      const todayMatches = nonTournament.filter(m => playNight(m.played_at) === tonight)

      let seasonMatches = nonTournament
      if (season) {
        seasonMatches = nonTournament.filter(m =>
          m.played_at >= season.start_date && m.played_at <= season.end_date + 'T23:59:59'
        )
      }

      const eloRatings = computeEloRatings([...seasonMatches].sort((a, b) => a.played_at.localeCompare(b.played_at)))
      const standings = buildEloStandings(eloRatings, activePlayers)
      const nameMap = buildDisplayNames(players ?? [])
      const fullNames = Object.fromEntries((players ?? []).map(p => [p.id, p.name]))
      const avatarMap = Object.fromEntries((players ?? []).map(p => [p.id, p.avatar_url]))
      const playerSeasonStats = Object.fromEntries(
        activePlayers.map(p => [p.id, computeSeasonStats(seasonMatches, p.id)])
      )

      setData({ mode: 'bo3', todayMatches, recentMatches: nonTournament.slice(0, 10), standings, activeSeason: season, nameMap, avatarMap, playerSeasonStats, colours, seasonMatches, fullNames })
    }

    setLastRefresh(new Date())
  }, [])

  useEffect(() => {
    loadData()
    const t = setInterval(loadData, REFRESH_MS)
    return () => clearInterval(t)
  }, [loadData])

  useEffect(() => {
    if (pinned !== undefined) {   // fixed on one page: no rotating
      clearInterval(intervalRef.current)
      setCurrentView(pinned)
      return
    }
    startInterval()
    return () => clearInterval(intervalRef.current)
  }, [startInterval, pinned])

  if (!data) {
    return (
      <div className="w-screen h-screen bg-pool-surface flex items-center justify-center">
        <p className="text-slate-600 text-3xl">Loading dashboard…</p>
      </div>
    )
  }

  const isTournamentMisconfig = data.mode === 'tournament' && !data.tournament

  const bo3Views = data.mode === 'bo3' ? [
    <RecentResultsView key="recent" matches={data.recentMatches} nameMap={data.nameMap} avatarMap={data.avatarMap} colours={data.colours} />,
    <DayLeaderboardView key="day-lb" todayMatches={data.todayMatches} nameMap={data.nameMap} avatarMap={data.avatarMap} standings={data.standings} colours={data.colours} />,
    <SeasonLeaderboardView key="season-lb" standings={data.standings} activeSeason={data.activeSeason} playerSeasonStats={data.playerSeasonStats} avatarMap={data.avatarMap}
      nameMap={data.nameMap} colours={data.colours} seasonMatches={data.seasonMatches} fullNames={data.fullNames} />,
    <SeasonGraphView key="graph" standings={data.standings} seasonMatches={data.seasonMatches} nameMap={data.nameMap} colours={data.colours} activeSeason={data.activeSeason} />,
  ] : null

  const tournamentViews = data.mode === 'tournament' && data.tournament ? [
    <TournamentStructureView key="t-structure" tournament={data.tournament} matches={data.matches} rounds={data.rounds} nameMap={data.nameMap} />,
    <TournamentResultsView key="t-results" tournament={data.tournament} matches={data.matches} rounds={data.rounds} nameMap={data.nameMap} avatarMap={data.avatarMap} />,
    <TournamentStandingsView key="t-standings" tournament={data.tournament} matches={data.matches} nameMap={data.nameMap} />,
    <TournamentBreakdownView key="t-breakdown" tournament={data.tournament} matches={data.matches} nameMap={data.nameMap} />,
  ] : null

  const views = bo3Views ?? tournamentViews ?? []
  numViewsRef.current = views.length

  const viewNames = data.mode === 'bo3'
    ? ["Recent Results", "Day Standings", "Season Leaderboard", "Season Graph"]
    : ["Bracket / Draw", "Recent Results", "Standings", "Player Breakdown"]

  const isTest = import.meta.env.VITE_ENV_NAME === 'test'

  return (
    <div className="w-screen h-screen bg-pool-surface overflow-hidden relative hidden lg:flex flex-col">
      {isTest && (
        <div className="bg-orange-500 text-white text-xs font-bold text-center py-1 tracking-widest uppercase shrink-0">
          Development Environment
        </div>
      )}
      {isTournamentMisconfig ? (
        <div className="flex-1 flex items-center justify-center">
          <p className="text-slate-600 text-3xl">No tournament selected — configure in Admin Dashboard</p>
        </div>
      ) : (
        <>
          {/* Slide carousel */}
          <div className="flex-1 overflow-hidden relative">
            <div
              className="flex h-full transition-transform duration-700 ease-in-out"
              style={{
                transform: `translateX(-${currentView * (100 / views.length)}%)`,
                width: `${views.length * 100}%`,
              }}
            >
              {views.map((view, i) => (
                <div key={i} className="h-full" style={{ width: `${100 / views.length}%` }}>
                  {view}
                </div>
              ))}
            </div>
          </div>

          {/* Progress bar (not while fixed on one page) */}
          <div className="h-0.5 bg-pool-border overflow-hidden shrink-0">
            {pinned === undefined && (
              <div
                key={currentView}
                className="h-full bg-pool-accent"
                style={{ animation: `dashboardProgress ${SLIDE_MS}ms linear forwards` }}
              />
            )}
          </div>

          {/* Bottom bar */}
          <div className="bg-pool-card border-t border-pool-border px-10 py-3 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-8">
              {viewNames.map((name, i) => (
                <button
                  key={i}
                  onClick={() => goToView(i)}
                  className={`text-sm font-semibold tracking-wide uppercase transition-colors ${i === currentView ? 'text-pool-accent' : 'text-slate-600 hover:text-slate-400'}`}
                >
                  {name}
                </button>
              ))}
            </div>
            <p className="text-slate-700 text-xs">
              {lastRefresh ? `Refreshed ${lastRefresh.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : 'Refreshing…'}
            </p>
          </div>
        </>
      )}
    </div>
  )
}
