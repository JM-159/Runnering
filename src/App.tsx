import { BarChart3, Flag, Home, List, RefreshCw, User } from 'lucide-react'
import { StoreProvider } from './lib/provider'
import { useRoute, useStore } from './lib/store'
import Dashboard from './pages/Dashboard'
import Runs from './pages/Runs'
import Analytics from './pages/Analytics'
import Races from './pages/Races'
import Profile from './pages/Profile'

const NAV = [
  { path: '', label: 'Dashboard', icon: Home },
  { path: 'runs', label: 'Run history', icon: List },
  { path: 'analytics', label: 'Analytics', icon: BarChart3 },
  { path: 'races', label: 'Races', icon: Flag },
  { path: 'profile', label: 'Profile', icon: User },
]

function Shell() {
  const [page = '', arg] = useRoute()
  const { source } = useStore()
  return (
    <div className="app">
      <nav className="rail" aria-label="Main">
        <a className="rail-logo" href="#/">
          <span className="rail-mark">
            <StridingR size={26} />
          </span>
          Runnering
        </a>
        <div className="rail-nav">
          {NAV.map(({ path, label, icon: Icon }) => (
            <a key={path} href={`#/${path}`} className={`rail-link${page === path ? ' active' : ''}`} title={label} aria-current={page === path ? 'page' : undefined}>
              <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
              <span>{label}</span>
            </a>
          ))}
        </div>
        <RailSync />
      </nav>
      <main className="main">
        {source === 'loading' ? null // a moment, so sample data doesn't flash before Garmin data
          : page === 'runs' ? <Runs selectedId={arg} />
          : page === 'analytics' ? <Analytics tab={arg} />
          : page === 'races' ? <Races />
          : page === 'profile' ? <Profile />
          : <Dashboard />}
      </main>
    </div>
  )
}

/**
 * Runnering's mark, the striding R: the R's stem kicks back like a trailing leg and its
 * leg strides forward. One colour; at this size the speed marks and ground line are left out.
 */
function StridingR({ size, color = '#fff' }: { size: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 200 200" aria-hidden="true">
      <g transform="translate(100 100) scale(0.82) translate(-80 -94)" fill="none" stroke={color} strokeWidth="20" strokeLinecap="round" strokeLinejoin="round">
        <path d="M66 38 L64 116 L48 142 L28 136" />
        <path d="M66 40 C104 32 132 46 130 70 C128 92 100 100 68 96" />
        <path d="M84 98 L114 120 L110 152 L130 154" />
      </g>
    </svg>
  )
}

/** When Garmin last synced, at the foot of the side menu. */
function RailSync() {
  const { garmin, source } = useStore()
  if (source !== 'garmin' || !garmin) return null
  const at = new Date(garmin.syncedAt)
  const today = new Date().toDateString() === at.toDateString()
  const when = `${today ? 'today' : at.toLocaleDateString('en-US', { weekday: 'long' })}, ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()}`
  return (
    <div className="rail-foot">
      <b><RefreshCw size={15} aria-hidden="true" />Garmin</b>
      Synced {when}
    </div>
  )
}

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  )
}
