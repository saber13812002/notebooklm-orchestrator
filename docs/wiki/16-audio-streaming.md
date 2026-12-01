# Audio Streaming & Download

NLO stores generated audio (podcasts, summaries) as artifacts and serves them
over HTTP. This page covers **Range-capable streaming** (so media players can
seek), the **MP3 transcode** profile, **artifact metadata**, and how to **relay
audio to external services** (RAG → Bale/Telegram).

Status: streaming endpoint is **implemented + integration-tested (mock
provider)**. MP3 transcode is **live-verified locally** (FFmpeg, Step 1). Real
NotebookLM audio generation is a separate live step.

## The `/stream` endpoint

`GET /api/v1/jobs/:id/artifacts/:artifactId/stream`

This is the endpoint media players and chunking bots use. It is registered on
the versioned surface and carries the `jobs:download` scope.

- **No `Range` header** → `200`, full file, with `Accept-Ranges: bytes`.
- **`Range: bytes=<start>-<end>`** → `206 Partial Content`,
  `Content-Range: bytes <start>-<end>/<total>`.
- **Suffix `Range: bytes=-N`** → the last `N` bytes.
- **Unsatisfiable range** → `416` with `Content-Range: bytes */<total>`.
- **Malformed `Range`** → `400`.
- `404` unknown job/artifact/file; `403` artifact owned by another token.

### `X-Relay-Host` header (Step 5)

When `NLO_RELAY_BASE_URL` is configured, both the `200` and `206` responses
include an **`x-relay-host`** response header carrying the public relay base
URL:

```
x-relay-host: https://relay.example.com
```

This lets streaming clients (bots, media players, download managers) discover
the public relay origin without a separate configuration step. The header is
omitted when `NLO_RELAY_BASE_URL` is not set.

Headers you'll see on a partial response:

```
HTTP/1.1 206 Partial Content
Content-Type: audio/mpeg
Accept-Ranges: bytes
Content-Range: bytes 4-7/16
Content-Length: 4
Content-Disposition: inline; filename="podcast.mp3"
x-relay-host: https://relay.example.com
```

## HTTP Range support for media players

Because the endpoint honors `Accept-Ranges` and returns `206`, players that
request byte ranges (VLC, `ffmpeg`, download managers, and HTML5 `<audio>`
seeking) work against it directly. You do **not** have to download the whole
file before playback can begin.

## MP3 transcode (FFmpeg)

- The transcoder path is configured with **`NLO_FFMPEG_BIN`** (absolute path to
  the `ffmpeg` executable). The application **never installs ffmpeg itself**.
- Target profile: **MP3 (libmp3lame) CBR, 44.1 kHz stereo**, default
  **56 kbps** (`NLO_MP3_TARGET_KBPS`, clamped 8–320). `-vn` strips any stray
  video stream.
- Transcode is **best-effort and non-fatal**: if ffmpeg is missing, not found,
  or fails, the **original artifact stays canonical** and the job reports the
  transcode status honestly (`not_configured` / failure reason). You are never
  shown a fabricated MP3.
- Verified locally in Step 1 (2 s WAV → MP3, 14,515 bytes) using the exact
  `buildFfmpegArgs` command.

## Artifact metadata

Each artifact in a bundle/job response carries:

| Field             | Meaning                                 |
| ----------------- | --------------------------------------- |
| `id`              | artifact id (`art_…`)                   |
| `filename`        | safe filename                           |
| `mediaType`       | e.g. `audio/mpeg`, `text/plain`         |
| `size`            | byte size                               |
| `source`          | where it came from (e.g. `application`) |
| `durationSeconds` | audio duration (when known)             |
| `codec`           | e.g. `mp3`                              |
| `sha256`          | content checksum (verify integrity)     |
| `createdAt`       | creation time                           |
| `downloadUrl`     | canonical download path                 |

Use `sha256` to verify a download and `durationSeconds`/`size` to display
length/size in a bot.

## Relay endpoint for external services (RAG → Bale/Telegram)

