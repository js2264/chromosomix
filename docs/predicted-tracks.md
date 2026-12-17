# Tracks predicted from the sequence — survey and design

> **Status: proposed.** Nothing here is built in this repository. A prototype outside it —
> the 26-track yeastNN model exported to ONNX and run in onnxruntime-web, in headless Chromium,
> on WebAssembly and WebGPU — is what the numbers below come from; the export tool, its tests and
> a benchmark page are on yeastNN's branch `js/festive-newton-1axun0` (`gcp-export`,
> `scripts/browser_bench/`). When the decision is taken the design becomes a numbered `SPECS.md`
> section in the usual way, with its own refusals.

Working document for a feature that does not exist yet: coverage tracks — ATAC, MNase, Pol II,
histone marks, factors, cohesin — **predicted from the reference sequence by a neural network, in
the browser**, either once over a chosen extent (*one-time*) or tile by tile as the reader browses
(*dynamic*). The model is yeastNN's Genomic Coverage Predictor (GCP): a 1D U-Net with a dilated,
self-attending bottleneck that reads 16 kb of one-hot DNA and predicts every track over the central
2 kb at single-base resolution. The first target is its 26-track *S. cerevisiae* model
(`conf/experiment/26-tracks.yaml`, run `2026-09-07_13-24-42`: 22.3 M parameters, 21.3 GMAC a
window, mean validation Pearson 0.64).

It reads the code as it is today, says where such a feature plugs in and why, reports what was
measured, and ends with a phased plan and the questions only the author can answer.

---

## 0. The short version

