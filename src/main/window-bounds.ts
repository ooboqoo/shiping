import type { Rectangle } from 'electron'

/** How much of the main window a keyboard move keeps above the bottom edge: its title bar */
const MIN_VISIBLE_HEADER = 48

/**
 * Where a keyboard move (`moveMainWindowBy`, 200px a press) puts the main
 * window: never above the top of the work area, so the title bar cannot slip
 * under the macOS menu bar, and never so low that the title bar leaves the
 * screen. The limits come from the displays the window spans horizontally at
 * its new spot, so it still crosses onto a display stacked above or below, and
 * from all of them once it is off every one sideways. Sideways moves stay free.
 */
export function clampMovedPosition(
  bounds: Rectangle,
  dx: number,
  dy: number,
  workAreas: Rectangle[]
): [number, number] {
  const nextX = bounds.x + dx
  const rawY = bounds.y + dy
  if (workAreas.length === 0) return [nextX, rawY]

  const overlapping = workAreas.filter(
    (area) => area.x < nextX + bounds.width && area.x + area.width > nextX
  )
  const areas = overlapping.length > 0 ? overlapping : workAreas
  const minTop = Math.min(...areas.map((area) => area.y))
  const maxBottom = Math.max(...areas.map((area) => area.y + area.height))
  const maxTop = Math.max(minTop, maxBottom - MIN_VISIBLE_HEADER)
  return [nextX, Math.min(Math.max(rawY, minTop), maxTop)]
}
