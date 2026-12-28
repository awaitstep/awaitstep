---
title: Custom routes
---

# Custom routes

A workflow has no public URL by default. It deploys with `workers.dev` and preview URLs off, and AwaitStep starts its runs through Cloudflare's API. A route or a custom domain lets you serve a workflow from your own domain, such as `api.example.com/process-order/*`. A function is different: it is called at its own URL, so it keeps `workers.dev` on by default.

Routes and domains are deploy settings for one account. They are set on the workflow's [Deploy page](../deploying/deploy.md#settings).

## Prerequisites

- A domain (zone) added to the same Cloudflare account used by your AwaitStep connection.
- For a route, a DNS record for the hostname used in the pattern (see [DNS setup](#dns-setup) below). A custom domain needs no hand-made record.

## Configuring a route

1. Open the workflow's **Deploy** page.
2. In the **Settings** card, find the **Routing** group and its **Route patterns** field.
3. Add a route. Enter the **pattern** to match, such as `api.example.com/process-order/*`, and the **zone name**, the root domain registered in Cloudflare, such as `example.com`. You can add more than one route.
4. Deploy.

AwaitStep adds the routes to the generated `wrangler.json` using the [zone name route](https://developers.cloudflare.com/workers/configuration/routing/routes/) format:

```json
{
  "routes": [
    {
      "pattern": "api.example.com/process-order/*",
      "zone_name": "example.com"
    }
  ]
}
```

After the deploy, requests that match the pattern reach your workflow's worker. A route and `workers.dev` are independent: `workers.dev` stays on if you turned it on.

## Custom domains

The same **Routing** group has a **Custom domains** field. Enter a hostname such as `api.example.com`. DNS and SSL are handled for you, and AwaitStep writes it to `wrangler.json` as a route with `custom_domain: true`.

## What a route or domain exposes

A request to a route, a custom domain or `workers.dev` is public. It reaches the workflow's `handlers/fetch.ts`. The runs it starts appear in the Runs tab, marked **Outside AwaitStep**. See [Triggering workflows](./triggering.md#http-trigger-worker-url) and [Trigger node and handlers](./handlers.md).

## DNS setup

A route needs a DNS record for the hostname in its pattern. Without one, browsers get a `DNS_PROBE_FINISHED_NXDOMAIN` error even though the worker is deployed.

For a hostname that does not point to an origin server (the worker is the origin), create a proxied AAAA record with the placeholder address `100::`:

| Type | Name              | Content | Proxy status |
| ---- | ----------------- | ------- | ------------ |
| AAAA | `api.example.com` | `100::` | Proxied      |

To create it in the Cloudflare dashboard:

1. Go to your domain in the Cloudflare dashboard.
2. Open **DNS**, then **Records**.
3. Choose **Add Record**.
4. Set the type to **AAAA**, the name to the hostname (for example `api`) and the content to `100::`, and turn on the proxy (orange cloud).

:::tip
`100::` is the IPv6 discard prefix ([RFC 6666](https://datatracker.ietf.org/doc/html/rfc6666)). The record must be proxied. A DNS-only record pointing to `100::` does not work.
:::

## Route patterns

Route patterns follow Cloudflare's rules. A trailing wildcard `*` matches the rest of the path:

| Pattern                    | Matches                                     |
| -------------------------- | ------------------------------------------- |
| `api.example.com/*`        | All paths on `api.example.com`              |
| `example.com/workflows/*`  | Paths under `/workflows/` on `example.com`  |
| `api.example.com/orders/*` | Paths under `/orders/` on `api.example.com` |

AwaitStep accepts any pattern that is not empty and leaves matching to Cloudflare.

## Using the API

Set routes with the deploy settings of an account. The key needs `workflows:deploy`:

```bash
curl -X PUT http://localhost:8080/api/workflows/wf_abc123/deploy-config/conn_xyz789 \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{
    "config": {
      "routes": [
        { "pattern": "api.example.com/process-order/*", "zoneName": "example.com" }
      ]
    }
  }'
```

The request is merged over the stored settings. The routes take effect on the next deploy.

## Removing a route

Remove the route in **Route patterns** on the Deploy page and deploy again. The workflow then follows its **workers.dev subdomain** setting, which is off by default for a workflow, so it has no public URL.

## Troubleshooting

| Problem                        | Cause                                                             | Fix                                            |
| ------------------------------ | ----------------------------------------------------------------- | ---------------------------------------------- |
| `DNS_PROBE_FINISHED_NXDOMAIN`  | No DNS record for the hostname                                    | Add a proxied AAAA record pointing to `100::`  |
| Route not working after deploy | DNS record exists but is not proxied                              | Turn on the proxy (orange cloud) on the record |
| 522 error                      | DNS record is proxied but points to a real IP that is unreachable | Change the record to AAAA `100::`              |
