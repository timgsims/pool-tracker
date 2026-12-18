import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import Avatar from '../ui/Avatar'

const isTest = import.meta.env.VITE_ENV_NAME === 'test'

const NAV_LINKS = [
  { to: '/', label: 'Leaderboard', end: true },
  { to: '/matches', label: 'All Matches' },
  { to: '/players', label: 'Players' },
  { to: '/stats', label: 'Bo3 Stats' },
  { to: '/tournaments', label: 'Tournaments' },
  { to: '/tournament-stats', label: 'Tournament Stats' },
  { to: '/seasons', label: 'Archive', end: true },
  { to: '/rules', label: 'Rules' },
  { to: '/changelog', label: 'Changelog' },
]

export default function Navbar() {
  const { isAuthenticated, isAdmin, isPlayer, signOut, linkedPlayerName, linkedPlayerAvatar, user } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const here = pathname.startsWith('/admin') ? 'Admin'
    : pathname.startsWith('/player/') ? 'Player'
    : [...NAV_LINKS].reverse().find(l => (l.end ? pathname === l.to : pathname.startsWith(l.to)))?.label ?? ''
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef(null)

  useEffect(() => {
    const handler = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const handleSignOut = async () => {
    await signOut()
    navigate('/')
  }

  return (
    <nav className="sticky top-0 z-50 border-b border-pool-border bg-pool-surface/95 backdrop-blur-sm">
      {isTest && (
        <div className="bg-orange-500 text-white text-xs font-bold text-center py-1 tracking-widest uppercase">
          Development Environment
        </div>
      )}
      <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between gap-4">

        {/* Logo — dropdown trigger */}
        <div ref={menuRef} className="relative min-w-0">
          <button
            onClick={() => setMenuOpen(v => !v)}
            className="flex items-center gap-3 focus:outline-none text-left"
            aria-label="Navigation menu"
          >
            <span className="w-11 h-11 rounded-xl bg-pool-card border border-white/[0.06] flex items-center justify-center shrink-0">
              <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="w-7 h-7 rounded-md" />
            </span>
            <span className="min-w-0">
              <span className="block text-slate-100 font-bold text-[15px] leading-tight truncate">8-Ball Pool Tracker</span>
              <span className="flex items-center gap-1 text-slate-400 text-xs font-medium leading-tight mt-0.5">
                {here || 'Menu'} <span className={`text-[10px] transition-transform ${menuOpen ? 'rotate-180' : ''}`}>▾</span>
              </span>
            </span>
          </button>

          {menuOpen && (
            <div className="absolute top-full left-0 mt-2 bg-pool-card border border-pool-border rounded-2xl shadow-xl py-1.5 z-50 min-w-52">
              {NAV_LINKS.map(({ to, label, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  onClick={() => setMenuOpen(false)}
                  className={({ isActive }) =>
                    `block px-4 py-2.5 text-sm font-medium transition-colors ${
                      isActive
                        ? 'text-slate-100 bg-pool-elevated'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-pool-elevated'
                    }`
                  }
                >
                  {label}
                </NavLink>
              ))}
            </div>
          )}
        </div>

        {/* Right side actions */}
        <div className="flex items-center gap-2 shrink-0">
          {isAuthenticated ? (
            <>
              {isPlayer && (
                <Link to="/enter-result" className="btn-primary text-sm py-1.5">
                  + Result
                </Link>
              )}
              {isAdmin && (
                <Link to="/admin" className="btn-ghost text-sm py-1.5">
                  Admin
                </Link>
              )}
              <div className="flex items-center gap-2">
                {isAuthenticated && (
                  <Link to="/account-settings" className="rounded-full ring-2 ring-transparent hover:ring-pool-accent transition-all">
                    <Avatar name={linkedPlayerName || user?.email} src={linkedPlayerAvatar} size="sm" />
                  </Link>
                )}
                <button
                  onClick={handleSignOut}
                  className="text-slate-600 hover:text-slate-400 text-xs transition-colors"
                >
                  Sign out
                </button>
              </div>
            </>
          ) : (
            <Link
              to="/login"
              className="text-slate-600 hover:text-slate-400 text-sm transition-colors px-2"
            >
              Login
            </Link>
          )}
        </div>
      </div>
    </nav>
  )
}
