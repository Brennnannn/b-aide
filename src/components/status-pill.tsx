import { Check, Clock, Hammer, Hand, LoaderCircle, MessageCircle, PenLine, Send, Signature, Summary, TriangleAlert, type LucideIcon } from 'lucide-react'
import { TagFull } from '@ui'
import type { EndeavorStage, PublishPlace, RunHalt } from '../../shared/api-types'

/**
 * The old chain's node states and pill, now only for sample data (the notification tray, a new
 * root before it exists) until chunk 4 of planning/pipeline-build.md designs the strip and the
 * pill. Real nodes show their strip (`./endeavor/pipeline-strip.tsx`).
 */
export type NodeState = 'open' | 'sectioned' | 'discussing' | 'solved' | 'reopened' | 'built' | 'stale' | 'signed-off' | 'shipped'

/** What a sample endeavor's status pill shows: its stage if one is under way, otherwise its node state. */
export type EndeavorActivity = { stage: EndeavorStage | null; state: NodeState; acting: boolean; halt?: RunHalt; publish?: PublishPlace }

/**
 * The endeavor palette, locked to Tailwind 500/600 shades. The stages walk backwards round the
 * colour wheel in the order an endeavor goes through them (pink, purple, blue, sky, teal) and
 * land on green when it's complete. Hex, because `TagFull` tints its background from the hex.
 */
export const ENDEAVOR_COLORS = {
  dialogue: '#ec4899', // pink-500
  scoping: '#a855f7', // purple-500
  building: '#2563eb', // blue-600
  reviewing: '#38bdf8', // sky-400
  publishing: '#14b8a6', // teal-500
  complete: '#22c55e', // green-500
  idle: '#6b7280', // gray-500
} as const

/** `label` is what the pill says ("Building"); `name` is the stage or state as a noun ("Build"), for sentences. */
type ActivityStyle = { label: string; name: string; color: string; icon: LucideIcon }

/** A node state also says, in a few words, what it means for the node: the map's hover text between stages. */
type StateStyle = ActivityStyle & { describe: string }

/** Every stage's label, colour and icon, in one place: anything that shows a stage reads it from here. */
export const STAGE_STYLES: Record<EndeavorStage, ActivityStyle> = {
  dialogue: { label: 'Dialoguing', name: 'Dialogue', color: ENDEAVOR_COLORS.dialogue, icon: MessageCircle },
  scoping: { label: 'Scoping', name: 'Scope', color: ENDEAVOR_COLORS.scoping, icon: Summary },
  building: { label: 'Building', name: 'Build', color: ENDEAVOR_COLORS.building, icon: Hammer },
  reviewing: { label: 'Reviewing', name: 'Review', color: ENDEAVOR_COLORS.reviewing, icon: PenLine },
  // The root only: the gate into publish, so it shares publish's colour
  'sign-off': { label: 'Sign off', name: 'Sign-off', color: ENDEAVOR_COLORS.publishing, icon: Signature },
  publishing: { label: 'Publishing', name: 'Publish', color: ENDEAVOR_COLORS.publishing, icon: Send },
}

/**
 * Node states, shown when no stage is under way. Grey, except Built, which is complete and so
 * green with a check. The rest borrow the icon of the stage they're waiting on: Solved is ready
 * to scope; every other state still has Dialogue to do (a leaf or a splitting branch alike).
 */
export const STATE_STYLES: Record<NodeState, StateStyle> = {
  open: { label: 'Open', name: 'Open', color: ENDEAVOR_COLORS.idle, icon: MessageCircle, describe: 'Open, no response yet' },
  // Stored as `sectioned` (language.md); shown as Split, which says what happened to it
  sectioned: { label: 'Split', name: 'Split', color: ENDEAVOR_COLORS.idle, icon: MessageCircle, describe: 'Split into sections' },
  discussing: { label: 'Discussing', name: 'Discussing', color: ENDEAVOR_COLORS.idle, icon: MessageCircle, describe: 'In Dialogue, no Answer yet' },
  solved: { label: 'Solved', name: 'Solved', color: ENDEAVOR_COLORS.idle, icon: Summary, describe: 'Solved, ready to scope' },
  reopened: { label: 'Reopened', name: 'Reopened', color: ENDEAVOR_COLORS.idle, icon: MessageCircle, describe: 'Reopened, back in Dialogue' },
  built: { label: 'Built', name: 'Built', color: ENDEAVOR_COLORS.complete, icon: Check, describe: 'Built' },
  stale: { label: 'Stale', name: 'Stale', color: ENDEAVOR_COLORS.idle, icon: MessageCircle, describe: 'Stale, its Answer changed since the build' },
  // The root's two ending states: signed off waits in publish's colour, shipped is complete
  'signed-off': { label: 'Signed off', name: 'Signed off', color: ENDEAVOR_COLORS.publishing, icon: Signature, describe: 'Signed off, not shipped yet' },
  shipped: { label: 'Shipped', name: 'Shipped', color: ENDEAVOR_COLORS.complete, icon: Check, describe: 'Shipped' },
}

/**
 * What a signed-off root's pill says, by where its procedure is: the procedure's place in
 * place of the stage's label, so the Working list tells them apart.
 */
const PUBLISH_LABELS: Record<PublishPlace['at'], (step?: number) => string> = {
  running: () => 'Publishing',
  confirm: (step) => (step ? `Confirm step ${step}` : 'Confirm'),
  stopped: (step) => (step ? `Stopped at step ${step}` : 'Stopped'),
  aborted: () => 'Aborted',
}

/**
 * Where a node is, in the four colours its step, outline and chip share (decided 2026-12-09):
 * `needs-work` (red) when the next action is yours (Reply, Accept, Start, Retry), `working`
 * (yellow) while it carries on without you (Running, Paused, Stale), `complete` (green), and
 * `unreached` (grey). Sample data only uses the first three.
 */
