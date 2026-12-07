(() => {
  "use strict";

  // ---------------------------------------------------------------------------
  // Math helpers
  // ---------------------------------------------------------------------------
  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const inv = (x) => Math.tan(x) - x; // involute function

  // ---------------------------------------------------------------------------
  // Involute Gear Generator
  // ---------------------------------------------------------------------------
  function generateInvoluteGear(opts) {
    const {
      module: m = 2,
      teeth: z = 24,
      pressureAngle = 20,
      clearance = 0.25,
      backlash = 0.05,
      profileShift = 0,
      resolution = 24,
      internal = false,
      bore = 0,
      hubDia = 0,
    } = opts;

    const alpha = pressureAngle * DEG;
    const x = profileShift;

    // Standard dimensions (mm)
    const pitchRadius = (m * z) / 2;
    const baseRadius = pitchRadius * Math.cos(alpha);
    const addendum = m * (1 + x);
    const dedendum = m * (1.25 + clearance); // classic + extra clearance
    let outerRadius = pitchRadius + addendum;
    let rootRadius = pitchRadius - dedendum;

    if (internal) {
      // For internal gears the roles of addendum/dedendum flip relative to the center
      outerRadius = pitchRadius + dedendum; // larger
      rootRadius = pitchRadius - addendum;
    }

    // Prevent root below base for small tooth counts
    if (!internal && rootRadius < baseRadius * 0.6) {
      rootRadius = baseRadius * 0.6;
    }

    const circularPitch = Math.PI * m;
    const toothThickness = (circularPitch / 2) - (backlash * m) + (2 * x * m * Math.tan(alpha));
    const halfToothAngle = toothThickness / (2 * pitchRadius);

    // Max involute angle
    const maxPhi = Math.sqrt(Math.max(0, (outerRadius / baseRadius) ** 2 - 1));
    const minPhi = rootRadius > baseRadius
      ? Math.sqrt((rootRadius / baseRadius) ** 2 - 1)
      : 0;

    // Generate one side of the involute
    const sidePoints = [];
    const steps = Math.max(6, resolution);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const phi = minPhi + t * (maxPhi - minPhi);
      const r = baseRadius * Math.sqrt(1 + phi * phi);
      const theta = phi - Math.atan(phi); // involute angle
      // Point on the involute, rotated so the tooth is centered
      const ang = theta - halfToothAngle;
      sidePoints.push({
        x: r * Math.cos(ang),
        y: r * Math.sin(ang),
        r,
        phi,
      });
    }

    // Root fillet (simple circular approximation)
    const filletR = m * 0.38;
    const rootFillet = [];
    if (rootRadius > 0.1) {
      const filletSteps = Math.max(4, Math.floor(resolution / 3));
      for (let i = 0; i <= filletSteps; i++) {
        const t = i / filletSteps;
        const ang = -halfToothAngle - (Math.PI / z) * 0.15 * t;
        const rr = rootRadius + (filletR * (1 - Math.cos(t * Math.PI / 2)));
        rootFillet.push({
          x: rr * Math.cos(ang),
          y: rr * Math.sin(ang),
        });
      }
    }

    // Build full tooth: root → flank → tip → mirrored flank → root
    const tooth = [];

    // Start at root (slightly inside the tooth space)
    const startAng = -Math.PI / z;
    tooth.push({
      x: rootRadius * Math.cos(startAng),
      y: rootRadius * Math.sin(startAng),
    });

    // Root fillet into the flank
    for (const p of rootFillet) tooth.push(p);

    // Involute flank (from root toward tip)
    for (const p of sidePoints) tooth.push(p);

    // Tip arc (small)
    const tipSteps = Math.max(2, Math.floor(resolution / 6));
    const tipStartAng = Math.atan2(sidePoints[sidePoints.length - 1].y, sidePoints[sidePoints.length - 1].x);
    for (let i = 1; i <= tipSteps; i++) {
      const t = i / tipSteps;
      const ang = tipStartAng + t * (2 * halfToothAngle - (tipStartAng - (-tipStartAng)));
      // simpler: just go across the tip at outerRadius
      const a = -halfToothAngle + t * (2 * halfToothAngle);
      // better tip using the last involute point angle
      const last = sidePoints[sidePoints.length - 1];
      const a0 = Math.atan2(last.y, last.x);
      const a1 = -a0;
      const aa = a0 + t * (a1 - a0);
      tooth.push({
        x: outerRadius * Math.cos(aa),
        y: outerRadius * Math.sin(aa),
      });
    }

    // Mirrored flank (back down)
    for (let i = sidePoints.length - 1; i >= 0; i--) {
      const p = sidePoints[i];
      tooth.push({ x: p.x, y: -p.y });
    }

    // Closing root fillet
    for (let i = rootFillet.length - 1; i >= 0; i--) {
      const p = rootFillet[i];
      tooth.push({ x: p.x, y: -p.y });
    }

    // Close the tooth space
    tooth.push({
      x: rootRadius * Math.cos(-startAng),
      y: rootRadius * Math.sin(-startAng),
    });

    // Full gear by rotating the tooth
    const allPoints = [];
    const toothAngle = (2 * Math.PI) / z;

    for (let k = 0; k < z; k++) {
      const rot = k * toothAngle;
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);
      for (const p of tooth) {
        allPoints.push({
          x: p.x * cosR - p.y * sinR,
          y: p.x * sinR + p.y * cosR,
        });
      }
    }

    // Optional bore / hub circle (for closed path later)
    return {
      points: allPoints,
      tooth,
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
      bore,
      hubDia,
      centerDistance: null, // set by caller for pairs
    };
  }

  function generateRack(opts) {
    const {
      module: m = 2,
      teeth = 12,
      pressureAngle = 20,
      clearance = 0.25,
      backlash = 0.05,
      resolution = 16,
      faceWidth = 10,
    } = opts;

    const alpha = pressureAngle * DEG;
    const pitch = Math.PI * m;
    const addendum = m;
    const dedendum = m * (1.25 + clearance);
    const halfThick = (pitch / 2 - backlash * m) / 2;

    const points = [];
    const tipY = addendum;
    const rootY = -dedendum;

    // Straight rack teeth along X
    for (let i = 0; i < teeth; i++) {
      const cx = i * pitch;
      // left flank
      points.push({ x: cx - halfThick - tipY * Math.tan(alpha), y: tipY });
      points.push({ x: cx - halfThick + rootY * Math.tan(alpha), y: rootY });
      // root
      points.push({ x: cx + halfThick - rootY * Math.tan(alpha), y: rootY });
      // right flank
      points.push({ x: cx + halfThick + tipY * Math.tan(alpha), y: tipY });
    }

    // Close the rack body
    const totalLen = teeth * pitch;
    points.push({ x: totalLen + m, y: tipY });
    points.push({ x: totalLen + m, y: rootY - m * 1.5 });
    points.push({ x: -m, y: rootY - m * 1.5 });
    points.push({ x: -m, y: tipY });

    return {
      points,
      isRack: true,
      module: m,
      teeth,
      pitchRadius: 0,
      outerRadius: tipY,
      rootRadius: rootY,
      baseRadius: 0,
      circularPitch: pitch,
      toothThickness: halfThick * 2,
      pressureAngle,
      faceWidth,
    };
  }

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  const state = {
    type: "external",
    module: 2,
    teeth: 24,
    teeth2: 36,
    pressure: 20,
    faceWidth: 10,
    clearance: 0.25,
    backlash: 0.05,
    profileShift: 0,
    resolution: 24,
    bore: 6,
    hubDia: 18,
    hubLength: 8,
    planets: 3,
    showPitch: true,
    showConstruction: true,
    showTeethOnly: false,
    mirrorTeeth: false,
    gear: null,
    gear2: null,
  };

  // ---------------------------------------------------------------------------
  // DOM
  // ---------------------------------------------------------------------------
  const $ = (id) => document.getElementById(id);

  const canvas2d = $("canvas2d");
  const canvas3d = $("canvas3d");
  const ctx2d = canvas2d.getContext("2d");
  const ctx3d = canvas3d.getContext("2d"); // simple 2.5D projection for speed

  // View state for 2D
  let view2d = { scale: 4, ox: 0, oy: 0, dragging: false, lastX: 0, lastY: 0 };
  // Simple orbit for 3D-ish
  let view3d = { rotY: 0.6, rotX: 0.4, zoom: 1.2, dragging: false, lastX: 0, lastY: 0 };

  // ---------------------------------------------------------------------------
  // Rebuild geometry
  // ---------------------------------------------------------------------------
  function rebuild() {
    const common = {
      module: state.module,
      pressureAngle: state.pressure,
      clearance: state.clearance,
      backlash: state.backlash,
      profileShift: state.profileShift,
      resolution: state.resolution,
      bore: state.bore,
      hubDia: state.hubDia,
    };

    if (state.type === "rack") {
      state.gear = generateRack({
        ...common,
        teeth: state.teeth,
        faceWidth: state.faceWidth,
      });
      state.gear2 = null;
    } else if (state.type === "internal") {
      state.gear = generateInvoluteGear({
        ...common,
        teeth: state.teeth,
        internal: true,
      });
      state.gear2 = null;
    } else if (state.type === "pair") {
      state.gear = generateInvoluteGear({ ...common, teeth: state.teeth });
      state.gear2 = generateInvoluteGear({ ...common, teeth: state.teeth2 });
      // Ideal center distance
      const cd = (state.module * (state.teeth + state.teeth2)) / 2;
      state.gear.centerDistance = cd;
      state.gear2.centerDistance = cd;
    } else if (state.type === "planetary") {
      // Sun + ring + planets (simplified: sun + one planet shown + ring)
      state.gear = generateInvoluteGear({ ...common, teeth: state.teeth }); // sun
      state.gear2 = generateInvoluteGear({
        ...common,
        teeth: state.teeth2,
        internal: true,
      }); // ring
      // Planet teeth roughly (ring - sun) / 2
      const planetTeeth = Math.max(8, Math.round((state.teeth2 - state.teeth) / 2));
      state.planet = generateInvoluteGear({
        ...common,
        teeth: planetTeeth,
      });
    } else {
      // external
      state.gear = generateInvoluteGear({ ...common, teeth: state.teeth });
      state.gear2 = null;
    }

    updateStats();
    draw2d();
    draw3d();
  }

  function updateStats() {
    const g = state.gear;
    if (!g) return;

    const fmt = (v) => (typeof v === "number" ? v.toFixed(2) + " mm" : "—");

    $("statPd").textContent = fmt(g.pitchRadius * 2);
    $("statOd").textContent = fmt(g.outerRadius * 2);
    $("statRd").textContent = fmt(g.rootRadius * 2);
    $("statBd").textContent = fmt(g.baseRadius * 2);
    $("statCp").textContent = fmt(g.circularPitch);
    $("statTt").textContent = fmt(g.toothThickness);
    $("statCd").textContent = g.centerDistance ? fmt(g.centerDistance) : "—";
    $("statPts").textContent = g.points ? g.points.length : "—";
  }

  // ---------------------------------------------------------------------------
  // 2D Drawing
  // ---------------------------------------------------------------------------
  function resizeCanvases() {
    const dpr = window.devicePixelRatio || 1;
    for (const c of [canvas2d, canvas3d]) {
      const rect = c.parentElement.getBoundingClientRect();
      c.width = rect.width * dpr;
      c.height = rect.height * dpr;
      c.style.width = rect.width + "px";
      c.style.height = rect.height + "px";
    }
    draw2d();
    draw3d();
  }

  function draw2d() {
    const g = state.gear;
    if (!g) return;

    const dpr = window.devicePixelRatio || 1;
    const w = canvas2d.width;
    const h = canvas2d.height;
    ctx2d.setTransform(1, 0, 0, 1, 0, 0);
    ctx2d.clearRect(0, 0, w, h);
    ctx2d.fillStyle = "#0b0f15";
    ctx2d.fillRect(0, 0, w, h);

    // Center + scale
    const cx = w / 2 + view2d.ox * dpr;
    const cy = h / 2 + view2d.oy * dpr;
    const s = view2d.scale * dpr;

    ctx2d.save();
    ctx2d.translate(cx, cy);
    ctx2d.scale(s, -s); // Y up

    // Construction circles
    if (state.showConstruction && !g.isRack) {
      const drawCircle = (r, color, dash = []) => {
        ctx2d.beginPath();
        ctx2d.arc(0, 0, r, 0, Math.PI * 2);
        ctx2d.strokeStyle = color;
        ctx2d.lineWidth = 1 / s;
        ctx2d.setLineDash(dash.map((d) => d / s));
        ctx2d.stroke();
        ctx2d.setLineDash([]);
      };

      if (state.showPitch) {
        drawCircle(g.pitchRadius, "rgba(56,189,248,0.55)", [4, 3]);
      }
      drawCircle(g.outerRadius, "rgba(251,191,36,0.35)", [2, 2]);
      drawCircle(g.rootRadius, "rgba(239,68,68,0.3)", [2, 2]);
      drawCircle(g.baseRadius, "rgba(152,168,190,0.25)", [1, 2]);
    }

    // Gear outline
    const pts = g.points;
    if (pts && pts.length > 2) {
      ctx2d.beginPath();
      ctx2d.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx2d.lineTo(pts[i].x, pts[i].y);
      }
      ctx2d.closePath();

      ctx2d.fillStyle = "rgba(251, 191, 36, 0.12)";
      ctx2d.fill();
      ctx2d.strokeStyle = "#fbbf24";
      ctx2d.lineWidth = 1.4 / s;
      ctx2d.lineJoin = "round";
      ctx2d.stroke();
    }

    // Bore
    if (g.bore > 0 && !g.isRack) {
      ctx2d.beginPath();
      ctx2d.arc(0, 0, g.bore / 2, 0, Math.PI * 2);
      ctx2d.strokeStyle = "rgba(232,238,247,0.5)";
      ctx2d.lineWidth = 1.2 / s;
      ctx2d.stroke();
    }

    // Second gear (pair / planetary)
    if (state.gear2 && state.type === "pair") {
      const g2 = state.gear2;
      const cd = g.centerDistance || (g.pitchRadius + g2.pitchRadius);
      ctx2d.save();
      ctx2d.translate(cd, 0);

      if (state.showPitch) {
        ctx2d.beginPath();
        ctx2d.arc(0, 0, g2.pitchRadius, 0, Math.PI * 2);
        ctx2d.strokeStyle = "rgba(56,189,248,0.4)";
        ctx2d.lineWidth = 1 / s;
        ctx2d.setLineDash([4 / s, 3 / s]);
        ctx2d.stroke();
        ctx2d.setLineDash([]);
      }

      const pts2 = g2.points;
      ctx2d.beginPath();
      ctx2d.moveTo(pts2[0].x, pts2[0].y);
      for (let i = 1; i < pts2.length; i++) ctx2d.lineTo(pts2[i].x, pts2[i].y);
      ctx2d.closePath();
      ctx2d.fillStyle = "rgba(56, 189, 248, 0.1)";
      ctx2d.fill();
      ctx2d.strokeStyle = "#38bdf8";
      ctx2d.lineWidth = 1.3 / s;
      ctx2d.stroke();
      ctx2d.restore();
    }

    if (state.type === "planetary" && state.planet) {
      const sun = g;
      const ring = state.gear2;
      const planet = state.planet;
      const cd = sun.pitchRadius + planet.pitchRadius;

      // Ring
      ctx2d.save();
      const ptsR = ring.points;
      ctx2d.beginPath();
      ctx2d.moveTo(ptsR[0].x, ptsR[0].y);
      for (let i = 1; i < ptsR.length; i++) ctx2d.lineTo(ptsR[i].x, ptsR[i].y);
      ctx2d.closePath();
      ctx2d.strokeStyle = "rgba(152,168,190,0.7)";
      ctx2d.lineWidth = 1.2 / s;
      ctx2d.stroke();

      // Planets
      const n = state.planets;
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * Math.PI * 2;
        ctx2d.save();
        ctx2d.translate(cd * Math.cos(ang), cd * Math.sin(ang));
        const ptsP = planet.points;
        ctx2d.beginPath();
        ctx2d.moveTo(ptsP[0].x, ptsP[0].y);
        for (let j = 1; j < ptsP.length; j++) ctx2d.lineTo(ptsP[j].x, ptsP[j].y);
        ctx2d.closePath();
        ctx2d.fillStyle = "rgba(34,197,94,0.12)";
        ctx2d.fill();
        ctx2d.strokeStyle = "#22c55e";
        ctx2d.lineWidth = 1.1 / s;
        ctx2d.stroke();
        ctx2d.restore();
      }
      ctx2d.restore();
    }

    // Origin cross
    ctx2d.beginPath();
    ctx2d.moveTo(-3 / s, 0);
    ctx2d.lineTo(3 / s, 0);
    ctx2d.moveTo(0, -3 / s);
    ctx2d.lineTo(0, 3 / s);
    ctx2d.strokeStyle = "rgba(232,238,247,0.4)";
    ctx2d.lineWidth = 1 / s;
    ctx2d.stroke();

    ctx2d.restore();
  }

  // ---------------------------------------------------------------------------
  // Simple 3D-ish projection (extruded silhouette)
  // ---------------------------------------------------------------------------
  function project3d(x, y, z) {
    // Simple perspective + rotation
    const cosY = Math.cos(view3d.rotY);
    const sinY = Math.sin(view3d.rotY);
    const cosX = Math.cos(view3d.rotX);
    const sinX = Math.sin(view3d.rotX);

    // Rotate Y then X
    let x1 = x * cosY + z * sinY;
    let z1 = -x * sinY + z * cosY;
    let y1 = y * cosX - z1 * sinX;
    let z2 = y * sinX + z1 * cosX;

    const dist = 180;
    const scale = (dist / (dist + z2)) * view3d.zoom * 3.2;
    return {
      x: x1 * scale,
      y: -y1 * scale,
      z: z2,
    };
  }

  function draw3d() {
    const g = state.gear;
    if (!g) return;

    const dpr = window.devicePixelRatio || 1;
    const w = canvas3d.width;
    const h = canvas3d.height;
    ctx3d.setTransform(1, 0, 0, 1, 0, 0);
    ctx3d.clearRect(0, 0, w, h);
    ctx3d.fillStyle = "#0b0f15";
    ctx3d.fillRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2;
    const fw = state.faceWidth;

    ctx3d.save();
    ctx3d.translate(cx, cy);

    // Draw back face, sides, front face for a solid look
    const pts = g.points;
    if (!pts || pts.length < 3) {
      ctx3d.restore();
      return;
    }

    // Sample fewer points for performance
    const step = Math.max(1, Math.floor(pts.length / 400));
    const sampled = [];
    for (let i = 0; i < pts.length; i += step) sampled.push(pts[i]);
    if (sampled[sampled.length - 1] !== pts[pts.length - 1]) {
      sampled.push(pts[pts.length - 1]);
    }

    // Back face
    ctx3d.beginPath();
    for (let i = 0; i < sampled.length; i++) {
      const p = project3d(sampled[i].x, sampled[i].y, -fw / 2);
      if (i === 0) ctx3d.moveTo(p.x, p.y);
      else ctx3d.lineTo(p.x, p.y);
    }
    ctx3d.closePath();
    ctx3d.fillStyle = "rgba(180, 140, 40, 0.25)";
    ctx3d.fill();
    ctx3d.strokeStyle = "rgba(251,191,36,0.4)";
    ctx3d.lineWidth = 1;
    ctx3d.stroke();

    // Side walls (simplified: every Nth edge)
    const sideStep = Math.max(2, Math.floor(sampled.length / 80));
    for (let i = 0; i < sampled.length; i += sideStep) {
      const a = sampled[i];
      const b = sampled[(i + 1) % sampled.length];
      const p0 = project3d(a.x, a.y, -fw / 2);
      const p1 = project3d(a.x, a.y, fw / 2);
      const p2 = project3d(b.x, b.y, fw / 2);
      const p3 = project3d(b.x, b.y, -fw / 2);

      ctx3d.beginPath();
      ctx3d.moveTo(p0.x, p0.y);
      ctx3d.lineTo(p1.x, p1.y);
      ctx3d.lineTo(p2.x, p2.y);
      ctx3d.lineTo(p3.x, p3.y);
      ctx3d.closePath();
      ctx3d.fillStyle = i % 2 === 0 ? "rgba(251,191,36,0.08)" : "rgba(251,191,36,0.14)";
      ctx3d.fill();
    }

    // Front face
    ctx3d.beginPath();
    for (let i = 0; i < sampled.length; i++) {
      const p = project3d(sampled[i].x, sampled[i].y, fw / 2);
      if (i === 0) ctx3d.moveTo(p.x, p.y);
      else ctx3d.lineTo(p.x, p.y);
    }
    ctx3d.closePath();
    ctx3d.fillStyle = "rgba(251, 191, 36, 0.22)";
    ctx3d.fill();
    ctx3d.strokeStyle = "#fbbf24";
    ctx3d.lineWidth = 1.5;
    ctx3d.stroke();

    // Bore cylinder indication
    if (g.bore > 0 && !g.isRack) {
      const br = g.bore / 2;
      const segs = 32;
      ctx3d.beginPath();
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const p = project3d(br * Math.cos(a), br * Math.sin(a), fw / 2);
        if (i === 0) ctx3d.moveTo(p.x, p.y);
        else ctx3d.lineTo(p.x, p.y);
      }
      ctx3d.strokeStyle = "rgba(232,238,247,0.55)";
      ctx3d.lineWidth = 1.2;
      ctx3d.stroke();
    }

    ctx3d.restore();
  }

  // ---------------------------------------------------------------------------
  // Exports
  // ---------------------------------------------------------------------------
  function gearToSvgPath(g, offsetX = 0, offsetY = 0) {
    const pts = g.points;
    if (!pts || !pts.length) return "";
    let d = `M ${pts[0].x + offsetX} ${-pts[0].y + offsetY}`;
    for (let i = 1; i < pts.length; i++) {
      d += ` L ${pts[i].x + offsetX} ${-pts[i].y + offsetY}`;
    }
    d += " Z";
    return d;
  }

  function exportSvg() {
    const g = state.gear;
    if (!g) return;

    const pad = g.outerRadius * 1.15 || 40;
    const size = pad * 2;
    let content = "";

    if (state.type === "pair" && state.gear2) {
      const cd = g.centerDistance;
      const w = cd + g.outerRadius + state.gear2.outerRadius + 10;
      const h = Math.max(g.outerRadius, state.gear2.outerRadius) * 2 + 10;
      content = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="${-g.outerRadius - 5} ${-h / 2} ${w} ${h}">
  <path d="${gearToSvgPath(g)}" fill="none" stroke="#000" stroke-width="0.15"/>
  <path d="${gearToSvgPath(state.gear2, cd, 0)}" fill="none" stroke="#000" stroke-width="0.15"/>
</svg>`;
    } else {
      content = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${size}mm" height="${size}mm" viewBox="${-pad} ${-pad} ${size} ${size}">
  <path d="${gearToSvgPath(g)}" fill="none" stroke="#000" stroke-width="0.15"/>
  ${g.bore > 0 ? `<circle cx="0" cy="0" r="${g.bore / 2}" fill="none" stroke="#000" stroke-width="0.15"/>` : ""}
</svg>`;
    }

    downloadText(content, `gear_m${state.module}_z${state.teeth}.svg`, "image/svg+xml");
  }

  function exportOpenScad() {
    const g = state.gear;
    if (!g) return;

    const pts = g.points;
    const pointsStr = pts
      .map((p) => `[${p.x.toFixed(4)}, ${p.y.toFixed(4)}]`)
      .join(",\n    ");

    let code = `// GearForge — Generated Involute Gear
// Module: ${state.module}  Teeth: ${state.teeth}  Pressure: ${state.pressure}°
// Pitch Ø: ${(g.pitchRadius * 2).toFixed(3)} mm

module involute_gear() {
  linear_extrude(height = ${state.faceWidth})
    polygon(points = [
    ${pointsStr}
    ]);
}

// Optional bore
module gear_with_bore() {
  difference() {
    involute_gear();
    ${g.bore > 0 ? `cylinder(h = ${state.faceWidth + 2}, r = ${g.bore / 2}, center = true, $fn = 64);` : "// no bore"}
  }
}

gear_with_bore();
`;

    if (state.type === "pair" && state.gear2) {
      const g2 = state.gear2;
      const pts2 = g2.points
        .map((p) => `[${p.x.toFixed(4)}, ${p.y.toFixed(4)}]`)
        .join(",\n    ");
      const cd = g.centerDistance;
      code += `

// Second gear
module gear2() {
  translate([${cd.toFixed(4)}, 0, 0])
    linear_extrude(height = ${state.faceWidth})
      polygon(points = [
    ${pts2}
      ]);
}

gear2();
`;
    }

    downloadText(code, `gear_m${state.module}_z${state.teeth}.scad`, "text/plain");
  }

  function exportJson() {
    const payload = {
      type: state.type,
      module: state.module,
      teeth: state.teeth,
      teeth2: state.teeth2,
      pressureAngle: state.pressure,
      faceWidth: state.faceWidth,
      clearance: state.clearance,
      backlash: state.backlash,
      profileShift: state.profileShift,
      resolution: state.resolution,
      bore: state.bore,
      hubDia: state.hubDia,
      hubLength: state.hubLength,
      generated: {
        pitchDiameter: state.gear?.pitchRadius * 2,
        outsideDiameter: state.gear?.outerRadius * 2,
        rootDiameter: state.gear?.rootRadius * 2,
        baseDiameter: state.gear?.baseRadius * 2,
        circularPitch: state.gear?.circularPitch,
        toothThickness: state.gear?.toothThickness,
        centerDistance: state.gear?.centerDistance,
      },
    };
    downloadText(JSON.stringify(payload, null, 2), `gear_m${state.module}_z${state.teeth}.json`, "application/json");
  }

  function copyScad() {
    const g = state.gear;
    if (!g) return;
    const pts = g.points
      .map((p) => `[${p.x.toFixed(4)}, ${p.y.toFixed(4)}]`)
      .join(", ");
    const code = `linear_extrude(${state.faceWidth}) polygon([${pts}]);`;
    navigator.clipboard.writeText(code).then(() => {
      const btn = $("btnCopyScad");
      const old = btn.textContent;
      btn.textContent = "Copied!";
      setTimeout(() => (btn.textContent = old), 1200);
    });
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
  // UI wiring
  // ---------------------------------------------------------------------------
  function bindRange(id, key, fmt = (v) => v) {
    const el = $(id);
    const val = $("val_" + id);
    const update = () => {
      let v = parseFloat(el.value);
      if (id === "teeth" || id === "teeth2" || id === "planets" || id === "resolution") {
        v = Math.round(v);
      }
      state[key] = v;
      if (val) val.textContent = fmt(v);
      rebuild();
    };
    el.addEventListener("input", update);
    update();
  }

  bindRange("module", "module", (v) => v.toFixed(2));
  bindRange("teeth", "teeth", (v) => String(v));
  bindRange("pressure", "pressure", (v) => v + "°");
  bindRange("faceWidth", "faceWidth", (v) => v + " mm");
  bindRange("clearance", "clearance", (v) => v.toFixed(2));
  bindRange("backlash", "backlash", (v) => v.toFixed(3));
  bindRange("profileShift", "profileShift", (v) => v.toFixed(2));
  bindRange("resolution", "resolution", (v) => String(v));
  bindRange("bore", "bore", (v) => v + " mm");
  bindRange("hubDia", "hubDia", (v) => v + " mm");
  bindRange("hubLength", "hubLength", (v) => v + " mm");
  bindRange("teeth2", "teeth2", (v) => String(v));
  bindRange("planets", "planets", (v) => String(v));

  $("gearType").addEventListener("change", (e) => {
    state.type = e.target.value;
    const showSecond = state.type === "pair" || state.type === "planetary";
    $("groupSecond").style.display = showSecond ? "flex" : "none";
    rebuild();
  });

  $("showPitch").addEventListener("change", (e) => {
    state.showPitch = e.target.checked;
    draw2d();
  });
  $("showConstruction").addEventListener("change", (e) => {
    state.showConstruction = e.target.checked;
    draw2d();
  });
  $("showTeethOnly").addEventListener("change", (e) => {
    state.showTeethOnly = e.target.checked;
    rebuild();
  });
  $("mirrorTeeth").addEventListener("change", (e) => {
    state.mirrorTeeth = e.target.checked;
    rebuild();
  });

  // View tabs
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
      const p = btn.dataset.preset;
      if (p === "m1-20") { state.module = 1; state.teeth = 20; }
      else if (p === "m1.5-30") { state.module = 1.5; state.teeth = 30; }
      else if (p === "m2-40") { state.module = 2; state.teeth = 40; }
      else if (p === "m2.5-50") { state.module = 2.5; state.teeth = 50; }
      else if (p === "m3-20") { state.module = 3; state.teeth = 20; }
      else if (p === "m4-16") { state.module = 4; state.teeth = 16; }
      else if (p === "internal-60") {
        state.type = "internal";
        $("gearType").value = "internal";
        state.module = 2;
        state.teeth = 60;
      } else if (p === "rack") {
        state.type = "rack";
        $("gearType").value = "rack";
        state.module = 2;
        state.teeth = 12;
      }
      // Sync sliders
      $("module").value = state.module;
      $("teeth").value = state.teeth;
      $("val_module").textContent = state.module.toFixed(2);
      $("val_teeth").textContent = state.teeth;
      rebuild();
    });
  });

  // Export buttons
  $("btnExportSvg").addEventListener("click", exportSvg);
  $("btnExportScad").addEventListener("click", exportOpenScad);
  $("btnExportJson").addEventListener("click", exportJson);
  $("btnCopyScad").addEventListener("click", copyScad);

  $("fit2dBtn").addEventListener("click", () => {
    view2d.scale = 4;
    view2d.ox = 0;
    view2d.oy = 0;
    draw2d();
  });

  $("reset3dBtn").addEventListener("click", () => {
    view3d.rotY = 0.6;
    view3d.rotX = 0.4;
    view3d.zoom = 1.2;
    draw3d();
  });

  // 2D pan / zoom
  canvas2d.addEventListener("wheel", (e) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.9 : 1.1;
    view2d.scale = clamp(view2d.scale * factor, 0.4, 40);
    draw2d();
  }, { passive: false });

  canvas2d.addEventListener("pointerdown", (e) => {
    view2d.dragging = true;
    view2d.lastX = e.clientX;
    view2d.lastY = e.clientY;
    canvas2d.setPointerCapture(e.pointerId);
  });
  canvas2d.addEventListener("pointermove", (e) => {
    if (!view2d.dragging) return;
    view2d.ox += e.clientX - view2d.lastX;
    view2d.oy += e.clientY - view2d.lastY;
    view2d.lastX = e.clientX;
    view2d.lastY = e.clientY;
    draw2d();
  });
  canvas2d.addEventListener("pointerup", () => { view2d.dragging = false; });
  canvas2d.addEventListener("pointercancel", () => { view2d.dragging = false; });

  // 3D orbit
  canvas3d.addEventListener("wheel", (e) => {
    e.preventDefault();
    view3d.zoom = clamp(view3d.zoom * (e.deltaY > 0 ? 0.9 : 1.1), 0.3, 6);
    draw3d();
  }, { passive: false });

  canvas3d.addEventListener("pointerdown", (e) => {
    view3d.dragging = true;
    view3d.lastX = e.clientX;
    view3d.lastY = e.clientY;
    canvas3d.setPointerCapture(e.pointerId);
  });
  canvas3d.addEventListener("pointermove", (e) => {
    if (!view3d.dragging) return;
    view3d.rotY += (e.clientX - view3d.lastX) * 0.008;
    view3d.rotX = clamp(view3d.rotX + (e.clientY - view3d.lastY) * 0.008, -1.2, 1.2);
    view3d.lastX = e.clientX;
    view3d.lastY = e.clientY;
    draw3d();
  });
  canvas3d.addEventListener("pointerup", () => { view3d.dragging = false; });
  canvas3d.addEventListener("pointercancel", () => { view3d.dragging = false; });

  // Resize
  window.addEventListener("resize", resizeCanvases);

  // Init
  $("groupSecond").style.display = "none";
  resizeCanvases();
  rebuild();
})();
