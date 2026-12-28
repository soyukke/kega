export function assetReader(sources = []) {
  if (!Array.isArray(sources)) throw new TypeError("assetBuffers must be an array");
  const buffers = Array.from(sources, (data) => {
    if (data == null) return null;
    if (!(data instanceof Uint8Array)) throw new TypeError("assetBuffers entries must be Uint8Array");
    return new Uint8Array(data);
  });
  return (host, id, offset, pointer, capacity) => {
    const data = buffers[id >>> 0];
    const begin = offset >>> 0;
    const space = capacity >>> 0;
    if (data == null || begin >= data.length || !space) return 0;
    return host.writeBytes(pointer, data.subarray(begin, begin + space));
  };
}