| Question | Answer | Why, in one line |
|---|---|---|
| Can the model run in a browser at all? | **Yes, exactly** | Exported to ONNX it is 1,151 standard nodes (1D convolutions, grouped and dilated, GELU, LayerNorm, attention, nearest resize, softplus); onnxruntime reproduces PyTorch to 4 × 10⁻⁶ relative, and onnxruntime-web's WebAssembly and WebGPU agree with it to ~10⁻⁴ |
| Without a server? | **Yes, and it has to be** | C1 and §13 refuse server-side computation of any kind; the model is a file like any other, read where it lives, and the sequence never leaves the machine |
| How fast on a CPU? | **~2 s a window on one core, ~0.5 s on four** | Measured in Chromium on a 2.1 GHz server core (a recent laptop's are faster): onnxruntime-web's WebAssembly is ~4× slower than native per core. The app sends no COOP/COEP (§21), so one session gets one thread; **a pool of single-threaded sessions in separate workers** scales almost linearly and beats onnxruntime's own threads |
| How fast on a GPU? | **Not measured here — estimated 20–150 ms a window** | No GPU in the container; WebGPU was proven *correct* on a software adapter only. `scripts/browser_bench/` measures it on a real machine in a minute — Phase 0 |
| One-time or dynamic? | **Both, on one design**: tiles anchored to the genome, computed by a model worker, kept in one cache | A tile `[k·2 kb, (k+1)·2 kb)` is a function of the sequence alone, so a predicted lane is a lazily read file, not a view-dependent derivation — which is what §18.4 holds a lane to |
| Whole yeast genome, once? | **~6,100 windows: ~1 h on a 4-worker CPU pool, minutes on a GPU** | Stride = output length (no overlap); a *scan* task with a pre-flight figure, progress and a cancel (§18.6) |
| While browsing? | **A gene-sized window (≤ 6 tiles) in ~1–3 s on CPU, sub-second on GPU** | Visible tiles first, centre out, one tile of margin; a cap on tiles per view beyond which the lane says *zoom in, or run the task* |
| What does it cost to ship? | **7 MB (gzip) of runtime, loaded on first use; 45 MB of model, read from where it lives** | onnxruntime-web's WebGPU build carries its WebAssembly EP; fp16-stored weights halve the model at no measurable cost |
| Is there a trap? | **One, found and avoided** | onnxruntime-web 1.31's WebGPU EP drops the GELU of a `Conv → GELU → Clip` chain at optimisation level ≥ `extended`; the trained model clamps every GELU, so its graph as trained is wrong on WebGPU and right on WASM. `gcp-export` drops the clamp, a no-op at fp32 |
| Where does it start? | **Behind a dev feature, `predict` (§29)**, as a 1D task first | The catalogue already has the shape: base composition is a task that reads the reference and returns tracks (§18.5, `run/composition.ts`) |

---

## 1. What is asked, and what already exists

### 1.1 The two readings of the request

- **One-time** — *predict these tracks over this extent once, and let me look at them, compare them
  and save them.* An analysis task: framed, priced, run, its result a set of synthetic tracks
  (§18.5) with bigWig, bedGraph and TSV exports (§18.7).
- **Dynamic** — *as I browse a sequence, show me what the model predicts here.* A lane whose values
  are computed when a window asks for them, as a bigWig's are read when a window asks for them.

Both need the same three things: a model the app can run, a worker to run it in, and a rule for
which windows of the sequence go through the model. §4 makes that rule the same for both.

A third reading needs none of this and works today: **precomputed** — `gcp-predict` on a GPU
(or `--stride 2000` on a CPU: 17 minutes for the yeast genome on four cores) writes a bigWig per
track, which the app opens like any other and a store can list beside the genome. It is the right
answer for the one genome a model was trained on, and the wrong one for everything the browser is
for: a reader's own assembly, a designed or edited chromosome (§27), a variant, a model nobody has
run over the reader's sequence yet.

### 1.2 What the app already has

| Need | Already there | Where |
|---|---|---|
| The reference's residues, by range or whole | `SequenceReader.read(contig, start, end)` / `bases(contig)` over a FASTA, an indexed FASTA or a `.2bit` | `analysis/job.ts`, §8.8, §8.21 |
| A task that reads the reference and returns tracks | Base composition, venue `annotations`, `outputs: ['profile']` | `analysis/tasks/composition.ts`, `analysis/run/composition.ts` |
| A computed vector drawn as a track | A bin-vector source registered with the annotations worker, sampled like a bigWig; `firstBin` lets it cover part of the genome | `annotations/worker/binVector.ts`, §18.5 |
| A row whose values change after it is drawn | The synthetic row's `revision`, compared once a frame by each sample cache | §18.5 |
| Exports of a computed track | bigWig, bedGraph, TSV | §18.7 |
| Cost classes and a pre-flight figure | *free / bounded / scan*, progress, cancel, one job at a time per session | §18.3, §18.6 |
| Helper workers fed copies, not shared memory | `analysis/pearsonThreads.ts`, `analysis/likelihoodThreads.ts` | §18.3, §25.6 |
| Circular sequences and their origins | Declared per sequence; tasks window round the origin | §8.15 |
| A way to land unfinished work on `main` | Dev features: off is absent | §29, `state/devFeatures.ts` |

What it does not have: a runtime for neural networks, a fourth worker, and a file kind for a model.

### 1.3 The model, as it matters here

| | 26-track model |
|---|---|
| Input | one-hot DNA `(batch, 4, 16000)`, rows A, C, G, T, anything else all zeros |
| Output | `(batch, 26, 2000)`: the central 2 kb (offset 7 kb), softplus, in arcsinh space; `sinh(y) · scale` is approximate CPM (`norm_params`, per track) |
| Groups | accessibility (2), transcription (3), nucleosomes (12), factors (5), cohesin/replication (4) |
| Size | 22.3 M parameters: 89 MB as fp32, 45 MB with fp16-stored weights |
| Compute | 21.3 GMAC a window; the trunk (stem, encoder, bottleneck, decoder) is ~83 % of it |
| Larger siblings | 93 tracks 32 GMAC, 345 tracks 59, 532 tracks 86 — the heads grow with the tracks |
| Trained with | windows at a 50 bp stride, ≤ 5 % `N`, reverse-complement augmentation; the attention's learned positions fix the input at 16 kb |

The architecture fixes the arithmetic: **every 2 kb of output costs one full 16 kb pass**, and
nothing can be shared between neighbouring windows past the attention, which mixes the whole
window. So the cost of a view is the number of 2 kb tiles in it, and the only levers are fewer
tiles, faster passes, or a model trained to emit a longer output per pass (§10, Q5).

---

## 2. What was measured

Everything in this section was run in this container (4 vCPU Xeon at 2.1 GHz, no GPU) on the
26-track model's architecture and the run's own configuration, with **random weights** — the
checkpoints are not in either repository. Speed and correctness do not depend on the weights; the
quality of the tracks, and the effect of tiling on it, do (§2.4).

### 2.1 Export

`torch.onnx.export` (TorchScript path, opset 17) produces a graph of 1,397 nodes (1,151 once the
clamp of §2.3 is dropped) whose parameter count matches the run's log exactly (22,292,042), so the
configuration rebuilds the trained model.
onnxruntime (CPU) reproduces PyTorch to a largest absolute difference of 1.3 × 10⁻⁴ on outputs up to
38 — **4 × 10⁻⁶ relative**. Three changes were needed, none of which changes a number at fp32: the
per-track output dict stacked into one tensor in the configuration's track order; `sinh` written as
exponentials (the exporter has no `aten::sinh`); and the export traced with autograd on, since under
`no_grad` an eval-mode `MultiheadAttention` takes a fused path the exporter cannot translate. A
fourth, dropping the GELU clamp, is §2.3's.

### 2.2 Speed

| Runtime | ms / window | Whole genome (6,088 windows) |
|---|---|---|
| onnxruntime-web WASM, 1 worker, Chromium, no COOP/COEP | 1,913–2,064 | 3.2 h |
| WASM, 2 workers × 1 thread | 963 | 1.6 h |
| **WASM, 4 workers × 1 thread** | **532** | **54 min** |
| WASM, 1 worker × 4 threads, cross-origin isolated | 866 | 88 min |
| onnxruntime-web WASM in Node, 1 thread / 4 threads | 2,215 / 678 | 3.7 h / 69 min |
| native onnxruntime CPU, 1 thread / 4 threads (reference) | 519 / 165 | 53 min / 17 min |
| WebGPU, integrated GPU | *est.* 80–150 | *est.* 8–15 min |
| WebGPU, Apple M-series | *est.* 30–80 | *est.* 3–8 min |
| WebGPU, discrete GPU | *est.* 10–30 | *est.* 1–3 min |

The WebGPU rows are **estimates**, from the model's 21.3 GMAC and the throughput onnxruntime-web
reaches on convolutional networks of that size; they are what Phase 0 replaces with measurements.

Three findings shape the design:

- **A page without COOP/COEP gets one thread per session** — onnxruntime-web says so and falls back
  — and this app sends neither header, on the site (§21) or on the desktop (`electron/main.cts`,
  for remote buckets that send no CORP). Neither changes for this.
- **A pool of single-threaded sessions in separate workers needs no shared memory and scales almost
  linearly** — 1.91, 0.96 and 0.53 s a window for 1, 2 and 4 workers — beating onnxruntime's own
  four threads under isolation (0.87 s), because windows are independent and a thread pool
  synchronises inside every layer. It costs a copy of the model per worker: peak Chromium RSS 0.8,
  1.1 and 1.8 GB.
- **Batching does not help on CPU** (four windows in one call: 732 ms a window against 678), and
  asking for some groups' outputs only saves ≤ 9 % on this model, the trunk being most of it; on
  the 345- and 532-track models, whose heads dominate, per-group outputs (`gcp-export
  --per-group-outputs`) let the lane run only the groups drawn.

### 2.3 Correctness on WebGPU, and the trap

The WebGPU execution provider was run on Chromium's software adapter (SwiftShader) — useless for
time, sufficient for numbers — with every stage of the network exposed as an output and compared
with WASM:

- **JSEP** (`onnxruntime-web/all`, the older JavaScript kernels) agrees at every stage (≤ 7.5 × 10⁻⁴
  relative), but runs the five `Softplus` nodes on the CPU, copying between devices each time.
- **The native WebGPU EP** (`onnxruntime-web/webgpu`) places every compute node on the GPU, and was
  **wrong from the first layer**: the output mean 14,768 against 7.77. Bisected to a two-node
  model: at graph optimisation level `extended` or `all`, `Conv → GELU → Clip` returns the
  convolution's output, the GELU gone; `Conv → GELU` alone, `Conv → Relu`, `Conv → Clip` and the
  opset-20 `Gelu` op are right, and so is everything at level `basic`. The model's `_ClampedGELU`
  clamps every activation to ±10⁴ for bf16 training, so its graph as trained hits this 82 times.
  Dropping the clamp — a no-op at fp32, checked to the bit — makes the native EP agree with WASM
  to 9 × 10⁻⁵ at full optimisation. yeastNN's `scripts/onnx_webgpu_gelu_clip_repro.py` is a
  reproduction for an upstream report; only the software adapter was available here, so it should
  be confirmed on a real GPU, though a bug that follows the optimisation level is a graph rewrite's,
  not a driver's.

The lesson is general: **a runtime can be silently wrong**, so the app should check its accelerator
against WASM on one window when a session starts, and fall back if they disagree (§7).

### 2.4 Size and precision

| File | Raw | gzip |
|---|---|---|
| Model, fp32 | 89.3 MB | 82.6 MB |
| Model, fp16-stored weights (fp32 compute) | 44.8 MB | 41.0 MB |
| onnxruntime-web, WASM only (`ort-wasm-simd-threaded.wasm`) | 14.8 MB | 3.8 MB |
| onnxruntime-web, WebGPU + WASM (`…asyncify.wasm`) | 28.7 MB | 7.1 MB |
| onnxruntime-web, JSEP (`…jsep.wasm`) | 29.5 MB | 6.9 MB |

fp16-stored weights cost nothing measurable — every track's correlation with fp32 ≥ 0.99997, same
speed — and about 170 MB more memory per session, which holds the fp16 originals beside the fp32
copies it folds them into. A fully fp16 graph (for WebGPU's `shader-f16`) converts but could not be
run here. Dynamic int8 quantisation is a dead end: 3.3× **slower** on CPU (`ConvInteger`) and visibly
less faithful.

What could not be measured, and matters most: **what tiling does to the tracks**. Training saw
windows at a 50 bp stride and `gcp-predict` averages ~40 overlapping predictions per base; a browser
can afford one (stride 2 kb) or two (1 kb). Whether seams show at tile edges, and how much the
Pearson against the observed tracks drops from stride 50 to 2 kb, needs the checkpoint (§9, Phase 0).

---

## 3. Where it fits, and the rules it has to keep

- **C1, C5, §13** — no server-side computation of any kind. Satisfied by construction: the model is
  a file, read where it lives (disk, bucket, store) as every input is, and it runs on the reader's
  machine. A hosted inference endpoint is refused for the same reason a tile server is, and for a
  second one: it would upload the sequence.
- **§18.3** — no analysis on the main thread, the reader worker never given analysis work, every
  job reporting progress and cancellable. A forward pass is 20 ms to 2 s of one thread, so it gets
  **a worker of its own** — never the annotations worker, which answers every lane's `sample` and
  would stall every bigWig behind a pass (the reason its `cancel` exists).
- **§18.4** — a result is a snapshot, and a lane that redraws itself from whatever is loaded is
  what got the on-the-fly 4C lane removed (§8.9). §4.1's grid is what lets a *dynamic* lane keep
  this rule: its values depend on the sequence and the model, never on the view.
- **§18.5** — a synthetic track is a track: the one-time task's outputs are `ProfileOutput`s, and
  everything a bigWig lane has, they have.
- **§18.6** — a whole-genome prediction is a *scan*: explicit, priced in windows and time, with
  progress and a cancel.
- **§12** — the status bar's CPU and memory figures must count the model workers, and nothing the
  feature does may touch the budget of a pan within a block in hand.
- **§29** — it starts as a dev feature, `predict`: off, it leaves no task, no lane, no format in a
  picker and no sentence anywhere.

---

## 4. One design for both modes

### 4.1 Tiles anchored to the genome

Every sequence is cut into **tiles of the model's output length**, `[k·2000, (k+1)·2000)`, the last
one clipped. Tile *k*'s input is `[k·2000 − 7000, k·2000 + 9000)`. A tile's values are a function of
the model, the reference's residues under that input, and two settings (reverse-complement
averaging, output space) — never of the window being looked at. So:

- the dynamic lane is **a lazily read file**: two readers looking at the same place see the same
  numbers whatever they did before, which is §18.4's discipline;
- a tile computed for the lane is the same tile the one-time task would compute, so **one cache
  serves both**, keyed by `(model, reference, sequence, k, settings)`;
- the one-time task is *compute every tile of the extent*, and the lane is *compute the tiles this
  window shows*.

Where the input runs off a sequence it reads as `N`, and the model was trained on windows with at
most 5 % `N` (800 bp of 16 kb): so the first and last four tiles of a linear chromosome — the 8 kb
whose inputs run more than 800 bp past an end, give or take the clipped last tile — are **gaps**,
`NaN`, as the 7 kb `gcp-predict` does not predict either; and a tile whose input is more than 5 %
`N` anywhere is a gap too — a gap and a zero are not the same thing (§18.5). A **declared-circular** sequence (§8.15) has
no ends: its inputs wrap round the origin, so a mitochondrion or a plasmid is predicted everywhere.

Overlap is a setting, not a grid: a stride of 1 kb computes the half-tiles between and averages
two predictions a base, at twice the cost; reverse-complement averaging doubles it again. Their
defaults wait for §2.4's measurement.

### 4.2 The model worker

A fourth worker kind, opened on the first need and closed with the session, as the analysis mount
is (§18.3):

- **On WebGPU, one worker** holds one session and runs windows in small batches.
- **On CPU, a pool**: `min(cores − 1, 4, memory ÷ 400 MB)` workers, each a single-threaded session
  on its own windows, sent each window's residues as bytes (16 KB; one-hot encoding them is the
  worker's business) — the `pearsonThreads` pattern of copies rather than shared memory. Fewer where memory is short, one where nothing else fits.
- **The accelerator is checked, not trusted**: on its first window the WebGPU session's output is
  compared with WASM's; a disagreement (§2.3) drops to the pool and says so in the console.
- **One queue, two priorities**: tiles the reader is looking at first, centre out, then one tile of
  margin either side; then whatever a running task asks for. A tile asked for twice is computed
  once; a tile nobody wants any more is dropped from the queue (a pass in flight runs to its end).
- **Residues come from the annotations worker**, which holds the reference, by range — a window's
  16 kb is one `read` — so the model worker never mounts the FASTA.

The **tile cache** holds finished tiles at full resolution, `26 × 2000` float32s (208 KB) a tile,
least recently used out first, under a budget (say 256 MB ≈ 1,200 tiles ≈ 2.4 Mb of genome); a task
that covers more than the budget keeps its result as a profile at its own bin size instead (§4.3).
Tiles are not persisted (§18.5: the recipe is, the values are not) — Q4 asks whether predictions
should be the exception.

### 4.3 One-time: the *Predicted coverage* task

A 1D task beside base composition, in the same shape:

- **Parameters**: the reference; the model; the tracks to make, by group; the extent (the window on
  screen, the sequences ticked, or the genome); the bin size of the result (1 bp up to a few Mb,
  10 bp by default above a megabase — 26 genome-wide tracks at 1 bp are 1.3 GB); overlap and
  reverse-complement averaging; and the output space, CPM or arcsinh.
- **Estimate**: *scan* above a few tiles — *6,088 windows of 16 kb, about 54 min on 4 CPU workers*
  or *about 6 min on this GPU*, the rate measured by the worker's first window on this machine, not
  assumed.
- **Output**: one `ProfileOutput` per track, grouped by the model's groups (`group`), coloured by
  group, labelled with the model and the track (*ATAC · gcp 26-tracks*), with the model's
  description of the track as its summary line.
- **Provenance**: the model's file and its `gcp-onnx/1` metadata (experiment, run, epoch, the metric
  it was chosen on), the reference, the grid, the runtime (WebGPU or WASM), and the agreement check.

