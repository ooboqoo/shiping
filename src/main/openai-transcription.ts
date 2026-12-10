import WebSocket from 'ws'
import type {
  Recognizer,
  RecognizerCallbacks,
  RecognizerFailure,
  RecognizerOptions
} from './recognizer'

/**
 * OpenAI Realtime transcription (`gpt-live-transcribe`). The model has no
 * server-side turn detection: the client finds the end of each turn itself and
 * commits it, deltas stream while the turn is spoken, and each committed turn
 * gets one `completed` with its whole transcript
 */
const REALTIME_URL = 'wss://api.openai.com/v1/realtime?intent=transcription'
const SAMPLE_RATE = 16000
const BYTES_PER_MS = (SAMPLE_RATE * 2) / 1000
const MAX_TURN_MS = 20000
const PREFIX = 'conversation.item.input_audio_transcription.'

/** Client-side turn detection on the captured mono PCM16 at 16 kHz; silence between turns is not sent */
function turnDetector(silenceMs: number, append: (pcm: Buffer) => void, commit: () => void) {
  let preRoll: Buffer[] = []
  let turnMs = 0
  let quietMs = 0
  const end = () => {
    if (!turnMs) return
    if (turnMs < 200) append(Buffer.alloc(Math.ceil(200 - turnMs) * BYTES_PER_MS))
    turnMs = quietMs = 0
    preRoll = []
    commit()
  }
  return {
    append(pcm: Buffer) {
      if (!pcm.length || pcm.length % 2) return
      let energy = 0
      for (let i = 0; i < pcm.length; i += 2) energy += (pcm.readInt16LE(i) / 32768) ** 2
      const voiced = Math.sqrt(energy / (pcm.length / 2)) >= 0.012
      if (!turnMs && !voiced) {
        preRoll.push(pcm)
        while (preRoll.reduce((bytes, chunk) => bytes + chunk.length, 0) > 250 * BYTES_PER_MS)
          preRoll.shift()
        return
      }
      if (!turnMs) {
        for (const chunk of preRoll) {
          append(chunk)
          turnMs += chunk.length / BYTES_PER_MS
        }
        preRoll = []
      }
      append(pcm)
      const ms = pcm.length / BYTES_PER_MS
      turnMs += ms
      quietMs = voiced ? 0 : quietMs + ms
      if (quietMs >= silenceMs || turnMs >= MAX_TURN_MS) end()
    },
    finish: end
  }
}

/** Realtime requires 24 kHz PCM. */
export function pcm24k(pcm: Buffer): Buffer {
  const count = pcm.length / 2
  const output = Buffer.alloc(Math.floor(count * 1.5) * 2)
  for (let i = 0; i < output.length / 2; i++) {
    const pos = (i * 2) / 3
    const index = Math.floor(pos)
    const a = pcm.readInt16LE(index * 2)
    const b = pcm.readInt16LE(Math.min(index + 1, count - 1) * 2)
    output.writeInt16LE(Math.round(a + (b - a) * (pos - index)), i * 2)
  }
  return output
}

const NETWORK_CODES =
  /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE)$|CERT|SSL|TLS/
/** Worth reconnecting an established recognition for; a wrong host or a bad certificate is not */
const RETRYABLE_NETWORK_CODES =
  /^(EAI_AGAIN|ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE)$/

/**
 * A failure in words the user can act on, with the status or code in brackets.
 * The server's own message is never shown: it may echo part of the key
 */
function openAIFailure(status?: number, code?: unknown): RecognizerFailure {
  const said = typeof code === 'string' && code ? code : undefined
  const detail = status ? `（HTTP ${status}）` : said ? `（${said}）` : ''
  if (status === 401 || said === 'invalid_api_key')
    return {
      message: `OpenAI API Key 无效，请到「设置 → 语音」重新填写${detail}`,
      shared: true
    }
  if (status === 403)
    return { message: `OpenAI 拒绝了语音识别，请检查账户及模型权限${detail}`, shared: true }
  if (status === 429 || said === 'rate_limit_exceeded' || said === 'insufficient_quota')
    return {
      message: `OpenAI 语音识别超出额度或速率限制，请检查账户额度后重试${detail}`,
      shared: true
    }
  if (status)
    return { message: `OpenAI 语音识别连接失败${detail}`, shared: true, retryable: status >= 500 }
  if (said && NETWORK_CODES.test(said))
    return {
      message: `连不上 OpenAI，请检查网络${detail}`,
      shared: true,
      retryable: RETRYABLE_NETWORK_CODES.test(said)
    }
  return {
    message: `OpenAI 语音识别失败${detail}`,
    retryable: said === 'server_error'
  }
}

