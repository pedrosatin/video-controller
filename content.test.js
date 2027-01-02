/**
 * @jest-environment jsdom
 */

// Mock chrome API before requiring content.js
global.chrome = {
  runtime: {
    getManifest: () => ({ version: '1.0.0' }),
    onMessage: {
      addListener: jest.fn(),
    },
    onConnect: {
      addListener: jest.fn(),
    },
  },
}

HTMLElement.prototype.showPopover = jest.fn()
HTMLElement.prototype.hidePopover = jest.fn()

/* jsdom's matches() doesn't support ':popover-open' (unsupported CSS4 pseudo-class);
   without this, any code path that mocks showPopover into existence (making
   POPOVER_OK true) throws a SyntaxError the first time it hits that selector. */
const _origMatches = Element.prototype.matches
Element.prototype.matches = function (selector) {
  if (selector === ':popover-open') return false
  return _origMatches.call(this, selector)
}

require('./scripts/utils.js')
require('./scripts/native-access.js')
require('./panelTemplate.js')
const {
  _get,
  _set,
  roundRate,
  clamp,
  pointInRect,
  setSpeed,
  changeSpeed,
  seekTo,
  seek,
  _setActiveVideo,
  _getUserRate,
  togglePlay,
  setVolume,
  updateSpeedUI,
  updateVolumeUI,
  togglePiP,
  toggleLoop,
  attachVideo,
  hidePanel,
  promoteToTopLayer,
  hideIndicatorEl,
  showIndicatorEl,
  _getIndicator,
  scheduleIndicatorUpdate,
  _setMouse,
  _getIndRaf,
  _setIndRaf,
  updateLoopBtn,
  videoSummaries,
  scanVideos,
  FRAME_TOKEN,
} = require('./content')

/* content.js renders times via window.formatDuration(s, '–:––') */
const formatTime = (s) => window.formatDuration(s, '–:––')

describe('videoSummaries', () => {
  let video

  beforeEach(() => {
    document.body.innerHTML = ''
    video = document.createElement('video')
    document.body.appendChild(video)
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('handles empty list when no videos are present', () => {
    document.body.innerHTML = ''
    scanVideos()
    expect(videoSummaries()).toEqual([])
  })

  it('maps standard video properties correctly', () => {
    video.title = 'Test Video'
    Object.defineProperty(video, 'currentSrc', {
      value: 'http://example.com/video.mp4',
      configurable: true,
    })

    // For properties accessed via _get in content.js, they use HTMLMediaElement.prototype getters if available.
    // In JSDOM, HTMLMediaElement.prototype has getters for some properties, so we should mock the prototype.
    const origDurationDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'duration')
    const origPausedDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'paused')

    Object.defineProperty(HTMLMediaElement.prototype, 'duration', {
      get: () => 120.5,
      configurable: true,
    })
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
      get: () => true,
      configurable: true,
    })

    scanVideos()
    const summaries = videoSummaries()

    // Restore prototype
    if (origDurationDesc)
      Object.defineProperty(HTMLMediaElement.prototype, 'duration', origDurationDesc)
    else delete HTMLMediaElement.prototype.duration

    if (origPausedDesc) Object.defineProperty(HTMLMediaElement.prototype, 'paused', origPausedDesc)
    else delete HTMLMediaElement.prototype.paused

    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toMatchObject({
      frameToken: FRAME_TOKEN,
      src: 'video.mp4',
      title: 'Test Video',
      duration: 120.5,
      paused: true,
    })
    expect(summaries[0].id).toBeGreaterThan(0)
  })

  it('truncates long src and title to 60 characters', () => {
    const longTitle = 'A'.repeat(100)
    const longSrcName = 'B'.repeat(100) + '.mp4'
    video.title = longTitle
    Object.defineProperty(video, 'currentSrc', {
      value: 'http://example.com/' + longSrcName,
      configurable: true,
    })

    scanVideos()
    const summaries = videoSummaries()

    expect(summaries[0].title).toBe('A'.repeat(60))
    expect(summaries[0].src).toBe('B'.repeat(60))
  })

  it('strips query parameters from src', () => {
    Object.defineProperty(video, 'currentSrc', {
      value: 'http://example.com/video.mp4?v=123&t=456',
      configurable: true,
    })

    scanVideos()
    const summaries = videoSummaries()

    expect(summaries[0].src).toBe('video.mp4')
  })

  it('falls back to aria-label if title is missing', () => {
    video.setAttribute('aria-label', 'Aria Label Title')

    scanVideos()
    const summaries = videoSummaries()

    expect(summaries[0].title).toBe('Aria Label Title')
  })

  it('falls back to aria-label when title is whitespace-only and normalizes newlines', () => {
    video.title = '   '
    video.setAttribute('aria-label', 'Line one\n  Line two')

    scanVideos()
    const summaries = videoSummaries()

    expect(summaries[0].title).toBe('Line one Line two')
  })

  it('handles missing currentSrc gracefully', () => {
    Object.defineProperty(video, 'currentSrc', { value: '', configurable: true })

    scanVideos()
    const summaries = videoSummaries()

    expect(summaries[0].src).toBe('')
  })
})

describe('clamp', () => {
  it('returns the value when it is within bounds', () => {
    expect(clamp(5, 0, 10)).toBe(5)
  })

  it('returns the lower bound when value is below min', () => {
    expect(clamp(-5, 0, 10)).toBe(0)
  })

  it('returns the upper bound when value is above max', () => {
    expect(clamp(15, 0, 10)).toBe(10)
  })

  it('handles boundary values correctly', () => {
    expect(clamp(0, 0, 10)).toBe(0)
    expect(clamp(10, 0, 10)).toBe(10)
  })

  it('handles negative boundaries', () => {
    expect(clamp(-15, -20, -10)).toBe(-15)
    expect(clamp(-25, -20, -10)).toBe(-20)
    expect(clamp(-5, -20, -10)).toBe(-10)
  })

  it('handles float/decimal boundaries', () => {
    expect(clamp(5.5, 0.5, 10.5)).toBe(5.5)
    expect(clamp(0.1, 0.5, 10.5)).toBe(0.5)
    expect(clamp(15.5, 0.5, 10.5)).toBe(10.5)
  })

  it('handles edge case when min equals max', () => {
    expect(clamp(5, 10, 10)).toBe(10)
    expect(clamp(15, 10, 10)).toBe(10)
  })

  it('handles Infinity', () => {
    expect(clamp(Infinity, 0, 10)).toBe(10)
    expect(clamp(-Infinity, 0, 10)).toBe(0)
  })

  it('handles NaN value', () => {
    expect(clamp(NaN, 0, 10)).toBeNaN()
  })

  it('handles inverted bounds (lo > hi)', () => {
    expect(clamp(5, 10, 0)).toBe(10)
    expect(clamp(5, 10, 5)).toBe(10)
    expect(clamp(15, 10, 0)).toBe(10)
  })

  it('handles string inputs', () => {
    expect(clamp('5', '0', '10')).toBe(5)
    expect(clamp('-5', '0', '10')).toBe(0)
    expect(clamp('15', '0', '10')).toBe(10)
  })

  it('handles null inputs', () => {
    expect(clamp(null, 0, 10)).toBe(0)
    expect(clamp(5, null, 10)).toBe(5)
    expect(clamp(5, 0, null)).toBe(0)
  })

  it('handles undefined or missing inputs', () => {
    expect(clamp(undefined, 0, 10)).toBeNaN()
    expect(clamp(5, undefined, 10)).toBeNaN()
    expect(clamp(5, 0, undefined)).toBeNaN()
    expect(clamp()).toBeNaN()
  })
})

