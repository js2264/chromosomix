/**
 * Just enough of ONNX's protobuf to describe a model and to check its graph,
 * without a runtime (SPECS §34.2).
 *
 * A model is opened in two steps, and the first must cost nothing like the
 * second. To list a checkpoint's tracks in the task's form, the app needs the
 * JSON the exporter stored in the model's `metadata_props` — kilobytes — and
 * not the graph and its weights, which are tens of megabytes. In the file
 * `gcp-export` writes, the graph is field 7 of `ModelProto` and comes first,
 * and `metadata_props` is field 14 and comes last; so {@link metadataByRange}
 * reads the first bytes, takes the graph's length from its prefix, and reads
 * the tail — two small reads by range on a remote file, two `slice`s on a local
 * one.
 *
 * The second use is {@link geluClipHazard}: onnxruntime-web's WebGPU execution
 * provider drops the GELU of a `Conv → GELU → Clip` chain at graph optimisation
 * level `extended` and above, and returns the convolution's output — garbage,
 * with no error (yeastNN's `scripts/onnx_webgpu_gelu_clip_repro.py`). The
 * models `gcp-export` writes leave the clamp out; a graph that still has one is
 * run at level `basic` on WebGPU, which is right and slower, rather than at a
 * level that is fast and wrong (`runtime.ts`).
 *
 * Read-only and forgiving about what it does not know: an unknown field is
 * skipped by its wire type, as protobuf intends, so a newer exporter's extra
 * fields cost nothing.
 */

/** ModelProto's fields this module reads. */
const MODEL_GRAPH = 7
const MODEL_METADATA = 14
/** GraphProto's node list. */
const GRAPH_NODE = 1
/** NodeProto's fields. */
const NODE_INPUT = 1
const NODE_OUTPUT = 2
const NODE_OP_TYPE = 4
/** StringStringEntryProto's fields. */
const ENTRY_KEY = 1
const ENTRY_VALUE = 2

const utf8 = new TextDecoder()

/** One field as found: its number, wire type and where its payload lies. */
interface Field {
  number: number
  wire: number
  /** For wire type 0, the value; otherwise unused. */
  value: number
  /** Payload bounds within the buffer being walked (wire types 1, 2 and 5). */
  start: number
  end: number
}

/** A protobuf varint at `at`, and where the next byte is. Exact up to 2^53. */
function varint(bytes: Uint8Array, at: number): [number, number] {
  let value = 0
  let scale = 1
  for (let i = at; i < bytes.length; i++) {
    const byte = bytes[i]
    value += (byte & 0x7f) * scale
    if ((byte & 0x80) === 0) return [value, i + 1]
    scale *= 128
    if (scale > 2 ** 63) break
  }
  throw new Error('this is not an ONNX model: a protobuf varint runs off its buffer')
}

/**
 * Every field of one message, in order, without descending into any.
 *
 * Stops cleanly at the end of `bytes[from, to)` and throws on a field that runs
 * past it, which is what a truncated or non-ONNX file looks like.
 */
function* fields(bytes: Uint8Array, from = 0, to = bytes.length): Generator<Field> {
  let at = from
  while (at < to) {
    const [tag, next] = varint(bytes, at)
    const number = Math.floor(tag / 8)
    const wire = tag % 8
    at = next
    if (number === 0) throw new Error('this is not an ONNX model: a protobuf field is numbered 0')
    switch (wire) {
      case 0: {
        const [value, after] = varint(bytes, at)
        yield { number, wire, value, start: at, end: after }
        at = after
        break
      }
      case 1:
        yield { number, wire, value: 0, start: at, end: at + 8 }
        at += 8
        break
      case 2: {
        const [length, after] = varint(bytes, at)
        if (after + length > to) {
          throw new Error('this is not an ONNX model, or it is truncated: a field runs past the end of the file')
        }
        yield { number, wire, value: 0, start: after, end: after + length }
        at = after + length
        break
      }
      case 5:
        yield { number, wire, value: 0, start: at, end: at + 4 }
        at += 4
        break
      default:
        throw new Error(`this is not an ONNX model: protobuf wire type ${wire} is not one ONNX uses`)
    }
  }
}

function stringOf(bytes: Uint8Array, field: Field): string {
  return utf8.decode(bytes.subarray(field.start, field.end))
}

/** The key/value pairs of `metadata_props` found in `bytes[from, to)` of a ModelProto. */
function metadataIn(bytes: Uint8Array, from: number, to: number, into: Map<string, string>): void {
  for (const field of fields(bytes, from, to)) {
    if (field.number !== MODEL_METADATA || field.wire !== 2) continue
    let key = ''
    let value = ''
    for (const part of fields(bytes, field.start, field.end)) {
      if (part.wire !== 2) continue
      if (part.number === ENTRY_KEY) key = stringOf(bytes, part)
      else if (part.number === ENTRY_VALUE) value = stringOf(bytes, part)
    }
    into.set(key, value)
  }
}

