# Tracks predicted from the sequence — survey and design

> **Status: proposed.** Nothing here is built in this repository. The numbers come from prototypes
> outside it: first the 26-track model's architecture with random weights (§2.1–2.4), then **the
> 29-track checkpoint** on real yeast sequence (§2.5) — exported to ONNX and run in onnxruntime-web
> in headless Chromium on WebAssembly, and on WebGPU both on a software adapter and on **a real GPU**,
> an NVIDIA RTX A4000 rented for twenty minutes. The export tool, its tests, a benchmark page and the
> tiling study are on yeastNN's branch `js/festive-newton-1axun0` (`gcp-export`,
> `scripts/browser_bench/`). When the decision is taken the design becomes a numbered `SPECS.md`
> section in the usual way, with its own refusals.
>
> **Revision 2** adds §2.5, measured with the real weights, and changes one decision because of it:
> §4.1's grid is now 1.8 kb tiles whose 2 kb outputs are cross-faded with their neighbours', since
> plain 2 kb tiles leave visible seams.

Working document for a feature that does not exist yet: coverage tracks — ATAC, MNase, Pol II,
histone marks, factors, cohesin — **predicted from the reference sequence by a neural network, in
the browser**, either once over a chosen extent (*one-time*) or tile by tile as the reader browses
(*dynamic*). The model is yeastNN's Genomic Coverage Predictor (GCP): a 1D U-Net with a dilated,
self-attending bottleneck that reads 16 kb of one-hot DNA and predicts every track over the central
2 kb at single-base resolution. The model measured is its 29-track *S. cerevisiae* checkpoint
(run `29-tracks/2026-09-07_19-56-27`: 29.6 M parameters, 23.4 GMAC a window, mean validation
Pearson 0.63); the first sketches used the 26-track configuration (`2026-09-07_13-24-42`: 22.3 M
parameters, 21.3 GMAC), whose trunk is the same.

It reads the code as it is today, says where such a feature plugs in and why, reports what was
measured, and ends with a phased plan and the questions only the author can answer.

---

## 0. The short version