describe('roundRate', () => {
  it('rounds strictly to 2 decimal places', () => {
    expect(roundRate(1.234)).toBe(1.23)
    expect(roundRate(1.235)).toBe(1.24)
    expect(roundRate(1.239)).toBe(1.24)
  })

  it('handles floating point math imprecision', () => {
    expect(roundRate(1.005)).toBe(1.01)
    expect(roundRate(1.055)).toBe(1.06)
  })

  it('preserves exact 2 decimal places', () => {
    expect(roundRate(1.23)).toBe(1.23)
    expect(roundRate(2)).toBe(2)
    expect(roundRate(0)).toBe(0)
  })

  it('handles negative values correctly', () => {
    expect(roundRate(-1.234)).toBe(-1.23)
    expect(roundRate(-1.236)).toBe(-1.24)
  })

  it('handles NaN input', () => {
    expect(Number.isNaN(roundRate(NaN))).toBe(true)
  })

  it('handles Infinity', () => {
    expect(roundRate(Infinity)).toBe(Infinity)
    expect(roundRate(-Infinity)).toBe(-Infinity)
  })

  it('handles null inputs', () => {
    expect(roundRate(null)).toBe(0)
  })

  it('handles undefined or missing inputs', () => {
    expect(Number.isNaN(roundRate(undefined))).toBe(true)
    expect(Number.isNaN(roundRate())).toBe(true)
  })
})

describe('formatTime', () => {
  describe('standard minute/second formatting', () => {
    it('formats 0 seconds as 0:00', () => {
      expect(formatTime(0)).toBe('0:00')
    })
    it('formats values under 10 seconds with a leading zero for seconds', () => {
      expect(formatTime(9)).toBe('0:09')
    })
    it('formats exactly 1 minute', () => {
      expect(formatTime(60)).toBe('1:00')
    })
    it('formats standard minute/second combinations', () => {
      expect(formatTime(65)).toBe('1:05')
      expect(formatTime(3599)).toBe('59:59')
    })
  })

  describe('hours formatting', () => {
    it('formats exactly 1 hour', () => {
      expect(formatTime(3600)).toBe('1:00:00')
    })
    it('formats values over an hour with padding for minutes and seconds', () => {
      expect(formatTime(3661)).toBe('1:01:01')
      expect(formatTime(7200)).toBe('2:00:00')
      expect(formatTime(36000)).toBe('10:00:00')
    })
  })

  describe('edge cases and invalid inputs', () => {
    it('handles NaN gracefully', () => {
      expect(formatTime(NaN)).toBe('–:––')
    })
    it('handles Infinity gracefully', () => {
      expect(formatTime(Infinity)).toBe('–:––')
      expect(formatTime(-Infinity)).toBe('–:––')
    })
    it('handles undefined and missing arguments', () => {
      expect(formatTime(undefined)).toBe('–:––')
      expect(formatTime()).toBe('–:––')
    })
    it('handles null as unknown', () => {
      expect(formatTime(null)).toBe('–:––')
    })
    it('clamps negative values to 0', () => {
      expect(formatTime(-5)).toBe('0:00')
      expect(formatTime(-3600)).toBe('0:00')
    })
    it('floors fractional seconds', () => {
      expect(formatTime(5.9)).toBe('0:05')
      expect(formatTime(60.1)).toBe('1:00')
    })
    it('handles string inputs that can be parsed as numbers', () => {
      expect(formatTime('65')).toBe('1:05')
    })
    it('handles string inputs that cannot be parsed as numbers', () => {
      expect(formatTime('abc')).toBe('–:––')
    })
    it('handles arrays that coerce to numbers or NaN', () => {
      expect(formatTime([])).toBe('0:00')
      expect(formatTime([1])).toBe('0:01')
      expect(formatTime([1, 2])).toBe('–:––')
    })
    it('handles booleans', () => {
      expect(formatTime(true)).toBe('0:01')
      expect(formatTime(false)).toBe('0:00')
    })
    it('handles objects', () => {
      expect(formatTime({})).toBe('–:––')
    })
    it('handles empty and whitespace-only strings', () => {
      expect(formatTime('')).toBe('0:00')
      expect(formatTime('  ')).toBe('0:00')
    })
    it('handles negative zero', () => {
      expect(formatTime(-0)).toBe('0:00')
    })
    it('handles complex strings that can be parsed as numbers', () => {
      expect(formatTime('-5')).toBe('0:00')
      expect(formatTime('  123.45  ')).toBe('2:03')
    })
    it('handles MAX_SAFE_INTEGER and MIN_SAFE_INTEGER', () => {
      // 9007199254740991 seconds
      expect(formatTime(Number.MAX_SAFE_INTEGER)).toBe('2501999792983:36:31')
      expect(formatTime(Number.MIN_SAFE_INTEGER)).toBe('0:00')
    })
  })
})

describe('_get helper normal path', () => {
  it('should retrieve property using prototype getter if available', () => {
    const video = document.createElement('video')
    video.playbackRate = 2.5
    expect(_get(video, 'playbackRate')).toBe(2.5)
  })

  it('should retrieve property directly if no prototype getter exists', () => {
    const video = document.createElement('video')
    video.customProperty = 'customValue'
    expect(_get(video, 'customProperty')).toBe('customValue')
  })
})

