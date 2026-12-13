import { useEffect, useRef, useState } from 'react'
import { bahiaToday } from './domain'
import { currentCardBill, financialCleanupCutoff, isNotFutureCreditTransaction, needsFinancialCategory } from './finance-history'
import type { createDataAccess, FinancialWorkspace } from './data'
import { financialCategories, financialCategoryLabels, isFinancialCategory, type FinancialAccount, type FinancialConnection, type FinancialSyncExecution, type FinancialTransaction } from './types'
import { ChartColumn, ChevronDown, ChevronLeft, ChevronRight, CreditCard, Flame, FolderClosed, House, Landmark, LogOut, Menu, RefreshCw } from 'lucide-react'
import FinanceCharts from './FinanceCharts'
import { summarizeMonth } from './finance-summary'
import './finance.css'

type FinanceAccess = Pick<ReturnType<typeof createDataAccess>, 'loadFinancialWorkspace' | 'syncFinancialConnection' | 'saveFinancialCategory' | 'saveFinancialNecessity' | 'saveFinancialBudget'>

type Navigate = (section: 'routine' | 'projects' | 'finance') => void

function Navigation({ sidebar, onNavigate }: { sidebar?: boolean; onNavigate: Navigate }) {
  const links = [
    { label: 'Minha Rotina', section: 'routine', icon: House },
    { label: 'Meus Projetos', section: 'projects', icon: FolderClosed },
    { label: 'Finanças', section: 'finance', icon: ChartColumn },
  ] as const
  return <nav aria-label={sidebar ? 'Menu lateral' : 'Navegação principal'}>
    {links.map(({ label, section, icon: Icon }) =>
      <button key={section} aria-current={section === 'finance' ? 'page' : undefined}
        onClick={() => { onNavigate(section); window.scrollTo(0, 0) }}>
        {sidebar && <Icon size={17} strokeWidth={1.65} aria-hidden />}{label}
      </button>)}
  </nav>
}

