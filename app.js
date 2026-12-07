(() => {
  "use strict";

  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const $ = (id) => document.getElementById(id);

  // ---------------------------------------------------------------------------
  // Involute / Helical / Bevel generators
  // ---------------------------------------------------------------------------
  function generateInvoluteProfile(opts) {
    const {
      module: m = 2,
      teeth: z = 24,
      pressureAngle = 20,
      clearance = 0.25,
      backlash = 0.05,
      profileShift = 0,
      resolution = 20,
      internal = false,
    } = opts;

    const alpha = pressureAngle * DEG;
    const x = profileShift;
    const pitchRadius = (m * z) / 2;
    const baseRadius = pitchRadius * Math.cos(alpha);
    const addendum = m * (1 + x);
    const dedendum = m * (1.25 + clearance);

    let outerRadius = pitchRadius + addendum;
    let rootRadius = pitchRadius - dedendum;
    if (internal) {
      outerRadius = pitchRadius + dedendum;
      rootRadius = pitchRadius - addendum;
    }
    if (!internal && rootRadius < baseRadius * 0.55) rootRadius = baseRadius * 0.55;

    const circularPitch = Math.PI * m;
    const toothThickness = circularPitch / 2 - backlash * m + 2 * x * m * Math.tan(alpha);
    const halfToothAngle = toothThickness / (2 * pitchRadius);

    const maxPhi = Math.sqrt(Math.max(0, (outerRadius / baseRadius) ** 2 - 1));
    const minPhi = rootRadius > baseRadius ? Math.sqrt((rootRadius / baseRadius) ** 2 - 1) : 0;

    const side = [];
    const steps = Math.max(6, resolution);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const phi = minPhi + t * (maxPhi - minPhi);
      const r = baseRadius * Math.sqrt(1 + phi * phi);
      const theta = phi - Math.atan(phi);
      const ang = theta - halfToothAngle;
      side.push({ x: r * Math.cos(ang), y: r * Math.sin(ang) });
    }

    const tooth = [];
    const startAng = -Math.PI / z;
    tooth.push({ x: rootRadius * Math.cos(startAng), y: rootRadius * Math.sin(startAng) });

    // simple root blend
    const blendN = Math.max(3, Math.floor(resolution / 4));
    for (let i = 1; i <= blendN; i++) {
      const t = i / blendN;
      const ang = startAng + t * (Math.atan2(side[0].y, side[0].x) - startAng);
      const r = rootRadius + (Math.hypot(side[0].x, side[0].y) - rootRadius) * t * 0.3;
      tooth.push({ x: r * Math.cos(ang), y: r * Math.sin(ang) });
    }

    for (const p of side) tooth.push(p);

    // tip
    const tipN = Math.max(2, Math.floor(resolution / 5));
    const last = side[side.length - 1];
    const a0 = Math.atan2(last.y, last.x);
    for (let i = 1; i <= tipN; i++) {
      const t = i / tipN;
      const aa = a0 + t * (-a0 - a0);
      tooth.push({ x: outerRadius * Math.cos(aa), y: outerRadius * Math.sin(aa) });
    }

    for (let i = side.length - 1; i >= 0; i--) {
      tooth.push({ x: side[i].x, y: -side[i].y });
    }

    for (let i = blendN; i >= 1; i--) {
      const t = i / blendN;
      const ang = -startAng - t * (Math.atan2(side[0].y, side[0].x) + startAng);
      const r = rootRadius + (Math.hypot(side[0].x, side[0].y) - rootRadius) * t * 0.3;
      tooth.push({ x: r * Math.cos(ang), y: r * Math.sin(ang) });
    }
    tooth.push({ x: rootRadius * Math.cos(-startAng), y: rootRadius * Math.sin(-startAng) });

    // full gear
    const points = [];
    const toothAngle = (2 * Math.PI) / z;
    for (let k = 0; k < z; k++) {
      const rot = k * toothAngle;
      const c = Math.cos(rot), s = Math.sin(rot);
      for (const p of tooth) {
        points.push({ x: p.x * c - p.y * s, y: p.x * s + p.y * c });
      }
    }

    return {
      points,
      pitchRadius,
      outerRadius,
      rootRadius,
      baseRadius,
      circularPitch,
      toothThickness,
      module: m,
      teeth: z,
      pressureAngle,
      internal,
    };
  }

  function generateRackProfile(opts) {
    const { module: m = 2, teeth = 12, pressureAngle = 20, clearance = 0.25, backlash = 0.05 } = opts;
    const alpha = pressureAngle * DEG;
    const pitch = Math.PI * m;
    const addendum = m;
    const dedendum = m * (1.25 + clearance);
    const halfThick = (pitch / 2 - backlash * m) / 2;
    const points = [];
    const tipY = addendum, rootY = -dedendum;
    for (let i = 0; i < teeth; i++) {
      const cx = i * pitch;
      points.push({ x: cx - halfThick - tipY * Math.tan(alpha), y: tipY });
      points.push({ x: cx - halfThick + rootY * Math.tan(alpha), y: rootY });
      points.push({ x: cx + halfThick - rootY * Math.tan(alpha), y: rootY });
      points.push({ x: cx + halfThick + tipY * Math.tan(alpha), y: tipY });
    }
    const total = teeth * pitch;
    points.push({ x: total + m, y: tipY });
    points.push({ x: total + m, y: rootY - m * 1.5 });
    points.push({ x: -m, y: rootY - m * 1.5 });
    points.push({ x: -m, y: tipY });
    return {
      points,
      isRack: true,
      pitchRadius: 0,
      outerRadius: tipY,
      rootRadius: rootY,
      baseRadius: 0,
      circularPitch: pitch,
      toothThickness: halfThick * 2,
      module: m,
      teeth,
      pressureAngle,
    };
  }

  // Build 3D mesh (triangles) from 2D profile + extrusion / helix / bevel
  function buildMesh(gear) {
    const pts = gear.profile.points;
    if (!pts || pts.length < 3) return { vertices: [], triangles: [] };

    const n = pts.length;
    // downsample for performance
    const maxPts = 320;
    const step = Math.max(1, Math.floor(n / maxPts));
    const ring = [];
    for (let i = 0; i < n; i += step) ring.push(pts[i]);
    if (ring.length > 2 && (ring[0].x !== pts[0].x || ring[0].y !== pts[0].y)) {
      // keep closed-ish
    }
    const rn = ring.length;
    const vertices = [];
    const triangles = [];

    const fw = gear.faceWidth;
    const helix = (gear.type === "helical" ? gear.helixAngle : 0) * DEG;
    const isBevel = gear.type === "bevel";
    const cone = (isBevel ? gear.coneAngle : 0) * DEG;
    const bevelW = isBevel ? gear.bevelWidth : fw;

    // Two rings: bottom (z=-half) and top (z=+half), with optional twist / scale
    const half = (isBevel ? bevelW : fw) / 2;
    const layers = isBevel || gear.type === "helical" ? 6 : 2;

    for (let li = 0; li < layers; li++) {
      const t = li / (layers - 1);
      const z = -half + t * (half * 2);
      let scale = 1;
      let twist = 0;
      if (isBevel) {
        // linear taper toward apex
        const pitchR = gear.profile.pitchRadius;
        const apexDist = pitchR / Math.sin(cone || 0.01);
        scale = Math.max(0.15, (apexDist - z) / apexDist);
        twist = 0;
      } else if (gear.type === "helical") {
        twist = (z / (fw || 1)) * Math.tan(helix);
      }

      for (let i = 0; i < rn; i++) {
        const p = ring[i];
        const ang = Math.atan2(p.y, p.x) + twist;
        const r = Math.hypot(p.x, p.y) * scale;
        vertices.push({
          x: r * Math.cos(ang),
          y: r * Math.sin(ang),
          z,
        });
      }
    }

    // side walls between layers
    for (let li = 0; li < layers - 1; li++) {
      const base = li * rn;
      const next = (li + 1) * rn;
      for (let i = 0; i < rn; i++) {
        const j = (i + 1) % rn;
        // two triangles
        triangles.push([base + i, base + j, next + i]);
        triangles.push([base + j, next + j, next + i]);
      }
    }

    // caps (front & back) — fan from centroid
    function addCap(layerIdx, flip) {
      const base = layerIdx * rn;
      let cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < rn; i++) {
        const v = vertices[base + i];
        cx += v.x; cy += v.y; cz += v.z;
      }
      cx /= rn; cy /= rn; cz /= rn;
      const centerIdx = vertices.length;
      vertices.push({ x: cx, y: cy, z: cz });
      for (let i = 0; i < rn; i++) {
        const j = (i + 1) % rn;
        if (flip) triangles.push([centerIdx, base + j, base + i]);
        else triangles.push([centerIdx, base + i, base + j]);
      }
    }
    addCap(0, true);
    addCap(layers - 1, false);

    // optional bore
    if (gear.bore > 0.5 && !gear.profile.isRack) {
      // simple: we leave a cylindrical hole by not filling center solidly;
      // for STL quality we add an inner cylinder surface
      const br = gear.bore / 2;
      const segs = 24;
      const b0 = vertices.length;
      for (let li = 0; li < 2; li++) {
        const z = li === 0 ? -half : half;
        for (let i = 0; i < segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          vertices.push({ x: br * Math.cos(a), y: br * Math.sin(a), z });
        }
      }
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        triangles.push([b0 + i, b0 + segs + i, b0 + j]);
        triangles.push([b0 + j, b0 + segs + i, b0 + segs + j]);
      }
    }

    return { vertices, triangles };
  }

  // ---------------------------------------------------------------------------
  // Gear instance
  // ---------------------------------------------------------------------------
  let nextId = 1;
  const COLORS = ["#fbbf24", "#38bdf8", "#22c55e", "#f472b6", "#a78bfa", "#fb923c", "#2dd4bf", "#e879f9"];

  function createGear(type = "external") {
    const id = nextId++;
    const color = COLORS[(id - 1) % COLORS.length];
    return {
      id,
      name: `${type.charAt(0).toUpperCase() + type.slice(1)} ${id}`,
      type,
      color,
      module: 2,
      teeth: type === "rack" ? 12 : 24,
      pressure: 20,
      faceWidth: 12,
      helixAngle: 15,
      coneAngle: 45,
      bevelWidth: 10,
      clearance: 0.25,
      backlash: 0.05,
      profileShift: 0,
      resolution: 18,
      bore: 6,
      posX: 0,
      posY: 0,
      rotation: 0,
      profile: null,
      mesh: null,
    };
  }

  function rebuildGear(g) {
    const common = {
      module: g.module,
      teeth: g.teeth,
      pressureAngle: g.pressure,
      clearance: g.clearance,
      backlash: g.backlash,
      profileShift: g.profileShift,
      resolution: g.resolution,
    };
    if (g.type === "rack") {
      g.profile = generateRackProfile(common);
    } else if (g.type === "internal") {
      g.profile = generateInvoluteProfile({ ...common, internal: true });
    } else {
      // external, helical, bevel all share the same transverse involute profile
      g.profile = generateInvoluteProfile({ ...common, internal: false });
    }
    g.mesh = buildMesh(g);
  }

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  const state = {
    gears: [],
    selectedId: null,
    showPitch: true,
    showLabels: true,
    wireframe: false,
  };

  // View
  let view2d = { scale: 3.5, ox: 0, oy: 0, dragging: false, lastX: 0, lastY: 0 };
  let view3d = { rotY: 0.7, rotX: 0.45, zoom: 1.1, panX: 0, panY: 0, dragging: false, panning: false, lastX: 0, lastY: 0 };

  const canvas2d = $("canvas2d");
  const canvas3d = $("canvas3d");
  const ctx2d = canvas2d.getContext("2d");
  const ctx3d = canvas3d.getContext("2d");

  // ---------------------------------------------------------------------------
  // UI helpers
  // ---------------------------------------------------------------------------
  function selected() {
    return state.gears.find((g) => g.id === state.selectedId) || null;
  }

  function refreshList() {
    const ul = $("gearList");
    ul.innerHTML = "";
    $("gearCount").textContent = state.gears.length;
    state.gears.forEach((g) => {
      const li = document.createElement("li");
      li.className = "gear-item" + (g.id === state.selectedId ? " selected" : "");
      li.innerHTML = `
        <span class="gear-swatch" style="background:${g.color}"></span>
        <div class="gear-meta">
          <div class="gear-name">${g.name}</div>
          <div class="gear-sub">${g.type} · M${g.module} · Z${g.teeth}</div>
        </div>`;
      li.addEventListener("click", () => selectGear(g.id));
      ul.appendChild(li);
    });
  }

  function selectGear(id) {
    state.selectedId = id;
    refreshList();
    syncInspector();
    updateStats();
    draw2d();
    draw3d();
  }

  function syncInspector() {
    const g = selected();
    const empty = $("emptyState");
    const content = $("inspectorContent");
    if (!g) {
      empty.style.display = "block";
      content.style.display = "none";
      return;
    }
    empty.style.display = "none";
    content.style.display = "block";

    $("gearName").value = g.name;
    $("gearType").value = g.type;
    $("gearColor").value = g.color;

    const set = (id, val, fmt) => {
      const el = $(id);
      if (!el) return;
      el.value = val;
      const v = $("val_" + id);
      if (v) v.textContent = fmt ? fmt(val) : val;
    };
    set("module", g.module, (v) => Number(v).toFixed(2));
    set("teeth", g.teeth, String);
    set("pressure", g.pressure, (v) => v + "°");
    set("faceWidth", g.faceWidth, (v) => v + " mm");
    set("helixAngle", g.helixAngle, (v) => v + "°");
    set("coneAngle", g.coneAngle, (v) => v + "°");
    set("bevelWidth", g.bevelWidth, (v) => v + " mm");
    set("clearance", g.clearance, (v) => Number(v).toFixed(2));
    set("backlash", g.backlash, (v) => Number(v).toFixed(3));
    set("profileShift", g.profileShift, (v) => Number(v).toFixed(2));
    set("resolution", g.resolution, String);
    set("bore", g.bore, (v) => v + " mm");
    set("posX", g.posX, String);
    set("posY", g.posY, String);
    set("rotation", g.rotation, (v) => v + "°");

    $("groupHelical").style.display = g.type === "helical" ? "flex" : "none";
    $("groupBevel").style.display = g.type === "bevel" ? "flex" : "none";
  }

  function updateStats() {
    const g = selected();
    if (!g || !g.profile) {
      ["statType","statPd","statOd","statRd","statBd","statCp","statSpecial","statPts"].forEach((id) => {
        $(id).textContent = "—";
      });
      return;
    }
    const p = g.profile;
    const fmt = (v) => (typeof v === "number" ? v.toFixed(2) + " mm" : "—");
    $("statType").textContent = g.type;
    $("statPd").textContent = fmt(p.pitchRadius * 2);
    $("statOd").textContent = fmt(p.outerRadius * 2);
    $("statRd").textContent = fmt(p.rootRadius * 2);
    $("statBd").textContent = fmt(p.baseRadius * 2);
    $("statCp").textContent = fmt(p.circularPitch);
    if (g.type === "helical") $("statSpecial").textContent = g.helixAngle + "° helix";
    else if (g.type === "bevel") $("statSpecial").textContent = g.coneAngle + "° cone";
    else $("statSpecial").textContent = "—";
    $("statPts").textContent = g.mesh ? g.mesh.vertices.length : (p.points ? p.points.length : "—");
  }

  function addGear(type) {
    const g = createGear(type || $("newGearType").value);
    // auto-offset so new gears don't stack
    g.posX = (state.gears.length % 4) * 50;
    g.posY = Math.floor(state.gears.length / 4) * 50;
    rebuildGear(g);
    state.gears.push(g);
    selectGear(g.id);
    refreshList();
    draw2d();
    draw3d();
  }

  function deleteSelected() {
    if (!state.selectedId) return;
    state.gears = state.gears.filter((g) => g.id !== state.selectedId);
    state.selectedId = state.gears.length ? state.gears[state.gears.length - 1].id : null;
    refreshList();
    syncInspector();
    updateStats();
    draw2d();
    draw3d();
  }

  function duplicateSelected() {
    const g = selected();
    if (!g) return;
    const copy = { ...g, id: nextId++, name: g.name + " copy", posX: g.posX + 20, posY: g.posY + 15 };
    rebuildGear(copy);
    state.gears.push(copy);
    selectGear(copy.id);
    refreshList();
  }

  // ---------------------------------------------------------------------------
  // Drawing
  // ---------------------------------------------------------------------------
  function resizeCanvases() {
    const dpr = window.devicePixelRatio || 1;
    for (const c of [canvas2d, canvas3d]) {
      const rect = c.parentElement.getBoundingClientRect();
      c.width = Math.max(1, rect.width * dpr);
      c.height = Math.max(1, rect.height * dpr);
      c.style.width = rect.width + "px";
      c.style.height = rect.height + "px";
    }
    draw2d();
    draw3d();
  }

  function draw2d() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas2d.width, h = canvas2d.height;
    ctx2d.setTransform(1, 0, 0, 1, 0, 0);
    ctx2d.clearRect(0, 0, w, h);
    ctx2d.fillStyle = "#0b0f15";
    ctx2d.fillRect(0, 0, w, h);

    const cx = w / 2 + view2d.ox * dpr;
    const cy = h / 2 + view2d.oy * dpr;
    const s = view2d.scale * dpr;

    ctx2d.save();
    ctx2d.translate(cx, cy);
    ctx2d.scale(s, -s);

    state.gears.forEach((g) => {
      if (!g.profile) return;
      const pts = g.profile.points;
      if (!pts || pts.length < 2) return;

      ctx2d.save();
      ctx2d.translate(g.posX, g.posY);
      ctx2d.rotate(g.rotation * DEG);

      // pitch circle
      if (state.showPitch && !g.profile.isRack && g.profile.pitchRadius > 0) {
        ctx2d.beginPath();
        ctx2d.arc(0, 0, g.profile.pitchRadius, 0, Math.PI * 2);
        ctx2d.strokeStyle = g.id === state.selectedId ? "rgba(56,189,248,0.7)" : "rgba(56,189,248,0.25)";
        ctx2d.lineWidth = 1 / s;
        ctx2d.setLineDash([4 / s, 3 / s]);
        ctx2d.stroke();
        ctx2d.setLineDash([]);
      }

      ctx2d.beginPath();
      ctx2d.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx2d.lineTo(pts[i].x, pts[i].y);
      ctx2d.closePath();

      const alpha = g.id === state.selectedId ? 0.22 : 0.1;
      ctx2d.fillStyle = hexToRgba(g.color, alpha);
      ctx2d.fill();
      ctx2d.strokeStyle = g.color;
      ctx2d.lineWidth = (g.id === state.selectedId ? 1.8 : 1.2) / s;
      ctx2d.lineJoin = "round";
      ctx2d.stroke();

      if (g.bore > 0.5 && !g.profile.isRack) {
        ctx2d.beginPath();
        ctx2d.arc(0, 0, g.bore / 2, 0, Math.PI * 2);
        ctx2d.strokeStyle = "rgba(232,238,247,0.45)";
        ctx2d.lineWidth = 1 / s;
        ctx2d.stroke();
      }

      if (state.showLabels) {
        ctx2d.save();
        ctx2d.scale(1, -1);
        ctx2d.fillStyle = g.color;
        ctx2d.font = `${11 / s}px sans-serif`;
        ctx2d.textAlign = "center";
        const labelY = -(g.profile.outerRadius || 10) - 4 / s;
        ctx2d.fillText(g.name, 0, labelY);
        ctx2d.restore();
      }
      ctx2d.restore();
    });

    // origin
    ctx2d.beginPath();
    ctx2d.moveTo(-4 / s, 0); ctx2d.lineTo(4 / s, 0);
    ctx2d.moveTo(0, -4 / s); ctx2d.lineTo(0, 4 / s);
    ctx2d.strokeStyle = "rgba(232,238,247,0.35)";
    ctx2d.lineWidth = 1 / s;
    ctx2d.stroke();

    ctx2d.restore();
  }

  function hexToRgba(hex, a) {
    const h = hex.replace("#", "");
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${a})`;
  }

  function project3d(x, y, z) {
    const cosY = Math.cos(view3d.rotY), sinY = Math.sin(view3d.rotY);
    const cosX = Math.cos(view3d.rotX), sinX = Math.sin(view3d.rotX);
    let x1 = x * cosY + z * sinY;
    let z1 = -x * sinY + z * cosY;
    let y1 = y * cosX - z1 * sinX;
    let z2 = y * sinX + z1 * cosX;
    const dist = 220;
    const sc = (dist / (dist + z2)) * view3d.zoom * 2.8;
    return { x: x1 * sc + view3d.panX, y: -y1 * sc + view3d.panY, z: z2 };
  }

  function draw3d() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas3d.width, h = canvas3d.height;
    ctx3d.setTransform(1, 0, 0, 1, 0, 0);
    ctx3d.clearRect(0, 0, w, h);
    ctx3d.fillStyle = "#0b0f15";
    ctx3d.fillRect(0, 0, w, h);

    ctx3d.save();
    ctx3d.translate(w / 2, h / 2);

    // collect all triangles with average depth for crude painter's algorithm
    const faces = [];
    state.gears.forEach((g) => {
      if (!g.mesh) return;
      const { vertices, triangles } = g.mesh;
      const cosR = Math.cos(g.rotation * DEG), sinR = Math.sin(g.rotation * DEG);
      triangles.forEach((tri) => {
        const pts = tri.map((idx) => {
          const v = vertices[idx];
          // local rotate + translate
          const lx = v.x * cosR - v.y * sinR + g.posX;
          const ly = v.x * sinR + v.y * cosR + g.posY;
          return project3d(lx, ly, v.z);
        });
        const zAvg = (pts[0].z + pts[1].z + pts[2].z) / 3;
        faces.push({ pts, z: zAvg, color: g.color, selected: g.id === state.selectedId });
      });
    });

    faces.sort((a, b) => b.z - a.z);

    const maxFaces = 8000;
    const step = Math.max(1, Math.floor(faces.length / maxFaces));
    for (let i = 0; i < faces.length; i += step) {
      const f = faces[i];
      ctx3d.beginPath();
      ctx3d.moveTo(f.pts[0].x, f.pts[0].y);
      ctx3d.lineTo(f.pts[1].x, f.pts[1].y);
      ctx3d.lineTo(f.pts[2].x, f.pts[2].y);
      ctx3d.closePath();
      if (state.wireframe) {
        ctx3d.strokeStyle = hexToRgba(f.color, 0.55);
        ctx3d.lineWidth = 0.7;
        ctx3d.stroke();
      } else {
        ctx3d.fillStyle = hexToRgba(f.color, f.selected ? 0.35 : 0.18);
        ctx3d.fill();
        ctx3d.strokeStyle = hexToRgba(f.color, f.selected ? 0.8 : 0.4);
        ctx3d.lineWidth = 0.6;
        ctx3d.stroke();
      }
    }
    ctx3d.restore();
  }

  // ---------------------------------------------------------------------------
  // Exports
  // ---------------------------------------------------------------------------
  function exportSvg() {
    if (!state.gears.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const paths = [];
    state.gears.forEach((g) => {
      if (!g.profile) return;
      const cosR = Math.cos(g.rotation * DEG), sinR = Math.sin(g.rotation * DEG);
      const pts = g.profile.points.map((p) => {
        const x = p.x * cosR - p.y * sinR + g.posX;
        const y = p.x * sinR + p.y * cosR + g.posY;
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        return { x, y };
      });
      let d = `M ${pts[0].x} ${-pts[0].y}`;
      for (let i = 1; i < pts.length; i++) d += ` L ${pts[i].x} ${-pts[i].y}`;
      d += " Z";
      paths.push(`<path d="${d}" fill="none" stroke="${g.color}" stroke-width="0.2"/>`);
      if (g.bore > 0.5 && !g.profile.isRack) {
        paths.push(`<circle cx="${g.posX}" cy="${-g.posY}" r="${g.bore / 2}" fill="none" stroke="${g.color}" stroke-width="0.15"/>`);
      }
    });
    const pad = 5;
    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX - pad} ${-maxY - pad} ${maxX - minX + 2 * pad} ${maxY - minY + 2 * pad}">
${paths.join("\n")}
</svg>`;
    downloadText(svg, "gearforge_assembly.svg", "image/svg+xml");
  }

  function exportOpenScad() {
    if (!state.gears.length) return;
    let code = `// GearForge multi-gear assembly\n// Generated ${new Date().toISOString()}\n\n`;
    state.gears.forEach((g, idx) => {
      if (!g.profile) return;
      const pts = g.profile.points.map((p) => `[${p.x.toFixed(4)}, ${p.y.toFixed(4)}]`).join(", ");
      code += `// ${g.name} (${g.type})\n`;
      code += `module gear_${g.id}() {\n`;
      if (g.type === "helical") {
        code += `  // Approximate helical by linear_extrude + twist\n`;
        code += `  linear_extrude(height=${g.faceWidth}, twist=${(-g.helixAngle * g.faceWidth / (g.profile.pitchRadius || 1) * 10).toFixed(2)}, slices=20)\n`;
      } else if (g.type === "bevel") {
        code += `  // Simplified bevel — scale extrude\n`;
        code += `  linear_extrude(height=${g.bevelWidth}, scale=0.55)\n`;
      } else {
        code += `  linear_extrude(height=${g.faceWidth})\n`;
      }
      code += `    polygon([${pts}]);\n`;
      if (g.bore > 0.5 && !g.profile.isRack) {
        code += `  // bore subtracted outside\n`;
      }
      code += `}\n`;
      code += `translate([${g.posX}, ${g.posY}, 0]) rotate([0,0,${g.rotation}]) `;
      if (g.bore > 0.5 && !g.profile.isRack) {
        code += `difference() { gear_${g.id}(); translate([0,0,-1]) cylinder(h=${g.faceWidth + 2}, r=${g.bore / 2}, $fn=48); }\n\n`;
      } else {
        code += `gear_${g.id}();\n\n`;
      }
    });
    downloadText(code, "gearforge_assembly.scad", "text/plain");
  }

  function exportStl() {
    if (!state.gears.length) return alert("Add at least one gear first.");

    // Binary STL
    let totalTris = 0;
    const meshes = [];
    state.gears.forEach((g) => {
      if (!g.mesh) return;
      const cosR = Math.cos(g.rotation * DEG), sinR = Math.sin(g.rotation * DEG);
      const verts = g.mesh.vertices.map((v) => {
        const x = v.x * cosR - v.y * sinR + g.posX;
        const y = v.x * sinR + v.y * cosR + g.posY;
        return { x, y, z: v.z };
      });
      meshes.push({ verts, tris: g.mesh.triangles });
      totalTris += g.mesh.triangles.length;
    });

    const header = new ArrayBuffer(80);
    const buf = new ArrayBuffer(84 + totalTris * 50);
    const view = new DataView(buf);
    // header left zero
    view.setUint32(80, totalTris, true);
    let offset = 84;

    function writeTri(v0, v1, v2) {
      // normal
      const ux = v1.x - v0.x, uy = v1.y - v0.y, uz = v1.z - v0.z;
      const vx = v2.x - v0.x, vy = v2.y - v0.y, vz = v2.z - v0.z;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      view.setFloat32(offset, nx, true); offset += 4;
      view.setFloat32(offset, ny, true); offset += 4;
      view.setFloat32(offset, nz, true); offset += 4;
      for (const v of [v0, v1, v2]) {
        view.setFloat32(offset, v.x, true); offset += 4;
        view.setFloat32(offset, v.y, true); offset += 4;
        view.setFloat32(offset, v.z, true); offset += 4;
      }
      view.setUint16(offset, 0, true); offset += 2;
    }

    meshes.forEach((m) => {
      m.tris.forEach((t) => {
        writeTri(m.verts[t[0]], m.verts[t[1]], m.verts[t[2]]);
      });
    });

    const blob = new Blob([buf], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "gearforge_assembly.stl";
    a.click();
    URL.revokeObjectURL(url);
  }

  function downloadText(text, filename, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------
  function bindRange(id, key, fmt) {
    const el = $(id);
    el.addEventListener("input", () => {
      const g = selected();
      if (!g) return;
      let v = parseFloat(el.value);
      if (["teeth", "resolution"].includes(id)) v = Math.round(v);
      g[key] = v;
      const valEl = $("val_" + id);
      if (valEl) valEl.textContent = fmt ? fmt(v) : v;
      rebuildGear(g);
      refreshList();
      updateStats();
      draw2d();
      draw3d();
    });
  }

  bindRange("module", "module", (v) => Number(v).toFixed(2));
  bindRange("teeth", "teeth", String);
  bindRange("pressure", "pressure", (v) => v + "°");
  bindRange("faceWidth", "faceWidth", (v) => v + " mm");
  bindRange("helixAngle", "helixAngle", (v) => v + "°");
  bindRange("coneAngle", "coneAngle", (v) => v + "°");
  bindRange("bevelWidth", "bevelWidth", (v) => v + " mm");
  bindRange("clearance", "clearance", (v) => Number(v).toFixed(2));
  bindRange("backlash", "backlash", (v) => Number(v).toFixed(3));
  bindRange("profileShift", "profileShift", (v) => Number(v).toFixed(2));
  bindRange("resolution", "resolution", String);
  bindRange("bore", "bore", (v) => v + " mm");
  bindRange("posX", "posX", String);
  bindRange("posY", "posY", String);
  bindRange("rotation", "rotation", (v) => v + "°");

  $("gearName").addEventListener("change", (e) => {
    const g = selected();
    if (g) { g.name = e.target.value || g.name; refreshList(); draw2d(); }
  });
  $("gearType").addEventListener("change", (e) => {
    const g = selected();
    if (!g) return;
    g.type = e.target.value;
    rebuildGear(g);
    syncInspector();
    refreshList();
    updateStats();
    draw2d();
    draw3d();
  });
  $("gearColor").addEventListener("input", (e) => {
    const g = selected();
    if (g) { g.color = e.target.value; refreshList(); draw2d(); draw3d(); }
  });

  $("btnAddGear").addEventListener("click", () => addGear("external"));
  $("btnAddSelected").addEventListener("click", () => addGear($("newGearType").value));
  $("btnClearAll").addEventListener("click", () => {
    state.gears = [];
    state.selectedId = null;
    refreshList();
    syncInspector();
    updateStats();
    draw2d();
    draw3d();
  });
  $("btnDuplicate").addEventListener("click", duplicateSelected);
  $("btnDelete").addEventListener("click", deleteSelected);

  $("btnExportSvg").addEventListener("click", exportSvg);
  $("btnExportScad").addEventListener("click", exportOpenScad);
  $("btnExportStl").addEventListener("click", exportStl);

  $("showPitch").addEventListener("change", (e) => { state.showPitch = e.target.checked; draw2d(); });
  $("showLabels").addEventListener("change", (e) => { state.showLabels = e.target.checked; draw2d(); });
  $("wireframe3d").addEventListener("change", (e) => { state.wireframe = e.target.checked; draw3d(); });

  document.querySelectorAll(".view-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".view-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      $("viewportArea").dataset.mode = btn.dataset.view;
      resizeCanvases();
    });
  });

  // Presets
  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.gears = [];
      const p = btn.dataset.preset;
      if (p === "spur-pair") {
        const a = createGear("external"); a.teeth = 20; a.module = 2; a.posX = 0; a.name = "Pinion";
        const b = createGear("external"); b.teeth = 40; b.module = 2; b.posX = (2*20 + 2*40)/2; b.name = "Gear";
        state.gears.push(a, b);
      } else if (p === "helical-pair") {
        const a = createGear("helical"); a.teeth = 24; a.helixAngle = 20; a.posX = 0; a.name = "Helical A";
        const b = createGear("helical"); b.teeth = 36; b.helixAngle = -20; b.posX = (2*24 + 2*36)/2; b.name = "Helical B";
        state.gears.push(a, b);
      } else if (p === "bevel-pair") {
        const a = createGear("bevel"); a.teeth = 20; a.coneAngle = 45; a.posX = 0; a.name = "Bevel A";
        const b = createGear("bevel"); b.teeth = 20; b.coneAngle = 45; b.posX = 45; b.rotation = 90; b.name = "Bevel B";
        state.gears.push(a, b);
      } else if (p === "planetary") {
        const sun = createGear("external"); sun.teeth = 24; sun.module = 1.5; sun.name = "Sun";
        const ring = createGear("internal"); ring.teeth = 72; ring.module = 1.5; ring.name = "Ring";
        const p1 = createGear("external"); p1.teeth = 24; p1.module = 1.5; p1.posX = (1.5*24 + 1.5*24)/2; p1.name = "Planet 1";
        const p2 = createGear("external"); p2.teeth = 24; p2.module = 1.5;
        p2.posX = p1.posX * Math.cos(120*DEG); p2.posY = p1.posX * Math.sin(120*DEG); p2.name = "Planet 2";
        const p3 = createGear("external"); p3.teeth = 24; p3.module = 1.5;
        p3.posX = p1.posX * Math.cos(240*DEG); p3.posY = p1.posX * Math.sin(240*DEG); p3.name = "Planet 3";
        state.gears.push(sun, ring, p1, p2, p3);
      } else if (p === "rack-pinion") {
        const pinion = createGear("external"); pinion.teeth = 18; pinion.module = 2; pinion.posY = 20; pinion.name = "Pinion";
        const rack = createGear("rack"); rack.teeth = 16; rack.module = 2; rack.posY = 0; rack.name = "Rack";
        state.gears.push(pinion, rack);
      } else if (p === "triple") {
        const a = createGear("external"); a.teeth = 16; a.module = 2; a.posX = 0; a.name = "G1";
        const b = createGear("external"); b.teeth = 32; b.module = 2; b.posX = (2*16+2*32)/2; b.name = "G2";
        const c = createGear("external"); c.teeth = 20; c.module = 2; c.posX = b.posX + (2*32+2*20)/2; c.name = "G3";
        state.gears.push(a, b, c);
      }
      state.gears.forEach(rebuildGear);
      state.selectedId = state.gears[0]?.id || null;
      refreshList();
      syncInspector();
      updateStats();
      draw2d();
      draw3d();
    });
  });

  $("fit2dBtn").addEventListener("click", () => {
    view2d.scale = 3.5; view2d.ox = 0; view2d.oy = 0; draw2d();
  });
  $("reset3dBtn").addEventListener("click", () => {
    view3d.rotY = 0.7; view3d.rotX = 0.45; view3d.zoom = 1.1; view3d.panX = 0; view3d.panY = 0; draw3d();
  });

  // 2D interaction
  canvas2d.addEventListener("wheel", (e) => {
    e.preventDefault();
    view2d.scale = clamp(view2d.scale * (e.deltaY > 0 ? 0.9 : 1.1), 0.3, 30);
    draw2d();
  }, { passive: false });
  canvas2d.addEventListener("pointerdown", (e) => {
    view2d.dragging = true; view2d.lastX = e.clientX; view2d.lastY = e.clientY;
    canvas2d.setPointerCapture(e.pointerId);
  });
  canvas2d.addEventListener("pointermove", (e) => {
    if (!view2d.dragging) return;
    view2d.ox += e.clientX - view2d.lastX;
    view2d.oy += e.clientY - view2d.lastY;
    view2d.lastX = e.clientX; view2d.lastY = e.clientY;
    draw2d();
  });
  canvas2d.addEventListener("pointerup", () => { view2d.dragging = false; });

  // 3D interaction
  canvas3d.addEventListener("wheel", (e) => {
    e.preventDefault();
    view3d.zoom = clamp(view3d.zoom * (e.deltaY > 0 ? 0.9 : 1.1), 0.25, 8);
    draw3d();
  }, { passive: false });
  canvas3d.addEventListener("pointerdown", (e) => {
    if (e.shiftKey) view3d.panning = true;
    else view3d.dragging = true;
    view3d.lastX = e.clientX; view3d.lastY = e.clientY;
    canvas3d.setPointerCapture(e.pointerId);
  });
  canvas3d.addEventListener("pointermove", (e) => {
    if (view3d.panning) {
      view3d.panX += e.clientX - view3d.lastX;
      view3d.panY += e.clientY - view3d.lastY;
    } else if (view3d.dragging) {
      view3d.rotY += (e.clientX - view3d.lastX) * 0.008;
      view3d.rotX = clamp(view3d.rotX + (e.clientY - view3d.lastY) * 0.008, -1.3, 1.3);
    } else return;
    view3d.lastX = e.clientX; view3d.lastY = e.clientY;
    draw3d();
  });
  canvas3d.addEventListener("pointerup", () => { view3d.dragging = false; view3d.panning = false; });

  window.addEventListener("resize", resizeCanvases);

  // Boot with a nice default pair
  const g1 = createGear("external");
  g1.name = "Pinion"; g1.teeth = 20; g1.module = 2; g1.posX = 0;
  const g2 = createGear("external");
  g2.name = "Gear"; g2.teeth = 40; g2.module = 2; g2.posX = (2 * 20 + 2 * 40) / 2;
  state.gears.push(g1, g2);
  state.gears.forEach(rebuildGear);
  state.selectedId = g1.id;
  refreshList();
  syncInspector();
  updateStats();
  resizeCanvases();
})();
