/**
 * Video Controller – popup.js
 *
 * Connects to the content scripts on the active tab and renders the list of
 * detected videos so the user can open the controller for a specific one.
 *
 * The content script runs in every frame; chrome.tabs.connect (no frameId)
 * opens a Port to all of them at once. Each frame reports its videos over
 * the port, aggregated here. Videos are addressed by a stable
 * (frameToken, id) pair instead of a positional index.
 */
;(function () {
  'use strict'

  const PORT_FLUSH_DELAY_MS = 80
  const FRAME_REPORT_DELAY_MS = 400

  const list = document.getElementById('video-list')
  const found = new Map() /* "frameToken:id" -> video info */
  let port = null

  const cardVideos = new WeakMap()
  const cardBound = new WeakSet()

  document.getElementById('version').textContent = `v${chrome.runtime.getManifest().version}`

  /* Master enable/disable switch, persisted in chrome.storage.local.
     Toggling here is broadcast to every content-script frame via onChanged. */
  const toggle = document.getElementById('enabled-toggle')
  const toggleLabel = document.getElementById('enabled-label')

  function reflectEnabled(enabled) {
    toggle.checked = enabled
    toggleLabel.textContent = enabled ? 'On' : 'Off'
    document.body.classList.toggle('vc-off', !enabled)
    list.toggleAttribute('inert', !enabled)
    for (const btn of list.querySelectorAll('button.video-card')) {
      btn.disabled = !enabled
    }
  }

  chrome.storage.local.get({ vcEnabled: true }, (res) => {
    reflectEnabled(res.vcEnabled !== false)
  })

  toggle.addEventListener('change', () => {
    const enabled = toggle.checked
    reflectEnabled(enabled)
    chrome.storage.local.set({ vcEnabled: enabled })
  })

  function showMessage(text) {
    const p = document.createElement('p')
    p.id = 'no-videos'
    p.textContent = text
    list.replaceChildren(p)
  }

  function bindVideoCardEvents(card, v) {
    /* armazena o vídeo no WeakMap para reaproveitar o card entre re-renders */
    cardVideos.set(card, v)
    if (!cardBound.has(card)) {
      cardBound.add(card)
      card.addEventListener('click', () => openVideo(cardVideos.get(card)))
    }
  }

  const cardTemplate = new DOMParser().parseFromString(
    `
      <button type="button" class="video-card">
        <span class="vc-thumb" aria-hidden="true"></span>
        <span class="vc-info">
          <span class="vc-name"></span>
          <span class="vc-meta"></span>
        </span>
        <span class="vc-open-btn" aria-hidden="true">Control</span>
      </button>
    `,
    'text/html',
  ).body.firstElementChild

  function normalizeLabel(value) {
    return String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
  }

  function updateVideoCard(card, v, i) {
    const name = normalizeLabel(v.title) || normalizeLabel(v.src) || `Video ${i + 1}`
    const dur = v.duration ? window.formatDuration(v.duration, '') : ''
    const state = v.paused ? '⏸' : '▶'

    card.querySelector('.vc-thumb').textContent = state

    const nameEl = card.querySelector('.vc-name')
    nameEl.textContent = name
    nameEl.title = name
    nameEl.dir = 'auto'

    const metaText = dur ? `Duration: ${dur}` : 'Duration unknown'
    const metaEl = card.querySelector('.vc-meta')
    metaEl.textContent = metaText
    metaEl.title = metaText
    card.disabled = !toggle.checked

    // Update the video reference for events
    cardVideos.set(card, v)
  }

  function createVideoCard(v, i) {
    const card = cardTemplate.cloneNode(true)
    updateVideoCard(card, v, i)

    bindVideoCardEvents(card, v)

    card.dataset.id = `${v.frameToken}:${v.id}`
    return card
  }

  function renderVideos() {
    const videos = [...found.values()]

    if (videos.length === 0) {
      showMessage('No videos found on this page.')
      return
    }

    const noVideos = list.querySelector('#no-videos')
    if (noVideos) list.removeChild(noVideos)
    const skeleton = list.querySelector('.vc-skeleton')
    if (skeleton) list.removeChild(skeleton)

    diffVideoCards(videos)
  }

  function getExistingCardsMap() {
    const map = new Map()
    for (let i = 0, len = list.children.length; i < len; i++) {
      const child = list.children[i]
      if (child.dataset.id) {
        map.set(child.dataset.id, child)
      }
    }
    return map
  }

  function processVideoUpdates(videos, existingMap) {
    const newOrder = []
    for (let i = 0, len = videos.length; i < len; i++) {
      const v = videos[i]
      const id = `${v.frameToken}:${v.id}`
      let node = existingMap.get(id)

      if (node) {
        updateVideoCard(node, v, i)
        existingMap.delete(id)
      } else {
        node = createVideoCard(v, i)
      }
      newOrder.push(node)
    }
    return newOrder
  }

  function removeStaleCards(existingMap) {
    for (const child of existingMap.values()) {
      list.removeChild(child)
    }
  }

  function reorderCards(newOrder) {
    for (let idx = 0, len = newOrder.length; idx < len; idx++) {
      const node = newOrder[idx]
      if (list.children[idx] !== node) {
        list.insertBefore(node, list.children[idx] || null)
      }
    }
  }

  function diffVideoCards(videos) {
    const existingMap = getExistingCardsMap()
    const newOrder = processVideoUpdates(videos, existingMap)
    removeStaleCards(existingMap)
    reorderCards(newOrder)
  }

  function openVideo(v) {
    if (!port) return
    port.postMessage({
      type: 'OPEN_VIDEO',
      frameToken: v.frameToken,
      id: v.id,
    })
    /* give the port a moment to flush before the popup context dies */
    setTimeout(() => window.close(), PORT_FLUSH_DELAY_MS)
  }

  function handlePortMessage(msg) {
    if (msg.type !== 'VIDEOS' || !Array.isArray(msg.videos)) return
    for (const v of msg.videos) {
      if (!v || typeof v !== 'object') continue
      if (typeof v.frameToken !== 'string' || typeof v.id !== 'number') continue
      found.set(`${v.frameToken}:${v.id}`, {
        frameToken: v.frameToken,
        id: v.id,
        title: String(v.title || ''),
        src: String(v.src || ''),
        duration: Number(v.duration) || 0,
        paused: Boolean(v.paused),
      })
    }
    renderVideos()
  }

  /* Fires immediately when no content script is listening in the tab */
  function handlePortDisconnect() {
    const err = chrome.runtime.lastError
    if (found.size === 0) {
      showMessage(
        `Could not connect to the page. Try refreshing the tab. (${err ? err.message : 'disconnected'})`,
      )
    }
  }

  function handleTabsQuery(tabs) {
    if (!tabs[0]) {
      showMessage('No videos found on this page.')
      return
    }

    port = chrome.tabs.connect(tabs[0].id, { name: 'vc-popup' })
    port.onMessage.addListener(handlePortMessage)
    port.onDisconnect.addListener(handlePortDisconnect)

    /* Give frames a moment to report before declaring none found */
    setTimeout(() => {
      if (found.size === 0 && list.querySelector('.vc-skeleton')) renderVideos()
    }, FRAME_REPORT_DELAY_MS)
  }

  chrome.tabs.query({ active: true, currentWindow: true }, handleTabsQuery)

  /* Export for testing */
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      reflectEnabled,
      createVideoCard,
      updateVideoCard,
      showMessage,
      openVideo,
      renderVideos,
      diffVideoCards,
      bindVideoCardEvents,
      _setPort: (p) => {
        port = p
      },
      _setFound: (key, val) => found.set(key, val),
      _clearFound: () => found.clear(),
      _getCardVideo: (card) => cardVideos.get(card),
    }
  }
})()
