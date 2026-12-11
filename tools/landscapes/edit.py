# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow==11.3.0"]
# ///
"""Remove a landscape's foreground with an image-editing model on OpenRouter: a raw plate.

Where Flux Fill repaints a masked hole, an editing model removes the objects a prompt names
and keeps the rest of the photo in place, so the plate meets the photo at every silhouette.
This sends the photo (the clean one after beams.py) to OpenRouter's `/api/v1/images` and
writes the edit, for fill.py to compose and plate.py to depth:

    OPENROUTER_API_KEY="$(cat ~/.omp/agent/openrouter-key)" \\
      uv run tools/landscapes/edit.py ID "PROMPT" OUT.png [--model ID] [--resolution 2K]
    uv run tools/landscapes/fill.py ID "" --fill OUT.png
    uv run tools/landscapes/plate.py ID --registered

The photo leaves the machine and each edit is billed (about $0.06 at 2K). Pick the model
from the current price/performance front and check that it keeps the framing: in December
2026 Nano Banana 3 kept the ashen-grove photo registered (offset 2 px at 688 wide, same
brightness) where both MAI-Image-2.7 models reframed it and FLUX 3.1 came out 16% brighter.
The prompt names what goes and asks for everything else unchanged.
"""

import base64
import io
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

from PIL import Image

OUT = Path(__file__).resolve().parents[2] / "apps/web/public/landscapes"
URL = "https://openrouter.ai/api/v1/images"


def option(argv: list[str], name: str, default: str) -> str:
    if name not in argv:
        return default
    at = argv.index(name)
    if at + 1 >= len(argv):
        sys.exit(__doc__)
    value = argv[at + 1]
    del argv[at : at + 2]
    return value


def main() -> None:
    argv = list(sys.argv[1:])
    model = option(argv, "--model", "google/gemini-nano-banana-3")
    resolution = option(argv, "--resolution", "2K")
    if len(argv) != 3 or "OPENROUTER_API_KEY" not in os.environ:
        sys.exit(__doc__)
    scene_id, prompt, out = argv
    clean = OUT / f"{scene_id}-clean.jpg"
    photo = Image.open(clean if clean.exists() else OUT / f"{scene_id}.jpg").convert("RGB")
    photo.thumbnail((1376, 1376))
    buf = io.BytesIO()
    photo.save(buf, "JPEG", quality=92)
    reference = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
    body = {
        "model": model,
        "prompt": prompt,
        "input_references": [{"type": "image_url", "image_url": {"url": reference}}],
        "aspect_ratio": "16:9",
        "resolution": resolution,
    }
    request = urllib.request.Request(
        URL,
        data=json.dumps(body).encode(),
        headers={"Authorization": "Bearer " + os.environ["OPENROUTER_API_KEY"], "Content-Type": "application/json"},
    )
    try:
        reply = json.load(urllib.request.urlopen(request, timeout=300))
    except urllib.error.HTTPError as e:
        sys.exit(f"{model}: HTTP {e.code} {e.read()[:500].decode(errors='replace')}")
    item = reply["data"][0]
    data = base64.b64decode(item["b64_json"]) if "b64_json" in item else urllib.request.urlopen(item["url"]).read()
    Image.open(io.BytesIO(data)).convert("RGB").save(out)
    print(scene_id, model, Image.open(out).size, "cost", (reply.get("usage") or {}).get("cost"))


if __name__ == "__main__":
    main()
