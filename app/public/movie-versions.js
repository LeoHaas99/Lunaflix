// Compare the original media, independent of a viewer's display names or phone stream settings.
function quality(file, useRate) {
  const format = file.formatLabel ?? file.edition ?? '';
  const resolution = /\b8K\b/i.test(format) ? 4320 : /\b4K\b/i.test(format) ? 2160 :
    Number(format.match(/\b(\d{3,4})p\b/i)?.[1] || 0);
  const remux = /\bremux\b/i.test(format);
  const hdr = /\bDolby Vision\b|\bHDR10\+/i.test(format) ? 2 : /\b(?:HDR10|HDR|HLG)\b/i.test(format) ? 1 : 0;
  const lossless = /\b(?:TrueHD|DTS-HD MA|DTS:X|FLAC|ALAC|L?PCM)\b/i.test(format);
  const bytes = file.sourceBytes ?? file.size ?? 0;
  return [resolution, remux, hdr, lossless, useRate ? bytes / file.duration : bytes];
}

export function movieVersions(files) {
  if (files.length < 2) return files;
  // Different cuts can have different runtimes. Only compare rates when all are known.
  const preferred=files.find(f=>f.preferred);
  if(preferred)return [preferred,...movieVersions(files.filter(f=>f!==preferred))];
  const useRate = files.every(f => Number.isFinite(f.duration) && f.duration > 0);
  return files.map(file => ({file, scores: quality(file, useRate)})).sort((a, b) => {
    for (let i = 0; i < a.scores.length; i++) {
      const difference = b.scores[i] - a.scores[i];
      if (difference) return difference;
    }
    return String(a.file.id).localeCompare(String(b.file.id));
  }).map(entry => entry.file);
}
