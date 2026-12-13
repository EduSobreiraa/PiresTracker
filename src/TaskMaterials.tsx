import { ExternalLink } from 'lucide-react'

export function taskMaterialLinks(description: string): string[] {
  const links = new Set<string>()
  for (const match of description.matchAll(/https?:\/\/[^\s<>"'`]+/giu)) {
    let candidate = match[0].replace(/[.,;:!]+$/u, '')
    while (candidate.endsWith(')') && candidate.split(')').length > candidate.split('(').length) {
      candidate = candidate.slice(0, -1)
    }
    try {
      const url = new URL(candidate)
      if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) links.add(url.href)
    } catch {
      // Ignore malformed material links.
    }
  }
  return [...links]
}

export default function TaskMaterials({ description }: { description: string }) {
  const links = taskMaterialLinks(description)
  if (!links.length) return null

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {links.map((href, index) => (
        <a key={href} href={href} target="_blank" rel="noopener noreferrer"
          className="action min-h-10 text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
          title={new URL(href).hostname}>
          <ExternalLink size={14} aria-hidden />
          {links.length === 1 ? 'Abrir material' : `Abrir material ${index + 1}`}
          <span className="sr-only"> (abre em nova aba)</span>
        </a>
      ))}
    </div>
  )
}
