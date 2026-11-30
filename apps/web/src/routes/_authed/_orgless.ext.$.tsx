import { createFileRoute } from '@tanstack/react-router'
import type { DashboardPage } from '../../components/navigation/dashboard-page'
import {
  AccountExtensionPage,
  accountExtensionPageHead,
} from '../../extensions/account-extension-page'

const page: DashboardPage = { kind: 'account-extension' }

// An extension's page of your account: /ext/{id}/{path}.
export const Route = createFileRoute('/_authed/_orgless/ext/$')({
  staticData: { dashboardPage: page },
  head: ({ params, matches }) => accountExtensionPageHead(params._splat, matches),
  component: AccountExtensionRoute,
})

function AccountExtensionRoute() {
  const { _splat } = Route.useParams()
  return <AccountExtensionPage splat={_splat} />
}