Values are not persisted; a reload brings the rows back `detached` with **Recompute** (§18.5).

### 4.4 Dynamic: the predicted lane

Opening a model adds its tracks to the Tracks card as **predicted rows** — a `*` after the name, as a
synthetic row wears, its tooltip the provenance — hidden except for a group the reader picks, so a
model of 532 tracks does not open 532 lanes. Each row is registered with the annotations worker as
a **lazy bin-vector source**: its `sample` answers from the tile cache, leaves `NaN` where a tile is
pending, and asks the model worker for the tiles it lacks; each tile that lands bumps the row's
`revision`, and the lane fetches again on its next frame (§18.5's mechanism, unchanged). The pending
stretch is drawn as pending — hatched, as a read in flight is — not as a gap.

**A cap on tiles per view** keeps the lane bounded (§18.6): past it (say 48 tiles, ~100 kb), the
lane draws the tiles it already has and says once, in its row, *zoom in to predict here, or run
Predicted coverage over this sequence*. A whole chromosome is the task's job, priced and cancellable,
never a side effect of a zoom.

---

## 5. The runtime and how it ships

- **onnxruntime-web, pinned exactly** (as `three` and `electron` are), a devDependency compiled into
  its own chunk and imported only by the model worker, so a session that never opens a model pays
  nothing. `onnxruntime-web/webgpu` (asyncify build, 7.1 MB gzip) carries both the WebGPU and the
  WASM execution providers; the CPU pool can load the plain WASM build (3.8 MB) instead, whose
  workers start in half the time.
- **WebGPU** needs nothing of the page — no header, no isolation. Chrome and Edge have it; Safari and
  Firefox have shipped it on most platforms; where `navigator.gpu` is absent the pool runs alone.
- **CSP** (`scripts/csp.mjs`): `'wasm-unsafe-eval'` is already there for h5wasm; the runtime's files
  come from `'self'` and a model over `connect-src`. Nothing to add.
- **The archived builds** (`docs/deploy.md`: ~5 MB each, twenty kept, a 1 GB Pages limit) cannot each
  carry 15–30 MB of runtime. Either the runtime lives once at a versioned path the archived builds
  share (`/runtime/onnxruntime-web/1.31.1/`, immutable, like the demo data on the bucket), or the
  pinned builds leave the feature out. Q2.
- **The PWA** must not precache the runtime or a model (`scripts/sw-manifest.mjs`); both go into
  the Cache Storage on first use, so a model used once works offline afterwards.
- **The standalone file** (§19, 14 MB) would roughly double with the runtime inlined. Q3.
- **The desktop** is the same bundle; Electron's Chromium has WebGPU. Nothing of its own (§13).
- **The command line** (§18.1: every task on three surfaces) runs the same task with
  onnxruntime-web's WASM build in Node — where `SharedArrayBuffer` needs no header, so a session can
  use threads (678 ms a window on four here) — and, if `onnxruntime-node` is installed beside it, the
  native runtime (165 ms on four, CUDA where present). Neither may become a `dependency` of the
  package without §22.2's install-size argument; an optional peer is the likely shape. Q6.
- **Licence**: onnxruntime-web is MIT; its notice goes through `scripts/third-party-notices.mjs`.

---

## 6. The model as a file

**One file, `.onnx`, that describes itself.** `gcp-export` stores a JSON document (`gcp-onnx/1`) in
the model's `metadata_props` under the key `gcp`, and writes the same beside it as `.json`: the
track names in output order, the groups, each track's description, the input and output lengths
and offset, how `N` is encoded, the largest `N` fraction trained on, the output space and the
per-track normalisation, whether reverse-complement averaging is in the graph, the training stride,
the parameter count, and the run it came from (experiment, date, epoch, the metric and value it was
chosen on). The app reads the metadata before any session exists, so a model is recognised,
described in the card and priced without loading a runtime: in the file the exporter writes, the
graph (field 7 of `ModelProto`, 44.8 MB) comes first and `metadata_props` (field 14, 7.7 KB) last, so
a reader takes the graph's length from its prefix in the first bytes and skips it — two small
reads, by range on a remote file.

- **Recognised by content**: an ONNX `ModelProto` carrying a `gcp` entry of a format it knows. An
  ONNX file without one is refused by name — *an ONNX model this viewer cannot read the tracks of* —
  rather than run blind.
- **Matched to the reference by the sequence it reads, not by names**: a model predicts for any
  sequence, so there is no assembly to check; what there is to say, once, is when the reference is
  not the species the model was trained on.
- **Safe to open from anywhere**: an ONNX graph is data, run by a fixed set of kernels; unlike a
  pickled PyTorch checkpoint it cannot carry code. The worst a hostile model can do is be large,
  which a size limit refuses before reading.
- **Published like the demo data**: the lab's 26-track model on the bucket, offered by the
  *Example datasets* store beside the yeast FASTA, its ATAC, MNase and Pol II bigWigs — the observed
  tracks the predictions can be compared with (§8.1).

---

## 7. Correctness and validation

The repository's rule for an analysis — held to its reference implementation, in agreement and in
time — applies whole. **The reference is `gcp-predict`.**

- **Oracle**: a `scripts/make_predicted_oracle.py` writes, with PyTorch and the checkpoint,
  the tracks over a few tiles of the yeast demo FASTA (one with a telomere, one on the
  mitochondrion as circular), into `test/golden/`. The unit test runs the same tiles through
  onnxruntime-web's WASM build in Node and holds them to 10⁻⁴ relative.
- **Grid**: the tiling (offsets, clipping, the 7 kb gaps, the `N` rule, the wrap round a circle) is
  pure arithmetic and tested as such, against hand-computed windows.
- **Accelerator**: the agreement check of §4.2 is itself tested, with a stub session that disagrees.
- **Validation notebook**: a section comparing the browser's tracks with `gcp-predict --stride 2000`
  base for base (they should agree to fp32 rounding), and both with the observed bigWigs at strides
  2000, 1000 and 50 — the number that decides the defaults. **Timing notebook**: windows per second on
  WASM and WebGPU, from `scripts/browser_bench/`'s measurements.
- **UI rule**: the lane, the card and the task's drawer are screenshots before they are done
  (`scripts/ui-gallery.mjs`), pending tiles included.

---

## 8. What it refuses

Each with its mechanism and its way out, in the §13 style:

- **A server, an upload, an account** — C1.
- **The first and last 8 kb of a linear sequence, and windows more than 5 % `N`** — gaps, named once
  in the lane's row; *declare the sequence circular* where it is one.
- **A zoom past the cap** — the lane draws what it has and points at the task.
- **A model this viewer cannot describe** — an ONNX file without `gcp-onnx` metadata, an input that
  is not one-hot DNA, an output layout it does not know.
- **A model too large for this machine** — refused before reading, with its size and the budget.
- **Training, fine-tuning, attribution maps** — not this feature. In-silico mutagenesis over a window
  is a natural *later* task (§9, Phase 4), not a promise.

---

## 9. Phased plan

**Phase 0 — measure what could not be measured here** (yeastNN side; days, no app code)

1. `gcp-export` the real 26-track checkpoint (`--space cpm --fp16-weights`). *Built on yeastNN's
   branch, with tests.*
2. Run `scripts/browser_bench/` on the machines readers have — a recent MacBook, a Windows laptop
   with an integrated GPU, a workstation with a discrete one: ms a window on WebGPU and on the pool,
   and the WebGPU-against-WASM check. *Built.*
3. Tiling's effect on quality: Pearson against the observed tracks on the validation chromosomes
   (XIII, XIV) at strides 2000, 1000 and 50, with and without reverse-complement averaging, and a
   look at the seams. This sets §4.1's defaults.
4. Report the WebGPU EP bug upstream with the two-node reproduction, after confirming it on a GPU.

*Go/no-go*: if WebGPU is ≤ 100 ms a window on a typical laptop and stride 2000 loses little against
stride 50, both modes are worth building; if only the pool is fast enough, the one-time task alone is.

**Phase 1 — the one-time task, behind `predict`**

The model file kind and its card (§6); the model worker with the WebGPU session, the pool and the
agreement check (§4.2); the grid and the tile cache (§4.1); the *Predicted coverage* task returning
grouped profiles with exports (§4.3); the oracle, the grid tests and the CLI task (§5, §7);
`SPECS.md` gains its section — §18.8's catalogue entry, the refusals, the dev-feature line in §29.3.

**Phase 2 — the dynamic lane**

The lazy bin-vector source and the predicted rows (§4.4), the scheduler's priorities and
cancellation, the cap and its sentence, the pending stretch drawn; screenshots; the request and
frame budgets in §12 extended to say that a predicted lane never delays a bigWig's window.

**Phase 3 — ship it**

The runtime's shared path or the pinned builds' exclusion (Q2), the PWA's cache on first use, the
standalone decision (Q3), the example model in the store, the documentation page, the validation and
timing sections rendered; then the dev-feature line deleted.

**Phase 4 — what only in-browser prediction can do**

- **Predicting an edited reference** (§27): an inversion, a deletion, a designed chromosome — the
  synthetic yeast this lab builds — predicted before it is built, which no precomputed bigWig can be.
- **A variant's effect**: reference and alternative windows through the model, the difference as a
  track, for the variants a VCF lane shows (§8.14).
- **Observed against predicted**: the track correlation task (§18.8) and two-track ratios (§7.5) over
  a predicted row and the bigWig it predicts — residuals as a lane.
- Larger models with per-group outputs; fp16 on WebGPU where `shader-f16` exists.

**On yeastNN's side, beside Phase 0**: reconcile `necks` and `group_refinement` (the configs since
78d0049 say one and `architecture.py` on the pushed branch reads the other; `gcp-export` accepts
both); and, if the browser is a target, consider a model whose output is longer per pass (Q5).

