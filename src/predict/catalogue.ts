/**
 * Which checkpoints there are to pick from (SPECS §34.1).
 *
 * A catalogue is one JSON file beside the models it lists — `index.json` in a
 * folder named `checkpoints/` — so publishing a new version is uploading a
 * model and adding a line, and a reader picks the version they want by name.
 * The lab's is on its public bucket, which is where the app looks unless told
 * otherwise; any other folder can be named instead, the lab's private one among
 * them, read with the reader's own credentials through the bucket scopes the app
 * already signs with (§20, §24.7).
 *
 * ```json
 * { "format": "chromosomix-checkpoints/1",
 *   "checkpoints": [ { "id": "gcp-29-tracks-2026-09-07",
 *                      "title": "Yeast, 29 tracks (2026-09-07)",
 *                      "model": "gcp-29-tracks-2026-09-07/model.onnx",
 *                      "bytes": 59649216, "sha256": "e87e7f39…", "tracks": 29, … } ] }
 * ```
 *
 * `model` is relative to the catalogue or absolute. `sha256` is checked when the
 * model is downloaded, and is also what its predictions are cached under, so two
 * catalogues listing one file share one cache.
 */

/** The only catalogue format this build reads. */
export const CATALOGUE_FORMAT = 'chromosomix-checkpoints/1'

/**
 * Where the app looks for checkpoints unless told otherwise: the lab's public
 * bucket. A folder that does not exist yet answers 404, which the task reports
 * as *no checkpoints published here*, not as a failure.
 */
export const DEFAULT_CATALOGUE = 'https://rsglab-data.s3.eu-west-3.amazonaws.com/checkpoints/'

/** One checkpoint a catalogue lists. */
export interface Checkpoint {
  id: string
  title: string
  /** The model's address, resolved against the catalogue. */
  model: string
  bytes?: number
  sha256?: string
  tracks?: number
  species?: string
  assembly?: string
  trained?: string
  metric?: { name: string; value: number }
  description?: string
  /**
   * What this checkpoint answers with, where the catalogue says (§34.20).
   *
   * Optional, and absent from every index published before the Predictions
   * card existed — so a reader of an older catalogue still sees every model
   * listed under both tasks, and the run refuses a mismatch by name once the
   * model has described itself. An index that says lets the form offer only
   * the models the task can use, which is the better answer and not one that
   * can be demanded of a file somebody else is hosting.
   */
  kind?: 'coverage' | 'matrix'
  /** The catalogue that listed it. */
  catalogue: string
}

/**
 * The address of a catalogue's `index.json`, from what a reader typed: a folder
 * (`…/checkpoints/`), the file itself, or an `s3://bucket/prefix/` address.
 */
export function catalogueIndex(address: string): string {
  let url = address.trim()
  const s3 = /^s3:\/\/([^/]+)\/?(.*)$/i.exec(url)
  if (s3 !== null) url = `https://${s3[1]}.s3.amazonaws.com/${s3[2]}`
  if (/\.json(\?|#|$)/i.test(url)) return url
  return url.endsWith('/') ? `${url}index.json` : `${url}/index.json`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The checkpoints a catalogue lists, or why it cannot be read. */
export function parseCatalogue(json: unknown, index: string): Checkpoint[] | string {
  if (!isRecord(json)) return 'This catalogue is not a JSON object.'
  if (json.format !== CATALOGUE_FORMAT) {
    return `This catalogue is in format ${JSON.stringify(json.format)}, and this viewer reads ${CATALOGUE_FORMAT}.`
  }
  if (!Array.isArray(json.checkpoints)) return 'This catalogue lists no checkpoints.'
  const out: Checkpoint[] = []
  const seen = new Set<string>()
  for (const item of json.checkpoints) {
    if (!isRecord(item)) continue
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    const model = typeof item.model === 'string' ? item.model.trim() : ''
    if (id === '' || model === '' || seen.has(id)) continue
    seen.add(id)
    let resolved: string
    try {
      resolved = new URL(model, index).href
    } catch {
      continue
    }
    const entry: Checkpoint = {
      id,
      title: typeof item.title === 'string' && item.title.trim() !== '' ? item.title.trim() : id,
      model: resolved,
      catalogue: index,
    }
    if (Number(item.bytes) > 0) entry.bytes = Number(item.bytes)
    if (typeof item.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(item.sha256)) entry.sha256 = item.sha256.toLowerCase()
    if (Number(item.tracks) > 0) entry.tracks = Number(item.tracks)
    // Only the two words this means anything as: anything else is a catalogue
    // saying something this viewer has no reading of, and is better ignored
    // than guessed at — the model itself will say when it is described.
    if (item.kind === 'coverage' || item.kind === 'matrix') entry.kind = item.kind
    for (const key of ['species', 'assembly', 'trained', 'description'] as const) {
      if (typeof item[key] === 'string' && item[key] !== '') entry[key] = item[key] as string
    }
    if (isRecord(item.metric) && typeof item.metric.name === 'string' && Number.isFinite(Number(item.metric.value))) {
      entry.metric = { name: item.metric.name, value: Number(item.metric.value) }
    }
    out.push(entry)
  }
  return out
}

/** One line for a checkpoint in a list: its title, tracks and size. */
export function checkpointLine(checkpoint: Checkpoint): string {
  const parts = [checkpoint.title]
  if (checkpoint.tracks !== undefined) parts.push(`${checkpoint.tracks} tracks`)
  if (checkpoint.bytes !== undefined) parts.push(`${Math.round(checkpoint.bytes / 1e6)} MB`)
  return parts.join(' · ')
}
