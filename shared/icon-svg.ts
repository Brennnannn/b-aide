/**
 * A pipe's `icon.svg` (decided 2026-12-09): a lucide icon, saved beside `pipe.md`. It's drawn
 * inline, so only plain shape elements and their geometry are kept: no scripts, styles, links or
 * event attributes, whatever the file holds. Strokes are `currentColor`, so it takes the pipe's
 * colour. No Node or DOM imports.
 */

const ELEMENTS = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon'])
const ATTRIBUTES = new Set(['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'points', 'viewbox', 'transform', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'xmlns'])

/** The icon cleaned for drawing inline, or `''` when it isn't an SVG made of shapes. */
export function cleanIcon(text: string): string {
  const source = text.replace(/<\?xml[^>]*>/g, '').replace(/<!--[\s\S]*?-->/g, '').trim()
  if (!source.startsWith('<svg')) return ''
  const out: string[] = []
  const tag = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g
  let at = 0
  let depth = 0
  for (let m = tag.exec(source); m; m = tag.exec(source)) {
    if (source.slice(at, m.index).trim()) return '' // text content: not an icon
    at = m.index + m[0].length
    const name = m[2]!.toLowerCase()
    if (!ELEMENTS.has(name)) return ''
    if (m[1]) {
      out.push(`</${name}>`)
      depth--
      continue
    }
    const attrs: string[] = []
    for (const a of m[3]!.matchAll(/([a-zA-Z][\w:-]*)\s*=\s*("[^"]*"|'[^']*')/g)) {
      const key = a[1]!.toLowerCase()
      const value = a[2]!.slice(1, -1)
      if (!ATTRIBUTES.has(key) || /url\(|javascript:|[<>]/i.test(value)) continue
      if (name === 'svg' && ['width', 'height', 'stroke', 'fill'].includes(key)) continue
      attrs.push(`${key === 'viewbox' ? 'viewBox' : key}="${value}"`)
    }
    if (name === 'svg') attrs.push('width="24"', 'height="24"', 'fill="none"', 'stroke="currentColor"')
    const selfClosing = Boolean(m[4])
    out.push(`<${name}${attrs.length ? ' ' + attrs.join(' ') : ''}${selfClosing ? ' /' : ''}>`)
    if (!selfClosing) depth++
  }
  if (source.slice(at).trim() || depth !== 0) return ''
  return out.join('')
}

/** lucide-static on the CDN, pinned to lucide-react's version (decided 2026-12-10). */
export const LUCIDE_CDN = 'https://unpkg.com/lucide-static@1.61.0'