/** A whole model's top level: its `metadata_props` and where its graph lies. */
export interface ModelHeader {
  metadata: Map<string, string>
  /** The graph's payload, `[start, end)` within the model's bytes; `null` if it has none. */
  graph: { start: number; end: number } | null
}

/** Read a model held whole. */
export function readModel(bytes: Uint8Array): ModelHeader {
  const metadata = new Map<string, string>()
  let graph: ModelHeader['graph'] = null
  for (const field of fields(bytes)) {
    if (field.number === MODEL_GRAPH && field.wire === 2) graph = { start: field.start, end: field.end }
  }
  metadataIn(bytes, 0, bytes.length, metadata)
  return { metadata, graph }
}

/**
 * A model's `metadata_props`, read by range: the head, then everything after the
 * graph. `read(start, end)` returns those bytes of the file, `size` is its length.
 *
 * The head read is generous (64 KB): the fields before the graph are a version,
 * a producer's name and version and perhaps a doc string. Should the graph not
 * be the first long field after all, the whole file is read rather than guessed
 * at — correct, and only as slow as opening it.
 */
export async function metadataByRange(
  read: (start: number, end: number) => Promise<Uint8Array>,
  size: number,
): Promise<Map<string, string>> {
  const headLength = Math.min(size, 64 * 1024)
  const head = await read(0, headLength)
  const metadata = new Map<string, string>()
  let at = 0
  let graphEnd: number | null = null
  while (at < head.length) {
    const [tag, next] = varint(head, at)
    const number = Math.floor(tag / 8)
    const wire = tag % 8
    if (wire === 2) {
      const [length, after] = varint(head, next)
      if (number === MODEL_GRAPH) {
        graphEnd = after + length
        break
      }
      if (after + length > head.length) break
      if (number === MODEL_METADATA) metadataIn(head, at, after + length, metadata)
      at = after + length
    } else if (wire === 0) {
      at = varint(head, next)[1]
    } else if (wire === 1) {
      at = next + 8
    } else if (wire === 5) {
      at = next + 4
    } else {
      throw new Error(`this is not an ONNX model: protobuf wire type ${wire} is not one ONNX uses`)
    }
  }
  if (graphEnd === null) {
    // No graph within the head: read it all, which settles it either way.
    return readModel(await read(0, size)).metadata
  }
  if (graphEnd > size) throw new Error('this ONNX model is truncated: its graph runs past the end of the file')
  if (graphEnd < size) {
    const tail = await read(graphEnd, size)
    metadataIn(tail, 0, tail.length, metadata)
  }
  return metadata
}

/** One node of a graph, as much of it as {@link geluClipHazard} reads. */
interface Node {
  op: string
  inputs: string[]
  outputs: string[]
}

/** The nodes of a GraphProto held in `bytes[start, end)`. */
export function graphNodes(bytes: Uint8Array, graph: { start: number; end: number }): Node[] {
  const nodes: Node[] = []
  for (const field of fields(bytes, graph.start, graph.end)) {
    if (field.number !== GRAPH_NODE || field.wire !== 2) continue
    const node: Node = { op: '', inputs: [], outputs: [] }
    for (const part of fields(bytes, field.start, field.end)) {
      if (part.wire !== 2) continue
      if (part.number === NODE_INPUT) node.inputs.push(stringOf(bytes, part))
      else if (part.number === NODE_OUTPUT) node.outputs.push(stringOf(bytes, part))
      else if (part.number === NODE_OP_TYPE) node.op = stringOf(bytes, part)
    }
    nodes.push(node)
  }
  return nodes
}

/** Operators that are a GELU in one node. */
const GELU_OPS = new Set(['Gelu', 'FastGelu', 'BiasGelu', 'QuickGelu'])

/**
 * Whether the graph has a `Clip` fed by a GELU: the shape onnxruntime-web's
 * WebGPU EP miscomputes at optimisation level `extended` and above.
 *
 * A GELU is either one of {@link GELU_OPS} or the decomposition `torch.onnx`
 * writes below opset 20 — `x * 0.5 * (1 + erf(x / sqrt 2))`, ending in a `Mul`
 * — recognised as a `Mul` with an `Erf` at most four producers upstream.
 * Erring towards *hazard* is the safe direction: the price of a false alarm is
 * a slower session, the price of a miss is wrong tracks.
 */
export function geluClipHazard(nodes: readonly Node[]): boolean {
  const producer = new Map<string, Node>()
  for (const node of nodes) for (const output of node.outputs) producer.set(output, node)
  const reachesErf = (node: Node, depth: number): boolean => {
    if (node.op === 'Erf') return true
    if (depth === 0) return false
    return node.inputs.some((input) => {
      const up = producer.get(input)
      return up !== undefined && reachesErf(up, depth - 1)
    })
  }
  for (const node of nodes) {
    if (node.op !== 'Clip') continue
    const up = producer.get(node.inputs[0] ?? '')
    if (up === undefined) continue
    if (GELU_OPS.has(up.op)) return true
    if (up.op === 'Mul' && reachesErf(up, 4)) return true
  }
  return false
}
