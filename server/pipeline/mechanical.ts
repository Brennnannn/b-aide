import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { MechanicalRule, PipelineCatalog } from '../../shared/pipeline'
import { emit } from '../events'
import { gitMaybe, lines } from '../git'
import { projectFolder, readState, updateState, type RunProcedure, type RunStep } from '../state'
import { findSh } from '../worktree'

/**
 * Mechanical rules as they run (planning/pipeline-build.md, chunk 5; planning/conceptual/pipeline.md,
 * How rules apply and Where rules live): at an agent pipe's exit, where every failure goes back
 * to its agent, and as a mechanical pipe's whole work, where a failed step waits on you. Each
 * `run` step is a command under the command contract (planning/rules.md, Command contract), its
 * variables recast for units; a `confirm` step pauses for your Continue or Abort, on any pipe.
 *
 * The steps' state is kept on the run's record (`pipeRuns[key].procedure`), so a pause, a
 * failure or a restart of B-aide leaves it where it was.
 */

/** The mechanical rules a pipe runs, in name order: the project's it lists, then yours attached to it. */
export function mechanicalRulesFor(pipeId: string, catalog: Pick<PipelineCatalog, 'pipes' | 'rules' | 'attachments'>): MechanicalRule[] {
  const pipe = catalog.pipes.find((p) => p.id === pipeId)
  const wanted = [...(pipe?.rules ?? []).map((name) => ['project', name] as const), ...(catalog.attachments[pipeId] ?? []).map((name) => ['personal', name] as const)]
  return wanted
    .map(([source, name]) => catalog.rules.find((r) => r.source === source && r.name === name))
    .filter((r): r is MechanicalRule => r?.kind === 'mechanical')
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Every file the worktree changes from `base`: tracked changes, committed or not, and new files git doesn't ignore. */
export async function changedFiles(worktree: string, base: string): Promise<string[]> {
  const tracked = lines(await gitMaybe(worktree, ['diff', '--name-only', base]))
  const untracked = lines(await gitMaybe(worktree, ['ls-files', '--others', '--exclude-standard']))
  return [...new Set([...tracked, ...untracked])].sort()
}

/** `paths:` globs: a rule with none always runs; one with some runs when the change touches a match. */
const matches = (rule: MechanicalRule, changed: string[]) => !rule.paths.length || changed.some((file) => rule.paths.some((glob) => path.posix.matchesGlob(file, glob)))

const stepOf = (step: MechanicalRule['steps'][number]): RunStep => ('run' in step ? { kind: 'run', text: step.run, status: 'pending' } : { kind: 'confirm', text: step.confirm, status: 'pending' })

/** The steps a run will take: every rule whose `paths:` the change matches, each step pending. Overridden rules count as passed and don't run. */
export async function planProcedure(opts: {
  worktree: string
  base: string
  rules: MechanicalRule[]
  at: RunProcedure['at']
  summary?: string
  overrides?: { rule: string; reason: string }[]
}): Promise<RunProcedure> {
  const changed = await changedFiles(opts.worktree, opts.base)
  const notMatched = opts.rules.filter((r) => !matches(r, changed)).map((r) => r.name)
  return {
    at: opts.at,
    ...(opts.summary !== undefined ? { summary: opts.summary } : {}),
    base: opts.base,
    changed,
    notMatched,
    rules: opts.rules
      .filter((r) => !notMatched.includes(r.name))
      .map((r) => {
        const override = opts.overrides?.find((o) => o.rule === r.name)
        return override ? { name: r.name, steps: [], overridden: override.reason } : { name: r.name, steps: r.steps.map(stepOf) }
      }),
  }
}

/** A failed rule as its agent or you read it: which step, why, and the end of its output. */
export type RuleFailure = {
  rule: string
  step: string
  failure: string
  output: string
  outputPath?: string
}

export type Outcome = { kind: 'passed' } | { kind: 'confirm'; rule: string; text: string } | { kind: 'failed'; failures: RuleFailure[] }

/** Where a run's steps go, and what they're told: the command contract's variables for this unit. */
export type StepContext = {
  dir: string
  key: string
  root: string
  worktree: string
  port?: number
  pipe: string
  unit: string
  nodes: string[]
  /** `B_AIDE_ARTIFACT`: the file holding the unit's work, repo-relative (decided 2026-12-09). */
  artifact?: string
}

const children = new Map<string, ChildProcess>()
const stoppedByYou = new Set<string>()
const advancing = new Set<string>()

/** About the last 40 lines (planning/rules.md, Command contract: Output). */
const tail = (text: string, count = 40) => {
  const all = text.replace(/\s+$/, '').split(/\r?\n/)
  return (all.length > count ? [`… (${all.length - count} lines above)`, ...all.slice(-count)] : all).join('\n')
}

const failuresOf = (procedure: RunProcedure): RuleFailure[] =>
  procedure.rules.flatMap((rule) => {
    const failed = rule.steps.find((s) => s.status === 'failed')
    return failed
      ? [
          {
            rule: rule.name,
            step: failed.text,
            failure: failed.failure ?? 'it failed',
            output: failed.output ?? '',
            ...(failed.outputPath ? { outputPath: failed.outputPath } : {}),
          },
        ]
      : []
  })

function setProcedure(ctx: StepContext, change: (procedure: RunProcedure) => void) {
  updateState(ctx.dir, (s) => {
    const procedure = s.pipeRuns[ctx.key]?.procedure
    if (procedure) change(procedure)
  })
  emit({ type: 'endeavor', project: ctx.dir, root: ctx.root })
}

/** Runs one `run` step under `sh -c` in the worktree; resolves with its exit code (`null`: it couldn't start or was stopped) and whole output. */
async function runStep(ctx: StepContext, procedure: RunProcedure, command: string): Promise<{ code: number | null; output: string }> {
  const sh = await findSh()
  const env = {
    ...process.env,
    B_AIDE_BASE: procedure.base,
    B_AIDE_CHANGED_FILES: procedure.changed.join('\n'),
    B_AIDE_NODES: ctx.nodes.join('\n'),
    B_AIDE_UNIT: ctx.unit,
    B_AIDE_PIPE: ctx.pipe,
    ...(ctx.artifact ? { B_AIDE_ARTIFACT: ctx.artifact } : {}),
    ...(ctx.port ? { PORT: String(ctx.port) } : {}),
  }
  return new Promise((resolve) => {
    const child = spawn(sh, ['-c', command], {
      cwd: ctx.worktree,
      env,
      windowsHide: true,
    })
    children.set(ctx.key + '|' + ctx.dir, child)
    let output = ''
    child.stdout.on('data', (chunk) => (output += String(chunk)))
    child.stderr.on('data', (chunk) => (output += String(chunk)))
    child.on('error', (error) => resolve({ code: null, output: output + String(error) }))
    child.on('close', (code) => resolve({ code, output }))
  }).finally(() => children.delete(ctx.key + '|' + ctx.dir)) as Promise<{
    code: number | null
    output: string
  }>
}

/**
 * Takes the run's steps forward from where they are, until they've all passed, one waits at a
 * `confirm`, or (on a mechanical pipe) one fails. At an agent pipe's exit a failed step ends only
 * its own rule: the other rules still run, so the agent gets every failure at once.
 */
export async function advance(ctx: StepContext): Promise<Outcome> {
  const guard = ctx.key + '|' + ctx.dir
  if (advancing.has(guard)) throw new Error('Its steps are already running.')
  advancing.add(guard)
  try {
    for (;;) {
      const procedure = readState(ctx.dir).pipeRuns[ctx.key]?.procedure
      if (!procedure) throw new Error('No mechanical rules are going there.')
      const atExit = procedure.at !== 'pipe'
      let next: { r: number; s: number } | null = null
      for (let r = 0; r < procedure.rules.length && !next; r++) {
        const rule = procedure.rules[r]!
        if (atExit && rule.steps.some((s) => s.status === 'failed')) continue
        for (let s = 0; s < rule.steps.length; s++) {
          const step = rule.steps[s]!
          if (step.status === 'done' || step.status === 'skipped') continue
          if (step.status === 'failed') return { kind: 'failed', failures: failuresOf(procedure) }
          if (step.status === 'waiting') return { kind: 'confirm', rule: rule.name, text: step.text }
          next = { r, s }
          break
        }
      }
      if (!next) {
        const failures = failuresOf(procedure)
        return failures.length ? { kind: 'failed', failures } : { kind: 'passed' }
      }
      const rule = procedure.rules[next.r]!
      const step = rule.steps[next.s]!
      if (step.kind === 'confirm') {
        setProcedure(ctx, (p) => (p.rules[next.r]!.steps[next.s]!.status = 'waiting'))
        return { kind: 'confirm', rule: rule.name, text: step.text }
      }
      const startedAt = Date.now()
      setProcedure(ctx, (p) =>
        Object.assign(p.rules[next.r]!.steps[next.s]!, {
          status: 'running',
          startedAt,
          failure: undefined,
          output: undefined,
          outputPath: undefined,
        }),
      )
      const { code, output } = await runStep(ctx, procedure, step.text)
      const seconds = Math.round((Date.now() - startedAt) / 1000)
      const stopped = stoppedByYou.delete(guard)
      if (code === 0 && !stopped) {
        setProcedure(ctx, (p) =>
          Object.assign(p.rules[next.r]!.steps[next.s]!, {
            status: 'done',
            seconds,
          }),
        )
        continue
      }
      const folder = path.join(projectFolder(ctx.dir), 'outputs', ctx.key.replace(/[^\w.@-]+/g, '_'))
      mkdirSync(folder, { recursive: true })
      const outputPath = path.join(folder, `${rule.name}-${next.s + 1}.log`)
      writeFileSync(outputPath, output)
      const failure = stopped ? 'Stopped by you' : code === null ? 'It couldn’t run' : `It exited with ${code}`
      setProcedure(ctx, (p) =>
        Object.assign(p.rules[next.r]!.steps[next.s]!, {
          status: 'failed',
          seconds,
          failure,
          output: tail(output),
          outputPath,
        }),
      )
    }
  } finally {
    advancing.delete(guard)
  }
}

/** Whether a run's steps are going now. */
export const stepsGoing = (dir: string, key: string) => advancing.has(key + '|' + dir)

/** Stop: the running step fails with its output so far. */
export function stopStep(dir: string, key: string) {
  const child = children.get(key + '|' + dir)
  if (!child) return false
  stoppedByYou.add(key + '|' + dir)
  if (process.platform === 'win32' && child.pid)
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
    })
  else child.kill()
  return true
}

