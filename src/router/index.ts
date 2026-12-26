import { createRouter, createWebHistory } from 'vue-router'
import api from '@/api/client'
import i18n from '@/i18n'
import LocaleLayout from "@/views/layouts/LocaleLayout.vue";
import { reloadOnChunkError } from '@/chunkReload'

function lazyView<T>(loader: () => Promise<T>): () => Promise<T> {
  return () =>
    loader().then((mod) => {
      if (!mod) {
        const error = new Error("Couldn't resolve component")
        reloadOnChunkError(error)
        throw error
      }
      return mod
    }).catch((error) => {
      reloadOnChunkError(error)
      throw error
    })
}

const HomeView = lazyView(() => import('@/views/HomeView.vue'))
const CreateRoomView = lazyView(() => import('@/views/CreateRoomView.vue'))
const RoomView = lazyView(() => import('@/views/RoomView.vue'))
const AboutView = lazyView(() => import('@/views/AboutView.vue'))
const WikiView = lazyView(() => import('@/views/WikiView.vue'))
const CookiesView = lazyView(() => import('@/views/CookiesView.vue'))
const PrivacyView = lazyView(() => import('@/views/PrivacyView.vue'))
const NotFoundView = lazyView(() => import('@/views/NotFoundView.vue'))
const ProfileView = lazyView(() => import('@/views/ProfileView.vue'))
const ResourcePackCreatorView = lazyView(() => import('@/views/ResourcePackCreatorView.vue'))

const supportedLocales = ['ru', 'en']
const defaultLocale = 'en'
const browserLocale = navigator.language.startsWith('ru') ? 'ru' : 'en'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/:locale(ru|en)',
      component: LocaleLayout,
      beforeEnter: (to, _from, next) => {
        const locale = to.params.locale as "ru" | "en"

        if (!supportedLocales.includes(locale)) {
          if (supportedLocales.includes(browserLocale)) {
            return next(`/${browserLocale}`)
          }
          return next(`/${defaultLocale}`)
        }

        // синхронизация i18n
        i18n.global.locale.value = locale
        localStorage.setItem('i18n_locale', locale)

        next()
      },
      children: [
        {
          path: '',
          name: 'home',
          component: HomeView,
        },
        {
          path: 'about',
          name: 'about',
          component: AboutView,
        },
        {
          path: 'wiki',
          name: 'wiki',
          component: WikiView,
        },
        {
          path: 'cookies',
          name: 'cookies',
          component: CookiesView,
        },
        {
          path: 'privacy',
          name: 'privacy',
          component: PrivacyView,
        },
        {
          path: 'profile',
          name: 'profile',
          component: ProfileView,
          meta: { requiresAuth: true },
        },
        {
          path: 'create',
          name: 'create-room',
          component: CreateRoomView,
          meta: { requiresAuth: true },
        },
        {
          path: 'resource-pack-creator',
          name: 'resource-pack-creator',
          component: ResourcePackCreatorView,
        },
        {
          path: 'room/:uuid',
          name: 'room',
          component: RoomView,
          meta: { requiresAuth: true },
        },
        {
          path: 'room/:uuid/key/:key',
          name: 'room-key',
          component: RoomView,
          meta: { requiresAuth: true },
        },
        {
          path: ':pathMatch(.*)*',
          name: 'not-found',
          component: NotFoundView,
        },
      ]
    },

    // редирект с /
    {
      path: '/:pathMatch(.*)*',
      redirect: (to) => {
        // если путь уже с локалью — не трогаем
        if (/^\/(ru|en)(\/|$)/.test(to.fullPath)) {
          return to.fullPath
        }

        const saved = localStorage.getItem('i18n_locale')
        const locale = saved || browserLocale || defaultLocale

        return `/${locale}${to.fullPath}`
      }
    }
  ]
})

/* ================= AUTH GUARD ================= */

let authChecked = false

router.beforeEach(async (to, from, next) => {
  if (!to.meta.requiresAuth) return next()

  const token = localStorage.getItem('token')

  if (!token) {
    return next({
      path: `/${to.params.locale}`,
      query: { redirect_url: to.fullPath },
    })
  }

  if (authChecked) return next()

  try {
    const r = await api.get('/user/auth')
    window.PLAYER = { ...r.data, isBot: Boolean(r.data?.is_bot) }
    authChecked = true
    next()
  } catch {
    next({
      path: `/${to.params.locale}`,
      query: { redirect_url: to.fullPath },
    })
  }
})

router.onError((error) => {
  reloadOnChunkError(error)
})

export default router
