import { BarChart3, Flag, Home, List, RefreshCw, User } from 'lucide-react'
import { StridingR } from './components/Logo'
import { StoreProvider } from './lib/provider'
import { useRoute, useStore } from './lib/store'
import Dashboard from './pages/Dashboard'
import Runs from './pages/Runs'
import Compare from './pages/Compare'
import Analytics from './pages/Analytics'
import Races from './pages/Races'
import Strategy from './pages/Strategy'
import Profile from './pages/Profile'

const NAV = [
  { path: '', label: 'Dashboard', icon: Home },
  { path: 'runs', label: 'Run history', icon: List },
  { path: 'analytics', label: 'Analytics', icon: BarChart3 },
  { path: 'races', label: 'Races', icon: Flag },
  { path: 'profile', label: 'Profile', icon: User },
]

function Shell() {
  const [page = '', arg, ...rest] = useRoute()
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
          : page === 'runs' ? (arg === 'compare' ? <Compare ids={rest} /> : <Runs selectedId={arg} />)
          : page === 'analytics' ? <Analytics tab={arg} />
          : page === 'races' ? (arg ? <Strategy raceId={arg} /> : <Races />)
          : page === 'profile' ? <Profile />
          : <Dashboard />}
      </main>
    </div>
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
