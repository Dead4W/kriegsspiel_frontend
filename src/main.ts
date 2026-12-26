import './assets/main.css'

import { createApp } from 'vue'
import { createHead } from '@unhead/vue/client'
import App from './App.vue'
import router from './router'
import i18n from './i18n'
import './window.ts'
import { installChunkReloadHandlers } from './chunkReload'

import * as Sentry from "@sentry/vue";

window.env = {
  ...(window.env || {}),
  ...Object.fromEntries(
    Object.entries((import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env || {})
      .map(([key, value]) => [key, typeof value === 'string' ? value : undefined])
  ),
}

installChunkReloadHandlers()

const app = createApp(App)

if (import.meta.env.VITE_SENTRY_DSN) {
  Sentry.init({
    app,
    dsn: import.meta.env.VITE_SENTRY_DSN,
    // Setting this option to true will send default PII data to Sentry.
    // For example, automatic IP address collection on events
    sendDefaultPii: true,
    integrations: [
      Sentry.browserTracingIntegration({ router })
    ],
    // HEAD responses keep the GET Content-Length, which Sentry treats as a downloaded payload.
    ignoreSpans: [
      { op: 'http.client', name: /^HEAD / },
    ],
    beforeSend(event) {
      const url = event.request?.url ?? ''
      // Ultraviolet-style proxies rewrite asset URLs and produce unloadable chunks.
      if (url.includes('/uv/service/')) return null
      return event
    },
    // Tracing
    tracesSampleRate: 1.0, // Capture 100% of the transactions
    // Set 'tracePropagationTargets' to control for which URLs distributed tracing should be enabled
    tracePropagationTargets: [import.meta.env.VITE_API_URL],
    // Logs
    enableLogs: true
  });
}

app.use(router)
app.use(createHead())
app.use(i18n)

app.mount('#app')
