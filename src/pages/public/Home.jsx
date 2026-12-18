import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts'
import { supabase } from '../../lib/supabase'
import { orderedMatch } from '../../lib/matchUtils'
import { formatDateShort } from '../../lib/dateUtils'
import { buildDisplayNames } from '../../lib/nameUtils'
import { computeElo, buildEloStandings, PROVISIONAL_THRESHOLD } from '../../lib/eloUtils'
import LoadingSpinner from '../../components/ui/LoadingSpinner'
import EmptyState from '../../components/ui/EmptyState'
import Avatar from '../../components/ui/Avatar'
import { buildPlayerColors } from '../../lib/playerColors'
import { PairPicker, FaceOff, H2HGraph, busiestPair } from '../../components/h2h/HeadToHead'
import { playNight } from '../../lib/playNight'

const formatDate = formatDateShort

function TabButton({ active, onClick, children }) {
  return (
    <button
      onClick={onClick}
      className={`pill-tab ${active ? 'pill-tab-active' : 'hover:text-slate-200'}`}
    >
      {children}
    </button>
  )
}

function gameSeq(games, playerId) {
  if (!games?.length) return null
  return [...games]
    .sort((a, b) => (a.game_number ?? 0) - (b.game_number ?? 0))
    .map(g => g.winner_id === playerId ? 'W' : 'L')
    .join('-')
}

function computeAllStreaks(allTimeMatches, playerIds) {
  const streaks = {}
  for (const pid of playerIds) {
    let type = null, count = 0
    for (const m of allTimeMatches) {
      if (m.player1_id !== pid && m.player2_id !== pid) continue
      const won = m.winner_id === pid
      if (type === null) { type = won ? 'W' : 'L'; count = 1 }
      else if ((type === 'W') === won) count++
      else break
    }
    streaks[pid] = { type, count }
  }
  return streaks
}


function computeH2HFromMatches(matches) {
  const pairMap = {}
  for (const m of matches) {
    const [a, b] = [m.player1_id, m.player2_id].sort()
    const key = `${a}-${b}`
    if (!pairMap[key]) pairMap[key] = { player_a_id: a, player_b_id: b, player_a_wins: 0, player_b_wins: 0, matches_played: 0 }
    pairMap[key].matches_played++
    if (m.winner_id === a) pairMap[key].player_a_wins++
    else pairMap[key].player_b_wins++
  }
  return Object.values(pairMap)
}

// ─── Season graph helpers ─────────────────────────────────────────────────────

function buildSeasonData(yearMatches, standings, startLabel) {
  const wins = {}
  standings.forEach(p => { wins[p.player_id] = 0 })

  const monthTicks = [0]
  const monthLabels = { 0: startLabel ?? '—' }
  let lastMonthKey = null

  const points = [{
    idx: 0,
    date: startLabel ?? '—',
    ...Object.fromEntries(standings.map(p => [p.player_name, 0])),
  }]

  let lastNight = null
  for (const m of yearMatches) {
    if (!m.winner_id || wins[m.winner_id] === undefined) continue
    wins[m.winner_id]++
    const night = playNight(m.played_at)
    if (night === lastNight) {   // same game night: update that night's point
      Object.assign(points[points.length - 1], Object.fromEntries(standings.map(p => [p.player_name, wins[p.player_id]])))
      continue
    }
    lastNight = night
    const idx = points.length
    const monthKey = m.played_at.slice(0, 7) // "YYYY-MM"
    if (monthKey !== lastMonthKey) {
      lastMonthKey = monthKey
      monthTicks.push(idx)
      monthLabels[idx] = new Date(m.played_at).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })
    }
    points.push({
      idx,
      date: formatDate(m.played_at),
      ...Object.fromEntries(standings.map(p => [p.player_name, wins[p.player_id]])),
    })
  }

  return { points, monthTicks, monthLabels }
}

function ChartTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const date = payload[0]?.payload?.date ?? ''
  return (
    <div className="bg-pool-elevated border border-pool-border rounded-lg px-3 py-2 text-xs shadow-lg">
      <p className="text-slate-400 mb-1.5">{date}</p>
      {[...payload].sort((a, b) => b.value - a.value).map(entry => (
        <p key={entry.name} style={{ color: entry.color }} className="leading-5">
          {entry.name}: {entry.value}
        </p>
      ))}
    </div>
  )
}

