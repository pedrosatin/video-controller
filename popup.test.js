/**
 * @jest-environment jsdom
 */

// Mock chrome API and required DOM elements before requiring popup.js
global.chrome = {
  runtime: {
    getManifest: () => ({ version: '1.0.0' }),
    lastError: null,
  },
  tabs: {
    query: (queryInfo, callback) => callback([{ id: 1 }]),
    connect: () => ({
      onMessage: { addListener: () => {} },
      onDisconnect: { addListener: () => {} },
      postMessage: global.mockPostMessage,
    }),
  },
  storage: {
    local: {
      get: (defaults, callback) => callback(defaults),
      set: () => {},
    },
  },
}

document.body.innerHTML = `
  <div id="video-list"></div>
  <input type="checkbox" id="enabled-toggle">
  <span id="enabled-label"></span>
  <div id="version"></div>
`

require('./scripts/utils.js')
global.mockPostMessage = jest.fn()
const {
  reflectEnabled,
  createVideoCard,
  updateVideoCard,
  showMessage,
  openVideo,
  renderVideos,
  diffVideoCards,
  bindVideoCardEvents,
  _setPort,
  _setFound,
  _clearFound,
  _getCardVideo,
} = require('./popup.js')

describe('showMessage', () => {
  let list

  beforeEach(() => {
    list = document.getElementById('video-list')
    list.innerHTML = '<div>Old content</div>'
  })

  it('should clear existing content and append a paragraph with the message', () => {
    showMessage('No videos found')

    expect(list.children.length).toBe(1)

    const p = list.firstElementChild
    expect(p.tagName).toBe('P')
    expect(p.id).toBe('no-videos')
    expect(p.textContent).toBe('No videos found')
  })

  it('should safely render special characters preventing XSS', () => {
    showMessage('<img src="x" onerror="alert(1)">')

    expect(list.children.length).toBe(1)

    const p = list.firstElementChild
    expect(p.tagName).toBe('P')
    expect(p.id).toBe('no-videos')
    expect(p.textContent).toBe('<img src="x" onerror="alert(1)">')
    expect(p.innerHTML).toBe('&lt;img src="x" onerror="alert(1)"&gt;')
  })
})

describe('reflectEnabled', () => {
  let toggle
  let toggleLabel

  beforeEach(() => {
    toggle = document.getElementById('enabled-toggle')
    toggleLabel = document.getElementById('enabled-label')
    // Reset body classes
    document.body.className = ''
  })

  it('should set toggle and label to On and remove vc-off class when true', () => {
    reflectEnabled(true)

    expect(toggle.checked).toBe(true)
    expect(toggleLabel.textContent).toBe('On')
    expect(document.body.classList.contains('vc-off')).toBe(false)
  })

  it('should set toggle and label to Off, add vc-off class, and mark list inert when false', () => {
    const list = document.getElementById('video-list')
    const card = createVideoCard({ frameToken: 'f1', id: 1, title: 'Vid', paused: true }, 0)
    list.replaceChildren(card)

    reflectEnabled(false)

    expect(toggle.checked).toBe(false)
    expect(toggleLabel.textContent).toBe('Off')
    expect(document.body.classList.contains('vc-off')).toBe(true)
    expect(list.hasAttribute('inert')).toBe(true)
    expect(card.disabled).toBe(true)

    reflectEnabled(true)
    expect(list.hasAttribute('inert')).toBe(false)
    expect(card.disabled).toBe(false)
  })
})

