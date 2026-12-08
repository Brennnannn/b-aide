/**
 * Frontmatter for B-aide's own files (pipelines, pipes, rules): the YAML subset they use, with no
 * dependency. Block maps and lists, flow maps and lists (`{ a: 1 }`, `[a, b]`), quoted and plain
 * scalars, numbers, booleans, `null`, `|` and `>` block text, and `#` comments. Anything else is
 * a problem reported with its line, never a guess. Pure: no Node or DOM imports.
 */

export type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue }
export type YamlMap = { [key: string]: YamlValue }

export class FrontmatterError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(`line ${line}: ${message}`)
  }
}

/** Splits `---` frontmatter from the body. `null` frontmatter when the file has none. */
export function splitFrontmatter(text: string): { frontmatter: string | null; body: string; bodyLine: number } {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n?---[ \t]*(?:\r?\n|$)/)
  if (!match) return { frontmatter: null, body: text, bodyLine: 1 }
  const bodyLine = match[0].split('\n').length - (match[0].endsWith('\n') ? 0 : 1)
  return { frontmatter: match[1]!, body: text.slice(match[0].length), bodyLine }
}

/** Parses a file's frontmatter into a map: `{}` when it has none. Throws `FrontmatterError`. */
export function parseFrontmatter(text: string): { data: YamlMap; body: string; hasFrontmatter: boolean } {
  const { frontmatter, body } = splitFrontmatter(text)
  if (frontmatter === null) return { data: {}, body, hasFrontmatter: false }
  const value = parseYaml(frontmatter, 2)
  if (value === null) return { data: {}, body, hasFrontmatter: true }
  if (typeof value !== 'object' || Array.isArray(value)) throw new FrontmatterError('the frontmatter must be keys and values', 2)
  return { data: value, body, hasFrontmatter: true }
}

type Line = { indent: number; text: string; number: number }

/** Parses YAML-subset text. `firstLine` numbers its lines for messages. */
export function parseYaml(text: string, firstLine = 1): YamlValue {
  const lines: Line[] = []
  text.split(/\r?\n/).forEach((raw, i) => {
    if (/^\s*\t/.test(raw)) throw new FrontmatterError('indent with spaces, not tabs', firstLine + i)
    const indent = raw.match(/^ */)![0].length
    lines.push({ indent, text: raw.slice(indent), number: firstLine + i })
  })
  const parser = new BlockParser(lines)
  const value = parser.block(0)
  parser.skipBlank()
  if (parser.peek()) throw new FrontmatterError('unexpected indentation', parser.peek()!.number)
  return value
}

const isBlank = (line: Line) => line.text === '' || line.text.startsWith('#')

/** Cuts a ` #` comment, outside quotes and flow brackets' strings. */
function stripComment(text: string): string {
  let quote: string | null = null
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quote) {
      if (c === '\\' && quote === '"') i++
      else if (c === quote) quote = null
    } else if (c === '"' || c === "'") quote = c
    else if (c === '#' && (i === 0 || /\s/.test(text[i - 1]!))) return text.slice(0, i).trimEnd()
  }
  return text.trimEnd()
}

