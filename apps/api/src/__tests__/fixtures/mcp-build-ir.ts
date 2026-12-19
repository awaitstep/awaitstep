/** The smallest complete workflow, as the `ir` guide page shows it: what an agent copies. */
export const BUILD_IR = {
  irVersion: 3,
  metadata: {
    name: 'Order follow-up',
    description: 'Fetch an order and notify',
    version: 1,
    createdAt: '2026-11-20T00:00:00.000Z',
    updatedAt: '2026-11-20T00:00:00.000Z',
  },
  entryNodeId: 'fetch_order',
  nodes: [
    {
      id: 'fetch_order',
      type: 'step',
      name: 'fetch_order',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: {
        code: "export default async function fetch_order({ event }) {\n  const id = event.payload?.orderId\n  if (!id) throw new Error('orderId is required')\n  const response = await fetch(`https://api.example.com/orders/${id}`)\n  if (!response.ok) throw new Error(`Order API ${response.status}`)\n  return await response.json()\n}\n",
      },
    },
    {
      id: 'notify',
      type: 'http_request',
      name: 'Notify',
      position: { x: 0, y: 180 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { method: 'GET', url: 'https://api.example.com/notify?id={{fetch_order.id}}' },
    },
  ],
  edges: [{ id: 'e1', source: 'fetch_order', target: 'notify' }],
}
