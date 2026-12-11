import { useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeftToLine, CheckCheck, ChevronRight, Hand, ListChecks, ListStart, MessageSquare, Play, RotateCcw, X } from 'lucide-react'
import { Card } from '@ui'
import type { NodeStrip, PipeLooks, RunStats, WaitingFor } from '../../../shared/api-types'
import { PipeIcon } from '../pipe-icon'
import { Actions, type ActionItem } from '../actions'
import { Circle } from 'lucide-react'
import { ENDEAVOR_COLORS, PROGRESS_COLORS, StatusPill, describeActivity, type EndeavorActivity, type Progress, activityProgress, activityStyle } from '../status-pill'
import { currentStep, PipelineStrip, stepText, stripProgress } from './pipeline-strip'

/**
 * How much of an endeavor to show:
 * - `full`: the one being worked on. Header, body, actions, input and run figures.
 * - `card`: one of its children. The header and summary; opens `link` when clicked.
 * - `chip`: a one-line pill for dense views like the tree map. Coloured by its progress, with
 *   the icon of its stage (or node state) beside the title.
 * - `notification`: a card in the notification tray (and its history). Like `card`, but with no
 *   progress border, a breadcrumb line above the title, the stage's icon beside it, and an X that
 *   dismisses it where the status pill would be. Clicking anywhere else opens `link`.
 */
export type EndeavorMode = 'full' | 'card' | 'chip' | 'notification'

type EndeavorProps = {
  mode: EndeavorMode
  title: string
  /** Sample data's pill (the notification tray, a new root). A real node gives `strip` instead. */
  activity?: EndeavorActivity
  /** A real node's pipeline strip; `null` when its root has no readable pipeline. */
  strip?: NodeStrip | null
  /** Pipe names by ID, for the strip's hover text. */
  pipeNames?: Record<string, string>
  /** Each pipe's colour and icon (chunk 11): the header's gradient and a chip's icon follow the pipe its current step is on. */
  pipeLooks?: PipeLooks
  /** Notification only, for a real node: what it waits on you for, which picks its icon. */
  waitingFor?: WaitingFor
  /**
   * Its progress with its children counted (`rollUpProgress` / `progressWithChildren`), for the
   * outline. Omit to read it from `activity` alone, which is right for a leaf.
   */
  progress?: Progress
  /** How many of its children are complete, out of how many (a chip puts it in its hover text). Omit, or total 0, for a leaf. */
  childCount?: { complete: number; total: number }
  /** Full only: where the parent arrow goes; omit for a root endeavor. */
  parent?: { title: string; link: string }
  /** Full only: what the endeavor is showing now (its file, the Dialogue, the plan, the build...). */
  children?: ReactNode
  /** Full only: the stage's actions, shown as a slash-separated row above the input. */
  actions?: ActionItem[]
  /** Full only: messages sent while the agent was acting, waiting to go once it finishes. */
  queued?: string[]
  /**
   * Full only: called with the trimmed text. Always allowed; while the agent acts, the caller
   * queues it. Omit for no message box, where there's no one to write to (a publish procedure).
   */
  onSend?: (text: string) => void
  placeholder?: string
  /** Full only: why the message box can't send yet (a new root missing its title); `undefined` when it can. */
  sendBlocked?: string
  /** Full only: figures for the agent that's running, shown on a muted line under the input. */
  run?: RunStats
  /**
   * Full only: what it has cost so far, this node and everything under it, as a figure in the
   * header beside the child count. Pressing it calls `onOpen`, which shows the breakdown (by agent
   * and by task) in the side pane. Omit before anything has run.
   */
  cost?: { usd: number; onOpen: () => void }
  /** Card and notification: the first sentence of its explanation, as the parent lists it (a notification says what it's waiting for). */
  summary?: string
  /** Card and notification: where clicking the card goes. (A chip leaves clicking to whatever holds it.) */
  link?: string
  /** Notification only: where it lives, outermost first (project, root, ..., parent), on a muted line above the title. */
  breadcrumb?: string[]
  /** Notification only: called by its X. Omit (as history does) for no X; `time` shows there instead. */
  onDismiss?: () => void
  /** Notification only, without `onDismiss`: when it arrived ("4m ago"). */
  time?: string
  /** Notification only: called when it's clicked through to `link`. */
  onOpen?: () => void
  /**
   * Full and card: the endeavor's ID, which names it for the hero animation. Clicking a child
   * card morphs that card into the main one (and the parent arrow morphs it back), because the
   * card and the main view of the same endeavor share a `view-transition-name`.
   */
  heroId?: string
}