describe('createVideoCard', () => {
  beforeEach(() => {
    jest.spyOn(window, 'formatDuration').mockImplementation((s) => (s ? `Duration: ${s}` : ''))
    global.mockPostMessage.mockClear()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('should create a card with video title if present', () => {
    const video = {
      title: 'My Video',
      src: 'http://example.com/vid.mp4',
      duration: 120,
      paused: true,
    }
    window.formatDuration.mockReturnValue('2:00')
    const card = createVideoCard(video, 0)

    expect(card.tagName).toBe('BUTTON')
    expect(card.type).toBe('button')
    expect(card.className).toBe('video-card')
    expect(card.querySelector('.vc-name').textContent).toBe('My Video')
    expect(card.querySelector('.vc-name').title).toBe('My Video')
  })

  it('should fall back to src if title is not present', () => {
    const video = { src: 'http://example.com/vid.mp4', duration: 120, paused: true }
    window.formatDuration.mockReturnValue('2:00')
    const card = createVideoCard(video, 0)

    expect(card.querySelector('.vc-name').textContent).toBe('http://example.com/vid.mp4')
  })

  it('should fall back to Video {i+1} if neither title nor src is present', () => {
    const video = { duration: 120, paused: true }
    window.formatDuration.mockReturnValue('2:00')
    const card = createVideoCard(video, 1) // index 1 -> Video 2

    expect(card.querySelector('.vc-name').textContent).toBe('Video 2')
  })

  it('should render ⏸ for paused video', () => {
    const video = { title: 'Vid', paused: true }
    const card = createVideoCard(video, 0)
    expect(card.querySelector('.vc-thumb').textContent).toBe('⏸')
  })

  it('should render ▶ for playing video', () => {
    const video = { title: 'Vid', paused: false }
    const card = createVideoCard(video, 0)
    expect(card.querySelector('.vc-thumb').textContent).toBe('▶')
  })

  it('should format duration properly', () => {
    const video = { title: 'Vid', duration: 65, paused: true }
    window.formatDuration.mockReturnValue('1:05')
    const card = createVideoCard(video, 0)

    expect(card.querySelector('.vc-meta').textContent).toBe('Duration: 1:05')
  })

  it('should show "Duration unknown" when duration is falsy', () => {
    const video = { title: 'Vid', paused: true } // no duration
    window.formatDuration.mockReturnValue('')
    const card = createVideoCard(video, 0)

    expect(card.querySelector('.vc-meta').textContent).toBe('Duration unknown')
  })

  it('should open video when the card is clicked', () => {
    jest.useFakeTimers()
    const closeSpy = jest.spyOn(window, 'close').mockImplementation(() => {})
    const video = { frameToken: 'frame1', id: 'vid1', title: 'Vid', paused: false }
    const card = createVideoCard(video, 0)

    card.click()

    expect(global.mockPostMessage).toHaveBeenCalledWith({
      type: 'OPEN_VIDEO',
      frameToken: 'frame1',
      id: 'vid1',
    })

    jest.advanceTimersByTime(80)
    expect(closeSpy).toHaveBeenCalled()

    jest.useRealTimers()
  })

  it('should open video when the Control label inside the card is clicked', () => {
    jest.useFakeTimers()
    const closeSpy = jest.spyOn(window, 'close').mockImplementation(() => {})
    const video = { frameToken: 'frame2', id: 'vid2', title: 'Vid', paused: false }
    const card = createVideoCard(video, 0)

    const label = card.querySelector('.vc-open-btn')
    label.click()

    expect(global.mockPostMessage).toHaveBeenCalledWith({
      type: 'OPEN_VIDEO',
      frameToken: 'frame2',
      id: 'vid2',
    })

    jest.advanceTimersByTime(80)
    expect(closeSpy).toHaveBeenCalled()

    jest.useRealTimers()
  })
})

describe('openVideo', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.spyOn(window, 'close').mockImplementation(() => {})
    global.mockPostMessage.mockClear()
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    _setPort(null) // Reset state
  })

  it('should return early if port is null', () => {
    const video = { frameToken: 'frame-test', id: 'video-test' }
    _setPort(null)

    openVideo(video)

    expect(global.mockPostMessage).not.toHaveBeenCalled()
    expect(window.close).not.toHaveBeenCalled()
  })

  it('should post message and close window after delay', () => {
    const video = { frameToken: 'frame-123', id: 'vid-abc' }
    const mockPort = {
      postMessage: jest.fn(),
    }
    _setPort(mockPort)

    openVideo(video)

    expect(mockPort.postMessage).toHaveBeenCalledWith({
      type: 'OPEN_VIDEO',
      frameToken: 'frame-123',
      id: 'vid-abc',
    })

    // The delay shouldn't have passed yet
    expect(window.close).not.toHaveBeenCalled()

    // Advance time by PORT_FLUSH_DELAY_MS (80ms)
    jest.advanceTimersByTime(80)

    expect(window.close).toHaveBeenCalled()
  })
})

