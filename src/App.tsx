import { BarChart3, Flag, Home, List, User } from 'lucide-react'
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
        <a className="rail-logo" href="#/" aria-label="Runnering home">
          <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
            <path d="M6 22c5 0 6-12 11-12s4 7 9 7" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" />
          </svg>
        </a>
        <div className="rail-nav">
          {NAV.map(({ path, label, icon: Icon }) => (
            <a key={path} href={`#/${path}`} className={`rail-link${page === path ? ' active' : ''}`} aria-label={label} title={label} aria-current={page === path ? 'page' : undefined}>
              <Icon size={21} strokeWidth={1.8} />
            </a>
          ))}
        </div>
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

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  )
}