/** A notification's icon, by what it waits on you for. */
const WAIT_ICONS: Record<WaitingFor, typeof Circle> = { start: Play, accept: CheckCheck, reply: MessageSquare, retry: RotateCcw, continue: Hand }

/** The hero animation's name for an endeavor: a CSS ident, so the ID's dots become dashes. */
function heroStyle(heroId?: string): CSSProperties {
  return heroId ? ({ viewTransitionName: `endeavor-${heroId.replace(/[^a-zA-Z0-9_-]/g, '-')}` } as CSSProperties) : {}
}

/**
 * An endeavor at any of three sizes (`mode`), so every view of one reads the same colours and
 * icons. Full and card share the header (title, child count, status pill), the gradient fading
 * from the pill's colour at the top right, and the border showing its progress: yellow while an
 * agent works, green once complete, red otherwise. A chip uses that same progress colour for its
 * outline and fill, and the stage's icon in place of the pill. Only `full` has a body (filling
 * the space and scrolling), the stage's actions, the message input and the running agent's
 * figures; the caller decides what goes in them for each stage.
 *
 * @example
 * ```tsx
 * <Endeavor mode="full" title="Refunds" activity={activity} actions={[{ label: 'Finalize', onClick: finalize }]} onSend={send}>
 *   <DialogueTurns turns={turns} />
 * </Endeavor>
 * <Endeavor mode="card" title="Refund emails" activity={childActivity} summary="..." link="/..." />
 * <Endeavor mode="chip" title="Refund emails" activity={childActivity} />
 * ```
 */
