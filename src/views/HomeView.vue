<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useHead } from '@unhead/vue'
import axios from 'axios'
import api from '@/api/client'
import HomeGarland from '@/components/home/HomeGarland.vue'
import HomeSnow from '@/components/home/HomeSnow.vue'
import { isNewYearSeason } from '@/components/home/newYearSeason'

const route = useRoute()
const router = useRouter()
const { t, locale } = useI18n()

const user = ref<{ id: number; name: string } | null>(null)
const showAuth = ref(false)
const showServerError = ref(false)
const nickname = ref('')
const loading = ref(false)
const isCreatingBot = ref(false)
const botError = ref('')
const workersCapacity = ref<{ available: boolean; free: number; total: number } | null>(null)
const workersAvailable = computed(() => workersCapacity.value?.available ?? null)
const workersFree = computed(() => workersCapacity.value?.free ?? null)
const error = ref('')
const WORKERS_POLL_MS = 5000
let workersPoll: ReturnType<typeof setInterval> | null = null

const COOKIE_CONSENT_KEY = 'cookie_consent_v1'
const hasAcceptedCookies = ref(false)

const showCookieBanner = computed(() => !hasAcceptedCookies.value)
const updates = ref<{ date: string; items: string[] }[]>([])
const updatesLoading = ref(false)
const DISCORD_INVITE_URL = import.meta.env.VITE_DISCORD_INVITE_URL
const DISCORD_WIDGET_BANNER_URL = import.meta.env.VITE_DISCORD_WIDGET_BANNER_URL
const isDev = import.meta.env.DEV

/** The static background stays where the video is unwanted or hidden behind the card. */
const BATTLE_VIDEO_MEDIA = '(min-width: 1024px) and (prefers-reduced-motion: no-preference)'
const showBattleVideo = window.matchMedia(BATTLE_VIDEO_MEDIA).matches
  && !(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
const isBattleVideoPlaying = ref(false)

const home = ref<HTMLElement | null>(null)
const isNewYear = isNewYearSeason()
const showSnow = isNewYear && !window.matchMedia('(prefers-reduced-motion: reduce)').matches

function parseUpdatesMarkdown(text: string): { date: string; items: string[] }[] {
  const result: { date: string; items: string[] }[] = []
  const lines = text.split('\n')
  let current: { date: string; items: string[] } | null = null

  for (const line of lines) {
    const dateMatch = line.match(/^\[(\d{4}-\d{2}-\d{2})\]/)
    if (dateMatch?.[1]) {
      if (current) result.push(current)
      current = { date: dateMatch[1], items: [] }
      continue
    }
    const itemMatch = line.match(/^-\s*(.+)$/)
    if (itemMatch?.[1] && current) {
      current.items.push(itemMatch[1].trim())
    }
  }
  if (current) result.push(current)
  return result
}

async function fetchUpdates() {
  updatesLoading.value = true
  try {
    const res = await fetch('/UPDATES.md')
    const text = await res.text()
    updates.value = parseUpdatesMarkdown(text)
  } catch {
    updates.value = []
  } finally {
    updatesLoading.value = false
  }
}

function signInWithGoogle() {
  const redirect = route.query.redirect_url
  const url = new URL(import.meta.env.VITE_GOOGLE_SIGNIN_URL)
  if (redirect) url.searchParams.set('redirect_url', redirect as string)
  window.location.href = url.toString()
}

useHead(() => ({
  title: t('seo.title'),
  htmlAttrs: {
    lang: locale.value
  },
  meta: [
    {
      name: 'description',
      content: t('seo.description')
    },
    {
      property: 'og:title',
      content: t('seo.ogTitle')
    },
    {
      property: 'og:description',
      content: t('seo.ogDescription')
    },
    {
      property: 'og:locale',
      content: locale.value === 'ru' ? 'ru_RU' : 'en_US'
    },
    { name: 'twitter:title', content: t('seo.ogTitle') },
    { name: 'twitter:description', content: t('seo.ogDescription') }
  ],
  script: [
    {
      type: 'application/ld+json',
      innerHTML: JSON.stringify({
        "@context": "https://schema.org",
        "@type": "VideoGame",
        "name": "KRIEGSSPIEL online",
        "description": t('seo.description'),
        "genre": ["Strategy", "War"],
        "playMode": "MultiPlayer",
        "applicationCategory": "BrowserGame",
        "operatingSystem": "Web"
      })
    }
  ],
}))

const redirect = route.query.redirect_url as string | undefined
if (redirect) {
  router.replace(redirect);
}

function decodeQueryError(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '))
  } catch {
    return value
  }
}