describe('updateVideoCard', () => {
  let card
  let originalVideo

  beforeEach(() => {
    jest.spyOn(window, 'formatDuration').mockImplementation((s) => (s ? `Duration: ${s}` : ''))

    // Create a base card to update
    originalVideo = {
      title: 'Old Title',
      duration: 100,
      paused: false,
      frameToken: 'frame1',
      id: 'vid1',
    }
    window.formatDuration.mockReturnValue('1:40')
    card = createVideoCard(originalVideo, 0)

    // Clear mock so we can track calls from updateVideoCard
    window.formatDuration.mockClear()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('should update card with new title if present', () => {
    const video = {
      title: 'New Title',
      src: 'http://example.com/vid.mp4',
      duration: 120,
      paused: true,
    }
    window.formatDuration.mockReturnValue('2:00')

    updateVideoCard(card, video, 1)

    expect(card.querySelector('.vc-name').textContent).toBe('New Title')
    expect(card.querySelector('.vc-name').title).toBe('New Title')
  })

  it('should fall back to src if title is not present', () => {
    const video = { src: 'http://example.com/new.mp4', duration: 120, paused: true }
    window.formatDuration.mockReturnValue('2:00')

    updateVideoCard(card, video, 1)

    expect(card.querySelector('.vc-name').textContent).toBe('http://example.com/new.mp4')
    expect(card.querySelector('.vc-name').title).toBe('http://example.com/new.mp4')
  })

  it('should fall back to Video {i+1} if neither title nor src is present', () => {
    const video = { duration: 120, paused: true }
    window.formatDuration.mockReturnValue('2:00')

    updateVideoCard(card, video, 1) // index 1 -> Video 2

    expect(card.querySelector('.vc-name').textContent).toBe('Video 2')
    expect(card.querySelector('.vc-name').title).toBe('Video 2')
  })

  it('should update state to ⏸ for paused video', () => {
    const video = { title: 'Vid', paused: true }

    updateVideoCard(card, video, 0)

    expect(card.querySelector('.vc-thumb').textContent).toBe('⏸')
  })

  it('should update state to ▶ for playing video', () => {
    // Modify initial card to be paused to verify transition
    card.querySelector('.vc-thumb').textContent = '⏸'

    const video = { title: 'Vid', paused: false }

    updateVideoCard(card, video, 0)

    expect(card.querySelector('.vc-thumb').textContent).toBe('▶')
  })

  it('should update duration properly', () => {
    const video = { title: 'Vid', duration: 65, paused: true }
    window.formatDuration.mockReturnValue('1:05')

    updateVideoCard(card, video, 0)

    expect(card.querySelector('.vc-meta').textContent).toBe('Duration: 1:05')
  })

  it('should show "Duration unknown" when duration is falsy', () => {
    const video = { title: 'Vid', paused: true } // no duration
    window.formatDuration.mockReturnValue('')

    updateVideoCard(card, video, 0)

    expect(card.querySelector('.vc-meta').textContent).toBe('Duration unknown')
  })

  it('should update the active video reference using cardVideos', () => {
    const video = { title: 'New Vid', duration: 50, paused: true, frameToken: 'frame2', id: 'vid2' }

    updateVideoCard(card, video, 0)

    expect(_getCardVideo(card)).toBe(video)
  })

  it('should ignore whitespace-only titles and normalize newlines', () => {
    const whitespaceVideo = { title: '   ', src: 'fallback.mp4', duration: 90, paused: true }
    window.formatDuration.mockReturnValue('1:30')

    updateVideoCard(card, whitespaceVideo, 0)

    expect(card.querySelector('.vc-name').textContent).toBe('fallback.mp4')
    expect(card.querySelector('.vc-name').dir).toBe('auto')
    expect(card.querySelector('.vc-meta').title).toBe('Duration: 1:30')

    const multilineVideo = {
      title: 'Line one\n  Line two  ',
      src: 'x.mp4',
      duration: 0,
      paused: false,
    }
    updateVideoCard(card, multilineVideo, 0)

    expect(card.querySelector('.vc-name').textContent).toBe('Line one Line two')
    expect(card.querySelector('.vc-name').title).toBe('Line one Line two')
  })
})

describe('renderVideos', () => {
  let list

  beforeEach(() => {
    list = document.getElementById('video-list')
    list.innerHTML = ''
    _clearFound()
  })

  it('should show message when no videos are found', () => {
    // Setup message element space if needed, showMessage appends it
    renderVideos()

    expect(list.innerHTML).toContain('No videos found on this page.')
  })

  it('should render new videos and remove the no-videos message', () => {
    // Add no-videos message
    list.innerHTML = '<div id="no-videos">No videos found</div>'

    // Setup found videos
    const vid1 = { frameToken: 'f1', id: 'v1', title: 'Video 1', duration: 10, paused: true }
    const vid2 = { frameToken: 'f2', id: 'v2', title: 'Video 2', duration: 20, paused: false }
    _setFound('f1:v1', vid1)
    _setFound('f2:v2', vid2)

    renderVideos()

    expect(list.querySelector('#no-videos')).toBeNull()
    expect(list.children.length).toBe(2)
    expect(list.children[0].dataset.id).toBe('f1:v1')
    expect(list.children[1].dataset.id).toBe('f2:v2')
    expect(list.children[0].querySelector('.vc-name').textContent).toBe('Video 1')
  })

  it('should remove the initial popup.html skeleton when videos are found', () => {
    const fs = require('fs')
    const path = require('path')
    const html = fs.readFileSync(path.join(__dirname, 'popup.html'), 'utf8')
    const match = html.match(/<div id="video-list">([\s\S]*?)<\/div>\s*<footer>/)
    expect(match).not.toBeNull()
    list.innerHTML = match[1].trim()
    expect(list.querySelector('.vc-skeleton')).not.toBeNull()

    const vid1 = { frameToken: 'f1', id: 'v1', title: 'Video 1', duration: 10, paused: true }
    _setFound('f1:v1', vid1)
    renderVideos()

    expect(list.querySelector('.vc-skeleton')).toBeNull()
    expect(list.querySelector('[role="status"][aria-label="Scanning for videos"]')).toBeNull()
    expect(list.children.length).toBe(1)
    expect(list.children[0].dataset.id).toBe('f1:v1')
  })

  it('should clear the skeleton when showMessage replaces the list', () => {
    list.innerHTML =
      '<div class="video-card vc-skeleton" role="status" aria-label="Scanning for videos"></div>'
    showMessage('No videos found on this page.')
    expect(list.querySelector('.vc-skeleton')).toBeNull()
    expect(list.querySelector('#no-videos')).not.toBeNull()
  })

  it('should update existing video cards instead of recreating them', () => {
    const vid1 = { frameToken: 'f1', id: 'v1', title: 'Video 1', duration: 10, paused: true }
    _setFound('f1:v1', vid1)

    // First render to create the element
    renderVideos()
    const firstRenderChild = list.children[0]
    expect(firstRenderChild.querySelector('.vc-thumb').textContent).toBe('⏸')

    // Update video info and render again
    const updatedVid1 = { ...vid1, title: 'Updated Video 1', paused: false }
    _setFound('f1:v1', updatedVid1)

    renderVideos()

    expect(list.children.length).toBe(1)
    // The exact DOM node should be retained
    expect(list.children[0]).toBe(firstRenderChild)
    // The content should be updated
    expect(list.children[0].querySelector('.vc-name').textContent).toBe('Updated Video 1')
    expect(list.children[0].querySelector('.vc-thumb').textContent).toBe('▶')
  })

  it('should remove elements for videos no longer present', () => {
    // Render initially with two videos
    const vid1 = { frameToken: 'f1', id: 'v1', title: 'Video 1', duration: 10, paused: true }
    const vid2 = { frameToken: 'f2', id: 'v2', title: 'Video 2', duration: 20, paused: false }
    _setFound('f1:v1', vid1)
    _setFound('f2:v2', vid2)
    renderVideos()

    expect(list.children.length).toBe(2)

    // Remove one video and render again
    _clearFound()
    _setFound('f2:v2', vid2)
    renderVideos()

    expect(list.children.length).toBe(1)
    expect(list.children[0].dataset.id).toBe('f2:v2')
  })

  it('should reorder existing video cards based on new order', () => {
    const vid1 = { frameToken: 'f1', id: 'v1', title: 'Video 1', duration: 10, paused: true }
    const vid2 = { frameToken: 'f2', id: 'v2', title: 'Video 2', duration: 20, paused: false }

    _setFound('f1:v1', vid1)
    _setFound('f2:v2', vid2)
    renderVideos()

    const node1 = list.children[0]
    const node2 = list.children[1]

    expect(node1.dataset.id).toBe('f1:v1')
    expect(node2.dataset.id).toBe('f2:v2')

    // Change order in the map (Map iterates in insertion order)
    _clearFound()
    _setFound('f2:v2', vid2)
    _setFound('f1:v1', vid1)
    renderVideos()

    // Nodes should be reordered but retain their original instances
    expect(list.children.length).toBe(2)
    expect(list.children[0]).toBe(node2)
    expect(list.children[1]).toBe(node1)
  })
})

describe('diffVideoCards', () => {
  let list

  beforeEach(() => {
    list = document.getElementById('video-list')
    list.innerHTML = ''
    _clearFound()
  })

  it('should create new elements when none exist', () => {
    const videos = [
      { frameToken: 'f1', id: 'v1', title: 'Vid 1', duration: 10, paused: true },
      { frameToken: 'f2', id: 'v2', title: 'Vid 2', duration: 20, paused: false },
    ]
    diffVideoCards(videos)
    expect(list.children.length).toBe(2)
    expect(list.children[0].dataset.id).toBe('f1:v1')
    expect(list.children[1].dataset.id).toBe('f2:v2')
  })

  it('should update existing elements and retain DOM nodes', () => {
    const v1 = { frameToken: 'f1', id: 'v1', title: 'Vid 1', duration: 10, paused: true }
    diffVideoCards([v1])

    const node1 = list.children[0]
    expect(node1.querySelector('.vc-name').textContent).toBe('Vid 1')

    const v1Updated = { ...v1, title: 'Updated Vid 1' }
    diffVideoCards([v1Updated])

    expect(list.children.length).toBe(1)
    expect(list.children[0]).toBe(node1)
    expect(list.children[0].querySelector('.vc-name').textContent).toBe('Updated Vid 1')
  })

  it('should remove elements that are no longer present', () => {
    const v1 = { frameToken: 'f1', id: 'v1', title: 'Vid 1', duration: 10, paused: true }
    const v2 = { frameToken: 'f2', id: 'v2', title: 'Vid 2', duration: 20, paused: false }

    diffVideoCards([v1, v2])
    expect(list.children.length).toBe(2)

    diffVideoCards([v2]) // v1 is removed
    expect(list.children.length).toBe(1)
    expect(list.children[0].dataset.id).toBe('f2:v2')
  })

  it('should correctly reorder elements based on the new array order', () => {
    const v1 = { frameToken: 'f1', id: 'v1', title: 'Vid 1', duration: 10, paused: true }
    const v2 = { frameToken: 'f2', id: 'v2', title: 'Vid 2', duration: 20, paused: false }

    diffVideoCards([v1, v2])
    const node1 = list.children[0]
    const node2 = list.children[1]

    diffVideoCards([v2, v1]) // Order reversed

    expect(list.children.length).toBe(2)
    expect(list.children[0]).toBe(node2)
    expect(list.children[1]).toBe(node1)
  })
})

describe('bindVideoCardEvents', () => {
  let card
  let video

  beforeEach(() => {
    card = document.createElement('button')
    card.type = 'button'
    video = { frameToken: 'frame-1', id: 'vid-1' }
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('should bind click event to the card button that opens the video', () => {
    const mockPort = { postMessage: jest.fn() }
    _setPort(mockPort)
    jest.useFakeTimers()
    jest.spyOn(window, 'close').mockImplementation(() => {})

    bindVideoCardEvents(card, video)

    card.dispatchEvent(new MouseEvent('click'))

    expect(mockPort.postMessage).toHaveBeenCalledWith({
      type: 'OPEN_VIDEO',
      frameToken: 'frame-1',
      id: 'vid-1',
    })

    jest.useRealTimers()
    _setPort(null)
  })

  it('should not bind events multiple times', () => {
    const mockPort = { postMessage: jest.fn() }
    _setPort(mockPort)
    jest.useFakeTimers()
    jest.spyOn(window, 'close').mockImplementation(() => {})

    bindVideoCardEvents(card, video)
    bindVideoCardEvents(card, video)

    card.dispatchEvent(new MouseEvent('click'))

    expect(mockPort.postMessage).toHaveBeenCalledTimes(1)

    jest.useRealTimers()
    _setPort(null)
  })

  it('should update the video reference on subsequent calls without rebinding', () => {
    const mockPort = { postMessage: jest.fn() }
    _setPort(mockPort)
    jest.useFakeTimers()
    jest.spyOn(window, 'close').mockImplementation(() => {})

    bindVideoCardEvents(card, video)

    const newVideo = { frameToken: 'frame-2', id: 'vid-2' }
    bindVideoCardEvents(card, newVideo)

    card.dispatchEvent(new MouseEvent('click'))

    /* A single listener stays bound and reads the latest video reference. */
    expect(mockPort.postMessage).toHaveBeenCalledTimes(1)
    expect(mockPort.postMessage).toHaveBeenCalledWith({
      type: 'OPEN_VIDEO',
      frameToken: 'frame-2',
      id: 'vid-2',
    })

    jest.useRealTimers()
    _setPort(null)
  })
})