export function Endeavor(props: EndeavorProps) {
  const { mode, title, activity, strip, pipeNames, pipeLooks, waitingFor, progress: givenProgress, childCount, parent, children, actions, queued, onSend, placeholder, sendBlocked, run, cost, summary, link, heroId, breadcrumb, onDismiss, onOpen, time } = props
  const style = activity ? activityStyle(activity) : waitingFor ? { color: PROGRESS_COLORS['needs-work'], icon: WAIT_ICONS[waitingFor] } : { color: ENDEAVOR_COLORS.idle, icon: Circle }
  // The pipe the current step is on: its colour tints the header, its icon marks a chip; the status colours stay on the step and outline
  const look = !activity && strip && pipeLooks ? pipeLooks[currentStep(strip)?.segment.pipe ?? ''] : undefined
  const pillColor = look?.color ?? style.color
  const progress = givenProgress ?? (activity ? activityProgress(activity) : stripProgress(strip ?? null))
  const describeIt = (count?: { complete: number; total: number }) => (activity ? describeActivity(activity, progress, count) : stepText(strip ?? null, pipeNames) || summary || 'Not reached')
  const progressColor = PROGRESS_COLORS[progress]

  if (mode === 'chip') return <EndeavorChip title={title} icon={style.icon} iconColor={style.color} look={look} description={describeIt(childCount)} progress={progress} />

  const isActive = mode === 'full'
  const isNotification = mode === 'notification'

  const header = (
    <div
      // A child card sits in a narrow column, so its count and pill wrap under the title when the title needs the room
      className={`flex flex-row items-center justify-between px-4 py-3 ${isActive ? 'gap-4 border-b border-trim' : 'flex-wrap gap-x-4 gap-y-1'}`}
      style={{ background: `linear-gradient(to bottom left, ${pillColor}55, var(--color-surface) 70%)` }}
    >
      <div className={`flex flex-row items-center gap-2 ${isActive ? 'min-w-0' : 'max-w-full'}`}>
        {isActive &&
          (parent ? (
            <Link to={parent.link} viewTransition title={`Parent: ${parent.title}`} className="shrink-0 rounded-md p-1 hover:bg-hover-1 transition-colors">
              <ArrowLeftToLine className="h-5 w-5" />
            </Link>
          ) : (
            <span title="Root Endeavor" className="shrink-0 p-1">
              <ListStart className="h-5 w-5" />
            </span>
          ))}
        <h2 className={`font-semibold ${isActive ? 'text-lg truncate' : 'text-base break-words'}`}>{title}</h2>
      </div>
      <div className="shrink-0 flex flex-row items-center gap-3">
        {isActive && cost && (
          <button
            type="button"
            onClick={cost.onOpen}
            title="Cost so far, with everything under it: by agent and by task"
            className="rounded-md px-1.5 py-0.5 text-sm tabular-nums text-text-muted hover:bg-hover-1 hover:text-text transition-colors cursor-pointer"
          >
            {dollars.format(cost.usd)}
          </button>
        )}
        <ChildCount count={childCount} />
        {activity ? <StatusPill activity={activity} /> : <PipelineStrip strip={strip ?? null} names={pipeNames} />}
      </div>
    </div>
  )

  const cardStyle = { borderColor: progressColor, ...heroStyle(heroId) }

  if (isNotification) {
    const StageIcon = style.icon
    // No hero name: the same endeavor may be on the page too, and two elements can't share one
    return (
      <Card className={`relative flex flex-col overflow-hidden border border-trim transition-[filter] hover:brightness-110 ${onDismiss ? 'shadow-lg' : ''}`}>
        <div
          className="flex flex-row items-start justify-between gap-3 px-4 pt-2.5 pb-2"
          style={{ background: `linear-gradient(to bottom left, ${pillColor}55, var(--color-surface) 70%)` }}
        >
          <div className="flex min-w-0 flex-col">
            {breadcrumb && breadcrumb.length > 0 && (
              // Truncates from the left (rtl), so the nearest parent stays readable
              <p className="truncate text-xs text-text-muted [direction:rtl] text-left" title={breadcrumb.join(' › ')}>
                <bdi>{breadcrumb.join(' › ')}</bdi>
              </p>
            )}
            <h2 className="flex flex-row items-center gap-1.5 text-base font-semibold break-words">
              <StageIcon className="h-4 w-4 shrink-0" style={{ color: pillColor }} aria-label={describeIt()} />
              {link ? (
                // Stretched over the whole card (it's `relative`), so clicking anywhere but the X opens it
                <Link to={link} onClick={onOpen} className="after:absolute after:inset-0 focus:outline-none">
                  {title}
                </Link>
              ) : (
                title
              )}
            </h2>
          </div>
          {onDismiss ? (
            <button
              type="button"
              onClick={onDismiss}
              title="Dismiss"
              className="relative z-10 -mr-1 mt-0.5 shrink-0 rounded-md p-1 text-text-muted hover:bg-hover-1 hover:text-text transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            time && <span className="mt-0.5 shrink-0 text-xs text-text-muted">{time}</span>
          )}
        </div>
        {summary && (
          <div className="px-4 pb-3">
            <p className="text-sm text-text-muted line-clamp-2">{summary}</p>
          </div>
        )}
      </Card>
    )
  }

  if (!isActive) {
    const card = (
      <Card className="endeavor-hero flex flex-col shrink-0 overflow-hidden border-2 border-transparent transition-colors hover:brightness-110" style={cardStyle}>
        {header}
        {/* Padding on the wrapper: line-clamp clips at the padding edge, so padding on the <p> would show the next line */}
        {summary && (
          <div className="px-4 pb-3">
            <p className="text-sm text-text-muted line-clamp-2">{summary}</p>
          </div>
        )}
      </Card>
    )
    return link ? (
      <Link to={link} viewTransition className="block shrink-0">
        {card}
      </Link>
    ) : (
      card
    )
  }

  return (
    <Card className="endeavor-hero flex flex-col h-full min-h-0 overflow-hidden border-2 border-transparent transition-colors" style={cardStyle}>
      {header}

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">{children}</div>

      {/* No footer when there's nothing to do or watch (a shipped root) */}
      {Boolean(onSend || run || actions?.length || queued?.length) && (
        <div className="flex flex-col gap-2 px-4 pt-3 pb-2 border-t border-trim">
          {queued && queued.length > 0 && (
            <ul className="flex flex-col gap-1">
              {queued.map((text, idx) => (
                <li key={idx} className="text-sm text-text-muted truncate">
                  <span className="font-medium">Queued:</span> {text}
                </li>
              ))}
            </ul>
          )}
          {actions && <Actions actions={actions} className="px-1" />}
          {onSend && <MessageInput onSend={onSend} placeholder={placeholder} blocked={sendBlocked} />}
          <RunLine run={run} />
        </div>
      )}
    </Card>
  )
}

