const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const loadSource = require('./load-source.cjs')

const VOICE = Buffer.alloc(3200)
for (let i = 0; i < VOICE.length; i += 2) VOICE.writeInt16LE(3000, i)
const SILENCE = Buffer.alloc(3200)
const PREFIX = 'conversation.item.input_audio_transcription.'

function harness() {
  const sockets = [],
    events = [],
    handlers = new Map(),
    sentences = []
  class Socket extends EventEmitter {
    static OPEN = 1
    static CONNECTING = 0
    readyState = 1
    sent = []
    constructor(url, options) {
      super()
      this.url = url
      this.options = options
      sockets.push(this)
      queueMicrotask(() => this.emit('open'))
    }
    send(data) {
      const event = JSON.parse(data)
      this.sent.push(event)
      if (event.type === 'session.update')
        queueMicrotask(() => this.event({ type: 'session.updated' }))
    }
    event(event) {
      this.emit('message', Buffer.from(JSON.stringify(event)))
    }
    close() {
      this.readyState = 3
      this.emit('close')
    }
  }
  global.mainWindow = {
    isDestroyed: () => false,
    webContents: { send: (...args) => events.push(args) }
  }
  const api = loadSource('src/main/transcription.ts', {
    electron: {
      ipcMain: { handle: (k, v) => handlers.set(k, v), on: (k, v) => handlers.set(k, v) }
    },
    ws: Socket
  })
  api.onConversationSentence((...args) => sentences.push(args))
  const start = (provider, sources = ['system']) =>
    handlers.get('start-transcription')(null, 'test-key', {
      provider,
      purpose: 'conversation',
      sources,
      maxSentenceSilence: 200
    })
  const stop = () => handlers.get('stop-transcription')()
  function audio(source, buffer) {
    handlers.get('transcription-audio-chunk')(null, Uint8Array.from(buffer).buffer, source)
  }
  function turn(source) {
    audio(source, VOICE)
    audio(source, SILENCE)
    audio(source, SILENCE)
  }
  return { api, sockets, events, sentences, start, stop, audio, turn }
}

test('provider selection never reuses the other provider key', () => {
  const { voiceApiKey, voiceKeyLabel, normalizeTranscriptionProvider } = loadSource(
    'src/shared/transcription.ts'
  )
  const keys = { dashscopeApiKey: 'alibaba', openaiTranscriptionApiKey: ' openai ' }
  assert.equal(voiceApiKey(keys), 'alibaba')
  assert.equal(voiceApiKey({ ...keys, transcriptionProvider: 'openai-realtime' }), 'openai')
  assert.equal(
    voiceApiKey({ dashscopeApiKey: 'alibaba', transcriptionProvider: 'openai-realtime' }),
    ''
  )
  assert.equal(normalizeTranscriptionProvider('unknown'), 'dashscope')
  assert.equal(normalizeTranscriptionProvider('toString'), 'dashscope')
  // Spaced after Chinese text only when the name starts with a Latin letter
  assert.equal(voiceKeyLabel({}), '百炼平台 API Key')
  assert.equal(voiceKeyLabel({ transcriptionProvider: 'openai-realtime' }), ' OpenAI API Key')
})

test('Realtime uses 24 kHz, streams partials and preserves final turn order per source', async () => {
  const h = harness()
  await h.start('openai-realtime', ['system', 'microphone'])
  const [system, mic] = h.sockets
  assert.equal(mic.url, 'wss://api.openai.com/v1/realtime?intent=transcription')
  assert.equal(mic.options.headers.Authorization, 'Bearer test-key')
  assert.equal(mic.sent[0].session.audio.input.format.rate, 24000)
  assert.equal(mic.sent[0].session.audio.input.transcription.model, 'gpt-live-transcribe')
  assert.equal(mic.sent[0].session.audio.input.turn_detection, null)
  h.audio('microphone', SILENCE)
  assert.equal(mic.sent.length, 1)
  h.turn('microphone')
  h.turn('microphone')
  assert.equal(system.sent.length, 1)
  assert.equal(Buffer.from(mic.sent[1].audio, 'base64').length, 4800)
  assert.equal(mic.sent.filter((e) => e.type === 'input_audio_buffer.commit').length, 2)
  mic.event({ type: PREFIX + 'delta', item_id: 'a', delta: 'First' })
  mic.event({ type: 'input_audio_buffer.committed', item_id: 'a' })
  mic.event({ type: 'input_audio_buffer.committed', item_id: 'b' })
  mic.event({ type: PREFIX + 'completed', item_id: 'b', transcript: 'Second.' })
  assert.deepEqual(h.sentences, [['First', false, 'microphone']])
  mic.event({ type: PREFIX + 'completed', item_id: 'a', transcript: 'First.' })
  assert.deepEqual(h.sentences, [
    ['First', false, 'microphone'],
    ['First.', true, 'microphone'],
    ['Second.', true, 'microphone']
  ])
  await h.stop()
  assert(h.sockets.every((s) => s.readyState === 3))
})