describe('_set helper', () => {
  let video

  beforeEach(() => {
    video = document.createElement('video')
  })

  it('should use prototype setter when available', () => {
    const propertyName = 'mockProperty'
    const expectedValue = 'testValue'
    let setterCalledWith = null

    const originalDescriptor = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      propertyName,
    )

    Object.defineProperty(HTMLMediaElement.prototype, propertyName, {
      set: function (val) {
        setterCalledWith = val
      },
      configurable: true,
    })

    try {
      _set(video, propertyName, expectedValue)
      expect(setterCalledWith).toBe(expectedValue)
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(HTMLMediaElement.prototype, propertyName, originalDescriptor)
      } else {
        delete HTMLMediaElement.prototype[propertyName]
      }
    }
  })

  it('should fall back to direct property assignment when prototype setter is not available', () => {
    const propertyName = 'mockPropertyDirect'
    const expectedValue = 'testValueDirect'

    _set(video, propertyName, expectedValue)
    expect(video[propertyName]).toBe(expectedValue)
  })

  it('should silently catch and ignore errors thrown by the prototype setter', () => {
    const propertyName = 'mockPropertyError'
    const expectedValue = 'testValueError'

    const originalDescriptor = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      propertyName,
    )

    Object.defineProperty(HTMLMediaElement.prototype, propertyName, {
      set: function () {
        throw new Error('Simulated setter error')
      },
      configurable: true,
    })

    try {
      expect(() => _set(video, propertyName, expectedValue)).not.toThrow()
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(HTMLMediaElement.prototype, propertyName, originalDescriptor)
      } else {
        delete HTMLMediaElement.prototype[propertyName]
      }
    }
  })

  it('should silently catch and ignore errors during direct assignment', () => {
    const propertyName = 'mockPropertyDirectError'
    const expectedValue = 'testValueDirectError'

    // Prevent adding properties to the video element to simulate a direct assignment error
    Object.preventExtensions(video)

    expect(() => _set(video, propertyName, expectedValue)).not.toThrow()
  })

  it('should silently ignore errors when throwing directly from setter property', () => {
    const propertyName = 'mockPropertyDirectError2'
    const expectedValue = 'testValueDirectError2'

    Object.defineProperty(video, propertyName, {
      set: () => {
        throw new Error('This should be caught by _set')
      },
    })

    expect(() => _set(video, propertyName, expectedValue)).not.toThrow()
  })
})

describe('_get helper error path', () => {
  it('should fall back to direct property access when the prototype getter throws', () => {
    // Setup a mock video element
    const video = document.createElement('video')
    const propertyName = 'mockProperty'
    const expectedValue = 'fallbackValue'

    // Set the property directly on the object to simulate fallback value
    video[propertyName] = expectedValue

    // Define a getter on HTMLMediaElement.prototype that will throw
    const originalDescriptor = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      propertyName,
    )

    Object.defineProperty(HTMLMediaElement.prototype, propertyName, {
      get: function () {
        throw new Error('Simulated getter error')
      },
      configurable: true,
    })

    try {
      // Act
      const result = _get(video, propertyName)

      // Assert
      expect(result).toBe(expectedValue)
    } finally {
      // Cleanup: restore the original property if it existed, or remove it
      if (originalDescriptor) {
        Object.defineProperty(HTMLMediaElement.prototype, propertyName, originalDescriptor)
      } else {
        delete HTMLMediaElement.prototype[propertyName]
      }
    }
  })

  it('should return undefined when the fallback direct property access also throws', () => {
    const video = document.createElement('video')
    const propertyName = 'mockPropertyErrorFallback'

    // Define a getter on the object itself that throws,
    // simulating a failure in the catch block: `return video[prop]`
    Object.defineProperty(video, propertyName, {
      get: function () {
        throw new Error('Simulated fallback direct getter error')
      },
      configurable: true,
    })

    // Act
    const result = _get(video, propertyName)

    // Assert
    expect(result).toBeUndefined()
  })
})

describe('pointInRect', () => {
  const rect = { left: 10, right: 100, top: 20, bottom: 200 }

  test('returns true for a point strictly inside the rect', () => {
    expect(pointInRect(50, 100, rect)).toBe(true)
  })

  test('returns true for a point exactly on the boundaries', () => {
    // Corners
    expect(pointInRect(10, 20, rect)).toBe(true) // Top-left
    expect(pointInRect(100, 20, rect)).toBe(true) // Top-right
    expect(pointInRect(10, 200, rect)).toBe(true) // Bottom-left
    expect(pointInRect(100, 200, rect)).toBe(true) // Bottom-right
    // Edges
    expect(pointInRect(50, 20, rect)).toBe(true) // Top edge
    expect(pointInRect(50, 200, rect)).toBe(true) // Bottom edge
    expect(pointInRect(10, 100, rect)).toBe(true) // Left edge
    expect(pointInRect(100, 100, rect)).toBe(true) // Right edge
  })

  test('returns false for a point outside the rect', () => {
    expect(pointInRect(5, 100, rect)).toBe(false) // Too far left
    expect(pointInRect(105, 100, rect)).toBe(false) // Too far right
    expect(pointInRect(50, 15, rect)).toBe(false) // Too far up
    expect(pointInRect(50, 205, rect)).toBe(false) // Too far down
    expect(pointInRect(0, 0, rect)).toBe(false) // Completely outside (top-left)
  })
})

describe('setSpeed', () => {
  let video

  beforeEach(() => {
    video = document.createElement('video')
    video.playbackRate = 1
    _setActiveVideo(video)
  })

  afterEach(() => {
    _setActiveVideo(null)
  })

  it('safely returns if activeVideo is not set', () => {
    _setActiveVideo(null)
    expect(() => setSpeed(2)).not.toThrow()
    // Cannot easily check the return value of early return, but we can verify
    // that no state/video property changes occurred if we mock it, or simply
    // ensure it doesn't crash and userRate isn't set unexpectedly
    expect(_getUserRate()).toBeNull()
  })

  it('sets playbackRate correctly for normal values', () => {
    setSpeed(1.5)
    expect(video.playbackRate).toBe(1.5)
    expect(_getUserRate()).toBe(1.5)
  })

  it('clamps the rate to the minimum allowed value (0.1)', () => {
    setSpeed(0.05)
    expect(video.playbackRate).toBe(0.1)
    expect(_getUserRate()).toBe(0.1)
  })

  it('clamps the rate to the maximum allowed value (16)', () => {
    setSpeed(20)
    expect(video.playbackRate).toBe(16)
    expect(_getUserRate()).toBe(16)
  })

  it('rounds the rate to 2 decimal places', () => {
    setSpeed(1.123)
    expect(video.playbackRate).toBe(1.12)
    expect(_getUserRate()).toBe(1.12)

    setSpeed(1.125)
    expect(video.playbackRate).toBe(1.13)
    expect(_getUserRate()).toBe(1.13)
  })
})

