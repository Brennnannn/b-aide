import path from 'node:path'
import type { RuleList, RulePage } from '../../shared/api-types'
import type { RuleDraft } from '../../shared/rule-draft'
import { isDirectory } from '../config'
import { unitTop } from '../../shared/node-state'
import { readState } from '../state'
import { acceptSuggestion, changeFromEscalation, changeOn, changeView, dismissSuggestion, openChange, retryChange, sendMessage, setDeleting, stopChange } from './legislator'
import { cancelChange, saveChange } from './save'
import { isUser, listRules, pipesOf, ruleInEffect, stateDir } from './store'

/**
 * The Rules tab's routes (planning/pipeline-build.md, chunk 9): `/api/rules…` for a scope (a
 * project's folder, or `user` for your own rules), plus the card's Change rule and its
 * suggestions' Accept and Dismiss.
 */

function scopeOf(value: string | null | undefined): string {
  if (value && (isUser(value) || isDirectory(value))) return value
  throw Object.assign(new Error('No such rules: name a project folder, or user.'), { status: 400 })
}

async function rulePage(scope: string, name: string | null, changeId: string | null): Promise<RulePage> {
  const change = changeId ? await changeView(scope, changeId) : name ? (changeOn(scope, name) ? await changeView(scope, changeOn(scope, name)!.id) : null) : null
  const rule = name ?? change?.rule ?? null
  return { scope, inEffect: rule ? await ruleInEffect(scope, rule) : null, pipes: rule ? await pipesOf(scope, rule) : [], change }
}

type Body = { scope?: string; id?: string; rule?: string | null; form?: RuleDraft; text?: string; deleting?: boolean; project?: string; suggestion?: string; action?: string }

/** Answers a rules route; `false` when the path isn't one. */
export async function handleRulesRoute(route: string, url: URL, readBody: () => Promise<Body>, send: (status: number, body: unknown) => void): Promise<boolean> {
  switch (route) {
    case 'GET /api/rules': {
      const scope = scopeOf(url.searchParams.get('scope'))
      const { rules, problem } = await listRules(scope)
      const newChanges = Object.values(readState(stateDir(scope)).ruleChanges)
        .filter((c) => c.rule === null)
        .map((c) => ({ id: c.id, name: c.name || c.unnamed?.name || 'New rule' }))
      const list: RuleList = { scope, label: isUser(scope) ? 'Your rules' : path.basename(scope), rules, newChanges, ...(problem ? { problem } : {}) }
      send(200, list)
      return true
    }
    case 'GET /api/rules/rule': {
      const scope = scopeOf(url.searchParams.get('scope'))
      send(200, await rulePage(scope, url.searchParams.get('name'), url.searchParams.get('change')))
      return true
    }
    case 'POST /api/rules/message': {
      const body = await readBody()
      const scope = scopeOf(body.scope)
      if (!body.form) throw Object.assign(new Error('The form is needed.'), { status: 400 })
      send(200, { id: await sendMessage(scope, { ...(body.id ? { change: body.id } : {}), rule: body.rule ?? null, form: body.form, text: body.text ?? '' }) })
      return true
    }
    case 'POST /api/rules/save': {
      // Saving your own edits with no message to the legislator opens the change first
      const body = await readBody()
      const scope = scopeOf(body.scope)
      const id = body.id || (await openChange(scope, body.rule ?? null)).id
      send(200, await saveChange(scope, id, body.form))
      return true
    }
    case 'POST /api/rules/cancel': {
      const body = await readBody()
      await cancelChange(scopeOf(body.scope), body.id ?? '')
      send(200, { ok: true })
      return true
    }
    case 'POST /api/rules/retry': {
      const body = await readBody()
      await retryChange(scopeOf(body.scope), body.id ?? '')
      send(200, { ok: true })
      return true
    }
    case 'POST /api/rules/stop': {
      const body = await readBody()
      stopChange(scopeOf(body.scope), body.id ?? '')
      send(200, { ok: true })
      return true
    }
    case 'POST /api/rules/delete': {
      // Delete rule on its page: opens a change on it if there's none, marked to delete on Save
      const body = await readBody()
      const scope = scopeOf(body.scope)
      const id = body.id || (await openChange(scope, body.rule ?? null)).id
      setDeleting(scope, id, body.deleting !== false)
      send(200, { id })
      return true
    }
    case 'POST /api/endeavor/change-rule': {
      // Change rule from an escalation on the card
      const body = await readBody()
      const dir = scopeOf(body.project)
      const run = Object.values(readState(dir).pipeRuns).find((r) => r.escalated?.includes(body.rule ?? '') && unitTop(r.unit) === body.id)
      if (!run) throw new Error(`${body.rule} hasn’t escalated on this node.`)
      send(200, await changeFromEscalation(dir, body.id ?? '', run.pipe, run.unit, body.rule ?? ''))
      return true
    }
    case 'POST /api/endeavor/suggestion': {
      const body = await readBody()
      const dir = scopeOf(body.project)
      if (body.action === 'dismiss') {
        dismissSuggestion(dir, body.suggestion ?? '')
        send(200, { ok: true })
      } else send(200, await acceptSuggestion(dir, body.id ?? '', body.suggestion ?? ''))
      return true
    }
  }
  return false
}