export default function FinanceView({ dataAccess, authenticated, onNavigate, onSignOut }: {
  dataAccess: FinanceAccess
  authenticated: boolean
  onNavigate: Navigate
  onSignOut: () => void
}) {
  const [sidebar, setSidebar] = useState(true)
  const [expanded, setExpanded] = useState(false)
  const pending = useRef<HTMLDetailsElement>(null)
  const budgetDialog = useRef<HTMLDialogElement>(null)
  const [workspace, setWorkspace] = useState<FinancialWorkspace>({ connections: [], accounts: [], transactions: [], bills: [], syncExecutions: [], budgets: [] })
  const [loading, setLoading] = useState(authenticated)
  const [error, setError] = useState('')
  const [syncingConnectionId, setSyncingConnectionId] = useState<string | null>(null)
  const [syncMessage, setSyncMessage] = useState('')
  const [categorySavingId, setCategorySavingId] = useState<string | null>(null)
  const [necessitySavingId, setNecessitySavingId] = useState<string | null>(null)
  const [budgetMonth, setBudgetMonth] = useState(`${bahiaToday().slice(0, 7)}-01`)
  const [budgetEditing, setBudgetEditing] = useState(false)
  const [budgetSaving, setBudgetSaving] = useState(false)
  const [budgetError, setBudgetError] = useState('')
  const [budgetDraft, setBudgetDraft] = useState<{ monthly: string; categories: Partial<Record<(typeof financialCategories)[number], string>> }>({ monthly: '', categories: {} })

  useEffect(() => {
    if (budgetEditing) budgetDialog.current?.showModal()
  }, [budgetEditing])

  async function refresh(): Promise<FinancialWorkspace | null> {
    if (!authenticated) return null
    setLoading(true)
    setError('')
    try {
      const loaded = await dataAccess.loadFinancialWorkspace()
      setWorkspace(loaded)
      return loaded
    } catch (cause) {
      setError(readableFinanceError(cause))
      return null
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    async function loadAndSync() {
      const loaded = await refresh()
      if (!active || !loaded) return
      let syncError = ''
      for (const connection of loaded.connections.filter(({ status }) => status === 'ACTIVE')) {
        if (!active) return
        setSyncingConnectionId(connection.id)
        try {
          await dataAccess.syncFinancialConnection(connection.id)
        } catch (cause) {
          syncError = cause instanceof Error ? cause.message : `Não foi possível sincronizar ${connection.institution_name}.`
        } finally {
          if (active) setSyncingConnectionId(null)
        }
      }
      if (active) await refresh()
      if (active && syncError) setError(syncError)
    }
    void loadAndSync()
    const onFocus = () => { if (document.visibilityState === 'visible') void refresh() }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => { active = false; window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus) }
  }, [dataAccess, authenticated])

  async function sync(connection: FinancialConnection) {
    setSyncingConnectionId(connection.id)
    setSyncMessage('')
    setError('')
    try {
      const result = await dataAccess.syncFinancialConnection(connection.id)
      setSyncMessage(syncSummary(connection.institution_name, result))
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Não foi possível sincronizar ${connection.institution_name}.`)
    } finally {
      setSyncingConnectionId(null)
    }
  }

  async function saveCategory(transaction: FinancialTransaction, value: string) {
    setCategorySavingId(transaction.id)
    setError('')
    try {
      const category = isFinancialCategory(value) ? value : null
      await dataAccess.saveFinancialCategory(transaction.id, category)
      await refresh()
    } catch (cause) {
      setError(readableFinanceError(cause))
    } finally {
      setCategorySavingId(null)
    }
  }

  async function saveNecessity(transaction: FinancialTransaction, value: string) {
    setNecessitySavingId(transaction.id)
    setError('')
    try {
      await dataAccess.saveFinancialNecessity(transaction.id, value === '' ? null : value === 'true')
      await refresh()
    } catch (cause) {
      setError(readableFinanceError(cause))
    } finally {
      setNecessitySavingId(null)
    }
  }

  async function saveBudget(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBudgetSaving(true)
    setBudgetError('')
    try {
      const monthly = Number(budgetDraft.monthly)
      const categories = Object.fromEntries(Object.entries(budgetDraft.categories).filter(([, value]) => value !== '').map(([category, value]) => [category, Number(value)])) as Partial<Record<(typeof financialCategories)[number], number>>
      await dataAccess.saveFinancialBudget(budgetMonth, monthly, categories)
      setBudgetEditing(false)
      await refresh()
    } catch (cause) {
      setBudgetError(readableFinanceError(cause))
    } finally {
      setBudgetSaving(false)
    }
  }

  const accountById = new Map(workspace.accounts.map((account) => [account.id, account]))
  const connectionById = new Map(workspace.connections.map((connection) => [connection.id, connection]))
  const bankAccounts = workspace.accounts.filter((account) => account.account_type === 'BANK')
  const creditAccounts = workspace.accounts.filter((account) => account.account_type === 'CREDIT')
  const today = bahiaToday()
  const visibleTransactions = workspace.transactions.filter((transaction) => needsFinancialCategory(transaction) && isNotFutureCreditTransaction(transaction, accountById.get(transaction.account_id)?.account_type ?? 'CREDIT', today))
  const currentMonth = `${today.slice(0, 7)}-01`
  const monthTransactions = workspace.transactions.filter(transaction => transaction.transaction_date.startsWith(budgetMonth.slice(0, 7)))
  const { spent, weeks, spendingByCategory, categories } = summarizeMonth(budgetMonth, today, monthTransactions, accountById)
  const recent = monthTransactions.filter(transaction => isNotFutureCreditTransaction(transaction, accountById.get(transaction.account_id)?.account_type ?? 'CREDIT', today))
  const latestSync = workspace.connections.map(connection => connection.last_synced_at).filter((date): date is string => !!date).sort().at(-1)
  const cards = creditAccounts.map(account => {
    const bills = workspace.bills.filter(bill => bill.account_id === account.id)
    const transactions = workspace.transactions.filter(transaction => transaction.account_id === account.id)
    const bill = currentCardBill(bills, transactions, new Set([account.id]), account.currency_code, today)
    const institution = connectionById.get(account.connection_id)?.institution_name ?? 'Instituição'
    return { account, institution, bill, transactions }
  })
  const checkingBalances = new Map<string, number>()
  for (const account of workspace.accounts.filter(({ account_type, balance }) => account_type === 'BANK' && balance !== null)) {
    checkingBalances.set(account.currency_code, (checkingBalances.get(account.currency_code) ?? 0) + (account.balance ?? 0))
  }
  const activeBudget = workspace.budgets.find((budget) => budget.month === budgetMonth)
  const monthlyLimit = activeBudget?.monthly_limit ?? null
  const percent = monthlyLimit !== null && monthlyLimit > 0 ? Math.round(spent / monthlyLimit * 100) : null
  const monthLabel = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${budgetMonth}T12:00:00Z`))
  const monthCanGoBack = budgetMonth > financialCleanupCutoff
  const monthCanGoForward = budgetMonth < currentMonth
  function shiftBudgetMonth(amount: number) {
    const date = new Date(`${budgetMonth}T00:00:00Z`)
    date.setUTCMonth(date.getUTCMonth() + amount)
    setExpanded(false)
    setBudgetMonth(`${date.toISOString().slice(0, 7)}-01`)
  }
  function openBudgetEditor() {
    setBudgetError('')
    setBudgetDraft({ monthly: String(activeBudget?.monthly_limit ?? ''), categories: Object.fromEntries(financialCategories.map((category) => [category, activeBudget?.category_limits?.[category] === undefined ? '' : String(activeBudget.category_limits[category])])) })
    setBudgetEditing(true)
  }

  return <div id="financas" className={sidebar ? 'with-sidebar' : ''}>
    <header>
      <div className="brand">
        <button aria-label="Menu lateral" aria-expanded={sidebar} aria-controls="sidebar"
          onClick={() => setSidebar(!sidebar)}><Menu size={17} aria-hidden /></button>
        Minha Rotina
      </div>
      <Navigation onNavigate={onNavigate} />
      <div className="status">
        {authenticated ? <>
          <RefreshCw size={15} aria-hidden className={syncingConnectionId ? 'motion-safe:animate-spin' : ''} />
          <span className="hidden sm:inline">Open Finance</span>
          <span role="status" className="hidden lg:inline">{syncingConnectionId ? '· Sincronizando…' : latestSync ? `· Última sincronização ${formatTimestamp(latestSync)}` : ''}</span>
          <button className="sign-out" onClick={onSignOut}><LogOut size={15} aria-hidden /> Sair</button>
        </> : 'Demonstração local'}
      </div>
    </header>
    <aside id="sidebar" hidden={!sidebar}><Navigation sidebar onNavigate={onNavigate} /></aside>
    <main aria-labelledby="finance-heading">
      <div className="toolbar">
        <div>
          <h1 id="finance-heading">Minhas Finanças</h1>
          <p>Visão geral de contas, cartões e movimentações</p>
        </div>
        {authenticated && <div className="flex flex-wrap items-center gap-2">
          <div className="month-picker">
            <button aria-label="Mês anterior" disabled={!monthCanGoBack} onClick={() => shiftBudgetMonth(-1)}><ChevronLeft size={16} /></button>
            <span aria-live="polite">{monthLabel}</span>
            <button aria-label="Próximo mês" disabled={!monthCanGoForward} onClick={() => shiftBudgetMonth(1)}><ChevronRight size={16} /></button>
          </div>
          <button className="action" onClick={() => {
            if (!pending.current) return
            pending.current.open = true
            pending.current.querySelector('summary')?.focus({ preventScroll: true })
            pending.current.scrollIntoView()
          }} disabled={!visibleTransactions.length}>Categorizar ({visibleTransactions.length})</button>
        </div>}
      </div>

    {error && <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {syncMessage && <div role="status" className="mt-4 rounded-xl border border-[#dce5dd] bg-white p-3 text-sm text-[#345d43]">{syncMessage}</div>}

    {!authenticated ? <section className="mt-5 rounded-[1.5rem] border border-dashed border-[#cbd7cc] bg-white/70 px-6 py-8" aria-label="Finanças indisponível na demonstração local"><h2 className="font-semibold">Conecte o Supabase para consultar suas finanças.</h2><p className="mt-1 max-w-xl text-sm leading-6 text-muted">A demonstração local não contém dados bancários e não executa sincronizações.</p></section>
      : loading && workspace.connections.length === 0 ? <div role="status" className="mt-5 rounded-2xl border border-[#e4eae4] bg-white p-6 text-sm text-muted">Carregando dados financeiros…</div>
        : error && workspace.connections.length === 0 && workspace.accounts.length === 0 && workspace.transactions.length === 0 && workspace.bills.length === 0 ? <section className="panel"><button className="action" onClick={() => void refresh()}>Tentar novamente</button></section>
        : <>
          <section aria-label="Resumo financeiro" className="summary grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-5">
            <article>
              <h2>Saldo Total</h2>
              {[...checkingBalances].map(([currency, balance]) => <strong key={currency}>{formatMoney(balance, currency)}</strong>)}
              {!checkingBalances.size && <strong>Indisponível</strong>}
              <p>Saldo atual das contas</p>
              <footer>{[...new Set(bankAccounts.map(account => connectionById.get(account.connection_id)?.institution_name))].filter(Boolean).join(' · ') || 'Nenhuma conta conectada'}</footer>
            </article>
            <article>
              <h2>Gastos no Mês</h2>
              <strong>{formatMoney(spent, 'BRL')}</strong>
              {percent !== null && <progress value={Math.min(percent, 100)} max="100" aria-label="Orçamento utilizado" />}
              <p>{percent === null ? 'Saídas em reais, incluindo faturas pagas' : `${percent}% do orçamento`}</p>
            </article>
            <article>
              <h2>{cards.length > 1 ? 'Faturas Atuais' : 'Fatura Atual'}</h2>
              {cards.length === 0 && <p>Nenhum cartão conectado</p>}
              {cards.map(({ account, bill, institution }) =>
                <div key={account.id}>
                  <strong className="block">{bill.kind === 'unavailable' ? 'Indisponível' : formatMoney(bill.kind === 'forecast' ? bill.amount : bill.bill.total_amount, account.currency_code)}</strong>
                  <p>{cards.length > 1 && `${institution} · `}{bill.kind === 'imported' ? `Vence em ${formatDate(bill.bill.due_date)}` : bill.kind === 'forecast' ? 'Fatura prevista' : 'Sem dados da fatura'}</p>
                </div>)}
              {cards.length === 1 && cards[0].account.credit_limit !== null && <footer>Limite {formatMoney(cards[0].account.credit_limit, cards[0].account.currency_code)}</footer>}
            </article>
            <article>
              <h2>Orçamento Mensal</h2>
              <strong>{monthlyLimit === null ? 'Não definido' : formatMoney(monthlyLimit, 'BRL')}</strong>
              {monthlyLimit !== null && <p><span className={spent > monthlyLimit ? 'negative' : 'positive'}>
                {formatMoney(Math.abs(monthlyLimit - spent), 'BRL')} {spent > monthlyLimit ? 'acima do limite' : 'disponíveis'}
              </span></p>}
              <button className="edit-budget" onClick={openBudgetEditor}>{activeBudget ? 'Editar orçamento' : 'Definir orçamento'}</button>
            </article>
          </section>
          <FinanceCharts weeks={weeks} categories={categories} spent={spent} month={monthLabel.split(' ')[0]} />
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.38fr)_minmax(0,1fr)]">
            <section className="panel transactions" aria-labelledby="recent-title">
              <h2 id="recent-title">Últimas Movimentações</h2>
              {!recent.length && <p className="px-4 pb-4 text-muted">Nenhuma movimentação neste mês.</p>}
              <div className="history-scroll" id="history">
                {recent.length > 0 && <table>
                  <thead><tr><th>Descrição</th><th>Data</th><th>Valor</th></tr></thead>
                  <tbody>
                    {recent.slice(0, expanded ? recent.length : 5).map(transaction => {
                      const { id, description, transaction_date, amount, currency_code, manual_category } = transaction
                      const isCreditCard = accountById.get(transaction.account_id)?.account_type === 'CREDIT'
                      const signed = displayAmount(amount, isCreditCard)
                      return <tr key={id}>
                        <td>{description}<small>{isFinancialCategory(manual_category) ? financialCategoryLabels[manual_category] : manual_category || 'Sem categoria'}{isCreditCard ? ' · Cartão' : ''}</small></td>
                        <td>{formatDate(transaction_date).replace(/ de \d{4}$/, '')}</td>
                        <td className={signed > 0 ? 'positive' : 'negative'}>{signed > 0 && '+'}{formatMoney(signed, currency_code)}</td>
                      </tr>
                    })}
                  </tbody>
                </table>}
              </div>
              {recent.length > 5 && <button className="expand" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} aria-controls="history">
                {expanded ? 'Mostrar menos' : 'Ver todas as movimentações'} <ChevronDown size={15} aria-hidden />
              </button>}
            </section>
            <section className="panel" aria-labelledby="banks-title">
              <h2 id="banks-title">Cartão de Crédito &amp; Instituições</h2>
              <div className="banks">
                <div>
                  {cards.map(({ account, institution }) => <div className="credit" key={account.id}>
                    <CreditCard className="float-right text-gray-400" size={23} aria-hidden />
                    <b>{institution}</b>
                    <p>{account.name}</p>
                    <p className="mt-2">Limite disponível</p>
                    <strong>{account.available_credit_limit === null ? 'Não informado' : formatMoney(account.available_credit_limit, account.currency_code)}</strong>
                  </div>)}
                  {!cards.length && <p>Nenhum cartão conectado.</p>}
                </div>
                <ul>
                  {workspace.connections.map(connection => {
                    const name = connection.institution_name
                    const status = connectionStatus(connection.status, workspace.syncExecutions.find(item => item.connection_id === connection.id))
                    return <li key={connection.id}>
                      {/nubank/i.test(name) ? <span className="nu" aria-hidden>nu</span> : /santander/i.test(name) ? <span className="santander" aria-hidden><Flame size={23} fill="white" /></span> : <span aria-hidden><Landmark size={18} /></span>}
                      <div><b>{name}</b><p>{status.label}</p></div>
                    </li>
                  })}
                </ul>
              </div>
            </section>
          </div>

          <details className="panel">
            <summary>Limites por categoria</summary>
            <button className="action mt-3" onClick={openBudgetEditor}>Editar orçamento</button>
            {financialCategories.map(category => {
              const amount = spendingByCategory.get(category) ?? 0
              const limit = activeBudget?.category_limits?.[category]
              if (limit === undefined && !amount) return null
              return <div key={category} className="mt-3">
                <div className="flex flex-wrap justify-between gap-2">
                  <span>{financialCategoryLabels[category]}</span>
                  <span className={limit !== undefined && amount > limit ? 'negative' : ''}>{formatMoney(amount, 'BRL')} / {limit === undefined ? 'sem limite' : formatMoney(limit, 'BRL')}</span>
                </div>
                {limit !== undefined && limit > 0 && <progress aria-label={financialCategoryLabels[category]} max={limit} value={Math.min(amount, limit)} />}
              </div>
            })}
            <p className="mt-3">Sem categoria · {formatMoney(spendingByCategory.get('') ?? 0, 'BRL')}</p>
          </details>
          <details className="panel">
            <summary>Cartões e faturas</summary>
            <p className="my-3 text-muted">Compras e parcelas no cartão ficam na fatura. O gasto mensal conta quando a fatura é paga.</p>
            <div className="space-y-3">
              {cards.map(card => <CreditAccountPanel key={card.account.id} {...card} />)}
              {!cards.length && <p>Nenhum cartão de crédito conectado.</p>}
            </div>
          </details>
          <details className="panel">
            <summary>Saldos por conta</summary>
              <article className="mt-3 rounded-[1.35rem] border border-[#e2e9e2] bg-white p-5" aria-labelledby="account-total-heading"><div className="flex flex-wrap items-baseline justify-between gap-3"><div><h3 id="account-total-heading" className="font-semibold">Saldo total nas contas</h3><p className="mt-1 text-xs text-muted">Totais separados por moeda</p></div><div className="flex flex-wrap gap-2">{[...checkingBalances].map(([currency, amount]) => <p key={currency} className="rounded-xl bg-[#f6f8f5] px-3 py-2 text-lg font-semibold tabular-nums">{formatMoney(amount, currency)}</p>)}{checkingBalances.size === 0 && <p className="text-sm text-muted">Saldos ainda não informados.</p>}</div></div><div className="mt-4 border-t border-[#e8ede8] pt-3"><h4 className="text-sm font-medium">Saldo por conta</h4>{bankAccounts.length > 0 ? <ul className="mt-2 divide-y divide-[#edf0ed]">{bankAccounts.map((account) => <li key={account.id} className="flex items-center justify-between gap-3 py-3"><span className="min-w-0"><span className="block truncate text-sm font-medium">{account.name}</span><span className="mt-0.5 block text-xs text-muted">{connectionById.get(account.connection_id)?.institution_name ?? 'Instituição'} · {account.subtype ?? 'Conta bancária'}</span></span><span className="shrink-0 text-sm font-semibold tabular-nums">{account.balance === null ? 'Não informado' : formatMoney(account.balance, account.currency_code)}</span></li>)}</ul> : <p className="mt-2 text-sm text-muted">Nenhuma conta bancária conectada.</p>}</div></article>

          </details>
          <details ref={pending} className="group" aria-labelledby="transactions-heading"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl border border-[#e4eae4] bg-white px-5 py-4 hover:bg-[#f8faf8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#244b3f]"><h3 id="transactions-heading" className="text-base font-semibold">Classificação de movimentações ({visibleTransactions.length})</h3><span aria-hidden="true" className="shrink-0 text-sm text-muted transition-transform group-open:rotate-90">▶</span></summary>
                {visibleTransactions.length > 0 && <div className="mt-3 max-h-[70vh] divide-y divide-[#e8ede8] overflow-y-auto overscroll-contain rounded-[1.4rem] border border-[#e4eae4] bg-white">{visibleTransactions.map((transaction) => <TransactionRow key={transaction.id} transaction={transaction} account={accountById.get(transaction.account_id)} institution={connectionById.get(accountById.get(transaction.account_id)?.connection_id ?? '')?.institution_name ?? 'Instituição'} categorySaving={categorySavingId === transaction.id} necessitySaving={necessitySavingId === transaction.id} onCategoryChange={(value) => void saveCategory(transaction, value)} onNecessityChange={(value) => void saveNecessity(transaction, value)} />)}</div>}
                {visibleTransactions.length === 0 && <p className="mt-3 rounded-2xl bg-white p-5 text-sm text-muted">Nenhuma movimentação pendente de classificação.</p>}
              </details>

          <details className="group" aria-labelledby="connections-heading"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl border border-[#e4eae4] bg-white px-5 py-4 hover:bg-[#f8faf8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#244b3f]"><h3 id="connections-heading" className="text-base font-semibold">Instituições conectadas</h3><span aria-hidden="true" className="shrink-0 text-sm text-muted transition-transform group-open:rotate-90">▶</span></summary><div className="mt-3 grid gap-3 md:grid-cols-2">{workspace.connections.length === 0 && <article className="rounded-[1.4rem] border border-dashed border-[#cbd7cc] bg-white/70 p-5"><h4 className="font-semibold">Nenhuma instituição conectada.</h4><p className="mt-1 text-sm text-muted">As conexões autorizadas aparecerão aqui depois de cadastradas.</p></article>}{workspace.connections.map((connection) => {
                const latestExecution = workspace.syncExecutions.find(({ connection_id }) => connection_id === connection.id)
                const status = connectionStatus(connection.status, latestExecution)
                const isSyncing = syncingConnectionId === connection.id
                return <article key={connection.id} className="rounded-[1.4rem] border border-[#e4eae4] bg-white p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="font-semibold">{connection.institution_name}</h4><p className="mt-1 text-sm text-muted">{connection.provider === 'pluggy' ? 'Conectada pela Pluggy' : connection.provider}</p></div><span className={`rounded-full px-3 py-1 text-xs font-medium ${status.tone}`}>{status.label}</span></div><p className="mt-4 text-xs text-muted">{connection.last_synced_at ? `Última sincronização concluída em ${formatTimestamp(connection.last_synced_at)}` : 'Ainda não há uma sincronização concluída.'}</p>{latestExecution && <p className="mt-1 text-xs text-muted">Última tentativa: {formatTimestamp(latestExecution.started_at)} · {executionLabel(latestExecution.status)}</p>}<button type="button" disabled={connection.status !== 'ACTIVE' || syncingConnectionId !== null} onClick={() => void sync(connection)} className="mt-4 rounded-full bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-[#244b3f] disabled:cursor-not-allowed disabled:opacity-50">{isSyncing ? 'Sincronizando…' : 'Sincronizar agora'}</button></article>
              })}</div></details>
          </>}
      {budgetEditing && <dialog ref={budgetDialog} aria-labelledby="budget-dialog-title"
        onCancel={() => setBudgetEditing(false)}
        onClick={event => { if (event.target === event.currentTarget) setBudgetEditing(false) }}
        className="w-[calc(100%-2rem)] max-w-lg">
        <form onSubmit={(event) => void saveBudget(event)} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[1.5rem] bg-white p-5 shadow-2xl sm:p-7"><div className="flex items-start justify-between gap-3"><div><h2 id="budget-dialog-title" className="text-xl font-semibold capitalize">Orçamento de {monthLabel}</h2><p className="mt-1 text-sm text-muted">Os limites ficam vinculados ao mês e são salvos no Supabase.</p></div><button type="button" aria-label="Fechar" onClick={() => setBudgetEditing(false)} className="grid h-9 w-9 place-items-center rounded-full text-xl text-muted hover:bg-[#f3f6f3]">×</button></div><label className="mt-5 block text-sm font-medium">Teto total do mês<input required type="number" min="0" step="0.01" value={budgetDraft.monthly} onChange={(event) => setBudgetDraft((draft) => ({ ...draft, monthly: event.target.value }))} className="mt-2 w-full rounded-xl border border-[#dce5dd] px-3.5 py-3 text-lg font-semibold tabular-nums" /></label><div className="mt-5"><h3 className="text-sm font-semibold">Limites por categoria <span className="font-normal text-muted">(opcionais)</span></h3><div className="mt-2 grid gap-2 sm:grid-cols-2">{financialCategories.filter((category) => category !== 'transferencias' && category !== 'receitas').map((category) => <label key={category} className="text-xs text-muted">{financialCategoryLabels[category]}<input aria-label={`Limite para ${financialCategoryLabels[category]}`} type="number" min="0" step="0.01" placeholder="Sem limite" value={budgetDraft.categories[category] ?? ''} onChange={(event) => setBudgetDraft((draft) => ({ ...draft, categories: { ...draft.categories, [category]: event.target.value } }))} className="mt-1 w-full rounded-lg border border-[#dce5dd] px-3 py-2.5 text-sm text-ink" /></label>)}</div></div><div className="mt-6 flex justify-end gap-2"><button type="button" onClick={() => setBudgetEditing(false)} className="rounded-full border border-[#dce5dd] px-4 py-2.5 text-sm">Cancelar</button><button type="submit" disabled={budgetSaving} className="rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-white disabled:opacity-50">{budgetSaving ? 'Salvando…' : 'Salvar orçamento'}</button></div>
          {budgetError && <p role="alert" className="mt-3 text-red-800">{budgetError}</p>}
        </form>
      </dialog>}
    </main>
  </div>
}

