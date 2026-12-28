import type { ApiKey } from '../../../types/dashboard/api-keys'
import { Badge } from '../../ui/badge'

/** The places a key reaches: "Organization", or its live project/workspace chips with a +N overflow. */
export function KeyReaches({ apiKey }: { apiKey: ApiKey }) {
  if (apiKey.level === 'organization') {
    return <span className="text-xs text-muted-foreground">Organization</span>
  }
  const { count, first } = apiKey.reaches
  const hidden = count - first.length
  if (count === 0) return <span className="text-2xs text-muted-foreground">—</span>
  return (
    <span className="flex flex-wrap gap-1.5">
      {first.map((place) => (
        <Badge key={place} className="font-normal">
          {place}
        </Badge>
      ))}
      {hidden > 0 && <Badge className="font-normal text-muted-foreground">+{hidden}</Badge>}
    </span>
  )
}
