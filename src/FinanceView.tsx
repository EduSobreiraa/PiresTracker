import { useEffect, useRef, useState } from 'react'
import { bahiaToday } from './domain'
import { currentCardBill, needsFinancialCategory } from './finance-history'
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
  const santanderAccounts = workspace.accounts.filter((account) => account.account_type === 'BANK' && connectionById.get(account.connection_id)?.institution_name.toLocaleLowerCase('pt-BR').includes('santander'))
  const nubankAccounts = workspace.accounts.filter((account) => account.account_type === 'CREDIT' && connectionById.get(account.connection_id)?.institution_name.toLocaleLowerCase('pt-BR').includes('nubank'))
  const nubankCurrency = nubankAccounts[0]?.currency_code
  const nubankTotalBalance = nubankCurrency && nubankAccounts.every((account) => account.currency_code === nubankCurrency && account.balance !== null)
    ? nubankAccounts.reduce((total, account) => total + (account.balance ?? 0), 0)
    : null
  const nubankAccountIds = new Set(nubankAccounts.map(({ id }) => id))
  const nubankBills = workspace.bills.filter((bill) => nubankAccountIds.has(bill.account_id)).sort((left, right) => left.due_date.localeCompare(right.due_date))
  const today = bahiaToday()
  const nubankBill = currentCardBill(nubankBills, workspace.transactions, nubankAccountIds, nubankCurrency ?? 'BRL', today)
  const visibleTransactions = workspace.transactions.filter(needsFinancialCategory)
  const currentMonth = `${today.slice(0, 7)}-01`
  const monthTransactions = workspace.transactions.filter((transaction) => transaction.transaction_date.startsWith(budgetMonth.slice(0, 7)))
  const expenses = monthTransactions.filter((transaction) => transaction.amount < 0 && transaction.operation_type !== 'PAGAMENTO_FATURA' && transaction.manual_category !== 'transferencias' && transaction.manual_category !== 'receitas')
  const checkingExpenses = expenses.filter((transaction) => accountById.get(transaction.account_id)?.account_type === 'BANK')
  const checkingSpent = checkingExpenses.reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0)
  const spent = expenses.reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0)
  const checkingBalances = new Map<string, number>()
  for (const account of workspace.accounts.filter(({ account_type, balance }) => account_type === 'BANK' && balance !== null)) {
    checkingBalances.set(account.currency_code, (checkingBalances.get(account.currency_code) ?? 0) + (account.balance ?? 0))
  }
  const billTransactions = nubankBill.kind === 'imported'
    ? workspace.transactions.filter((transaction) => transaction.account_id === nubankBill.bill.account_id && transaction.external_bill_id === nubankBill.bill.external_bill_id)
    : nubankBill.kind === 'forecast'
      ? workspace.transactions.filter((transaction) => nubankAccountIds.has(transaction.account_id) && transaction.currency_code === (nubankCurrency ?? 'BRL') && transaction.operation_type !== 'PAGAMENTO_FATURA' && transaction.bill_forecast_month === nubankBill.month)
      : []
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
              <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm font-medium capitalize text-muted">Controle mensal</p><h2 id="monthly-bi-heading" className="mt-1 text-2xl font-semibold capitalize tracking-[-.03em]">{monthLabel}</h2></div><div className="flex items-center gap-2 rounded-full border border-[#dce5dd] bg-white px-2 py-1.5"><button type="button" aria-label="Mês anterior" disabled={!monthCanGoBack} onClick={() => shiftBudgetMonth(-1)} className="grid h-8 w-8 place-items-center rounded-full text-lg text-[#365b4b] hover:bg-[#f1f5f0] disabled:opacity-30">‹</button><button type="button" aria-label="Próximo mês" disabled={!monthCanGoForward} onClick={() => shiftBudgetMonth(1)} className="grid h-8 w-8 place-items-center rounded-full text-lg text-[#365b4b] hover:bg-[#f1f5f0] disabled:opacity-30">›</button></div></div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <MetricCard label="Débitos na conta corrente" value={formatMoney(checkingSpent, 'BRL')} detail={`${checkingExpenses.length} lançamentos no mês`} />
                <MetricCard label="Gastos no mês" value={formatMoney(spent, 'BRL')} detail={`${expenses.length} despesas em contas e cartões`} />
                <MetricCard label="Orçamento" value={monthlyLimit === null ? 'Defina um teto' : formatMoney(monthlyLimit, 'BRL')} detail={monthlyLimit === null ? 'Seu limite fica salvo para este mês' : `${monthlyLimit > 0 ? Math.round(spent / monthlyLimit * 100) : 0}% do limite mensal`} />
                <article className={`rounded-[1.35rem] border p-5 ${monthlyLimit !== null && spent > monthlyLimit ? 'border-[#e8c7c2] bg-[#fff8f6]' : 'border-[#dce8d2] bg-[#eaf5da]'}`}><div className="flex items-start justify-between gap-3"><div><p className="text-sm text-[#60736a]">{monthlyLimit === null ? 'Sem orçamento definido' : spent > monthlyLimit ? 'Acima do orçamento' : 'Disponível no mês'}</p><p className="mt-2 text-2xl font-semibold tracking-[-.04em]">{monthlyLimit === null ? '—' : formatMoney(Math.abs(monthlyLimit - spent), 'BRL')}</p></div><button type="button" onClick={openBudgetEditor} className="rounded-full border border-[#cad8c9] bg-white/70 px-3 py-2 text-xs font-medium text-[#315845] hover:bg-white">{activeBudget ? 'Editar limite' : 'Definir budget'}</button></div>{monthlyLimit !== null && <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/80"><div className={`h-full rounded-full ${spent > monthlyLimit ? 'bg-[#b55146]' : 'bg-[#8daf42]'}`} style={{ width: `${monthlyLimit > 0 ? Math.min(spent / monthlyLimit * 100, 100) : 0}%` }} /></div>}</article>
              </div>
              <section className="mt-3 rounded-[1.35rem] border border-[#e2e9e2] bg-white p-5" aria-labelledby="spending-chart-heading"><h3 id="spending-chart-heading" className="font-semibold">Débitos na conta corrente por semana</h3><p className="mt-1 text-xs text-muted">Valores debitados das contas bancárias em {monthLabel}</p><div className="mt-4 grid h-36 grid-cols-5 items-end gap-3" role="img" aria-label={`Gráfico de débitos semanais na conta corrente em ${monthLabel}`}>{weeklyCheckingSpending.map(({ label, amount }) => <div key={label} className="flex h-full flex-col items-center justify-end gap-2"><span className="text-[10px] tabular-nums text-muted">{formatMoney(amount, 'BRL')}</span><div className="flex h-20 w-full items-end overflow-hidden rounded-t-md bg-[#f1f5f0]"><div className="w-full rounded-t-md bg-[#527b63]" style={{ height: `${checkingSpent ? Math.max(amount ? 6 : 0, amount / Math.max(...weeklyCheckingSpending.map(({ amount: value }) => value), 1) * 100) : 0}%` }} /></div><span className="text-xs text-muted">{label}</span></div>)}</div></section>
              <div className="mt-3 grid gap-3 lg:grid-cols-[1fr_1fr]">
                <section className="rounded-[1.35rem] border border-[#e2e9e2] bg-white p-5" aria-labelledby="category-budget-heading"><div className="flex items-center justify-between gap-3"><div><h3 id="category-budget-heading" className="font-semibold">Orçamento por categoria</h3><p className="mt-1 text-xs text-muted">Limites e gastos categorizados manualmente</p></div><button type="button" onClick={openBudgetEditor} className="rounded-full border border-[#dce5dd] px-3 py-2 text-xs font-medium text-[#315845]">Editar</button></div><div className="mt-3 divide-y divide-[#edf0ed]">{financialCategories.filter((category) => category !== 'transferencias' && category !== 'receitas' && ((spendingByCategory.get(category) ?? 0) > 0 || activeBudget?.category_limits?.[category] !== undefined)).map((category) => { const amount = spendingByCategory.get(category) ?? 0; const limit = activeBudget?.category_limits?.[category]; const over = limit !== undefined && amount > limit; return <div key={category} className="py-3"><div className="flex justify-between gap-3 text-sm"><span>{financialCategoryLabels[category]}</span><span className="tabular-nums text-muted">{formatMoney(amount, 'BRL')} / {limit === undefined ? 'sem limite' : formatMoney(limit, 'BRL')}</span></div>{limit !== undefined && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#edf1ed]"><div className={`h-full rounded-full ${over ? 'bg-[#bd5c4f]' : 'bg-[#91b64c]'}`} style={{ width: `${limit > 0 ? Math.min(amount / limit * 100, 100) : 0}%` }} /></div>}</div> })}{financialCategories.every((category) => category === 'transferencias' || category === 'receitas' || (!(spendingByCategory.get(category) ?? 0) && activeBudget?.category_limits?.[category] === undefined)) && <p className="py-3 text-sm text-muted">Categorias aparecem aqui conforme você classifica as compras.</p>}</div><div className="flex justify-between rounded-xl bg-[#f6f8f5] px-3.5 py-3 text-sm"><span className="text-muted">Sem categoria</span><span className="font-medium tabular-nums">{formatMoney(uncategorized, 'BRL')}</span></div></section>
                <section className="rounded-[1.35rem] border border-[#e2e9e2] bg-white p-5" aria-labelledby="monthly-transactions-heading"><div className="flex items-center justify-between gap-3"><div><h3 id="monthly-transactions-heading" className="font-semibold">Movimentações do mês</h3><p className="mt-1 text-xs text-muted">{monthTransactions.length} lançamentos importados</p></div></div><div className="mt-3 divide-y divide-[#edf0ed]">{[...monthTransactions].sort((a, b) => b.transaction_date.localeCompare(a.transaction_date)).slice(0, 6).map((transaction) => <div key={transaction.id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-medium">{transaction.description}</p><p className="mt-1 text-xs text-muted">{formatDate(transaction.transaction_date)} · {transaction.manual_category ? financialCategoryLabels[transaction.manual_category as (typeof financialCategories)[number]] ?? transaction.manual_category : 'Sem categoria'}</p></div><p className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(transaction.amount, transaction.currency_code)}</p></div>)}{monthTransactions.length === 0 && <p className="py-4 text-sm text-muted">Nenhuma movimentação importada neste mês.</p>}</div></section>
              </div>
            </section>
            {(santanderAccounts.length > 0 || nubankAccounts.length > 0) && <section className="mt-6" aria-labelledby="finance-highlights-heading"><h2 id="finance-highlights-heading" className="text-lg font-semibold">Resumo principal</h2><div className="mt-3 grid gap-3 lg:grid-cols-2">
              {santanderAccounts.length > 0 && <article className="rounded-[1.4rem] border border-[#e4eae4] bg-white p-5"><div className="flex items-center justify-between gap-3"><h3 className="font-semibold">Santander</h3><span className="text-xs text-muted">Saldo informado</span></div><div className="mt-4 divide-y divide-[#e8ede8]">{santanderAccounts.map((account) => <div key={account.id} className="flex items-baseline justify-between gap-3 py-3 first:pt-0 last:pb-0"><div className="min-w-0"><p className="truncate text-sm font-medium">{account.name}</p><p className="mt-1 text-xs text-muted">{account.subtype ?? 'Conta bancária'}</p></div><p className="shrink-0 text-lg font-semibold">{account.balance === null ? 'Não informado' : formatMoney(account.balance, account.currency_code)}</p></div>)}</div></article>}
              {nubankAccounts.length > 0 && <article className="rounded-[1.4rem] border border-[#e4eae4] bg-white p-5"><div className="flex items-center justify-between gap-3"><h3 className="font-semibold">Nubank</h3><span className="text-xs text-muted">Limite e fatura</span></div><div className="mt-4 grid gap-3 md:grid-cols-2">
                <section className="min-w-0 rounded-xl border border-[#e8ede8] bg-[#f8faf8] p-4" aria-label="Limite do Nubank"><h4 className="text-sm text-muted">Limite utilizado informado</h4><p className="mt-1 text-2xl font-semibold">{nubankTotalBalance === null ? 'Não consolidado' : formatMoney(nubankTotalBalance, nubankCurrency)}</p>{nubankTotalBalance === null && <p className="mt-1 text-xs text-muted">Confira os valores por conta abaixo.</p>}<p className="mt-4 text-xs font-medium text-muted">Limite utilizado por conta</p><div className="mt-1 divide-y divide-[#e2e9e2]">{nubankAccounts.map((account) => <div key={account.id} className="flex items-baseline justify-between gap-2 py-2 first:pt-0"><p className="min-w-0 truncate text-sm">{account.name}</p><p className="shrink-0 text-sm font-semibold">{account.balance === null ? 'Não informado' : formatMoney(account.balance, account.currency_code)}</p></div>)}</div><div className="mt-2 border-t border-[#e2e9e2] pt-3"><p className="text-xs font-medium text-muted">Limite disponível</p><div className="mt-2 grid gap-3">{nubankAccounts.map((account) => <CreditLimitRing key={account.id} account={account} />)}</div></div></section>
                <section className="min-w-0 rounded-xl border border-[#e8ede8] bg-[#f8faf8] p-4" aria-label="Fatura do Nubank"><h4 className="text-sm text-muted">{nubankBill.kind === 'imported' ? `Fatura · vence ${formatDate(nubankBill.bill.due_date)}` : nubankBill.kind === 'forecast' ? `Fatura em aberto · ${new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${nubankBill.month}-01T12:00:00Z`))}` : 'Fatura em aberto'}</h4><p className="mt-1 text-2xl font-semibold">{nubankBill.kind === 'imported' ? formatMoney(nubankBill.bill.total_amount, nubankBill.bill.currency_code) : nubankBill.kind === 'forecast' ? formatMoney(nubankBill.amount, nubankCurrency ?? 'BRL') : 'Não disponível'}</p>{nubankBill.kind === 'imported' && nubankBill.bill.minimum_payment_amount !== null && <p className="mt-2 text-sm text-muted">Pagamento mínimo {formatMoney(nubankBill.bill.minimum_payment_amount, nubankBill.bill.currency_code)}</p>}{nubankBill.kind === 'forecast' && <p className="mt-2 text-xs text-muted">Estimativa pelos lançamentos atribuídos a este mês. Parcelas de outros meses e pagamento da fatura anterior não entram; compras sem mês previsto podem faltar.</p>}{nubankBill.kind !== 'unavailable' && <div className="mt-4 border-t border-[#e2e9e2] pt-3"><h5 className="text-xs font-semibold">O que tem na fatura</h5>{billTransactions.length > 0 ? <ul className="mt-2 divide-y divide-[#e2e9e2]">{[...billTransactions].sort((a, b) => b.transaction_date.localeCompare(a.transaction_date)).map((transaction) => <li key={transaction.id} className="flex items-start justify-between gap-3 py-2 text-xs"><span className="min-w-0"><span className="block truncate font-medium">{transaction.description}</span><span className="mt-0.5 block text-muted">{formatDate(transaction.transaction_date)}</span></span><span className="shrink-0 font-medium tabular-nums">{formatMoney(Math.abs(transaction.amount), transaction.currency_code)}</span></li>)}</ul> : <p className="mt-2 text-xs text-muted">A instituição não forneceu os lançamentos detalhados desta fatura.</p>}</div>}</section>
              </div></article>}
            </div></section>}
            <section className="mt-6" aria-labelledby="connections-heading">
              <div className="flex items-baseline justify-between gap-3"><h2 id="connections-heading" className="text-lg font-semibold">Instituições e históricos</h2>{loading && <span role="status" className="text-xs text-muted">Atualizando…</span>}</div>
              <div className="mt-3 grid gap-3 md:grid-cols-2">{workspace.connections.length === 0 && <article className="rounded-[1.4rem] border border-dashed border-[#cbd7cc] bg-white/70 p-5"><h3 className="font-semibold">Nenhuma instituição conectada.</h3><p className="mt-1 text-sm text-muted">As conexões autorizadas aparecerão aqui depois de cadastradas no PiresTracker.</p></article>}{workspace.connections.map((connection) => {
                const latestExecution = workspace.syncExecutions.find((execution) => execution.connection_id === connection.id)
                const status = connectionStatus(connection.status, latestExecution)
                const isSyncing = syncingConnectionId === connection.id
                return <article key={connection.id} className="rounded-[1.4rem] border border-[#e4eae4] bg-white p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">{connection.institution_name}</h3><p className="mt-1 text-sm text-muted">{connection.provider === 'pluggy' ? 'Conectada pela Pluggy' : connection.provider}</p></div><span className={`rounded-full px-3 py-1 text-xs font-medium ${status.tone}`}>{status.label}</span></div>
                  <p className="mt-4 text-xs text-muted">{connection.last_synced_at ? `Última sincronização concluída em ${formatTimestamp(connection.last_synced_at)}` : 'Ainda não há uma sincronização concluída.'}</p>
                  {latestExecution && <p className="mt-1 text-xs text-muted">Última tentativa: {formatTimestamp(latestExecution.started_at)} · {executionLabel(latestExecution.status)}</p>}
                  <button type="button" disabled={connection.status !== 'ACTIVE' || syncingConnectionId !== null} onClick={() => void sync(connection)} className="mt-4 rounded-full bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-[#244b3f] disabled:cursor-not-allowed disabled:opacity-50">{isSyncing ? 'Sincronizando…' : 'Sincronizar agora'}</button>
                </article>
              })}</div>
            </section>

            <section className="mt-6 rounded-[1.35rem] border border-[#e2e9e2] bg-white p-5" aria-labelledby="account-total-heading"><h2 id="account-total-heading" className="font-semibold">Total nas contas correntes</h2><p className="mt-1 text-xs text-muted">Saldos consolidados por moeda, sem somar moedas diferentes</p><div className="mt-3 flex flex-wrap gap-3">{[...checkingBalances].map(([currency, amount]) => <p key={currency} className="rounded-xl bg-[#f6f8f5] px-4 py-3 text-lg font-semibold tabular-nums">{formatMoney(amount, currency)}</p>)}{checkingBalances.size === 0 && <p className="text-sm text-muted">Saldos bancários ainda não informados.</p>}</div></section>
            <section className="mt-6" aria-labelledby="accounts-heading"><h2 id="accounts-heading" className="text-lg font-semibold">Contas e cartões</h2>
              {workspace.accounts.length === 0 ? <p className="mt-3 rounded-2xl bg-white p-5 text-sm text-muted">A sincronização ainda não importou contas.</p> : <div className="mt-3 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-3">{workspace.accounts.map((account) => <AccountCard key={account.id} account={account} institution={connectionById.get(account.connection_id)?.institution_name ?? 'Instituição'} />)}</div>}
            </section>

            <details className="group mt-8" aria-labelledby="transactions-heading"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl border border-[#e4eae4] bg-white px-5 py-4 hover:bg-[#f8faf8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#244b3f]"><h2 id="transactions-heading" className="text-lg font-semibold">Pendentes de categorização ({visibleTransactions.length})</h2><span aria-hidden="true" className="shrink-0 text-sm text-muted transition-transform group-open:rotate-90">▶</span></summary>
              {visibleTransactions.length > 0 && <div className="mt-3 divide-y divide-[#e8ede8] overflow-hidden rounded-[1.4rem] border border-[#e4eae4] bg-white">{visibleTransactions.map((transaction) => <TransactionRow key={transaction.id} transaction={transaction} account={accountById.get(transaction.account_id)} institution={connectionById.get(accountById.get(transaction.account_id)?.connection_id ?? '')?.institution_name ?? 'Instituição'} categorySaving={categorySavingId === transaction.id} necessitySaving={necessitySavingId === transaction.id} onCategoryChange={(value) => void saveCategory(transaction, value)} onNecessityChange={(value) => void saveNecessity(transaction, value)} />)}</div>}
              {visibleTransactions.length === 0 && <p className="mt-3 rounded-2xl bg-white p-5 text-sm text-muted">Nenhuma movimentação pendente de categorização.</p>}
            </details>

            <details className="group mt-8" aria-labelledby="bills-heading"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl border border-[#e4eae4] bg-white px-5 py-4 hover:bg-[#f8faf8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#244b3f]"><h2 id="bills-heading" className="text-lg font-semibold">Faturas</h2><span aria-hidden="true" className="shrink-0 text-sm text-muted transition-transform group-open:rotate-90">▶</span></summary>
              {workspace.bills.length > 0 && <div className="mt-3 grid gap-3 sm:grid-cols-2">{workspace.bills.map((bill) => {
                const account = accountById.get(bill.account_id)
                const institution = connectionById.get(account?.connection_id ?? '')?.institution_name ?? 'Instituição'
                return <article key={bill.id} className="rounded-[1.4rem] border border-[#e4eae4] bg-white p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">{account?.name ?? 'Cartão'} · {institution}</h3><p className="mt-1 text-sm text-muted">Vencimento {formatDate(bill.due_date)}</p></div><p className="text-right text-sm font-semibold">{formatMoney(bill.total_amount, bill.currency_code)}<span className="mt-1 block text-xs font-normal text-muted">Valor informado na fatura</span></p></div>{bill.closing_date && <p className="mt-3 text-xs text-muted">Fechamento {formatDate(bill.closing_date)}</p>}</article>
              })}</div>}
            </details>
          </>}
    {budgetEditing && <div className="fixed inset-0 z-50 grid place-items-center bg-[#10251f]/35 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setBudgetEditing(false) }}><form role="dialog" aria-modal="true" aria-labelledby="budget-dialog-title" onSubmit={(event) => void saveBudget(event)} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[1.5rem] bg-white p-5 shadow-2xl sm:p-7"><div className="flex items-start justify-between gap-3"><div><h2 id="budget-dialog-title" className="text-xl font-semibold capitalize">Orçamento de {monthLabel}</h2><p className="mt-1 text-sm text-muted">Os limites ficam vinculados ao mês e são salvos no Supabase.</p></div><button type="button" aria-label="Fechar" onClick={() => setBudgetEditing(false)} className="grid h-9 w-9 place-items-center rounded-full text-xl text-muted hover:bg-[#f3f6f3]">×</button></div><label className="mt-5 block text-sm font-medium">Teto total do mês<input required type="number" min="0" step="0.01" value={budgetDraft.monthly} onChange={(event) => setBudgetDraft((draft) => ({ ...draft, monthly: event.target.value }))} className="mt-2 w-full rounded-xl border border-[#dce5dd] px-3.5 py-3 text-lg font-semibold tabular-nums" /></label><div className="mt-5"><h3 className="text-sm font-semibold">Limites por categoria <span className="font-normal text-muted">(opcionais)</span></h3><div className="mt-2 grid gap-2 sm:grid-cols-2">{financialCategories.filter((category) => category !== 'transferencias' && category !== 'receitas').map((category) => <label key={category} className="text-xs text-muted">{financialCategoryLabels[category]}<input aria-label={`Limite para ${financialCategoryLabels[category]}`} type="number" min="0" step="0.01" placeholder="Sem limite" value={budgetDraft.categories[category] ?? ''} onChange={(event) => setBudgetDraft((draft) => ({ ...draft, categories: { ...draft.categories, [category]: event.target.value } }))} className="mt-1 w-full rounded-lg border border-[#dce5dd] px-3 py-2.5 text-sm text-ink" /></label>)}</div></div><div className="mt-6 flex justify-end gap-2"><button type="button" onClick={() => setBudgetEditing(false)} className="rounded-full border border-[#dce5dd] px-4 py-2.5 text-sm">Cancelar</button><button type="submit" disabled={budgetSaving} className="rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-white disabled:opacity-50">{budgetSaving ? 'Salvando…' : 'Salvar orçamento'}</button></div></form></div>}
  </main>
}

function MetricCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <article className="rounded-[1.35rem] border border-[#e2e9e2] bg-white p-5"><p className="text-sm text-muted">{label}</p><p className="mt-2 text-2xl font-semibold tracking-[-.04em]">{value}</p><p className="mt-2 text-xs text-muted">{detail}</p></article>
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

function AccountCard({ account, institution }: { account: FinancialAccount; institution: string }) {
  const isCredit = account.account_type === 'CREDIT'
  const amount = isCredit ? account.available_credit_limit : account.balance
  return <article className="min-w-0 rounded-[1.1rem] border border-[#e4eae4] bg-white p-3 sm:rounded-[1.4rem] sm:p-5"><div className="flex min-w-0 items-start justify-between gap-2"><div className="min-w-0"><h3 className="truncate text-sm font-semibold sm:text-base">{account.name}</h3><p className="mt-1 text-xs text-muted sm:text-sm">{institution}</p></div>{isCredit && <span className="shrink-0 rounded-full bg-moss px-2 py-1 text-[10px] font-medium text-[#4e6b57] sm:px-3 sm:text-xs">Crédito</span>}</div>{isCredit && <p className="mt-3 text-xs text-muted">Limite disponível</p>}<p className="mt-3 text-lg font-semibold sm:mt-4 sm:text-xl">{amount === null ? 'Não informado' : formatMoney(amount, account.currency_code)}</p></article>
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
