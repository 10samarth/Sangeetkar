# Sangeetkar

Sangeetkar is a local singing-practice studio for Apple Silicon Macs. It separates an MP3 into backing and guide vocals with Demucs MLX, then extracts a 10 ms pitch contour and timed note bars with RMVPE. The practice screen follows the song as you sing and saves scores and pitch analysis on your Mac.

## Start the studio

Install a native ARM64 Python 3.13, Node.js 24 LTS, and FFmpeg with FFprobe. The locked MLX release targets macOS 27 or later. The app was tested on an Apple M1 Pro with 16 GB RAM.

Run the startup script from this directory.

```sh
./start.sh
```

Open [http://127.0.0.1:8765](http://127.0.0.1:8765) in Chrome and allow microphone access when you start a take. The first run installs the locked packages and downloads about 505 MB of model weights. Later runs can start and process songs offline. Running the script again while the studio is open prints the existing address. Press Ctrl+C in the terminal running the server to stop it.

## Practice with a song

1. **Import MP3** in the song library. Processing starts automatically. Use an MP3 up to 60 MB and 12 minutes long. Imports with identical contents reuse the cached results.
2. Add an optional UTF-8 **LRC, SRT, or WebVTT** file from the track card. Lyrics follow the playhead through seeking, speed changes, and loops. Lyrics are supplied by the user.
3. Select **Start practice** and press Play. **Karaoke** plays the backing, **Guide** adds adjustable original vocals, and **Solo** keeps the visual clock running while muting both stems. Choose **Listen only** to play without opening the mic.
4. Choose a detected section or set A and B at the playhead and enable the loop. Change tempo and key independently. A speed or key change saves a scored take before applying the new arrangement so the result records the settings used.
5. Select **Finish** to see accuracy, coverage, note-level cents errors, vocal range, and section scores. Use **Analytics** to filter past takes by song and compare scores. Results can reopen a section as a practice loop.

Choose **Delete song** in the track details to remove the song and its local assets. Past takes stay in **Analytics**. To remove a practice preset, select it under **Section loop** and choose **Delete section**.

To delete a saved take, open it in **Analytics** or **Results**, choose **Delete session**, and confirm. Analytics and personal bests update from the remaining takes.

**Settings** includes a live tuner and input selection. Try click calibration with speakers so the microphone can hear the test tones. You can also set the total input/output correction in milliseconds. Headphones are useful during practice to reduce backing and guide bleed.

## How scoring and playback work

- The AudioWorklet runs Pitchy at a nominal 50 analyses per second. It timestamps the center of each analysis window on the same AudioContext clock that schedules both stems. The graph renders with `requestAnimationFrame` and reads transport and pitch data independently of React’s metric updates.
- The default scoring window is ±30 cents for a hit and ±65 cents for a near miss. A hit earns full credit, a near miss earns half, and the score is scaled to 10,000. Accuracy is the share of target time within the hit window. Coverage is the share of target time on which a pitch was detected. Silence during a target lowers coverage and accuracy. Rests are excluded from scoring.
- Contour mode follows the unquantized RMVPE pitch so glides, vibrato, and ornaments such as meend can be matched. It adds a bounded allowance around rapid transitions. Turn it off to score stable semitone targets. Octave-independent matching is optional. The vocal range reports the actual microphone notes.
- FFmpeg applies the tempo and key change to both stems together before playback. Their buffers start at the same AudioContext time and use the same loop points. The original arrangement skips rendering, and other arrangements are cached as they are requested.
- Song processing runs one job at a time in a separate process. Demucs uses single-item MLX batches and a bounded allocator cache. RMVPE uses overlapping CPU inference windows to limit peak memory. The app keeps only the active arrangement’s decoded stems.

## Local data

| Location | Contents |
| --- | --- |
| `data/studio.sqlite3` | Song library, session summaries, note/section results, and downsampled pitch trails |
| `data/songs/` | Original MP3s, lossless stems, pitch contours, lyrics, rendered arrangements, and processing logs |
| `.cache/models/` | Demucs and RMVPE weights |
| Browser storage | Practice preferences and latency correction |

The microphone samples stay in the browser’s audio graph. Saved takes contain pitch and scoring information. The server binds to loopback. No account, paid API, or cloud audio processing is used.

Set `SANGEETKAR_PORT` to change the port or `SANGEETKAR_DATA` to use a separate library. Set `HF_HUB_OFFLINE=1 DEMUCS_MLX_NO_DOWNLOAD=1` after the first run to enforce offline model use.

## Verification and development

```sh
npm --prefix frontend test
npm --prefix frontend run build
.venv/bin/python -m pip check
```

The checks cover the song clock at normal and altered speeds, seeks, A/B wrapping, cents thresholds, octave folding, rests, and scoring. Browser integration on the M1 Pro used an 8.8-second singing excerpt and a simulated microphone. It exercised import, separation, melody analysis, deduplicated storage, live pitch, lyric sync, speed/key changes, and persistence. The pitch frame arrived about 41 ms after the center of its analysis window at the 95th percentile during that run, and the canvas used a roughly 60 FPS browser cadence. Real-device end-to-end latency depends on microphone and speaker hardware. [MIR-1K dataset](https://zenodo.org/records/3532216)

The UI runs from the production build in `frontend/dist/`. During development, run `npm --prefix frontend run dev` with the FastAPI server on port 8765 for Vite hot reload. For model and pipeline errors, check the selected song’s processing log in `data/songs/`.
