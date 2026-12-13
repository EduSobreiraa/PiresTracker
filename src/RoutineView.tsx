import { ArrowUpRight, BookOpen, Check, ChevronLeft, ChevronRight, Dumbbell, MoreHorizontal, Plus } from 'lucide-react'
import ActivityDialog from './ActivityDialog'
import UpcomingEvents from './UpcomingEvents'
import { addDays, bahiaToday, currentOrNextActivity, dayItems, formatDate, weeklyProgress, weekdayShort, weekStart } from './domain'
import type { Completion, LifeEvent, LifeEventDraft, RoutineDraft, RoutineItem } from './types'

type Props = {
  selectedDate: string
  onSelectDate: (date: string) => void
  items: RoutineItem[]
  completions: Completion[]
  loading: boolean
  loadFailed: boolean
  onRetry: () => void
  pendingCompletions: Set<string>
  error: string
  authError: string
  clockNow: Date
  dialogItem: RoutineItem | null | undefined
  events: LifeEvent[]
  eventsLoading: boolean
  eventsError: string
  onToggle: (item: RoutineItem) => void
  onAddActivity: () => void
  onEditActivity: (item: RoutineItem) => void
  onCloseDialog: () => void
  onSaveItem: (draft: RoutineDraft, id?: string) => Promise<void>
  onArchiveItem: (id: string) => Promise<void>
  onSaveEvent: (draft: LifeEventDraft, id?: string) => Promise<void>
  onDeleteEvent: (id: string) => Promise<void>
}

