import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import TaskMaterials, { taskMaterialLinks } from './TaskMaterials'

describe('links dos materiais de uma tarefa', () => {
  it('mantém parâmetros e deduplica links na ordem da descrição', () => {
    expect(taskMaterialLinks('Aula: https://example.com/?a=1&b=2; de novo https://example.com/?a=1&b=2. Guia: (https://example.org/guia_(PDF)).'))
      .toEqual(['https://example.com/?a=1&b=2', 'https://example.org/guia_(PDF)'])
  })

  it('ignora endereços malformados, esquemas não web e links com credenciais', () => {
    expect(taskMaterialLinks('javascript:alert(1) mailto:x@example.org https://[ ftp://example.org https://x:y@example.org')).toEqual([])
  })

  it('só mostra a ação quando há material e abre os links em outra aba', () => {
    expect(renderToStaticMarkup(<TaskMaterials description="Sem material externo" />)).toBe('')
    const html = renderToStaticMarkup(<TaskMaterials description="Aula https://example.com/ e guia https://example.org/" />)
    expect(html).toContain('Abrir material 1')
    expect(html).toContain('Abrir material 2')
    expect(html).toContain('href="https://example.com/"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
  })
})