async function applyAuthErrorFromQuery() {
  const rawError = route.query.error
  const queryError = Array.isArray(rawError) ? rawError[0] : rawError
  if (!queryError || typeof queryError !== 'string') return

  error.value = decodeQueryError(queryError)

  const { error: _error, ...queryWithoutError } = route.query
  await router.replace({
    name: route.name!,
    params: route.params,
    query: queryWithoutError
  })
}

function createRoom() {
  router.push({
    name: 'create-room',
    params: { locale: route.params.locale }
  })
}

function setWorkersUnavailable() {
  workersCapacity.value = {
    available: false,
    free: 0,
    total: workersCapacity.value?.total ?? 0,
  }
}

async function fetchWorkersAvailable() {
  if (!user.value) {
    workersCapacity.value = null
    return
  }

  try {
    const { data } = await api.get('/worker/available')
    const free = Number(data?.free)
    const total = Number(data?.total)
    const available = typeof data?.available === 'boolean'
      ? data.available
      : Number.isFinite(free) && free > 0

    workersCapacity.value = {
      available,
      free: Number.isFinite(free) ? Math.max(0, Math.floor(free)) : 0,
      total: Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0,
    }
  } catch {
    workersCapacity.value = null
  }
}

function startWorkersPoll() {
  if (!isDev) return
  void fetchWorkersAvailable()
  if (workersPoll) return
  workersPoll = setInterval(() => {
    void fetchWorkersAvailable()
  }, WORKERS_POLL_MS)
}

function stopWorkersPoll() {
  if (!workersPoll) return
  clearInterval(workersPoll)
  workersPoll = null
}

async function playWithBot() {
  if (!isDev || !user.value || isCreatingBot.value || workersAvailable.value === false) return

  isCreatingBot.value = true
  botError.value = ''

  try {
    const { data } = await api.put('/room/bot', {
      name: t('botRoom.name'),
      briefing: t('botRoom.briefing'),
    })

    localStorage.setItem(`room_key_${data.uuid}`, data.blue_key)

    await router.push({
      name: 'room',
      params: { locale: route.params.locale, uuid: data.uuid },
    })
  } catch (err) {
    console.error('CREATE BOT ROOM ERROR:', err)
    if (axios.isAxiosError(err) && err.response?.status === 503) {
      setWorkersUnavailable()
      botError.value = t('botRoom.unavailable')
    } else {
      botError.value = t('botRoom.error')
    }
  } finally {
    isCreatingBot.value = false
  }
}

function setLang(lang: 'ru' | 'en') {
  localStorage.setItem('i18n_locale', lang)
  router.push({
    name: route.name!,
    params: {
      ...route.params,
      locale: lang
    },
    query: route.query
  })
  locale.value = lang
  // location.reload()
}

// проверка токена
async function checkAuth() {
  try {
    const { data } = await api.get('/user/auth')
    user.value = data
    showAuth.value = false
    showServerError.value = false
    startWorkersPoll()
  } catch (err: unknown) {
    if (axios.isAxiosError(err) && err.response?.status === 401) {
      showAuth.value = true
      showServerError.value = false
      stopWorkersPoll()
      workersCapacity.value = null
      return
    }

    showAuth.value = false
    showServerError.value = true
  }
}

