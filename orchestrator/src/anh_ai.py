# -*- coding: utf-8 -*-
# AgentOS: AI TẠO ẢNH MIỄN PHÍ NGAY TRÊN MÁY (SD-Turbo, chạy bằng CPU, không gửi gì ra ngoài) — được gọi bởi lệnh agentos-anh-ai.
#   python anh_ai.py <tệp việc.json>   việc = {"items":[{"prompt","out","w","h","seed"}], "steps":2, "threads":8, "model": thư mục}
# Đo x79 (Xeon E5-2667 v2, chỉ có AVX, 01/01/2027): phải TẮT oneDNN (mkldnn) — bật thì 1 lớp tích chập mất 9 giây (chậm 37 lần),
# tắt thì ~0,24 giây; 1 ảnh 512×912 2 bước ≈ 2 phút khi máy đang bận dựng video.
import os
import sys
import json
import time


def main():
    job = json.load(open(sys.argv[1], encoding="utf-8"))
    import torch
    torch.backends.mkldnn.enabled = False
    torch.set_num_threads(int(job.get("threads") or 8))
    from diffusers import AutoPipelineForText2Image
    from PIL import Image, ImageFilter
    model = job.get("model") or "stabilityai/sd-turbo"
    t = time.time()
    kw = {"torch_dtype": torch.float32}
    if os.path.isdir(model) and any(n.endswith(".fp16.safetensors") for _, _, fs in os.walk(model) for n in fs):
        kw["variant"] = "fp16"
    elif not os.path.isdir(model):
        kw["variant"] = "fp16"
    pipe = AutoPipelineForText2Image.from_pretrained(model, **kw)
    pipe.set_progress_bar_config(disable=True)
    sys.stderr.write("agentos-anh-ai: nạp mô hình %.0f giây\n" % (time.time() - t))
    steps = max(1, min(4, int(job.get("steps") or 2)))
    done = []
    for i, it in enumerate(job["items"]):
        t = time.time()
        g = torch.Generator("cpu").manual_seed(int(it.get("seed") if it.get("seed") is not None else int(time.time() * 1000) % 2**31))
        with torch.no_grad():
            img = pipe(prompt=it["prompt"], num_inference_steps=steps, guidance_scale=0.0,
                       width=int(it["w"]), height=int(it["h"]), generator=g).images[0]
        W, H = int(it.get("outW") or it["w"]), int(it.get("outH") or it["h"])
        if (W, H) != img.size:
            img = img.resize((W, H), Image.LANCZOS).filter(ImageFilter.UnsharpMask(radius=1.6, percent=60, threshold=2))
        os.makedirs(os.path.dirname(os.path.abspath(it["out"])), exist_ok=True)
        img.save(it["out"], quality=92) if it["out"].lower().endswith((".jpg", ".jpeg")) else img.save(it["out"])
        done.append(it["out"])
        sys.stderr.write("agentos-anh-ai: %d/%d xong %s (%.0f giây)\n" % (i + 1, len(job["items"]), it["out"], time.time() - t))
        sys.stderr.flush()
    print(json.dumps({"ok": done}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
