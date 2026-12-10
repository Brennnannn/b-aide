import { Fragment, type ReactNode } from 'react'

/**
 * The little Markdown that Dialogues, Answers and artifacts use (headings, paragraphs, lists, fenced code, bold,
 * italic, inline code, links), rendered without a library. Agents link files by absolute path
 * (planning/language.md, Links to files); those open as `file:` URLs, which the desktop app hands
 * to the OS, so they open in whatever opens that file for you.
 */
export function Markdown({ text, className = '' }: { text: string; className?: string }) {
  return <div className={`flex flex-col gap-2 text-sm leading-relaxed ${className}`}>{blocks(text)}</div>
}

/** A link target as the page can open it: absolute file paths become `file:` URLs, keeping `:line` off. */
function href(target: string) {
  if (/^[a-z]+:\/\//i.test(target) || target.startsWith('mailto:')) return target
  const path = target.replace(/:(\d+)(:\d+)?$/, '')
  if (/^[A-Za-z]:[\\/]/.test(path)) return `file:///${path.replace(/\\/g, '/')}`
  if (path.startsWith('/')) return `file://${path}`
  return null
}

function inline(text: string, key = ''): ReactNode[] {
  const out: ReactNode[] = []
  const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)\s]+\))|(\*[^*\s][^*]*\*)/g
  let last = 0
  let i = 0
  for (const match of text.matchAll(pattern)) {
    if (match.index! > last) out.push(text.slice(last, match.index))
    const token = match[0]
    const k = `${key}-${i++}`
    if (match[1]) out.push(<code key={k} className="rounded bg-surface px-1 py-0.5 font-mono text-[0.85em]">{token.slice(1, -1)}</code>)
    else if (match[2]) out.push(<strong key={k}>{inline(token.slice(2, -2), k)}</strong>)
    else if (match[3]) {
      const [, label, target] = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/)!
      const url = href(target!)
      out.push(
        url ? (
          <a key={k} href={url} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2" title={target}>
            {inline(label!, k)}
          </a>
        ) : (
          <span key={k} className="underline decoration-dotted" title={target}>
            {inline(label!, k)}
          </span>
        ),
      )
    } else if (match[4]) out.push(<em key={k}>{inline(token.slice(1, -1), k)}</em>)
    last = match.index! + token.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

function blocks(text: string): ReactNode[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const out: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (!line.trim()) {
      i++
      continue
    }
    const fence = line.match(/^\s*(```+|~~~+)/)
    if (fence) {
      const body: string[] = []
      i++
      while (i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) body.push(lines[i++]!)
      i++
      out.push(
        <pre key={out.length} className="overflow-x-auto rounded-md border border-trim bg-surface p-2 font-mono text-xs">
          {body.join('\n')}
        </pre>,
      )
      continue
    }
    // A heading (a consolidation's artifact has them; Dialogues and Answers don't): a bold line of its own
    const heading = line.match(/^#{1,6}\s+(.*)$/)
    if (heading) {
      out.push(
        <p key={out.length} className="pt-1 font-semibold">
          {inline(heading[1]!, String(out.length))}
        </p>,
      )
      i++
      continue
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line)
      const items: string[] = []
      while (i < lines.length && lines[i]!.trim() && (/^\s*([-*]|\d+\.)\s+/.test(lines[i]!) || /^\s{2,}\S/.test(lines[i]!))) {
        if (/^\s*([-*]|\d+\.)\s+/.test(lines[i]!)) items.push(lines[i]!.replace(/^\s*([-*]|\d+\.)\s+/, ''))
        else items[items.length - 1] += ` ${lines[i]!.trim()}`
        i++
      }
      const List = ordered ? 'ol' : 'ul'
      out.push(
        <List key={out.length} className={`flex flex-col gap-1 pl-5 ${ordered ? 'list-decimal' : 'list-disc'}`}>
          {items.map((item, n) => (
            <li key={n}>{inline(item, `${out.length}-${n}`)}</li>
          ))}
        </List>,
      )
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i]!.trim() && !/^\s*([-*]|\d+\.)\s+/.test(lines[i]!) && !/^\s*(```|~~~)/.test(lines[i]!) && !/^#{1,6}\s/.test(lines[i]!)) para.push(lines[i++]!)
    out.push(
      <p key={out.length}>
        {para.map((p, n) => (
          <Fragment key={n}>
            {n > 0 && <br />}
            {inline(p, `${out.length}-${n}`)}
          </Fragment>
        ))}
      </p>,
    )
  }
  return out
}