test('Realtime drains a final turn on stop', async () => {
  const h = harness()
  await h.start('openai-realtime')
  h.audio('system', VOICE)
  const stopping = h.stop()
  const socket = h.sockets[0]
  assert.equal(socket.sent.at(-1).type, 'input_audio_buffer.commit')
  socket.event({ type: 'input_audio_buffer.committed', item_id: 'tail' })
  socket.event({ type: PREFIX + 'completed', item_id: 'tail', transcript: 'Tail.' })
  await stopping
  assert.deepEqual(h.sentences, [['Tail.', true, 'system']])
})

test('OpenAI failure closes both sources and does not disclose server error text', async () => {
  const h = harness()
  await h.start('openai-realtime', ['system', 'microphone'])
  h.sockets[0].event({ type: 'error', error: { code: 'invalid_api_key', message: 'secret-key' } })
  assert(h.sockets.every((s) => s.readyState === 3))
  const error = h.events.find((e) => e[0] === 'transcription-error')[1]
  // A key failure is shared by both sources, so it names neither; the code is kept for searching
  assert.match(error, /^OpenAI API Key 无效.*（invalid_api_key）$/)
  assert(!error.includes('secret-key'))
})

test('a dropped Realtime connection reconnects only that source and keeps listening', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const h = harness()
  const errors = []
  h.api.onTranscriptionError((message) => errors.push(message))
  await h.start('openai-realtime', ['system', 'microphone'])
  const [system, mic] = h.sockets
  mic.event({ type: PREFIX + 'delta', item_id: 'a', delta: 'Half a' })
  // How a session past its time limit ends, too
  mic.close()
  assert.deepEqual(errors, [])
  assert.equal(system.readyState, 1)
  assert.equal(h.api.isTranscriptionRunning('conversation'), true)
  // The open sentence is finished, so the new connection cannot overwrite it
  assert.deepEqual(h.sentences.at(-1), ['Half a', true, 'microphone'])
  // Audio meanwhile is kept and sent once the new connection is ready
  h.audio('microphone', VOICE)
  t.mock.timers.tick(1000)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(h.sockets.length, 3)
  assert(h.sockets[2].sent.some((event) => event.type === 'input_audio_buffer.append'))
  assert(
    h.events.some(([channel, text]) => channel === 'conversation-notice' && /自动恢复/.test(text))
  )
  const stopping = h.stop()
  t.mock.timers.tick(5000)
  await stopping
})

test('a turn Realtime fails to transcribe is dropped without stopping recognition', async () => {
  const h = harness()
  await h.start('openai-realtime')
  const socket = h.sockets[0]
  socket.event({ type: PREFIX + 'delta', item_id: 'a', delta: 'Lost' })
  socket.event({ type: 'input_audio_buffer.committed', item_id: 'a' })
  socket.event({ type: PREFIX + 'failed', item_id: 'a', error: { code: 'x' } })
  socket.event({ type: 'input_audio_buffer.committed', item_id: 'b' })
  socket.event({ type: PREFIX + 'completed', item_id: 'b', transcript: 'Next.' })
  assert.deepEqual(h.sentences, [
    ['Lost', false, 'system'],
    ['', true, 'system'],
    ['Next.', true, 'system']
  ])
  assert(!h.events.some(([channel]) => channel === 'transcription-error'))
  await h.stop()
})
