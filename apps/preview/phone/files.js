// Stands in for expo-file-system and expo-image-manipulator: pictures stay in memory.
const kept = {};
const pathOf = (p) => (typeof p === 'string' ? p : p.uri);
class Directory { constructor(...p) { this.uri = p.map(pathOf).join('/'); this.exists = true; } create() {} }
class File {
  constructor(...p) { this.uri = p.map(pathOf).join('/'); }
  get exists() { return this.uri.startsWith('data:') || this.uri in kept; }
  copy(to) { kept[to.uri] = kept[this.uri] ?? this.uri; }
  delete() { delete kept[this.uri]; }
  async arrayBuffer() { return (await fetch(kept[this.uri] ?? this.uri)).arrayBuffer(); }
}
module.exports = {
  __esModule: true, File, Directory, Paths: { document: { uri: 'memory:' }, cache: { uri: 'memory:' } }, cacheDirectory: null, documentDirectory: null,
  manipulateAsync: async (uri) => ({ uri, width: 480, height: 640 }), SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' },
};