function CreditAccountPanel({ account, institution, bill, transactions }: {
  account: FinancialAccount
  institution: string
  bill: ReturnType<typeof currentCardBill>
  transactions: FinancialTransaction[]
}) {
  const billTransactions = bill.kind === 'imported'
    ? transactions.filter((transaction) => transaction.external_bill_id === bill.bill.external_bill_id)
    : bill.kind === 'forecast'
      ? transactions.filter((transaction) => transaction.operation_type !== 'PAGAMENTO_FATURA' && (transaction.bill_forecast_month === bill.month || (!transaction.bill_forecast_month && transaction.bill_post_date?.slice(0, 7) === bill.month)))
      : []
  const billLabel = bill.kind === 'imported'
    ? `Fatura atual · vence ${formatDate(bill.bill.due_date)}`
    : bill.kind === 'forecast'
      ? `Fatura prevista · ${new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${bill.month}-01T12:00:00Z`))}`
      : 'Fatura atual'
  const billAmount = bill.kind === 'imported' ? bill.bill.total_amount : bill.kind === 'forecast' ? bill.amount : null
  const billCurrency = bill.kind === 'imported' ? bill.bill.currency_code : account.currency_code

  return <article className="rounded-[1.35rem] border border-[#e2e9e2] bg-white p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">{institution}</h3><p className="mt-1 text-sm text-muted">{account.name}</p></div><span className="rounded-full bg-moss px-3 py-1 text-xs font-medium text-[#4e6b57]">Cartão de crédito</span></div><div className="mt-4 grid gap-4 md:grid-cols-[minmax(12rem,.75fr)_minmax(0,1.25fr)]"><section aria-label={`Limite do cartão ${account.name}`} className="rounded-xl bg-[#f8faf8] p-4"><h4 className="text-sm font-medium">Limite disponível</h4><div className="mt-3"><CreditLimitRing account={account} /></div></section><section className="min-w-0 rounded-xl border border-[#e8ede8] p-4" aria-label={`Fatura do cartão ${account.name}`}><div className="flex flex-wrap items-baseline justify-between gap-2"><div><h4 className="text-sm font-medium">{billLabel}</h4>{bill.kind === 'imported' && bill.bill.minimum_payment_amount !== null && <p className="mt-1 text-xs text-muted">Pagamento mínimo {formatMoney(bill.bill.minimum_payment_amount, bill.bill.currency_code)}</p>}</div><p className="text-lg font-semibold tabular-nums">{billAmount === null ? 'Não disponível' : formatMoney(billAmount, billCurrency)}</p></div>{bill.kind === 'forecast' && <p className="mt-2 text-xs text-muted">Estimativa das compras e parcelas destinadas a esta fatura.</p>}<div className="mt-3 border-t border-[#e2e9e2] pt-2"><h5 className="text-xs font-semibold">Lançamentos da fatura</h5>{bill.kind === 'unavailable' ? <p className="mt-2 text-xs text-muted">A instituição ainda não informou a fatura atual.</p> : billTransactions.length > 0 ? <ul className="mt-1 max-h-60 divide-y divide-[#edf0ed] overflow-y-auto overscroll-contain">{[...billTransactions].sort((left, right) => right.transaction_date.localeCompare(left.transaction_date)).map((transaction) => <li key={transaction.id} className="flex items-start justify-between gap-3 py-2 text-xs"><span className="min-w-0"><span className="block truncate font-medium">{transaction.description}</span><span className="mt-0.5 block text-muted">{formatDate(transaction.transaction_date)}{transaction.status === 'PENDING' ? ' · Pendente' : ''}</span></span><span className="shrink-0 font-medium tabular-nums">{formatMoney(Math.abs(transaction.amount), transaction.currency_code)}</span></li>)}</ul> : <p className="mt-2 text-xs text-muted">A instituição não forneceu os lançamentos detalhados desta fatura.</p>}</div></section></div></article>
}

function readableFinanceError(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : 'Não foi possível carregar seus dados financeiros.'
  if (/could not find the table 'public\.financial_[^']+' in the schema cache/i.test(message)) {
    return 'As tabelas financeiras ainda não foram aplicadas ao projeto Supabase conectado.'
  }
  return message
}

function syncSummary(institution: string, result: Awaited<ReturnType<FinanceAccess['syncFinancialConnection']>>): string {
  return `${institution}. Registros recebidos: ${result.accountsCount} contas, ${result.transactionsCount} movimentações e ${result.billsCount} faturas.`
}

function CreditLimitRing({ account }: { account: FinancialAccount }) {
  const available = account.available_credit_limit
  const limit = account.credit_limit
  const circumference = 2 * Math.PI * 48
  const consumed = available !== null && limit !== null && limit > 0 ? Math.max(0, Math.min(1, (limit - available) / limit)) : 0
  const availableLabel = available === null ? 'Não informado' : formatMoney(available, account.currency_code)
  const limitLabel = limit === null ? 'Limite total não informado' : `de ${formatMoney(limit, account.currency_code)}`

  return <div className="flex min-w-0 items-center gap-3" role="group" aria-label={`Limite disponível do cartão ${account.name}: ${availableLabel}; ${limitLabel}`}>
    <div className="relative h-28 w-28 shrink-0" aria-hidden="true"><svg viewBox="0 0 112 112" className="h-full w-full -rotate-90"><circle cx="56" cy="56" r="48" fill="none" stroke="#dce5dd" strokeWidth="8" /><circle cx="56" cy="56" r="48" fill="none" stroke="#244b3f" strokeWidth="8" strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - consumed)} /></svg><div className="absolute inset-0 flex items-center justify-center px-2 text-center text-[11px] font-semibold leading-tight">{availableLabel}</div></div>
    <div className="min-w-0"><p className="truncate text-sm font-medium">{account.name}</p><p className="mt-1 text-xs text-muted">Disponível {limitLabel}</p></div>
  </div>
}

function TransactionRow({ transaction, account, institution, categorySaving, necessitySaving, onCategoryChange, onNecessityChange }: { transaction: FinancialTransaction; account: FinancialAccount | undefined; institution: string; categorySaving: boolean; necessitySaving: boolean; onCategoryChange: (category: string) => void; onNecessityChange: (value: string) => void }) {
  const selectedCategory = transaction.manual_category ?? ''
  return <article className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2 px-4 py-4 sm:px-5"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-baseline gap-x-2 gap-y-1"><h3 className="break-words text-sm font-medium">{transaction.description}</h3><span className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${transaction.status === 'PENDING' ? 'bg-[#f4f0df] text-[#806922]' : 'bg-moss text-[#4e6b57]'}`}>{transaction.status === 'PENDING' ? 'Pendente' : 'Efetivada'}</span></div><p className="mt-1 text-xs text-muted">{formatDate(transaction.transaction_date)} · {institution} · {account?.name ?? 'Conta'}</p><p className="mt-1 text-xs text-muted">{[transaction.provider_type, transaction.operation_type, transaction.merchant_name].filter(Boolean).join(' · ') || 'Tipo não informado'}</p><div className="mt-2 flex flex-wrap items-center gap-2"><label className="text-xs font-medium text-muted" htmlFor={`category-${transaction.id}`}>Categoria</label><select id={`category-${transaction.id}`} value={selectedCategory} disabled={categorySaving} onChange={(event) => onCategoryChange(event.target.value)} className="rounded-lg border border-[#dbe4dc] bg-white px-2 py-1.5 text-xs"><option value="">Sem categoria</option>{transaction.manual_category && !isFinancialCategory(transaction.manual_category) && <option value={transaction.manual_category}>Manual · {transaction.manual_category}</option>}{financialCategories.map((category) => <option key={category} value={category}>{financialCategoryLabels[category]}</option>)}</select><label className="ml-2 text-xs font-medium text-muted" htmlFor={`necessity-${transaction.id}`}>Minha avaliação</label><select id={`necessity-${transaction.id}`} value={transaction.is_necessary == null ? '' : String(transaction.is_necessary)} disabled={necessitySaving} onChange={(event) => onNecessityChange(event.target.value)} className="rounded-lg border border-[#dbe4dc] bg-white px-2 py-1.5 text-xs"><option value="">Não avaliada</option><option value="true">Necessária</option><option value="false">Não necessária</option></select></div>{transaction.installment_number !== null && <p className="mt-1 text-[11px] text-muted">A avaliação vale para esta movimentação; classifique cada parcela quando ela aparecer.</p>}</div><p className="shrink-0 text-sm font-semibold">{formatMoney(displayAmount(transaction.amount, account?.account_type === 'CREDIT'), transaction.currency_code)}</p></article>
}