// регистрация
async function register() {
  if (!nickname.value.trim()) return

  loading.value = true
  error.value = ''

  try {
    const { data } = await api.post('/user/register', {
      name: nickname.value,
    })

    localStorage.setItem('token', data.token)
    user.value = {
      id: data.user_id,
      name: nickname.value,
    }
    showAuth.value = false
    startWorkersPoll()
  } catch (err: unknown) {
    if (axios.isAxiosError(err)) {
      const responseData = err.response?.data as {
        message?: string
        errors?: Record<string, string[]>
      } | undefined

      const fieldError = responseData?.errors?.name?.[0]
      error.value = fieldError || responseData?.message || 'authModal.registrationFailed'
    } else {
      error.value = 'authModal.registrationFailed'
    }
  } finally {
    loading.value = false
  }

  if (!error.value) {
    const redirect = route.query.redirect_url as string | undefined
    if (redirect) {
      router.replace(redirect);
    }
  }
}

onMounted(checkAuth)
onMounted(applyAuthErrorFromQuery)
onMounted(fetchUpdates)
onUnmounted(stopWorkersPoll)

onMounted(() => {
  try {
    hasAcceptedCookies.value = localStorage.getItem(COOKIE_CONSENT_KEY) === 'accepted'
  } catch {
    hasAcceptedCookies.value = false
  }
})

function acceptCookies() {
  localStorage.setItem(COOKIE_CONSENT_KEY, 'accepted')
  hasAcceptedCookies.value = true
}
</script>

