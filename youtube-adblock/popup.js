const api = globalThis.browser ?? globalThis.chrome
const toggle = document.getElementById('toggle')
const status = document.getElementById('status')
const blockedEl = document.getElementById('blocked')

function render(enabled, blocked) {
  toggle.checked = enabled
  status.textContent = enabled ? 'Blocking ads' : 'Paused'
  blockedEl.textContent = Number(blocked || 0).toLocaleString()
}

api.storage.local.get({ enabled: true, blocked: 0 }).then(({ enabled, blocked }) => render(enabled, blocked))

api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.blocked) blockedEl.textContent = Number(changes.blocked.newValue).toLocaleString()
})

toggle.addEventListener('change', async () => {
  const enabled = toggle.checked
  status.textContent = enabled ? 'Blocking ads' : 'Paused'
  await api.storage.local.set({ enabled })
  // Network rules are switched on/off together with the page scripts.
  await api.declarativeNetRequest.updateEnabledRulesets(
    enabled ? { enableRulesetIds: ['yt_ads'] } : { disableRulesetIds: ['yt_ads'] },
  )
})
