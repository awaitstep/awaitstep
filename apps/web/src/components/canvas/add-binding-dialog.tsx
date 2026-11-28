import { useState } from 'react'
import type { ResourceDeclaration } from '@awaitstep/ir'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Select } from '../ui/select'
import type { ClientBindingType } from '@awaitstep/provider-cloudflare/codegen'
import { FormField } from '../ui/form-field'
import { bindingNameExample, bindingResourceField } from './binding-fields'

const BINDING_OPTIONS: Array<{ value: ClientBindingType; label: string }> = [
  { value: 'kv', label: 'KV namespace' },
  { value: 'd1', label: 'D1 database' },
  { value: 'r2', label: 'R2 bucket' },
  { value: 'queue', label: 'Queue' },
  { value: 'ai', label: 'Workers AI' },
  { value: 'vectorize', label: 'Vectorize index' },
  { value: 'analytics_engine', label: 'Analytics Engine' },
  { value: 'hyperdrive', label: 'Hyperdrive' },
  { value: 'browser', label: 'Browser Rendering' },
  { value: 'service', label: 'Service binding' },
]

function kindLabel(kind: ClientBindingType): string {
  return BINDING_OPTIONS.find((option) => option.value === kind)?.label ?? kind
}

const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

interface AddBindingDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  existingNames: readonly string[]
  /** The connection an id is mapped on; null when the workflow has none yet. */
  connectionName: string | null
  /** `mappedId` is the resource id to map on that connection, when one was given. */
  onAdd: (resource: ResourceDeclaration, mappedId?: string) => void
}

export function AddBindingDialog({
  open,
  onOpenChange,
  existingNames,
  connectionName,
  onAdd,
}: AddBindingDialogProps) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<ClientBindingType>('kv')
  const [resourceName, setResourceName] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const field = bindingResourceField(kind, connectionName !== null)
  const example = bindingNameExample(kind)

  function reset() {
    setName('')
    setKind('kv')
    setResourceName('')
    setNameError(null)
  }

  function handleOpenChange(next: boolean) {
    if (!next) reset()
    onOpenChange(next)
  }

  function handleNameChange(event: React.ChangeEvent<HTMLInputElement>) {
    setName(event.target.value)
    setNameError(null)
  }

  // A bucket name typed for R2 is not a KV namespace ID: start the field over.
  function handleKindChange(value: string) {
    setKind(value as ClientBindingType)
    setResourceName('')
  }

  function handleResourceChange(event: React.ChangeEvent<HTMLInputElement>) {
    setResourceName(event.target.value)
  }

  function handleAdd() {
    const bindingName = name.trim().toUpperCase()
    if (!NAME_PATTERN.test(bindingName)) {
      setNameError('Use letters, digits and underscores, starting with a letter or underscore.')
      return
    }
    if (existingNames.includes(bindingName)) {
      setNameError(`${bindingName} is already declared.`)
      return
    }
    const resource = resourceName.trim()
    const declared = field.target === 'declaration' && resource
    const mapped = field.target === 'mapping' && resource ? resource : undefined
    onAdd(
      {
        name: bindingName,
        kind,
        provider: 'cloudflare',
        ...(declared && { resourceName: resource }),
      },
      mapped,
    )
    handleOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Add Cloudflare binding</DialogTitle>
          <DialogDescription>Name the resource your step code uses.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <FormField label="Type" id="binding-kind">
            <Select value={kind} onValueChange={handleKindChange} options={BINDING_OPTIONS} />
          </FormField>

          <FormField
            label="Binding name"
            id="binding-name"
            error={nameError}
            hint={
              <span>
                The name your step code uses, e.g. <code>{example.call}</code>.
              </span>
            }
          >
            <Input
              value={name}
              onChange={handleNameChange}
              placeholder={example.name}
              autoComplete="off"
              spellCheck={false}
            />
          </FormField>

          {field.target === 'declaration' && (
            <FormField label={field.label} id="binding-resource" optional>
              <Input
                value={resourceName}
                onChange={handleResourceChange}
                placeholder="Defaults to the binding name"
                autoComplete="off"
                spellCheck={false}
              />
            </FormField>
          )}

          {field.target === 'mapping' && (
            <FormField
              label={`${field.label} on ${connectionName}`}
              id="binding-resource"
              hint="Optional. Each account can set its own when it deploys."
            >
              <Input
                value={resourceName}
                onChange={handleResourceChange}
                placeholder="Paste the Cloudflare ID"
                autoComplete="off"
                spellCheck={false}
              />
            </FormField>
          )}

          {field.target === 'mapping-later' && (
            <p className="text-xs text-muted-foreground">
              Pick the {kindLabel(kind)} when you deploy.
            </p>
          )}
        </div>

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
          <Button onClick={handleAdd}>Add binding</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
