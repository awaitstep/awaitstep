import { describe, expect, it } from 'vitest'
import { toJsLiteral } from '../graph/generators/custom.js'

describe('toJsLiteral', () => {
  it.each(['Price is ${price}', '${HOME:-/root} ${', 'C:\\tmp\\${x} `y`\r\n'])(
    'writes text with a typed ${…} as that text: %j',
    (text) => {
      const written = toJsLiteral({ list: [text] })
      expect(new Function(`return ${written}`)()).toEqual({ list: [text] })
    },
  )
})
