import type { Ctx, Output } from './ctx'

export default async function (ctx: Ctx): Promise<Output> {
  const action = ctx.config.action as string
  const city = ctx.config.city as string
  const apiKey = ctx.env.WEATHER_API_KEY

  // Days shows only for Forecast, so it is read only there.
  const query =
    action === 'Forecast'
      ? `forecast?city=${encodeURIComponent(city)}&days=${Number(ctx.config.days ?? 3)}`
      : `current?city=${encodeURIComponent(city)}`

  const response = await fetch(`https://api.example.com/${query}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  })
  const data = (await response.json()) as { temperature?: number; message?: string }
  if (!response.ok) {
    throw new Error(`Weather API ${response.status}: ${data.message ?? 'request failed'}`)
  }
  return { temperature: data.temperature ?? null, data }
}