| Question | Answer | Why, in one line |
|---|---|---|
| Can the model run in a browser at all? | **Yes, exactly** | Exported to ONNX it is 1,151 standard nodes (1D convolutions, grouped and dilated, GELU, LayerNorm, attention, nearest resize, softplus); onnxruntime reproduces PyTorch to 4 × 10⁻⁶ relative, and onnxruntime-web's WebAssembly and WebGPU agree with it to ~10⁻⁴ |
| Without a server? | **Yes, and it has to be** | C1 and §13 refuse server-side computation of any kind; the model is a file like any other, read where it lives, and the sequence never leaves the machine |
| How fast on a CPU? | **~2 s a window on one core, ~0.5 s on four** | Measured in Chromium on a 2.1 GHz server core (a recent laptop's are faster): onnxruntime-web's WebAssembly is ~4× slower than native per core. The app sends no COOP/COEP (§21), so one session gets one thread; **a pool of single-threaded sessions in separate workers** scales almost linearly and beats onnxruntime's own threads |
| How fast on a GPU? | **25–30 ms a window at batch 1, 16 ms at batch 8, on an RTX A4000** | Measured in headless Chrome on WebGPU with the 29-track checkpoint, within 2.5× of PyTorch CUDA on the same card (6.3 ms at batch 32). A laptop's integrated GPU is the number still to measure; `scripts/browser_bench/` does it in a minute |
| One-time or dynamic? | **Both, on one design**: tiles anchored to the genome, computed by a model worker, kept in one cache | A tile — 1.8 kb, its 2 kb output cross-faded with its neighbours' (§4.1) — is a function of the sequence alone, so a predicted lane is a lazily read file, not a view-dependent derivation, which is what §18.4 holds a lane to |
| Whole yeast genome, once? | **6,762 windows: under 2 min on the A4000, ~1 h on a 4-worker CPU pool** | A *scan* task with a pre-flight figure, progress and a cancel (§18.6) |
| Are the tracks any good? | **As good as `gcp-predict`'s, from a 36th of the windows** | On the held-out chromosomes XV and XVI, against the demo's own bigWigs: per-base Pearson ATAC 0.65, MNase 0.67–0.69, RNA 0.62–0.65, Pol II 0.41–0.45; cross-faded tiles come within 0.003 of the 50 bp stride, with no seams (§2.5) |
| While browsing? | **A gene-sized window (≤ 6 tiles) in ~0.1–0.2 s on the A4000, ~1–3 s on a CPU pool** | Visible tiles first, centre out, one tile of margin; a cap on tiles per view beyond which the lane says *zoom in, or run the task* |
| What does it cost to ship? | **7 MB (gzip) of runtime, loaded on first use; 45–60 MB of model (26 or 29 tracks), read from where it lives** | onnxruntime-web's WebGPU build carries its WebAssembly EP; fp16-stored weights halve the model at no measurable cost |
| Is there a trap? | **One, found and avoided** | onnxruntime-web 1.31's WebGPU EP drops the GELU of a `Conv → GELU → Clip` chain at optimisation level ≥ `extended`; the trained model clamps every GELU, so its graph as trained is wrong on WebGPU and right on WASM — confirmed with the real weights on the A4000, where its tracks are garbage. `gcp-export` drops the clamp, a no-op at fp32 |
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

The 29-track checkpoint measured in §2.5 has the same trunk with four attention layers instead of one,
and six groups: 29.6 M parameters, 23.4 GMAC a window.

The architecture fixes the arithmetic: **every 2 kb of output costs one full 16 kb pass**, and
nothing can be shared between neighbouring windows past the attention, which mixes the whole
window. So the cost of a view is the number of windows in it — one per tile — and the only levers are fewer
tiles, faster passes, or a model trained to emit a longer output per pass (§10, Q5).

---

## 2. What was measured

§2.1–2.4 were run in this container (4 vCPU Xeon at 2.1 GHz, no GPU) on the 26-track model's
architecture and the run's own configuration, with **random weights**: speed and correctness do not
depend on the weights. §2.5 repeats what matters with the 29-track checkpoint, on real sequence, on a
real GPU, and adds what does depend on the weights — the quality of the tracks and what tiling does to
it.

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

What tiling does to the tracks needs the weights: §2.5.

### 2.5 With the real weights

The 29-track checkpoint (`29-tracks/2026-09-07_19-56-27`, epoch 10, validation Pearson 0.626; its
config says `necks` and its weights carry DDP's `module.`, both of which `gcp-export` reads) on the
demo's own FASTA, `S288c_syn40-XIII.fa`, whose chromosomes XV and XVI are the training's held-out
test chromosomes, base for base.

**Export and parity.** 118.9 MB fp32, 59.6 MB with fp16-stored weights. onnxruntime reproduces
PyTorch to 9.5 × 10⁻⁷ (fp32) and every track to r ≥ 0.9999993 (fp16-stored). On eight real windows
in Chromium, onnxruntime-web's WASM gives PyTorch's numbers to 9.9 × 10⁻⁶ (0.0002 % of the range;
0.09 % with fp16-stored weights), the WebGPU EP to 2.9 × 10⁻⁶ on the software adapter and 1.7 × 10⁻⁵
on the A4000. The graph exported with the clamp is garbage on the native WebGPU EP (largest error
1.4 × 10⁵ on outputs that reach 4.2) and right at optimisation level `basic`, on both adapters.

**On a real GPU** (RTX A4000, headless Google Chrome, Vulkan; reaching WebGPU in a container needed
the driver's whole user space and a page on `127.0.0.1`, as yeastNN's `scripts/browser_bench/README.md`
records):

| Runtime | ms / window |
| --- | --- |
| WebGPU, native EP (`onnxruntime-web/webgpu`), batch 1 / 2 / 4 / 8 | 25–30 / 18–19 / 17–18 / 16 |
| WebGPU, JSEP (`onnxruntime-web/all`), batch 1 / 8 | 105 / 28 |
| WebGPU, fully fp16 graph | refused: the adapter exposed no `shader-f16` |
| PyTorch CUDA (reference), batch 1 / 32, fp32 · batch 32, bf16 | 20 / 6.3 · 5.3 |
| WASM, 1 thread, the pod's CPU · this container's | 3,141 · 2,212 |

**The tracks.** Per-base Pearson with the demo's observed tracks, arcsinh-transformed by the model's
own scale, over XV and XVI less 8 kb at each end — ATAC 0.65, MNase 0.67–0.69, RNA (forward plus
reverse) 0.62–0.65, and RPB2/RPB11 against the Pol II ChIP-over-input 0.41–0.45 — in line with the
model's validation figure: these are predictions of the biology, not of noise.

**Tiling**, over XV:100–300 kb, where `gcp-predict`'s own 50 bp stride was run as the reference:

| Tiling | Windows | Step at a tile edge ÷ elsewhere (median, worst) | r with the 50 bp stride (median) | Pearson with observed: ATAC · MNase · RNA · Pol II |
| --- | --- | --- | --- | --- |
| 2 kb tiles, no overlap | 102 | 3.9, 19.6 (SCC1) | 0.9978 | 0.671 · 0.716 · 0.571 · 0.532 |
| **1.8 kb tiles, 100 bp cross-fade** | **113** | **0.98, 1.24** | **0.9984** | **0.672 · 0.716 · 0.576 · 0.530** |
| 1 kb stride, triangular weights | 204 | 0.99, 1.10 | 0.9995 | 0.673 · 0.716 · 0.576 · 0.528 |
| 50 bp stride (`gcp-predict`) | 4,080 | 1.03, 1.13 | 1 | 0.674 · 0.718 · 0.578 · 0.529 |

Tiling costs no accuracy worth the name, but plain tiles leave a step at every edge — four times the
usual base-to-base change, twenty for cohesin — that a zoomed lane would show. Cross-faded 1.8 kb
tiles remove it for 11 % more windows. Averaging each window with its reverse complement adds
0.007–0.018 for ATAC, MNase and RNA and takes 0.004 from Pol II, at twice the cost: an option, off by
default.

**In the app.** The predictions over XV, written as bigWigs and opened beside the observed tracks in
the 1D browser — what the one-time task would produce, made outside the app — show predicted ATAC
peaks on the observed ones at 50 kb, and at 6 kb a predicted MNase nucleosome ladder that matches the
observed one peak for peak.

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

Every sequence is cut into **tiles of 1.8 kb**, `[k·1800, (k+1)·1800)`, the last one clipped. Tile
*k*'s window reads `[k·1800 − 7100, k·1800 + 8900)`, and its 2 kb output covers
`[k·1800 − 100, k·1800 + 1900)`: 100 bp past the tile on either side, where it is cross-faded
linearly with its neighbour's. Plain 2 kb tiles were the first design and leave a step at every edge
(§2.5); this costs 11 % more windows and leaves none. A base's value is a function of at most two
windows, both fixed by the grid, of the model, the reference's residues under them, and two settings
(reverse-complement averaging, output space) — never of the window being looked at. So:

- the dynamic lane is **a lazily read file**: two readers looking at the same place see the same
  numbers whatever they did before, which is §18.4's discipline;
- a tile computed for the lane is the same tile the one-time task would compute, so **one cache
  serves both**, keyed by `(model, reference, sequence, k, settings)`;
- the one-time task is *compute every tile of the extent*, and the lane is *compute the tiles this
  window shows*.

Where the input runs off a sequence it reads as `N`, and the model was trained on windows with at
most 5 % `N` (800 bp of 16 kb): so the first and last four tiles of a linear chromosome — the ~7 kb
whose inputs run more than 800 bp past an end, give or take the clipped last tile — are **gaps**,
`NaN`, as the 7 kb `gcp-predict` does not predict either; and a tile whose input is more than 5 %
`N` anywhere is a gap too — a gap and a zero are not the same thing (§18.5). A **declared-circular** sequence (§8.15) has
no ends: its inputs wrap round the origin, so a mitochondrion or a plasmid is predicted everywhere.

Finer averaging is a setting, not a grid: a 1 kb stride with triangular weights agrees with the 50 bp
stride to r 0.9995 rather than 0.9984, for twice the windows; reverse-complement averaging adds
0.01–0.02 to accessibility, MNase and RNA, for twice again. Both off by default (§2.5).

### 4.2 The model worker

A fourth worker kind, opened on the first need and closed with the session, as the analysis mount
is (§18.3):

- **On WebGPU, one worker** holds one session and runs windows in batches of four to eight — 16–17 ms
  a window on the A4000, against 25–30 ms one at a time (§2.5).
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

The **tile cache** holds finished windows' outputs at full resolution, `tracks × 2000` float32s a
window (232 KB for 29 tracks), least recently used out first, under a budget (say 256 MB ≈ 1,100
windows ≈ 2 Mb of genome); a task
that covers more than the budget keeps its result as a profile at its own bin size instead (§4.3).
Tiles are not persisted (§18.5: the recipe is, the values are not) — Q4 asks whether predictions
should be the exception.

### 4.3 One-time: the *Predicted coverage* task

A 1D task beside base composition, in the same shape:

- **Parameters**: the reference; the model; the tracks to make, by group; the extent (the window on
  screen, the sequences ticked, or the genome); the bin size of the result (1 bp up to a few Mb,
  10 bp by default above a megabase — 29 genome-wide tracks at 1 bp are 1.4 GB); finer and
  reverse-complement averaging; and the output space, CPM or arcsinh.
- **Estimate**: *scan* above a few tiles — *6,762 windows of 16 kb, about 2 min on this GPU* or
  *about an hour on 4 CPU workers*, the rate measured by the worker's first windows on this machine,
  not assumed.
- **Output**: one `ProfileOutput` per track, grouped by the model's groups (`group`), coloured by
  group, labelled with the model and the track (*ATAC · gcp 29-tracks*), with the model's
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

**A cap on tiles per view** keeps the lane bounded (§18.6): past it (say 56 tiles, ~100 kb), the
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
- **Published like the demo data**: the lab's 29-track model on the bucket, offered by the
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
- **Validation notebook**: a section comparing the browser's tracks base for base with the same
  cross-faded tiling computed in Python by yeastNN's `tiling_study.py` (they should agree to fp32
  rounding), and both with `gcp-predict`'s 50 bp stride and the observed bigWigs, as §2.5 did.
  **Timing notebook**: windows per second on WASM and WebGPU, from `scripts/browser_bench/`'s
  measurements.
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

1. `gcp-export` a real checkpoint (`--space cpm --fp16-weights`). *Done for the 29-track checkpoint,
   with tests (§2.5).*
2. Run `scripts/browser_bench/` on the machines readers have: ms a window on WebGPU and on the pool,
   and the WebGPU-against-WASM check. *Done on one workstation GPU (RTX A4000: 16–30 ms a window);
   a recent MacBook and a Windows laptop with an integrated GPU are still to run.*
3. Tiling's effect on quality, against the observed tracks on held-out chromosomes, at several
   tilings, with and without reverse-complement averaging, and the seams. *Done (§2.5, yeastNN's
   `scripts/browser_bench/tiling_study.py`): 1.8 kb cross-faded tiles, §4.1's default.*
4. Report the WebGPU EP bug upstream with the two-node reproduction. *Confirmed on the A4000 with the
   real weights; the report is still to file.*

*Go/no-go*: on the A4000, WebGPU is three to six times under the 100 ms a window the plan asked of a
laptop, and tiling costs nothing measurable: both modes are worth building. The laptops decide how
large the dynamic lane's cap can be, not whether it exists.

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

1. **Which model is the first published one?** The checkpoint available is the 29-track run of
   2026-09-07 (validation Pearson 0.626), and everything in §2.5 is measured on it; a larger one would
   want per-group outputs (§2.2) and a laptop measurement of its own.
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

---

## 11. Another model, in practice

The design above was written for one checkpoint, so the question it could not answer is how much of
it was really about *that* checkpoint. Two of ENCODE's BPNet models were converted and published to
find out: JUN ChIP-seq in A549 (ENCSR604CKQ) and ZNF561 in HEK293 (ENCSR125ULS), both GRCh38, both
0.11 M parameters against the yeast model's 29.6 M, 2 114 bases in and 1 000 out against 16 000 and
2 000, Keras's channels-last input against PyTorch's channels-first, and two output tracks — the
strands — against 29.

### 11.1 What had to change in the viewer

**One field.** `input.layout`, in the model's own metadata, saying `batch,4,length` or
`batch,length,4`; absent, channels-first, so every model written before it keeps working. The
one-hot encoder writes straight into the layout asked for and the runtime names the dimensions to
match, so a channels-last model costs no transpose per window. Everything else the conversion
needed — the geometry, the grid, the track names and their descriptions, the two strands as two
lanes, the parameter count, the cache keys — was already read from the file.

### 11.2 What had to change in the model

Three things, all of them in ONNX, none of them in the viewer:

1. **The bias inputs pinned to zero**, which is what the model card says to feed where there is no
   control track. Built with `ConstantOfShape` off the sequence's own batch size rather than baked
   as fixed arrays, so the graph still takes any number of windows at once.
2. **The recombination appended.** BPNet emits profile *logits* and a single log-count, and coverage
   is `softmax(flatten(logits)) × exp(logcounts)` — the softmax over both strands **together**,
   which the model card is explicit about. That is model knowledge and belongs in the graph, not in
   whatever happens to be reading it: a viewer that knew how to recombine a BPNet head would have to
   learn every other model's head too.
3. **The strands laid out as tracks**, `[batch, 2, 1000]`, which is the track-major shape a window's
   values are read in.

Then the `gcp` metadata, which is the whole of what makes a file a model this viewer can open.

The conversion itself reads the checkpoint through TensorFlow's **v1** session loader:
`tf.saved_model.load` walks the object graph and trips over the optimiser slot variables these
archives carry, and so does tf2onnx's own `--saved-model` path. The v1 loader reads the MetaGraphDef
and restores from the checkpoint, which is all a conversion needs.

### 11.3 Held to the graph it came from

Each model is checked against windows run through the **original TensorFlow**, not against its own
output: r = 1.0000000000 on each strand, worst absolute difference 4.7 × 10⁻¹⁰ and 1.7 × 10⁻⁹
against ranges of 8 × 10⁻⁴ and 1 × 10⁻³, and the window totals equal `exp(logcounts)` exactly. Run
against the *other* model's reference answer the same check gives r = 0.19 — a negative control
worth having, since a parity check that cannot fail proves nothing.

Both were then run in the browser together on GRCh38 chr21: four lanes from two models, each with
its own grid of 800 bp tiles, filling in by browsing into a window neither had been run over.

### 11.4 ChromBPNet, and what a published track is worth checking against

ChromBPNet is BPNet's sibling: same geometry, one input instead of three (the assay's sequence
bias is a model of its own, already folded in or deliberately left out), and one unstranded track
instead of two strands. ENCODE's ATAC-seq model for K562 (ENCSR868FGK) converted with the same two
scripts and a wrapper that drops the bias prologue.

