import { readTrack, trimTrack, trackArea, matchRecording, TrackError } from './track.js'

// This worker has no provider API. Only the clipped request area, stripped
// trim and matched public road positions can leave the worker.
let parts, spatialWasm, line, area
self.onmessage = async ({ data }) => {
  try {
    if (data.file) {
      spatialWasm = data.spatialWasm
      parts = await readTrack(data.file, { spatialWasm })
      self.postMessage({ lengths: parts.map((p) => p.length) })
    } else if (data.ways) {
      const match = await matchRecording(line, data.ways, area.polygon, {
        spatialWasm,
        relateWasm: data.relateWasm,
      })
      self.postMessage({ match })
    } else {
      line = trimTrack(parts[data.index], data.start, data.end)
      area = trackArea(line)
      self.postMessage({ line, area })
    }
  } catch (error) {
    // Parser and database messages may contain file names or coordinates.
    self.postMessage({
      error:
        error instanceof TrackError
          ? error.message
          : 'Cannot read this drive. Check the file format or choose another section.',
    })
  }
}
