import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { CodeInput } from './code-input'
import { FormField } from './form-field'

// The authenticator app's six-digit code.
function Demo({ initial = '', error }: { initial?: string; error?: string }) {
  const [code, setCode] = useState(initial)
  return (
    <FormField label="Code from the app" error={error}>
      <CodeInput value={code} onChange={setCode} />
    </FormField>
  )
}

const meta = {
  title: 'UI/CodeInput',
  component: Demo,
} satisfies Meta<typeof Demo>

export default meta
type Story = StoryObj<typeof meta>

export const Empty: Story = {}
export const PartlyTyped: Story = { args: { initial: '492' } }
export const Refused: Story = { args: { initial: '492713', error: 'That code isn’t right' } }