What made it worth doing is that ENCODE publishes **this model's own genome-wide predictions** as a
bigWig. A parity check against a reimplementation of the head proves the arithmetic; a check
against the pipeline's own output proves the choice of arithmetic. The second one found something
the first could not:

| against ENCODE's track, six chr21 regions | profile r | window totals |
|---|---|---|
| fold 0 | 0.980 | 1.28× |
| fold 1 | 0.967 | 0.87× |
| fold 2 | 0.968 | 1.20× |
| fold 3 | 0.964 | 0.88× |
| fold 4 | 0.953 | 0.91× |
| mean of the five coverages | 0.9993 | 1.026× |
| **mean of logits and log-counts** | **1.000000** | **1.001×** |

Two things fall out. The published track is the **ensemble**, not a fold — so a viewer that offers
one fold and calls it "ChromBPNet · ATAC · K562" is not offering what the authors published. And
the folds are averaged **before** the recombination: averaging five coverages instead overshoots by
2.6 %, which is Jensen's inequality (the mean of exponentials exceeds the exponential of the mean)
and is invisible to any check that does not have an outside answer to compare with.

So the published checkpoint is five towers in one graph, averaged in log space, 132 MB and 33 M
parameters; it reproduces ENCODE's track at r = 0.99999999, worst difference 0.039 on a peak of
32.3 — bigWig's own float rounding. The bias-corrected head is published the same way against its
own track, and a single fold too, for a laptop, with its scatter written into its description so
nobody mistakes it for the ensemble.

