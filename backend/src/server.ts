import { buildApp } from './application.js'
import { env } from './config/env.js'

// The live game needs a long-running process: it holds the MQTT subscription and the players' WebSockets.
const app = await buildApp()

try {
  await app.listen({ port: env.PORT, host: env.HOST })
} catch (err) {
  app.log.error(err)
  process.exit(1)
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close()
    process.exit(0)
  })
}
