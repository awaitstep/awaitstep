import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { expect, it } from 'vitest'
import { readNow } from '../query-client'

it('does not let a first read that is still going stand for what changed since', async () => {
  const client = new QueryClient()
  const answers: ((value: string) => void)[] = []
  const observer = new QueryObserver(client, {
    queryKey: ['draft'],
    queryFn: () => new Promise<string>((resolve) => answers.push(resolve)),
  })
  const stop = observer.subscribe(() => {})
  const again = readNow(client, ['draft'])
  answers[0]!('before')
  await expect.poll(() => answers.length).toBe(2)
  answers[1]!('after')
  await again
  expect(client.getQueryData(['draft'])).toBe('after')
  stop()
})
