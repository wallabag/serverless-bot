import { createHmac, timingSafeEqual } from 'node:crypto'
import { WeblateHandler } from './classes/WeblateHandler.js'

const weblate = new WeblateHandler(process.env.GITHUB_TOKEN)

export async function handler(event) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET

  if (!secret) {
    console.error('Rejecting Weblate webhook: GitHub webhook secret is not configured')

    return {
      statusCode: 500,
      body: 'GitHub webhook secret is not configured',
    }
  }

  const signature = Object.entries(event.headers ?? {}).find(
    ([name]) => name.toLowerCase() === 'x-hub-signature-256'
  )?.[1]

  if (typeof event.body !== 'string' || !/^sha256=[a-f0-9]{64}$/.test(signature ?? '')) {
    console.warn('Rejecting Weblate webhook: missing or malformed signature')

    return {
      statusCode: 401,
      body: 'Invalid webhook signature',
    }
  }

  const digest = createHmac('sha256', secret).update(event.body).digest()

  if (!timingSafeEqual(digest, Buffer.from(signature.slice(7), 'hex'))) {
    console.warn('Rejecting Weblate webhook: signature mismatch')

    return {
      statusCode: 401,
      body: 'Invalid webhook signature',
    }
  }

  return weblate.handle(JSON.parse(event.body))
}
