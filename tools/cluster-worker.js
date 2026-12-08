importScripts("cluster-core.js?v=4");

self.onmessage = (e) => {
  const { id, spec, d, extra, opts } = e.data;
  try {
    const o = Object.assign({}, opts || {}, { onProgress: (p) => self.postMessage({ id, progress: p }) });
    self.postMessage({ id, result: self.ClusterCore.build(spec, d, extra || [], o) });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
