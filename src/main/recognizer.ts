import type { TranscriptionProvider } from '../shared/transcription'
import { createOpenAIRecognizer } from './openai-transcription'

/**
 * One recognition of one audio source by a speech service other than Fun-ASR.
 * `transcription.ts` owns everything around it — the source's session, the
 * audio buffered until `ready()`, the start timeout, reconnecting after a
 * retryable failure, the stop drain, and where sentences go — so a service
 * only has to speak its own protocol. Fun-ASR predates this interface and is
 * still built into `transcription.ts`
 */
export interface Recognizer {
  /** Connect and configure; `ready()` once audio can be sent */
  start(): void
  /** 16 kHz mono PCM16, as the renderer captures it */
  append(pcm: Buffer): void
  /** No more audio: return what was heard, then `finished()` */
  finish(): void
  /** Close at once, calling nothing back */
  dispose(): void
}

export interface RecognizerFailure {
  /** For the user, in Chinese; never the service's own text, which may echo a key or speech */
  message: string
  /** About the key, the account or the network, so every source fails alike and none is named */
  shared?: boolean
  /** Transient: an established recognition reconnects instead of stopping */
  retryable?: boolean
}

export interface RecognizerCallbacks {
  ready(): void
  /**
   * The open sentence so far (`final` false, each call replacing the last), or
   * the finished sentence (`final` true; empty if it came to nothing). The next
   * call after a final starts a new sentence
   */
  sentence(text: string, final: boolean): void
  error(failure: RecognizerFailure): void
  /** Everything heard before `finish()` has come back */
  finished(): void
}

export interface RecognizerOptions {
  apiKey: string
  /** Silence (ms) that ends a sentence; the service's default when absent */
  maxSentenceSilence?: number
}

interface RecognizerEntry {
  create(options: RecognizerOptions, callbacks: RecognizerCallbacks): Recognizer
  /** How long a stop waits for `finished()` before closing anyway */
  drainMs: number
}

/** Every provider in `TRANSCRIPTION_PROVIDERS` but Fun-ASR needs an entry here */
const RECOGNIZERS: Record<Exclude<TranscriptionProvider, 'dashscope'>, RecognizerEntry> = {
  // A turn is transcribed after it is committed, so the last one needs a moment
  'openai-realtime': { create: createOpenAIRecognizer, drainMs: 5000 }
}

export function recognizerFor(provider: TranscriptionProvider): RecognizerEntry | undefined {
  return provider === 'dashscope' ? undefined : RECOGNIZERS[provider]
}
