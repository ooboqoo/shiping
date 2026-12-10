/**
 * The speech recognition services, shared by both modes. Adding one: an entry
 * here, its key field in both settings objects (main's `settings.ts` and the
 * renderer store), and a recognizer registered in main's `recognizer.ts`. The
 * settings page, the key checks and the error wording all read this table
 */
export const TRANSCRIPTION_PROVIDERS = {
  dashscope: {
    name: '百炼 Fun-ASR',
    keyField: 'dashscopeApiKey',
    keyLabel: '百炼平台 API Key',
    keySite: '阿里云百炼平台',
    keyURL: 'https://bailian.console.aliyun.com/cn-beijing?tab=model#/api-key',
    note: ''
  },
  'openai-realtime': {
    name: 'OpenAI Realtime',
    keyField: 'openaiTranscriptionApiKey',
    keyLabel: 'OpenAI API Key',
    keySite: 'OpenAI 平台',
    keyURL: 'https://platform.openai.com/api-keys',
    note: '与 AI 模型的 Key 分开填写，按 OpenAI API 用量计费；需要能直连 OpenAI，不经过「网络代理」'
  }
} as const satisfies Record<string, TranscriptionProviderInfo>

export interface TranscriptionProviderInfo {
  /** As listed in 「设置 → 语音」 and named in connection errors */
  name: string
  /** The settings key holding this service's own API key; keys are never shared between services */
  keyField: string
  keyLabel: string
  keySite: string
  keyURL: string
  /** Anything else the key field's note should say */
  note: string
}

export type TranscriptionProvider = keyof typeof TRANSCRIPTION_PROVIDERS
export type TranscriptionKeyField =
  (typeof TRANSCRIPTION_PROVIDERS)[TranscriptionProvider]['keyField']
export const DEFAULT_TRANSCRIPTION_PROVIDER: TranscriptionProvider = 'dashscope'

type VoiceSettings = { transcriptionProvider?: unknown } & Partial<
  Record<TranscriptionKeyField, unknown>
>

export function normalizeTranscriptionProvider(value: unknown): TranscriptionProvider {
  return typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(TRANSCRIPTION_PROVIDERS, value)
    ? (value as TranscriptionProvider)
    : DEFAULT_TRANSCRIPTION_PROVIDER
}

/** The selected service; settings from before the choice existed mean Fun-ASR */
export function transcriptionProvider(
  settings: VoiceSettings
): (typeof TRANSCRIPTION_PROVIDERS)[TranscriptionProvider] {
  return TRANSCRIPTION_PROVIDERS[normalizeTranscriptionProvider(settings.transcriptionProvider)]
}

/** The selected service's own key, never another service's */
export function voiceApiKey(settings: VoiceSettings): string {
  const key = settings[transcriptionProvider(settings).keyField]
  return typeof key === 'string' ? key.trim() : ''
}

/**
 * The key's name as it follows Chinese text (「填写…」, 「输入…」): a name
 * starting with a Latin letter gets the space Chinese typesetting puts there
 */
export function voiceKeyLabel(settings: VoiceSettings): string {
  const label = transcriptionProvider(settings).keyLabel
  return /^[A-Za-z]/.test(label) ? ` ${label}` : label
}
