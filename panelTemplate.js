const VC_PANEL_TEMPLATE = `
    <div id="vc-header">
      <span id="vc-title">🎬 Video Controller</span>
      <div id="vc-header-btns">
        <button type="button" id="vc-pin-btn"   class="vc-icon-btn" title="Pin / unpin panel" aria-label="Pin panel" aria-pressed="false">📌</button>
        <button type="button" id="vc-close-btn" class="vc-icon-btn" title="Close panel" aria-label="Close panel">✕</button>
      </div>
    </div>
    <div id="vc-body">

      <!-- Video selector (visible only when multiple videos exist) -->
      <div id="vc-selector-row" class="vc-row" style="display:none">
        <label class="vc-label" for="vc-video-sel">Video</label>
        <select id="vc-video-sel"></select>
      </div>

      <!-- Time / speed info bar -->
      <div id="vc-info-row" class="vc-row">
        <span id="vc-time-display">–:–– / –:––</span>
        <span id="vc-speed-badge" title="Current playback speed">1.00×</span>
      </div>

      <!-- Seek / progress bar -->
      <div id="vc-progress-wrap">
        <input type="range" id="vc-progress" min="0" max="1000" value="0" step="1"
               title="Seek — drag to jump" aria-label="Seek">
      </div>

      <!-- Playback controls -->
      <div class="vc-row vc-center">
        <button type="button" class="vc-btn" id="vc-back-large"></button>
        <button type="button" class="vc-btn" id="vc-back-small"></button>
        <button type="button" class="vc-btn vc-btn-main" id="vc-play-pause" title="Play / Pause (Space)" aria-label="Play">▶</button>
        <button type="button" class="vc-btn" id="vc-fwd-small"></button>
        <button type="button" class="vc-btn" id="vc-fwd-large"></button>
      </div>

      <!-- Speed fine-tune -->
      <div class="vc-row vc-center">
        <span class="vc-label">Speed</span>
        <button type="button" class="vc-btn" id="vc-spd-m-c"></button>
        <button type="button" class="vc-btn" id="vc-spd-m-f"></button>
        <button type="button" class="vc-btn" id="vc-spd-rst" title="Reset to 1×" aria-label="Reset speed to 1×">1×</button>
        <button type="button" class="vc-btn" id="vc-spd-p-f"></button>
        <button type="button" class="vc-btn" id="vc-spd-p-c"></button>
      </div>

      <!-- Speed presets -->
      <div class="vc-row vc-wrap" id="vc-presets-row">
      </div>

      <!-- Volume -->
      <div class="vc-row vc-center">
        <button type="button" class="vc-btn vc-icon-btn" id="vc-mute-btn" title="Mute / Unmute (M)" aria-label="Mute" aria-pressed="false">🔊</button>
        <input type="range" id="vc-vol-slider" min="0" max="1" value="1" step="0.02"
               title="Volume" aria-label="Volume">
        <span id="vc-vol-display">100%</span>
      </div>

      <!-- Extra controls -->
      <div class="vc-row vc-center">
        <button type="button" class="vc-btn" id="vc-fullscreen-btn" title="Toggle Fullscreen (F)" aria-pressed="false">⛶ Full</button>
        <button type="button" class="vc-btn" id="vc-pip-btn"        title="Picture in Picture (P)" aria-pressed="false">⧉ PiP</button>
        <button type="button" class="vc-btn" id="vc-loop-btn"       title="Toggle Loop (L)" aria-pressed="false">↺ Loop</button>
      </div>

    </div>
`

// Expose to content.js (and to tests under module systems)
if (typeof window !== 'undefined') {
  window.VC_PANEL_TEMPLATE = VC_PANEL_TEMPLATE
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { VC_PANEL_TEMPLATE }
}