<template>
  <section ref="home" class="home">
    <div
      v-if="showBattleVideo"
      class="battle-bg"
      :class="{ 'is-playing': isBattleVideoPlaying }"
      aria-hidden="true"
    >
      <video
        src="/assets/video/menu_battle.mp4"
        autoplay
        loop
        muted
        playsinline
        disablepictureinpicture
        tabindex="-1"
        @playing="isBattleVideoPlaying = true"
      />
    </div>

    <!-- основной экран -->
    <div class="card" data-snow="card">
      <HomeGarland v-if="isNewYear" />
      <h1 data-snow="text">{{ t('title') }}</h1>
      <p class="subtitle">
        <span>
          {{ t('subtitle') }}
        </span>
        <br>
        <br>
        <span v-if="user">
          {{ t('welcome') }}, {{ user.name }}
        </span>
      </p>

      <!-- переключатель языка -->
      <div class="lang">
        <button
          data-snow="button"
          :class="{ active: route.params.locale === 'ru' }"
          @click="setLang('ru')"
        >
          RU
        </button>
        <button
          data-snow="button"
          :class="{ active: route.params.locale === 'en' }"
          @click="setLang('en')"
        >
          EN
        </button>
      </div>

      <div class="actions">
        <div
          v-if="isDev"
          class="bot-action"
          :class="{
            'is-unavailable': workersAvailable === false,
            'is-available': workersAvailable === true,
          }"
        >
          <p v-if="workersAvailable === false" class="bot-status" role="status">
            <span class="bot-status__dot" aria-hidden="true"></span>
            <span>{{ t('botRoom.unavailable') }}</span>
          </p>
          <p v-else-if="workersFree" class="bot-status" role="status">
            <span class="bot-status__dot" aria-hidden="true"></span>
            <span>{{ t('botRoom.available', workersFree) }}</span>
          </p>
          <button
            class="bot"
            data-snow="button"
            @click="playWithBot"
            :disabled="!user || isCreatingBot || workersAvailable === false"
            :title="workersAvailable === false ? t('botRoom.unavailable') : undefined"
          >
            {{ isCreatingBot ? t('botRoom.creating') : t('playWithBotBtn') }}
          </button>
        </div>

        <button
          class="primary"
          data-snow="button"
          @click="createRoom"
          :disabled="!user || isCreatingBot"
        >
          {{ t('createRoomBtn') }}
        </button>

        <router-link
          class="wiki-cta"
          data-snow="button"
          :to="{ name: 'wiki', params: { locale: route.params.locale } }"
        >
          {{ t('wiki') }}
        </router-link>
      </div>

      <p v-if="isDev && botError && workersAvailable !== false" class="bot-error">{{ botError }}</p>

      <div class="discord-widget-wrap">
        <a
          class="discord-compact"
          :href="DISCORD_INVITE_URL"
          target="_blank"
          rel="noopener noreferrer"
        >
          <img
            class="discord-banner"
            :src="DISCORD_WIDGET_BANNER_URL"
            alt="Join our Discord server"
          />
        </a>
      </div>

      <div class="updates-block">
        <div class="updates-list">
          <div v-if="updatesLoading" class="updates-loading">{{ t('loading') }}</div>
          <template v-else>
            <div v-for="group in updates" :key="group.date" class="updates-group">
            <div class="updates-date">{{ group.date }}</div>
            <ul class="updates-items">
              <li v-for="(item, i) in group.items" :key="i">{{ item }}</li>
            </ul>
          </div>
          </template>
        </div>
      </div>

      <div class="about-link">
        <template v-if="user">
          <router-link :to="{ name: 'profile', params: { locale: route.params.locale } }">
            {{ t('profile') }}
          </router-link>
          <span class="about-link__sep">•</span>
        </template>
        <router-link :to="{ name: 'about', params: { locale: route.params.locale } }">
          {{ t('about') }}
        </router-link>
      </div>
    </div>

    <HomeSnow v-if="showSnow" :root="home" />

    <!-- модалка авторизации (только после принятия cookies) -->
    <div v-if="showAuth && hasAcceptedCookies" class="modal">
      <div class="modal-card">
        <h2>{{ t('authModal.enterName') }}</h2>

        <button
          class="google-btn"
          @click="signInWithGoogle"
        >
          <svg class="google-icon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
          </svg>
          {{ t('authModal.signInWithGoogle') }}
        </button>

        <div class="auth-divider">
          <span>{{ t('authModal.or') }}</span>
        </div>

        <input
          v-model="nickname"
          type="text"
          :placeholder="t('authModal.nickname')"
          @keyup.enter="register"
        />

        <p v-if="error" class="error">
          {{ t(error) }}
        </p>

        <button
          class="primary"
          @click="register"
          :disabled="loading"
        >
          {{ loading ? '...' : t('continue') }}
        </button>
      </div>
    </div>

    <div v-if="showServerError" class="modal">
      <div class="modal-card">
        <h2>{{ t('authModal.serverErrorTitle') }}</h2>
        <p class="error">
          {{ t('authModal.serverErrorReload') }}
        </p>
      </div>
    </div>

    <!-- required action: accept cookies to use site -->
    <div v-if="showCookieBanner" class="modal cookie-required-modal" role="dialog" aria-live="polite">
      <div class="modal-card cookie-required-card">
        <h2>{{ t('cookieBanner.requiredTitle') }}</h2>
        <p class="cookie-required__text">
          {{ t('cookieBanner.text') }}
          <span class="cookie-required__links">
            <router-link
              class="cookie-required__link"
              :to="{ name: 'cookies', params: { locale: route.params.locale } }"
            >
              {{ t('cookieBanner.cookiesLink') }}
            </router-link>
            <span class="cookie-required__sep">•</span>
            <router-link
              class="cookie-required__link"
              :to="{ name: 'privacy', params: { locale: route.params.locale } }"
            >
              {{ t('cookieBanner.privacyLink') }}
            </router-link>
          </span>
        </p>

        <button
          class="primary cookie-required__btn"
          @click="acceptCookies"
        >
          {{ t('cookieBanner.accept') }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.home {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;

  background:
    linear-gradient(
      rgba(2, 6, 23, 0.75),
      rgba(2, 6, 23, 0.9)
    ),
    url('/assets/bg.jpg');

  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
}

.battle-bg {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  opacity: 0;
  transition: opacity 1.2s ease;
}

.battle-bg.is-playing {
  opacity: 1;
}

.battle-bg video {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.battle-bg::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(rgba(2, 6, 23, 0.68), rgba(2, 6, 23, 0.8));
}

/* переключатель языка */
.lang {
  display: flex;
  justify-content: center;
  gap: 0.5rem;
  margin-bottom: 1.5rem;
}

.lang button {
  min-width: 200px;
}

.lang button.active {
  border-color: var(--accent);
  color: var(--accent);
}

.card {
  position: relative;
  background: var(--panel);
  border: 1px solid var(--panel-border);
  padding: 3rem 4rem;
  border-radius: var(--radius-lg);
  text-align: center;
  box-shadow:
    var(--shadow-lg),
    var(--shadow-inset);
}

h1 {
  margin: 0;
  font-size: 3rem;
  letter-spacing: 0.2em;
}

.subtitle {
  margin: 1rem 0 2.5rem;
  color: var(--text-muted);
}

.actions {
  display: flex;
  gap: 1rem;
  justify-content: center;
  align-items: flex-end;
  flex-wrap: wrap;
}

.bot-action {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 200px;
}

.bot-status {
  display: flex;
  align-items: flex-start;
  gap: 0.4rem;
  margin: 0 0 0.55rem;
  padding: 0.4rem 0.7rem;
  max-width: 220px;
  text-align: left;
  color: var(--text-muted);
  background: rgba(15, 23, 42, 0.4);
  border: 1px solid rgba(148, 163, 184, 0.15);
  border-radius: var(--radius-md);
  font-size: 0.78rem;
  line-height: 1.35;
}

.bot-status__dot {
  width: 0.45rem;
  height: 0.45rem;
  flex-shrink: 0;
  margin-top: 0.35em;
  border-radius: 50%;
  background: var(--text-muted);
}

.bot-action.is-unavailable .bot-status {
  color: var(--danger);
}

.bot-action.is-unavailable .bot-status__dot {
  background: var(--danger);
}

.bot-action.is-available .bot-status__dot {
  background: var(--accent);
}

.discord-widget-wrap {
  margin-top: 1rem;
  display: flex;
  justify-content: center;
}

.discord-compact {
  display: inline-flex;
  border-radius: var(--radius, 8px);
  overflow: hidden;
  border: 1px solid rgba(88, 101, 242, 0.45);
  box-shadow: 0 8px 20px rgba(88, 101, 242, 0.12);
  transition: transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease;
}

.discord-compact:hover {
  transform: translateY(-2px);
  border-color: rgba(88, 101, 242, 0.7);
  box-shadow: 0 12px 30px rgba(88, 101, 242, 0.2);
}

.discord-banner {
  display: block;
  width: min(420px, 100%);
  height: auto;
}

.actions button,
.wiki-cta {
  min-width: 200px;
  padding: 0.9rem 1.5rem;
  border: none;
}

.bot-error {
  margin: 0.75rem 0 0;
  color: var(--danger);
  font-size: 0.9rem;
}

.wiki-cta {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid color-mix(in oklab, var(--accent) 60%, white 10%);
  border-radius: var(--radius, 8px);
  background: color-mix(in oklab, var(--accent) 18%, var(--panel) 82%);
  color: var(--text);
  font-weight: 600;
  text-decoration: none;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.03) inset;
  transition:
    transform 0.2s ease,
    border-color 0.2s ease,
    background 0.2s ease,
    box-shadow 0.2s ease;
}