`GET /api/v1/bundles/:id/relay?type=<item>` returns a **`302`** redirect to the
item's artifact download URL (audio for `deep_dive`/`audio_summary`, first
artifact for text types). The RAG service fetches this, relays the bytes to the
Bale/Telegram bot, and the bot sends it to the user. Bots do **not** talk to
NLO directly — RAG holds the API token.

`202` (not ready), `302` (ready), `404` (no item/artifact), `400` (bad type).

### Public relay mode (`?public=1`)

When `NLO_RELAY_BASE_URL` is set, appending `&public=1` returns **`200` JSON**
instead of a `302` redirect, with the absolute download URL, size, and
checksum:

```json
{
  "url": "https://relay.example.com/api/v1/artifacts/art_1234/download",
  "sizeBytes": 14515,
  "sha256": "abcdef…"
}
```

This is useful when the consuming bot cannot follow server-side redirects (e.g.
Telegram's `sendAudio` wants a direct URL). Without `NLO_RELAY_BASE_URL`,
`?public=1` is ignored and the normal `302` behavior applies.

See [Bundle API — public relay](15-bundle-api.md#public-relay-mode-public1)
for the full request/response spec.

## Code examples

### HTML5 `<audio>` (streaming + seeking)

```html
<audio controls src="http://<host>/api/v1/jobs/j_.../artifacts/art_.../stream">
  Your browser does not support audio.
</audio>
```

For a token-gated v1 endpoint, fetch with the token and create an object URL:

```js
const res = await fetch(`http://<host>/api/v1/jobs/${jobId}/artifacts/${artifactId}/stream`, {
  headers: { Authorization: `Bearer ${token}` },
});
const blob = await res.blob();
const url = URL.createObjectURL(blob);
document.querySelector("audio").src = url;
```

### fetch with Range (partial / resume)

```js
const url = `http://<host>/api/v1/jobs/${jobId}/artifacts/${artifactId}/stream`;
const start = 0,
  end = 1023;
const res = await fetch(url, {
  headers: {
    Authorization: `Bearer ${token}`,
    Range: `bytes=${start}-${end}`,
  },
});
// res.status === 206, res.headers.get("content-range") === "bytes 0-1023/<total>"
const chunk = await res.arrayBuffer();
```

### Python `requests` (stream to disk, honoring 206)

```python
import requests

url = f"http://<host>/api/v1/jobs/{job_id}/artifacts/{artifact_id}/stream"
with requests.get(
    url,
    headers={"Authorization": f"Bearer {token}"},
    stream=True,
) as r:
    r.raise_for_status()
    with open("podcast.mp3", "wb") as f:
        for chunk in r.iter_content(chunk_size=64 * 1024):
            f.write(chunk)

# Or grab a specific range (e.g. first 1 KiB) for probing:
r = requests.get(url, headers={"Authorization": f"Bearer {token}",
                               "Range": "bytes=0-1023"})
print(r.status_code, r.headers.get("Content-Range"))  # 206 bytes 0-1023/<total>
```

### VLC / ffmpeg (seek-capable)

```bash
# Play directly (VLC issues Range requests automatically)
vlc "http://<host>/api/v1/jobs/j_.../artifacts/art_.../stream"

# Probe / remux via ffmpeg
ffmpeg -i "http://<host>/api/v1/jobs/j_.../artifacts/art_.../stream" -c copy out.mp4
```

## Rate limits / notes

- The `/stream` endpoint is on `/api/v1` → subject to the **per-token rate
  limit** and the `jobs:download` scope.
- Ownership: a token-owned artifact is served only to the owning token or an
  `admin` token; loopback traffic is unrestricted.
- **Honesty:** streaming + transcode plumbing is mock/local-verified; live
  NotebookLM audio is a separate, live-verified step.

## Related

- [Bundle API — Content Generation Bundles](15-bundle-api.md)
- [Outputs & Download](07-outputs-download.md)
- [API Authentication](08-api-authentication.md)
- [Common Errors](11-common-errors.md)
