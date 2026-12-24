// WILDCRAFT boot loader: runs the newest verified bundle, rolls
// back by itself if that bundle fails to start, and never touches
// saves (a different database entirely).
(function () {
  var B = window.__WILDCRAFT_BUNDLED__;
  function load(files, blobs) {
    var css = files.filter(function (f) { return f.path.endsWith(".css"); });
    var js = files.filter(function (f) { return f.path.endsWith(".js"); });
    css.concat(js).forEach(function (f) {
      var isBlob = Boolean(blobs && blobs[f.sha256]);
      var url = isBlob ? URL.createObjectURL(new Blob([blobs[f.sha256]], { type: f.path.endsWith(".css") ? "text/css" : "text/javascript" })) : "./" + f.path;
      if (f.path.endsWith(".css")) { var l = document.createElement("link"); l.rel = "stylesheet"; l.href = url; document.head.appendChild(l); }
      else if (f.path.endsWith(".js")) {
        var s = document.createElement("script"); s.type = "module"; s.src = url;
        if (isBlob) { s.onload = s.onerror = function () { URL.revokeObjectURL(url); }; }
        document.body.appendChild(s);
      }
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
      try {
        var tx = db.transaction("kv", op === "get" ? "readonly" : "readwrite");
        var st = tx.objectStore("kv");
        var r = op === "get" ? st.get(key) : op === "put" ? st.put(value, key) : st.delete(key);
        r.onsuccess = function () { cb && cb(r.result); }; r.onerror = function () { cb && cb(undefined); };
      } catch (e) { cb && cb(undefined); }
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
      if (!manifest || !manifest.version || !manifest.files || !manifest.files.length) return bundled();
      // A newer bundled APK always wins over an older download.
      var newer = manifest.version.split(".").map(Number), b = B.version.split(".").map(Number);
      for (var i = 0; i < 3; i++) {
        if (newer[i] !== b[i]) {
          if (newer[i] < b[i]) { kv("delete", "active"); return bundled(); }
          break;
        }
        if (i === 2) { kv("delete", "active"); return bundled(); }
      }
      kv("put", "bootAttempt", manifest.version);
      var blobs = {}, left = manifest.files.length, ok = true;
      manifest.files.forEach(function (f) {
        try {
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
          r.onerror = function () { ok = false; if (--left === 0) bundled(); };
        } catch (e) { ok = false; if (--left === 0) bundled(); }
      });
    }
  };
})();
