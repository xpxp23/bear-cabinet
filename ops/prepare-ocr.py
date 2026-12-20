"""Obtain the local PP-OCRv4 models bundled with rapidocr-onnxruntime 1.4.4."""
import json, importlib.util, shutil
from pathlib import Path
import onnxruntime as ort

out = Path(__file__).resolve().parents[1] / 'web/public/ocr'
out.mkdir(exist_ok=True)
base = Path(importlib.util.find_spec('rapidocr_onnxruntime').origin).parent / 'models'
for task in ('det', 'rec'):
    shutil.copyfile(base / f'ch_PP-OCRv4_{task}_infer.onnx', out / f'{task}.onnx')
session = ort.InferenceSession(str(out/'rec.onnx'), providers=['CPUExecutionProvider'])
chars = ['', *session.get_modelmeta().custom_metadata_map['character'].splitlines(), ' ']
assert len(chars) == session.get_outputs()[0].shape[-1]
(out/'chars.json').write_text(json.dumps(chars, ensure_ascii=False), encoding='utf8')
