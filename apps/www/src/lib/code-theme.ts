/**
 * The colours code snippets are highlighted in, at build time: the site's ink on its code ground,
 * keywords in violet, names you call in the accent lime, text values in amber and keys in blue.
 * Shiki writes them as inline colours, so they are plain hex values, kept close to the theme's
 * tokens (`--color-ink`, `--color-muted`, `--color-accent`).
 */
const INK = '#ededed'
const MUTED = '#9a9a9a'
const KEYWORD = '#c7a8ff'
const CALL = '#e1ff41'
const VALUE = '#f7bd74'
const KEY = '#8fd3ff'

export const CODE_THEME = {
  name: 'awaitstep-www',
  type: 'dark' as const,
  // The snippet's frame paints the ground; the highlighted block stays see-through.
  colors: { 'editor.background': '#00000000', 'editor.foreground': INK },
  settings: [
    { settings: { foreground: INK } },
    {
      scope: ['comment', 'punctuation.definition.comment'],
      settings: { foreground: MUTED, fontStyle: 'italic' },
    },
    {
      scope: ['keyword', 'storage', 'storage.type', 'storage.modifier', 'keyword.operator.new'],
      settings: { foreground: KEYWORD },
    },
    {
      scope: [
        'entity.name.function',
        'support.function',
        'meta.function-call',
        'entity.name.command',
      ],
      settings: { foreground: CALL },
    },
    {
      scope: ['string', 'constant.numeric', 'constant.language', 'constant.other', 'markup.inline'],
      settings: { foreground: VALUE },
    },
    {
      scope: [
        'meta.object-literal.key',
        'variable.parameter',
        'variable.other.property',
        'variable.parameter.option',
        'constant.other.option',
      ],
      settings: { foreground: KEY },
    },
    { scope: ['punctuation', 'keyword.operator', 'meta.brace'], settings: { foreground: MUTED } },
  ],
}
