import { findingNodeName, type LocalFinding } from '@awaitstep/ir'
import { CheckCard, CheckIssueRow } from '../canvas/check-card'

interface LocalProblemsCardProps {
  findings: LocalFinding[]
  /** Set while the files no longer make a workflow: the card says so and can't be closed. */
  brokenFile: string | null
  onClose: () => void
  /** Goes to the node a finding names; findings about no node can't be opened. */
  onOpenNode: (nodeId: string) => void
}

/** "2 to fix, 1 warning", as the dashboard's own check card counts. */
export function problemsSummary(findings: readonly LocalFinding[]): string {
  const warnings = findings.filter((finding) => finding.warning).length
  const errors = findings.length - warnings
  return [
    errors > 0 && `${errors} to fix`,
    warnings > 0 && `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`,
  ]
    .filter(Boolean)
    .join(', ')
}

/** What is wrong in the workflow's files, errors first, each with its file. */
export function LocalProblemsCard({
  findings,
  brokenFile,
  onClose,
  onOpenNode,
}: LocalProblemsCardProps) {
  const ordered = [...findings].sort((a, b) => Number(!!a.warning) - Number(!!b.warning))
  const broken = brokenFile !== null
  return (
    <CheckCard
      title={broken ? `Couldn’t read ${brokenFile}` : 'Problems in your files'}
      summary={
        broken
          ? 'This is the last version that worked. Fix the file to make changes again.'
          : problemsSummary(findings)
      }
      onClose={broken ? undefined : onClose}
      className="w-[min(420px,calc(100vw-2rem))]"
    >
      {ordered.map((finding, index) => (
        <ProblemRow key={index} finding={finding} onOpenNode={onOpenNode} />
      ))}
    </CheckCard>
  )
}

function ProblemRow({
  finding,
  onOpenNode,
}: {
  finding: LocalFinding
  onOpenNode: (nodeId: string) => void
}) {
  const { nodeId } = finding
  const name = findingNodeName(finding)
  function handleOpen() {
    if (nodeId) onOpenNode(nodeId)
  }
  return (
    <CheckIssueRow
      severity={finding.warning ? 'warning' : 'error'}
      nodeName={finding.file ?? null}
      message={name ? `${name}: ${finding.message}` : finding.message}
      onOpen={nodeId ? handleOpen : undefined}
    />
  )
}