Through the viewer's **own** blend rather than one centred window, over a 50 kb slice, the
agreement with that track is Spearman 0.982 and Pearson 0.907. The gap is the cross-fade, which is
the thing a lane draws and a single window is not — and worth knowing: a lane's peaks are a little
lower than a per-window prediction's, because a base near a tile edge is a weighted mean of two
windows' opinions of it.

### 11.5 Borzoi, and the binned lane

The survey said a 32 bp-binned model did not fit. The binning was the weak half of that argument:
spreading a bin's value across its bases is what a step-function lane draws, and it is now what the
viewer does (`output.bin`, §34.2). The strong half turned out to point the other way.

**Arithmetic.** One Borzoi pass is 2,111 GMAC for 196,608 bases of output — **10.7 GMAC per kb,
against the yeast model's 11.7**. Per base, the bigger model is the cheaper one, because its window
is a hundred times wider. From the rates in §34.10: 1.4–2.7 s a pass on a discrete GPU, 7.2–13.5 s
on an integrated one, each buying 197 kb.

**Memory.** This is the real gate. Fourteen tensors exceed WebGPU's default 128 MiB binding: the
stem is 1,024 MiB, four res-tower blocks are 608–132 MiB, and the eight attention matrices are
512 MiB each. Convolutions are local, so they cut — slicing the stem into eight pieces with a
14-base halo gave the same answer **bit for bit** (`max |difference| 0.000e+00`) at 128 MiB and ~3 %
more time. Attention splits per head by the same argument, untested here.

