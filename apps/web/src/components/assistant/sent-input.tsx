/** What a run or a test is sent, for the person to read before they press. */
export function SentInput({ input, open = false }: { input: string; open?: boolean }) {
  return (
    <details open={open} className="text-xs">
      <summary className="w-fit cursor-pointer rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        Input
      </summary>
      <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2.5 font-mono [overflow-wrap:anywhere]">
        {input}
      </pre>
    </details>
  )
}
