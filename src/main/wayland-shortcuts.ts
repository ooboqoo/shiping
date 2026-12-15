import { sessionBus, Variant, type Message, type MessageBus } from 'dbus-native'
import { toXdgTrigger } from 'wayland-global-shortcut'
import { APP_ID } from '../shared/app-id'

const PORTAL = 'org.freedesktop.portal.Desktop'
const PORTAL_PATH = '/org/freedesktop/portal/desktop'
const GS = 'org.freedesktop.portal.GlobalShortcuts'
const REQUEST = 'org.freedesktop.portal.Request'
const REQUEST_ROOT = '/org/freedesktop/portal/desktop/request'
const SESSION = 'org.freedesktop.portal.Session'

export interface PortalShortcut {
  /** The action the callback belongs to (the page's action name) */
  action: string
  /** An Electron accelerator, e.g. `CommandOrControl+Alt+S` */
  accelerator: string
  /** Shown by the desktop's shortcut settings and its consent dialog */
  description: string
  /** Called when the shortcut is pressed (the portal also reports the release) */
  callback: () => void
}

export interface PortalBindResult {
  /** Actions the portal accepted */
  bound: Set<string>
  /** Why binding failed as a whole, if it did */
  error?: string
}

/** Whether this process runs inside a Wayland session, XWayland included */
export function isWaylandSession(): boolean {
  return (
    process.platform === 'linux' &&
    (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY)
  )
}

/**
 * The XDG Desktop Portal GlobalShortcuts interface is how Wayland delivers
 * system-wide keys. Electron's own `globalShortcut` only reaches it in native
 * Wayland; under XWayland it falls back to X11 grabs, which stop working as soon
 * as another app owns the keyboard. This client is used there instead.
 */
export class PortalShortcuts {
  private bus: MessageBus | null = null
  private session = ''
  private token = 0
  private pending = new Map<
    string,
    { resolve: (r: PortalResponse) => void; reject: (e: Error) => void }
  >()
  private bindings = new Map<string, PortalShortcut>()
  private bound = new Set<string>()
  private signature = ''
  /** Binds can be slow (the desktop may ask the user); keep them in order */
  private queue: Promise<unknown> = Promise.resolve()

  /** Binds exactly this set; a changed set is rebound in one portal request */
  replace(shortcuts: PortalShortcut[]): Promise<PortalBindResult> {
    const task = this.queue.then(() => this.doReplace(shortcuts))
    this.queue = task.then(
      () => undefined,
      () => undefined
    )
    return task
  }

  private async doReplace(shortcuts: PortalShortcut[]): Promise<PortalBindResult> {
    const entries: Array<[string, PortalShortcut]> = []
    const seen = new Set<string>()
    for (const shortcut of shortcuts) {
      let trigger: string | null = null
      try {
        trigger = toXdgTrigger(shortcut.accelerator)
      } catch (error) {
        console.warn('Cannot express a shortcut as an XDG trigger:', shortcut.accelerator, error)
      }
      // Two actions on one key: the first keeps it, the other is left unbound
      if (!trigger || seen.has(trigger)) continue
      seen.add(trigger)
      entries.push([trigger, shortcut])
    }
    const signature = entries
      .map(([trigger, shortcut]) => `${trigger}:${shortcut.action}`)
      .join('\n')
    if (signature === this.signature) return { bound: new Set(this.bound) }
    this.signature = signature
    this.bindings = new Map(entries)
    this.bound = new Set()
    try {
      const bus = await this.connect()
      await this.closeSession(bus)
      if (!entries.length) return { bound: new Set() }
      this.session = await this.createSession(bus)
      const accepted = await this.bindShortcuts(bus, entries)
      this.bound = new Set()
      for (const [trigger, shortcut] of entries) {
        if (accepted.has(trigger)) this.bound.add(shortcut.action)
      }
      return { bound: new Set(this.bound) }
    } catch (error) {
      if (this.bus) await this.closeSession(this.bus).catch(() => {})
      this.session = ''
      this.signature = ''
      return { bound: new Set(), error: error instanceof Error ? error.message : String(error) }
    }
  }

  /** Drops the session, e.g. while the settings page records a new key */
  clear(): Promise<void> {
    const task = this.queue.then(() => this.doClear())
    this.queue = task.then(
      () => undefined,
      () => undefined
    )
    return task
  }

  private async doClear(): Promise<void> {
    this.signature = ''
    this.bound = new Set()
    if (!this.bus) return
    await this.closeSession(this.bus)
  }

  destroy(): Promise<void> {
    const task = this.queue.then(() => this.doDestroy())
    this.queue = task.then(
      () => undefined,
      () => undefined
    )
    return task
  }

  private async doDestroy(): Promise<void> {
    const bus = this.bus
    this.bus = null
    this.session = ''
    this.signature = ''
    this.bound = new Set()
    if (!bus) return
    await this.closeSession(bus).catch(() => {})
    await bus.close().catch(() => {})
  }

