(() => {
  const state = {
    config: null,
    savedSnapshot: "",
    presets: [],
    builtinThemes: [],
    assets: [],
    fonts: [],
    weatherIcons: [],
    csvColumns: [],
    csvOriginal: [],
    csvRows: [],
    canvasWidth: 1080,
    canvasHeight: 1920,
    zoomMode: "fit", // "fit" or number
    scale: 0.4,
    dragMode: "column", // "column" | "row"
    showOverlay: true,
    showGrid: false,
    snap5: false,
    selected: null, // { id, kind, ... }
    undoStack: [],
    redoStack: [],
    renderTimer: null,
    renderToken: 0,
    lastBlobUrl: null,
    activeTab: "design",
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function toast(msg, type = "info") {
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    $("#toastContainer").appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  function setStatus(text, busy = false) {
    const el = $("#renderStatus");
    el.textContent = text;
    el.classList.toggle("busy", busy);
  }

  function updateDirtyBadge() {
    const dirty = JSON.stringify(state.config) !== state.savedSnapshot;
    const el = $("#dirtyIndicator");
    el.textContent = dirty ? "● Ada perubahan belum disimpan" : "✓ Tersimpan di template_config.json";
    el.classList.toggle("dirty", dirty);
  }

  function pushUndo() {
    if (!state.config) return;
    const snap = JSON.stringify(state.config);
    if (state.undoStack[state.undoStack.length - 1] !== snap) {
      state.undoStack.push(snap);
      if (state.undoStack.length > 40) state.undoStack.shift();
      state.redoStack = [];
    }
    updateUndoButtons();
  }

  function updateUndoButtons() {
    $("#btnUndo").disabled = state.undoStack.length === 0;
    $("#btnRedo").disabled = state.redoStack.length === 0;
  }

  function doUndo() {
    if (!state.undoStack.length) return;
    state.redoStack.push(JSON.stringify(state.config));
    state.config = JSON.parse(state.undoStack.pop());
    updateUndoButtons();
    syncAllUI();
    scheduleRender(10);
  }

  function doRedo() {
    if (!state.redoStack.length) return;
    state.undoStack.push(JSON.stringify(state.config));
    state.config = JSON.parse(state.redoStack.pop());
    updateUndoButtons();
    syncAllUI();
    scheduleRender(10);
  }

  function snapVal(v) {
    return state.snap5 ? Math.round(v / 5) * 5 : Math.round(v);
  }

  // ---- API HELPERS ----
  async function apiJson(url, options = {}) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function scheduleRender(delayMs = 90) {
    clearTimeout(state.renderTimer);
    state.renderTimer = setTimeout(() => renderPreview(), delayMs);
  }

  async function renderPreview() {
    if (!state.config) return;
    const token = ++state.renderToken;
    const t0 = performance.now();
    setStatus("Merender...", true);

    try {
      const res = await fetch("/api/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          config: state.config,
          csv_override: state.csvRows,
          quality: "preview",
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(err.error || "Render gagal");
      }
      const w = parseInt(res.headers.get("X-Canvas-Width") || state.canvasWidth, 10);
      const h = parseInt(res.headers.get("X-Canvas-Height") || state.canvasHeight, 10);
      const blob = await res.blob();
      if (token !== state.renderToken) return;

      const url = URL.createObjectURL(blob);
      const img = $("#previewImg");
      img.onload = () => {
        if (state.lastBlobUrl && state.lastBlobUrl !== url) {
          URL.revokeObjectURL(state.lastBlobUrl);
        }
        state.lastBlobUrl = url;
      };
      img.src = url;

      state.canvasWidth = w;
      state.canvasHeight = h;
      $("#canvasDimBadge").textContent = `${w} × ${h} px`;
      updateStageSize();
      renderOverlays();

      const elapsed = Math.round(performance.now() - t0);
      setStatus(`Siap · ${elapsed} ms`, false);
    } catch (err) {
      if (token === state.renderToken) {
        setStatus("Error render", false);
        toast(err.message, "error");
      }
    }
  }

  // ---- ZOOM & STAGE ----
  function updateStageSize() {
    const vp = $("#stageViewport");
    const availW = Math.max(200, vp.clientWidth - 48);
    const availH = Math.max(200, vp.clientHeight - 48);
    const fitScale = Math.min(availW / state.canvasWidth, availH / state.canvasHeight, 1);

    state.scale = state.zoomMode === "fit" ? fitScale : Number(state.zoomMode);
    const dispW = Math.round(state.canvasWidth * state.scale);
    const dispH = Math.round(state.canvasHeight * state.scale);

    const stage = $("#canvasStage");
    stage.style.width = `${dispW}px`;
    stage.style.height = `${dispH}px`;

    const grid = $("#gridLayer");
    grid.classList.toggle("hidden", !state.showGrid);
    const gridPx = Math.max(8, Math.round(50 * state.scale));
    grid.style.backgroundSize = `${gridPx}px ${gridPx}px`;

    $("#zoomLabel").textContent =
      state.zoomMode === "fit" ? `${Math.round(state.scale * 100)}%` : `${Math.round(state.scale * 100)}%`;
  }

  // ---- UPLOAD HELPER ----
  function triggerUpload(category, accept, onUploaded) {
    const input = $("#hiddenFileInput");
    input.value = "";
    input.accept = accept;
    input.onchange = async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      try {
        const b64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        toast(`Mengunggah ${file.name}...`);
        const res = await apiJson("/api/upload", {
          method: "POST",
          body: JSON.stringify({
            category,
            filename: file.name,
            data_base64: b64,
          }),
        });
        state.assets = res.assets || state.assets;
        state.fonts = res.fonts || state.fonts;
        toast(`Berhasil diunggah: ${res.path}`, "success");
        onUploaded(res);
      } catch (err) {
        toast(`Upload gagal: ${err.message}`, "error");
      }
    };
    input.click();
  }

  // ---- OVERLAY BOX DEFINITIONS ----
  function getOverlayBoxes() {
    const cfg = state.config;
    if (!cfg) return [];
    const boxes = [];
    const rowCount = cfg.rows.count || 8;

    const alignedBoxX = (x, w, align) => {
      if (align === "center") return x - w / 2;
      if (align === "right") return x - w;
      return x;
    };

    // Custom design draggable elements
    if (cfg.mode === "custom") {
      const cd = cfg.custom_design;
      const tbl = cd.table;
      if (tbl.show) {
        boxes.push({
          id: "custom_table",
          label: "Kartu Tabel",
          type: "custom",
          x: tbl.x,
          y: tbl.y,
          w: tbl.width,
          h: 85,
          kind: "custom_table",
        });
      }
      const hdr = cd.header;
      if (hdr.show) {
        if (hdr.logo1_path) {
          boxes.push({
            id: "custom_logo1",
            label: "Logo 1",
            type: "custom",
            x: hdr.logo1_x,
            y: hdr.logo1_y,
            w: hdr.logo1_size,
            h: hdr.logo1_size,
            kind: "custom_logo1",
          });
        }
        if (hdr.logo2_path) {
          boxes.push({
            id: "custom_logo2",
            label: "Logo 2",
            type: "custom",
            x: hdr.logo2_x,
            y: hdr.logo2_y,
            w: hdr.logo2_size,
            h: hdr.logo2_size,
            kind: "custom_logo2",
          });
        }
        if (hdr.org_line1) {
          const w = Math.max(260, hdr.org_line1.length * hdr.org_line1_size * 0.56);
          boxes.push({
            id: "custom_org1",
            label: "Instansi 1",
            type: "custom",
            x: alignedBoxX(hdr.org_line1_x, w, hdr.org_line1_align),
            y: hdr.org_line1_y,
            w,
            h: hdr.org_line1_size + 12,
            kind: "custom_org1",
          });
        }
        if (hdr.org_line2) {
          const w = Math.max(360, hdr.org_line2.length * hdr.org_line2_size * 0.53);
          boxes.push({
            id: "custom_org2",
            label: "Instansi 2",
            type: "custom",
            x: alignedBoxX(hdr.org_line2_x, w, hdr.org_line2_align),
            y: hdr.org_line2_y,
            w,
            h: hdr.org_line2_size + 12,
            kind: "custom_org2",
          });
        }
        if (hdr.title) {
          const w = Math.max(460, hdr.title.length * hdr.title_size * 0.55);
          boxes.push({
            id: "custom_title",
            label: "Judul Utama",
            type: "custom",
            x: alignedBoxX(hdr.title_x, w, hdr.title_align),
            y: hdr.title_y,
            w,
            h: hdr.title_size + 18,
            kind: "custom_title",
          });
        }
        if (hdr.subtitle) {
          const w = Math.max(150, hdr.subtitle.length * hdr.subtitle_size * 0.6);
          boxes.push({
            id: "custom_subtitle",
            label: "Subjudul",
            type: "custom",
            x: alignedBoxX(hdr.subtitle_x, w, hdr.subtitle_align),
            y: hdr.subtitle_y,
            w,
            h: hdr.subtitle_size + 12,
            kind: "custom_subtitle",
          });
        }
        if (hdr.from_label) {
          boxes.push({
            id: "custom_from_label",
            label: "Label Dari",
            type: "custom",
            x: hdr.from_label_x,
            y: hdr.from_label_y,
            w: 90,
            h: hdr.from_label_size + 12,
            kind: "custom_from_label",
          });
        }
        if (hdr.to_label) {
          boxes.push({
            id: "custom_to_label",
            label: "Label Sampai",
            type: "custom",
            x: hdr.to_label_x,
            y: hdr.to_label_y,
            w: 130,
            h: hdr.to_label_size + 12,
            kind: "custom_to_label",
          });
        }
      }
      const ftr = cd.footer;
      if (ftr.source_show && ftr.source_text) {
        const w = Math.max(220, ftr.source_text.length * ftr.source_size * 0.56);
        boxes.push({
          id: "custom_source",
          label: "Sumber",
          type: "custom",
          x: alignedBoxX(ftr.source_x, w, ftr.source_align),
          y: ftr.source_y,
          w,
          h: ftr.source_size + 14,
          kind: "custom_source",
        });
      }
      if (ftr.legend_show) {
        boxes.push({
          id: "custom_legend",
          label: "Legenda Cuaca",
          type: "custom",
          x: ftr.legend_margin_x,
          y: ftr.legend_y,
          w: state.canvasWidth - ftr.legend_margin_x * 2,
          h: ftr.legend_icon_size + 34,
          kind: "custom_legend",
        });
      }
      if (ftr.social_show) {
        boxes.push({
          id: "custom_social",
          label: "Badge Medsos",
          type: "custom",
          x: ftr.social_x - ftr.social_pill_w / 2,
          y: ftr.social_y - ftr.social_pill_h / 2,
          w: ftr.social_pill_w,
          h: ftr.social_pill_h,
          kind: "custom_social",
        });
      }
    }

    // Dates
    ["from", "to"].forEach((dk) => {
      const d = cfg.dates[dk];
      if (!d.show) return;
      const w = 320;
      boxes.push({
        id: `date_${dk}`,
        label: dk === "from" ? "Tanggal Dari" : "Tanggal Sampai",
        type: "data",
        x: alignedBoxX(d.x, w, d.align),
        y: d.y - 2,
        w,
        h: (d.font_size || 32) + 12,
        kind: "date",
        dateKey: dk,
      });
    });

    // Data columns (one handle per row in row mode, or column handles in both modes)
    const cols = cfg.columns;
    const colSpecs = [
      { key: "time", label: "Waktu", w: 120, h: (c) => (c.font_size || 36) + 12 },
      { key: "weather_icon", label: "Ikon Cuaca", w: null, h: (c) => c.default_width || 100 },
      { key: "temperature", label: "Suhu", w: 96, h: (c) => (c.font_size || 34) + 12 },
      { key: "humidity", label: "Kelembapan", w: 100, h: (c) => (c.font_size || 34) + 12 },
      { key: "wind_speed", label: "Angin", w: 110, h: (c) => (c.font_size || 34) + 12 },
    ];

    colSpecs.forEach((spec) => {
      const c = cols[spec.key];
      if (!c || !c.show) return;
      const bw = spec.w || c.default_width || 100;
      const bh = spec.h(c);
      for (let i = 0; i < rowCount; i++) {
        const bx = spec.key === "weather_icon" ? c.x : alignedBoxX(c.x, bw, c.align);
        const by = c.y_positions[i] ?? (795 + i * 98);
        boxes.push({
          id: `col_${spec.key}_${i}`,
          label: state.dragMode === "column" ? `${spec.label} (Kolom)` : `${spec.label} #${i + 1}`,
          type: "data",
          x: bx,
          y: by - 2,
          w: bw,
          h: bh,
          kind: "column",
          colKey: spec.key,
          rowIdx: i,
        });
      }
    });

    // Wind arrow handle
    const wa = cols.wind_arrow;
    const ws = cols.wind_speed;
    if (wa && wa.show) {
      const sz = wa.size || 50;
      for (let i = 0; i < rowCount; i++) {
        const cx = wa.mode === "relative" ? ws.x + wa.offset_x : wa.x;
        const cy = wa.mode === "relative" ? (ws.y_positions[i] ?? 795) + wa.offset_y : (wa.y_positions[i] ?? 815);
        boxes.push({
          id: `col_wind_arrow_${i}`,
          label: state.dragMode === "column" ? "Panah Angin (Kolom)" : `Panah #${i + 1}`,
          type: "data",
          x: cx - sz / 2,
          y: cy - sz / 2,
          w: sz,
          h: sz,
          kind: "wind_arrow",
          colKey: "wind_arrow",
          rowIdx: i,
        });
      }
    }

    // Wind fixed unit handle
    if (ws && ws.show && ws.unit_show && ws.unit_mode === "fixed_x") {
      boxes.push({
        id: "wind_unit_col",
        label: `Satuan "${ws.unit_text}"`,
        type: "data",
        x: ws.unit_x - 4,
        y: (ws.y_positions[0] ?? 795) - 6,
        w: 58,
        h: ((ws.y_positions[rowCount - 1] ?? 1480) - (ws.y_positions[0] ?? 795)) + (ws.font_size || 34) + 16,
        kind: "wind_unit",
      });
    }

    // Extra elements
    (cfg.extra_elements || []).forEach((el, idx) => {
      if (!el.show) return;
      let w = 160;
      let h = 48;
      let bx = el.x;
      if (el.type === "text") {
        w = Math.max(120, (el.text || "Teks").length * (el.font_size || 32) * 0.56);
        h = (el.font_size || 32) + 14;
        bx = alignedBoxX(el.x, w, el.align);
      } else if (el.type === "image") {
        w = el.width || 120;
        h = el.width || 120;
      } else if (el.type === "rect") {
        w = el.width || 240;
        h = el.height || 80;
      }
      boxes.push({
        id: `extra_${idx}`,
        label: el.label || `Tambahan #${idx + 1}`,
        type: "extra",
        x: bx,
        y: el.y,
        w,
        h,
        kind: "extra",
        extraIdx: idx,
      });
    });

    return boxes;
  }

  function applyElementDelta(box, dx, dy) {
    const cfg = state.config;
    if (!cfg || (dx === 0 && dy === 0)) return;

    if (box.kind === "date") {
      const d = cfg.dates[box.dateKey];
      d.x = snapVal(d.x + dx);
      d.y = snapVal(d.y + dy);
      return;
    }

    if (box.kind === "column") {
      const col = cfg.columns[box.colKey];
      col.x = snapVal(col.x + dx);
      if (state.dragMode === "column") {
        col.y_positions = col.y_positions.map((y) => snapVal(y + dy));
      } else {
        col.y_positions[box.rowIdx] = snapVal((col.y_positions[box.rowIdx] ?? 0) + dy);
      }
      return;
    }

    if (box.kind === "wind_arrow") {
      const wa = cfg.columns.wind_arrow;
      if (wa.mode === "relative") {
        wa.offset_x = snapVal(wa.offset_x + dx);
        wa.offset_y = snapVal(wa.offset_y + dy);
      } else {
        wa.x = snapVal(wa.x + dx);
        if (state.dragMode === "column") {
          wa.y_positions = wa.y_positions.map((y) => snapVal(y + dy));
        } else {
          wa.y_positions[box.rowIdx] = snapVal((wa.y_positions[box.rowIdx] ?? 0) + dy);
        }
      }
      return;
    }

    if (box.kind === "wind_unit") {
      cfg.columns.wind_speed.unit_x = snapVal(cfg.columns.wind_speed.unit_x + dx);
      return;
    }

    if (box.kind === "extra") {
      const el = cfg.extra_elements[box.extraIdx];
      if (el) {
        el.x = snapVal(el.x + dx);
        el.y = snapVal(el.y + dy);
      }
      return;
    }

    // Custom design elements
    const hdr = cfg.custom_design.header;
    const tbl = cfg.custom_design.table;
    const ftr = cfg.custom_design.footer;

    switch (box.kind) {
      case "custom_logo1":
        hdr.logo1_x = snapVal(hdr.logo1_x + dx);
        hdr.logo1_y = snapVal(hdr.logo1_y + dy);
        break;
      case "custom_logo2":
        hdr.logo2_x = snapVal(hdr.logo2_x + dx);
        hdr.logo2_y = snapVal(hdr.logo2_y + dy);
        break;
      case "custom_org1":
        hdr.org_line1_x = snapVal(hdr.org_line1_x + dx);
        hdr.org_line1_y = snapVal(hdr.org_line1_y + dy);
        break;
      case "custom_org2":
        hdr.org_line2_x = snapVal(hdr.org_line2_x + dx);
        hdr.org_line2_y = snapVal(hdr.org_line2_y + dy);
        break;
      case "custom_title":
        hdr.title_x = snapVal(hdr.title_x + dx);
        hdr.title_y = snapVal(hdr.title_y + dy);
        break;
      case "custom_subtitle":
        hdr.subtitle_x = snapVal(hdr.subtitle_x + dx);
        hdr.subtitle_y = snapVal(hdr.subtitle_y + dy);
        break;
      case "custom_from_label":
        hdr.from_label_x = snapVal(hdr.from_label_x + dx);
        hdr.from_label_y = snapVal(hdr.from_label_y + dy);
        break;
      case "custom_to_label":
        hdr.to_label_x = snapVal(hdr.to_label_x + dx);
        hdr.to_label_y = snapVal(hdr.to_label_y + dy);
        break;
      case "custom_table":
        tbl.x = snapVal(tbl.x + dx);
        tbl.y = snapVal(tbl.y + dy);
        tbl.header_y = snapVal(tbl.header_y + dy);
        tbl.divider_y = snapVal(tbl.divider_y + dy);
        (tbl.headers || []).forEach((h) => {
          h.x = snapVal(h.x + dx);
        });
        break;
      case "custom_source":
        ftr.source_x = snapVal(ftr.source_x + dx);
        ftr.source_y = snapVal(ftr.source_y + dy);
        break;
      case "custom_legend":
        ftr.legend_y = snapVal(ftr.legend_y + dy);
        break;
      case "custom_social":
        ftr.social_x = snapVal(ftr.social_x + dx);
        ftr.social_y = snapVal(ftr.social_y + dy);
        break;
    }
  }

  function isSelectedBox(box) {
    if (!state.selected) return false;
    if (state.selected.id === box.id) return true;
    if (
      state.dragMode === "column" &&
      box.kind === "column" &&
      state.selected.kind === "column" &&
      box.colKey === state.selected.colKey
    ) {
      return true;
    }
    if (
      state.dragMode === "column" &&
      box.kind === "wind_arrow" &&
      state.selected.kind === "wind_arrow"
    ) {
      return true;
    }
    return false;
  }

  function renderOverlays() {
    const layer = $("#overlayLayer");
    layer.innerHTML = "";
    if (!state.showOverlay || !state.config) return;

    const boxes = getOverlayBoxes();
    const s = state.scale;

    boxes.forEach((box) => {
      const el = document.createElement("div");
      el.className = `drag-box type-${box.type}${isSelectedBox(box) ? " selected" : ""}`;
      el.style.left = `${box.x * s}px`;
      el.style.top = `${box.y * s}px`;
      el.style.width = `${Math.max(14, box.w * s)}px`;
      el.style.height = `${Math.max(14, box.h * s)}px`;

      const tag = document.createElement("div");
      tag.className = "box-tag";
      tag.textContent = box.label;
      el.appendChild(tag);

      el.addEventListener("mousedown", (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        ev.stopPropagation();

        state.selected = box;
        renderInspector();
        renderOverlays();

        const startX = ev.clientX;
        const startY = ev.clientY;
        const baseConfig = deepClone(state.config);
        let moved = false;

        const tooltip = $("#dragTooltip");

        const onMove = (mv) => {
          const dxPx = Math.round((mv.clientX - startX) / state.scale);
          const dyPx = Math.round((mv.clientY - startY) / state.scale);
          if (!moved && (Math.abs(dxPx) > 1 || Math.abs(dyPx) > 1)) {
            moved = true;
            pushUndo();
          }
          if (!moved) return;

          state.config = deepClone(baseConfig);
          applyElementDelta(box, dxPx, dyPx);

          // Live visual shift of selected boxes
          const stageRect = $("#canvasStage").getBoundingClientRect();
          tooltip.classList.remove("hidden");
          tooltip.textContent = `ΔX: ${dxPx >= 0 ? "+" : ""}${dxPx}  ΔY: ${dyPx >= 0 ? "+" : ""}${dyPx}`;
          tooltip.style.left = `${Math.max(4, mv.clientX - stageRect.left + 12)}px`;
          tooltip.style.top = `${Math.max(4, mv.clientY - stageRect.top - 28)}px`;

          renderOverlays();
          renderInspector();
          updateDirtyBadge();
        };

        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          tooltip.classList.add("hidden");
          if (moved) {
            renderActiveTab();
            renderPreview();
          }
        };

        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });

      layer.appendChild(el);
    });
  }

  // ---- HELPER FOR CONTROLS ----
  function assetOptionsHtml(selectedPath, includeEmpty = false) {
    let html = includeEmpty ? `<option value="">(Tidak ada)</option>` : "";
    const found = state.assets.some((a) => a.path === selectedPath);
    if (selectedPath && !found) {
      html += `<option value="${esc(selectedPath)}" selected>${esc(selectedPath)}</option>`;
    }
    state.assets.forEach((a) => {
      html += `<option value="${esc(a.path)}" ${a.path === selectedPath ? "selected" : ""}>${esc(a.label)}</option>`;
    });
    return html;
  }

  function fontOptionsHtml(selected) {
    return state.fonts
      .map((f) => `<option value="${esc(f.value)}" ${f.value === selected ? "selected" : ""}>${esc(f.label)}</option>`)
      .join("");
  }

  function colorFieldHtml(label, id, value, allowEmpty = false) {
    const hex = /^#[0-9a-fA-F]{6}$/.test(value || "") ? value : "#ffffff";
    const textVal = allowEmpty ? (value || "") : (value || "#FFFFFF");
    return `
      <div class="field">
        <label>${label}</label>
        <div class="color-row">
          <input type="color" data-color-picker="${id}" value="${esc(hex)}" />
          <input type="text" data-color-text="${id}" value="${esc(textVal)}" placeholder="${allowEmpty ? "asli" : "#FFFFFF"}" />
        </div>
      </div>
    `;
  }

  function bindColorPair(container, id, getter, setter) {
    const picker = container.querySelector(`[data-color-picker="${id}"]`);
    const text = container.querySelector(`[data-color-text="${id}"]`);
    if (!picker || !text) return;
    picker.addEventListener("input", () => {
      pushUndo();
      text.value = picker.value.toUpperCase();
      setter(text.value);
      onConfigMutated(false);
    });
    text.addEventListener("change", () => {
      pushUndo();
      const val = text.value.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(val)) picker.value = val;
      setter(val);
      onConfigMutated(false);
    });
  }

  function onConfigMutated(refreshPanel = false) {
    updateDirtyBadge();
    renderOverlays();
    renderInspector();
    if (refreshPanel) renderActiveTab();
    scheduleRender(90);
  }

  // ---- TAB 1: DESIGN / TEMPLATE ----
  function renderDesignTab() {
    const pane = $("#tab-design");
    const cfg = state.config;
    if (!cfg) return;

    const fontCard = `
      <div class="card">
        <div class="card-title">
          <span>Tipografi / Font</span>
          <button id="btnUploadFont" class="btn btn-xs" type="button">+ Upload .TTF/.OTF</button>
        </div>
        <div class="field">
          <label>Font Utama (tersedia lokal &amp; repo)</label>
          <select id="selFontFamily">${fontOptionsHtml(cfg.font.family)}</select>
        </div>
        <div class="muted-note">
          Tip: Upload font <code>.ttf</code> ke folder <code>fonts/</code> agar hasil di Windows &amp; GitHub Actions (Linux) 100% sama.
        </div>
      </div>
    `;

    if (cfg.mode === "image") {
      pane.innerHTML = `
        <div class="card">
          <div class="card-title">
            <span>Gambar Template Dasar</span>
            <button id="btnUploadTemplate" class="btn btn-xs btn-primary" type="button">+ Upload Gambar</button>
          </div>
          <div class="field">
            <label>Pilih File Template (PNG / JPG / WebP)</label>
            <select id="selImageTemplate">${assetOptionsHtml(cfg.image_template.path)}</select>
          </div>
          <div class="muted-note" style="margin-bottom:8px;">
            Upload desain dari Canva/Photoshop ke sini, lalu geser-geser posisi teks &amp; ikon langsung di preview sebelah kanan.
          </div>
          <button id="btnResetDefault" class="btn btn-ghost btn-full" type="button">↺ Reset ke Layout Default 3.png</button>
        </div>
        ${fontCard}
        <div class="card">
          <div class="card-title">Ingin Ganti Warna / Background Tanpa Canva?</div>
          <div class="muted-note" style="margin-bottom:8px;">
            Pindah ke <strong>Mode Desain Custom</strong> di bilah atas untuk langsung mengatur background, judul, warna tabel, legenda, dan logo di sini.
          </div>
          <button id="btnSwitchCustom" class="btn btn-full" type="button">Buka Mode Desain Custom →</button>
        </div>
      `;

      $("#selImageTemplate").addEventListener("change", (e) => {
        pushUndo();
        cfg.image_template.path = e.target.value;
        onConfigMutated(false);
      });
      $("#btnUploadTemplate").addEventListener("click", () => {
        triggerUpload("template", ".png,.jpg,.jpeg,.webp", (res) => {
          pushUndo();
          cfg.image_template.path = res.path;
          onConfigMutated(true);
        });
      });
      $("#btnResetDefault").addEventListener("click", async () => {
        if (!confirm("Reset konfigurasi aktif kembali ke layout default 3.png?")) return;
        try {
          pushUndo();
          const res = await apiJson("/api/reset", { method: "POST", body: "{}" });
          state.config = res.config;
          state.savedSnapshot = JSON.stringify(state.config);
          syncAllUI();
          renderPreview();
          toast("Berhasil direset ke Default 3.png", "success");
        } catch (err) {
          toast(err.message, "error");
        }
      });
      $("#btnSwitchCustom").addEventListener("click", () => setMode("custom"));
    } else {
      const cd = cfg.custom_design;
      const hdr = cd.header;
      const tbl = cd.table;
      const ftr = cd.footer;

      const customThemes = state.builtinThemes.filter((t) => t.mode === "custom");

      pane.innerHTML = `
        <div class="card">
          <div class="card-title">Tema Cepat (1-Klik)</div>
          <div class="theme-grid">
            ${customThemes
              .map(
                (t) => `
              <button class="theme-chip" data-theme-id="${esc(t.preset_id)}" type="button">
                <span class="swatch" style="background:${esc(t.config.custom_design.gradient_top)}; border-color:${esc(t.config.custom_design.table.border_color)};"></span>
                <span>${esc(t.name.replace("Custom - ", ""))}</span>
              </button>`
              )
              .join("")}
          </div>
        </div>

        <details class="card" open>
          <summary>Ukuran Kanvas &amp; Background</summary>
          <div class="card-body">
            <div class="field">
              <label>Preset Ukuran</label>
              <div class="grid-3">
                <button class="btn btn-xs" data-canvas-size="1080x1920" type="button">Story 9:16</button>
                <button class="btn btn-xs" data-canvas-size="1080x1350" type="button">Feed 4:5</button>
                <button class="btn btn-xs" data-canvas-size="1080x1080" type="button">Square 1:1</button>
              </div>
            </div>
            <div class="grid-2">
              <div class="field"><label>Lebar (px)</label><input type="number" id="inpCanvasW" value="${cfg.canvas.width}" min="320" max="3000" /></div>
              <div class="field"><label>Tinggi (px)</label><input type="number" id="inpCanvasH" value="${cfg.canvas.height}" min="320" max="3000" /></div>
            </div>
            <div class="field">
              <label>Tipe Background</label>
              <select id="selBgType">
                <option value="gradient" ${cd.background_type === "gradient" ? "selected" : ""}>Gradasi Warna</option>
                <option value="solid" ${cd.background_type === "solid" ? "selected" : ""}>Warna Solid</option>
                <option value="image" ${cd.background_type === "image" ? "selected" : ""}>Foto + Overlay Gradasi</option>
              </select>
            </div>
            <div class="grid-2">
              ${colorFieldHtml("Warna Atas / Solid", "bgTop", cd.gradient_top)}
              ${colorFieldHtml("Warna Bawah", "bgBot", cd.gradient_bottom)}
            </div>
            ${
              cd.background_type === "image"
                ? `
              <div class="field">
                <label>Foto Background</label>
                <div class="row-inline">
                  <select id="selBgImg">${assetOptionsHtml(cd.bg_image, true)}</select>
                  <button id="btnUploadBg" class="btn btn-xs" type="button">Upload</button>
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label>Opacity Overlay (${Math.round((cd.gradient_overlay_opacity ?? 0.6) * 100)}%)</label>
                  <input type="range" id="rngBgOverlay" min="0" max="1" step="0.05" value="${cd.gradient_overlay_opacity ?? 0.6}" />
                </div>
                <div class="field">
                  <label>Blur Foto (${cd.bg_blur ?? 0}px)</label>
                  <input type="range" id="rngBgBlur" min="0" max="25" step="1" value="${cd.bg_blur ?? 0}" />
                </div>
              </div>`
                : ""
            }
          </div>
        </details>

        <details class="card" open>
          <summary>Header, Judul &amp; Logo</summary>
          <div class="card-body">
            <label class="checkbox-row"><input type="checkbox" id="chkHdrShow" ${hdr.show ? "checked" : ""} /> Tampilkan Header</label>
            <div class="field"><label>Judul Utama</label><input type="text" id="inpHdrTitle" value="${esc(hdr.title)}" /></div>
            <div class="grid-2">
              <div class="field"><label>Ukuran Judul</label><input type="number" id="inpHdrTitleSize" value="${hdr.title_size}" /></div>
              ${colorFieldHtml("Warna Judul", "hdrTitleColor", hdr.title_color)}
            </div>
            <div class="field"><label>Instansi Baris 1</label><input type="text" id="inpOrg1" value="${esc(hdr.org_line1)}" /></div>
            <div class="field"><label>Instansi Baris 2</label><input type="text" id="inpOrg2" value="${esc(hdr.org_line2)}" /></div>
            <div class="grid-3">
              <div class="field"><label>Subjudul</label><input type="text" id="inpSub" value="${esc(hdr.subtitle)}" /></div>
              <div class="field"><label>Label Dari</label><input type="text" id="inpFromLbl" value="${esc(hdr.from_label)}" /></div>
              <div class="field"><label>Label Sampai</label><input type="text" id="inpToLbl" value="${esc(hdr.to_label)}" /></div>
            </div>
            <div class="field">
              <label>Logo 1 (PNG transparan)</label>
              <div class="row-inline">
                <select id="selLogo1">${assetOptionsHtml(hdr.logo1_path, true)}</select>
                <button id="btnUploadLogo1" class="btn btn-xs" type="button">Upload</button>
              </div>
            </div>
            <div class="field">
              <label>Logo 2 (opsional)</label>
              <div class="row-inline">
                <select id="selLogo2">${assetOptionsHtml(hdr.logo2_path, true)}</select>
                <button id="btnUploadLogo2" class="btn btn-xs" type="button">Upload</button>
              </div>
            </div>
            <label class="checkbox-row"><input type="checkbox" id="chkLogoPill" ${hdr.show_logo_pill ? "checked" : ""} /> Tampilkan Pill Putih Belakang Logo</label>
          </div>
        </details>

        <details class="card">
          <summary>Kartu Tabel &amp; Nama Kolom</summary>
          <div class="card-body">
            <label class="checkbox-row"><input type="checkbox" id="chkTblShow" ${tbl.show ? "checked" : ""} /> Tampilkan Kartu Tabel</label>
            <div class="grid-2">
              <div class="field"><label>X</label><input type="number" id="inpTblX" value="${tbl.x}" /></div>
              <div class="field"><label>Y</label><input type="number" id="inpTblY" value="${tbl.y}" /></div>
              <div class="field"><label>Lebar</label><input type="number" id="inpTblW" value="${tbl.width}" /></div>
              <div class="field"><label>Tinggi</label><input type="number" id="inpTblH" value="${tbl.height}" /></div>
            </div>
            <div class="grid-2">
              ${colorFieldHtml("Warna Kartu", "tblFill", tbl.fill_color)}
              ${colorFieldHtml("Warna Border", "tblBorder", tbl.border_color)}
            </div>
            <div class="grid-3">
              <div class="field"><label>Opacity (${Math.round((tbl.fill_opacity ?? 0.88) * 100)}%)</label><input type="range" id="rngTblOp" min="0" max="1" step="0.02" value="${tbl.fill_opacity ?? 0.88}" /></div>
              <div class="field"><label>Radius</label><input type="number" id="inpTblRadius" value="${tbl.radius}" /></div>
              <div class="field"><label>Border px</label><input type="number" id="inpTblBorderW" value="${tbl.border_width}" min="0" max="20" /></div>
            </div>
            <label class="checkbox-row"><input type="checkbox" id="chkTblStripes" ${tbl.row_stripes ? "checked" : ""} /> Warna Baris Selang-Seling (Zebra)</label>
            <label class="checkbox-row"><input type="checkbox" id="chkTblHeader" ${tbl.header_show ? "checked" : ""} /> Tampilkan Header Kolom</label>
            <div class="grid-2">
              <div class="field"><label>Y Header</label><input type="number" id="inpTblHeaderY" value="${tbl.header_y}" /></div>
              <div class="field"><label>Y Garis Pembatas</label><input type="number" id="inpTblDivY" value="${tbl.divider_y}" /></div>
            </div>
            <div class="field">
              <label>Label &amp; Posisi X Header Kolom</label>
              ${(tbl.headers || [])
                .map(
                  (h, idx) => `
                <div class="row-inline" style="margin-bottom:5px;">
                  <input type="text" data-hdr-text="${idx}" value="${esc(h.text)}" />
                  <input type="number" data-hdr-x="${idx}" value="${h.x}" style="width:82px;" title="Posisi X" />
                </div>`
                )
                .join("")}
            </div>
          </div>
        </details>

        <details class="card">
          <summary>Footer, Legenda &amp; Badge IG</summary>
          <div class="card-body">
            <label class="checkbox-row"><input type="checkbox" id="chkSrcShow" ${ftr.source_show ? "checked" : ""} /> Tampilkan Sumber</label>
            <div class="grid-2">
              <div class="field"><label>Teks Sumber</label><input type="text" id="inpSrcText" value="${esc(ftr.source_text)}" /></div>
              <div class="field"><label>Ukuran</label><input type="number" id="inpSrcSize" value="${ftr.source_size}" /></div>
            </div>
            <label class="checkbox-row"><input type="checkbox" id="chkLegendShow" ${ftr.legend_show ? "checked" : ""} /> Tampilkan Legenda Ikon Cuaca</label>
            <div class="grid-2">
              <div class="field"><label>Y Legenda</label><input type="number" id="inpLegendY" value="${ftr.legend_y}" /></div>
              <div class="field"><label>Ukuran Ikon</label><input type="number" id="inpLegendSize" value="${ftr.legend_icon_size}" /></div>
            </div>
            <label class="checkbox-row"><input type="checkbox" id="chkSocialShow" ${ftr.social_show ? "checked" : ""} /> Tampilkan Badge Medsos</label>
            <div class="field"><label>Handle / Teks Medsos</label><input type="text" id="inpSocialText" value="${esc(ftr.social_text)}" /></div>
            <div class="grid-2">
              ${colorFieldHtml("Warna Pill", "socPill", ftr.social_pill_color)}
              ${colorFieldHtml("Warna Teks", "socTxt", ftr.social_text_color)}
            </div>
          </div>
        </details>
        ${fontCard}
      `;

      // Bind theme chips
      pane.querySelectorAll("[data-theme-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const found = state.builtinThemes.find((t) => t.preset_id === btn.dataset.themeId);
          if (!found) return;
          pushUndo();
          const keepName = cfg.name;
          const keepId = cfg.preset_id;
          state.config = deepClone(found.config);
          state.config.name = keepName;
          state.config.preset_id = keepId;
          syncAllUI();
          renderPreview();
          toast(`Tema diterapkan: ${found.name}`, "success");
        });
      });

      // Bind canvas size presets
      pane.querySelectorAll("[data-canvas-size]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const [w, h] = btn.dataset.canvasSize.split("x").map(Number);
          pushUndo();
          cfg.canvas.width = w;
          cfg.canvas.height = h;
          onConfigMutated(true);
        });
      });

      const bindNum = (id, fn) => {
        const el = $(id);
        if (!el) return;
        el.addEventListener("input", () => {
          const v = Number(el.value);
          if (!Number.isNaN(v)) {
            fn(v);
            onConfigMutated(false);
          }
        });
      };
      const bindText = (id, fn) => {
        const el = $(id);
        if (!el) return;
        el.addEventListener("input", () => {
          fn(el.value);
          onConfigMutated(false);
        });
      };
      const bindChk = (id, fn, rerenderTab = false) => {
        const el = $(id);
        if (!el) return;
        el.addEventListener("change", () => {
          pushUndo();
          fn(el.checked);
          onConfigMutated(rerenderTab);
        });
      };

      bindNum("#inpCanvasW", (v) => (cfg.canvas.width = Math.max(320, v)));
      bindNum("#inpCanvasH", (v) => (cfg.canvas.height = Math.max(320, v)));
      $("#selBgType").addEventListener("change", (e) => {
        pushUndo();
        cd.background_type = e.target.value;
        onConfigMutated(true);
      });
      bindColorPair(pane, "bgTop", () => cd.gradient_top, (v) => (cd.gradient_top = v));
      bindColorPair(pane, "bgBot", () => cd.gradient_bottom, (v) => (cd.gradient_bottom = v));

      if ($("#selBgImg")) {
        $("#selBgImg").addEventListener("change", (e) => {
          pushUndo();
          cd.bg_image = e.target.value;
          onConfigMutated(false);
        });
        $("#btnUploadBg").addEventListener("click", () => {
          triggerUpload("background", ".png,.jpg,.jpeg,.webp", (res) => {
            pushUndo();
            cd.bg_image = res.path;
            cd.background_type = "image";
            onConfigMutated(true);
          });
        });
        bindNum("#rngBgOverlay", (v) => (cd.gradient_overlay_opacity = v));
        bindNum("#rngBgBlur", (v) => (cd.bg_blur = v));
      }

      bindChk("#chkHdrShow", (v) => (hdr.show = v));
      bindText("#inpHdrTitle", (v) => (hdr.title = v));
      bindNum("#inpHdrTitleSize", (v) => (hdr.title_size = v));
      bindColorPair(pane, "hdrTitleColor", () => hdr.title_color, (v) => (hdr.title_color = v));
      bindText("#inpOrg1", (v) => (hdr.org_line1 = v));
      bindText("#inpOrg2", (v) => (hdr.org_line2 = v));
      bindText("#inpSub", (v) => (hdr.subtitle = v));
      bindText("#inpFromLbl", (v) => (hdr.from_label = v));
      bindText("#inpToLbl", (v) => (hdr.to_label = v));
      $("#selLogo1").addEventListener("change", (e) => {
        pushUndo();
        hdr.logo1_path = e.target.value;
        onConfigMutated(false);
      });
      $("#selLogo2").addEventListener("change", (e) => {
        pushUndo();
        hdr.logo2_path = e.target.value;
        onConfigMutated(false);
      });
      $("#btnUploadLogo1").addEventListener("click", () => {
        triggerUpload("logo", ".png,.jpg,.jpeg,.webp", (res) => {
          pushUndo();
          hdr.logo1_path = res.path;
          onConfigMutated(true);
        });
      });
      $("#btnUploadLogo2").addEventListener("click", () => {
        triggerUpload("logo", ".png,.jpg,.jpeg,.webp", (res) => {
          pushUndo();
          hdr.logo2_path = res.path;
          onConfigMutated(true);
        });
      });
      bindChk("#chkLogoPill", (v) => (hdr.show_logo_pill = v));

      bindChk("#chkTblShow", (v) => (tbl.show = v));
      bindNum("#inpTblX", (v) => (tbl.x = v));
      bindNum("#inpTblY", (v) => (tbl.y = v));
      bindNum("#inpTblW", (v) => (tbl.width = v));
      bindNum("#inpTblH", (v) => (tbl.height = v));
      bindColorPair(pane, "tblFill", () => tbl.fill_color, (v) => (tbl.fill_color = v));
      bindColorPair(pane, "tblBorder", () => tbl.border_color, (v) => {
        tbl.border_color = v;
        tbl.divider_color = v;
      });
      bindNum("#rngTblOp", (v) => (tbl.fill_opacity = v));
      bindNum("#inpTblRadius", (v) => (tbl.radius = v));
      bindNum("#inpTblBorderW", (v) => (tbl.border_width = v));
      bindChk("#chkTblStripes", (v) => (tbl.row_stripes = v));
      bindChk("#chkTblHeader", (v) => (tbl.header_show = v));
      bindNum("#inpTblHeaderY", (v) => (tbl.header_y = v));
      bindNum("#inpTblDivY", (v) => (tbl.divider_y = v));

      pane.querySelectorAll("[data-hdr-text]").forEach((inp) => {
        inp.addEventListener("input", () => {
          tbl.headers[Number(inp.dataset.hdrText)].text = inp.value;
          onConfigMutated(false);
        });
      });
      pane.querySelectorAll("[data-hdr-x]").forEach((inp) => {
        inp.addEventListener("input", () => {
          tbl.headers[Number(inp.dataset.hdrX)].x = Number(inp.value) || 0;
          onConfigMutated(false);
        });
      });

      bindChk("#chkSrcShow", (v) => (ftr.source_show = v));
      bindText("#inpSrcText", (v) => (ftr.source_text = v));
      bindNum("#inpSrcSize", (v) => (ftr.source_size = v));
      bindChk("#chkLegendShow", (v) => (ftr.legend_show = v));
      bindNum("#inpLegendY", (v) => (ftr.legend_y = v));
      bindNum("#inpLegendSize", (v) => (ftr.legend_icon_size = v));
      bindChk("#chkSocialShow", (v) => (ftr.social_show = v));
      bindText("#inpSocialText", (v) => (ftr.social_text = v));
      bindColorPair(pane, "socPill", () => ftr.social_pill_color, (v) => (ftr.social_pill_color = v));
      bindColorPair(pane, "socTxt", () => ftr.social_text_color, (v) => (ftr.social_text_color = v));
    }

    // Bind shared font card
    $("#selFontFamily").addEventListener("change", (e) => {
      pushUndo();
      cfg.font.family = e.target.value;
      onConfigMutated(false);
    });
    $("#btnUploadFont").addEventListener("click", () => {
      triggerUpload("font", ".ttf,.otf", (res) => {
        pushUndo();
        cfg.font.family = res.path;
        onConfigMutated(true);
      });
    });
  }

  // ---- TAB 2: POSISI DATA ----
  function renderDataTab() {
    const pane = $("#tab-data");
    const cfg = state.config;
    if (!cfg) return;
    const cols = cfg.columns;
    const rows = cfg.rows;

    const alignOpts = (val) =>
      ["left", "center", "right"]
        .map((a) => `<option value="${a}" ${val === a ? "selected" : ""}>${a}</option>`)
        .join("");

    pane.innerHTML = `
      <div class="card">
        <div class="card-title">Auto-Layout Baris Tabel</div>
        <div class="grid-2">
          <div class="field"><label>Jumlah Baris</label><input type="number" id="inpRowCount" value="${rows.count}" min="1" max="16" /></div>
          <div class="field"><label>Mulai Baris CSV</label><input type="number" id="inpStartRow" value="${rows.start_row}" min="0" max="24" /></div>
          <div class="field"><label>Y Baris Pertama</label><input type="number" id="inpBaseY" value="${rows.base_y}" /></div>
          <div class="field"><label>Jarak Antar Baris (px)</label><input type="number" id="inpStepY" value="${rows.step_y}" /></div>
        </div>
        <button id="btnAutoDistribute" class="btn btn-full" type="button">↕ Ratakan Posisi Y Semua Kolom</button>
      </div>

      <details class="card" open>
        <summary>Tanggal Berlaku (Dari &amp; Sampai)</summary>
        <div class="card-body">
          ${["from", "to"]
            .map((dk) => {
              const d = cfg.dates[dk];
              const lbl = dk === "from" ? "Dari" : "Sampai";
              return `
                <div style="margin-bottom:10px; padding-bottom:8px; border-bottom:1px solid rgba(255,255,255,0.06);">
                  <label class="checkbox-row"><input type="checkbox" data-date-show="${dk}" ${d.show ? "checked" : ""} /> <strong>Tanggal ${lbl}</strong></label>
                  <div class="grid-3">
                    <div class="field"><label>X</label><input type="number" data-date-x="${dk}" value="${d.x}" /></div>
                    <div class="field"><label>Y</label><input type="number" data-date-y="${dk}" value="${d.y}" /></div>
                    <div class="field"><label>Baris CSV</label><input type="number" data-date-row="${dk}" value="${d.row}" min="0" /></div>
                  </div>
                  <div class="field">
                    <label>Format (<code>{tanggal_id}</code>, <code>{tanggal_panjang}</code>, <code>{hari}</code>, <code>{jam}</code>)</label>
                    <input type="text" data-date-fmt="${dk}" value="${esc(d.format)}" />
                    <div class="row-inline" style="margin-top:4px; flex-wrap:wrap;">
                      <button class="btn btn-xs" type="button" data-date-preset="${dk}|{tanggal_id}  07:00 WIB">24 Okt 2026 07:00</button>
                      <button class="btn btn-xs" type="button" data-date-preset="${dk}|{tanggal_id}  {jam} WIB">Ikut Jam CSV</button>
                      <button class="btn btn-xs" type="button" data-date-preset="${dk}|{hari}, {tanggal_id}">Sabtu, 24 Okt</button>
                    </div>
                  </div>
                  <div class="grid-3">
                    <div class="field"><label>Size</label><input type="number" data-date-size="${dk}" value="${d.font_size}" /></div>
                    <div class="field"><label>Align</label><select data-date-align="${dk}">${alignOpts(d.align)}</select></div>
                    ${colorFieldHtml("Warna", `dateCol_${dk}`, d.color)}
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      </details>

      <details class="card">
        <summary>Kolom Waktu (${cols.time.show ? "Aktif" : "Sembunyi"})</summary>
        <div class="card-body">
          <label class="checkbox-row"><input type="checkbox" id="chkTimeShow" ${cols.time.show ? "checked" : ""} /> Tampilkan Kolom Waktu</label>
          <div class="grid-2">
            <div class="field"><label>Posisi X</label><input type="number" id="inpTimeX" value="${cols.time.x}" /></div>
            <div class="field"><label>Sumber Jam</label>
              <select id="selTimeSrc">
                <option value="fixed" ${cols.time.source === "fixed" ? "selected" : ""}>Label Tetap (07:00..)</option>
                <option value="csv" ${cols.time.source === "csv" ? "selected" : ""}>Langsung dari CSV</option>
              </select>
            </div>
          </div>
          <div class="grid-3">
            <div class="field"><label>Size</label><input type="number" id="inpTimeSize" value="${cols.time.font_size}" /></div>
            <div class="field"><label>Align</label><select id="selTimeAlign">${alignOpts(cols.time.align)}</select></div>
            ${colorFieldHtml("Warna", "timeColor", cols.time.color)}
          </div>
          <div class="field">
            <label>Label Tetap (pisahkan dengan koma)</label>
            <input type="text" id="inpTimeLabels" value="${esc((cols.time.fixed_labels || []).join(", "))}" />
          </div>
        </div>
      </details>

      <details class="card">
        <summary>Kolom Ikon Cuaca</summary>
        <div class="card-body">
          <label class="checkbox-row"><input type="checkbox" id="chkIconShow" ${cols.weather_icon.show ? "checked" : ""} /> Tampilkan Ikon Cuaca</label>
          <label class="checkbox-row"><input type="checkbox" id="chkIconRmBg" ${cols.weather_icon.remove_bg ? "checked" : ""} /> Hapus Latar Biru Ikon (Transparan)</label>
          <div class="grid-3">
            <div class="field"><label>Posisi X</label><input type="number" id="inpIconX" value="${cols.weather_icon.x}" /></div>
            <div class="field"><label>Lebar Normal</label><input type="number" id="inpIconW" value="${cols.weather_icon.default_width}" /></div>
            <div class="field"><label>Lebar Hujan</label><input type="number" id="inpIconRainW" value="${cols.weather_icon.rain_width}" /></div>
          </div>
          <div class="grid-2">
            <div class="field"><label>Offset Hujan X</label><input type="number" id="inpIconRainOX" value="${cols.weather_icon.rain_offset_x}" /></div>
            <div class="field"><label>Offset Hujan Y</label><input type="number" id="inpIconRainOY" value="${cols.weather_icon.rain_offset_y}" /></div>
          </div>
        </div>
      </details>

      <details class="card">
        <summary>Kolom Suhu &amp; Kelembapan</summary>
        <div class="card-body">
          <label class="checkbox-row"><input type="checkbox" id="chkTempShow" ${cols.temperature.show ? "checked" : ""} /> <strong>Suhu</strong></label>
          <div class="grid-3">
            <div class="field"><label>X</label><input type="number" id="inpTempX" value="${cols.temperature.x}" /></div>
            <div class="field"><label>Size</label><input type="number" id="inpTempSize" value="${cols.temperature.font_size}" /></div>
            <div class="field"><label>Suffix</label><input type="text" id="inpTempSuf" value="${esc(cols.temperature.suffix)}" placeholder="misal:  °C" /></div>
          </div>
          <div class="grid-2">
            <div class="field"><label>Align</label><select id="selTempAlign">${alignOpts(cols.temperature.align)}</select></div>
            ${colorFieldHtml("Warna Suhu", "tempColor", cols.temperature.color)}
          </div>

          <hr style="border:none;border-top:1px solid var(--border);margin:10px 0;" />
          <label class="checkbox-row"><input type="checkbox" id="chkHumShow" ${cols.humidity.show ? "checked" : ""} /> <strong>Kelembapan</strong></label>
          <div class="grid-3">
            <div class="field"><label>X</label><input type="number" id="inpHumX" value="${cols.humidity.x}" /></div>
            <div class="field"><label>Size</label><input type="number" id="inpHumSize" value="${cols.humidity.font_size}" /></div>
            <div class="field"><label>Suffix</label><input type="text" id="inpHumSuf" value="${esc(cols.humidity.suffix)}" placeholder="misal:  %" /></div>
          </div>
          <div class="grid-2">
            <div class="field"><label>Align</label><select id="selHumAlign">${alignOpts(cols.humidity.align)}</select></div>
            ${colorFieldHtml("Warna Kelembapan", "humColor", cols.humidity.color)}
          </div>
        </div>
      </details>

      <details class="card">
        <summary>Kolom Angin &amp; Panah Arah</summary>
        <div class="card-body">
          <label class="checkbox-row"><input type="checkbox" id="chkWindShow" ${cols.wind_speed.show ? "checked" : ""} /> <strong>Kecepatan Angin</strong></label>
          <div class="grid-3">
            <div class="field"><label>X</label><input type="number" id="inpWindX" value="${cols.wind_speed.x}" /></div>
            <div class="field"><label>Size</label><input type="number" id="inpWindSize" value="${cols.wind_speed.font_size}" /></div>
            <div class="field"><label>Align</label><select id="selWindAlign">${alignOpts(cols.wind_speed.align)}</select></div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label>Satuan</label>
              <select id="selWindCol">
                <option value="Kecepatan Angin (knots)" ${cols.wind_speed.data_column.includes("knots") ? "selected" : ""}>Knots (Kt)</option>
                <option value="Kecepatan Angin (km/j)" ${cols.wind_speed.data_column.includes("km/j") ? "selected" : ""}>km/jam</option>
              </select>
            </div>
            ${colorFieldHtml("Warna Angin", "windColor", cols.wind_speed.color)}
          </div>
          <label class="checkbox-row"><input type="checkbox" id="chkUnitShow" ${cols.wind_speed.unit_show ? "checked" : ""} /> Tampilkan Label Satuan</label>
          <div class="grid-3">
            <div class="field"><label>Teks</label><input type="text" id="inpUnitText" value="${esc(cols.wind_speed.unit_text)}" /></div>
            <div class="field">
              <label>Mode</label>
              <select id="selUnitMode">
                <option value="fixed_x" ${cols.wind_speed.unit_mode === "fixed_x" ? "selected" : ""}>X Tetap</option>
                <option value="inline" ${cols.wind_speed.unit_mode === "inline" ? "selected" : ""}>Menempel</option>
              </select>
            </div>
            <div class="field"><label>X Satuan</label><input type="number" id="inpUnitX" value="${cols.wind_speed.unit_x}" /></div>
          </div>

          <hr style="border:none;border-top:1px solid var(--border);margin:10px 0;" />
          <label class="checkbox-row"><input type="checkbox" id="chkArrowShow" ${cols.wind_arrow.show ? "checked" : ""} /> <strong>Panah Arah Angin</strong></label>
          <label class="checkbox-row"><input type="checkbox" id="chkArrowRmBg" ${cols.wind_arrow.remove_bg ? "checked" : ""} /> Hapus Latar Biru Panah (Transparan)</label>
          <div class="grid-3">
            <div class="field"><label>Ukuran px</label><input type="number" id="inpArrowSize" value="${cols.wind_arrow.size}" /></div>
            <div class="field"><label>Offset X</label><input type="number" id="inpArrowOX" value="${cols.wind_arrow.offset_x}" /></div>
            <div class="field"><label>Offset Y</label><input type="number" id="inpArrowOY" value="${cols.wind_arrow.offset_y}" /></div>
          </div>
          <div class="row-inline">
            <div style="flex:1;">${colorFieldHtml("Tint Warna Panah (kosong = asli)", "arrowTint", cols.wind_arrow.tint_color || "", true)}</div>
            <button id="btnClearTint" class="btn btn-xs" style="margin-top:11px;" type="button">Asli</button>
          </div>
        </div>
      </details>
    `;

    // Row controls
    const syncRowCount = (n) => {
      n = Math.max(1, Math.min(16, n));
      rows.count = n;
      ["time", "weather_icon", "temperature", "humidity", "wind_speed", "wind_arrow"].forEach((k) => {
        const arr = cols[k].y_positions;
        while (arr.length < n) arr.push((arr[arr.length - 1] ?? rows.base_y) + rows.step_y);
        cols[k].y_positions = arr.slice(0, n);
      });
      while (cols.time.fixed_labels.length < n) cols.time.fixed_labels.push("");
    };

    $("#inpRowCount").addEventListener("change", (e) => {
      pushUndo();
      syncRowCount(Number(e.target.value) || 8);
      onConfigMutated(true);
    });
    $("#inpStartRow").addEventListener("input", (e) => {
      rows.start_row = Math.max(0, Number(e.target.value) || 0);
      onConfigMutated(false);
    });
    $("#inpBaseY").addEventListener("input", (e) => (rows.base_y = Number(e.target.value) || 0));
    $("#inpStepY").addEventListener("input", (e) => (rows.step_y = Number(e.target.value) || 80));
    $("#btnAutoDistribute").addEventListener("click", () => {
      pushUndo();
      const base = Number($("#inpBaseY").value) || 795;
      const step = Number($("#inpStepY").value) || 98;
      rows.base_y = base;
      rows.step_y = step;
      const ys = Array.from({ length: rows.count }, (_, i) => base + i * step);
      cols.time.y_positions = [...ys];
      cols.temperature.y_positions = [...ys];
      cols.humidity.y_positions = [...ys];
      cols.wind_speed.y_positions = [...ys];
      cols.weather_icon.y_positions = ys.map((y) => y - 18);
      cols.wind_arrow.y_positions = ys.map((y) => y + 20);
      onConfigMutated(false);
      toast(`Semua ${rows.count} baris diratakan (Y=${base}, jarak=${step}px)`, "success");
    });

    // Dates
    ["from", "to"].forEach((dk) => {
      const d = cfg.dates[dk];
      pane.querySelector(`[data-date-show="${dk}"]`).addEventListener("change", (e) => {
        pushUndo();
        d.show = e.target.checked;
        onConfigMutated(false);
      });
      pane.querySelector(`[data-date-x="${dk}"]`).addEventListener("input", (e) => {
        d.x = Number(e.target.value) || 0;
        onConfigMutated(false);
      });
      pane.querySelector(`[data-date-y="${dk}"]`).addEventListener("input", (e) => {
        d.y = Number(e.target.value) || 0;
        onConfigMutated(false);
      });
      pane.querySelector(`[data-date-row="${dk}"]`).addEventListener("input", (e) => {
        d.row = Math.max(0, Number(e.target.value) || 0);
        onConfigMutated(false);
      });
      pane.querySelector(`[data-date-fmt="${dk}"]`).addEventListener("input", (e) => {
        d.format = e.target.value;
        onConfigMutated(false);
      });
      pane.querySelectorAll(`[data-date-preset^="${dk}|"]`).forEach((btn) => {
        btn.addEventListener("click", () => {
          pushUndo();
          const fmt = btn.dataset.datePreset.split("|").slice(1).join("|");
          d.format = fmt;
          pane.querySelector(`[data-date-fmt="${dk}"]`).value = fmt;
          onConfigMutated(false);
        });
      });
      pane.querySelector(`[data-date-size="${dk}"]`).addEventListener("input", (e) => {
        d.font_size = Number(e.target.value) || 32;
        onConfigMutated(false);
      });
      pane.querySelector(`[data-date-align="${dk}"]`).addEventListener("change", (e) => {
        d.align = e.target.value;
        onConfigMutated(false);
      });
      bindColorPair(pane, `dateCol_${dk}`, () => d.color, (v) => (d.color = v));
    });

    // Time
    $("#chkTimeShow").addEventListener("change", (e) => {
      pushUndo();
      cols.time.show = e.target.checked;
      onConfigMutated(true);
    });
    $("#inpTimeX").addEventListener("input", (e) => { cols.time.x = Number(e.target.value) || 0; onConfigMutated(false); });
    $("#selTimeSrc").addEventListener("change", (e) => { cols.time.source = e.target.value; onConfigMutated(false); });
    $("#inpTimeSize").addEventListener("input", (e) => { cols.time.font_size = Number(e.target.value) || 34; onConfigMutated(false); });
    $("#selTimeAlign").addEventListener("change", (e) => { cols.time.align = e.target.value; onConfigMutated(false); });
    bindColorPair(pane, "timeColor", () => cols.time.color, (v) => (cols.time.color = v));
    $("#inpTimeLabels").addEventListener("input", (e) => {
      cols.time.fixed_labels = e.target.value.split(",").map((s) => s.trim());
      onConfigMutated(false);
    });

    // Weather icon
    $("#chkIconShow").addEventListener("change", (e) => { cols.weather_icon.show = e.target.checked; onConfigMutated(false); });
    $("#chkIconRmBg").addEventListener("change", (e) => { pushUndo(); cols.weather_icon.remove_bg = e.target.checked; onConfigMutated(false); });
    $("#inpIconX").addEventListener("input", (e) => { cols.weather_icon.x = Number(e.target.value) || 0; onConfigMutated(false); });
    $("#inpIconW").addEventListener("input", (e) => { cols.weather_icon.default_width = Number(e.target.value) || 100; onConfigMutated(false); });
    $("#inpIconRainW").addEventListener("input", (e) => { cols.weather_icon.rain_width = Number(e.target.value) || 130; onConfigMutated(false); });
    $("#inpIconRainOX").addEventListener("input", (e) => { cols.weather_icon.rain_offset_x = Number(e.target.value) || 0; onConfigMutated(false); });
    $("#inpIconRainOY").addEventListener("input", (e) => { cols.weather_icon.rain_offset_y = Number(e.target.value) || 0; onConfigMutated(false); });

    // Temp & Hum
    $("#chkTempShow").addEventListener("change", (e) => { cols.temperature.show = e.target.checked; onConfigMutated(false); });
    $("#inpTempX").addEventListener("input", (e) => { cols.temperature.x = Number(e.target.value) || 0; onConfigMutated(false); });
    $("#inpTempSize").addEventListener("input", (e) => { cols.temperature.font_size = Number(e.target.value) || 34; onConfigMutated(false); });
    $("#inpTempSuf").addEventListener("input", (e) => { cols.temperature.suffix = e.target.value; onConfigMutated(false); });
    $("#selTempAlign").addEventListener("change", (e) => { cols.temperature.align = e.target.value; onConfigMutated(false); });
    bindColorPair(pane, "tempColor", () => cols.temperature.color, (v) => (cols.temperature.color = v));

    $("#chkHumShow").addEventListener("change", (e) => { cols.humidity.show = e.target.checked; onConfigMutated(false); });
    $("#inpHumX").addEventListener("input", (e) => { cols.humidity.x = Number(e.target.value) || 0; onConfigMutated(false); });
    $("#inpHumSize").addEventListener("input", (e) => { cols.humidity.font_size = Number(e.target.value) || 34; onConfigMutated(false); });
    $("#inpHumSuf").addEventListener("input", (e) => { cols.humidity.suffix = e.target.value; onConfigMutated(false); });
    $("#selHumAlign").addEventListener("change", (e) => { cols.humidity.align = e.target.value; onConfigMutated(false); });
    bindColorPair(pane, "humColor", () => cols.humidity.color, (v) => (cols.humidity.color = v));

    // Wind
    $("#chkWindShow").addEventListener("change", (e) => { cols.wind_speed.show = e.target.checked; onConfigMutated(false); });
    $("#inpWindX").addEventListener("input", (e) => { cols.wind_speed.x = Number(e.target.value) || 0; onConfigMutated(false); });
    $("#inpWindSize").addEventListener("input", (e) => { cols.wind_speed.font_size = Number(e.target.value) || 34; onConfigMutated(false); });
    $("#selWindAlign").addEventListener("change", (e) => { cols.wind_speed.align = e.target.value; onConfigMutated(false); });
    $("#selWindCol").addEventListener("change", (e) => { cols.wind_speed.data_column = e.target.value; onConfigMutated(false); });
    bindColorPair(pane, "windColor", () => cols.wind_speed.color, (v) => (cols.wind_speed.color = v));
    $("#chkUnitShow").addEventListener("change", (e) => { cols.wind_speed.unit_show = e.target.checked; onConfigMutated(false); });
    $("#inpUnitText").addEventListener("input", (e) => { cols.wind_speed.unit_text = e.target.value; onConfigMutated(false); });
    $("#selUnitMode").addEventListener("change", (e) => { cols.wind_speed.unit_mode = e.target.value; onConfigMutated(false); });
    $("#inpUnitX").addEventListener("input", (e) => { cols.wind_speed.unit_x = Number(e.target.value) || 0; onConfigMutated(false); });

    // Arrow
    $("#chkArrowShow").addEventListener("change", (e) => { cols.wind_arrow.show = e.target.checked; onConfigMutated(false); });
    $("#chkArrowRmBg").addEventListener("change", (e) => { pushUndo(); cols.wind_arrow.remove_bg = e.target.checked; onConfigMutated(false); });
    $("#inpArrowSize").addEventListener("input", (e) => { cols.wind_arrow.size = Number(e.target.value) || 50; onConfigMutated(false); });
    $("#inpArrowOX").addEventListener("input", (e) => { cols.wind_arrow.offset_x = Number(e.target.value) || 0; onConfigMutated(false); });
    $("#inpArrowOY").addEventListener("input", (e) => { cols.wind_arrow.offset_y = Number(e.target.value) || 0; onConfigMutated(false); });
    bindColorPair(pane, "arrowTint", () => cols.wind_arrow.tint_color, (v) => (cols.wind_arrow.tint_color = v));
    $("#btnClearTint").addEventListener("click", () => {
      pushUndo();
      cols.wind_arrow.tint_color = "";
      onConfigMutated(true);
    });
  }

  // ---- TAB 3: EXTRA OVERLAY ELEMENTS ----
  function renderExtrasTab() {
    const pane = $("#tab-extras");
    const cfg = state.config;
    if (!cfg) return;
    const list = cfg.extra_elements || [];

    pane.innerHTML = `
      <div class="card">
        <div class="card-title">Tambah Elemen Bebas</div>
        <div class="grid-3">
          <button id="btnAddText" class="btn btn-xs btn-primary" type="button">+ Teks</button>
          <button id="btnAddImg" class="btn btn-xs" type="button">+ Gambar</button>
          <button id="btnAddRect" class="btn btn-xs" type="button">+ Kotak</button>
        </div>
        <div class="muted-note" style="margin-top:8px;">
          Cocok untuk menambahkan teks catatan, watermark, pengumuman khusus, atau logo tambahan di atas template manapun.
        </div>
      </div>

      <div class="card">
        <div class="card-title">Daftar Elemen (${list.length})</div>
        ${
          list.length === 0
            ? `<div class="muted-note">Belum ada elemen tambahan.</div>`
            : list
                .map(
                  (el, idx) => `
              <div class="extra-item ${state.selected && state.selected.id === `extra_${idx}` ? "selected" : ""}" data-select-extra="${idx}">
                <div>
                  <strong>${esc(el.label || el.text || el.type)}</strong>
                  <div class="muted-note">${esc(el.type)} · (${el.x}, ${el.y})</div>
                </div>
                <div class="row-inline">
                  <button class="btn btn-xs" data-toggle-extra="${idx}" type="button">${el.show ? "👁" : "🚫"}</button>
                  <button class="btn btn-xs btn-danger-text" data-del-extra="${idx}" type="button">✕</button>
                </div>
              </div>`
                )
                .join("")
        }
      </div>
    `;

    $("#btnAddText").addEventListener("click", () => {
      pushUndo();
      const idx = list.length;
      list.push({
        type: "text",
        label: `Teks #${idx + 1}`,
        show: true,
        text: "Catatan Prakiraan",
        x: Math.round(state.canvasWidth / 2),
        y: 500,
        font_size: 36,
        color: "#FDE047",
        align: "center",
        bold: true,
        stroke_width: 0,
        stroke_color: "#000000",
      });
      state.selected = { id: `extra_${idx}`, kind: "extra", extraIdx: idx };
      onConfigMutated(true);
    });

    $("#btnAddImg").addEventListener("click", () => {
      triggerUpload("overlay", ".png,.jpg,.jpeg,.webp", (res) => {
        pushUndo();
        const idx = list.length;
        list.push({
          type: "image",
          label: `Gambar #${idx + 1}`,
          show: true,
          path: res.path,
          x: 60,
          y: 60,
          width: 140,
          opacity: 1.0,
        });
        state.selected = { id: `extra_${idx}`, kind: "extra", extraIdx: idx };
        onConfigMutated(true);
      });
    });

    $("#btnAddRect").addEventListener("click", () => {
      pushUndo();
      const idx = list.length;
      list.push({
        type: "rect",
        label: `Kotak #${idx + 1}`,
        show: true,
        x: 120,
        y: 470,
        width: 840,
        height: 76,
        radius: 20,
        color: "#0F172A",
        opacity: 0.72,
      });
      state.selected = { id: `extra_${idx}`, kind: "extra", extraIdx: idx };
      onConfigMutated(true);
    });

    pane.querySelectorAll("[data-select-extra]").forEach((row) => {
      row.addEventListener("click", () => {
        const idx = Number(row.dataset.selectExtra);
        state.selected = { id: `extra_${idx}`, kind: "extra", extraIdx: idx };
        renderExtrasTab();
        renderOverlays();
        renderInspector();
      });
    });

    pane.querySelectorAll("[data-toggle-extra]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        pushUndo();
        const idx = Number(btn.dataset.toggleExtra);
        list[idx].show = !list[idx].show;
        onConfigMutated(true);
      });
    });

    pane.querySelectorAll("[data-del-extra]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        pushUndo();
        const idx = Number(btn.dataset.delExtra);
        list.splice(idx, 1);
        state.selected = null;
        onConfigMutated(true);
      });
    });
  }

  // ---- TAB 4: DATA CSV PREVIEW ----
  function renderCsvTab() {
    const pane = $("#tab-csv");
    const rows = state.csvRows.slice(0, 12);

    pane.innerHTML = `
      <div class="card">
        <div class="card-title">Data Prakiraan untuk Preview</div>
        <div class="row-inline" style="margin-bottom:8px;">
          <button id="btnRefreshBmkg" class="btn btn-primary" style="flex:1;" type="button">⟳ Ambil Data BMKG Terbaru</button>
          <button id="btnResetCsv" class="btn" type="button">Reset</button>
        </div>
        <div class="muted-note">
          Edit sementara angka/ikon di bawah untuk menguji tampilan (misalnya tes ikon <strong>hujan petir</strong> atau suhu ekstrim). Perubahan di sini tidak menimpa file CSV asli.
        </div>
      </div>

      <div class="csv-table-wrap">
        <table class="csv-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Jam</th>
              <th>°C</th>
              <th>%</th>
              <th>Kt</th>
              <th>°Ang</th>
              <th>Ikon</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r, idx) => `
              <tr>
                <td>${idx}</td>
                <td><input type="text" data-csv="${idx}|Jam" value="${esc(r["Jam"])}" style="width:52px;" /></td>
                <td><input type="text" data-csv="${idx}|Suhu (°C)" value="${esc(r["Suhu (°C)"])}" style="width:42px;" /></td>
                <td><input type="text" data-csv="${idx}|Kelembapan (%)" value="${esc(r["Kelembapan (%)"])}" style="width:42px;" /></td>
                <td><input type="text" data-csv="${idx}|Kecepatan Angin (knots)" value="${esc(r["Kecepatan Angin (knots)"])}" style="width:44px;" /></td>
                <td><input type="text" data-csv="${idx}|Arah Angin (°)" value="${esc(r["Arah Angin (°)"])}" style="width:44px;" /></td>
                <td>
                  <select data-csv="${idx}|File Ikon" style="width:125px;">
                    ${state.weatherIcons
                      .map((ic) => {
                        const base = String(r["File Ikon"] || "").replace(/\.\w+$/, ".png");
                        return `<option value="${esc(ic)}" ${ic === base ? "selected" : ""}>${esc(ic.replace(".png", ""))}</option>`;
                      })
                      .join("")}
                  </select>
                </td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    pane.querySelectorAll("[data-csv]").forEach((inp) => {
      const evName = inp.tagName === "SELECT" ? "change" : "input";
      inp.addEventListener(evName, () => {
        const [idxStr, col] = inp.dataset.csv.split("|");
        const idx = Number(idxStr);
        if (state.csvRows[idx]) {
          state.csvRows[idx][col] = inp.value;
          scheduleRender(120);
        }
      });
    });

    $("#btnResetCsv").addEventListener("click", () => {
      state.csvRows = deepClone(state.csvOriginal);
      renderCsvTab();
      renderPreview();
      toast("Data preview dikembalikan ke prakiraan_cuaca.csv");
    });

    $("#btnRefreshBmkg").addEventListener("click", async () => {
      const btn = $("#btnRefreshBmkg");
      btn.disabled = true;
      btn.textContent = "Mengambil dari BMKG...";
      try {
        const res = await apiJson("/api/refresh-bmkg", { method: "POST", body: "{}" });
        state.csvOriginal = deepClone(res.csv_rows || []);
        state.csvRows = deepClone(res.csv_rows || []);
        renderCsvTab();
        renderPreview();
        toast("Data BMKG terbaru berhasil diambil!", "success");
      } catch (err) {
        toast(err.message, "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "⟳ Ambil Data BMKG Terbaru";
      }
    });
  }

  // ---- RIGHT INSPECTOR ----
  function renderInspector() {
    const body = $("#inspectorBody");
    const cfg = state.config;
    if (!cfg) return;
    const sel = state.selected;

    if (!sel) {
      const items = [
        { id: "date_from", kind: "date", dateKey: "from", name: "Tanggal Dari", meta: `${cfg.dates.from.x}, ${cfg.dates.from.y}` },
        { id: "date_to", kind: "date", dateKey: "to", name: "Tanggal Sampai", meta: `${cfg.dates.to.x}, ${cfg.dates.to.y}` },
        { id: "col_time_0", kind: "column", colKey: "time", rowIdx: 0, name: "Kolom Waktu", meta: cfg.columns.time.show ? `X=${cfg.columns.time.x}` : "sembunyi" },
        { id: "col_weather_icon_0", kind: "column", colKey: "weather_icon", rowIdx: 0, name: "Kolom Ikon Cuaca", meta: `X=${cfg.columns.weather_icon.x}` },
        { id: "col_temperature_0", kind: "column", colKey: "temperature", rowIdx: 0, name: "Kolom Suhu", meta: `X=${cfg.columns.temperature.x}` },
        { id: "col_humidity_0", kind: "column", colKey: "humidity", rowIdx: 0, name: "Kolom Kelembapan", meta: `X=${cfg.columns.humidity.x}` },
        { id: "col_wind_speed_0", kind: "column", colKey: "wind_speed", rowIdx: 0, name: "Kolom Angin", meta: `X=${cfg.columns.wind_speed.x}` },
        { id: "col_wind_arrow_0", kind: "wind_arrow", colKey: "wind_arrow", rowIdx: 0, name: "Panah Arah Angin", meta: `Δ(${cfg.columns.wind_arrow.offset_x}, ${cfg.columns.wind_arrow.offset_y})` },
      ];
      if (cfg.mode === "custom") {
        items.unshift(
          { id: "custom_title", kind: "custom_title", name: "Judul Utama", meta: `${cfg.custom_design.header.title_x}, ${cfg.custom_design.header.title_y}` },
          { id: "custom_table", kind: "custom_table", name: "Kartu Tabel", meta: `${cfg.custom_design.table.x}, ${cfg.custom_design.table.y}` }
        );
      }

      body.innerHTML = `
        <div class="muted-note" style="margin-bottom:10px;">
          Klik elemen mana saja di preview untuk mengedit posisi &amp; gayanya, atau pilih cepat dari daftar:
        </div>
        <div class="quick-list">
          ${items
            .map(
              (it, i) => `
            <button class="quick-item" data-quick="${i}" type="button">
              <span>${esc(it.name)}</span>
              <span class="meta">${esc(it.meta)}</span>
            </button>`
            )
            .join("")}
        </div>
      `;

      body.querySelectorAll("[data-quick]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.selected = items[Number(btn.dataset.quick)];
          renderInspector();
          renderOverlays();
        });
      });
      return;
    }

    const nudgeButtonsHtml = `
      <div class="nudge-pad">
        <button class="btn btn-xs" data-nudge="-10,0" type="button">←10</button>
        <button class="btn btn-xs" data-nudge="0,-10" type="button">↑10</button>
        <button class="btn btn-xs" data-nudge="0,10" type="button">↓10</button>
        <button class="btn btn-xs" data-nudge="10,0" type="button">10→</button>
        <button class="btn btn-xs" data-nudge="-1,0" type="button">←1</button>
        <button class="btn btn-xs" data-nudge="0,-1" type="button">↑1</button>
        <button class="btn btn-xs" data-nudge="0,1" type="button">↓1</button>
        <button class="btn btn-xs" data-nudge="1,0" type="button">1→</button>
      </div>
    `;

    // Build contextual inspector body
    let contentHtml = "";
    let title = sel.label || sel.id;

    if (sel.kind === "date") {
      const d = cfg.dates[sel.dateKey];
      title = sel.dateKey === "from" ? "Tanggal Dari" : "Tanggal Sampai";
      contentHtml = `
        <div class="grid-2">
          <div class="field"><label>X</label><input type="number" id="insX" value="${d.x}" /></div>
          <div class="field"><label>Y</label><input type="number" id="insY" value="${d.y}" /></div>
        </div>
        ${nudgeButtonsHtml}
        <div class="field" style="margin-top:10px;"><label>Format</label><input type="text" id="insFmt" value="${esc(d.format)}" /></div>
        <div class="grid-2">
          <div class="field"><label>Ukuran Font</label><input type="number" id="insSize" value="${d.font_size}" /></div>
          ${colorFieldHtml("Warna", "insColor", d.color)}
        </div>
      `;
    } else if (sel.kind === "column") {
      const col = cfg.columns[sel.colKey];
      const names = {
        time: "Kolom Waktu",
        weather_icon: "Kolom Ikon Cuaca",
        temperature: "Kolom Suhu",
        humidity: "Kolom Kelembapan",
        wind_speed: "Kolom Kecepatan Angin",
      };
      title = names[sel.colKey] || sel.colKey;
      contentHtml = `
        <div class="grid-2">
          <div class="field"><label>Posisi X Kolom</label><input type="number" id="insX" value="${col.x}" /></div>
          <div class="field"><label>Y Baris #${(sel.rowIdx ?? 0) + 1}</label><input type="number" id="insY" value="${col.y_positions[sel.rowIdx ?? 0] ?? 0}" /></div>
        </div>
        ${nudgeButtonsHtml}
        <div style="margin-top:10px;">
          <div class="card-title" style="margin-bottom:6px;">Koordinat Y Per Baris</div>
          <div class="grid-2">
            ${col.y_positions
              .map(
                (yv, idx) => `
              <div class="field"><label>Baris #${idx + 1}</label><input type="number" data-row-y="${idx}" value="${yv}" /></div>`
              )
              .join("")}
          </div>
        </div>
      `;
    } else if (sel.kind === "wind_arrow") {
      const wa = cfg.columns.wind_arrow;
      title = "Panah Arah Angin";
      contentHtml = `
        <div class="grid-2">
          <div class="field"><label>Offset X dari Angin</label><input type="number" id="insOX" value="${wa.offset_x}" /></div>
          <div class="field"><label>Offset Y dari Angin</label><input type="number" id="insOY" value="${wa.offset_y}" /></div>
        </div>
        <div class="field"><label>Ukuran Panah (px)</label><input type="number" id="insSize" value="${wa.size}" /></div>
        ${nudgeButtonsHtml}
      `;
    } else if (sel.kind === "wind_unit") {
      const ws = cfg.columns.wind_speed;
      title = `Satuan Angin ("${ws.unit_text}")`;
      contentHtml = `
        <div class="grid-2">
          <div class="field"><label>Posisi X Satuan</label><input type="number" id="insUnitX" value="${ws.unit_x}" /></div>
          <div class="field"><label>Teks</label><input type="text" id="insUnitTxt" value="${esc(ws.unit_text)}" /></div>
        </div>
        ${nudgeButtonsHtml}
      `;
    } else if (sel.kind === "extra") {
      const el = cfg.extra_elements[sel.extraIdx];
      if (!el) {
        state.selected = null;
        return renderInspector();
      }
      title = el.label || `Elemen #${sel.extraIdx + 1}`;
      contentHtml = `
        <div class="field"><label>Nama Layer</label><input type="text" id="insExLabel" value="${esc(el.label || "")}" /></div>
        <div class="grid-2">
          <div class="field"><label>X</label><input type="number" id="insX" value="${el.x}" /></div>
          <div class="field"><label>Y</label><input type="number" id="insY" value="${el.y}" /></div>
        </div>
        ${nudgeButtonsHtml}
        <div style="margin-top:10px;">
          ${
            el.type === "text"
              ? `
            <div class="field"><label>Isi Teks</label><input type="text" id="insExText" value="${esc(el.text || "")}" /></div>
            <div class="grid-2">
              <div class="field"><label>Ukuran Font</label><input type="number" id="insExSize" value="${el.font_size || 32}" /></div>
              <div class="field">
                <label>Align</label>
                <select id="insExAlign">
                  <option value="left" ${el.align === "left" ? "selected" : ""}>left</option>
                  <option value="center" ${el.align === "center" ? "selected" : ""}>center</option>
                  <option value="right" ${el.align === "right" ? "selected" : ""}>right</option>
                </select>
              </div>
            </div>
            ${colorFieldHtml("Warna Teks", "insExCol", el.color || "#FFFFFF")}
            <label class="checkbox-row"><input type="checkbox" id="insExBold" ${el.bold ? "checked" : ""} /> Tebal (Bold)</label>
            <div class="grid-2">
              <div class="field"><label>Outline px</label><input type="number" id="insExStroke" value="${el.stroke_width || 0}" min="0" max="10" /></div>
              ${colorFieldHtml("Warna Outline", "insExStrokeCol", el.stroke_color || "#000000")}
            </div>
          `
              : el.type === "image"
              ? `
            <div class="field"><label>File Gambar</label><select id="insExImg">${assetOptionsHtml(el.path)}</select></div>
            <div class="grid-2">
              <div class="field"><label>Lebar (px)</label><input type="number" id="insExW" value="${el.width || 120}" /></div>
              <div class="field"><label>Opacity</label><input type="range" id="insExOp" min="0.1" max="1" step="0.05" value="${el.opacity ?? 1}" /></div>
            </div>
          `
              : `
            <div class="grid-3">
              <div class="field"><label>Lebar</label><input type="number" id="insExW" value="${el.width || 300}" /></div>
              <div class="field"><label>Tinggi</label><input type="number" id="insExH" value="${el.height || 80}" /></div>
              <div class="field"><label>Radius</label><input type="number" id="insExRad" value="${el.radius || 16}" /></div>
            </div>
            <div class="grid-2">
              ${colorFieldHtml("Warna", "insExCol", el.color || "#000000")}
              <div class="field"><label>Opacity</label><input type="range" id="insExOp" min="0.05" max="1" step="0.05" value="${el.opacity ?? 0.6}" /></div>
            </div>
          `
          }
        </div>
        <button id="btnInsDelExtra" class="btn btn-danger-text btn-full" style="margin-top:8px;" type="button">Hapus Elemen Ini</button>
      `;
    } else {
      // Custom design element selected
      contentHtml = `
        <div class="muted-note" style="margin-bottom:8px;">Geser langsung di kanvas atau gunakan tombol nudge di bawah. Detail lengkap ada di tab <strong>Desain</strong>.</div>
        ${nudgeButtonsHtml}
      `;
    }

    body.innerHTML = `
      <div class="card">
        <div class="card-title">
          <span>${esc(title)}</span>
          <button id="btnDeselect" class="btn btn-xs" type="button">✕</button>
        </div>
        ${contentHtml}
      </div>
    `;

    $("#btnDeselect").addEventListener("click", () => {
      state.selected = null;
      renderInspector();
      renderOverlays();
    });

    body.querySelectorAll("[data-nudge]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [dx, dy] = btn.dataset.nudge.split(",").map(Number);
        pushUndo();
        applyElementDelta(sel, dx, dy);
        onConfigMutated(true);
      });
    });

    if (sel.kind === "date") {
      const d = cfg.dates[sel.dateKey];
      $("#insX").addEventListener("input", (e) => { d.x = Number(e.target.value) || 0; onConfigMutated(false); });
      $("#insY").addEventListener("input", (e) => { d.y = Number(e.target.value) || 0; onConfigMutated(false); });
      $("#insFmt").addEventListener("input", (e) => { d.format = e.target.value; onConfigMutated(false); });
      $("#insSize").addEventListener("input", (e) => { d.font_size = Number(e.target.value) || 32; onConfigMutated(false); });
      bindColorPair(body, "insColor", () => d.color, (v) => (d.color = v));
    } else if (sel.kind === "column") {
      const col = cfg.columns[sel.colKey];
      $("#insX").addEventListener("input", (e) => { col.x = Number(e.target.value) || 0; onConfigMutated(false); });
      $("#insY").addEventListener("input", (e) => {
        const rIdx = sel.rowIdx ?? 0;
        const next = Number(e.target.value) || 0;
        if (state.dragMode === "column") {
          const delta = next - (col.y_positions[rIdx] ?? 0);
          col.y_positions = col.y_positions.map((y) => y + delta);
        } else {
          col.y_positions[rIdx] = next;
        }
        onConfigMutated(false);
      });
      body.querySelectorAll("[data-row-y]").forEach((inp) => {
        inp.addEventListener("input", () => {
          col.y_positions[Number(inp.dataset.rowY)] = Number(inp.value) || 0;
          onConfigMutated(false);
        });
      });
    } else if (sel.kind === "wind_arrow") {
      const wa = cfg.columns.wind_arrow;
      $("#insOX").addEventListener("input", (e) => { wa.offset_x = Number(e.target.value) || 0; onConfigMutated(false); });
      $("#insOY").addEventListener("input", (e) => { wa.offset_y = Number(e.target.value) || 0; onConfigMutated(false); });
      $("#insSize").addEventListener("input", (e) => { wa.size = Number(e.target.value) || 50; onConfigMutated(false); });
    } else if (sel.kind === "wind_unit") {
      const ws = cfg.columns.wind_speed;
      $("#insUnitX").addEventListener("input", (e) => { ws.unit_x = Number(e.target.value) || 0; onConfigMutated(false); });
      $("#insUnitTxt").addEventListener("input", (e) => { ws.unit_text = e.target.value; onConfigMutated(false); });
    } else if (sel.kind === "extra") {
      const el = cfg.extra_elements[sel.extraIdx];
      $("#insExLabel").addEventListener("input", (e) => { el.label = e.target.value; updateDirtyBadge(); renderExtrasTab(); });
      $("#insX").addEventListener("input", (e) => { el.x = Number(e.target.value) || 0; onConfigMutated(false); });
      $("#insY").addEventListener("input", (e) => { el.y = Number(e.target.value) || 0; onConfigMutated(false); });
      if (el.type === "text") {
        $("#insExText").addEventListener("input", (e) => { el.text = e.target.value; onConfigMutated(false); });
        $("#insExSize").addEventListener("input", (e) => { el.font_size = Number(e.target.value) || 32; onConfigMutated(false); });
        $("#insExAlign").addEventListener("change", (e) => { el.align = e.target.value; onConfigMutated(false); });
        bindColorPair(body, "insExCol", () => el.color, (v) => (el.color = v));
        $("#insExBold").addEventListener("change", (e) => { el.bold = e.target.checked; onConfigMutated(false); });
        $("#insExStroke").addEventListener("input", (e) => { el.stroke_width = Number(e.target.value) || 0; onConfigMutated(false); });
        bindColorPair(body, "insExStrokeCol", () => el.stroke_color, (v) => (el.stroke_color = v));
      } else if (el.type === "image") {
        $("#insExImg").addEventListener("change", (e) => { el.path = e.target.value; onConfigMutated(false); });
        $("#insExW").addEventListener("input", (e) => { el.width = Number(e.target.value) || 100; onConfigMutated(false); });
        $("#insExOp").addEventListener("input", (e) => { el.opacity = Number(e.target.value) || 1; onConfigMutated(false); });
      } else {
        $("#insExW").addEventListener("input", (e) => { el.width = Number(e.target.value) || 200; onConfigMutated(false); });
        $("#insExH").addEventListener("input", (e) => { el.height = Number(e.target.value) || 60; onConfigMutated(false); });
        $("#insExRad").addEventListener("input", (e) => { el.radius = Number(e.target.value) || 0; onConfigMutated(false); });
        bindColorPair(body, "insExCol", () => el.color, (v) => (el.color = v));
        $("#insExOp").addEventListener("input", (e) => { el.opacity = Number(e.target.value) || 0.5; onConfigMutated(false); });
      }
      $("#btnInsDelExtra").addEventListener("click", () => {
        pushUndo();
        cfg.extra_elements.splice(sel.extraIdx, 1);
        state.selected = null;
        onConfigMutated(true);
      });
    }
  }

  // ---- SYNC UI ----
  function renderPresetDropdown() {
    const sel = $("#presetSelect");
    const activeId = state.config ? state.config.preset_id : "";
    sel.innerHTML = state.presets
      .map(
        (p) =>
          `<option value="${esc(p.preset_id)}" ${p.preset_id === activeId ? "selected" : ""}>${esc(p.name)} (${p.mode === "custom" ? "Custom" : "Gambar"})</option>`
      )
      .join("");
  }

  function renderModeButtons() {
    if (!state.config) return;
    $("#btnModeImage").classList.toggle("active", state.config.mode !== "custom");
    $("#btnModeCustom").classList.toggle("active", state.config.mode === "custom");
  }

  function renderActiveTab() {
    if (state.activeTab === "design") renderDesignTab();
    else if (state.activeTab === "data") renderDataTab();
    else if (state.activeTab === "extras") renderExtrasTab();
    else if (state.activeTab === "csv") renderCsvTab();
  }

  function syncAllUI() {
    renderModeButtons();
    renderPresetDropdown();
    renderActiveTab();
    renderInspector();
    renderOverlays();
    updateDirtyBadge();
  }

  function setMode(mode) {
    if (!state.config || state.config.mode === mode) return;
    pushUndo();
    state.config.mode = mode;
    if (mode === "custom") {
      // Helpful defaults when switching from 3.png image mode to custom canvas mode
      if (!state.config.columns.time.show) state.config.columns.time.show = true;
      if (!state.config.columns.temperature.suffix) state.config.columns.temperature.suffix = " °C";
      if (!state.config.columns.humidity.suffix) state.config.columns.humidity.suffix = " %";
      state.config.columns.weather_icon.remove_bg = true;
      state.config.columns.wind_arrow.remove_bg = true;
    }
    state.selected = null;
    syncAllUI();
    renderPreview();
  }

  // ---- TOPBAR & GLOBAL EVENTS ----
  function bindGlobalEvents() {
    $("#btnModeImage").addEventListener("click", () => setMode("image"));
    $("#btnModeCustom").addEventListener("click", () => setMode("custom"));

    $$(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        $$(".tab-btn").forEach((b) => b.classList.remove("active"));
        $$(".tab-pane").forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        state.activeTab = btn.dataset.tab;
        $(`#tab-${state.activeTab}`).classList.add("active");
        renderActiveTab();
      });
    });

    $("#presetSelect").addEventListener("change", (e) => {
      const found = state.presets.find((p) => p.preset_id === e.target.value);
      if (!found) return;
      pushUndo();
      state.config = deepClone(found);
      state.selected = null;
      syncAllUI();
      renderPreview();
      toast(`Preset dimuat: ${found.name}`);
    });

    $("#btnSavePresetAs").addEventListener("click", async () => {
      const name = prompt("Nama preset baru:", `${state.config.name} Copy`);
      if (!name || !name.trim()) return;
      try {
        const res = await apiJson("/api/presets/save", {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            config: state.config,
            activate: true,
          }),
        });
        state.config = res.preset;
        state.presets = res.presets;
        state.savedSnapshot = JSON.stringify(state.config);
        syncAllUI();
        toast(`Preset "${res.preset.name}" disimpan & diaktifkan!`, "success");
      } catch (err) {
        toast(err.message, "error");
      }
    });

    $("#btnDeletePreset").addEventListener("click", async () => {
      const id = $("#presetSelect").value;
      if (!id || id === "default_3png") {
        toast("Preset Default 3.png tidak dapat dihapus.", "error");
        return;
      }
      if (!confirm(`Hapus preset "${id}"?`)) return;
      try {
        const res = await apiJson("/api/presets/delete", {
          method: "POST",
          body: JSON.stringify({ preset_id: id }),
        });
        state.presets = res.presets;
        if (state.presets.length) {
          state.config = deepClone(state.presets[0]);
        }
        syncAllUI();
        renderPreview();
        toast("Preset dihapus.", "success");
      } catch (err) {
        toast(err.message, "error");
      }
    });

    $("#btnUndo").addEventListener("click", doUndo);
    $("#btnRedo").addEventListener("click", doRedo);

    $("#btnSave").addEventListener("click", async () => {
      try {
        const res = await apiJson("/api/save", {
          method: "POST",
          body: JSON.stringify({ config: state.config, update_preset: true }),
        });
        state.config = res.config;
        state.presets = res.presets;
        state.savedSnapshot = JSON.stringify(state.config);
        syncAllUI();
        toast(res.message || "Konfigurasi disimpan!", "success");
      } catch (err) {
        toast(err.message, "error");
      }
    });

    $("#btnGenerate").addEventListener("click", async () => {
      const btn = $("#btnGenerate");
      btn.disabled = true;
      btn.textContent = "Membuat PNG...";
      try {
        const res = await apiJson("/api/generate", {
          method: "POST",
          body: JSON.stringify({
            config: state.config,
            save_config: true,
          }),
        });
        state.config = res.config;
        state.presets = res.presets;
        state.savedSnapshot = JSON.stringify(state.config);
        syncAllUI();
        toast(res.message, "success");
      } catch (err) {
        toast(err.message, "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Generate Prakiraan.png";
      }
    });

    // Stage tools
    $("#btnZoomFit").addEventListener("click", () => {
      state.zoomMode = "fit";
      updateStageSize();
      renderOverlays();
    });
    $("#btnZoomIn").addEventListener("click", () => {
      const next = Math.min(1.5, Math.round((state.scale + 0.1) * 100) / 100);
      state.zoomMode = next;
      updateStageSize();
      renderOverlays();
    });
    $("#btnZoomOut").addEventListener("click", () => {
      const next = Math.max(0.2, Math.round((state.scale - 0.1) * 100) / 100);
      state.zoomMode = next;
      updateStageSize();
      renderOverlays();
    });

    $("#btnDragCol").addEventListener("click", () => {
      state.dragMode = "column";
      $("#btnDragCol").classList.add("active");
      $("#btnDragRow").classList.remove("active");
      renderOverlays();
    });
    $("#btnDragRow").addEventListener("click", () => {
      state.dragMode = "row";
      $("#btnDragRow").classList.add("active");
      $("#btnDragCol").classList.remove("active");
      renderOverlays();
    });

    $("#chkOverlay").addEventListener("change", (e) => {
      state.showOverlay = e.target.checked;
      renderOverlays();
    });
    $("#chkGrid").addEventListener("change", (e) => {
      state.showGrid = e.target.checked;
      updateStageSize();
    });
    $("#chkSnap").addEventListener("change", (e) => {
      state.snap5 = e.target.checked;
    });

    $("#stageViewport").addEventListener("mousedown", (e) => {
      if (e.target === $("#stageViewport") || e.target === $("#canvasStage") || e.target === $("#overlayLayer")) {
        state.selected = null;
        renderInspector();
        renderOverlays();
      }
    });

    window.addEventListener("resize", () => {
      if (state.zoomMode === "fit") {
        updateStageSize();
        renderOverlays();
      }
    });

    // Keyboard shortcuts (Arrow nudge, Ctrl+Z, Ctrl+Y, Ctrl+S)
    window.addEventListener("keydown", (e) => {
      const tag = (document.activeElement && document.activeElement.tagName) || "";
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(tag);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        $("#btnSave").click();
        return;
      }
      if (typing) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        doUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        doRedo();
        return;
      }
      if (state.selected && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        pushUndo();
        applyElementDelta(state.selected, dx, dy);
        onConfigMutated(true);
      }
    });
  }

  // ---- BOOTSTRAP ----
  async function init() {
    bindGlobalEvents();
    try {
      const data = await apiJson("/api/state");
      state.config = data.config;
      state.savedSnapshot = JSON.stringify(state.config);
      state.presets = data.presets || [];
      state.builtinThemes = data.builtin_themes || [];
      state.assets = data.assets || [];
      state.fonts = data.fonts || [];
      state.weatherIcons = data.weather_icons || [];
      state.csvColumns = data.csv_columns || [];
      state.csvOriginal = deepClone(data.csv_rows || []);
      state.csvRows = deepClone(data.csv_rows || []);
      state.canvasWidth = data.canvas_size.width;
      state.canvasHeight = data.canvas_size.height;

      updateUndoButtons();
      syncAllUI();
      await renderPreview();
    } catch (err) {
      setStatus("Gagal terhubung", false);
      toast(`Gagal memuat studio: ${err.message}`, "error");
    }
  }

  init();
})();
