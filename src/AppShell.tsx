import { useState, type ReactNode } from 'react'
import { ChartColumn, FolderClosed, House, LogOut, Menu } from 'lucide-react'
import './app-shell.css'

type Section = 'routine' | 'projects' | 'finance'
type Props = {
  section: Section
  authenticated: boolean
  onNavigate: (section: Section) => void
  onSignOut: () => void
  status?: ReactNode
  children: ReactNode
}

export default function AppShell({ section, authenticated, onNavigate, onSignOut, status, children }: Props) {
  const [sidebar, setSidebar] = useState(true)
  const links = [
    { label: 'Minha Rotina', section: 'routine', icon: House },
    { label: 'Meus Projetos', section: 'projects', icon: FolderClosed },
    { label: 'Finanças', section: 'finance', icon: ChartColumn },
  ] as const

  function navigation(lateral = false) {
    return <nav aria-label={lateral ? 'Menu lateral' : 'Navegação principal'}>
      {links.map(({ label, section: target, icon: Icon }) => <button key={target}
        aria-current={target === section ? 'page' : undefined}
        onClick={() => { onNavigate(target); window.scrollTo(0, 0) }}>
        {lateral && <Icon size={17} strokeWidth={1.65} aria-hidden />}{label}
      </button>)}
    </nav>
  }

  return <div id={section === 'finance' ? 'financas' : undefined} className={`app-shell ${sidebar ? 'with-sidebar' : ''}`}>
    <header className="app-header">
      <div className="brand">
        <button aria-label="Menu lateral" aria-expanded={sidebar} aria-controls="app-sidebar"
          onClick={() => setSidebar(!sidebar)}><Menu size={17} aria-hidden /></button>
        Minha Rotina
      </div>
      {navigation()}
      <div className="status">
        {authenticated ? <>{status}<button className="sign-out" onClick={onSignOut}><LogOut size={15} aria-hidden /> Sair</button></> : <span title="Os dados ficam neste navegador e não sincronizam entre dispositivos.">Demonstração local<span className="hidden sm:inline"> · não sincroniza</span></span>}
      </div>
    </header>
    <aside id="app-sidebar" className="app-sidebar" hidden={!sidebar}>{navigation(true)}</aside>
    {children}
  </div>
}