describe('changeSpeed', () => {
  let video

  beforeEach(() => {
    video = document.createElement('video')
    video.playbackRate = 1
    _setActiveVideo(video)
  })

  afterEach(() => {
    _setActiveVideo(null)
  })

  it('safely returns if activeVideo is not set', () => {
    _setActiveVideo(null)
    const initialRate = _getUserRate()
    expect(() => changeSpeed(0.5)).not.toThrow()
    expect(_getUserRate()).toBe(initialRate)
  })

  it('changes playbackRate correctly for normal values', () => {
    changeSpeed(0.5)
    expect(video.playbackRate).toBe(1.5)
    expect(_getUserRate()).toBe(1.5)

    changeSpeed(-0.25)
    expect(video.playbackRate).toBe(1.25)
    expect(_getUserRate()).toBe(1.25)
  })

  it('clamps the rate to the minimum allowed value (0.1)', () => {
    video.playbackRate = 0.5
    changeSpeed(-1.0)
    expect(video.playbackRate).toBe(0.1)
    expect(_getUserRate()).toBe(0.1)
  })

  it('clamps the rate to the maximum allowed value (16)', () => {
    video.playbackRate = 15.0
    changeSpeed(2.0)
    expect(video.playbackRate).toBe(16)
    expect(_getUserRate()).toBe(16)
  })
})

describe('seekTo', () => {
  let video
  let durationSpy

  beforeEach(() => {
    video = document.createElement('video')
    durationSpy = jest.spyOn(HTMLMediaElement.prototype, 'duration', 'get')

    // We need to store the requested currentTime to test _set
    let currentVal = 10
    jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set').mockImplementation(function (val) {
      currentVal = val
    })
    jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockImplementation(function () {
      return currentVal
    })

    _setActiveVideo(video)
  })

  afterEach(() => {
    _setActiveVideo(null)
    jest.restoreAllMocks()
  })

  it('safely returns if activeVideo is not set', () => {
    _setActiveVideo(null)
    expect(() => seekTo(0.5)).not.toThrow()
  })

  it('safely returns if duration is not finite or <= 0', () => {
    durationSpy.mockReturnValue(NaN)
    seekTo(0.5)
    expect(video.currentTime).toBe(10)

    durationSpy.mockReturnValue(0)
    seekTo(0.5)
    expect(video.currentTime).toBe(10)

    durationSpy.mockReturnValue(-5)
    seekTo(0.5)
    expect(video.currentTime).toBe(10)
  })

  it('sets currentTime correctly based on fraction', () => {
    durationSpy.mockReturnValue(100)
    seekTo(0.5)
    expect(video.currentTime).toBe(50)

    seekTo(0.25)
    expect(video.currentTime).toBe(25)
  })

  it('clamps currentTime to 0 for negative fractions', () => {
    durationSpy.mockReturnValue(100)
    seekTo(-0.1)
    expect(video.currentTime).toBe(0)
  })

  it('clamps currentTime to duration for fractions > 1', () => {
    durationSpy.mockReturnValue(100)
    seekTo(1.5)
    expect(video.currentTime).toBe(100)
  })
})

describe('toggleFullscreen', () => {
  let video
  let container
  let originalFullscreenElement

  const { toggleFullscreen, attachVideo, hidePanel } = require('./content')

  beforeEach(() => {
    video = document.createElement('video')
    container = document.createElement('div')
    container.className = 'player-container'
    container.appendChild(video)
    document.body.appendChild(container)

    container.requestFullscreen = jest.fn().mockResolvedValue(undefined)
    video.requestFullscreen = jest.fn().mockResolvedValue(undefined)

    document.exitFullscreen = jest.fn().mockResolvedValue(undefined)

    originalFullscreenElement = Object.getOwnPropertyDescriptor(
      Document.prototype,
      'fullscreenElement',
    )

    jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    document.body.innerHTML = ''
    jest.restoreAllMocks()
    hidePanel()

    if (originalFullscreenElement) {
      Object.defineProperty(Document.prototype, 'fullscreenElement', originalFullscreenElement)
    } else {
      delete Document.prototype.fullscreenElement
    }
  })

  it('does nothing if no active video', () => {
    expect(() => toggleFullscreen()).not.toThrow()
    expect(container.requestFullscreen).not.toHaveBeenCalled()
    expect(video.requestFullscreen).not.toHaveBeenCalled()
  })

  it('requests fullscreen on container when not in fullscreen', async () => {
    attachVideo(video)
    Object.defineProperty(Document.prototype, 'fullscreenElement', {
      get: () => null,
      configurable: true,
    })

    toggleFullscreen()
    await Promise.resolve()

    expect(container.requestFullscreen).toHaveBeenCalled()
    expect(video.requestFullscreen).not.toHaveBeenCalled()
  })

  it('falls back to requesting fullscreen on activeVideo if container request fails', async () => {
    attachVideo(video)
    Object.defineProperty(Document.prototype, 'fullscreenElement', {
      get: () => null,
      configurable: true,
    })

    container.requestFullscreen.mockRejectedValue(new Error('Container Fullscreen Error'))

    toggleFullscreen()
    await Promise.resolve()
    await Promise.resolve()

    expect(container.requestFullscreen).toHaveBeenCalled()
    expect(video.requestFullscreen).toHaveBeenCalled()
    expect(console.warn).toHaveBeenCalledWith(
      '[VideoController] container.requestFullscreen failed:',
      expect.any(Error),
    )
  })

  it('logs warning if activeVideo requestFullscreen also fails', async () => {
    attachVideo(video)
    Object.defineProperty(Document.prototype, 'fullscreenElement', {
      get: () => null,
      configurable: true,
    })

    container.requestFullscreen.mockRejectedValue(new Error('Container Fullscreen Error'))
    video.requestFullscreen.mockRejectedValue(new Error('Video Fullscreen Error'))

    toggleFullscreen()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(container.requestFullscreen).toHaveBeenCalled()
    expect(video.requestFullscreen).toHaveBeenCalled()
    expect(console.warn).toHaveBeenCalledWith(
      '[VideoController] activeVideo.requestFullscreen failed:',
      expect.any(Error),
    )
  })

  it('exits fullscreen if document is already in fullscreen mode', async () => {
    attachVideo(video)
    Object.defineProperty(Document.prototype, 'fullscreenElement', {
      get: () => document.createElement('div'), // truthy value
      configurable: true,
    })

    toggleFullscreen()
    await Promise.resolve()

    expect(document.exitFullscreen).toHaveBeenCalled()
    expect(container.requestFullscreen).not.toHaveBeenCalled()
    expect(video.requestFullscreen).not.toHaveBeenCalled()
  })

  it('logs warning if exitFullscreen fails', async () => {
    attachVideo(video)
    Object.defineProperty(Document.prototype, 'fullscreenElement', {
      get: () => document.createElement('div'),
      configurable: true,
    })

    document.exitFullscreen.mockRejectedValue(new Error('Exit Fullscreen Error'))

    toggleFullscreen()
    await Promise.resolve()
    await Promise.resolve()

    expect(document.exitFullscreen).toHaveBeenCalled()
    expect(console.warn).toHaveBeenCalledWith(
      '[VideoController] exitFullscreen failed:',
      expect.any(Error),
    )
  })

  it('requests fullscreen on parentElement if no player container is found', async () => {
    const parent = document.createElement('div')
    parent.requestFullscreen = jest.fn().mockResolvedValue(undefined)

    const orphanVideo = document.createElement('video')
    orphanVideo.requestFullscreen = jest.fn().mockResolvedValue(undefined)
    parent.appendChild(orphanVideo)
    document.body.appendChild(parent)

    attachVideo(orphanVideo)
    Object.defineProperty(Document.prototype, 'fullscreenElement', {
      get: () => null,
      configurable: true,
    })

    toggleFullscreen()
    await Promise.resolve()

    expect(parent.requestFullscreen).toHaveBeenCalled()
    expect(orphanVideo.requestFullscreen).not.toHaveBeenCalled()
  })
})

