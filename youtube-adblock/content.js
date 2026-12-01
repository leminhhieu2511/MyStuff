// Runs in the extension's isolated world. Responsibilities:
//  - pass the on/off setting to inject.js (MAIN world) via an <html> attribute
//  - fallback: if a video ad still plays, mute it, jump to its end, click "Skip"
//  - count blocked ads for the popup
(() => {
  'use strict'
  const root = document.documentElement
  const api = globalThis.browser ?? globalThis.chrome

  let enabled = true
  // Enabled by default; correct it as soon as storage answers.
  api.storage.local.get({ enabled: true }).then(({ enabled: value }) => applyEnabled(value))
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.enabled) applyEnabled(changes.enabled.newValue)
  })

  function applyEnabled(value) {
    enabled = value !== false
    root.toggleAttribute('data-ytas-off', !enabled)
  }

  // Batch counter updates so a busy page doesn't hammer storage.
  let pending = 0
  let flushTimer = null
  function count(n) {
    pending += n
    if (flushTimer) return
    flushTimer = setTimeout(async () => {
      flushTimer = null
      const add = pending
      pending = 0
      try {
        const { blocked = 0 } = await api.storage.local.get('blocked')
        await api.storage.local.set({ blocked: blocked + add })
      } catch {}
    }, 2000)
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.source !== 'yt-ad-shield') return
    if (event.data.type === 'removed' && Number.isFinite(event.data.count)) count(event.data.count)
  })

  // ---- Fallback video-ad skipper -------------------------------------------
  const SKIP_SELECTORS = [
    '.ytp-skip-ad-button',
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-ad-skip-button-slot button',
    'button[id^="skip-button"]',
  ].join(',')

  let skippingAd = false
  let userMuted = false
  function handleAd() {
    if (!enabled) return
    const player = document.querySelector('#movie_player, .html5-video-player')
    const adShowing = player?.classList.contains('ad-showing') || player?.classList.contains('ad-interrupting')
    const video = player?.querySelector('video')

    if (adShowing && video) {
      if (!skippingAd) {
        skippingAd = true
        userMuted = video.muted
        count(1)
      }
      video.muted = true
      if (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration - 0.1) {
        video.currentTime = video.duration
      }
      document.querySelector(SKIP_SELECTORS)?.click()
    } else if (skippingAd) {
      skippingAd = false
      // Restore sound unless the user had muted it themselves.
      if (video && !userMuted) video.muted = false
    }

    // Overlay banners on top of the video.
    document.querySelectorAll('.ytp-ad-overlay-close-button').forEach((b) => b.click())
  }

  // Coalesce bursts of DOM mutations into one check per frame.
  let scheduled = false
  const observer = new MutationObserver(() => {
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(() => {
      scheduled = false
      handleAd()
    })
  })
  function start() {
    observer.observe(document.body ?? root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class'],
    })
    // Safety net in case a mutation is missed.
    setInterval(handleAd, 500)
  }
  if (document.body) start()
  else document.addEventListener('DOMContentLoaded', start, { once: true })
})()