export default function RoutineView({ selectedDate, onSelectDate, items, completions, loading, loadFailed, onRetry, pendingCompletions, error, authError, clockNow, dialogItem, events, eventsLoading, eventsError, onToggle, onAddActivity, onEditActivity, onCloseDialog, onSaveItem, onArchiveItem, onSaveEvent, onDeleteEvent }: Props) {
  const startOfWeek = weekStart(selectedDate)
  const dates = Array.from({ length: 7 }, (_, index) => addDays(startOfWeek, index))
  const visibleItems = dayItems(items, selectedDate)
  const highlighted = currentOrNextActivity(items, selectedDate, clockNow)
  const progress = weeklyProgress(items, completions, startOfWeek)
  const today = bahiaToday(clockNow)
  const dateTitle = selectedDate === today ? 'Hoje' : formatDate(selectedDate, { weekday: 'long' })
  const weekLabel = `${formatDate(startOfWeek, { day: 'numeric', month: 'long' })} – ${formatDate(addDays(startOfWeek, 6), { day: 'numeric', month: 'long' })}`

  return <main aria-labelledby="day-heading">
    <div className="toolbar">
      <div><h1 id="day-heading" className="capitalize">{dateTitle}</h1><p>{formatDate(selectedDate, { day: 'numeric', month: 'long', year: 'numeric' })}</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={onAddActivity} className="action action-primary"><Plus size={15} aria-hidden />Nova atividade</button>
        <button onClick={() => onSelectDate(addDays(selectedDate, -1))} aria-label="Dia anterior" className="action icon-action"><ChevronLeft size={16} aria-hidden /></button>
        <button onClick={() => onSelectDate(addDays(selectedDate, 1))} aria-label="Próximo dia" className="action icon-action"><ChevronRight size={16} aria-hidden /></button>
      </div>
    </div>

    <section aria-label="Navegação da semana" className="panel week-picker">
      <div className="week-toolbar"><h2>{weekLabel}</h2><div className="flex items-center gap-1">
        <button onClick={() => onSelectDate(addDays(selectedDate, -7))} aria-label="Semana anterior" className="action icon-action"><ChevronLeft size={16} aria-hidden /></button>
        <button onClick={() => onSelectDate(today)} className="action">Hoje</button>
        <button onClick={() => onSelectDate(addDays(selectedDate, 7))} aria-label="Próxima semana" className="action icon-action"><ChevronRight size={16} aria-hidden /></button>
      </div></div>
      <div className="week-days">{dates.map((date, index) => <button key={date} aria-pressed={date === selectedDate} aria-label={formatDate(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} aria-current={date === today ? 'date' : undefined} onClick={() => onSelectDate(date)}>
        <span>{weekdayShort[(index + 1) % 7]}</span><strong>{formatDate(date, { day: 'numeric' })}</strong><span className="today-dot" aria-hidden="true" />
      </button>)}</div>
    </section>

    {(error || authError) && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><span>{error || authError}</span>{loadFailed && <button type="button" onClick={onRetry} className="action">Tentar novamente</button>}</div>}
    <div className="routine-columns">
      <section className="panel day-agenda" aria-labelledby="agenda-heading">
        <div className="flex items-center justify-between gap-3"><h2 id="agenda-heading">Compromissos do dia</h2><span className="text-xs text-muted">{visibleItems.length} {visibleItems.length === 1 ? 'atividade' : 'atividades'}</span></div>
        {loading ? <p role="status" className="empty-state">Carregando sua rotina…</p> : loadFailed && visibleItems.length === 0 ? <p className="empty-state">Não foi possível carregar os compromissos deste dia.</p> : visibleItems.length === 0 ? <div className="empty-state"><p className="font-medium">Este dia está livre por enquanto.</p><p className="mt-1">Adicione uma atividade recorrente para começar a montar sua semana. Ela aparecerá aqui toda semana neste dia.</p><button onClick={onAddActivity} className="action mt-4">Adicionar atividade</button></div> : <ol className="agenda-list">{visibleItems.map((item) => {
          const done = completions.some((entry) => entry.routine_item_id === item.id && entry.local_date === selectedDate && entry.completed_at !== null)
          const pending = pendingCompletions.has(`${item.id}:${selectedDate}`)
          const highlight = highlighted?.item.id === item.id ? highlighted.status : null
          return <li key={item.id}>
            <time dateTime={`${selectedDate}T${item.starts_at.slice(0, 5)}:00-03:00`}>{item.starts_at.slice(0, 5)}</time>
            <article aria-current={highlight ? 'time' : undefined} className={`agenda-item ${item.category} ${done ? 'is-complete' : ''}`} onClick={item.is_trackable && !pending ? () => onToggle(item) : undefined}>
              {item.is_trackable && <button type="button" role="checkbox" aria-checked={done} aria-label={`${done ? 'Desmarcar' : 'Marcar'} ${item.title} como concluído`} disabled={pending} onClick={(event) => { event.stopPropagation(); onToggle(item) }} className="activity-check">{done && <Check size={14} aria-hidden />}</button>}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><h3>{item.title}</h3><span className="category-label">{categoryLabel(item.category)}</span>{highlight && <span className="activity-status">{highlight === 'current' ? 'Agora' : 'A seguir'}</span>}</div>
                <p>{item.starts_at.slice(0, 5)} – {item.ends_at.slice(0, 5)}{item.is_trackable && <span> · {done ? 'Concluído' : 'Pendente'}</span>}</p>
              </div>
              <button onClick={(event) => { event.stopPropagation(); onEditActivity(item) }} aria-label={`Editar ${item.title}`} className="activity-edit"><MoreHorizontal size={18} aria-hidden /></button>
            </article>
          </li>
        })}</ol>}
      </section>
      <aside className="routine-summary" aria-labelledby="week-summary">
        <section className="panel">
          <div className="flex items-center justify-between gap-3"><h2 id="week-summary">Seu ritmo na semana</h2><ArrowUpRight size={16} className="text-muted" aria-hidden /></div>
          <p className="mt-1 text-xs text-muted">Só atividades acompanháveis contam aqui.</p>
          <div className="mt-6 space-y-5"><Progress label="Academia" value={progress.gymDone} planned={progress.gymPlanned} unit="treinos" /><Progress label="Estudos" value={progress.studyDone} planned={progress.studyPlanned} unit="sessões" /></div>
          <p className="mt-6 text-xs leading-5 text-muted">Os compromissos ficam no seu roteiro. Estudos e academia têm checklist por data.</p>
        </section>
        <UpcomingEvents events={events} today={today} loading={eventsLoading} error={eventsError} onSave={onSaveEvent} onDelete={onDeleteEvent} />
      </aside>
    </div>
    {dialogItem !== undefined && <ActivityDialog item={dialogItem} weekday={new Date(`${selectedDate}T00:00:00Z`).getUTCDay()} onClose={onCloseDialog} onSave={onSaveItem} onArchive={onArchiveItem} />}
  </main>
}

function Progress({ label, value, planned, unit }: { label: string; value: number; planned: number; unit: string }) {
  const shown = label === 'Academia' ? Math.min(value, planned) : value
  const Icon = label === 'Academia' ? Dumbbell : BookOpen
  return <div><div className="flex items-center justify-between gap-3"><p className="flex items-center gap-2 font-medium"><Icon size={15} className="text-muted" aria-hidden />{label}</p><p className="text-xs text-muted">{shown} / {planned} {unit}</p></div><progress className="progress-track" value={shown} max={planned || 1} aria-label={`${label}: ${shown} de ${planned} ${unit}`} /></div>
}

function categoryLabel(category: RoutineItem['category']): string {
  switch (category) {
    case 'commitment': return 'Compromisso'
    case 'study': return 'Estudos'
    case 'gym': return 'Academia'
  }
}
