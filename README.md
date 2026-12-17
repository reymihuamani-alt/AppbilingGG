# Mixeo — Editor de transiciones entre canciones

App web (móvil y escritorio, sin instalación ni servidor) para diseñar transiciones entre dos canciones con control total, al estilo de un editor de mezclas pero más profundo.

## Cómo usarla
Abre `index.html` en el navegador (o publícalo con GitHub Pages). Pulsa **“Probar con canciones demo”** o carga tus propios audios (mp3, wav, m4a, ogg, flac…). Todo se procesa en tu dispositivo.

## Funciones
- **Análisis automático**: BPM, rejilla de beats/compases y tonalidad (notación Camelot). Se pueden corregir a mano (toca el BPM o la tonalidad).
- **Sincronización de tempo** (B→A, A→B o libre) con time-stretch WSOLA y **key lock**, más **cambio de tono** en semitonos por pista.
- **Rueda Camelot y compatibilidad armónica**, con botón **Armonizar** que transpone B al tono compatible más cercano.
- **8 carriles de automatización por pista**, editables con curvas: Volumen, Graves, Medios, Agudos (EQ de 3 bandas con corte total), Filtro (paso bajo ↔ paso alto con resonancia), Eco sincronizado al tempo, Reverb y Velocidad (freno / arranque de vinilo).
- **Editor de curvas**: añade, arrastra y borra puntos; cada tramo puede ser suave, lineal, rápido, lento o escalón; ajuste a la rejilla.
- **Presets**: Auto (elige según tempo y tonalidad), Fade, Intercambio de graves, Intercambio por bandas, Crescendo, Barrido de filtro, Eco de salida, Lavado de reverb, Corte y Freno. Cada carril tiene además sus propias curvas predefinidas, y puedes guardar tus propios presets.
- Duración de 1 a 32 compases, compases antes/después, punto de salida/entrada arrastrable en la miniatura con ±beat/±compás.
- Formas de onda coloreadas por bandas que reflejan en vivo el efecto de la automatización, analizador de espectro, bucle, deshacer/rehacer.
- **Exportación a WAV** de la transición y exportación/importación del proyecto en JSON.

Atajos: Espacio (reproducir), Supr (borrar punto), Ctrl+Z / Ctrl+Shift+Z, teclas 1–8 (cambiar de carril).

## Estructura
- `js/dsp.js` — análisis (bandas, BPM, tonalidad), WSOLA, resampleo y WAV (se ejecuta en un Web Worker)
- `js/engine.js` — render offline con Web Audio (EQ, filtros, eco, reverb, limitador) y reproducción
- `js/automation.js` — carriles, curvas y presets
- `js/theory.js` — tonalidades, Camelot y compatibilidad
- `js/demo.js` — canciones demo sintetizadas
- `js/app.js` — interfaz

---

# Clonavoz — Clonación de voz local (`voz/`)

App web para **clonar una voz y hacerla hablar**, usando como motor [VoiceStudio](https://github.com/debpalash/voicestudio), que corre en tu propia computadora (nada se sube a la nube).

## Cómo usarla
1. Instala VoiceStudio (app de escritorio o Docker) y deja que descargue su modelo de voz (~2,4 GB).
2. Permite que la página le hable al servidor: agrega `OMNIVOICE_ALLOWED_ORIGINS=<origen de la página>` (por ejemplo `http://localhost:8000`) en `~/.config/omnivoice/env` (o `%USERPROFILE%\.config\omnivoice\env` en Windows) y reinicia VoiceStudio. Con Docker, pásalo con `-e`.
3. Sirve el proyecto por http (`python -m http.server 8000`) y abre `http://localhost:8000/voz/`. La app se conecta sola a `http://127.0.0.1:3900`.

## Funciones
- **Clonar voz**: graba desde el micrófono (con medidor de nivel y texto sugerido para leer) o sube un audio. La muestra se pasa a WAV mono de 24 kHz, se recortan los silencios y se revisa la calidad (duración, volumen, saturación) antes de enviarla. Pide confirmar el consentimiento de la persona dueña de la voz.
- **Generar habla**: escribe hasta 4096 caracteres, elige voz, idioma, velocidad y formato (MP3, WAV, Opus), escucha y descarga.
- **Convertir voz**: graba o sube un audio y conviértelo a otra voz conservando el ritmo y la entonación.
- **Tus voces**: lista, selección y borrado de las voces clonadas.

Usa la API compatible con ElevenLabs de VoiceStudio (`/elevenlabs/v1/voices`, `/voices/add`, `/text-to-speech/{voz}`, `/speech-to-speech/{voz}`). Clonavoz no incluye código de VoiceStudio: solo se comunica con él. Ten en cuenta que los pesos del modelo predeterminado (OmniVoice) son de uso no comercial.

---

# Clonavoz Nube (`nube/`)

Clonador de voz que funciona desde el celular sin computadora. La página se publica en **Vercel** y usa el modelo **Chatterbox Multilingual** (Resemble AI, licencia MIT, 23 idiomas incluido español) en **Replicate**. Cada fragmento de hasta ~280 caracteres cuesta alrededor de US$0.007.

- `nube/index.html`, `app.js`, `app.css`: la interfaz (graba o sube una muestra, guarda voces en el dispositivo, genera habla y une los fragmentos).
- `nube/api/`: funciones de Vercel que guardan el token de Replicate en el servidor (`generate`, `status`, `audio`, `check`).

Variables de entorno en Vercel: `REPLICATE_API_TOKEN` (de replicate.com/account/api-tokens) y `APP_PASSWORD` (la clave que pedirá la página para que nadie más gaste tu saldo).