.actions button.bot {
  background: transparent;
  color: var(--text);
  border: 1px solid color-mix(in oklab, var(--accent) 55%, white 10%);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.03) inset;
}

.actions button.bot:hover:not(:disabled) {
  background: color-mix(in oklab, var(--accent) 22%, var(--panel) 78%);
  border-color: var(--accent);
  transform: translateY(-1px);
}

.actions button.bot:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.bot-action .bot {
  width: 100%;
}

.primary {
  background: var(--accent);
  color: var(--accent-contrast);
}

.primary:hover:not(:disabled) {
  background: var(--accent-hover);
  transform: translateY(-1px);
  filter: none;
}

.wiki-cta:hover {
  background: color-mix(in oklab, var(--accent) 28%, var(--panel) 72%);
  border-color: var(--accent);
  color: var(--text);
  transform: translateY(-1px);
  box-shadow:
    0 0 0 1px rgba(255, 255, 255, 0.05) inset,
    0 10px 24px rgba(15, 23, 42, 0.24);
}

.updates-block {
  margin-top: 1.5rem;
  text-align: left;
}

.updates-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  width: 100%;
  padding: 0.5rem;
  background: transparent;
  border: 1px solid transparent;
  color: var(--text-muted);
  font-size: 0.9rem;
  cursor: pointer;
  transition: color 0.2s;
}