/** The `key: rest` split of a map line, or `null` when the line isn't one. */
function splitKey(text: string): { key: string; rest: string } | null {
  let key: string
  let after: number
  if (text.startsWith('"') || text.startsWith("'")) {
    const end = text.indexOf(text[0]!, 1)
    if (end < 0) return null
    key = text.slice(1, end)
    after = end + 1
    if (text[after] !== ':') return null
  } else {
    const m = text.match(/^([^\s:{}[\],#][^:]*?):(?=\s|$)/)
    if (!m) return null
    key = m[1]!
    after = m[0].length - 1
  }
  return { key, rest: text.slice(after + 1).trim() }
}

class BlockParser {
  private at = 0
  constructor(private readonly lines: Line[]) {}

  peek(): Line | undefined {
    return this.lines[this.at]
  }

  skipBlank() {
    while (this.at < this.lines.length && isBlank(this.lines[this.at]!)) this.at++
  }

  /** A block at `indent` or deeper: a list, a map, or `null` when there's nothing. */
  block(minIndent: number): YamlValue {
    this.skipBlank()
    const first = this.peek()
    if (!first || first.indent < minIndent) return null
    if (first.text === '-' || first.text.startsWith('- ')) return this.list(first.indent)
    return this.map(first.indent)
  }

  private list(indent: number): YamlValue[] {
    const items: YamlValue[] = []
    for (;;) {
      this.skipBlank()
      const line = this.peek()
      if (!line || line.indent < indent) return items
      if (line.indent > indent) throw new FrontmatterError('unexpected indentation', line.number)
      if (!(line.text === '-' || line.text.startsWith('- '))) throw new FrontmatterError('expected a `- ` list item', line.number)
      const rest = stripComment(line.text.slice(1).trim())
      this.at++
      if (rest === '') {
        items.push(this.block(indent + 1))
        continue
      }
      const pair = rest.startsWith('{') || rest.startsWith('[') ? null : splitKey(rest)
      if (pair) {
        // `- key: value` starts a map whose other keys sit under the key's column
        const column = indent + (line.text.length - line.text.slice(1).trimStart().length)
        const map: YamlMap = {}
        this.entry(map, pair, column, line.number)
        Object.assign(map, this.mapInto(map, column))
        items.push(map)
        continue
      }
      items.push(this.scalarOrFlow(rest, line.number, indent))
    }
  }

  private map(indent: number): YamlMap {
    return this.mapInto({}, indent)
  }

  private mapInto(map: YamlMap, indent: number): YamlMap {
    for (;;) {
      this.skipBlank()
      const line = this.peek()
      if (!line || line.indent < indent) return map
      if (line.indent > indent) throw new FrontmatterError('unexpected indentation', line.number)
      const text = stripComment(line.text)
      const pair = splitKey(text)
      if (!pair) throw new FrontmatterError(`expected \`key: value\`, found \`${text.slice(0, 40)}\``, line.number)
      this.at++
      this.entry(map, pair, indent, line.number)
    }
  }

  private entry(map: YamlMap, { key, rest }: { key: string; rest: string }, indent: number, lineNumber: number) {
    if (key in map) throw new FrontmatterError(`\`${key}\` appears twice`, lineNumber)
    if (rest === '') {
      // A nested block; a list may sit at the key's own indent
      this.skipBlank()
      const next = this.peek()
      const listHere = next && next.indent === indent && (next.text === '-' || next.text.startsWith('- '))
      map[key] = listHere ? this.block(indent) : this.block(indent + 1)
      return
    }
    map[key] = this.scalarOrFlow(rest, lineNumber, indent)
  }

  private scalarOrFlow(text: string, lineNumber: number, indent: number): YamlValue {
    if (text === '|' || text === '>' || /^[|>][-+]?$/.test(text)) return this.blockText(text, indent)
    if (text.startsWith('{') || text.startsWith('[')) {
      const flow = new FlowParser(text, lineNumber)
      const value = flow.value()
      flow.end()
      return value
    }
    return scalar(text, lineNumber)
  }

  /** `|` keeps newlines; `>` folds them into spaces. Strips the common indent. */
  private blockText(header: string, indent: number): string {
    const raw: Line[] = []
    while (this.at < this.lines.length) {
      const line = this.lines[this.at]!
      if (line.text !== '' && line.indent <= indent) break
      raw.push(line)
      this.at++
    }
    while (raw.length && raw[raw.length - 1]!.text === '') raw.pop()
    const common = Math.min(...raw.filter((l) => l.text !== '').map((l) => l.indent), Infinity)
    const texts = raw.map((l) => (l.text === '' ? '' : ' '.repeat(l.indent - (common === Infinity ? 0 : common)) + l.text))
    const joined = header.startsWith('>') ? texts.join('\n').replace(/([^\n])\n(?=[^\n])/g, '$1 ') : texts.join('\n')
    return header.endsWith('-') ? joined : joined + '\n'
  }
}

function scalar(text: string, lineNumber: number): YamlValue {
  if (text.startsWith('"') || text.startsWith("'")) {
    const flow = new FlowParser(text, lineNumber)
    const value = flow.value()
    flow.end()
    return value
  }
  if (text === 'true') return true
  if (text === 'false') return false
  if (text === 'null' || text === '~') return null
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text)
  return text
}

class FlowParser {
  private i = 0
  constructor(
    private readonly text: string,
    private readonly line: number,
  ) {}

  private fail(message: string): never {
    throw new FrontmatterError(message, this.line)
  }

  private space() {
    while (this.i < this.text.length && /\s/.test(this.text[this.i]!)) this.i++
  }

  end() {
    this.space()
    if (this.i < this.text.length) this.fail(`unexpected \`${this.text.slice(this.i, this.i + 20)}\``)
  }

  value(): YamlValue {
    this.space()
    const c = this.text[this.i]
    if (c === '{') return this.flowMap()
    if (c === '[') return this.flowList()
    if (c === '"') return this.doubleQuoted()
    if (c === "'") return this.singleQuoted()
    return this.plain()
  }

  private flowMap(): YamlMap {
    this.i++
    const map: YamlMap = {}
    this.space()
    if (this.text[this.i] === '}') return this.i++, map
    for (;;) {
      this.space()
      const key = this.text[this.i] === '"' ? this.doubleQuoted() : this.text[this.i] === "'" ? this.singleQuoted() : this.plain(':')
      if (typeof key !== 'string' && typeof key !== 'number') this.fail('a key must be text')
      this.space()
      if (this.text[this.i] !== ':') this.fail(`expected \`:\` after \`${key}\``)
      this.i++
      if (String(key) in map) this.fail(`\`${key}\` appears twice`)
      map[String(key)] = this.value()
      this.space()
      const c = this.text[this.i++]
      if (c === '}') return map
      if (c !== ',') this.fail('expected `,` or `}`')
    }
  }

  private flowList(): YamlValue[] {
    this.i++
    const items: YamlValue[] = []
    this.space()
    if (this.text[this.i] === ']') return this.i++, items
    for (;;) {
      items.push(this.value())
      this.space()
      const c = this.text[this.i++]
      if (c === ']') return items
      if (c !== ',') this.fail('expected `,` or `]`')
    }
  }

  private doubleQuoted(): string {
    let out = ''
    this.i++
    while (this.i < this.text.length) {
      const c = this.text[this.i++]!
      if (c === '"') return out
      if (c === '\\') {
        const e = this.text[this.i++]
        out += e === 'n' ? '\n' : e === 't' ? '\t' : (e ?? '')
      } else out += c
    }
    this.fail('a quote is never closed')
  }

  private singleQuoted(): string {
    let out = ''
    this.i++
    while (this.i < this.text.length) {
      const c = this.text[this.i++]!
      if (c === "'") {
        if (this.text[this.i] === "'") {
          out += "'"
          this.i++
        } else return out
      } else out += c
    }
    this.fail('a quote is never closed')
  }

  /** Plain text up to a flow delimiter (or `:` inside a map key). */
  private plain(stopAlso = ''): YamlValue {
    const start = this.i
    const inFlow = this.text[0] === '{' || this.text[0] === '['
    while (this.i < this.text.length) {
      const c = this.text[this.i]!
      if (inFlow && ',]}'.includes(c)) break
      if (stopAlso.includes(c)) break
      this.i++
    }
    const raw = this.text.slice(start, this.i).trim()
    if (!raw) this.fail('a value is missing')
    return scalar(raw, this.line)
  }
}