**The head.** All 7,611 tracks cost 89.8 GMAC and 178 MiB of output a pass; ten cost 0.12 GMAC and
0.23 MiB, and slicing sheds ~58 MB of the 744 MB of weights. A published Borzoi should be a track
subset — for K562, that is DNase, CAGE and RNA (Borzoi has **no K562 ATAC**: its 232 ATAC targets
are all single-cell types, so DNase is the accessibility assay there, and the one that compares
with the ChromBPNet lane).

**Granularity** is the one genuine design change: the smallest unit of work becomes a 524 kb pass
and the tile 196 kb rather than 1.8 kb, which makes browsing cheaper per screen rather than dearer.

The viewer's half of this is done and tested, against a binned model built for the purpose whose
answer can be checked by counting: GC fraction in 32 bp bins. Through the lane and through the
command line's separate blend, 38,731 bases away from a seam match a hand count of G and C in each
base's own bin exactly, 1,221 whole bins are flat, and the 2,292 bases inside a cross-fade are
blended rather than stepped.

### 11.5.1 Borzoi itself: converted, verified, and not yet running

Calico's fold 0 was loaded from its published checkpoint — a Keras 2.9 file read under Keras 3,
which needs four documented repairs, all of them recorded with the recipe — sliced from 7,611 human
tracks to six K562 ones, and written as a single 878 MB ONNX carrying `output.bin = 32`.

Two checks, and they ask different questions:

- **Is it the same model?** Against one window through the sliced Keras model, saved before
  anything was converted: r = 1.0000000000 on each of the six tracks, worst absolute difference
  1.3 × 10⁻⁶ on a range of 0.257.
- **Did the weights land in the right places?** Against the assay rather than against arithmetic:
  the `DNASE_K562` track it predicts over chr21:34,001,696–34,198,304 correlates at Pearson
  **0.957** (Spearman 0.764) with the measured signal of ENCFF413AHU — the very experiment Borzoi's
  own target table names for that track. The second DNase replicate reaches 0.785; the
  minus-strand RNA track, which should not look like DNase, 0.374. A model whose weights had been
  mismatched by the Keras repairs could not produce that.