function Tile({ big, label }) {
  return (
    <div className="stat-tile px-4 py-3.5 min-w-0">
      <p className="text-2xl font-bold text-slate-100 tabular-nums truncate">{big}</p>
      <p className="text-slate-400 text-xs mt-0.5 truncate">{label}</p>
    </div>
  )
}

// ─── Leaderboard tab ──────────────────────────────────────────────────────────

function LeaderboardTab({ standings, playerStreaks, playerAvatars, nameMap, colours, allTime = false }) {
  if (standings.length === 0) {
    return (
      <EmptyState
        title="No matches yet"
        message="Results will appear here once matches are recorded."
      />
    )
  }

  // All time is ranked by wins (then win %): a rating that favours recent form suits a season, not a career
  const pct = r => (r.wins + r.losses ? r.wins / (r.wins + r.losses) : 0)
  const ordered = allTime ? [...standings].sort((a, b) => b.wins - a.wins || pct(b) - pct(a)) : standings
  const established = ordered.filter(s => !s.isProvisional)
  const provisional = ordered.filter(s => s.isProvisional)

  const PlayerRow = ({ row, rank }) => {
    const stk = playerStreaks[row.player_id]
    return (
      <tr key={row.player_id}>
        <td className="pl-5 text-slate-600 font-mono text-xs">
          {!row.isProvisional && rank === 1 ? <span>👑</span> : row.isProvisional ? '—' : rank}
        </td>
        <td>
          <Link
            to={`/player/${row.player_id}`}
            className="flex items-center gap-2 font-semibold hover:opacity-80 transition-opacity"
            style={{ color: colours[row.player_id] }}
          >
            <Avatar name={row.player_name} src={playerAvatars[row.player_id]} size="sm" />
            {nameMap[row.player_id] ?? row.player_name}
          </Link>
        </td>
        <td className="text-center win-text tabular-nums">{row.wins}</td>
        <td className="text-center loss-text tabular-nums">{row.losses}</td>
        <td className="text-center text-slate-500 tabular-nums hidden sm:table-cell">{row.matchesPlayed}</td>
        <td className="text-center font-mono text-sm tabular-nums">
          {allTime ? <span className="text-slate-300">{Math.round(100 * pct(row))}%</span> : stk?.count > 0 ? (
            <span className={stk.type === 'W' ? 'win-text' : 'loss-text'}>{stk.type}{stk.count}</span>
          ) : <span className="text-slate-700">—</span>}
        </td>
        <td className="text-right pr-5 font-mono text-sm tabular-nums">
          {row.isProvisional
            ? <span className="text-slate-600">~{row.rating}</span>
            : <span className="text-slate-100">{row.rating}</span>
          }
        </td>
      </tr>
    )
  }

  return (
    <div className="space-y-4">
      <p className="section-header">{allTime ? 'All-time ranking · every season' : 'Player Ranking'}</p>
      <div className="card overflow-x-auto">
        <table className="table-base">
          <colgroup>
            <col className="w-8" />
            <col />
            <col className="w-12" />
            <col className="w-12" />
            <col className="w-14 hidden sm:table-column" />
            <col className="w-12" />
            <col className="w-16" />
          </colgroup>
          <thead>
            <tr>
              <th className="pl-5 text-left">#</th>
              <th className="text-left">Player</th>
              <th className="text-center">W</th>
              <th className="text-center">L</th>
              <th className="text-center hidden sm:table-cell">GP</th>
              <th className="text-center">{allTime ? 'Win%' : 'Strk'}</th>
              <th className="text-right pr-5">Rating</th>
            </tr>
          </thead>
          <tbody>
            {established.map((row, i) => <PlayerRow key={row.player_id} row={row} rank={i + 1} />)}
            {provisional.length > 0 && (
              <>
                <tr>
                  <td colSpan={7} className="pl-5 pt-3 pb-1.5 text-xs text-slate-600 border-t border-pool-border/40">
                    Provisional — fewer than {PROVISIONAL_THRESHOLD} matches {allTime ? 'in total' : 'this season'}
                  </td>
                </tr>
                {provisional.map(row => <PlayerRow key={row.player_id} row={row} rank={null} />)}
              </>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-slate-700 text-xs">
        Ratings use Elo weighted by opponent strength, recency, and same-day match count
      </p>
    </div>
  )
}

// ─── Head-to-Head tab ─────────────────────────────────────────────────────────

function H2HTab({ players, h2hData, nameMap, playerAvatars = {}, activeSeason, pair, setPair, yearMatches, colours, playerStreaks }) {
  const [expanded, setExpanded] = useState(null)
  const [matchHistory, setMatchHistory] = useState({})

  if (players.length < 2) {
    return (
      <EmptyState
        title="Not enough data"
        message="Head-to-head records appear once at least two players have played each other."
      />
    )
  }

  const n = id => nameMap[id] ?? ''

  const getRecord = (pidA, pidB) => {
    const record = h2hData.find(r =>
      (r.player_a_id === pidA && r.player_b_id === pidB) ||
      (r.player_a_id === pidB && r.player_b_id === pidA)
    )
    if (!record) return null
    const isA = record.player_a_id === pidA
    return {
      wins: isA ? record.player_a_wins : record.player_b_wins,
      losses: isA ? record.player_b_wins : record.player_a_wins,
    }
  }

  return (
    <div className="space-y-6">
      <PairPicker players={players} nameMap={nameMap} a={pair[0]} b={pair[1]} onChange={setPair} />
      <FaceOff a={pair[0]} b={pair[1]} matches={yearMatches} standings={players} nameMap={nameMap}
        colours={colours} avatars={playerAvatars} streaks={playerStreaks} />

      <p className="section-header !mb-0 pt-2">Everyone vs everyone</p>
      {/* Matrix */}
      <div className="card overflow-x-auto">
        <table className="table-base min-w-full">
          <colgroup>
            <col className="w-[7.5rem]" />
            {players.map(p => <col key={p.player_id} className="w-16" />)}
            <col className="w-20" />
          </colgroup>
          <thead>
            <tr>
              <th className="pl-5 text-left sticky left-0 bg-pool-card z-10">vs</th>
              {players.map(p => (
                <th key={p.player_id} className="text-center whitespace-nowrap px-2">
                  <div className="flex flex-col items-center gap-1">
                    <Avatar name={n(p.player_id)} src={playerAvatars[p.player_id]} size="sm" />
                    <span>{n(p.player_id)}</span>
                  </div>
                </th>
              ))}
              <th className="text-center pr-5 whitespace-nowrap">Overall</th>
            </tr>
          </thead>
          <tbody>
            {players.map(row => {
              let totalWins = 0, totalLosses = 0
              return (
                <tr key={row.player_id}>
                  <td className="pl-5 pr-2 font-semibold text-slate-200 sticky left-0 bg-pool-card z-10">
                    <div className="w-24 overflow-hidden">
                      <Link
                        to={`/player/${row.player_id}`}
                        className="flex items-center gap-2 hover:text-pool-accent transition-colors min-w-0"
                      >
                        <Avatar name={n(row.player_id)} src={playerAvatars[row.player_id]} size="sm" />
                        <span className="truncate">{n(row.player_id)}</span>
                      </Link>
                    </div>
                  </td>
                  {players.map(col => {
                    if (col.player_id === row.player_id) {
                      return (
                        <td key={col.player_id} className="text-center text-slate-700">—</td>
                      )
                    }
                    const rec = getRecord(row.player_id, col.player_id)
                    if (rec) { totalWins += rec.wins; totalLosses += rec.losses }
                    return (
                      <td key={col.player_id} className="text-center tabular-nums text-sm whitespace-nowrap px-2">
                        {rec ? (
                          <span className={rec.wins > rec.losses ? 'win-text' : rec.wins < rec.losses ? 'loss-text' : 'text-slate-400'}>
                            {rec.wins}–{rec.losses}
                          </span>
                        ) : (
                          <span className="text-slate-700">—</span>
                        )}
                      </td>
                    )
                  })}
                  <td className="text-center pr-5 tabular-nums text-sm font-medium whitespace-nowrap">
                    {totalWins + totalLosses > 0 ? (
                      <span className={totalWins > totalLosses ? 'win-text' : totalWins < totalLosses ? 'loss-text' : 'text-slate-400'}>
                        {totalWins}–{totalLosses}
                      </span>
                    ) : <span className="text-slate-700">—</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <p className="text-slate-700 text-xs text-center">
        Read across each row — e.g. "Tim vs Adam: 3–1" means Tim beat Adam 3 times, lost once
      </p>

      {/* Individual matchup cards */}
      <div>
        <p className="section-header">All matchups</p>
        <div className="space-y-2">
          {[...h2hData]
            .map(record => {
              const pA = players.find(p => p.player_id === record.player_a_id)
              const pB = players.find(p => p.player_id === record.player_b_id)
              if (!pA || !pB) return null
              const aFirst = pA.player_name.localeCompare(pB.player_name) <= 0
              const [left, right, leftW, rightW] = aFirst
                ? [pA, pB, record.player_a_wins, record.player_b_wins]
                : [pB, pA, record.player_b_wins, record.player_a_wins]
              return { record, left, right, leftW, rightW, sortKey: left.player_name + right.player_name }
            })
            .filter(Boolean)
            .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
            .map(({ record, left, right, leftW, rightW }) => {
              const key = [record.player_a_id, record.player_b_id].sort().join('-')
              const isOpen = expanded === key
              const history = matchHistory[key]

              const handleClick = async () => {
                if (isOpen) { setExpanded(null); return }
                setExpanded(key)
                if (history) return
                const { data } = await supabase
                  .from('matches')
                  .select(`
                    id, played_at, format,
                    player1:player1_id(id, name),
                    player2:player2_id(id, name),
                    winner:winner_id(id, name),
                    games(game_number, winner_id)
                  `)
                  .or(`and(player1_id.eq.${record.player_a_id},player2_id.eq.${record.player_b_id}),and(player1_id.eq.${record.player_b_id},player2_id.eq.${record.player_a_id})`)
                  .is('tournament_id', null)
                  .gte('played_at', activeSeason ? activeSeason.start_date : '1970-01-01')
                  .lte('played_at', activeSeason ? activeSeason.end_date + 'T23:59:59' : '9999-12-31')
                  .order('played_at', { ascending: false })
                setMatchHistory(prev => ({ ...prev, [key]: data ?? [] }))
              }

              return (
                <div key={key} className="card overflow-x-auto">
                  <button
                    onClick={handleClick}
                    className="w-full px-4 py-3 flex items-center gap-3 hover:bg-pool-elevated transition-colors text-left"
                  >
                    <div className={`flex items-center gap-2 flex-1 justify-end min-w-0 ${leftW > rightW ? 'win-text' : leftW < rightW ? 'loss-text' : 'text-slate-400'}`}>
                      <span className="font-semibold truncate">{n(left.player_id)}</span>
                      <Avatar name={n(left.player_id)} src={playerAvatars[left.player_id]} size="sm" />
                    </div>
                    <span className="font-mono text-lg font-bold text-slate-300 tabular-nums w-16 text-center shrink-0">
                      {leftW}–{rightW}
                    </span>
                    <div className={`flex items-center gap-2 flex-1 min-w-0 ${rightW > leftW ? 'win-text' : rightW < leftW ? 'loss-text' : 'text-slate-400'}`}>
                      <Avatar name={n(right.player_id)} src={playerAvatars[right.player_id]} size="sm" />
                      <span className="font-semibold truncate">{n(right.player_id)}</span>
                    </div>
                    <div className="flex items-center gap-2 w-20 justify-end shrink-0">
                      <span className="text-slate-600 text-xs">
                        {record.matches_played} match{record.matches_played !== 1 ? 'es' : ''}
                      </span>
                      <span className={`text-slate-500 text-xs transition-transform ${isOpen ? 'rotate-180' : ''}`}>▾</span>
                    </div>
                  </button>

                  {isOpen && (
                    <div className="border-t border-pool-border">
                      {!history ? (
                        <div className="py-4 text-center text-slate-600 text-sm">Loading…</div>
                      ) : history.length === 0 ? (
                        <div className="py-4 text-center text-slate-600 text-sm">No matches found</div>
                      ) : (
                        <div>
                          {history.map(m => {
                            const { left, right, leftScore, rightScore, leftWon, rightWon } = orderedMatch(m)
                            const isBo3 = m.format === 'best_of_3'
                            const leftGames = isBo3 ? gameSeq(m.games, left?.id) : null
                            const rightGames = isBo3 ? gameSeq(m.games, right?.id) : null
                            return (
                              <div key={m.id} className="px-4 py-2.5 flex items-center gap-2 border-t border-pool-border/40 first:border-t-0">
                                <span className="text-slate-600 text-xs font-mono w-14 shrink-0">
                                  {formatDate(m.played_at)}
                                </span>
                                <div className="flex items-center gap-2 flex-1 min-w-0">
                                  <div className="flex items-center gap-1.5 flex-1 justify-end min-w-0">
                                    {leftGames && <span className="text-slate-500 text-xs shrink-0">({leftGames})</span>}
                                    {isBo3 && <span className={`font-bold tabular-nums text-sm shrink-0 ${leftWon ? 'win-text' : 'loss-text'}`}>{leftScore}</span>}
                                    <span className={`font-semibold text-sm truncate ${leftWon ? 'text-slate-100' : 'text-slate-500'}`}>{n(left?.id)}</span>
                                  </div>
                                  <span className="text-slate-600 text-xs shrink-0 w-5 text-center">vs</span>
                                  <div className="flex items-center gap-1.5 flex-1 min-w-0">
                                    <span className={`font-semibold text-sm truncate ${rightWon ? 'text-slate-100' : 'text-slate-500'}`}>{n(right?.id)}</span>
                                    {isBo3 && <span className={`font-bold tabular-nums text-sm shrink-0 ${rightWon ? 'win-text' : 'loss-text'}`}>{rightScore}</span>}
                                    {rightGames && <span className="text-slate-500 text-xs shrink-0">({rightGames})</span>}
                                  </div>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })
          }
        </div>
      </div>
    </div>
  )
}

// ─── Season graph tab ─────────────────────────────────────────────────────────

function SeasonTab({ standings, yearMatches, activeSeason, nameMap, colours, pair, setPair }) {
  if (!yearMatches.length) {
    return (
      <EmptyState
        title={activeSeason ? 'No matches this season' : 'No matches recorded'}
        message="The cumulative wins graph will appear once matches are recorded."
      />
    )
  }

  const seasonName = activeSeason?.name ?? 'All Time'
  const startLabel = activeSeason
    ? formatDate(activeSeason.start_date + 'T12:00:00')
    : formatDate(yearMatches[0]?.played_at)
  const { points: data, monthTicks, monthLabels } = buildSeasonData(yearMatches, standings, startLabel)

  const totals = data[data.length - 1]
  const byWins = [...standings].sort((x, y) => (totals[y.player_name] ?? 0) - (totals[x.player_name] ?? 0))

  return (
    <div className="space-y-8">
      <div>
        <p className="section-header">Cumulative wins · {seasonName}</p>
        <div className="card p-4 pt-5">
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={data} margin={{ top: 5, right: 12, left: -8, bottom: 6 }}>
              <CartesianGrid stroke="#242424" vertical={false} />
              <XAxis
                dataKey="idx"
                type="number"
                domain={[0, data.length - 1]}
                ticks={monthTicks}
                tickFormatter={idx => monthLabels[idx] ?? ''}
                tick={{ fill: '#64748b', fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: '#2a2a2a' }}
              />
              <YAxis tick={{ fill: '#64748b', fontSize: 11 }} allowDecimals={false} width={36} tickLine={false} axisLine={false} />
              <Tooltip content={<ChartTooltip />} />
              {standings.map(p => (
                <Line
                  key={p.player_id}
                  type="basis"
                  dataKey={p.player_name}
                  name={nameMap[p.player_id] ?? p.player_name}
                  stroke={colours[p.player_id]}
                  strokeWidth={2.5}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 0 }}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
          <div className="flex flex-wrap gap-x-4 gap-y-2 justify-center mt-3 px-1">
            {byWins.map(p => (
              <span key={p.player_id} className="flex items-center gap-1.5 text-sm">
                <span className="w-2.5 h-2.5 rounded-full" style={{ background: colours[p.player_id] }} />
                <span className="text-slate-300">{nameMap[p.player_id]}</span>
                <span className="text-slate-500 tabular-nums">{totals[p.player_name] ?? 0}</span>
              </span>
            ))}
          </div>
        </div>
      </div>

      {pair.length === 2 && <div>
        <p className="section-header">Head to head · {seasonName}</p>
        <div className="card p-4 space-y-4">
          <PairPicker players={standings} nameMap={nameMap} a={pair[0]} b={pair[1]} onChange={setPair} />
          <H2HGraph a={pair[0]} b={pair[1]} matches={yearMatches} nameMap={nameMap} colours={colours} />
        </div>
      </div>}
    </div>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function Home() {
  const [tab, setTab] = useState('leaderboard')
  const [activeSeason, setActiveSeason] = useState(null)
  const [standings, setStandings] = useState([])
  const [recentMatches, setRecentMatches] = useState([])
  const [h2hData, setH2hData] = useState([])
  const [yearMatches, setYearMatches] = useState([])
  const [playerStreaks, setPlayerStreaks] = useState({})
  const [playerAvatars, setPlayerAvatars] = useState({})
  const [nameMap, setNameMap] = useState({})
  const [eloDeltas, setEloDeltas] = useState({})
  const [colours, setColours] = useState({})
  const [allTimeStandings, setAllTimeStandings] = useState([])
  const [allTimeStreaks, setAllTimeStreaks] = useState({})
  const [pair, setPair] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function load() {
      const [{ data: season }, { data: matches }, { data: allTime }, { data: players }] = await Promise.all([
        supabase.from('seasons').select('id, name, start_date, end_date').eq('is_active', true).maybeSingle(),

        supabase
          .from('matches')
          .select(`
            id, played_at, format, tournament_id,
            player1:player1_id(id, name, avatar_url),
            player2:player2_id(id, name, avatar_url),
            winner:winner_id(id, name),
            games(game_number, winner_id)
          `)
          .is('tournament_id', null)
          .eq('format', 'best_of_3')
          .order('played_at', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(8),

        supabase
          .from('matches')
          .select('id, played_at, player1_id, player2_id, winner_id, tournament_id, games(winner_id)')
          .not('winner_id', 'is', null)
          .order('played_at', { ascending: false }),

        supabase
          .from('players')
          .select('id, name, avatar_url, created_at'),
      ])

      const allTimeMatches = allTime ?? []
      const playerList = players ?? []

      const nonTournamentMatches = allTimeMatches.filter(m => !m.tournament_id)

      // Filter to active season date range (or all-time if no active season)
      let seasonMatches      // non-tournament: for H2H, streaks, graph
      let allSeasonMatches   // all (incl. tournament): for Elo
      if (season) {
        const from = new Date(season.start_date + 'T00:00:00')
        const to = new Date(season.end_date + 'T23:59:59')
        seasonMatches = nonTournamentMatches.filter(m => {
          const d = new Date(m.played_at)
          return d >= from && d <= to
        })
        allSeasonMatches = allTimeMatches.filter(m => {
          const d = new Date(m.played_at)
          return d >= from && d <= to
        })
      } else {
        seasonMatches = nonTournamentMatches
        allSeasonMatches = allTimeMatches
      }

      const seasonMatchesAsc = [...seasonMatches].sort((a, b) => a.played_at.localeCompare(b.played_at))
      const allSeasonMatchesAsc = [...allSeasonMatches].sort((a, b) => a.played_at.localeCompare(b.played_at))

      // Elo includes tournament matches
      const { ratings: eloRatings, deltas } = computeElo(allSeasonMatchesAsc)
      const sorted = buildEloStandings(eloRatings, playerList)
      const streaks = computeAllStreaks(seasonMatches, sorted.map(s => s.player_id))
      const avatars = Object.fromEntries(playerList.map(p => [p.id, p.avatar_url]))
      const names = buildDisplayNames(playerList)

      // Filter recent results to active season
      const seasonRecent = season
        ? (matches ?? []).filter(m => m.played_at >= season.start_date && m.played_at <= season.end_date + 'T23:59:59')
        : (matches ?? [])

      setActiveSeason(season ?? null)
      setStandings(sorted)
      setRecentMatches(seasonRecent)
      const h2h = computeH2HFromMatches(seasonMatches)
      setH2hData(h2h)
      // All time: every season (tournaments count toward Elo, as in the season table)
      const allAsc = [...allTimeMatches].sort((a, b) => a.played_at.localeCompare(b.played_at))
      const allSorted = buildEloStandings(computeElo(allAsc).ratings, playerList)
      setAllTimeStandings(allSorted)
      setAllTimeStreaks(computeAllStreaks(nonTournamentMatches, allSorted.map(s => s.player_id)))
      setPair(busiestPair(h2h, sorted))
      setColours(buildPlayerColors(playerList))
      setYearMatches(seasonMatchesAsc)
      setPlayerStreaks(streaks)
      setPlayerAvatars(avatars)
      setNameMap(names)
      setEloDeltas(deltas)
      setLoading(false)
    }
    load()
  }, [])

  if (loading) return <LoadingSpinner />

  const n = id => nameMap[id] ?? ''
  const leader = standings.find(s => !s.isProvisional) ?? standings[0]
  const hot = Object.entries(playerStreaks)
    .filter(([, s]) => s.type === 'W' && s.count > 0)
    .map(([id, s]) => ({ id, count: s.count }))
    .sort((x, y) => y.count - x.count)[0]
  const lastPlayed = yearMatches[yearMatches.length - 1]?.played_at

  return (
    <div className="space-y-7">

      {/* Page header */}
      <div>
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-3xl font-bold text-slate-100">Leaderboard</h1>
          <span className="text-xs text-slate-400 bg-pool-card border border-white/[0.06] rounded-full px-3 py-1.5 whitespace-nowrap">
            {activeSeason ? activeSeason.name : 'All time'} · Best of 3
          </span>
        </div>
        {leader && (
          <div className="grid grid-cols-2 gap-3 mt-5">
            <Tile big={yearMatches.length} label="Matches played" />
            <Tile big={<span style={{ color: colours[leader.player_id] }}>{n(leader.player_id)}</span>} label={`Top of the table · ${leader.rating}`} />
            <Tile big={hot ? <span className="win-text">W{hot.count}</span> : '—'} label={hot ? `Hottest streak · ${n(hot.id)}` : 'No win streaks yet'} />
            <Tile big={lastPlayed ? formatDate(lastPlayed) : '—'} label="Last played" />
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="pill-tabs">
        <TabButton active={tab === 'leaderboard'} onClick={() => setTab('leaderboard')}>
          {activeSeason ? 'Season' : 'Overall'}
        </TabButton>
        {activeSeason && (
          <TabButton active={tab === 'alltime'} onClick={() => setTab('alltime')}>
            All time
          </TabButton>
        )}
        <TabButton active={tab === 'h2h'} onClick={() => setTab('h2h')}>
          Head to Head
        </TabButton>
        <TabButton active={tab === 'season'} onClick={() => setTab('season')}>
          Graphs
        </TabButton>
      </div>

      {/* Tab content */}
      {tab === 'leaderboard' && (
        <LeaderboardTab
          standings={standings}
          playerStreaks={playerStreaks}
          playerAvatars={playerAvatars}
          nameMap={nameMap}
          colours={colours}
        />
      )}
      {tab === 'alltime' && (
        <LeaderboardTab
          standings={allTimeStandings}
          playerStreaks={allTimeStreaks}
          playerAvatars={playerAvatars}
          nameMap={nameMap}
          colours={colours}
          allTime
        />
      )}
      {tab === 'h2h' && <H2HTab players={standings} h2hData={h2hData} nameMap={nameMap} playerAvatars={playerAvatars} activeSeason={activeSeason}
        pair={pair} setPair={setPair} yearMatches={yearMatches} colours={colours} playerStreaks={playerStreaks} />}
      {tab === 'season' && <SeasonTab standings={standings} yearMatches={yearMatches} activeSeason={activeSeason}
        nameMap={nameMap} colours={colours} pair={pair} setPair={setPair} />}

      {/* Recent results — only on Overall tab */}
      {tab === 'leaderboard' && (
        <div>
          <div className="flex items-center justify-between mb-3">
            <p className="section-header mb-0">Recent Results</p>
            <Link to="/matches" className="text-slate-500 hover:text-slate-300 text-xs transition-colors">
              View all →
            </Link>
          </div>

          {recentMatches.length === 0 ? (
            <div className="card">
              <EmptyState title="No matches recorded yet" />
            </div>
          ) : (
            <div className="space-y-2">
              {recentMatches.map(m => {
                const { left, right, leftScore, rightScore, leftWon, rightWon } = orderedMatch(m)
                const isBo3 = m.format === 'best_of_3'
                const leftGames = isBo3 ? gameSeq(m.games, left?.id) : null
                const rightGames = isBo3 ? gameSeq(m.games, right?.id) : null
                const md = eloDeltas[m.id]
                const leftDelta = md?.[left?.id]
                const rightDelta = md?.[right?.id]
                return (
                  <div key={m.id} className="card px-5 py-4">
                    {m.winner && (
                      <div className="text-center mb-2">
                        <span className="badge-green">{n(m.winner?.id)} wins</span>
                      </div>
                    )}
                    <div className="flex items-center gap-3">
                      <div className="flex items-center gap-1.5 flex-1 justify-end min-w-0">
                        {leftGames && <span className="text-slate-500 text-xs shrink-0">({leftGames})</span>}
                        {isBo3 && <span className={`font-bold tabular-nums shrink-0 ${leftWon ? 'win-text' : 'loss-text'}`}>{leftScore}</span>}
                        <span className={`font-bold text-base truncate ${leftWon ? 'text-slate-100' : 'text-slate-500'}`}>{n(left?.id)}</span>
                        <Avatar name={left?.name} src={left?.avatar_url} size="sm" />
                      </div>
                      <span className="text-slate-600 text-sm shrink-0 w-6 text-center">vs</span>
                      <div className="flex items-center gap-1.5 flex-1 min-w-0">
                        <Avatar name={right?.name} src={right?.avatar_url} size="sm" />
                        <span className={`font-bold text-base truncate ${rightWon ? 'text-slate-100' : 'text-slate-500'}`}>{n(right?.id)}</span>
                        {isBo3 && <span className={`font-bold tabular-nums shrink-0 ${rightWon ? 'win-text' : 'loss-text'}`}>{rightScore}</span>}
                        {rightGames && <span className="text-slate-500 text-xs shrink-0">({rightGames})</span>}
                      </div>
                    </div>
                    {leftDelta !== undefined && (
                      <div className="flex items-center gap-3 mt-1.5">
                        <div className="flex-1 flex justify-end">
                          <span className={`text-xs font-bold tabular-nums ${leftDelta > 0 ? 'win-text' : leftDelta < 0 ? 'loss-text' : 'text-slate-500'}`}>
                            {leftDelta > 0 ? `+${leftDelta}` : leftDelta}
                          </span>
                        </div>
                        <span className="text-slate-600 text-xs whitespace-nowrap shrink-0">ELO RANK CHANGE</span>
                        <div className="flex-1">
                          <span className={`text-xs font-bold tabular-nums ${rightDelta > 0 ? 'win-text' : rightDelta < 0 ? 'loss-text' : 'text-slate-500'}`}>
                            {rightDelta > 0 ? `+${rightDelta}` : rightDelta}
                          </span>
                        </div>
                      </div>
                    )}
                    <div className="flex items-center text-xs text-slate-600 mt-2">
                      <span className="flex-1 text-right">{formatDate(m.played_at)}</span>
                      <span className="w-6 shrink-0 text-center">·</span>
                      <span className="flex-1">{m.tournament_id
                        ? (isBo3 ? 'Tournament · Bo3' : 'Tournament · Single game')
                        : (isBo3 ? 'Best of 3' : 'Single game')
                      }</span>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
