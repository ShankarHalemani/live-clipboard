(() => {
  const C = window.APP_CONFIG;
  const $ = (id) => document.getElementById(id);
  const sb = supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, {
    realtime: { params: { eventsPerSecond: 10 } }
  });
  const MAX = C.MAX_FILE_MB * 1024 * 1024;
  const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  let code = null, channel = null, clips = [], locked = false, isHost = false;
  let saveTimer = null, lastSent = "";

  document.title = C.APP_NAME + " - Real-Time Cross-Device Clipboard";
  $("appName").textContent = C.APP_NAME;
  document.querySelectorAll(".maxmb").forEach((e) => (e.textContent = C.MAX_FILE_MB));

  const rand = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => CHARS[b % CHARS.length]).join("");
  const toast = (m) => { const t = $("toast"); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2500); };
  const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");
  const fmtTime = (s) => new Date(s).toLocaleString();
  const urlOf = (path) => sb.storage.from(C.BUCKET).getPublicUrl(path).data.publicUrl;
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); kids.forEach((k) => e.append(k)); return e; };
  const btn = (label, fn) => el("button", { className: "btn small", textContent: label, onclick: fn });

  // ---------- Room lifecycle ----------
  async function createRoom() {
    const want = $("newName").value.trim().toUpperCase();
    if (want && !/^[A-Z0-9]{3,7}$/.test(want)) return toast("Room name: 3-7 letters or digits");
    const tries = want ? 1 : 5;
    for (let i = 0; i < tries; i++) {
      const c = want || rand(6), token = rand(24);
      const { error } = await sb.rpc("create_room", { p_code: c, p_token: token });
      if (!error) { localStorage.setItem("host:" + c, token); return enter(c); }
      if (error.code !== "23505") return toast("Could not create room: " + error.message);
      if (want) return toast('"' + want + '" is taken. Pick another name, or use Join to enter it.');
    }
  }

  async function enter(c) {
    c = c.trim().toUpperCase();
    const { data, error } = await sb.from("rooms").select("code,live_text,locked").eq("code", c).maybeSingle();
    if (error) return toast("Error: " + error.message);
    if (!data) return toast("Room not found");
    code = c; locked = data.locked; isHost = !!localStorage.getItem("host:" + c);
    history.replaceState(null, "", "?room=" + c);
    $("home").hidden = true; $("room").hidden = false; document.body.classList.add("in-room");
    $("roomCode").textContent = c;
    $("liveText").value = data.live_text; lastSent = data.live_text;
    updateStats(); applyLock();

    const { data: rows } = await sb.from("clips").select("*").eq("room", c).order("created_at", { ascending: false });
    clips = rows || [];
    renderAll();

    channel = sb.channel("room-" + c)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "rooms", filter: "code=eq." + c }, (p) => {
        if (p.new.live_text !== $("liveText").value && p.new.live_text !== lastSent) {
          $("liveText").value = p.new.live_text; lastSent = p.new.live_text; updateStats();
        }
        if (p.new.locked !== locked) { locked = p.new.locked; applyLock(); }
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "clips", filter: "room=eq." + c }, (p) => {
        if (!clips.some((x) => x.id === p.new.id)) { clips.unshift(p.new); renderAll(); }
      })
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "clips" }, (p) => {
        clips = clips.filter((x) => x.id !== p.old.id); renderAll();
      })
      .subscribe((s) => $("status").classList.toggle("on", s === "SUBSCRIBED"));
  }

  function leave() {
    if (channel) sb.removeChannel(channel);
    channel = null; code = null; clips = [];
    history.replaceState(null, "", location.pathname);
    $("room").hidden = true; $("home").hidden = false; document.body.classList.remove("in-room");
  }

  function applyLock() {
    $("lockedBanner").hidden = !(locked && !isHost);
    $("lockBtn").hidden = !isHost;
    $("lockBtn").textContent = locked ? "Unlock" : "Lock";
    const ro = locked && !isHost;
    $("liveText").readOnly = ro;
    document.querySelectorAll("#saveLive,#clearLive").forEach((b) => (b.disabled = ro));
  }
  const canWrite = () => { if (locked) { toast("Room is locked"); return false; } return true; };

  // ---------- Live text ----------
  function updateStats() {
    const v = $("liveText").value;
    const words = v.trim() ? v.trim().split(/\s+/).length : 0;
    $("stats").textContent = `${v.length} chars · ${words} words · ${v ? v.split("\n").length : 1} lines`;
  }
  $("liveText").addEventListener("input", () => {
    updateStats();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const v = $("liveText").value; lastSent = v;
      const { error } = await sb.from("rooms").update({ live_text: v }).eq("code", code);
      if (error) toast("Sync failed: " + error.message);
    }, 300);
  });

  // ---------- Clips ----------
  async function addClip(row) {
    const { data, error } = await sb.from("clips").insert({ room: code, ...row }).select().single();
    if (error) { toast("Failed: " + error.message); return false; }
    if (!clips.some((x) => x.id === data.id)) { clips.unshift(data); renderAll(); }
    return true;
  }

  async function removeClip(c) {
    if (!canWrite()) return;
    if (c.file_path) await sb.storage.from(C.BUCKET).remove([c.file_path]);
    await sb.from("clips").delete().eq("id", c.id);
    clips = clips.filter((x) => x.id !== c.id); renderAll();
  }

  async function upload(file, kind) {
    if (!canWrite()) return;
    if (file.size > MAX) return toast(`${file.name} is larger than ${C.MAX_FILE_MB} MB`);
    const ext = (file.name.split(".").pop() || "bin").replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "bin";
    const path = `${code}/${crypto.randomUUID()}.${ext}`;
    toast("Uploading " + file.name + "...");
    const { error } = await sb.storage.from(C.BUCKET).upload(path, file, { contentType: file.type || "application/octet-stream" });
    if (error) return toast("Upload failed: " + error.message);
    const ok = await addClip({ kind, file_path: path, file_name: file.name, file_size: file.size, mime: file.type });
    if (ok) toast("Uploaded " + file.name);
  }

  function compressImage(file) {
    return new Promise((resolve) => {
      if (!file.type.startsWith("image/") || file.type === "image/gif") return resolve(file);
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, 1920 / Math.max(img.width, img.height));
        const cv = el("canvas", { width: Math.round(img.width * s), height: Math.round(img.height * s) });
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        cv.toBlob((b) => resolve(b && b.size < file.size ? new File([b], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file), "image/jpeg", 0.82);
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => resolve(file);
      img.src = URL.createObjectURL(file);
    });
  }

  // ---------- Rendering ----------
  function renderAll() {
    const texts = clips.filter((c) => c.kind === "text");
    const list = (id, items, build, empty) => {
      const box = $(id); box.replaceChildren();
      if (!items.length) box.append(el("p", { className: "muted", textContent: empty }));
      items.forEach((i) => box.append(build(i)));
    };
    list("historyList", texts, (c) => el("div", { className: "item" },
      el("div", {}, el("div", { className: "txt", textContent: c.content }), el("div", { className: "meta", textContent: fmtTime(c.created_at) })),
      el("div", { className: "acts" },
        btn("Copy", () => copy(c.content)),
        btn("Use", () => { $("liveText").value = c.content; $("liveText").dispatchEvent(new Event("input")); }),
        btn("Delete", () => removeClip(c)))), "No saved clips yet.");

    list("imageList", clips.filter((c) => c.kind === "image"), (c) => el("div", { className: "item" },
      el("a", { href: urlOf(c.file_path), target: "_blank", rel: "noopener" }, el("img", { src: urlOf(c.file_path), alt: c.file_name, loading: "lazy" })),
      el("div", { className: "meta", textContent: c.file_name + " · " + fmtSize(c.file_size) }),
      el("div", { className: "acts" }, el("a", { className: "btn small", href: urlOf(c.file_path), download: c.file_name, textContent: "Download" }), btn("Delete", () => removeClip(c)))), "No images yet.");

    list("fileList", clips.filter((c) => c.kind === "file"), (c) => el("div", { className: "item" },
      el("div", {}, el("div", { textContent: c.file_name }), el("div", { className: "meta", textContent: fmtSize(c.file_size) + " · " + fmtTime(c.created_at) })),
      el("div", { className: "acts" }, el("a", { className: "btn small", href: urlOf(c.file_path), download: c.file_name, target: "_blank", rel: "noopener", textContent: "Download" }), btn("Delete", () => removeClip(c)))), "No files yet.");

  }

  async function copy(t) {
    try { await navigator.clipboard.writeText(t); toast("Copied"); }
    catch { const a = el("textarea", { value: t }); document.body.append(a); a.select(); document.execCommand("copy"); a.remove(); toast("Copied"); }
  }

  // ---------- Wiring ----------
  $("createForm").onsubmit = (e) => { e.preventDefault(); createRoom(); };
  $("joinForm").onsubmit = (e) => { e.preventDefault(); enter($("joinCode").value); };
  $("leaveBtn").onclick = leave;
  $("copyLive").onclick = () => copy($("liveText").value);
  $("clearLive").onclick = () => { $("liveText").value = ""; $("liveText").dispatchEvent(new Event("input")); };
  $("saveLive").onclick = async () => {
    const v = $("liveText").value.trim();
    if (!v || !canWrite()) return;
    if (await addClip({ kind: "text", content: v })) toast("Saved to history");
  };
  $("lockBtn").onclick = async () => {
    const { data, error } = await sb.rpc("set_room_lock", { p_code: code, p_token: localStorage.getItem("host:" + code), p_locked: !locked });
    if (error || !data) return toast("Not allowed");
    locked = !locked; applyLock();
  };
  $("shareBtn").onclick = () => {
    const url = `${location.origin}${location.pathname}?room=${code}`;
    const qr = qrcode(0, "M"); qr.addData(url); qr.make();
    $("qr").innerHTML = qr.createSvgTag({ cellSize: 5, margin: 0 });
    $("shareUrl").value = url; $("shareDlg").showModal();
  };
  $("fsBtn").onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => toast("Full screen not allowed"));
  $("copyUrl").onclick = () => copy($("shareUrl").value);
  $("closeShare").onclick = () => $("shareDlg").close();

  document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => {
    document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("active", x === b));
    document.querySelectorAll(".tab").forEach((t) => (t.hidden = t.id !== "tab-" + b.dataset.tab));
  }));

  function dropzone(zone, input, handler) {
    zone.onclick = () => input.click();
    input.onchange = () => { [...input.files].forEach(handler); input.value = ""; };
    zone.ondragover = (e) => { e.preventDefault(); zone.classList.add("over"); };
    zone.ondragleave = () => zone.classList.remove("over");
    zone.ondrop = (e) => { e.preventDefault(); zone.classList.remove("over"); [...e.dataTransfer.files].forEach(handler); };
  }
  dropzone($("dropFiles"), $("fileInput"), (f) => upload(f, "file"));
  dropzone($("dropImages"), $("imgInput"), async (f) => upload(await compressImage(f), "image"));

  // Paste images/files anywhere in the room
  document.addEventListener("paste", (e) => {
    if (!code) return;
    const files = [...(e.clipboardData?.files || [])];
    files.forEach(async (f) => f.type.startsWith("image/") ? upload(await compressImage(f), "image") : upload(f, "file"));
  });

  const pre = new URLSearchParams(location.search).get("room");
  if (pre) enter(pre);
})();