What it has not done is run. The command line's WebAssembly runtime and the browser on a software
GPU both fail the same way — `std::bad_alloc` inside `OrtRun`, about thirty seconds in — because
878 MB of weights and a 1,024 MiB stem activation do not share a 32-bit heap, and the software
adapter left part of the graph on the processor. That is the gate §11.5 predicts, met exactly
where it predicts it.

### 11.5.2 Half precision, and why the stem split was not worth writing

The obvious next move was to make it smaller. Half precision does that cleanly: 878 MB of weights
become **439 MB**, at r = 0.999996 or better on every track against the float32 model (worst
absolute difference 6.9 × 10⁻⁴ on a range of 0.257). It is published in half.

It did not make it run — and measuring showed why, and also why the stem split would not have
either. Peak resident memory for one pass:

| | holding the model | one pass |
|---|---|---|
| float32 | 1,502 MB | 4,814 MB |
| float16 | 1,743 MB | 4,536 MB |
| float16, processor arena off | — | 3,688 MB |

The weights were never the large term. About **2.8 GB is activations**, and the peak is reached
*before* the transformer: truncate the graph after the convolution tower's last pooling and the
figure is unchanged at 4,536 MB. A 32-bit heap offers about 2 GB.

The stem convolution does cut into eight pieces with a 14-base halo for bit-identical output — that
was measured. But the stem chain holds at most three 512 MiB tensors, so splitting all of it eight
ways saves about 1.3 GB and leaves roughly 3.2 GB: still 1.1 GB over. Fitting Borzoi into a 32-bit
heap would mean streaming the whole convolution tower, which is a different piece of work, and the
arithmetic says so before any of it is written. Doing the split anyway would have been an hour spent
to still not run.

What half precision *is* for is the GPU, where activations sit in video memory rather than the heap
and halving them is the difference between 5.6 GB and 2.8 GB. Whether that suffices was not
testable here: this container has a software adapter, which took part of the graph and left the rest
on the processor. The status bar's GPU panel reports the number that decides it on a real machine.

One other lever exists and was not pulled: Borzoi's memory scales with its input, so rebuilding it
at 131,072 bases rather than 524,288 would cut activations about fourfold and fit comfortably. That
runs the model outside the context length it was trained at, which is a scientific choice rather
than an engineering one, and not one to make quietly.

There is also a smaller finding worth recording: the accelerator's agreement check (§34.5) runs
the model a second time on WebAssembly, which is the runtime that cannot hold this model. A model
too large for the reference cannot currently be checked against it, and so cannot be opened on the
GPU either — a model that outgrows its own safety check is a case §34.5 was not written for.

### 11.5.3 SpliceAI, Yorzoi and Enformer: the rest of the catalogue

**SpliceAI** was the first whose window is *chosen* rather than inherited — fully convolutional with
a 5,000-base crop at each end, so it takes any length and returns it less the 10 kb of context it
needs. 20,000 in and 10,000 out is this catalogue's pick. 14 MB, 3.5 M parameters, the smallest
thing here, and the first whose signal is single-base spikes rather than coverage. Over COL6A2 on
chr21 all 40 annotated exon boundaries score above 0.5.

**Yorzoi** is Borzoi's architecture retrained for yeast — 19.3 M parameters, **4,992 bases in and
3,000 out in 10 bp bins**, six tracks from three experiments on both strands. It is the only model
in the catalogue whose window is small enough for every yeast chromosome; the human Borzoi's input
alone is more than twice the length of chromosome I. Three facts about it had to be found by running
it rather than by reading it: its input is channels-last despite a docstring that says otherwise
(its forward method permutes first), its length is 4,992 rather than 5,000 because the U-net's five
halvings only survive lengths that halve five times, and its 162 channels are two strands of 81
experiments in the same order — which is written down only in a separate annotation file.

**Enformer** is the other end: **196,608 bases in, 114,688 out in 128 bp bins**, 251.2 M parameters,
989 MB. One window covers 115 kb, which is the only window here wide enough to hold a gene together
with its enhancers. Its DNase track predicts ENCFF413AHU — the same ENCODE file Borzoi's DNase track
predicts — so the two can be read against each other on one locus.

Two things about it are worth knowing before you reach for it. Its bin is **wider than the fade**,
the first in the catalogue that is: 128 bases against 100, so windows overlap by one bin. And its
weights are float32 where Borzoi's are half, which is why the file is more than twice the size. That
was measured rather than assumed — half precision clamps a batch-norm variance of 2.87 × 10⁶ down to
float16's ceiling and the predictions collapse (r = 0.48), and even ignoring that, the casts the
conversion inserts made the graph peak *higher*: 4,243 MB against 3,781 MB. There was no trade to
make.

What one pass asks for is 604 MB in its largest single tensor and 3.8 GB in all — less per buffer
than Borzoi, about the same in total. If Borzoi runs on your machine, this should too; the download
is the part you will notice, and only the first time (§6).

### 11.6 What a third model would need

