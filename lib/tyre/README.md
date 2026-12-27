# Lokale Bilderkennung

Diese Dateien werden erst beim Auslesen eines Bildes benötigt. Das CRM lädt sie vom eigenen Ursprung. Die Bildaufbereitung, Auswertung der Schriftbereiche und Plausibilisierung der Reifenangaben stehen in `../tire-worker.js` und `../tire-read.js`.

- [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR), englische Texterkennung, als ONNX aus [RapidOCR](https://huggingface.co/SWHL/RapidOCR/tree/1cfba2e90fc938db55889873735088de210cc173) über `paddle-ocr-onnx-models@0.2.0`. Detektion v3 und Erkennung v4. Dateien unverändert. Siehe LICENSE-PaddleOCR.txt (Apache-2.0).
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime/tree/v1.20.1), `onnxruntime-web@1.20.1`, aus dist. Lediglich Leerzeichen einer Leerzeile im MJS-Modul wurden entfernt. Siehe LICENSE-ORT.txt und ThirdPartyNotices.txt.

Zum Testen im Projektverzeichnis `python3 tests/tire-vision-browser.py` ausführen. Der Test erkennt eine synthetische Beschriftung und sperrt externe Zugriffe.

## SHA-256

```
f139598bc2af4e4b6fe98dec11574e30edfdd91fc94ac1425c18ace3bd5a866b  en_PP-OCRv3_det_infer.onnx
870d81b658bb0ba59ae4a2aecf21f879e4921002be29d208cdcdb977af6e0959  en_PP-OCRv4_rec.onnx
e66568724f8848e57cc2a56e4bea3a5b86ce3ff81b2da11eac8ed7ab02b27bd4  ort.wasm.min.js
21430d8b7296e1985cef8a2e2b31cc8b7dcf3bbf1aa6434cb1bba331c0f3e1d6  ort-wasm-simd-threaded.mjs
207d02be4591c156b0a98f024f3d58005b5b04c92274d759fb390338c63559ea  ort-wasm-simd-threaded.wasm
```