/** Where the run's steps stand, for your answers: the step waiting at a `confirm`, or the failed step. */
function locate(procedure: RunProcedure, status: RunStep['status']) {
  for (const rule of procedure.rules) {
    const step = rule.steps.find((s) => s.status === status)
    if (step) return { rule, step }
  }
  return null
}

/** Continue at a `confirm` step: it's done, and the steps go on. */
export function markContinue(procedure: RunProcedure) {
  const found = locate(procedure, 'waiting')
  if (!found) throw new Error('No step is waiting for your Continue.')
  found.step.status = 'done'
}

/** Abort at a `confirm` step of an agent pipe's exit: the rule fails, with your abort as its failure. */
export function markAbortedAtConfirm(procedure: RunProcedure, name: string) {
  const found = locate(procedure, 'waiting')
  if (!found) throw new Error('No step is waiting for your Continue.')
  Object.assign(found.step, {
    status: 'failed',
    failure: `${name} aborted at this step`,
    output: `${name} aborted at: ${found.step.text}`,
  })
}

/** Retry step: the failed step runs again. */
export function markRetry(procedure: RunProcedure) {
  const found = locate(procedure, 'failed')
  if (!found) throw new Error('No step has failed.')
  Object.assign(found.step, {
    status: 'pending',
    failure: undefined,
    output: undefined,
    outputPath: undefined,
    seconds: undefined,
  })
}

/** Skip step: the failed step is passed over, and the steps go on. */
export function markSkip(procedure: RunProcedure) {
  const found = locate(procedure, 'failed')
  if (!found) throw new Error('No step has failed.')
  found.step.status = 'skipped'
}

/** A failure as its agent reads it in offer_approval's result or its next message. */
export const failureText = (failures: RuleFailure[]) =>
  failures
    .map((f) => `**${f.rule}** failed at \`${f.step}\`: ${f.failure}.${f.output ? `\n\n\`\`\`\n${f.output}\n\`\`\`` : ''}${f.outputPath ? `\nWhole output: ${f.outputPath.replace(/\\/g, '/')}` : ''}`)
    .join('\n\n')