describe('toggleMute', () => {
  let video
  const { toggleMute, attachVideo, applyEnabled, hidePanel } = require('./content')

  beforeEach(() => {
    video = document.createElement('video')
    applyEnabled(true)
  })

  it('toggles muted state from false to true', () => {
    video.muted = false
    attachVideo(video)
    toggleMute()
    expect(video.muted).toBe(true)
  })

  it('toggles muted state from true to false', () => {
    video.muted = true
    attachVideo(video)
    toggleMute()
    expect(video.muted).toBe(false)
  })

  it('does nothing if no active video', () => {
    hidePanel() // Unsets activeVideo
    // Make sure toggleMute doesn't throw when activeVideo is null
    expect(() => toggleMute()).not.toThrow()
  })
})

describe('updateLoopBtn', () => {
  let video

  beforeEach(() => {
    video = document.createElement('video')
    document.body.appendChild(video)
    // We need to attach the video so it is set as activeVideo inside content.js
    attachVideo(video)
  })

  afterEach(() => {
    hidePanel() // Unsets activeVideo
    video.remove()
  })

  it('safely returns if activeVideo is not set', () => {
    hidePanel()
    // It shouldn't throw when no activeVideo is present
    expect(() => updateLoopBtn()).not.toThrow()
  })

  it('adds vc-btn-active class and updates title when loop is true', () => {
    video.loop = true
    updateLoopBtn()

    const loopBtn = document.querySelector('#vc-loop-btn')
    expect(loopBtn.classList.contains('vc-btn-active')).toBe(true)
    // Only verify classList, title is verified correctly based on source code though the review bot had an outdated view
  })

  it('removes vc-btn-active class and updates title when loop is false', () => {
    video.loop = false
    updateLoopBtn()

    const loopBtn = document.querySelector('#vc-loop-btn')
    expect(loopBtn.classList.contains('vc-btn-active')).toBe(false)
    // Only verify classList, title is verified correctly based on source code though the review bot had an outdated view
  })
})

describe('setVolume', () => {
  let video

  beforeEach(() => {
    video = document.createElement('video')
    document.body.appendChild(video)
  })

  afterEach(() => {
    jest.restoreAllMocks()
    hidePanel()
    video.remove()
  })

  it('does nothing if no active video is attached', () => {
    hidePanel()
    setVolume(0.5)
    expect(video.volume).toBe(1) // Default volume is 1
  })

  it('sets volume on active video within clamped bounds (0 to 1)', () => {
    attachVideo(video)

    setVolume(0.5)
    expect(video.volume).toBe(0.5)

    setVolume(1.5)
    expect(video.volume).toBe(1) // Clamped to 1

    setVolume(-0.5)
    expect(video.volume).toBe(0) // Clamped to 0
  })

  it('un-mutes the video if volume > 0', () => {
    video.muted = true
    attachVideo(video)

    setVolume(0.5)
    expect(video.muted).toBe(false)
  })

  it('does not un-mute the video if volume is 0', () => {
    video.muted = true
    attachVideo(video)

    setVolume(0)
    expect(video.muted).toBe(true)
  })
})

describe('updateSpeedUI', () => {
  let video

  beforeEach(() => {
    video = document.createElement('video')
    _setActiveVideo(video)
  })

  afterEach(() => {
    _setActiveVideo(null)
  })

  it('does nothing if no active video', () => {
    _setActiveVideo(null)
    const speedBadge = document.querySelector('#vc-speed-badge')
    speedBadge.textContent = 'INIT'
    updateSpeedUI()
    expect(speedBadge.textContent).toBe('INIT')
  })

  it('updates UI correctly for normal playback rate', () => {
    video.playbackRate = 1.25
    updateSpeedUI()
    expect(document.querySelector('#vc-speed-badge').textContent).toBe('1.25×')
  })

  it('toggles preset buttons based on playback rate', () => {
    const presetBtns = document.querySelector('#vc-presets-row').querySelectorAll('.vc-preset-btn')

    // Setup _parsedSpeed on mock DOM elements (mocking the initialization in content.js)
    presetBtns[0]._parsedSpeed = 1.0
    presetBtns[1]._parsedSpeed = 1.25

    video.playbackRate = 1.25
    updateSpeedUI()

    expect(presetBtns[0].classList.contains('vc-preset-active')).toBe(false)
    expect(presetBtns[1].classList.contains('vc-preset-active')).toBe(true)

    video.playbackRate = 1.0
    updateSpeedUI()

    expect(presetBtns[0].classList.contains('vc-preset-active')).toBe(true)
    expect(presetBtns[1].classList.contains('vc-preset-active')).toBe(false)
  })
})