.updates-toggle:hover {
  color: var(--accent);
}

.updates-toggle__chevron {
  font-size: 0.7rem;
  transition: transform 0.2s;
}

.updates-toggle__chevron.open {
  transform: rotate(180deg);
}

.updates-loading {
  color: var(--text-muted);
  font-size: 0.9rem;
  text-align: center;
  padding: 1rem;
}

.updates-list {
  max-height: 200px;
  overflow-y: auto;
  margin-top: 0.75rem;
  padding: 0.75rem;
  background: rgba(15, 23, 42, 0.4);
  border-radius: var(--radius, 8px);
  border: 1px solid rgba(148, 163, 184, 0.15);
}

.updates-group {
  margin-bottom: 0.75rem;
}

.updates-group:last-child {
  margin-bottom: 0;
}

.updates-date {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--accent);
  margin-bottom: 0.25rem;
}

.updates-items {
  margin: 0;
  padding-left: 1.25rem;
  font-size: 0.85rem;
  color: var(--text-muted);
  line-height: 1.5;
}

.updates-items li {
  margin: 0.15rem 0;
}

.about-link {
  margin-top: 1.5rem;
  position: absolute;
  bottom: 0;
  left: 0;
  width: 100%;
}

.about-link a {
  color: var(--text-muted);
  text-decoration: underline;
  font-size: 0.95rem;
}

.about-link a:hover {
  color: var(--accent);
}

.about-link__sep {
  margin: 0 0.5rem;
  color: rgba(148, 163, 184, 0.7);
}

/* модалка */
.modal {
  position: fixed;
  inset: 0;
  background: var(--backdrop);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
}

.modal-card {
  background: var(--panel);
  border: 1px solid var(--panel-border);
  border-radius: 14px;
  padding: 2rem;
  width: 320px;
  text-align: center;
}

.modal-card h2 {
  margin-bottom: 1rem;
}

.google-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  width: 100%;
  padding: 0.75rem 1rem;
  margin-bottom: 1rem;
  border: 1px solid rgba(148, 163, 184, 0.35);
  background: var(--panel);
  color: var(--text);
  border-radius: var(--radius, 8px);
  cursor: pointer;
  font-size: 1rem;
  transition: border-color 0.2s, background 0.2s;
}

.google-btn:hover {
  border-color: rgba(148, 163, 184, 0.55);
  background: rgba(15, 23, 42, 0.4);
}

.google-icon {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

.auth-divider {
  display: flex;
  align-items: center;
  margin: 1rem 0;
  color: var(--text-muted);
  font-size: 0.9rem;
}

.auth-divider::before,
.auth-divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: rgba(148, 163, 184, 0.25);
}

.auth-divider span {
  padding: 0 1rem;
}

.modal-card input {
  width: 100%;
  margin-bottom: 1rem;
}

.error {
  color: var(--danger);
  margin-bottom: 0.5rem;
}

.cookie-required-modal {
  z-index: 110;
}

.cookie-required-card {
  width: 400px;
  max-width: 90vw;
}

.cookie-required__text {
  color: var(--text-muted);
  line-height: 1.5;
  font-size: 0.95rem;
  margin: 0 0 1.5rem;
}

.cookie-required__links {
  display: inline;
}

.cookie-required__link {
  color: var(--accent);
  text-decoration: underline;
}

.cookie-required__link:hover {
  color: var(--accent-hover);
}

.cookie-required__sep {
  margin: 0 0.5rem;
  color: rgba(148, 163, 184, 0.7);
}

.cookie-required__btn {
  width: 100%;
  padding: 0.9rem 1.5rem;
  font-size: 1rem;
  border: none;
  cursor: pointer;
  border-radius: var(--radius, 8px);
}
</style>
