"""The etch model worker. Runs under the etch venv (PyTorch), offline, started by scripts/etch.py.

usage: etch_worker.py <jobs.json>
jobs.json: {"plate": png, "models": dir, "out": dir, "jobs": [{"kind", "model", "box"?, "point"?}]}
Writes <out>/mask-<i>.png: 8-bit grey, 1920x1080, hard (0 or 255), the model's 0.5 contour.
Settings are the ones the spike (ticket 01) chose. Not imported by the gate's tests.
"""
import json
import os
import subprocess
import sys

os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
import numpy as np  # noqa: E402
import torch  # noqa: E402
from PIL import Image  # noqa: E402

spec = json.load(open(sys.argv[1]))
M, OUT = spec["models"], spec["out"]
plate = Image.open(spec["plate"]).convert("RGB")
W, H = plate.size


def ram_gb() -> float:
    try:
        return int(subprocess.check_output(["sysctl", "-n", "hw.memsize"])) / 2**30
    except Exception:
        return 0.0


def device(model: str) -> str:
    forced = os.environ.get("DECK_ETCH_DEVICE")
    if forced:
        return forced
    if not torch.backends.mps.is_available():
        return "cpu"
    # BiRefNet wants about 10 GB of GPU memory (spike): keep it on the CPU on a small Mac.
    return "cpu" if model == "birefnet" and ram_gb() < 16 else "mps"


def log(msg: str) -> None:
    print("etch: " + msg, flush=True)


_nets = {}


def sam(job):
    from transformers import Sam2Model, Sam2Processor
    dev = device("sam2")
    if "sam2" not in _nets:
        _nets["sam2"] = (Sam2Processor.from_pretrained(f"{M}/sam2.1-hiera-large"),
                         Sam2Model.from_pretrained(f"{M}/sam2.1-hiera-large").to(dev).eval(), dev)
    proc, net, dev = _nets["sam2"]
    point = job["kind"] == "point"
    kw = (dict(input_points=[[[list(map(float, job["point"]))]]], input_labels=[[[1]]]) if point
          else dict(input_boxes=[[list(map(float, job["box"]))]]))
    inp = proc(images=plate, return_tensors="pt", **kw).to(dev)
    with torch.no_grad():
        out = net(**inp, multimask_output=point)
    lg = proc.post_process_masks(out.pred_masks.cpu(), inp["original_sizes"].cpu(), binarize=False)[0][0]
    k = int(out.iou_scores.cpu()[0, 0].argmax()) if point else 0   # a point: the model's best of three
    log(f"sam2 on {dev}")
    return torch.sigmoid(lg[k]).numpy()


def birefnet(job):
    from transformers import AutoModelForImageSegmentation
    dev = device("birefnet")
    if "birefnet" not in _nets:
        # The model class is Python in the pinned folder: loaded from disk, never from the network.
        _nets["birefnet"] = AutoModelForImageSegmentation.from_pretrained(
            f"{M}/BiRefNet", trust_remote_code=True).float().to(dev).eval()
    net = _nets["birefnet"]
    x0, y0, x1, y1 = job["box"]
    p = max(0.02 * max(x1 - x0, y1 - y0), (64 - max(x1 - x0, y1 - y0)) / 2, 0)   # box plus 2%, at least 64 px
    cb = [max(0, int(x0 - p)), max(0, int(y0 - p)), min(W, int(x1 + p)), min(H, int(y1 + p))]
    crop = plate.crop(cb)
    mean = torch.tensor([.485, .456, .406]).view(1, 3, 1, 1)
    std = torch.tensor([.229, .224, .225]).view(1, 3, 1, 1)
    x = torch.from_numpy(np.asarray(crop.resize((1024, 1024), Image.BILINEAR)).astype(np.float32) / 255)
    x = x.permute(2, 0, 1)[None]
    with torch.no_grad():
        m = net(((x - mean) / std).to(dev))[-1].sigmoid().cpu()
    m = torch.nn.functional.interpolate(m, size=(crop.height, crop.width), mode="bilinear", align_corners=False)
    full = np.zeros((H, W), np.float32)
    full[cb[1]:cb[3], cb[0]:cb[2]] = m[0, 0].numpy()
    log(f"birefnet on {dev}")
    return full


for i, job in enumerate(spec["jobs"]):
    prob = sam(job) if job["model"] == "sam2" else birefnet(job)
    Image.fromarray(((prob >= 0.5) * 255).astype(np.uint8), "L").save(f"{OUT}/mask-{i}.png")
