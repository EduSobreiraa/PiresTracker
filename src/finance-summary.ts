import { isMonthlyExpense } from './finance-history'
import { financialCategoryLabels, isFinancialCategory, type FinancialAccount, type FinancialTransaction } from './types'

type Movement = Pick<FinancialTransaction, 'account_id' | 'amount' | 'currency_code' | 'manual_category' | 'operation_type' | 'status' | 'transaction_date'>

export function summarizeMonth(month: string, today: string, transactions: Movement[], accounts: Map<string, Pick<FinancialAccount, 'account_type'>>) {
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
  const weeks = Array.from({ length: Math.ceil(days / 7) }, (_, index) => ({
    label: `${index * 7 + 1}–${Math.min(days, (index + 1) * 7)}`,
    amount: 0,
  }))
  const spendingByCategory = new Map<string, number>()
  let spent = 0
  for (const transaction of transactions) {
    const { account_id, currency_code, manual_category, transaction_date } = transaction
    if (currency_code !== 'BRL' || !transaction_date.startsWith(month.slice(0, 7))) continue
    if (!isMonthlyExpense(transaction, accounts.get(account_id)?.account_type ?? 'CREDIT', today)) continue

    const amount = Math.abs(transaction.amount)
    spent += amount
    weeks[Math.floor((Number(transaction_date.slice(8, 10)) - 1) / 7)].amount += amount
    const category = isFinancialCategory(manual_category) ? manual_category : ''
    spendingByCategory.set(category, (spendingByCategory.get(category) ?? 0) + amount)
  }
  const categories = [...spendingByCategory].map(([category, amount]) => ({
    name: isFinancialCategory(category) ? financialCategoryLabels[category] : 'Sem categoria',
    amount,
  })).sort((a, b) => b.amount - a.amount)
  return { spent, weeks, spendingByCategory, categories }
}