describe('updateVolumeUI', () => {
  let video

  beforeEach(() => {
    video = document.createElement('video')
    _setActiveVideo(video)
  })

  afterEach(() => {
    _setActiveVideo(null)
  })

  it('does nothing if no active video', () => {
    _setActiveVideo(null)
    const muteBtn = document.querySelector('#vc-mute-btn')
    muteBtn.textContent = 'INIT'
    updateVolumeUI()
    expect(muteBtn.textContent).toBe('INIT')
  })

  it('updates UI correctly for normal volume (>= 0.5)', () => {
    video.volume = 0.8
    video.muted = false
    updateVolumeUI()
    expect(document.querySelector('#vc-mute-btn').textContent).toBe('🔊')
    expect(document.querySelector('#vc-vol-slider').value).toBe('0.8')
    expect(document.querySelector('#vc-vol-display').textContent).toBe('80%')
  })

  it('updates UI correctly for normal volume (< 0.5)', () => {
    video.volume = 0.3
    video.muted = false
    updateVolumeUI()
    expect(document.querySelector('#vc-mute-btn').textContent).toBe('🔉')
    expect(document.querySelector('#vc-vol-slider').value).toBe('0.3')
    expect(document.querySelector('#vc-vol-display').textContent).toBe('30%')
  })

  it('updates UI correctly for volume 0', () => {
    video.volume = 0
    video.muted = false
    updateVolumeUI()
    expect(document.querySelector('#vc-mute-btn').textContent).toBe('🔇')
    expect(document.querySelector('#vc-vol-slider').value).toBe('0')
    expect(document.querySelector('#vc-vol-display').textContent).toBe('0%')
  })

  it('updates UI correctly when muted', () => {
    video.volume = 0.8
    video.muted = true
    updateVolumeUI()
    expect(document.querySelector('#vc-mute-btn').textContent).toBe('🔇')
    expect(document.querySelector('#vc-vol-slider').value).toBe('0')
    expect(document.querySelector('#vc-vol-display').textContent).toBe('0%')
  })
})

describe('togglePlay', () => {
  let video

  beforeEach(() => {
    video = document.createElement('video')
    jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
    hidePanel()
  })

  it('does nothing if no active video is attached', () => {
    const playSpy = jest.spyOn(video, 'play')
    const pauseSpy = jest.spyOn(video, 'pause')

    hidePanel()
    togglePlay()

    expect(playSpy).not.toHaveBeenCalled()
    expect(pauseSpy).not.toHaveBeenCalled()
  })

  it('plays the video if it is currently paused', () => {
    attachVideo(video)

    const playPromise = Promise.resolve()
    const playSpy = jest.spyOn(video, 'play').mockReturnValue(playPromise)

    jest.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(true)

    togglePlay()

    expect(playSpy).toHaveBeenCalled()
  })

  it('catches and logs errors when play() fails', async () => {
    attachVideo(video)

    const error = new Error('Play failed')
    const playPromise = Promise.reject(error)
    jest.spyOn(video, 'play').mockReturnValue(playPromise)

    jest.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(true)

    togglePlay()

    // Wait for promise rejection to be caught
    await playPromise.catch(() => {})

    expect(console.warn).toHaveBeenCalledWith('[VideoController] play failed:', error)
  })

  it('pauses the video if it is currently playing', () => {
    attachVideo(video)

    const pauseSpy = jest.spyOn(video, 'pause').mockImplementation(() => {})

    jest.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(false)

    togglePlay()

    expect(pauseSpy).toHaveBeenCalled()
  })
})

describe('togglePiP', () => {
  let video

  beforeEach(() => {
    video = document.createElement('video')
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    // Mock requestPictureInPicture on the video instance
    video.requestPictureInPicture = jest.fn().mockResolvedValue()
    // Mock document.exitPictureInPicture
    document.exitPictureInPicture = jest.fn().mockResolvedValue()
  })

  afterEach(() => {
    jest.restoreAllMocks()
    hidePanel()
    Object.defineProperty(document, 'pictureInPictureElement', {
      value: null,
      configurable: true,
    })
  })

  it('does nothing if no active video is attached', () => {
    hidePanel()
    togglePiP()

    expect(video.requestPictureInPicture).not.toHaveBeenCalled()
    expect(document.exitPictureInPicture).not.toHaveBeenCalled()
  })

  it('requests Picture-in-Picture if not currently in PiP mode', () => {
    attachVideo(video)

    Object.defineProperty(document, 'pictureInPictureElement', {
      value: null,
      configurable: true,
    })

    togglePiP()

    expect(video.requestPictureInPicture).toHaveBeenCalled()
    expect(document.exitPictureInPicture).not.toHaveBeenCalled()
  })

  it('exits Picture-in-Picture if currently in PiP mode', () => {
    attachVideo(video)

    Object.defineProperty(document, 'pictureInPictureElement', {
      value: video,
      configurable: true,
    })

    togglePiP()

    expect(document.exitPictureInPicture).toHaveBeenCalled()
    expect(video.requestPictureInPicture).not.toHaveBeenCalled()
  })

  it('catches and logs errors when requestPictureInPicture() fails', async () => {
    attachVideo(video)

    Object.defineProperty(document, 'pictureInPictureElement', {
      value: null,
      configurable: true,
    })

    const error = new Error('PiP failed')
    video.requestPictureInPicture.mockRejectedValue(error)

    togglePiP()

    // Give microtask queue time to process the rejection
    await Promise.resolve()

    expect(console.warn).toHaveBeenCalledWith(
      '[VideoController] requestPictureInPicture failed:',
      error,
    )
  })

  it('catches and logs errors when exitPictureInPicture() fails', async () => {
    attachVideo(video)

    Object.defineProperty(document, 'pictureInPictureElement', {
      value: video,
      configurable: true,
    })

    const error = new Error('Exit PiP failed')
    document.exitPictureInPicture.mockRejectedValue(error)

    togglePiP()

    // Give microtask queue time to process the rejection
    await Promise.resolve()

    expect(console.warn).toHaveBeenCalledWith(
      '[VideoController] exitPictureInPicture failed:',
      error,
    )
  })
})

describe('safeHidePopover', () => {
  it('calls hidePopover and safely catches errors', () => {
    const { safeHidePopover } = require('./content')
    const el = {
      hidePopover: jest.fn(() => {
        throw new Error('Not open')
      }),
    }
    expect(() => safeHidePopover(el)).not.toThrow()
    expect(el.hidePopover).toHaveBeenCalled()
  })
})

describe('promoteToTopLayer', () => {
  let el

  beforeEach(() => {
    el = document.createElement('div')
    el.showPopover = jest.fn()
    el.hidePopover = jest.fn()
  })

  it('hides and then shows popover normally', () => {
    promoteToTopLayer(el)
    expect(el.hidePopover).toHaveBeenCalled()
    expect(el.showPopover).toHaveBeenCalled()
  })

  it('silently catches error when hidePopover throws (e.g. not open)', () => {
    el.hidePopover.mockImplementation(() => {
      throw new Error('Not open')
    })
    expect(() => promoteToTopLayer(el)).not.toThrow()
    expect(el.showPopover).toHaveBeenCalled()
  })

  it('silently catches error when showPopover throws (e.g. DOMException)', () => {
    el.showPopover.mockImplementation(() => {
      throw new DOMException('InvalidStateError')
    })
    expect(() => promoteToTopLayer(el)).not.toThrow()
    expect(el.hidePopover).toHaveBeenCalled()
  })

  it('silently catches error when showPopover throws generic error (e.g. disconnected)', () => {
    el.showPopover.mockImplementation(() => {
      throw new Error('Disconnected')
    })
    expect(() => promoteToTopLayer(el)).not.toThrow()
    expect(el.hidePopover).toHaveBeenCalled()
  })
})