A model is openable here if its output is **coverage over a fixed central window** — per base, or in
bins of a fixed width — of a fixed-length one-hot input, and it can say so in `gcp-onnx/1` metadata.
Six architectures now fit: the yeast U-net, BPNet, ChromBPNet, Borzoi and Yorzoi, SpliceAI, and
Enformer, between them spanning 0.5 MB to 989 MB, 0.11 M to 251 M parameters, windows of 1 kb to
196 kb, and bins of 1 to 128 bases. Nothing in the viewer knows any of their names.

What does **not** fit is a model whose output is anything else: per-region scalars, variant effects,
a contact map, or an output whose length depends on its input. That is a limit of the lane, which
draws a track, rather than of the runtime.

Every conversion script is published beside the models it made, under `checkpoints/recipes/`, each
with the notes of what went wrong on the way.

### 11.7 Why, not just how much: the attribution logo

Tick **attribution** in the form and the run does a second thing: it scores
every base of the view by changing it and re-reading, and puts a **sequence
logo** under each lane — the reference letters, each as tall as the difference
it makes, up where the base holds the predicted signal up and down where the
model would predict more without it.

The method is in-silico mutagenesis, and it is the only one available: the
usual attributions (DeepLIFT, DeepSHAP, gradient × input) need a backward pass,
and onnxruntime's inference build has no autograd — there is no gradient to be
had from a `.onnx` file in a browser. So the question is asked directly instead
of being linearised. Three substitutions at each base, each a whole window
through the model, and the score is how far the track's total over the region
falls. Slower than a gradient by the length of the region; exact where a
gradient is an approximation; and it works on every checkpoint already
published, including other people's, which no baked-in backward graph would.

**Attention would not do it.** Three of the seven models have a transformer,
but the conv tower pools before it runs: Borzoi's attention is over 128 bases a
position, Yorzoi's over 32. A logo needs a letter per base, so no attention map
in any of them has the resolution — and four of the seven models have no
attention at all. Attention is also routing rather than contribution; a head can
attend hard at a position that contributes nothing.

Three things to know when you use it:

- **At most 150 bases.** That is 450 windows through the model — a second on
  BPNet, most of a minute on the 29-track yeast model, hours on Borzoi. Zoom in
  until the sequence's letters are legible, which is the only width a logo can
  be read at anyway. A wider view is refused with the number, not quietly
  scored in part.
- **Every ticked track is scored by one run.** The mutants go through the model
  once and it answers for all its tracks, so six logos cost what one costs.
- **It does not follow the view.** The score is a sum over the region, so moving
  the region changes every score. The logo is drawn where it was computed and
  nowhere else; browse away and it is blank, browse back and it is there.

Does it work? ENCODE's BPNet for JUN predicts where an AP-1 heterodimer binds,
and AP-1 binds TGA(C/G)TCA — which the model was never told. Over the loudest
AP-1 site in a 1.2 Mb slice of chr21, **six of the seven top-scoring bases on
the plus strand are the seven of the motif**, and none of the minus strand's
are, which is the asymmetry a stranded ChIP model should show.

### 11.8 A contact map under the diagonal

Every model above answers with a value per base. **Orca** answers with a value
per *pair* of bins — a contact map — and no lane can draw one. The square can.

Run **Predicted coverage** with `Orca · H1-ESC · contact map (1 Mb)` chosen and
it predicts the squares over the window you are looking at. Then, on the Map
card's `◣ lower` tab, switch **predicted map** on: the file's own numbers stay
above the diagonal and the prediction goes below it, on one square.

The two are directly comparable, which is the point. Orca answers in log fold
over the distance-expected background, and that is exactly what the viewer's own
O/E reading of an observed map computes — so turn O/E on above the diagonal and
both halves are the same quantity, measured one way and predicted the other.

Three things to know:

- **It only reaches 504 kb from the diagonal.** The 1 Mb module reads a megabase
  and cannot answer for anything further apart than about half of one, so a
  predicted square is a band along the diagonal and blank beyond it. That is the
  model's reach, not a gap filling in, and the square says which.
- **It is human, and hg38.** All three of Orca's trained models are; none will
  run on yeast.
- **It saturates on sequence that is not real DNA.** A shuffle of a real window
  — same base composition, no structure — predicts a uniform strong contact
  rather than nothing, so an assembly gap would read as a bright square. The
  `max_n_fraction` guard matters here more than for a coverage model, where an
  unreadable window merely goes blank.

What it was held to: the PyTorch model at r = 1.0000000000, and the symmetry a
contact map must obey — read from the other strand it reproduces itself flipped
on both axes at r = 0.981. What it was **not** held to is observed micro-C: the
authors' maps are a 34 GB download, and the comparison is the feature itself.
Put your own map above the diagonal and judge it.

### 11.9 A map from sequence alone

§11.8 puts a prediction under the diagonal of a Hi-C map you already have.
There is a second way to look at one, and it needs no Hi-C at all.

