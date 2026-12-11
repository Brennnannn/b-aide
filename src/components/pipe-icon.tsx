import { Bot, Stamp, Terminal } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { cleanIcon } from '../../shared/icon-svg'

/**
 * A pipe's icon (chunk 11, decided 2026-12-09): its `icon.svg`, cleaned and drawn inline in
 * `currentColor`, so it takes the pipe's colour. A pipe with none shows its kind's icon.
 */
export function PipeIcon({ icon, color, kind, className }: { icon: string | null | undefined; color?: string | null; kind?: 'agent' | 'mechanical' | 'sign-off'; className?: string }) {
  const svg = icon ? cleanIcon(icon) : ''
  const style = color ? { color } : undefined
  if (svg) return <span aria-hidden className={twMerge('inline-flex shrink-0 h-4 w-4 [&>svg]:h-full [&>svg]:w-full', className)} style={style} dangerouslySetInnerHTML={{ __html: svg }} />
  const Fallback = kind === 'mechanical' ? Terminal : kind === 'sign-off' ? Stamp : Bot
  return <Fallback aria-hidden className={twMerge('shrink-0 h-4 w-4', className)} style={style} />
}