---

## 10. Questions only the author can answer

1. **Where do the checkpoints live**, and which model should be the first published one — the
   26-track run of 2026-09-07 (validation Pearson 0.64), or a larger one with per-group outputs?
2. **The archived builds**: the runtime once at a shared, versioned path (and the feature everywhere),
   or the feature left out of `/v/<commit>/` and `/pr/<n>/` (§5)?
3. **The standalone file**: inline the runtime (≈ +20 MB of base64), or the task waits there for a
   runtime it does not have?
4. **Persistence**: predictions cost minutes, not a read. Keep §18.5's rule (recipe only, `detached`
   and *Recompute*), or allow a tile cache in the Cache Storage keyed by model and reference?
5. **Output length**: every 2 kb costs a 16 kb pass, so 87.5 % of the trunk's positions are
   context. The trunk is ~17 of the 21 GMAC and scales with the input; the LCE, necks and heads,
   ~2 GMAC per kb of output, scale with the output. Keeping 7 kb of context each side but emitting
   8 kb a pass (22 kb in, attention over ~690 positions instead of 512) would cost ~40 GMAC per 8 kb,
   **~2.2× less per base**; the per-base heads bound any such gain at ~5×. A training decision, and
   still a better lever than any runtime optimisation.
6. **The command line's runtime**: onnxruntime-web's WASM in Node only (one file, no native code),
   or `onnxruntime-node` as an optional peer for the native speed and CUDA?