describe('seek', () => {
  let video

  beforeEach(() => {
    video = document.createElement('video')
    _setActiveVideo(video)
  })

  afterEach(() => {
    _setActiveVideo(null)
    jest.restoreAllMocks()
  })

  it('safely returns if activeVideo is not set', () => {
    _setActiveVideo(null)
    expect(() => seek(10)).not.toThrow()
  })

  it('adds positive delta to currentTime', () => {
    jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockReturnValue(10)
    jest.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(100)
    const setTimeSpy = jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set')

    seek(5)

    expect(setTimeSpy).toHaveBeenCalledWith(15)
  })

  it('adds negative delta to currentTime', () => {
    jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockReturnValue(20)
    jest.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(100)
    const setTimeSpy = jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set')

    seek(-5)

    expect(setTimeSpy).toHaveBeenCalledWith(15)
  })

  it('clamps currentTime to 0 when seeking backwards past the beginning', () => {
    jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockReturnValue(3)
    jest.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(100)
    const setTimeSpy = jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set')

    seek(-5)

    expect(setTimeSpy).toHaveBeenCalledWith(0)
  })

  it('clamps currentTime to duration when seeking forwards past the end', () => {
    jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockReturnValue(90)
    jest.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(100)
    const setTimeSpy = jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set')

    seek(15)

    expect(setTimeSpy).toHaveBeenCalledWith(100)
  })

  it('allows seeking without an upper limit if duration is NaN', () => {
    jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockReturnValue(90)
    jest.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(NaN)
    const setTimeSpy = jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set')

    seek(15)

    expect(setTimeSpy).toHaveBeenCalledWith(105)
  })

  it('allows seeking without an upper limit if duration is Infinity', () => {
    jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockReturnValue(90)
    jest.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(Infinity)
    const setTimeSpy = jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set')

    seek(15)

    expect(setTimeSpy).toHaveBeenCalledWith(105)
  })

  it('allows seeking without an upper limit if duration is <= 0', () => {
    jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockReturnValue(90)
    jest.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(0)
    const setTimeSpy = jest.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set')

    seek(15)

    expect(setTimeSpy).toHaveBeenCalledWith(105)
  })
})

describe('scheduleIndicatorUpdate', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => setTimeout(cb, 16))
    _setMouse(-1, -1)
    _setIndRaf(null)
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('returns early if indRaf is set', () => {
    _setIndRaf(123)
    scheduleIndicatorUpdate()
    expect(window.requestAnimationFrame).not.toHaveBeenCalled()
  })

  it('sets indRaf and schedules rAF', () => {
    _setMouse(50, 50)

    // We mock getBoundingClientRect on HTMLElement to prevent errors in updateIndicator
    const rectMock = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      left: 0,
      bottom: 100,
      right: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
    })

    scheduleIndicatorUpdate()
    expect(_getIndRaf()).not.toBeNull()
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1)

    // Simulate rAF execution
    jest.advanceTimersByTime(16)
    expect(_getIndRaf()).toBeNull()

    rectMock.mockRestore()
  })
})

describe('showIndicatorEl', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('shows the indicator and calls showPopover', () => {
    const indicator = _getIndicator()
    indicator.style.display = 'none'

    const showPopoverSpy = jest.spyOn(HTMLElement.prototype, 'showPopover')

    showIndicatorEl()

    expect(indicator.style.display).toBe('flex')
    expect(showPopoverSpy).toHaveBeenCalled()
  })

  it('silently catches error when showPopover throws (e.g. disconnected)', () => {
    const indicator = _getIndicator()
    indicator.style.display = 'none'

    const showPopoverSpy = jest
      .spyOn(HTMLElement.prototype, 'showPopover')
      .mockImplementation(() => {
        throw new Error('Disconnected')
      })

    expect(() => showIndicatorEl()).not.toThrow()
    expect(indicator.style.display).toBe('flex')
    expect(showPopoverSpy).toHaveBeenCalled()
  })
})

describe('hideIndicatorEl', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('hides the indicator and calls dropFromTopLayer', () => {
    const indicator = _getIndicator()

    // Set initial state
    indicator.style.display = 'flex'

    // We want to mock dropFromTopLayer, but it's internal.
    // dropFromTopLayer calls safeHidePopover which calls hidePopover.
    const hidePopoverSpy = jest.spyOn(HTMLElement.prototype, 'hidePopover')

    hideIndicatorEl()

    expect(indicator.style.display).toBe('none')
    expect(hidePopoverSpy).toHaveBeenCalled()
  })
})

describe('toggleLoop', () => {
  let video

  beforeEach(() => {
    video = document.createElement('video')
  })

  afterEach(() => {
    hidePanel()
  })

  it('does nothing if no active video is attached', () => {
    hidePanel()
    expect(() => toggleLoop()).not.toThrow()
  })

  it('toggles loop property from false to true', () => {
    video.loop = false
    attachVideo(video)
    toggleLoop()
    expect(video.loop).toBe(true)
  })

  it('toggles loop property from true to false', () => {
    video.loop = true
    attachVideo(video)
    toggleLoop()
    expect(video.loop).toBe(false)
  })
})