  private async connect(): Promise<MessageBus> {
    if (this.bus) return this.bus
    const bus = sessionBus()
    this.bus = bus
    bus.connection.on('message', (message: Message) => this.onMessage(message))
    await bus.getId()
    await bus.addMatch(`type='signal',interface='${REQUEST}',member='Response'`)
    await bus.addMatch(`type='signal',interface='${GS}',member='Activated'`)
    await bus.addMatch(`type='signal',interface='${GS}',member='Deactivated'`)
    try {
      await bus.invoke({
        destination: PORTAL,
        path: PORTAL_PATH,
        interface: 'org.freedesktop.host.portal.Registry',
        member: 'Register',
        signature: 'sa{sv}',
        body: [APP_ID, {}]
      })
    } catch (error) {
      console.warn('xdg-desktop-portal did not accept the app id:', error)
    }
    return bus
  }

  private onMessage(message: Message): void {
    if (message.type !== 4) return
    if (message.interface === REQUEST && message.member === 'Response') {
      const [code, results] = message.body ?? []
      this.pending.get(message.path ?? '')?.resolve({
        code: Number(code),
        results: (results as Record<string, unknown>) ?? {}
      })
      return
    }
    if (message.interface !== GS) return
    if (message.member !== 'Activated' && message.member !== 'Deactivated') return
    const [session, trigger] = message.body ?? []
    if (session !== this.session) return
    // Press, as Electron's globalShortcut does; waiting for the release could
    // lose the key if an action moves focus before the keys are let go
    if (message.member !== 'Activated') return
    const shortcut = this.bindings.get(String(trigger))
    shortcut?.callback()
  }

  private nextToken(): string {
    return `shiping_${process.pid}_${++this.token}`
  }

  private requestPath(bus: MessageBus, token: string): string {
    const sender = (bus.name ?? '').slice(1).replace(/\./g, '_')
    return `${REQUEST_ROOT}/${sender}/${token}`
  }

  private request(
    bus: MessageBus,
    method: string,
    signature: string,
    body: unknown[]
  ): Promise<PortalResponse> {
    const token = this.nextToken()
    let path = this.requestPath(bus, token)
    const response = new Promise<PortalResponse>((resolve, reject) => {
      this.pending.set(path, { resolve, reject })
    })
    // The portal answers with a Request path that usually matches the token
    const moved = (actual: string): void => {
      if (!actual || actual === path) return
      const pending = this.pending.get(path)
      if (pending) {
        this.pending.delete(path)
        this.pending.set(actual, pending)
      }
      path = actual
    }
    void bus
      .invoke<unknown>({
        destination: PORTAL,
        path: PORTAL_PATH,
        interface: GS,
        member: method,
        signature,
        body
      })
      .then((result) => {
        // A single out argument comes back unwrapped, several as an array
        const handle = typeof result === 'string' ? result : Array.isArray(result) ? result[0] : ''
        moved(typeof handle === 'string' ? handle : '')
      })
      .catch((error: unknown) => {
        this.pending.get(path)?.reject(error instanceof Error ? error : new Error(String(error)))
      })
    return response.finally(() => this.pending.delete(path))
  }

  private async createSession(bus: MessageBus): Promise<string> {
    const token = this.nextToken()
    const response = await this.request(bus, 'CreateSession', 'a{sv}', [
      {
        handle_token: new Variant('s', token),
        session_handle_token: new Variant('s', `${token}_session`)
      }
    ])
    if (response.code !== 0)
      throw new Error(`CreateSession failed with response code ${response.code}`)
    const handle = response.results.session_handle
    if (typeof handle !== 'string' || !handle)
      throw new Error('The portal returned no session handle')
    return handle
  }

  private async bindShortcuts(
    bus: MessageBus,
    entries: Array<[string, PortalShortcut]>
  ): Promise<Set<string>> {
    const shortcuts = entries.map(([trigger, shortcut]) => [
      trigger,
      {
        description: new Variant('s', shortcut.description),
        preferred_trigger: new Variant('s', trigger)
      }
    ])
    const token = this.nextToken()
    const response = await this.request(bus, 'BindShortcuts', 'oa(sa{sv})sa{sv}', [
      this.session,
      shortcuts,
      '',
      { handle_token: new Variant('s', token) }
    ])
    if (response.code !== 0) {
      throw new Error(`BindShortcuts failed with response code ${response.code}`)
    }
    const accepted = new Set<string>()
    const bound = response.results.shortcuts
    if (Array.isArray(bound)) {
      for (const entry of bound) {
        if (Array.isArray(entry) && typeof entry[0] === 'string') accepted.add(entry[0])
      }
    }
    return accepted
  }

  private async closeSession(bus: MessageBus): Promise<void> {
    const session = this.session
    this.session = ''
    if (!session) return
    await bus
      .invoke({
        destination: PORTAL,
        path: session,
        interface: SESSION,
        member: 'Close',
        signature: '',
        body: []
      })
      .catch(() => {})
  }
}

interface PortalResponse {
  code: number
  results: Record<string, unknown>
}
