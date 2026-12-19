import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router'

/**
 * A deliberately small markdown renderer for assistant answers: paragraphs, bullet and numbered lists,
 * **bold** and in-app links. It never renders HTML, and links outside the app are shown as plain text.
 */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g
  let last = 0; let m: RegExpExecArray | null; let n = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    if (m[1] !== undefined) out.push(<strong key={`${key}-${n++}`} className="font-semibold text-ink">{inline(m[1], `${key}-b${n}`)}</strong>)
    else {
      const url = m[3]!
      out.push(url.startsWith('/') && !url.startsWith('//')
        ? <Link key={`${key}-${n++}`} to={url} className="font-medium text-signal underline decoration-signal/30 underline-offset-2 hover:decoration-signal">{m[2]}</Link>
        : <Fragment key={`${key}-${n++}`}>{m[2]}</Fragment>)
    }
    last = re.lastIndex
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  const lines = text.replace(/\r/g, '').split('\n')
  let i = 0; let k = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (!line.trim()) { i++; continue }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line)
      const items: string[] = []
      while (i < lines.length && (ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*]\s+/).test(lines[i]!)) {
        let item = lines[i]!.replace(/^\s*([-*]|\d+[.)])\s+/, '')
        i++
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]!) && !/^\s*([-*]|\d+[.)])\s+/.test(lines[i]!)) { item += `\n${lines[i]!.trim()}`; i++ }
        items.push(item)
      }
      const Tag = ordered ? 'ol' : 'ul'
      blocks.push(<Tag key={k++} className={ordered ? 'ml-5 list-decimal space-y-1.5' : 'ml-4 list-disc space-y-1.5 marker:text-mist'}>
        {items.map((it, j) => <li key={j} className="pl-1">{it.split('\n').map((l, x) => <Fragment key={x}>{x > 0 && <br />}{inline(l, `${k}-${j}-${x}`)}</Fragment>)}</li>)}
      </Tag>)
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i]!.trim() && !/^\s*([-*]|\d+[.)])\s+/.test(lines[i]!)) { para.push(lines[i]!); i++ }
    blocks.push(<p key={k++}>{para.map((l, x) => <Fragment key={x}>{x > 0 && <br />}{inline(l, `${k}-p${x}`)}</Fragment>)}</p>)
  }
  return <div className="space-y-3 text-[14px] leading-relaxed text-ink">{blocks}</div>
}
