import { useEffect, useRef, useState } from 'react'
import { bahiaToday } from './domain'
import { currentCardBill, isMonthlyExpense, isNotFutureCreditTransaction, needsFinancialCategory } from './finance-history'
import type { createDataAccess, FinancialWorkspace } from './data'
import { financialCategories, financialCategoryLabels, isFinancialCategory, type FinancialAccount, type FinancialConnection, type FinancialSyncExecution, type FinancialTransaction } from './types'

type FinanceAccess = Pick<ReturnType<typeof createDataAccess>, 'loadFinancialWorkspace' | 'syncFinancialConnection' | 'saveFinancialCategory' | 'saveFinancialNecessity' | 'saveFinancialBudget'>

export default function FinanceView({ dataAccess, authenticated }: { dataAccess: FinanceAccess; authenticated: boolean }) {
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
  const [budgetDraft, setBudgetDraft] = useState<{ monthly: string; categories: Partial<Record<(typeof financialCategories)[number], string>> }>({ monthly: '', categories: {} })
  const autoSyncStartedFor = useRef<FinanceAccess | null>(null)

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
    if (authenticated && autoSyncStartedFor.current === dataAccess) return
    if (authenticated) autoSyncStartedFor.current = dataAccess
    let active = true
    async function loadAndSync() {
      const loaded = await refresh()
      if (!active || !loaded) return
      let syncError = ''
      for (const connection of loaded.connections.filter(({ status }) => status === 'ACTIVE')) {
        setSyncingConnectionId(connection.id)
        try {
          const result = await dataAccess.syncFinancialConnection(connection.id)
          if (active) setSyncMessage(syncSummary(connection.institution_name, result))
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
    setError('')
    try {
      const monthly = Number(budgetDraft.monthly)
      const categories = Object.fromEntries(Object.entries(budgetDraft.categories).filter(([, value]) => value !== '').map(([category, value]) => [category, Number(value)])) as Partial<Record<(typeof financialCategories)[number], number>>
      await dataAccess.saveFinancialBudget(budgetMonth, monthly, categories)
      setBudgetEditing(false)
      await refresh()
    } catch (cause) {
      setError(readableFinanceError(cause))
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
  const monthTransactions = workspace.transactions.filter((transaction) => transaction.transaction_date.startsWith(budgetMonth.slice(0, 7)))
  const expenses = monthTransactions.filter((transaction) => isMonthlyExpense(transaction, accountById.get(transaction.account_id)?.account_type ?? 'CREDIT', today))
  const checkingExpenses = expenses
  const recentMonthTransactions = monthTransactions.filter((transaction) => isNotFutureCreditTransaction(transaction, accountById.get(transaction.account_id)?.account_type ?? 'CREDIT', today))
  const checkingSpent = checkingExpenses.reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0)
  const spent = expenses.reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0)
  const checkingBalances = new Map<string, number>()
  for (const account of workspace.accounts.filter(({ account_type, balance }) => account_type === 'BANK' && balance !== null)) {
    checkingBalances.set(account.currency_code, (checkingBalances.get(account.currency_code) ?? 0) + (account.balance ?? 0))
  }
  const weeklyCheckingSpending = Array.from({ length: 5 }, (_, index) => {
    const startDay = index * 7 + 1
    const endDay = Math.min(startDay + 6, new Date(Number(budgetMonth.slice(0, 4)), Number(budgetMonth.slice(5, 7)), 0).getDate())
    const amount = checkingExpenses.filter(({ transaction_date }) => {
      const day = Number(transaction_date.slice(8, 10))
      return day >= startDay && day <= endDay
    }).reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0)
    return { label: `${startDay}–${endDay}`, amount }
  })
  const spendingByCategory = new Map<(typeof financialCategories)[number], number>()
  let uncategorized = 0
  for (const transaction of expenses) {
    if (isFinancialCategory(transaction.manual_category) && transaction.manual_category !== 'transferencias' && transaction.manual_category !== 'receitas') spendingByCategory.set(transaction.manual_category, (spendingByCategory.get(transaction.manual_category) ?? 0) + Math.abs(transaction.amount))
    else if (!transaction.manual_category) uncategorized += Math.abs(transaction.amount)
  }
  const activeBudget = workspace.budgets.find((budget) => budget.month === budgetMonth)
  const monthlyLimit = activeBudget?.monthly_limit ?? null
  const monthLabel = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${budgetMonth}T12:00:00Z`))
  const monthCanGoBack = budgetMonth > '2026-11-01'
  const monthCanGoForward = budgetMonth < currentMonth
  function shiftBudgetMonth(amount: number) {
    const date = new Date(`${budgetMonth}T00:00:00Z`)
    date.setUTCMonth(date.getUTCMonth() + amount)
    setBudgetMonth(`${date.toISOString().slice(0, 7)}-01`)
  }
  function openBudgetEditor() {
    setBudgetDraft({ monthly: String(activeBudget?.monthly_limit ?? ''), categories: Object.fromEntries(financialCategories.map((category) => [category, activeBudget?.category_limits?.[category] === undefined ? '' : String(activeBudget.category_limits[category])])) })
    setBudgetEditing(true)
  }

  return <main className="mt-8 min-w-0" aria-labelledby="finance-heading">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-sm font-medium text-muted">Contas, cartões e movimentações</p><h1 id="finance-heading" className="mt-1 text-3xl font-semibold tracking-[-.04em] sm:text-4xl">Minhas Finanças<span className="text-[#a2afa5]">.</span></h1></div>
      {authenticated && workspace.connections.length > 0 && <p className="text-sm text-muted">Dados importados das instituições conectadas</p>}
    </div>

    {error && <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {syncMessage && <div role="status" className="mt-4 rounded-xl border border-[#dce5dd] bg-white p-3 text-sm text-[#345d43]">{syncMessage}</div>}

    {!authenticated ? <section className="mt-5 rounded-[1.5rem] border border-dashed border-[#cbd7cc] bg-white/70 px-6 py-8" aria-label="Finanças indisponível na demonstração local"><h2 className="font-semibold">Conecte o Supabase para consultar suas finanças.</h2><p className="mt-1 max-w-xl text-sm leading-6 text-muted">A demonstração local não contém dados bancários e não executa sincronizações.</p></section>
      : loading && workspace.connections.length === 0 ? <div role="status" className="mt-5 rounded-2xl border border-[#e4eae4] bg-white p-6 text-sm text-muted">Carregando dados financeiros…</div>
        : error && workspace.connections.length === 0 && workspace.accounts.length === 0 && workspace.transactions.length === 0 && workspace.bills.length === 0 ? <section className="mt-5 rounded-[1.5rem] border border-[#e4eae4] bg-white px-6 py-8"><h2 className="font-semibold">Finanças ainda não está preparada neste projeto Supabase.</h2><p className="mt-1 max-w-xl text-sm leading-6 text-muted">As tabelas financeiras precisam ser aplicadas ao projeto conectado antes de listar instituições e movimentações.</p></section>
        : <>
            <section className="mt-6" aria-labelledby="monthly-bi-heading">
              <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm font-medium capitalize text-muted">Controle de gastos</p><h2 id="monthly-bi-heading" className="mt-1 text-2xl font-semibold capitalize tracking-[-.03em]">{monthLabel}</h2></div><div className="flex items-center gap-2 rounded-full border border-[#dce5dd] bg-white px-2 py-1.5"><button type="button" aria-label="Mês anterior" disabled={!monthCanGoBack} onClick={() => shiftBudgetMonth(-1)} className="grid h-8 w-8 place-items-center rounded-full text-lg text-[#365b4b] hover:bg-[#f1f5f0] disabled:opacity-30">‹</button><button type="button" aria-label="Próximo mês" disabled={!monthCanGoForward} onClick={() => shiftBudgetMonth(1)} className="grid h-8 w-8 place-items-center rounded-full text-lg text-[#365b4b] hover:bg-[#f1f5f0] disabled:opacity-30">›</button></div></div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <MetricCard label="Gastos no mês" value={formatMoney(spent, 'BRL')} detail={`${expenses.length} saídas das contas, incluindo fatura paga`} />
                <article className="rounded-[1.35rem] border border-[#dce8d2] bg-[#eaf5da] p-5"><div className="flex items-start justify-between gap-3"><div><p className="text-sm text-[#60736a]">{monthlyLimit === null ? 'Sem orçamento definido' : spent > monthlyLimit ? 'Acima do orçamento' : 'Disponível no mês'}</p><p className="mt-2 text-2xl font-semibold tracking-[-.04em]">{monthlyLimit === null ? 'Defina um teto' : formatMoney(Math.abs(monthlyLimit - spent), 'BRL')}</p>{monthlyLimit !== null && <p className="mt-1 text-xs text-muted">Orçamento de {formatMoney(monthlyLimit, 'BRL')}</p>}</div><button type="button" onClick={openBudgetEditor} className="rounded-full border border-[#cad8c9] bg-white/70 px-3 py-2 text-xs font-medium text-[#315845] hover:bg-white">{activeBudget ? 'Editar orçamento' : 'Definir orçamento'}</button></div>{monthlyLimit !== null && <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/80"><div className={`h-full rounded-full ${spent > monthlyLimit ? 'bg-[#b55146]' : 'bg-[#8daf42]'}`} style={{ width: `${monthlyLimit > 0 ? Math.min(spent / monthlyLimit * 100, 100) : 0}%` }} /></div>}</article>
              </div>
              <section className="mt-3 rounded-[1.35rem] border border-[#e2e9e2] bg-white p-5" aria-labelledby="spending-chart-heading"><h3 id="spending-chart-heading" className="font-semibold">Saídas por semana</h3><p className="mt-1 text-xs text-muted">Débitos feitos nas contas bancárias em {monthLabel}</p><div className="mt-4 grid h-36 grid-cols-5 items-end gap-3" role="img" aria-label={`Saídas semanais da conta em ${monthLabel}`}>{weeklyCheckingSpending.map(({ label, amount }) => <div key={label} className="flex h-full flex-col items-center justify-end gap-2"><span className="text-[10px] tabular-nums text-muted">{formatMoney(amount, 'BRL')}</span><div className="flex h-20 w-full items-end overflow-hidden rounded-t-md bg-[#f1f5f0]"><div className="w-full rounded-t-md bg-[#527b63]" style={{ height: `${checkingSpent ? Math.max(amount ? 6 : 0, amount / Math.max(...weeklyCheckingSpending.map(({ amount: value }) => value), 1) * 100) : 0}%` }} /></div><span className="text-xs text-muted">{label}</span></div>)}</div></section>
              <div className="mt-3 grid gap-3 lg:grid-cols-[1fr_1fr]">
                <section className="rounded-[1.35rem] border border-[#e2e9e2] bg-white p-5" aria-labelledby="category-budget-heading"><div className="flex items-center justify-between gap-3"><div><h3 id="category-budget-heading" className="font-semibold">Orçamento por categoria</h3><p className="mt-1 text-xs text-muted">Limites e saídas classificadas</p></div><button type="button" onClick={openBudgetEditor} className="rounded-full border border-[#dce5dd] px-3 py-2 text-xs font-medium text-[#315845]">Editar</button></div><div className="mt-3 divide-y divide-[#edf0ed]">{financialCategories.filter((category) => category !== 'transferencias' && category !== 'receitas' && ((spendingByCategory.get(category) ?? 0) > 0 || activeBudget?.category_limits?.[category] !== undefined)).map((category) => { const amount = spendingByCategory.get(category) ?? 0; const limit = activeBudget?.category_limits?.[category]; const over = limit !== undefined && amount > limit; return <div key={category} className="py-3"><div className="flex justify-between gap-3 text-sm"><span>{financialCategoryLabels[category]}</span><span className="tabular-nums text-muted">{formatMoney(amount, 'BRL')} / {limit === undefined ? 'sem limite' : formatMoney(limit, 'BRL')}</span></div>{limit !== undefined && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#edf1ed]"><div className={`h-full rounded-full ${over ? 'bg-[#bd5c4f]' : 'bg-[#91b64c]'}`} style={{ width: `${limit > 0 ? Math.min(amount / limit * 100, 100) : 0}%` }} /></div>}</div> })}{financialCategories.every((category) => category === 'transferencias' || category === 'receitas' || (!(spendingByCategory.get(category) ?? 0) && activeBudget?.category_limits?.[category] === undefined)) && <p className="py-3 text-sm text-muted">Categorias aparecem aqui conforme você classifica as movimentações.</p>}</div><div className="flex justify-between rounded-xl bg-[#f6f8f5] px-3.5 py-3 text-sm"><span className="text-muted">Sem categoria</span><span className="font-medium tabular-nums">{formatMoney(uncategorized, 'BRL')}</span></div></section>
                <section className="rounded-[1.35rem] border border-[#e2e9e2] bg-white p-5" aria-labelledby="monthly-transactions-heading"><div className="flex items-center justify-between gap-3"><div><h3 id="monthly-transactions-heading" className="font-semibold">Movimentações do mês</h3><p className="mt-1 text-xs text-muted">{monthTransactions.length} lançamentos importados</p></div></div><div className="mt-3 divide-y divide-[#edf0ed]">{[...recentMonthTransactions].sort((a, b) => b.transaction_date.localeCompare(a.transaction_date)).slice(0, 6).map((transaction) => <div key={transaction.id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-medium">{transaction.description}</p><p className="mt-1 text-xs text-muted">{formatDate(transaction.transaction_date)} · {transaction.manual_category ? financialCategoryLabels[transaction.manual_category as (typeof financialCategories)[number]] ?? transaction.manual_category : 'Sem categoria'}</p></div><p className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(transaction.amount, transaction.currency_code)}</p></div>)}{recentMonthTransactions.length === 0 && <p className="py-4 text-sm text-muted">Nenhuma movimentação efetivada neste mês.</p>}</div></section>
              </div>
            </section>

            <section className="mt-8" aria-labelledby="credit-heading"><h2 id="credit-heading" className="text-xl font-semibold">Acompanhamento de crédito</h2><p className="mt-1 text-sm text-muted">Compras e parcelas no cartão ficam na fatura; o gasto mensal conta quando a fatura é paga.</p><div role="region" aria-label="Cartões e faturas atuais" tabIndex={0} className="mt-3 max-h-[70vh] space-y-3 overflow-y-auto overscroll-contain pr-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#244b3f]">{creditAccounts.length > 0 ? creditAccounts.map((account) => <CreditAccountPanel key={account.id} account={account} institution={connectionById.get(account.connection_id)?.institution_name ?? 'Instituição'} bills={workspace.bills.filter((bill) => bill.account_id === account.id)} transactions={workspace.transactions.filter((transaction) => transaction.account_id === account.id)} today={today} />) : <p className="rounded-[1.35rem] border border-dashed border-[#cbd7cc] bg-white p-5 text-sm text-muted">Nenhum cartão de crédito conectado.</p>}</div></section>

            <section className="mt-8" aria-labelledby="balances-heading"><h2 id="balances-heading" className="text-xl font-semibold">Saldos e classificação</h2><p className="mt-1 text-sm text-muted">Dinheiro disponível nas contas e organização das movimentações.</p>
              <article className="mt-3 rounded-[1.35rem] border border-[#e2e9e2] bg-white p-5" aria-labelledby="account-total-heading"><div className="flex flex-wrap items-baseline justify-between gap-3"><div><h3 id="account-total-heading" className="font-semibold">Saldo total nas contas</h3><p className="mt-1 text-xs text-muted">Totais separados por moeda</p></div><div className="flex flex-wrap gap-2">{[...checkingBalances].map(([currency, amount]) => <p key={currency} className="rounded-xl bg-[#f6f8f5] px-3 py-2 text-lg font-semibold tabular-nums">{formatMoney(amount, currency)}</p>)}{checkingBalances.size === 0 && <p className="text-sm text-muted">Saldos ainda não informados.</p>}</div></div><div className="mt-4 border-t border-[#e8ede8] pt-3"><h4 className="text-sm font-medium">Saldo por conta</h4>{bankAccounts.length > 0 ? <ul className="mt-2 divide-y divide-[#edf0ed]">{bankAccounts.map((account) => <li key={account.id} className="flex items-center justify-between gap-3 py-3"><span className="min-w-0"><span className="block truncate text-sm font-medium">{account.name}</span><span className="mt-0.5 block text-xs text-muted">{connectionById.get(account.connection_id)?.institution_name ?? 'Instituição'} · {account.subtype ?? 'Conta bancária'}</span></span><span className="shrink-0 text-sm font-semibold tabular-nums">{account.balance === null ? 'Não informado' : formatMoney(account.balance, account.currency_code)}</span></li>)}</ul> : <p className="mt-2 text-sm text-muted">Nenhuma conta bancária conectada.</p>}</div></article>

              <details className="group mt-3" aria-labelledby="transactions-heading"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl border border-[#e4eae4] bg-white px-5 py-4 hover:bg-[#f8faf8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#244b3f]"><h3 id="transactions-heading" className="text-base font-semibold">Classificação de movimentações ({visibleTransactions.length})</h3><span aria-hidden="true" className="shrink-0 text-sm text-muted transition-transform group-open:rotate-90">▶</span></summary>
                {visibleTransactions.length > 0 && <div className="mt-3 max-h-[70vh] divide-y divide-[#e8ede8] overflow-y-auto overscroll-contain rounded-[1.4rem] border border-[#e4eae4] bg-white">{visibleTransactions.map((transaction) => <TransactionRow key={transaction.id} transaction={transaction} account={accountById.get(transaction.account_id)} institution={connectionById.get(accountById.get(transaction.account_id)?.connection_id ?? '')?.institution_name ?? 'Instituição'} categorySaving={categorySavingId === transaction.id} necessitySaving={necessitySavingId === transaction.id} onCategoryChange={(value) => void saveCategory(transaction, value)} onNecessityChange={(value) => void saveNecessity(transaction, value)} />)}</div>}
                {visibleTransactions.length === 0 && <p className="mt-3 rounded-2xl bg-white p-5 text-sm text-muted">Nenhuma movimentação pendente de classificação.</p>}
              </details>

              <details className="group mt-3" aria-labelledby="connections-heading"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl border border-[#e4eae4] bg-white px-5 py-4 hover:bg-[#f8faf8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#244b3f]"><h3 id="connections-heading" className="text-base font-semibold">Instituições conectadas</h3><span aria-hidden="true" className="shrink-0 text-sm text-muted transition-transform group-open:rotate-90">▶</span></summary><div className="mt-3 grid gap-3 md:grid-cols-2">{workspace.connections.length === 0 && <article className="rounded-[1.4rem] border border-dashed border-[#cbd7cc] bg-white/70 p-5"><h4 className="font-semibold">Nenhuma instituição conectada.</h4><p className="mt-1 text-sm text-muted">As conexões autorizadas aparecerão aqui depois de cadastradas.</p></article>}{workspace.connections.map((connection) => {
                const latestExecution = workspace.syncExecutions.find(({ connection_id }) => connection_id === connection.id)
                const status = connectionStatus(connection.status, latestExecution)
                const isSyncing = syncingConnectionId === connection.id
                return <article key={connection.id} className="rounded-[1.4rem] border border-[#e4eae4] bg-white p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="font-semibold">{connection.institution_name}</h4><p className="mt-1 text-sm text-muted">{connection.provider === 'pluggy' ? 'Conectada pela Pluggy' : connection.provider}</p></div><span className={`rounded-full px-3 py-1 text-xs font-medium ${status.tone}`}>{status.label}</span></div><p className="mt-4 text-xs text-muted">{connection.last_synced_at ? `Última sincronização concluída em ${formatTimestamp(connection.last_synced_at)}` : 'Ainda não há uma sincronização concluída.'}</p>{latestExecution && <p className="mt-1 text-xs text-muted">Última tentativa: {formatTimestamp(latestExecution.started_at)} · {executionLabel(latestExecution.status)}</p>}<button type="button" disabled={connection.status !== 'ACTIVE' || syncingConnectionId !== null} onClick={() => void sync(connection)} className="mt-4 rounded-full bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-[#244b3f] disabled:cursor-not-allowed disabled:opacity-50">{isSyncing ? 'Sincronizando…' : 'Sincronizar agora'}</button></article>
              })}</div></details>
            </section>
          </>}
    {budgetEditing && <div className="fixed inset-0 z-50 grid place-items-center bg-[#10251f]/35 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setBudgetEditing(false) }}><form role="dialog" aria-modal="true" aria-labelledby="budget-dialog-title" onSubmit={(event) => void saveBudget(event)} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[1.5rem] bg-white p-5 shadow-2xl sm:p-7"><div className="flex items-start justify-between gap-3"><div><h2 id="budget-dialog-title" className="text-xl font-semibold capitalize">Orçamento de {monthLabel}</h2><p className="mt-1 text-sm text-muted">Os limites ficam vinculados ao mês e são salvos no Supabase.</p></div><button type="button" aria-label="Fechar" onClick={() => setBudgetEditing(false)} className="grid h-9 w-9 place-items-center rounded-full text-xl text-muted hover:bg-[#f3f6f3]">×</button></div><label className="mt-5 block text-sm font-medium">Teto total do mês<input required type="number" min="0" step="0.01" value={budgetDraft.monthly} onChange={(event) => setBudgetDraft((draft) => ({ ...draft, monthly: event.target.value }))} className="mt-2 w-full rounded-xl border border-[#dce5dd] px-3.5 py-3 text-lg font-semibold tabular-nums" /></label><div className="mt-5"><h3 className="text-sm font-semibold">Limites por categoria <span className="font-normal text-muted">(opcionais)</span></h3><div className="mt-2 grid gap-2 sm:grid-cols-2">{financialCategories.filter((category) => category !== 'transferencias' && category !== 'receitas').map((category) => <label key={category} className="text-xs text-muted">{financialCategoryLabels[category]}<input aria-label={`Limite para ${financialCategoryLabels[category]}`} type="number" min="0" step="0.01" placeholder="Sem limite" value={budgetDraft.categories[category] ?? ''} onChange={(event) => setBudgetDraft((draft) => ({ ...draft, categories: { ...draft.categories, [category]: event.target.value } }))} className="mt-1 w-full rounded-lg border border-[#dce5dd] px-3 py-2.5 text-sm text-ink" /></label>)}</div></div><div className="mt-6 flex justify-end gap-2"><button type="button" onClick={() => setBudgetEditing(false)} className="rounded-full border border-[#dce5dd] px-4 py-2.5 text-sm">Cancelar</button><button type="submit" disabled={budgetSaving} className="rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-white disabled:opacity-50">{budgetSaving ? 'Salvando…' : 'Salvar orçamento'}</button></div></form></div>}
  </main>
}

function MetricCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <article className="rounded-[1.35rem] border border-[#e2e9e2] bg-white p-5"><p className="text-sm text-muted">{label}</p><p className="mt-2 text-2xl font-semibold tracking-[-.04em]">{value}</p><p className="mt-2 text-xs text-muted">{detail}</p></article>
}

function CreditAccountPanel({ account, institution, bills, transactions, today }: { account: FinancialAccount; institution: string; bills: FinancialWorkspace['bills']; transactions: FinancialWorkspace['transactions']; today: string }) {
  const bill = currentCardBill(bills, transactions, new Set([account.id]), account.currency_code, today)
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
  return <article className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2 px-4 py-4 sm:px-5"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-baseline gap-x-2 gap-y-1"><h3 className="break-words text-sm font-medium">{transaction.description}</h3><span className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${transaction.status === 'PENDING' ? 'bg-[#f4f0df] text-[#806922]' : 'bg-moss text-[#4e6b57]'}`}>{transaction.status === 'PENDING' ? 'Pendente' : 'Efetivada'}</span></div><p className="mt-1 text-xs text-muted">{formatDate(transaction.transaction_date)} · {institution} · {account?.name ?? 'Conta'}</p><p className="mt-1 text-xs text-muted">{[transaction.provider_type, transaction.operation_type, transaction.merchant_name].filter(Boolean).join(' · ') || 'Tipo não informado'}</p><div className="mt-2 flex flex-wrap items-center gap-2"><label className="text-xs font-medium text-muted" htmlFor={`category-${transaction.id}`}>Categoria</label><select id={`category-${transaction.id}`} value={selectedCategory} disabled={categorySaving} onChange={(event) => onCategoryChange(event.target.value)} className="rounded-lg border border-[#dbe4dc] bg-white px-2 py-1.5 text-xs"><option value="">Sem categoria</option>{transaction.manual_category && !isFinancialCategory(transaction.manual_category) && <option value={transaction.manual_category}>Manual · {transaction.manual_category}</option>}{financialCategories.map((category) => <option key={category} value={category}>{financialCategoryLabels[category]}</option>)}</select><label className="ml-2 text-xs font-medium text-muted" htmlFor={`necessity-${transaction.id}`}>Minha avaliação</label><select id={`necessity-${transaction.id}`} value={transaction.is_necessary == null ? '' : String(transaction.is_necessary)} disabled={necessitySaving} onChange={(event) => onNecessityChange(event.target.value)} className="rounded-lg border border-[#dbe4dc] bg-white px-2 py-1.5 text-xs"><option value="">Não avaliada</option><option value="true">Necessária</option><option value="false">Não necessária</option></select></div>{transaction.installment_number !== null && <p className="mt-1 text-[11px] text-muted">A avaliação vale para esta movimentação; classifique cada parcela quando ela aparecer.</p>}</div><p className="shrink-0 text-sm font-semibold">{formatMoney(transaction.amount, transaction.currency_code)}</p></article>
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

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(amount)
  } catch {
    return `${amount.toLocaleString('pt-BR')} ${currency}`
  }
}