export type Progress = 'complete' | 'working' | 'needs-work' | 'unreached'

export const PROGRESS_COLORS: Record<Progress, string> = {
  complete: ENDEAVOR_COLORS.complete,
  working: '#eab308', // Tailwind yellow-500
  'needs-work': '#dc2626', // Tailwind red-600
  unreached: '#6b7280', // Tailwind gray-500
}

/** How a progress reads in a sentence: "Build is working". */
export const PROGRESS_LABELS: Record<Progress, string> = {
  complete: 'complete',
  working: 'working',
  'needs-work': 'awaiting action',
  unreached: 'not reached',
}

export function activityProgress({ stage, state, acting }: EndeavorActivity): Progress {
  if (acting) return 'working'
  // An aborted procedure still waits on you: Publish again or Mark shipped
  if (state === 'shipped') return 'complete'
  return !stage && state === 'built' ? 'complete' : 'needs-work'
}

/**
 * A node's progress once its children are counted. Only a leaf can be Built, so a parent is
 * never complete by its own state: it's complete exactly when every child is. Until then it
 * reads its own activity (working while an agent runs on it, otherwise needing work). A leaf
 * (no children) is just its own activity.
 *
 * @example
 * ```ts
 * progressWithChildren(idle('sectioned'), ['complete', 'complete']) // 'complete'
 * progressWithChildren(idle('sectioned'), ['complete', 'working']) // 'needs-work'
 * ```
 */
export function progressWithChildren(activity: EndeavorActivity, children: Progress[]): Progress {
  if (children.length > 0 && children.every((child) => child === 'complete')) return 'complete'
  return children.length > 0 && !activity.acting ? 'needs-work' : activityProgress(activity)
}

/**
 * Every node's progress in a flat tree, worked out from the leaves up with
 * `progressWithChildren`, so green climbs towards the root as subtrees finish.
 *
 * @example
 * ```ts
 * const progress = rollUpProgress(nodes) // Map of id -> Progress
 * ```
 */
export function rollUpProgress(nodes: { id: string; parentId: string | null; activity: EndeavorActivity }[]) {
  const children = new Map<string, string[]>()
  for (const node of nodes) if (node.parentId) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id])
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const progress = new Map<string, Progress>()
  const visit = (id: string): Progress => {
    const known = progress.get(id)
    if (known) return known
    const result = progressWithChildren(byId.get(id)!.activity, (children.get(id) ?? []).map(visit))
    progress.set(id, result)
    return result
  }
  for (const node of nodes) visit(node.id)
  return progress
}

/**
 * A node's hover text in the map. While a stage is under way it's the stage and its progress
 * ("Build is working"); between stages, a parent counts its sections and a leaf says its state.
 *
 * @example
 * ```ts
 * describeActivity({ stage: 'building', state: 'solved', acting: true }, 'working') // 'Build is working'
 * describeActivity(idle('sectioned'), 'needs-work', { complete: 2, total: 4 }) // 'Split into 4 sections, 2 complete'
 * describeActivity(idle('solved'), 'needs-work') // 'Solved, ready to scope'
 * ```
 */
export function describeActivity(activity: EndeavorActivity, progress: Progress, childCount?: { complete: number; total: number }) {
  if (activity.stage && activity.halt === 'paused') return `${STAGE_STYLES[activity.stage].name} is paused on the usage limit`
  if (activity.stage && activity.halt === 'failed') return `${STAGE_STYLES[activity.stage].name} failed, awaiting Retry`
  if (activity.stage) return `${STAGE_STYLES[activity.stage].name} is ${PROGRESS_LABELS[progress]}`
  if (childCount && childCount.total > 0) {
    const { complete, total } = childCount
    return `Split into ${total} section${total === 1 ? '' : 's'}, ${complete === total ? 'all' : complete} complete`
  }
  return STATE_STYLES[activity.state].describe
}

/** The label, colour and icon shown for an endeavor's activity: its stage if one is under way, else its node state. */
export function activityStyle({ stage, state, publish }: Pick<EndeavorActivity, 'stage' | 'state' | 'publish'>): ActivityStyle {
  const style = stage ? STAGE_STYLES[stage] : STATE_STYLES[state]
  return publish ? { ...style, label: PUBLISH_LABELS[publish.at](publish.step) } : style
}

/**
 * An endeavor's status pill: its stage if one is under way, otherwise its node state, with a
 * spinning loader while an agent is acting. A run paused on the usage limit shows a clock in
 * place of the loader; a failed run, a warning sign.
 *
 * @param {EndeavorActivity} activity - The stage, node state, and whether an agent is running
 *
 * @example
 * ```tsx
 * <StatusPill activity={{ stage: 'building', state: 'solved', acting: true }} />
 * ```
 */
export function StatusPill({ activity }: { activity: EndeavorActivity }) {
  const { label, color } = activityStyle(activity)
  return (
    <TagFull text={label} color={color}>
      {activity.publish?.at === 'confirm' ? (
        <Hand className="ml-1.5 h-3.5 w-3.5" aria-label="Waiting for you" />
      ) : activity.halt === 'failed' ? (
        <TriangleAlert className="ml-1.5 h-3.5 w-3.5" aria-label="Failed" />
      ) : activity.halt === 'paused' ? (
        <Clock className="ml-1.5 h-3.5 w-3.5" aria-label="Paused on the usage limit" />
      ) : (
        activity.acting && <LoaderCircle className="ml-1.5 h-3.5 w-3.5 animate-spin" aria-label="Working" />
      )}
    </TagFull>
  )
}
