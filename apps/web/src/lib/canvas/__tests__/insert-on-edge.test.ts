import { describe, expect, it } from 'vitest'
import { roomOnEdge } from '../insert-on-edge'

const node = (id: string, x: number, y: number) => ({ id, position: { x, y } })
const edge = (source: string, target: string) => ({ source, target })

describe('roomOnEdge', () => {
  it('moves everything after a short edge down, and nothing before or beside it', () => {
    const nodes = [node('a', 0, 0), node('b', 0, 160), node('c', 0, 320), node('side', 400, 160)]
    const edges = [edge('a', 'b'), edge('b', 'c'), edge('a', 'side')]
    const room = roomOnEdge(nodes, edges, edges[0]!)!
    expect(room.position).toEqual({ x: 0, y: 160 })
    expect(room.shift).toEqual({ ids: new Set(['b', 'c']), dx: 0, dy: 160 })
  })

  it('moves nothing when the edge is long enough', () => {
    const edges = [edge('a', 'b')]
    const room = roomOnEdge([node('a', 0, 0), node('b', 0, 600)], edges, edges[0]!)!
    expect(room.shift.ids.size).toBe(0)
  })

  it('moves nodes across for an edge that runs across', () => {
    const edges = [edge('a', 'b')]
    const room = roomOnEdge([node('a', 0, 0), node('b', 320, 0)], edges, edges[0]!)!
    expect(room.position).toEqual({ x: 320, y: 0 })
    expect(room.shift).toEqual({ ids: new Set(['b']), dx: 320, dy: 0 })
  })

  it('never moves the edge’s own source when the graph loops back to it', () => {
    const edges = [edge('a', 'b'), edge('b', 'a')]
    const room = roomOnEdge([node('a', 0, 0), node('b', 0, 160)], edges, edges[0]!)!
    expect(room.shift.ids).toEqual(new Set(['b']))
  })
})