Open a reference — a FASTA or a `.2bit` — run **Predicted coverage** with
`Orca · H1-ESC · contact map (1 Mb)`, then press <kbd>Ctrl</kbd>+<kbd>P</kbd>
and choose **The predicted map**. What comes up is an ordinary map view: zoom,
pan, the turn, O/E, colours, tracks beside it, a PDF to export, the 2D tasks
down the side. The only thing unusual about it is that nothing was measured to
make it. The file panel says **0 B**, because there is no file.

It behaves like a map because, to everything downstream, it is one: the model
is served through the same client interface a cooler is, with the reference cut
into bins of the model's own width. What it does not have, it says: no
balancing weights (the values are already a ratio to the distance expected), no
resolutions to step between, no stored pixels to export, and no contacts
between two different sequences — the 1 Mb model reads one window of one
sequence and has never been asked what two chromosomes do to each other.

**How long it takes.** On a 1 Mb window at 4 kb that is two forward passes.
In a browser on WebAssembly, the whole thing — 19 MB of weights fetched, the
graph opened, both passes — took **1 minute 9 seconds**. Expect a wide view to
be slower in proportion: the square only fills within 504 kb of the diagonal,
but every megabase of view is another window.

### 11.10 Where the model is looking

The last thing a sequence model will tell you is not a prediction at all.
Inside Borzoi, Yorzoi and Enformer there is a transformer, and a transformer's
attention is a square: for each stretch of the window, which other stretches it
draws from. Two of those are published as checkpoints of their own —
`Yorzoi · attention · yeast` and `Borzoi · attention · K562` — and they open
exactly as a predicted contact map does: run **Predicted coverage**, then
**The predicted map** from the palette.

What you get is a square of routing, not of contact. Yorzoi's is 156 × 156 at
32 bp over 5 kb; Borzoi's is 512 × 512 at 1 kb over half a megabase.

Three things to hold on to:

- **It is not a contact map.** Attention is how a transformer moves
  information, and the field's own result is that it is not an explanation —
  a head can attend hard at a position that contributes nothing. Read it as
  *where this model looks*, which is interesting, and not as *what touches
  what*, which it does not say.
- **Both halves are real.** A row of attention sums to one, so the square is
  asymmetric: what *i* draws from *j* is not what *j* draws from *i*. The map
  is drawn as a square rather than a mirrored triangle, and for the same reason
  attention is never offered for the predicted-map triangle — that is for two
  readings of the same quantity.
- **Turn O/E on.** Most of the mass is the positional prior every one of these
  models learns: nearby cells attend to each other. The viewer's own O/E
  divides it out and leaves what is specific to this sequence.

They were made by surgery on the published checkpoints — no retraining, no
re-export — and the check that settles it is that a row still sums to one.
Borzoi publishes its last layer alone, because holding all eight costs 6.7 GB
against 3.8; the recipe takes a flag for the others.

## 12. What happens after the progress bar fills (§34.18)

Opening a model is four waits, not one, and until now only the first of them
had anything to say. On a large checkpoint — Enformer is 989 MB of fp32 — the
three after it are the longer half, and they are spent at a bar sitting at
100 %.

1. **fetching the model — N %.** The download. Cached, so it happens once per
   checkpoint per browser.
2. **checking what was fetched.** Only where the catalogue listed no digest:
   the bytes are hashed so the model can be cached under one. About a second a
   gigabyte.
3. **reading the graph.** onnxruntime parses the protobuf, deserialises every
   weight, plans the memory, and on a GPU compiles the shaders and uploads the
   lot. No percentage exists for this: the runtime reports nothing from inside
   a session create.
4. **checking this machine's GPU against its processor.** §34.5's agreement
   check. It opens the model a **second** time on WebAssembly and runs one
   window through each provider, because onnxruntime-web's WebGPU provider
   silently miscompiles an activation and a GPU that disagrees has to be
   dropped rather than left drawing plausible, wrong numbers. Where the verdict
   drops it, the model is read a **third** time for the processor.

The run's notes end with where the wait went:

> Opened in 79 s: 5 s reading the graph, 74 s checking the GPU against the
> processor.

That is a real measurement, of the 60 MB yeast model in a browser with a
software adapter — and the split is the surprise. The check is **93 % of the
wait after the bar fills**. A software adapter exaggerates the GPU half of it;
what does not change on real silicon is that the check opens the whole model
again on the *other* runtime and runs a pass there, which on a gigabyte-scale
fp32 model is expensive wherever it happens.

So it is paid **once per model, not once per open**. The verdict is remembered
for the life of the page, keyed by the model's own bytes: run a second model
and come back to the first, or go back and forward and run again — a new engine
over the same weights — and the check does not run twice. A model that was
dropped to the processor is reopened *on* the processor by name, so skipping
the check can never put a GPU back. Nothing is stored on disk: a remembered
verdict would outlive a driver update, and the failure that would cause is the
silent one the check exists to prevent. A reload re-checks, which is cheap.
