import { Banner } from '../../components/ui/banner'
import { useInstanceSession } from '../rules'

/** Above the audit log, while an instance owner has recording off. */
export function AuditRecordingOff() {
  const off = useInstanceSession()?.rules.auditLog === false
  if (!off) return null
  return <Banner tone="info">An instance owner turned recording off. Past events stay here.</Banner>
}
