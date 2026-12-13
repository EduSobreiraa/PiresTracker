import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, LabelList, Pie, PieChart, Rectangle, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const money = (value: number) => brl.format(value)

const colors = [
  '#65c4a5', '#afe2d2', '#f6d3b6', '#86adcc', '#aba6dc', '#d78791', '#faca72', '#35867c', '#95b370',
  '#8f687e', '#5a80af', '#d69d6a', '#acd2ec', '#cf9ed8', '#809b91', '#a38150', '#7875a8',
]

export default function FinanceCharts({ weeks, categories, spent, month }: {
  weeks: { label: string; amount: number }[]
  categories: { name: string; amount: number }[]
  spent: number
  month: string
}) {
  const slices = categories.map((category, index) => ({
    ...category, fill: category.name === 'Sem categoria' ? '#dfe4e7' : colors[index % colors.length],
  }))
  const [compact, setCompact] = useState(false)
  return (
    <div className="charts grid gap-5 lg:grid-cols-2">
      <section className="panel min-w-0" aria-labelledby="weekly-title">
        <h2 id="weekly-title">Gastos por Semana ({month})</h2>
        <div className="weekly-chart">
          <ResponsiveContainer width="100%" height="100%" onResize={width => setCompact(width < 400)}>
            <BarChart data={weeks} margin={{ top: 24, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#e8ecef" />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: '#cfd6da' }} interval={0} tickMargin={8} />
              <YAxis width={44} hide={compact} tickLine={false} axisLine={false} tickMargin={7} tickCount={5} />
              <Tooltip cursor={{ fill: '#f1f8f6' }} formatter={value => [money(Number(value)), 'Gastos']} />
              {/* A forma explícita mantém os rótulos das semanas com valor zero. */}
              <Bar dataKey="amount" fill="#90cfbd" shape={<Rectangle radius={[5, 5, 0, 0]} />} maxBarSize={68} isAnimationActive={false}>
                <LabelList dataKey="amount" position="top" offset={8} fill="#141a21"
                  formatter={value => compact ? Number(value).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : money(Number(value))} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <ul className="sr-only">
          {weeks.map(week => <li key={week.label}>{week.label} de {month}, {money(week.amount)}</li>)}
        </ul>
      </section>
      <section className="panel" aria-labelledby="categories-title">
        <h2 id="categories-title">Gastos por Categoria</h2>
        {spent === 0 ? <p className="breakdown text-muted">Nenhuma saída em reais neste mês.</p> :
        <div className="breakdown">
          <PieChart width={172} height={172}>
            <Pie data={slices} dataKey="amount" nameKey="name" startAngle={90} endAngle={-270}
              innerRadius={49} outerRadius={80} strokeWidth={2} isAnimationActive={false} />
            <Tooltip formatter={value => money(Number(value))} />
          </PieChart>
          <ul>
            {slices.map(({ name, fill, amount }) => (
              <li key={name}>
                <span style={{ backgroundColor: fill }} />
                {name}
                <b>{Math.round(amount / spent * 100)}%</b><span className="sr-only">{money(amount)}</span>
              </li>
            ))}
          </ul>
        </div>}
      </section>
    </div>
  )
}
