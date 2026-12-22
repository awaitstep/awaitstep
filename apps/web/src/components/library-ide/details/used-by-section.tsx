import { Braces, Code, Workflow } from 'lucide-react'
import { useLibraryUsages } from '../../../data/dashboard/library'
import type {
  ApiLibraryConsumerItem,
  ApiLibraryConsumerWorkflow,
  ApiLibraryTreeItem,
} from '../../../lib/library-api'
import { DetailsEmpty, DetailsRow, DetailsSection } from './details-section'

type Consumer = ApiLibraryConsumerWorkflow | ApiLibraryConsumerItem

function consumerNote(consumer: Consumer): string {
  if (consumer.kind === 'item') return consumer.itemKind === 'module' ? 'Module' : 'Custom node'
  return consumer.runs ? `Runs v${consumer.runs}` : 'Not deployed'
}

function ConsumerIcon({ consumer }: { consumer: Consumer }) {
  if (consumer.kind !== 'item') return <Workflow aria-hidden="true" />
  return consumer.itemKind === 'module' ? (
    <Braces aria-hidden="true" />
  ) : (
    <Code aria-hidden="true" />
  )
}

/** The modules the item imports, who uses it, and the version each workflow's live deployment runs. */
export function UsedBySection({ item }: { item: ApiLibraryTreeItem }) {
  const usages = useLibraryUsages(item.id)
  const data = usages.data
  const visible = data?.usedBy.visible ?? []
  const hidden = data?.usedBy.hiddenCount ?? 0
  const used = visible.length > 0 || hidden > 0

  let body
  if (usages.isError) {
    body = (
      <p role="alert" className="text-xs text-status-error">
        Couldn’t load who uses it.
      </p>
    )
  } else if (!data) body = <DetailsEmpty>Loading…</DetailsEmpty>
  else if (!used) body = <DetailsEmpty>Nothing uses it yet.</DetailsEmpty>
  else {
    body = (
      <ul className="flex flex-col">
        {visible.map((consumer) => (
          <DetailsRow
            key={`${consumer.kind}:${consumer.id}`}
            icon={<ConsumerIcon consumer={consumer} />}
            note={consumerNote(consumer)}
          >
            {consumer.name}
          </DetailsRow>
        ))}
        {hidden > 0 && (
          <li className="pt-1 text-2xs text-muted-foreground">{hidden} more you can’t open</li>
        )}
      </ul>
    )
  }

  return (
    <>
      {data && data.uses.length > 0 && (
        <DetailsSection title="Uses">
          <ul className="flex flex-col">
            {data.uses.map((module) => (
              <DetailsRow
                key={module.id}
                icon={<Braces aria-hidden="true" />}
                note={module.owner.name}
              >
                {module.slug}
              </DetailsRow>
            ))}
          </ul>
        </DetailsSection>
      )}
      <DetailsSection
        title="Used by"
        note={used ? 'Workflows get a new version on their next deploy.' : undefined}
      >
        {body}
      </DetailsSection>
    </>
  )
}