export function createOpenAIRecognizer(
  { apiKey, maxSentenceSilence }: RecognizerOptions,
  callbacks: RecognizerCallbacks
): Recognizer {
  const silenceMs = Math.min(6000, Math.max(200, maxSentenceSilence ?? 800))
  let socket: WebSocket | undefined
  let disposed = false
  let finishing = false
  /** Turns committed whose transcript has not been passed on yet */
  let pending = 0
  const items = new Map<string, { partial: string; final?: string }>()
  const order: string[] = []
  let lastPartial = ''
  const send = (event: object) => socket?.send(JSON.stringify(event))
  const detector = turnDetector(
    silenceMs,
    (pcm) => {
      send({ type: 'input_audio_buffer.append', audio: pcm24k(pcm).toString('base64') })
    },
    () => {
      pending++
      send({ type: 'input_audio_buffer.commit' })
    }
  )
  const publish = () => {
    // Completions of different turns may arrive out of order; pass them on in commit order
    while (order.length) {
      const id = order[0]
      const item = items.get(id)
      if (item?.final === undefined) break
      order.shift()
      items.delete(id)
      pending = Math.max(0, pending - 1)
      lastPartial = ''
      callbacks.sentence(item.final, true)
    }
    const id = order[0] ?? items.keys().next().value
    const partial = id ? items.get(id)?.partial : undefined
    if (partial && partial !== lastPartial) {
      lastPartial = partial
      callbacks.sentence(partial, false)
    }
    if (finishing && !pending) callbacks.finished()
  }
  const item = (id: string) => {
    const found = items.get(id) ?? { partial: '' }
    items.set(id, found)
    return found
  }
  return {
    start() {
      socket = new WebSocket(REALTIME_URL, { headers: { Authorization: `Bearer ${apiKey}` } })
      socket.on('open', () =>
        send({
          type: 'session.update',
          session: {
            type: 'transcription',
            audio: {
              input: {
                format: { type: 'audio/pcm', rate: 24000 },
                transcription: { model: 'gpt-live-transcribe', delay: 'low' },
                turn_detection: null
              }
            }
          }
        })
      )
      socket.on('message', (data: WebSocket.Data) => {
        if (disposed) return
        let event
        try {
          event = JSON.parse(data.toString())
        } catch {
          return
        }
        const id = typeof event.item_id === 'string' ? event.item_id : undefined
        if (event.type === 'session.updated') callbacks.ready()
        else if (event.type === 'input_audio_buffer.committed' && id) {
          if (!order.includes(id)) order.push(id)
          publish()
        } else if (event.type === PREFIX + 'delta' && id) {
          item(id).partial += String(event.delta ?? '')
          publish()
        } else if (event.type === PREFIX + 'completed' && id) {
          const found = item(id)
          found.final = String(event.transcript ?? found.partial)
          publish()
        } else if (event.type === PREFIX + 'failed' && id) {
          // One turn lost, not the recognition: it ends as a sentence that came to nothing
          item(id).final = ''
          publish()
        } else if (event.type === 'error') {
          callbacks.error(openAIFailure(undefined, event.error?.code))
        }
      })
      socket.on('error', (error: Error & { code?: string }) => {
        if (disposed) return
        const status = /Unexpected server response: (\d+)/.exec(error.message)?.[1]
        callbacks.error(openAIFailure(status ? Number(status) : undefined, error.code))
      })
      socket.on('close', () => {
        if (disposed) return
        if (finishing) callbacks.finished()
        // Also how a session past its time limit ends
        else
          callbacks.error({ message: 'OpenAI 语音识别连接中断，请重新开始监听', retryable: true })
      })
    },
    append: detector.append,
    finish() {
      finishing = true
      detector.finish()
      if (!pending) callbacks.finished()
    },
    dispose() {
      disposed = true
      socket?.removeAllListeners()
      // ws reports a handshake cancelled by close() asynchronously
      socket?.on('error', () => undefined)
      if (socket?.readyState === WebSocket.OPEN || socket?.readyState === WebSocket.CONNECTING)
        socket.close()
    }
  }
}
