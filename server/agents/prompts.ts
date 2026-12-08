import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { AgenticRule } from '../../shared/pipeline'
import { configDir } from '../config'
import { runCommand } from '../worktree'
import { appRoot } from './launch'

/**
 * Agents' text (planning/agents.md, Configuring any agent): each agent's system text is the
 * shared block, its fixed text, then its pipe's agentic rules sorted by name, with their embedded commands
 * already run. A prompt you've overridden in Settings > Agent prompts
 * (`~/.b-aide/prompts/<name>.md`) is used in place of the default.
 */

export function loadPrompt(name: string): string {
  const override = path.join(configDir, 'prompts', `${name}.md`)
  if (existsSync(override)) return readFileSync(override, 'utf8')
  return readFileSync(path.join(appRoot, 'server', 'prompts', `${name}.md`), 'utf8')
}

/**
 * A first-message template's parts, keyed by their number (`1`, `2`, `3a`, …), each the text
 * between its `<!-- n. … -->` comment and the next comment.
 */
export function templateParts(name: string): Record<string, string> {
  const text = loadPrompt(name)
  const parts: Record<string, string> = {}
  const marker = /<!--\s*(\d+[a-z]?)\.[\s\S]*?-->/g
  const found = [...text.matchAll(marker)]
  found.forEach((match, i) => {
    const start = match.index! + match[0].length
    const nextComment = text.indexOf('<!--', start)
    const end = nextComment >= 0 ? nextComment : (found[i + 1]?.index ?? text.length)
    parts[match[1]!] = text.slice(start, end).trim()
  })
  return parts
}

/** Fills `{name}` placeholders; unknown ones are left as they are. */
export const fill = (template: string, values: Record<string, string>) => template.replace(/\{([a-z_]+)\}/g, (all, key: string) => values[key] ?? all)

/** Runs a rule body's embedded commands (`` !`cmd` ``) in the worktree, putting their output in their place. */
async function runEmbedded(body: string, cwd: string) {
  let out = ''
  let last = 0
  for (const match of body.matchAll(/!`([^`]+)`/g)) {
    out += body.slice(last, match.index)
    const { code, output } = await runCommand(match[1]!, cwd)
    out += code === 0 ? output.trimEnd() : `(\`${match[1]}\` failed with exit ${code}: ${output.trim().slice(0, 400)})`
    last = match.index! + match[0].length
  }
  return out + body.slice(last)
}

/**
 * The whole system text for an agent: its fixed parts (B-aide's shared block, then its own text,
 * which for a pipe is its base prompt), then the agentic rules attached to its pipe (the
 * project's and yours), read from `complete`'s tip, with their embedded commands run in the worktree.
 */
export async function systemText(fixed: string[], worktree: string, rules: AgenticRule[]) {
  const parts = fixed.map((p) => p.trim()).filter(Boolean)
  for (const rule of rules) parts.push(`<rule name="${rule.name}">\n${(await runEmbedded(rule.body, worktree)).trim()}\n</rule>`)
  return parts.join('\n\n') + '\n'
}
