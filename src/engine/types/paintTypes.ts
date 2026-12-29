export type PaintStroke = {
  /** Stable id (used for sync/undo) */
  id: string
  /** Id of the whole drawn stroke when this is one of its synced segments; undo removes them together. */
  strokeId?: string
  /** Client ownership id */
  ownerId: string
  /** World-space polyline: [x1, y1, x2, y2, ...] */
  points: number[]
  /** Sender timestamps corresponding to each point, used for remote playback. */
  pointTimes?: number[]
  /** Canvas stroke style (e.g. '#ff0000' or 'rgba(255,0,0,0.8)') */
  color: string
  /** Line width in screen px at zoom = 1 */
  width: number
  /** Drawing mode. 'erase' uses destination-out compositing. */
  mode?: 'draw' | 'erase'
  /** When true, stroke is visible to players (umpire-only strokes are hidden from players). */
  sharedForPlayers?: boolean
  /** Whose board it was drawn on ('admin', 'red', 'red:<user id>'); set by the server. */
  board?: string
}

