# Lokale Erkennung für den Fahrzeugausweis

Die folgenden Browser-Dateien sind aus den veröffentlichten npm-Paketen übernommen. Es werden nur lokale Pfade unter `lib/registration/` verwendet. Das Sprachmodell, die PDF-Laufzeit und die Worker laden erst auf Anforderung.

- **tesseract.js 7.0.0** aus `dist/` und **tesseract.js-core 7.0.0** als LSTM-WebAssembly-Version ohne SIMD-Pflicht. Apache 2.0, siehe `LICENSE-Tesseract.txt` und beide Dateien mit der Endung `.LICENSE.txt`.
- **@tesseract.js-data/deu 1.0.0**, deutsches Tesseract-Modell aus `4.0.0_best_int/deu.traineddata.gz`. [Tesseract-Sprachdaten](https://github.com/tesseract-ocr/tessdata_fast), Apache 2.0. Das Paket von Balearica und Jerome Wu zum Verteilen des Modells ist unter MIT veröffentlicht.
- **pdfjs-dist 6.5.438** aus `legacy/build/` sowie die Codecs für JBIG2, JPEG 2000 und Farbprofile aus `wasm/`. Lizenz und Hinweise in `LICENSE-PDFJS*.txt` und `LICENSE-{JBIG2,OPENJPEG,QCMS}.txt`.

In `tesseract.esm.min.js`, `LICENSE-OPENJPEG.txt` und `LICENSE-QCMS.txt` wurden Leerzeichen am Zeilenende entfernt. Die Dateien werden als Programmcode ausgeliefert. Die Ausweise selbst gehören nie in dieses Verzeichnis.
