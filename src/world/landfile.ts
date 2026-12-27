/** Heights in metres from land.dat, which holds each as its difference from the neighbours', high bytes then low. That squeezes to half a megabyte. */
export function unpack(raw: Uint8Array, w: number, h: number) {
  const n = w * h
  const row = new Int32Array(n)
  const out = new Float32Array(n)
  for (let k = 0; k < n; k++) {
    const s = (raw[k] << 8) | raw[k + n]
    const left = k % w ? row[k - 1] : 0
    const above = k >= w ? row[k - w] : 0
    row[k] = left + above - (k % w && k >= w ? row[k - w - 1] : 0) + ((s >> 1) ^ -(s & 1))
    out[k] = row[k] / 25
  }
  return out
}