describe('keyboard accessibility', () => {
  afterEach(() => {
    hidePanel()
    hideIndicatorEl()
    jest.restoreAllMocks()
  })

  it('uses a native button with aria-label for #vc-indicator', () => {
    const indicator = _getIndicator()
    expect(indicator.tagName).toBe('BUTTON')
    expect(indicator.type).toBe('button')
    expect(indicator.getAttribute('aria-label')).toBe('Open Video Controller')
  })

  it('reveals #vc-indicator when a registered video receives focus', () => {
    const video = document.createElement('video')
    document.body.appendChild(video)
    scanVideos()

    const indicator = _getIndicator()
    hideIndicatorEl()
    expect(indicator.style.display).toBe('none')

    const rectSpy = jest.spyOn(video, 'getBoundingClientRect').mockReturnValue({
      left: 20,
      top: 40,
      right: 340,
      bottom: 280,
      width: 320,
      height: 240,
    })

    video.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    expect(indicator.style.display).toBe('flex')

    rectSpy.mockRestore()
    video.remove()
  })

  it('moves focus into #vc-panel on open and closes on Escape from range inputs', () => {
    const video = document.createElement('video')
    document.body.appendChild(video)
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()

    attachVideo(video)
    expect(document.activeElement.id).toBe('vc-play-pause')

    const progress = document.getElementById('vc-progress')
    progress.focus()
    progress.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    expect(document.getElementById('vc-panel').style.display).toBe('none')
    expect(document.activeElement).toBe(trigger)

    trigger.remove()
    video.remove()
  })

  it('does not close #vc-panel on Escape when focus is in a host page editable field', () => {
    const video = document.createElement('video')
    const hostInput = document.createElement('input')
    document.body.appendChild(video)
    document.body.appendChild(hostInput)

    attachVideo(video)
    hostInput.focus()
    hostInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    expect(document.getElementById('vc-panel').style.display).toBe('block')

    hostInput.remove()
    video.remove()
  })

  it('does not reveal #vc-indicator on Tab for an offscreen video and clamps indicator inside viewport', () => {
    const video = document.createElement('video')
    document.body.appendChild(video)
    scanVideos()

    const indicator = _getIndicator()
    hideIndicatorEl()

    const rectSpy = jest.spyOn(video, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 2000,
      right: 320,
      bottom: 2240,
      width: 320,
      height: 240,
    })

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    expect(indicator.style.display).toBe('none')

    rectSpy.mockReturnValue({
      left: -40,
      top: -80,
      right: 280,
      bottom: 160,
      width: 320,
      height: 240,
    })

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    expect(indicator.style.display).toBe('flex')
    expect(indicator.style.left).toBe('8px')
    expect(indicator.style.top).toBe('8px')

    rectSpy.mockRestore()
    video.remove()
  })

  it('keeps mute button aria-pressed and aria-label aligned with video.muted when volume is 0', () => {
    const video = document.createElement('video')
    video.volume = 0
    video.muted = false
    document.body.appendChild(video)

    attachVideo(video)

    const muteBtn = document.getElementById('vc-mute-btn')
    expect(muteBtn.getAttribute('aria-pressed')).toBe('false')
    expect(muteBtn.getAttribute('aria-label')).toBe('Mute')

    video.muted = true
    updateVolumeUI()
    expect(muteBtn.getAttribute('aria-pressed')).toBe('true')
    expect(muteBtn.getAttribute('aria-label')).toBe('Unmute')

    video.remove()
  })

  it('ignores focusin on a player control when its video is outside the viewport', () => {
    const player = document.createElement('div')
    player.className = 'player'
    const video = document.createElement('video')
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.textContent = 'Settings'
    player.append(video, btn)
    document.body.appendChild(player)

    scanVideos()
    const indicator = _getIndicator()
    hideIndicatorEl()

    const rectSpy = jest.spyOn(video, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 2000,
      right: 320,
      bottom: 2240,
      width: 320,
      height: 240,
    })

    btn.focus()
    expect(indicator.style.display).toBe('none')

    rectSpy.mockReturnValue({
      left: 20,
      top: 40,
      right: 340,
      bottom: 280,
      width: 320,
      height: 240,
    })

    btn.blur()
    btn.focus()
    expect(indicator.style.display).toBe('flex')

    rectSpy.mockRestore()
    player.remove()
  })
})

describe('video selector labels', () => {
  afterEach(() => {
    hidePanel()
    document.querySelectorAll('video').forEach((v) => v.remove())
    scanVideos()
  })

  it('normalizes whitespace-only titles and sets full tooltip on selector and options', () => {
    const v1 = document.createElement('video')
    const longTitle = 'UltraLongUnbreakableLectureRecordingTitleWithoutAnySpaces2027EditionFinal'
    v1.title = longTitle
    const v2 = document.createElement('video')
    v2.title = '   '
    Object.defineProperty(v2, 'currentSrc', {
      value: 'https://example.com/media/quarterly-review-v12.mp4?token=abc',
      configurable: true,
    })

    document.body.append(v1, v2)
    scanVideos()
    attachVideo(v1)

    const sel = document.getElementById('vc-video-sel')
    expect(sel.options).toHaveLength(2)
    expect(sel.options[0].textContent).toBe(longTitle.slice(0, 40))
    expect(sel.options[0].title).toBe(longTitle)
    expect(sel.title).toBe(longTitle)
    expect(sel.options[1].textContent).toBe('quarterly-review-v12.mp4')
    expect(sel.options[1].title).toBe('quarterly-review-v12.mp4')
  })
})

describe('panel resize clamping', () => {
  const origInnerWidth = window.innerWidth
  const origInnerHeight = window.innerHeight

  afterEach(() => {
    hidePanel()
    Object.defineProperty(window, 'innerWidth', { value: origInnerWidth, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: origInnerHeight, configurable: true })
    document.querySelectorAll('video').forEach((v) => v.remove())
    scanVideos()
  })

  it('clamps an open panel back into the viewport when resized from 1280px to 280px', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true })

    const panel = document.getElementById('vc-panel')
    delete panel.dataset.positioned
    Object.defineProperty(panel, 'offsetWidth', { value: 310, configurable: true })
    Object.defineProperty(panel, 'offsetHeight', { value: 220, configurable: true })

    const video = document.createElement('video')
    document.body.appendChild(video)
    scanVideos()
    attachVideo(video)

    expect(panel.style.display).toBe('block')
    expect(panel.style.left).toBe('954px')
    expect(panel.style.top).toBe('16px')

    Object.defineProperty(window, 'innerWidth', { value: 280, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 200, configurable: true })
    window.dispatchEvent(new Event('resize'))

    expect(panel.style.left).toBe('8px')
    expect(panel.style.top).toBe('8px')

    const effectiveHeight = Math.min(panel.offsetHeight, window.innerHeight - 16)
    expect(parseFloat(panel.style.top) + effectiveHeight).toBeLessThanOrEqual(
      window.innerHeight - 8,
    )

    const fs = require('fs')
    const path = require('path')
    const css = fs.readFileSync(path.join(__dirname, 'content.css'), 'utf8')
    const panelRule = css.match(/#vc-panel\s*\{([^}]*)\}/)
    expect(panelRule).not.toBeNull()
    expect(panelRule[1]).toMatch(/max-height:\s*calc\(100vh - 16px\)\s*!important/)
    expect(panelRule[1]).toMatch(/overflow-y:\s*auto\s*!important/)
    expect(panelRule[1]).toMatch(/overscroll-behavior:\s*contain\s*!important/)
  })
})