function connectionStatus(connection: FinancialConnection['status'], execution: FinancialSyncExecution | undefined): { label: string; tone: string } {
  if (execution?.status === 'FAILED') return { label: 'Falha na última tentativa', tone: 'bg-red-50 text-red-800' }
  if (connection === 'ACTIVE') return { label: 'Ativa', tone: 'bg-moss text-[#4e6b57]' }
  if (connection === 'PENDING') return { label: 'Pendente', tone: 'bg-[#f4f0df] text-[#806922]' }
  if (connection === 'ERROR') return { label: 'Com erro', tone: 'bg-red-50 text-red-800' }
  return { label: 'Desconectada', tone: 'bg-[#f0f3f0] text-muted' }
}

function executionLabel(status: FinancialSyncExecution['status']): string {
  if (status === 'RUNNING') return 'em andamento'
  if (status === 'SUCCEEDED') return 'concluída'
  return 'falhou'
}

function formatTimestamp(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Bahia' }).format(new Date(value))
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value.slice(0, 10)}T12:00:00Z`))
}

// Na Pluggy, os débitos do cartão chegam positivos e os créditos, negativos.
function displayAmount(amount: number, card: boolean) {
  return card ? -amount : amount
}

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(amount)
  } catch {
    return `${amount.toLocaleString('pt-BR')} ${currency}`
  }
}
