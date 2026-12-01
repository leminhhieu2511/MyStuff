// Runs in the page's own JS world (MAIN) at document_start, before YouTube's
// scripts. It removes ad data from what YouTube's player and feeds receive, so
// ads are never scheduled in the first place. Approach inspired by NouTube
// (https://github.com/nonbili/NouTube) and uBlock Origin's json-prune filters.
(() => {
  'use strict'
  if (window.__ytAdShield) return
  window.__ytAdShield = true

  // content.js sets this attribute when the user turns the extension off.
  const enabled = () => !document.documentElement?.hasAttribute('data-ytas-off')

  // Player-response keys that schedule pre-rolls, mid-rolls and ad overlays.
  const PLAYER_AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams']

  // Feed/search/sidebar renderers that are ads or promos rather than content.
  const AD_RENDERERS = [
    'adSlotRenderer',
    'adsEngagementPanelRenderer',
    'bannerPromoRenderer',
    'brandVideoShelfRenderer',
    'brandVideoSingletonRenderer',
    'carouselAdRenderer',
    'compactPromotedItemRenderer',
    'compactPromotedVideoRenderer',
    'displayAdRenderer',
    'inFeedAdLayoutRenderer',
    'mealbarPromoRenderer',
    'primetimePromoRenderer',
    'promotedSparklesTextSearchRenderer',
    'promotedSparklesWebRenderer',
    'promotedVideoRenderer',
    'searchPyvRenderer',
    'statementBannerRenderer',
  ]

  const INTERCEPT_RE = /^\/youtubei\/v1\/(player|get_watch|next|browse|search|reel)/

  let removed = 0
  const report = () => {
    if (removed) {
      window.postMessage({ source: 'yt-ad-shield', type: 'removed', count: removed }, location.origin)
      removed = 0
    }
  }

  function stripPlayerAds(player) {
    if (!player || typeof player !== 'object') return
    for (const key of PLAYER_AD_KEYS) {
      if (key in player) {
        delete player[key]
        removed++
      }
    }
  }

  function isAdItem(item) {
    if (!item || typeof item !== 'object') return false
    if (item.command?.reelWatchEndpoint?.adClientParams?.isAd) return true // Shorts ad
    const candidates = [
      item,
      item.richItemRenderer?.content,
      item.richSectionRenderer?.content,
      item.itemSectionRenderer?.contents?.length === 1 ? item.itemSectionRenderer.contents[0] : null,
    ]
    return candidates.some((c) => c && AD_RENDERERS.some((key) => key in c))
  }

  // Walks any YouTube JSON tree: drops ad entries from arrays, strips player ad
  // keys wherever a player response is nested.
  function clean(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 60) return
    // The root of a player/watch response, or a nested playerResponse.
    if (depth === 0 || (node.streamingData && node.videoDetails)) stripPlayerAds(node)
    if (node.playerResponse) stripPlayerAds(node.playerResponse)
    for (const key of Object.keys(node)) {
      const value = node[key]
      if (Array.isArray(value)) {
        const kept = value.filter((item) => !isAdItem(item))
        removed += value.length - kept.length
        node[key] = kept
        for (const item of kept) clean(item, depth + 1)
      } else if (value && typeof value === 'object') {
        clean(value, depth + 1)
      }
    }
  }

  function cleanJsonText(text) {
    try {
      const data = JSON.parse(text)
      clean(data)
      report()
      return JSON.stringify(data)
    } catch {
      return text // unknown format: never break the page
    }
  }

  // 1) Data embedded in the initial HTML.
  for (const name of ['ytInitialPlayerResponse', 'ytInitialData', 'ytInitialReelWatchSequenceResponse']) {
    let stored = window[name]
    const filter = (value) => {
      if (!enabled()) return value
      try {
        if (typeof value === 'string') return cleanJsonText(value)
        if (value && typeof value === 'object') {
          clean(value)
          report()
        }
      } catch {}
      return value
    }
    stored = filter(stored)
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        get: () => stored,
        set: (value) => {
          stored = filter(value)
        },
      })
    } catch {}
  }

  const isYouTubeApi = (url) => {
    try {
      const u = new URL(url, location.href)
      return /(^|\.)youtube\.com$/.test(u.hostname) && INTERCEPT_RE.test(u.pathname)
    } catch {
      return false
    }
  }

  // 2) fetch() responses (YouTube's SPA navigation uses these).
  const origFetch = window.fetch
  window.fetch = async function (...args) {
    const response = await origFetch.apply(this, args)
    try {
      const input = args[0]
      const url = input instanceof Request ? input.url : String(input)
      if (!enabled() || !response.ok || !isYouTubeApi(url)) return response
      const text = await response.clone().text()
      const headers = new Headers(response.headers)
      headers.delete('content-length')
      headers.delete('content-encoding')
      return new Response(cleanJsonText(text), {
        status: response.status,
        statusText: response.statusText,
        headers,
      })
    } catch {
      return response
    }
  }

  // 3) XMLHttpRequest responses (used by some player paths and embeds).
  const proto = XMLHttpRequest.prototype
  const origOpen = proto.open
  const responseGet = Object.getOwnPropertyDescriptor(proto, 'response').get
  const textGet = Object.getOwnPropertyDescriptor(proto, 'responseText').get
  proto.open = function (method, url, ...rest) {
    if (isYouTubeApi(url)) {
      const xhr = this
      let cache
      const read = () => {
        if (cache !== undefined) return cache
        if (!enabled() || xhr.readyState !== 4 || xhr.status !== 200) return undefined
        const type = xhr.responseType
        if (type === '' || type === 'text') {
          cache = { text: cleanJsonText(textGet.call(xhr)) }
        } else if (type === 'json') {
          const data = responseGet.call(xhr)
          try {
            clean(data)
            report()
          } catch {}
          cache = { json: data }
        } else {
          cache = null
        }
        return cache
      }
      Object.defineProperties(xhr, {
        responseText: {
          configurable: true,
          get() {
            const c = read()
            return c && 'text' in c ? c.text : textGet.call(xhr)
          },
        },
        response: {
          configurable: true,
          get() {
            const c = read()
            if (c && 'text' in c) return c.text
            if (c && 'json' in c) return c.json
            return responseGet.call(xhr)
          },
        },
      })
    } else {
      // A reused XHR may have been an API request before.
      delete this.responseText
      delete this.response
    }
    return origOpen.call(this, method, url, ...rest)
  }
})()
