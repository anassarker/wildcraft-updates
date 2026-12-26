// WILDCRAFT boot loader: runs the newest verified bundle, rolls
// back by itself if that bundle fails to start, and never touches
// saves (a different database entirely).
(function () {
  var B = window.__WILDCRAFT_BUNDLED__;
  function load(files, blobs) {
    // Hero GLBs + KTX2 PBR (v1.64.0/v1.67.0): delta copies live as blobs; publish
    // file-name -> blob URL for AssetManager.resolveHeroUrl.
    // Bundled copies need no map: they sit in assets/ on disk.
    var assetMap = {};
    files.forEach(function (f) {
      if ((f.path.endsWith(".glb") || f.path.endsWith(".ktx2")) && blobs && blobs[f.sha256]) {
        assetMap[f.path.split("/").pop()] =
          URL.createObjectURL(new Blob([blobs[f.sha256]], {
            type: f.path.endsWith(".ktx2") ? "image/ktx2" : "model/gltf-binary",
          }));
      }
    });
    if (Object.keys(assetMap).length) window.__WILDCRAFT_ASSETS__ = assetMap;
    files.forEach(function (f) {
      var url = blobs && blobs[f.sha256] ? URL.createObjectURL(new Blob([blobs[f.sha256]], { type: f.path.endsWith(".css") ? "text/css" : "text/javascript" })) : "./" + f.path;
      if (f.path.endsWith(".css")) { var l = document.createElement("link"); l.rel = "stylesheet"; l.href = url; document.head.appendChild(l); }
      else if (f.path.endsWith(".js")) { var s = document.createElement("script"); s.type = "module"; s.src = url; document.body.appendChild(s); }
    });
  }
  function bundled() { load(B.files, null); }
  var req;
  try { req = indexedDB.open("wildcraft-ota", 1); } catch (e) { bundled(); return; }
  req.onupgradeneeded = function () { req.result.createObjectStore("kv"); req.result.createObjectStore("files"); };
  req.onerror = bundled;
  req.onsuccess = function () {
    var db = req.result;
    function kv(op, key, value, cb) {
      var tx = db.transaction("kv", op === "get" ? "readonly" : "readwrite");
      var st = tx.objectStore("kv");
      var r = op === "get" ? st.get(key) : op === "put" ? st.put(value, key) : st.delete(key);
      r.onsuccess = function () { cb && cb(r.result); }; r.onerror = function () { cb && cb(undefined); };
    }
    kv("put", "bundledHashes", B.files.map(function (f) { return f.sha256; }));
    kv("get", "bootAttempt", null, function (attempt) {
      if (attempt) { // last launch never confirmed: roll back
        kv("delete", "bootAttempt", null, function () {
          kv("get", "previous", null, function (prev) {
            if (prev) kv("put", "active", prev, function () { start(prev); });
            else kv("delete", "active", null, bundled);
          });
        });
        return;
      }
      kv("get", "pending", null, function (pending) {
        if (pending) {
          kv("get", "active", null, function (active) {
            kv("put", "previous", active || null, function () {
              kv("put", "active", pending, function () {
                kv("delete", "pending", null, function () { start(pending); });
              });
            });
          });
        } else kv("get", "active", null, function (active) { active ? start(active) : bundled(); });
      });
    });
    function start(manifest) {
      // Shell guard (v1.61.0): a staged bundle that needs a newer
      // native shell than the one carrying it never boots; the
      // bundled copy runs and the update check asks for the APK.
      var bridge = window.WildcraftAndroid;
      var shell = bridge ? (bridge.shellVersion ? bridge.shellVersion() : 2) : 999;
      if ((manifest.nativeMin || 0) > shell) {
        kv("delete", "pending", null, function () { bundled(); });
        return;
      }
      // A newer bundled APK always wins over an older download.
      var newer = manifest.version.split(".").map(Number), b = B.version.split(".").map(Number);
      for (var i = 0; i < 3; i++) { if (newer[i] !== b[i]) { if (newer[i] < b[i]) return bundled(); break; } if (i === 2) return bundled(); }
      kv("put", "bootAttempt", manifest.version);
      var blobs = {}, left = manifest.files.length, ok = true;
      manifest.files.forEach(function (f) {
        var tx = db.transaction("files", "readonly");
        var r = tx.objectStore("files").get(f.sha256);
        r.onsuccess = function () {
          if (r.result) blobs[f.sha256] = r.result;
          else if (!B.files.some(function (x) { return x.sha256 === f.sha256; })) ok = false;
          if (--left === 0) ok ? load(manifest.files.map(function (f) {
            var bun = B.files.find(function (x) { return x.sha256 === f.sha256; });
            return blobs[f.sha256] ? f : { path: bun.path, sha256: f.sha256 };
          }), blobs) : bundled();
        };
        r.onerror = function () { if (--left === 0) bundled(); };
      });
    }
  };
})();
