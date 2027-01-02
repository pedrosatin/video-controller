/**
 * Video Controller – content.js
 *
 * Injects a hover-activated indicator on every <video> element on the page.
 * Clicking the indicator opens a draggable floating mini-player that exposes
 * all HTMLVideoElement controls, including speed and seeking, bypassing
 * per-instance property overrides that player libraries may set.
 */
;(function () {
  'use strict'

  /* Guard against double-injection (e.g., in iframes) */
  if (window.__vcLoaded) return
  window.__vcLoaded = true

  /* Version marker so stale-script issues are diagnosable from the console.
     console.info, not .debug — debug is hidden by default in DevTools. */
  console.info(`[VideoController] content script v${chrome.runtime.getManifest().version} loaded`)

  // ══════════════════════════════════════════════════════════════════════════
  // NATIVE PROPERTY ACCESSORS
  //
  // Grabbing the original get/set from HTMLMediaElement.prototype lets us
  // bypass per-instance overrides that some players set via
  // Object.defineProperty(videoElement, 'playbackRate', { set: locked }).
  // ══════════════════════════════════════════════════════════════════════════
  const _nativeAccess =
    (typeof window !== 'undefined' && window._vcNativeAccess) ||
    (typeof require !== 'undefined' ? require('./scripts/native-access.js') : {}) ||
    {}
  const { _desc, _rawGet, _rawSet, _get, _set } = _nativeAccess

  // ══════════════════════════════════════════════════════════════════════════
  // CONSTANTS
  // ══════════════════════════════════════════════════════════════════════════
  const SEEK_SMALL = 5
  const SEEK_LARGE = 10
  const SPEED_FINE = 0.1
  const SPEED_COARSE = 0.25
  const MIN_RATE = 0.1
  /* 16× is the de-facto upper limit for HTMLMediaElement.playbackRate across
     browsers (Chrome supports up to 16, Firefox up to 20). Values above that
     are clamped silently by the engine anyway. */
  const MAX_RATE = 16

  const SPEED_PRESETS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3, 4]

  // ══════════════════════════════════════════════════════════════════════════
  // STATE
  // ══════════════════════════════════════════════════════════════════════════
  let activeVideo = null
  let videoEventListeners = []
  let rafId = null
  let hoveredVideo = null
  let dragState = null
  let isPinned = false
  let indicatorHideTimer = null
  let scrubbing = false
  let previousFocus = null
  /* Master on/off switch, persisted in chrome.storage.local (key: vcEnabled).
     When false the hover indicator and panel stay hidden across every frame. */
  let vcEnabled = true
  let userRate = null /* speed chosen via the panel; re-asserted if the site resets it */
  let rateFights = 0
  let rateFightWindowStart = 0

  const knownVideos = new Set()
  const visibleVideos = new Set()
  const videoIds = new WeakMap()
  let nextVideoId = 1

  /* IntersectionObserver may be absent (very old browsers, test envs) —
     fall back to hit-testing every known video in that case. */
  const visibilityObserver =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              visibleVideos.add(entry.target)
            } else {
              visibleVideos.delete(entry.target)
            }
          }
        })
      : null
  /* Random token identifying this frame, so the popup can address one frame
     among many (the content script runs with all_frames: true). */
  const FRAME_TOKEN = Array.from(crypto.getRandomValues(new Uint32Array(4)))
    .map((v) => v.toString(36))
    .join('')

  // ══════════════════════════════════════════════════════════════════════════
  // HELPERS
  // ══════════════════════════════════════════════════════════════════════════
  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v))
  }

  function roundRate(r) {
    return Math.round((r + (Math.sign(r) || 1) * Number.EPSILON) * 100) / 100
  }

  /* Todas as ações abaixo só fazem sentido com um vídeo ativo; o guard
     ficava repetido em cada uma delas. */
  function withActiveVideo(fn) {
    return function (...args) {
      if (!activeVideo) return
      return fn(...args)
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // VIDEO ACTIONS  (all go through native prototype accessors)
  // ══════════════════════════════════════════════════════════════════════════
  const seek = withActiveVideo(function (delta) {
    /* duration is NaN before metadata loads and Infinity for live streams —
       only use it as an upper bound when it is a real number */
    const dur = _get(activeVideo, 'duration')
    const max = isFinite(dur) && dur > 0 ? dur : Infinity
    const cur = _get(activeVideo, 'currentTime') || 0
    _set(activeVideo, 'currentTime', clamp(cur + delta, 0, max))
  })

  const seekTo = withActiveVideo(function (fraction) {
    const dur = _get(activeVideo, 'duration')
    if (!isFinite(dur) || dur <= 0) return
    _set(activeVideo, 'currentTime', clamp(fraction * dur, 0, dur))
  })

  const changeSpeed = withActiveVideo(function (delta) {
    const cur = _get(activeVideo, 'playbackRate') || 1
    const next = roundRate(clamp(cur + delta, MIN_RATE, MAX_RATE))
    userRate = next
    _set(activeVideo, 'playbackRate', next)
  })

  const setSpeed = withActiveVideo(function (rate) {
    const next = clamp(roundRate(rate), MIN_RATE, MAX_RATE)
    userRate = next
    _set(activeVideo, 'playbackRate', next)
  })

  /* Some players listen for 'ratechange' and force the rate back. Re-assert
     the user's choice, but give up if the site keeps fighting within the same
     second so we never enter an endless set-loop. */
  function onRateChange() {
    updateSpeedUI()
    if (userRate === null || !activeVideo) return
    const cur = _get(activeVideo, 'playbackRate')
    if (cur === userRate) return
    const now = Date.now()
    if (now - rateFightWindowStart > 1000) {
      rateFightWindowStart = now
      rateFights = 0
    }
    if (++rateFights > 5) {
      userRate = null
      return
    }
    _set(activeVideo, 'playbackRate', userRate)
  }

  const togglePlay = withActiveVideo(function () {
    if (_get(activeVideo, 'paused')) {
      activeVideo.play().catch((err) => console.warn('[VideoController] play failed:', err))
    } else {
      activeVideo.pause()
    }
  })

  const setVolume = withActiveVideo(function (v) {
    _set(activeVideo, 'volume', clamp(v, 0, 1))
    if (v > 0) _set(activeVideo, 'muted', false)
  })

  const toggleMute = withActiveVideo(function () {
    _set(activeVideo, 'muted', !_get(activeVideo, 'muted'))
  })

  const toggleFullscreen = withActiveVideo(function () {
    /* Try the closest player container first, then the video itself */
    const container = activeVideo.closest('[class*="player" i]') || activeVideo.parentElement
    if (!document.fullscreenElement) {
      ;(container || activeVideo)
        .requestFullscreen()
        .catch((err) => {
          console.warn('[VideoController] container.requestFullscreen failed:', err)
          return activeVideo.requestFullscreen()
        })
        .catch((err2) => {
          console.warn('[VideoController] activeVideo.requestFullscreen failed:', err2)
        })
    } else {
      document
        .exitFullscreen()
        .catch((err) => console.warn('[VideoController] exitFullscreen failed:', err))
    }
  })

  const togglePiP = withActiveVideo(function () {
    if (document.pictureInPictureElement) {
      document
        .exitPictureInPicture()
        .catch((err) => console.warn('[VideoController] exitPictureInPicture failed:', err))
    } else {
      activeVideo
        .requestPictureInPicture()
        .catch((err) => console.warn('[VideoController] requestPictureInPicture failed:', err))
    }
  })

  const toggleLoop = withActiveVideo(function () {
    _set(activeVideo, 'loop', !_get(activeVideo, 'loop'))
  })

  // ══════════════════════════════════════════════════════════════════════════
  // BUILD THE PANEL DOM
  // ══════════════════════════════════════════════════════════════════════════
  const panel = document.createElement('div')
  panel.id = 'vc-panel'
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-label', 'Video Controller')

  const parser = new DOMParser()
  const doc = parser.parseFromString(window.VC_PANEL_TEMPLATE, 'text/html')
  panel.append(...doc.body.childNodes)

  // Populate dynamic button properties safely
  const initBtn = (id, title, text, ariaLabel = title) => {
    const btn = panel.querySelector(id)
    if (btn) {
      btn.title = title
      btn.textContent = text
      btn.setAttribute('aria-label', ariaLabel)
    }
  }

  initBtn('#vc-back-large', `Back ${SEEK_LARGE} s`, `−${SEEK_LARGE}s`)
  initBtn('#vc-back-small', `Back ${SEEK_SMALL} s`, `−${SEEK_SMALL}s`)
  initBtn('#vc-fwd-small', `Forward ${SEEK_SMALL} s`, `+${SEEK_SMALL}s`)
  initBtn('#vc-fwd-large', `Forward ${SEEK_LARGE} s`, `+${SEEK_LARGE}s`)

  initBtn(
    '#vc-spd-m-c',
    `−${SPEED_COARSE}×`,
    `−${SPEED_COARSE}`,
    `Decrease speed by ${SPEED_COARSE}×`,
  )
  initBtn('#vc-spd-m-f', `−${SPEED_FINE}×`, `−${SPEED_FINE}`, `Decrease speed by ${SPEED_FINE}×`)
  initBtn('#vc-spd-p-f', `+${SPEED_FINE}×`, `+${SPEED_FINE}`, `Increase speed by ${SPEED_FINE}×`)
  initBtn(
    '#vc-spd-p-c',
    `+${SPEED_COARSE}×`,
    `+${SPEED_COARSE}`,
    `Increase speed by ${SPEED_COARSE}×`,
  )

  const presetsRow = panel.querySelector('#vc-presets-row')
  for (const s of SPEED_PRESETS) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'vc-btn vc-preset-btn'
    btn.dataset.speed = s
    btn._parsedSpeed = s
    btn.title = `${s}×`
    btn.setAttribute('aria-label', `Set speed to ${s}×`)
    btn.setAttribute('aria-pressed', 'false')
    btn.textContent = `${s}×`
    presetsRow.appendChild(btn)
  }

  panel.style.display = 'none'
  /* document.body can be null in odd frames (XML documents, srcdoc timing) */
  const docRoot = () => document.body || document.documentElement
  docRoot().appendChild(panel)

  const indicator = document.createElement('button')
  indicator.type = 'button'
  indicator.id = 'vc-indicator'
  indicator.title = 'Open Video Controller'
  indicator.setAttribute('aria-label', 'Open Video Controller')
  indicator.textContent = '🎬'
  indicator.style.display = 'none'
  docRoot().appendChild(indicator)

  /* Top-layer promotion: the Popover API paints above every z-index and even
     above open <dialog>s and fullscreen elements, so the panel is never
     buried by site UI. Falls back to plain max z-index where unsupported. */
  const POPOVER_OK = typeof panel.showPopover === 'function'
  if (POPOVER_OK) {
    panel.popover = 'manual' /* manual: no light-dismiss; Esc is handled by us */
    indicator.popover = 'manual'
  }

  function safeHidePopover(el) {
    try {
      el.hidePopover()
    } catch {
      /* not open */
    }
  }

  function promoteToTopLayer(el) {
    if (!POPOVER_OK) return
    safeHidePopover(el)
    try {
      el.showPopover()
    } catch {
      /* disconnected */
    }
  }

  function dropFromTopLayer(el) {
    if (!POPOVER_OK) return
    safeHidePopover(el)
  }

  function showIndicatorEl() {
    indRectCache = null
    indicator.style.display = 'flex'
    if (POPOVER_OK && !indicator.matches(':popover-open')) {
      try {
        indicator.showPopover()
      } catch {
        /* disconnected */
      }
    }
  }

  function hideIndicatorEl() {
    indRectCache = null
    indicator.style.display = 'none'
    dropFromTopLayer(indicator)
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PANEL DOM SHORTCUTS
  // ══════════════════════════════════════════════════════════════════════════
  const q = (sel) => panel.querySelector(sel)

  const closeBtn = q('#vc-close-btn')
  const pinBtn = q('#vc-pin-btn')
  const playBtn = q('#vc-play-pause')
  const progressBar = q('#vc-progress')
  const timeDisp = q('#vc-time-display')
  const speedBadge = q('#vc-speed-badge')
  const muteBtn = q('#vc-mute-btn')
  const volSlider = q('#vc-vol-slider')
  const volDisp = q('#vc-vol-display')
  const loopBtn = q('#vc-loop-btn')
  const selectorRow = q('#vc-selector-row')
  const videoSel = q('#vc-video-sel')
  const fsBtn = q('#vc-fullscreen-btn')
  const pipBtn = q('#vc-pip-btn')
  const presetBtns = q('#vc-presets-row').querySelectorAll('.vc-preset-btn')

  // ══════════════════════════════════════════════════════════════════════════
  // UI UPDATE FUNCTIONS
  // ══════════════════════════════════════════════════════════════════════════
  const updatePlayBtn = withActiveVideo(function () {
    const paused = _get(activeVideo, 'paused')
    playBtn.textContent = paused ? '▶' : '⏸'
    playBtn.title = paused ? 'Play (Space)' : 'Pause (Space)'
    playBtn.setAttribute('aria-label', paused ? 'Play' : 'Pause')
  })

  const updateProgress = withActiveVideo(function () {
    const cur = _get(activeVideo, 'currentTime') || 0
    const dur = _get(activeVideo, 'duration') || 0
    /* don't fight the user's thumb while they are dragging the slider */
    if (dur > 0 && isFinite(dur) && !scrubbing) {
      progressBar.value = (cur / dur) * 1000
    }
    const curInt = cur | 0
    const durInt = dur | 0
    if (timeDisp._lastCur !== curInt || timeDisp._lastDur !== durInt) {
      const timeStr = `${window.formatDuration(cur, '–:––')} / ${window.formatDuration(dur, '–:––')}`
      timeDisp.textContent = timeStr
      timeDisp._lastTimeStr = timeStr
      timeDisp._lastCur = curInt
      timeDisp._lastDur = durInt
    }
  })

  const updateSpeedUI = withActiveVideo(function () {
    const r = _get(activeVideo, 'playbackRate') || 1
    speedBadge.textContent = `${r.toFixed(2)}×`
    presetBtns.forEach((btn) => {
      const active = btn._parsedSpeed === r
      btn.classList.toggle('vc-preset-active', active)
      btn.setAttribute('aria-pressed', String(active))
    })
  })

  const updateVolumeUI = withActiveVideo(function () {
    const muted = Boolean(_get(activeVideo, 'muted'))
    const vol = _get(activeVideo, 'volume') ?? 1
    const eff = muted ? 0 : vol
    muteBtn.textContent = eff === 0 ? '🔇' : eff < 0.5 ? '🔉' : '🔊'
    muteBtn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute')
    muteBtn.setAttribute('aria-pressed', String(muted))
    volSlider.value = eff
    volDisp.textContent = `${Math.round(eff * 100)}%`
  })

  const updateLoopBtn = withActiveVideo(function () {
    const looping = _get(activeVideo, 'loop')
    loopBtn.classList.toggle('vc-btn-active', looping)
    loopBtn.title = `Loop: ${looping ? 'ON' : 'OFF'} (L)`
    loopBtn.setAttribute('aria-pressed', String(Boolean(looping)))
  })

  function updateFullscreenBtn() {
    const inFs = !!document.fullscreenElement
    fsBtn.textContent = inFs ? '⊡ Exit FS' : '⛶ Full'
    fsBtn.title = `${inFs ? 'Exit' : 'Toggle'} Fullscreen (F)`
    fsBtn.setAttribute('aria-pressed', String(inFs))
  }

  function updatePipBtn() {
    const inPip = document.pictureInPictureElement === activeVideo
    pipBtn.classList.toggle('vc-btn-active', inPip)
    pipBtn.title = `${inPip ? 'Exit' : 'Enter'} Picture in Picture (P)`
    pipBtn.setAttribute('aria-pressed', String(inPip))
  }

  function syncAll() {
    updatePlayBtn()
    updateProgress()
    updateSpeedUI()
    updateVolumeUI()
    updateLoopBtn()
    updateFullscreenBtn()
    updatePipBtn()
  }

  /* rAF-based polling so the progress bar stays smooth even for live streams */
  function startPolling() {
    stopPolling()
    const tick = () => {
      updateProgress()
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
  }

  function stopPolling() {
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // VIDEO REGISTRY
  // ══════════════════════════════════════════════════════════════════════════
  function pruneVideos() {
    let removed = false
    for (const v of knownVideos) {
      if (!v.isConnected) {
        knownVideos.delete(v)
        visibleVideos.delete(v)
        if (visibilityObserver) visibilityObserver.unobserve(v)
        removed = true
      }
    }
    return removed
  }

  function connectedVideos() {
    pruneVideos()
    return [...knownVideos]
  }

  // ══════════════════════════════════════════════════════════════════════════
  // VIDEO SELECTOR
  // ══════════════════════════════════════════════════════════════════════════
  /* ids of the videos currently listed — skip DOM rebuilds when unchanged */
  let selectorSnapshot = ''

  function normalizeLabel(value) {
    return String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
  }

  function videoOptionLabel(v, i) {
    const srcName = (v.currentSrc || '').split('/').pop().split('?')[0]
    return (
      normalizeLabel(v.title) ||
      normalizeLabel(v.getAttribute('aria-label')) ||
      normalizeLabel(srcName) ||
      `Video ${i + 1}`
    )
  }

  function createVideoOption(v, i) {
    const rawLabel = videoOptionLabel(v, i)
    const opt = document.createElement('option')
    opt.value = i
    opt.textContent = rawLabel.slice(0, 40) /* textContent is XSS-safe */
    opt.title = rawLabel
    return opt
  }

  function rebuildVideoOptions(videos, snapshot) {
    selectorSnapshot = snapshot
    /* Build <option> elements with DOM APIs to avoid XSS via untrusted
       video metadata (title, aria-label, currentSrc). */
    const fragment = document.createDocumentFragment()
    videos.forEach((v, i) => {
      fragment.appendChild(createVideoOption(v, i))
    })
    videoSel.replaceChildren(fragment)
  }

  function refreshVideoSelector() {
    const videos = connectedVideos()
    if (videos.length <= 1) {
      selectorRow.style.display = 'none'
      selectorSnapshot = ''
      return
    }
    selectorRow.style.display = 'flex'

    const snapshot = videos.map((v) => videoIds.get(v)).join(',')
    if (snapshot !== selectorSnapshot) {
      rebuildVideoOptions(videos, snapshot)
    }

    const idx = videos.indexOf(activeVideo)
    const selectedIdx = idx >= 0 ? idx : 0
    videoSel.value = selectedIdx
    videoSel.title = videoOptionLabel(videos[selectedIdx], selectedIdx)
  }

  videoSel.addEventListener('change', () => {
    const v = connectedVideos()[parseInt(videoSel.value, 10)]
    if (v) attachVideo(v)
  })

  // ══════════════════════════════════════════════════════════════════════════
  // ATTACH / DETACH A VIDEO
  // ══════════════════════════════════════════════════════════════════════════
  const detachListeners = withActiveVideo(function () {
    for (const [type, fn] of videoEventListeners) {
      activeVideo.removeEventListener(type, fn)
    }
    videoEventListeners = []
  })

  function attachVideo(video) {
    if (!vcEnabled) return
    const wasHidden = panel.style.display === 'none'
    if (wasHidden && document.activeElement && !panel.contains(document.activeElement)) {
      previousFocus = document.activeElement
    }
    detachListeners()
    stopPolling()

    activeVideo = video
    userRate = null

    const on = (type, fn) => {
      video.addEventListener(type, fn)
      videoEventListeners.push([type, fn])
    }

    on('play', updatePlayBtn)
    on('pause', updatePlayBtn)
    on('volumechange', updateVolumeUI)
    on('ratechange', onRateChange)
    on('durationchange', updateProgress)
    on('seeked', updateProgress)
    on('enterpictureinpicture', updatePipBtn)
    on('leavepictureinpicture', updatePipBtn)

    startPolling()
    syncAll()
    refreshVideoSelector()
    showPanel()
    if (wasHidden) {
      playBtn.focus({ preventScroll: true })
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PANEL VISIBILITY & DRAG
  // ══════════════════════════════════════════════════════════════════════════
  /* Inline styles must win the cascade against both our stylesheet and any
     page rule targeting #vc-panel, hence setProperty with 'important'. */
  function placePanel(left, top) {
    panelRectCache = null
    panel.style.setProperty('left', `${left}px`, 'important')
    panel.style.setProperty('top', `${top}px`, 'important')
  }

  function showPanel() {
    panelRectCache = null
    /* re-append last so the panel wins z-index ties against late site nodes */
    docRoot().appendChild(panel)
    panel.style.display = 'block'
    promoteToTopLayer(panel)
    if (!panel.dataset.positioned) {
      /* Default position: top-right, safe from most site navbars */
      placePanel(Math.max(8, window.innerWidth - panel.offsetWidth - 16), 16)
      panel.dataset.positioned = '1'
    }
    /* diagnostics for "panel buried under site UI" reports */
    if (POPOVER_OK && !panel.matches(':popover-open')) {
      console.warn('[VideoController] top-layer promotion failed; falling back to z-index stacking')
    }
    if (window.self !== window.top) {
      console.info('[VideoController] panel lives inside an iframe and cannot escape its bounds')
    }
  }

  function hidePanel() {
    const prevVideo = activeVideo
    const restoreTarget = previousFocus
    const hadPanelFocus = panel.contains(document.activeElement)
    previousFocus = null
    panelRectCache = null
    panel.style.display = 'none'
    dropFromTopLayer(panel)
    stopPolling()
    detachListeners()
    activeVideo = null
    userRate = null

    if (hadPanelFocus && vcEnabled) {
      if (restoreTarget === indicator && prevVideo && prevVideo.isConnected) {
        showIndicatorForVideo(prevVideo)
        indicator.focus({ preventScroll: true })
      } else if (
        restoreTarget &&
        restoreTarget !== document.body &&
        restoreTarget.isConnected &&
        typeof restoreTarget.focus === 'function'
      ) {
        restoreTarget.focus({ preventScroll: true })
      }
    }
  }

  /* Tear down all visible UI when the extension is switched off. */
  function disableUI() {
    clearTimeout(indicatorHideTimer)
    indicatorHideTimer = null
    hoveredVideo = null
    hideIndicatorEl()
    if (panel.style.display !== 'none') hidePanel()
  }

  function togglePin() {
    isPinned = !isPinned
    pinBtn.classList.toggle('vc-btn-active', isPinned)
    pinBtn.title = isPinned ? 'Unpin panel (drag enabled when unpinned)' : 'Pin panel'
    pinBtn.setAttribute('aria-label', isPinned ? 'Unpin panel' : 'Pin panel')
    pinBtn.setAttribute('aria-pressed', String(isPinned))
  }

  function handleDragStart(e) {
    if (isPinned || e.target.closest('button')) return
    dragState = {
      startX: e.clientX,
      startY: e.clientY,
      origLeft: panel.offsetLeft,
      origTop: panel.offsetTop,
      panelWidth: panel.offsetWidth,
    }
    panel.classList.add('vc-dragging')
    e.preventDefault()
  }

  function handleDragMove(e) {
    if (!dragState) return
    const dx = e.clientX - dragState.startX
    const dy = e.clientY - dragState.startY
    /* keep at least part of the header on-screen so the panel stays reachable */
    const left = clamp(dragState.origLeft + dx, 60 - dragState.panelWidth, window.innerWidth - 60)
    const top = clamp(dragState.origTop + dy, 0, window.innerHeight - 36)
    placePanel(left, top)
  }

  function handleDragEnd() {
    if (!dragState) return
    dragState = null
    panel.classList.remove('vc-dragging')
  }

  function bindDragEvents() {
    /* Pin toggle – when pinned the panel is not draggable */
    pinBtn.addEventListener('click', togglePin)

    /* Drag-to-move via the header */
    const header = q('#vc-header')
    header.addEventListener('mousedown', handleDragStart)
    document.addEventListener('mousemove', handleDragMove)
    document.addEventListener('mouseup', handleDragEnd)
  }

  function bindPlaybackEvents() {
    playBtn.addEventListener('click', togglePlay)
    muteBtn.addEventListener('click', toggleMute)
    volSlider.addEventListener('input', () => {
      setVolume(parseFloat(volSlider.value))
      updateVolumeUI()
    })
    loopBtn.addEventListener('click', toggleLoop)
  }

  function bindSeekAndSpeedEvents() {
    ;[
      ['#vc-back-large', () => seek(-SEEK_LARGE)],
      ['#vc-back-small', () => seek(-SEEK_SMALL)],
      ['#vc-fwd-small', () => seek(+SEEK_SMALL)],
      ['#vc-fwd-large', () => seek(+SEEK_LARGE)],
      ['#vc-spd-m-c', () => changeSpeed(-SPEED_COARSE)],
      ['#vc-spd-m-f', () => changeSpeed(-SPEED_FINE)],
      ['#vc-spd-rst', () => setSpeed(1)],
      ['#vc-spd-p-f', () => changeSpeed(+SPEED_FINE)],
      ['#vc-spd-p-c', () => changeSpeed(+SPEED_COARSE)],
    ].forEach(([sel, fn]) => q(sel).addEventListener('click', fn))

    presetBtns.forEach((btn) => {
      btn.addEventListener('click', () => setSpeed(btn._parsedSpeed))
    })
  }

  function bindProgressEvents() {
    progressBar.addEventListener('pointerdown', () => {
      scrubbing = true
    })
    document.addEventListener('pointerup', () => {
      scrubbing = false
    })

    progressBar.addEventListener('input', () => {
      seekTo(progressBar.value / 1000)
    })
  }

  function bindModeEvents() {
    q('#vc-fullscreen-btn').addEventListener('click', toggleFullscreen)
    q('#vc-pip-btn').addEventListener('click', togglePiP)
  }

  function bindButtonEvents() {
    bindPlaybackEvents()
    bindSeekAndSpeedEvents()
    bindProgressEvents()
    bindModeEvents()
  }

  function handleFullscreenChange() {
    updateFullscreenBtn()
    if (POPOVER_OK) {
      /* the fullscreen element joins the top layer above us — re-promote */
      if (panel.style.display !== 'none') promoteToTopLayer(panel)
      return
    }
    /* Fallback without Popover API: the top layer only renders children of
       the fullscreen element, so re-parent the panel into it. Skip when the
       video itself is fullscreen — <video> children are not rendered. */
    const fsEl = document.fullscreenElement
    if (fsEl && fsEl !== activeVideo && fsEl.tagName !== 'VIDEO') {
      fsEl.appendChild(panel)
      fsEl.appendChild(indicator)
    } else if (!fsEl) {
      docRoot().appendChild(panel)
      docRoot().appendChild(indicator)
    }
  }

  function handleToggle(e) {
    if (e.target === panel || e.target === indicator) return
    if (panel.style.display !== 'none') promoteToTopLayer(panel)
  }

  function bindGlobalEvents() {
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    document.addEventListener('webkitfullscreenchange', updateFullscreenBtn)

    /* If the site opens its own popover after ours, it stacks above us in the
       top layer. ToggleEvents don't bubble but are visible to a capturing
       listener; re-promote so the panel stays on top. Our own toggles are
       filtered out to avoid recursion. */
    document.addEventListener('toggle', handleToggle, true)
  }

  const KEY_HANDLERS = {
    ' ': () => togglePlay(),
    k: () => togglePlay(),
    ArrowLeft: (e) => seek(e.shiftKey ? -SEEK_LARGE : -SEEK_SMALL),
    ArrowRight: (e) => seek(e.shiftKey ? +SEEK_LARGE : +SEEK_SMALL),
    ArrowUp: () => {
      setVolume((_get(activeVideo, 'volume') || 0) + 0.1)
      updateVolumeUI()
    },
    ArrowDown: () => {
      setVolume((_get(activeVideo, 'volume') || 0) - 0.1)
      updateVolumeUI()
    },
    '>': () => changeSpeed(+SPEED_FINE),
    '<': () => changeSpeed(-SPEED_FINE),
    m: () => toggleMute(),
    f: () => toggleFullscreen(),
    p: () => togglePiP(),
    l: () => toggleLoop(),
    Escape: () => hidePanel(),
  }

  function handleKeydown(e) {
    const IGNORED_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])
    if (panel.style.display === 'none' || !activeVideo) return
    if (e.key === 'Escape' && (panel.contains(e.target) || e.target === indicator)) {
      hidePanel()
      return
    }
    if (IGNORED_TAGS.has(e.target.tagName)) return
    if (e.target.isContentEditable) return
    /* keep native Space/Enter activation on focused panel buttons */
    if (panel.contains(e.target) && (e.key === ' ' || e.key === 'Enter')) return

    const handler = KEY_HANDLERS[e.key]
    if (handler) {
      if (e.key !== 'Escape') {
        e.preventDefault()
      }
      handler(e)
    }
  }

  function bindKeyboardEvents() {
    document.addEventListener('keydown', handleKeydown, true)
  }

  function bindPanelEvents() {
    closeBtn.addEventListener('click', hidePanel)
    bindDragEvents()
    bindButtonEvents()
    bindGlobalEvents()
    bindKeyboardEvents()
  }

  bindPanelEvents()

  // ══════════════════════════════════════════════════════════════════════════
  // HOVER INDICATOR
  //
  // Players usually cover the <video> with overlay divs, so mouseover on the
  // video itself never fires. Instead the pointer is hit-tested against the
  // rects of all known videos, throttled to one check per animation frame.
  // The same check re-runs on scroll so the indicator tracks the video.
  // ══════════════════════════════════════════════════════════════════════════
  function positionIndicator(video) {
    indRectCache = null
    /* viewport coords — the indicator is position: fixed */
    const r = video.getBoundingClientRect()
    const vw = window.innerWidth || document.documentElement.clientWidth
    const vh = window.innerHeight || document.documentElement.clientHeight
    const indSize = 36
    const left = clamp(r.left + 8, 8, Math.max(8, vw - indSize - 8))
    const top = clamp(r.top + 8, 8, Math.max(8, vh - indSize - 8))
    indicator.style.setProperty('left', `${left}px`, 'important')
    indicator.style.setProperty('top', `${top}px`, 'important')
  }

  function pointInRect(x, y, r) {
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  }

  let videoRects = new WeakMap()
  let lastRectsTime = 0
  let panelRectCache = null
  let indRectCache = null

  function videoAtPoint(x, y) {
    const now = performance.now()
    const useCache = now - lastRectsTime < 500

    if (!useCache) {
      lastRectsTime = now
      videoRects = new WeakMap()
    }

    const source = visibilityObserver ? visibleVideos : knownVideos
    for (const v of source) {
      if (!v.isConnected) continue

      let r = videoRects.get(v)
      if (!useCache || !r) {
        r = v.getBoundingClientRect()
        videoRects.set(v, r)
      }

      if (r.width < 48 || r.height < 48) continue /* skip tracking pixels / thumbnails */
      if (pointInRect(x, y, r)) return v
    }
    return null
  }

  function showIndicatorForVideo(video) {
    hoveredVideo = video
    positionIndicator(video)
    clearTimeout(indicatorHideTimer)
    indicatorHideTimer = null
    showIndicatorEl()
  }

  function findVideoForElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return null
    if (knownVideos.has(el)) return el
    const closestVid = el.closest && el.closest('video')
    if (closestVid && knownVideos.has(closestVid)) return closestVid
    const player = el.closest && el.closest('[class*="player" i]')
    if (player) {
      for (const v of connectedVideos()) {
        if (player.contains(v)) return v
      }
    }
    return null
  }

  function intersectsViewport(r) {
    const vw = window.innerWidth || document.documentElement.clientWidth
    const vh = window.innerHeight || document.documentElement.clientHeight
    return r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh
  }

  function firstVisibleVideo() {
    const source = visibilityObserver && visibleVideos.size > 0 ? visibleVideos : connectedVideos()
    for (const v of source) {
      if (!v.isConnected) continue
      const r = v.getBoundingClientRect()
      if (r.width >= 48 && r.height >= 48 && intersectsViewport(r)) return v
    }
    return null
  }

  function updateIndicator(x, y) {
    if (!vcEnabled) return

    if (!panelRectCache) panelRectCache = panel.getBoundingClientRect()
    if (!indRectCache) indRectCache = indicator.getBoundingClientRect()

    const overPanel = panel.style.display !== 'none' && pointInRect(x, y, panelRectCache)
    const overInd = indicator.style.display !== 'none' && pointInRect(x, y, indRectCache)
    const indFocused = document.activeElement === indicator
    const video = overPanel ? null : videoAtPoint(x, y)

    if (video || overInd || indFocused) {
      if (video) {
        hoveredVideo = video
        positionIndicator(video)
      }
      clearTimeout(indicatorHideTimer)
      indicatorHideTimer = null
      showIndicatorEl()
    } else if (indicator.style.display !== 'none' && !indicatorHideTimer) {
      indicatorHideTimer = setTimeout(() => {
        indicatorHideTimer = null
        if (document.activeElement === indicator) return
        hideIndicatorEl()
        hoveredVideo = null
      }, 350)
    }
  }

  let mouseX = -1
  let mouseY = -1
  let indRaf = null

  function scheduleIndicatorUpdate() {
    if (indRaf) return
    indRaf = requestAnimationFrame(() => {
      updateIndicator(mouseX, mouseY)
      indRaf = null
    })
  }

  document.addEventListener(
    'mousemove',
    (e) => {
      mouseX = e.clientX
      mouseY = e.clientY
      scheduleIndicatorUpdate()
    },
    true,
  )

  /* capture: also fires for scrollable containers, not just the window —
     keeps the indicator glued to the video while the page scrolls under
     the pointer, and hides it once the video scrolls away */
  window.addEventListener(
    'scroll',
    () => {
      lastRectsTime = 0
      panelRectCache = null
      indRectCache = null
      scheduleIndicatorUpdate()
    },
    {
      capture: true,
      passive: true,
    },
  )

  function clampPanelToViewport() {
    const margin = 8
    const vw = window.innerWidth || document.documentElement.clientWidth
    const vh = window.innerHeight || document.documentElement.clientHeight
    const rect = panel.getBoundingClientRect()
    const pw = panel.offsetWidth || rect.width
    const ph = panel.offsetHeight || rect.height
    const curLeft = parseFloat(panel.style.left)
    const curTop = parseFloat(panel.style.top)
    const rawLeft = Number.isFinite(curLeft) ? curLeft : rect.left
    const rawTop = Number.isFinite(curTop) ? curTop : rect.top
    const maxLeft = Math.max(margin, vw - pw - margin)
    const maxTop = Math.max(margin, vh - ph - margin)
    placePanel(clamp(rawLeft, margin, maxLeft), clamp(rawTop, margin, maxTop))
  }

  window.addEventListener(
    'resize',
    () => {
      lastRectsTime = 0
      panelRectCache = null
      indRectCache = null
      if (panel.style.display !== 'none') {
        clampPanelToViewport()
      }
    },
    { passive: true },
  )

  indicator.addEventListener('click', (e) => {
    e.stopPropagation()
    const targetVideo =
      hoveredVideo && hoveredVideo.isConnected ? hoveredVideo : firstVisibleVideo()
    if (targetVideo) {
      attachVideo(targetVideo)
      hideIndicatorEl()
    }
  })

  indicator.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      hideIndicatorEl()
      hoveredVideo = null
    }
  })

  document.addEventListener(
    'focusin',
    (e) => {
      if (!vcEnabled || panel.style.display !== 'none') return
      if (e.target === indicator) {
        clearTimeout(indicatorHideTimer)
        indicatorHideTimer = null
        if (!hoveredVideo || !hoveredVideo.isConnected) {
          const v = firstVisibleVideo()
          if (v) {
            hoveredVideo = v
            positionIndicator(v)
          }
        }
        return
      }
      const video = findVideoForElement(e.target)
      if (video) {
        const r = video.getBoundingClientRect()
        if (r.width >= 48 && r.height >= 48 && intersectsViewport(r)) {
          showIndicatorForVideo(video)
        }
      }
    },
    true,
  )

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Tab' || !vcEnabled) return
      if (panel.style.display !== 'none' || indicator.style.display !== 'none') return
      const v = firstVisibleVideo()
      if (v) showIndicatorForVideo(v)
    },
    true,
  )

  // ══════════════════════════════════════════════════════════════════════════
  // VIDEO DETECTION (existing + dynamically inserted)
  // ══════════════════════════════════════════════════════════════════════════
  function registerVideo(video) {
    if (knownVideos.has(video)) return
    knownVideos.add(video)
    if (visibilityObserver) visibilityObserver.observe(video)
    videoIds.set(video, nextVideoId++)
    if (panel.style.display !== 'none') refreshVideoSelector()
  }

  const allVideos = document.getElementsByTagName('video')

  function scanVideos() {
    for (let i = 0, len = allVideos.length; i < len; i++) {
      registerVideo(allVideos[i])
    }
  }

  function handleRemovals() {
    if (pruneVideos()) {
      if (activeVideo && !activeVideo.isConnected) hidePanel()
      else if (panel.style.display !== 'none') refreshVideoSelector()
    }
  }

  const mutObs = new MutationObserver((mutations) => {
    let checkRemovals = false

    const addedElements = new Set()

    for (const m of mutations) {
      /* Ignore mutations of our own UI: rebuilding the selector options
         mutates the panel, which would re-trigger this observer and
         re-rebuild the selector — an infinite loop that freezes the page. */
      if (m.target === panel || panel.contains(m.target)) continue

      for (let i = 0, len = m.addedNodes.length; i < len; i++) {
        const node = m.addedNodes[i]
        if (node.nodeType === Node.ELEMENT_NODE) {
          addedElements.add(node)
        }
      }

      if (m.removedNodes.length > 0) checkRemovals = true
    }

    if (addedElements.size > 0) {
      const knownHas = new Set()
      const knownNotHas = new Set()

      for (const node of addedElements) {
        let hasAddedAncestor = false
        let p = node.parentNode

        while (p) {
          if (addedElements.has(p) || knownHas.has(p)) {
            hasAddedAncestor = true
            break
          }
          if (knownNotHas.has(p)) {
            break
          }
          p = p.parentNode
        }

        let p2 = node.parentNode
        const targetSet = hasAddedAncestor ? knownHas : knownNotHas
        while (p2 !== p) {
          targetSet.add(p2)
          p2 = p2.parentNode
        }

        if (!hasAddedAncestor) {
          if (node.tagName === 'VIDEO') {
            registerVideo(node)
          } else {
            const vids = node.getElementsByTagName('video')
            for (let j = 0, vLen = vids.length; j < vLen; j++) {
              registerVideo(vids[j])
            }
          }
        }
      }
    }

    if (checkRemovals) {
      handleRemovals()
    }
  })

  mutObs.observe(document.documentElement, { childList: true, subtree: true })
  scanVideos()

  // ══════════════════════════════════════════════════════════════════════════
  // POPUP CONNECTION (for popup.js)
  //
  // The popup opens a Port to every frame in the tab (tabs.connect without a
  // frameId). Each frame reports its videos over the port as soon as the
  // popup connects; OPEN_VIDEO is broadcast to all frames and filtered by
  // FRAME_TOKEN so exactly one frame acts on it.
  // ══════════════════════════════════════════════════════════════════════════
  function videoSummaries() {
    return connectedVideos().map((v) => ({
      id: videoIds.get(v),
      frameToken: FRAME_TOKEN,
      src: normalizeLabel((v.currentSrc || '').split('/').pop().split('?')[0]).slice(0, 60),
      title: (normalizeLabel(v.title) || normalizeLabel(v.getAttribute('aria-label'))).slice(0, 60),
      duration: _get(v, 'duration') || 0,
      paused: _get(v, 'paused'),
    }))
  }

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'vc-popup') return

    const videos = videoSummaries()
    console.info(`[VideoController] popup connected; reporting ${videos.length} video(s)`)
    if (videos.length) port.postMessage({ type: 'VIDEOS', videos })

    port.onMessage.addListener((msg) => {
      if (msg.type !== 'OPEN_VIDEO' || msg.frameToken !== FRAME_TOKEN) return
      const v = connectedVideos().find((x) => videoIds.get(x) === msg.id)
      if (v) attachVideo(v)
    })
  })

  // ══════════════════════════════════════════════════════════════════════════
  // ENABLE / DISABLE SWITCH
  //
  // State lives in chrome.storage.local so it is shared across all tabs and
  // frames and survives reloads. The popup writes it; every frame reacts live
  // via onChanged, so toggling takes effect without a page refresh.
  // ══════════════════════════════════════════════════════════════════════════
  function applyEnabled(enabled) {
    vcEnabled = enabled !== false
    if (!vcEnabled) disableUI()
  }

  if (chrome.storage && chrome.storage.local) {
    chrome.storage.local.get({ vcEnabled: true }, (res) => {
      if (chrome.runtime.lastError) return
      applyEnabled(res.vcEnabled)
    })
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.vcEnabled) applyEnabled(changes.vcEnabled.newValue)
    })
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      _get,
      _set,
      clamp,
      roundRate,
      pointInRect,
      setSpeed,
      changeSpeed,
      seekTo,
      _setActiveVideo: (v) => {
        activeVideo = v
      },
      _getUserRate: () => userRate,
      seek,
      togglePiP,
      togglePlay,
      setVolume,
      updateSpeedUI,
      updateVolumeUI,
      toggleMute,
      toggleLoop,
      toggleFullscreen,
      attachVideo,
      hidePanel,
      showIndicatorEl,
      hideIndicatorEl,
      _getIndicator: () => indicator,
      scheduleIndicatorUpdate,
      _setMouse: (x, y) => {
        mouseX = x
        mouseY = y
      },
      _getIndRaf: () => indRaf,
      _setIndRaf: (v) => {
        indRaf = v
      },
      updateIndicator,
      updateLoopBtn,
      applyEnabled,
      promoteToTopLayer,
      safeHidePopover,
      videoSummaries,
      scanVideos,
      FRAME_TOKEN,
    }
  }
})()