/**
 * The chip: outline and a light fill in the progress colour, then the stage's icon in the stage's colour (or the node state's, between stages) and the title. Fills the
 * height of whatever holds it, so a container like the tree map can size it.
 */
function EndeavorChip({ title, icon: Icon, iconColor, look, description, progress }: { title: string; icon: typeof Circle; iconColor: string; look?: PipeLooks[string]; description: string; progress: Progress }) {
  const color = PROGRESS_COLORS[progress]
  return (
    <span
      title={description}
      className="inline-flex h-full min-h-6 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[13px] transition-colors"
      style={{
        borderColor: color,
        background: `color-mix(in srgb, ${color} 18%, var(--color-background))`,
      }}
    >
      {look?.icon ? <PipeIcon icon={look.icon} color={look.color ?? iconColor} className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: look?.color ?? iconColor }} aria-hidden />}
      {title}
    </span>
  )
}

/** "2/5" with a checklist icon: complete children out of all children. Nothing for a leaf. */
function ChildCount({ count }: { count?: { complete: number; total: number } }) {
  if (!count || count.total === 0) return null
  return (
    <span className="flex flex-row items-center gap-1 text-sm text-text-muted" title={`${count.complete} of ${count.total} children complete`}>
      <ListChecks className="h-4 w-4" />
      {count.complete}/{count.total}
    </span>
  )
}

/**
 * Full-width message box with the send chevron inset at its right edge. Enter sends,
 * Shift+Enter starts a new line, and the box grows with its text up to a few lines. `blocked`
 * keeps what you type but won't send it, and says why on the send button.
 */
export function MessageInput({ onSend, placeholder = 'Message', blocked }: { onSend: (text: string) => void; placeholder?: string; blocked?: string }) {
  const [text, setText] = useState('')
  const canSend = text.trim().length > 0 && !blocked

  const send = () => {
    if (!canSend) return
    onSend(text.trim())
    setText('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send()
    }
  }

  return (
    <div className="relative">
      <textarea
        data-message-input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        rows={1}
        className="block w-full resize-none field-sizing-content max-h-40 rounded-lg border border-trim bg-background py-2 pl-3 pr-11 text-text placeholder-text-muted focus:border-primary focus:outline-none"
      />
      <button
        type="button"
        onClick={send}
        disabled={!canSend}
        title={blocked ?? 'Send'}
        className="absolute right-1.5 bottom-1.5 flex h-7 w-7 items-center justify-center rounded-md text-text hover:bg-hover-1 disabled:text-text-muted disabled:hover:bg-transparent transition-colors"
      >
        <ChevronRight className="h-5 w-5" />
      </button>
    </div>
  )
}

const tokens = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const clock = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' })
const dollars = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 })

/**
 * The running agent's figures, or nothing between runs, led by when it resumes while it's paused
 * on the usage limit. Keeps its height so the card doesn't jump.
 */
function RunLine({ run }: { run?: RunStats }) {
  return (
    <div className="h-4 text-xs text-text-muted">
      {run && (
        <>
          {run.resumesAt && <span className="text-warning">Paused on the usage limit, resumes {clock.format(new Date(run.resumesAt))} · </span>}
          {tokens.format(run.contextTokens)} context · {dollars.format(run.costUsd)} · {run.turns}/{run.maxTurns} turns · {run.calls} calls
        </>
      )}
    </div>
  )
}
