const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const rectifiedCanvas = document.getElementById('rectifiedCanvas');
const rectifiedCtx = rectifiedCanvas.getContext('2d');

const fileInput = document.getElementById('fileInput');
const dropzone = document.getElementById('dropzone');
const metadataEl = document.getElementById('metadata');
const derivedStatsEl = document.getElementById('derivedStats');
const measurementsEl = document.getElementById('measurements');
const scaleInfoEl = document.getElementById('scaleInfo');
const statusEl = document.getElementById('status');
const referenceForm = document.getElementById('referenceForm');
const referenceValueEl = document.getElementById('referenceValue');
const referenceUnitEl = document.getElementById('referenceUnit');
const referenceBtn = document.getElementById('referenceBtn');
const distanceBtn = document.getElementById('distanceBtn');
const polygonBtn = document.getElementById('polygonBtn');
const perspectiveBtn = document.getElementById('perspectiveBtn');
const finishBtn = document.getElementById('finishBtn');
const clearToolBtn = document.getElementById('clearToolBtn');
const resetBtn = document.getElementById('resetBtn');
const applyReferenceBtn = document.getElementById('applyReferenceBtn');
const exportBtn = document.getElementById('exportBtn');
const warpBtn = document.getElementById('warpBtn');
const downloadWarpBtn = document.getElementById('downloadWarpBtn');
const fitWarpBtn = document.getElementById('fitWarpBtn');
const warpZoom = document.getElementById('warpZoom');
const warpZoomValue = document.getElementById('warpZoomValue');
const rectifiedViewport = document.getElementById('rectifiedViewport');
const mainFitBtn = document.getElementById('mainFitBtn');
const main100Btn = document.getElementById('main100Btn');
const mainZoom = document.getElementById('mainZoom');
const mainZoomValue = document.getElementById('mainZoomValue');
const mainViewport = document.getElementById('mainViewport');
const sensorWidthEl = document.getElementById('sensorWidth');
const sensorHeightEl = document.getElementById('sensorHeight');
const cameraHeightEl = document.getElementById('cameraHeight');
const subjectDistanceEl = document.getElementById('subjectDistance');

const HANDLE_R = 7;
const HIT_R = 12;

const state = {
  image: null,
  imageName: '',
  imageSize: { width: 0, height: 0 },
  metadata: {},
  sourceCanvas: null,
  sourceCtx: null,
  sourceData: null,
  tool: 'idle',
  pending: [],
  hover: null,
  dragging: null,
  reference: null,
  distances: [],
  polygons: [],
  perspective: { points: [], rectified: null },
  sequence: 1,
  manual: loadManual(),
  previewScale: 1,
  mainPreviewScale: 1,
  mainFitLocked: true,
};

syncManualInputs();
renderAll();
mainFitBtn.disabled = true;
main100Btn.disabled = true;
mainZoom.disabled = true;
fitWarpBtn.disabled = true;
downloadWarpBtn.disabled = true;

window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => event.preventDefault());
window.addEventListener('error', (event) => {
  setStatus(`Error: ${event.message}`);
});

fileInput.addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (file) await loadImage(file);
});

dropzone.addEventListener('dragover', (event) => {
  event.preventDefault();
  dropzone.style.borderColor = 'var(--accent)';
});
dropzone.addEventListener('dragleave', () => {
  dropzone.style.borderColor = 'rgba(255,255,255,0.18)';
});
dropzone.addEventListener('drop', async (event) => {
  event.preventDefault();
  dropzone.style.borderColor = 'rgba(255,255,255,0.18)';
  const file = event.dataTransfer.files?.[0];
  if (file) await loadImage(file);
});

referenceBtn.addEventListener('click', () => setTool('reference'));
distanceBtn.addEventListener('click', () => setTool('distance'));
polygonBtn.addEventListener('click', () => setTool('polygon'));
perspectiveBtn.addEventListener('click', () => setTool('perspective'));
finishBtn.addEventListener('click', finishCurrentShape);
clearToolBtn.addEventListener('click', () => clearCurrentTool());
resetBtn.addEventListener('click', resetAll);
applyReferenceBtn.addEventListener('click', applyReference);
exportBtn.addEventListener('click', exportCsv);
warpBtn.addEventListener('click', updateWarpPreview);
downloadWarpBtn.addEventListener('click', downloadWarp);
fitWarpBtn.addEventListener('click', () => {
  if (state.perspective.rectified) setWarpPreviewScale(fitPreviewScale());
});
warpZoom.addEventListener('input', () => {
  state.previewScale = Number(warpZoom.value);
  state.mainFitLocked = false;
  updateWarpZoomLabel();
  applyWarpPreviewScale();
});
mainFitBtn.addEventListener('click', () => {
  if (state.image) setMainPreviewScale(fitMainPreviewScale());
});
main100Btn.addEventListener('click', () => {
  if (state.image) setMainPreviewScale(1);
});
mainZoom.addEventListener('input', () => {
  state.mainPreviewScale = Number(mainZoom.value);
  state.mainFitLocked = false;
  updateMainZoomLabel();
  applyMainPreviewScale();
});
window.addEventListener('resize', () => {
  if (state.perspective.rectified) setWarpPreviewScale(Math.min(state.previewScale, fitPreviewScale()));
  if (state.image && state.mainFitLocked) setMainPreviewScale(fitMainPreviewScale());
});

for (const el of [sensorWidthEl, sensorHeightEl, cameraHeightEl, subjectDistanceEl]) {
  el.value = state.manual[el.id] ?? '';
  el.addEventListener('input', () => {
    state.manual[el.id] = el.value;
    saveManual(state.manual);
    renderDerived();
  });
}

canvas.addEventListener('pointerdown', onPointerDown);
canvas.addEventListener('pointermove', onPointerMove);
canvas.addEventListener('pointerup', onPointerUp);
canvas.addEventListener('pointerleave', () => {
  state.hover = null;
  renderCanvas();
});
canvas.addEventListener('dblclick', () => {
  if (state.tool === 'polygon') finishPolygon();
});
canvas.addEventListener('wheel', (event) => {
  if (!state.image) return;
  event.preventDefault();
  const factor = event.deltaY < 0 ? 1.08 : 1 / 1.08;
  setMainPreviewScale(clamp(state.mainPreviewScale * factor, 0.1, 2), false);
}, { passive: false });

function setTool(tool) {
  if (!state.image) return;
  state.tool = tool;
  state.pending = [];
  if (tool === 'reference') referenceForm.classList.add('hidden');
  setStatus(toolStatus(tool));
  renderCanvas();
}

function toolStatus(tool) {
  switch (tool) {
    case 'reference': return 'Click 2 points for a known distance.';
    case 'distance': return 'Click 2 points to measure distance.';
    case 'polygon': return 'Click points to trace an object. Double-click or press Finish to close.';
    case 'perspective': return 'Click 4 corners of a plane to rectify it.';
    default: return 'Load a photo to start.';
  }
}

async function loadImage(file) {
  try {
    setStatus(`Loading ${file.name}...`);
    const [dataUrl, arrayBuffer] = await Promise.all([readAsDataURL(file), file.arrayBuffer()]);
    const img = await loadHtmlImage(dataUrl);
    state.image = img;
    state.imageName = file.name;
    state.imageSize = { width: img.naturalWidth, height: img.naturalHeight };
    state.metadata = parseExif(arrayBuffer);

    state.sourceCanvas = document.createElement('canvas');
    state.sourceCanvas.width = img.naturalWidth;
    state.sourceCanvas.height = img.naturalHeight;
    state.sourceCtx = state.sourceCanvas.getContext('2d', { willReadFrequently: true });
    state.sourceCtx.drawImage(img, 0, 0);
    state.sourceData = state.sourceCtx.getImageData(0, 0, img.naturalWidth, img.naturalHeight);

    state.tool = 'reference';
    state.pending = [];
    state.hover = null;
    state.dragging = null;
    state.reference = null;
    state.distances = [];
    state.polygons = [];
    state.perspective = { points: [], rectified: null };
    state.sequence = 1;
    state.previewScale = 1;
    state.mainPreviewScale = 1;
    state.mainFitLocked = true;

    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    rectifiedCanvas.width = 800;
    rectifiedCanvas.height = 450;
    rectifiedCtx.clearRect(0, 0, rectifiedCanvas.width, rectifiedCanvas.height);
    fitWarpBtn.disabled = true;
    downloadWarpBtn.disabled = true;
    mainFitBtn.disabled = false;
    main100Btn.disabled = false;
    mainZoom.disabled = false;
    mainZoom.value = '1';
    warpZoom.value = '1';
    updateMainZoomLabel();
    updateWarpZoomLabel();
    applyMainPreviewScale();
    applyWarpPreviewScale();

    referenceForm.classList.add('hidden');
    setStatus(toolStatus(state.tool));
    renderAll();
    setMainPreviewScale(fitMainPreviewScale());
  } catch (error) {
    console.error(error);
    setStatus(`Could not open image: ${error?.message || error}`);
  }
}

function resetAll() {
  state.tool = state.image ? 'reference' : 'idle';
  state.pending = [];
  state.hover = null;
  state.dragging = null;
  state.reference = null;
  state.distances = [];
  state.polygons = [];
  state.perspective = { points: [], rectified: null };
  state.previewScale = 1;
  state.mainPreviewScale = 1;
  state.mainFitLocked = true;
  referenceForm.classList.add('hidden');
  fitWarpBtn.disabled = true;
  downloadWarpBtn.disabled = true;
  mainFitBtn.disabled = !state.image;
  main100Btn.disabled = !state.image;
  mainZoom.disabled = !state.image;
  mainZoom.value = '1';
  warpZoom.value = '1';
  updateMainZoomLabel();
  updateWarpZoomLabel();
  applyMainPreviewScale();
  applyWarpPreviewScale();
  renderAll();
  setStatus(toolStatus(state.tool));
}

function clearCurrentTool() {
  state.pending = [];
  if (state.tool === 'reference') referenceForm.classList.add('hidden');
  if (state.tool === 'perspective') state.perspective.points = [];
  renderAll();
}

function finishCurrentShape() {
  if (state.tool === 'polygon') finishPolygon();
  if (state.tool === 'perspective') updateWarpPreview();
}

function onPointerDown(event) {
  if (!state.image) return;
  const p = toImagePoint(event);
  const hit = hitTest(p);
  if (hit) {
    state.dragging = hit;
    canvas.setPointerCapture(event.pointerId);
    return;
  }

  if (state.tool === 'reference' || state.tool === 'distance') {
    if (state.pending.length < 2) state.pending.push(p);
    if (state.tool === 'reference' && state.pending.length === 2) showReferenceForm();
    if (state.tool === 'distance' && state.pending.length === 2) commitDistance();
  } else if (state.tool === 'polygon') {
    state.pending.push(p);
  } else if (state.tool === 'perspective') {
    if (state.perspective.points.length < 4) state.perspective.points.push(p);
    if (state.perspective.points.length === 4) updateWarpPreview();
  }

  renderAll();
}

function onPointerMove(event) {
  if (!state.image) return;
  const p = toImagePoint(event);
  state.hover = p;
  if (state.dragging) {
    setDragPoint(state.dragging, p);
    renderAll();
    return;
  }
  renderCanvas();
}

function onPointerUp(event) {
  if (!state.dragging) return;
  if (state.dragging.kind === 'perspective' && state.perspective.points.length === 4) {
    updateWarpPreview();
  }
  state.dragging = null;
  try { canvas.releasePointerCapture(event.pointerId); } catch {}
  renderAll();
}

function showReferenceForm() {
  referenceForm.classList.remove('hidden');
  referenceValueEl.focus();
  setStatus('Enter the real-world distance for the reference line.');
}

function applyReference() {
  if (state.pending.length !== 2) return;
  const value = Number(referenceValueEl.value);
  const unit = referenceUnitEl.value;
  if (!Number.isFinite(value) || value <= 0) return setStatus('Enter a valid reference distance.');
  const px = distance(state.pending[0], state.pending[1]);
  state.reference = {
    points: [...state.pending],
    valueMm: toMm(value, unit),
    value,
    unit,
    px,
  };
  state.pending = [];
  referenceForm.classList.add('hidden');
  exportBtn.disabled = state.distances.length === 0 && state.polygons.length === 0;
  setStatus(`Reference set: ${formatDistance(value, unit)} over ${px.toFixed(1)} px.`);
  renderAll();
}

function commitDistance() {
  const px = distance(state.pending[0], state.pending[1]);
  const valueMm = state.reference ? px * mmPerPx() : null;
  state.distances.push({ id: `d${state.sequence++}`, points: [...state.pending], px, valueMm });
  state.pending = [];
  exportBtn.disabled = false;
  setStatus('Distance added.');
  renderAll();
}

function finishPolygon() {
  if (state.pending.length < 3) return setStatus('Need at least 3 points to trace an area.');
  const points = [...state.pending];
  const areaPx2 = polygonArea(points);
  const perimeterPx = polygonPerimeter(points);
  const areaMm2 = state.reference ? areaPx2 * mmPerPx() * mmPerPx() : null;
  state.polygons.push({ id: `p${state.sequence++}`, points, areaPx2, perimeterPx, areaMm2 });
  state.pending = [];
  exportBtn.disabled = false;
  setStatus('Polygon traced.');
  renderAll();
}

function updateWarpPreview() {
  if (state.perspective.points.length !== 4 || !state.image) {
    setStatus('Need 4 points for perspective correction.');
    return;
  }

  const pts = state.perspective.points;
  const top = distance(pts[0], pts[1]);
  const right = distance(pts[1], pts[2]);
  const bottom = distance(pts[2], pts[3]);
  const left = distance(pts[3], pts[0]);
  const planeW = clamp(Math.round((top + bottom) / 2), 120, 2200);
  const planeH = clamp(Math.round((left + right) / 2), 120, 2200);
  const rect = [
    { x: 0, y: 0 },
    { x: planeW - 1, y: 0 },
    { x: planeW - 1, y: planeH - 1 },
    { x: 0, y: planeH - 1 },
  ];

  const forward = computeHomography(pts, rect);
  const inverse = computeHomography(rect, pts);

  const corners = [
    applyHomography(forward, 0, 0),
    applyHomography(forward, state.imageSize.width - 1, 0),
    applyHomography(forward, state.imageSize.width - 1, state.imageSize.height - 1),
    applyHomography(forward, 0, state.imageSize.height - 1),
  ];
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const minX = Math.floor(Math.min(...xs));
  const minY = Math.floor(Math.min(...ys));
  const maxX = Math.ceil(Math.max(...xs));
  const maxY = Math.ceil(Math.max(...ys));
  const outW = clamp(maxX - minX + 1, 120, 8000);
  const outH = clamp(maxY - minY + 1, 120, 8000);

  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  const imgData = outCtx.createImageData(outW, outH);
  const data = imgData.data;

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const warped = { x: x + minX, y: y + minY };
      const s = applyHomography(inverse, warped.x, warped.y);
      const rgba = sampleBilinear(state.sourceData, s.x, s.y);
      const i = (y * outW + x) * 4;
      data[i] = rgba[0];
      data[i + 1] = rgba[1];
      data[i + 2] = rgba[2];
      data[i + 3] = rgba[3];
    }
  }

  outCtx.putImageData(imgData, 0, 0);
  state.perspective.rectified = out;
  rectifiedCanvas.width = outW;
  rectifiedCanvas.height = outH;
  rectifiedCtx.clearRect(0, 0, outW, outH);
  rectifiedCtx.drawImage(out, 0, 0);
  warpBtn.disabled = false;
  downloadWarpBtn.disabled = false;
  fitWarpBtn.disabled = false;
  setWarpPreviewScale(fitPreviewScale());
  setStatus('Perspective preview updated for the whole photo.');
  renderAll();
}

function downloadWarp() {
  if (!state.perspective.rectified) return;
  const a = document.createElement('a');
  a.href = state.perspective.rectified.toDataURL('image/png');
  a.download = `${baseName(state.imageName)}-rectified.png`;
  a.click();
}

function setWarpPreviewScale(scale) {
  const next = clamp(scale, 0.1, 2);
  state.previewScale = next;
  warpZoom.value = String(next);
  updateWarpZoomLabel();
  applyWarpPreviewScale();
}

function fitPreviewScale() {
  if (!state.perspective.rectified) return 1;
  const w = rectifiedViewport.clientWidth || 1;
  const h = rectifiedViewport.clientHeight || 1;
  return clamp(Math.min(w / state.perspective.rectified.width, h / state.perspective.rectified.height, 1), 0.1, 1);
}

function applyWarpPreviewScale() {
  if (!state.perspective.rectified) return;
  rectifiedCanvas.style.width = `${Math.round(state.perspective.rectified.width * state.previewScale)}px`;
  rectifiedCanvas.style.height = `${Math.round(state.perspective.rectified.height * state.previewScale)}px`;
}

function updateWarpZoomLabel() {
  warpZoomValue.textContent = `${Math.round(state.previewScale * 100)}%`;
}

function setMainPreviewScale(scale, lockFit = true) {
  const next = clamp(scale, 0.1, 2);
  state.mainPreviewScale = next;
  state.mainFitLocked = lockFit;
  mainZoom.value = String(next);
  updateMainZoomLabel();
  applyMainPreviewScale();
}

function fitMainPreviewScale() {
  if (!state.image) return 1;
  const w = mainViewport.clientWidth || 1;
  const h = mainViewport.clientHeight || 1;
  return clamp(Math.min(w / state.imageSize.width, h / state.imageSize.height, 1), 0.1, 1);
}

function applyMainPreviewScale() {
  if (!state.image) return;
  canvas.style.width = `${Math.round(state.imageSize.width * state.mainPreviewScale)}px`;
  canvas.style.height = `${Math.round(state.imageSize.height * state.mainPreviewScale)}px`;
}

function updateMainZoomLabel() {
  mainZoomValue.textContent = `${Math.round(state.mainPreviewScale * 100)}%`;
}

function renderAll() {
  renderMetadata();
  renderDerived();
  renderMeasurements();
  renderScaleInfo();
  renderCanvas();
  renderWarpCanvas();
}

function renderMetadata() {
  const meta = state.metadata || {};
  const items = [
    ['File', state.imageName || '—'],
    ['Image size', state.imageSize.width ? `${state.imageSize.width} × ${state.imageSize.height} px` : '—'],
    ['Camera', [meta.make, meta.model].filter(Boolean).join(' ') || '—'],
    ['Lens', meta.lensModel || '—'],
    ['Focal length', meta.focalLength ? `${meta.focalLength} mm` : '—'],
    ['35mm equiv.', meta.focalLength35 ? `${meta.focalLength35} mm` : '—'],
    ['Aperture', meta.fNumber ? `f/${meta.fNumber}` : '—'],
  ];
  metadataEl.innerHTML = items.map(([k, v]) => `<div class="item"><strong>${escapeHtml(k)}</strong><div class="sub">${escapeHtml(String(v))}</div></div>`).join('');
}

function renderDerived() {
  const widthMm = num(sensorWidthEl.value);
  const heightMm = num(sensorHeightEl.value);
  const focal = state.metadata.focalLength ? Number(state.metadata.focalLength) : 0;
  const rows = [];
  if (widthMm && state.imageSize.width) rows.push(['Pixel pitch', `${(widthMm / state.imageSize.width).toFixed(4)} mm/px`]);
  if (widthMm && heightMm && focal) {
    rows.push(['Horizontal FOV', `${((2 * Math.atan(widthMm / (2 * focal))) * 180 / Math.PI).toFixed(1)}°`]);
    rows.push(['Vertical FOV', `${((2 * Math.atan(heightMm / (2 * focal))) * 180 / Math.PI).toFixed(1)}°`]);
  }
  if (state.reference) rows.push(['Reference scale', `${mmPerPx().toFixed(4)} mm/px`]);
  if (num(subjectDistanceEl.value) && widthMm && focal) {
    const fov = 2 * Math.atan(widthMm / (2 * focal));
    const sceneWidth = 2 * num(subjectDistanceEl.value) * Math.tan(fov / 2);
    rows.push(['Scene width @ distance', `${sceneWidth.toFixed(0)} mm`]);
  }
  if (num(cameraHeightEl.value)) rows.push(['Camera height', `${cameraHeightEl.value} (user)`]);
  derivedStatsEl.innerHTML = rows.length
    ? rows.map(([k, v]) => `<div class="item"><strong>${escapeHtml(k)}</strong><div class="sub">${escapeHtml(v)}</div></div>`).join('')
    : `<div class="item muted">Optional sensor/lens inputs appear here.</div>`;
}

function renderMeasurements() {
  const items = [];
  for (const d of state.distances) {
    const val = state.reference ? fromMm(d.valueMm, preferredUnit()).value : d.px;
    const unit = state.reference ? preferredUnit() : 'px';
    items.push(`<div class="item"><div class="label">Distance ${escapeHtml(d.id)}</div><div class="sub">${val.toFixed(2)} ${unit} • ${d.px.toFixed(1)} px</div></div>`);
  }
  for (const p of state.polygons) {
    const area = state.reference ? `${fromMm2(p.areaMm2, preferredAreaUnit()).value.toFixed(2)} ${preferredAreaUnit().replace('2', '²')}` : `${p.areaPx2.toFixed(1)} px²`;
    items.push(`<div class="item"><div class="label">Area ${escapeHtml(p.id)}</div><div class="sub">${area} • perimeter ${p.perimeterPx.toFixed(1)} px</div></div>`);
  }
  measurementsEl.innerHTML = items.length ? items.join('') : `<div class="item muted">No distances or areas yet.</div>`;
}

function renderScaleInfo() {
  if (!state.reference) {
    scaleInfoEl.textContent = state.image ? 'Mark a reference line first.' : 'Load a photo to start.';
    return;
  }
  scaleInfoEl.textContent = `Scale: 1 px = ${mmPerPx().toFixed(4)} mm`;
}

function renderCanvas() {
  if (!state.image) {
    canvas.style.width = '100%';
    canvas.style.height = 'auto';
    ctx.clearRect(0, 0, canvas.width || 1, canvas.height || 1);
    ctx.fillStyle = '#09101d';
    ctx.fillRect(0, 0, canvas.width || 1200, canvas.height || 800);
    ctx.fillStyle = '#93a4c3';
    ctx.font = '28px sans-serif';
    ctx.fillText('Load a photo to begin', 40, 80);
    return;
  }

  applyMainPreviewScale();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(state.image, 0, 0, canvas.width, canvas.height);

  if (state.reference) drawLine(state.reference.points, '#7ee7c8', `Ref ${state.reference.value} ${state.reference.unit}`);
  state.distances.forEach((d, i) => drawLine(d.points, '#6ea8fe', `D${i + 1}: ${state.reference ? fromMm(d.valueMm, preferredUnit()).value.toFixed(2) + ' ' + preferredUnit() : d.px.toFixed(1) + ' px'}`));
  state.polygons.forEach((p, i) => drawPolygon(p.points, '#ffcf5c', `A${i + 1}: ${state.reference ? fromMm2(p.areaMm2, 'mm2').value.toFixed(2) + ' mm²' : p.areaPx2.toFixed(1) + ' px²'}`));
  if (state.perspective.points.length) drawPolygon(state.perspective.points, '#ff7d7d', 'Plane', true);

  if (state.pending.length) {
    drawPending();
  }

  // handles
  if (state.reference) drawPoints(state.reference.points, '#7ee7c8');
  state.distances.forEach((d) => drawPoints(d.points, '#6ea8fe'));
  state.polygons.forEach((p) => drawPoints(p.points, '#ffcf5c'));
  drawPoints(state.perspective.points, '#ff7d7d');
  drawPoints(state.pending, '#ffffff');
}

function renderWarpCanvas() {
  if (!state.perspective.rectified) {
    rectifiedCtx.clearRect(0, 0, rectifiedCanvas.width, rectifiedCanvas.height);
    rectifiedCanvas.style.width = '100%';
    rectifiedCanvas.style.height = 'auto';
    rectifiedCtx.fillStyle = '#09101d';
    rectifiedCtx.fillRect(0, 0, rectifiedCanvas.width, rectifiedCanvas.height);
    rectifiedCtx.fillStyle = '#93a4c3';
    rectifiedCtx.font = '20px sans-serif';
    rectifiedCtx.fillText('No rectified preview yet', 24, 36);
    return;
  }
  rectifiedCtx.clearRect(0, 0, rectifiedCanvas.width, rectifiedCanvas.height);
  rectifiedCtx.drawImage(state.perspective.rectified, 0, 0);
  applyWarpPreviewScale();
}

function drawLine(points, color, label) {
  if (points.length < 2) return;
  const [a, b] = points;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  drawLabel(midPoint(a, b), label, color);
  ctx.restore();
}

function drawPolygon(points, color, label, openOnly = false) {
  if (points.length < 2) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color + '22';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  if (!openOnly && points.length >= 3) ctx.closePath();
  ctx.stroke();
  if (!openOnly && points.length >= 3) ctx.fill();
  if (points.length >= 3) drawLabel(polygonCentroid(points), label, color);
  ctx.restore();
}

function drawPending() {
  ctx.save();
  ctx.strokeStyle = '#ffffff';
  ctx.setLineDash([8, 8]);
  ctx.lineWidth = 2;
  const pts = state.pending;
  for (let i = 0; i < pts.length - 1; i++) {
    ctx.beginPath();
    ctx.moveTo(pts[i].x, pts[i].y);
    ctx.lineTo(pts[i + 1].x, pts[i + 1].y);
    ctx.stroke();
  }
  if (state.hover && pts.length) {
    ctx.beginPath();
    ctx.moveTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    ctx.lineTo(state.hover.x, state.hover.y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPoints(points, color) {
  for (const p of points) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(p.x, p.y, HANDLE_R, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#08111d';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
}

function drawLabel(point, text, color) {
  ctx.save();
  ctx.font = 'bold 16px Inter, sans-serif';
  const padX = 8;
  const width = ctx.measureText(text).width + padX * 2;
  const x = clamp(point.x + 12, 8, canvas.width - width - 8);
  const y = clamp(point.y - 22, 22, canvas.height - 10);
  ctx.fillStyle = 'rgba(3, 10, 18, 0.82)';
  roundRect(ctx, x, y - 18, width, 26, 8);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.fillText(text, x + padX, y);
  ctx.restore();
}

function hitTest(p) {
  const all = [];
  if (state.reference) state.reference.points.forEach((pt, i) => all.push({ kind: 'reference', index: i, point: pt }));
  state.distances.forEach((d, di) => d.points.forEach((pt, pi) => all.push({ kind: 'distance', di, pi, point: pt })));
  state.polygons.forEach((poly, oi) => poly.points.forEach((pt, pi) => all.push({ kind: 'polygon', oi, pi, point: pt })));
  state.perspective.points.forEach((pt, i) => all.push({ kind: 'perspective', index: i, point: pt }));
  for (let i = state.pending.length - 1; i >= 0; i--) all.push({ kind: 'pending', index: i, point: state.pending[i] });

  let best = null;
  let bestD = HIT_R;
  for (const item of all) {
    const d = distance(p, item.point);
    if (d <= bestD) { best = item; bestD = d; }
  }
  return best;
}

function setDragPoint(hit, p) {
  p = clampPoint(p);
  if (hit.kind === 'reference') state.reference.points[hit.index] = p;
  else if (hit.kind === 'distance') state.distances[hit.di].points[hit.pi] = p;
  else if (hit.kind === 'polygon') state.polygons[hit.oi].points[hit.pi] = p;
  else if (hit.kind === 'perspective') state.perspective.points[hit.index] = p;
  else if (hit.kind === 'pending') state.pending[hit.index] = p;
  recalcDerivedGeometry();
}

function recalcDerivedGeometry() {
  if (state.reference && state.reference.points.length === 2) {
    state.reference.px = distance(state.reference.points[0], state.reference.points[1]);
  }
  for (const d of state.distances) {
    d.px = distance(d.points[0], d.points[1]);
    d.valueMm = state.reference ? d.px * mmPerPx() : null;
  }
  for (const p of state.polygons) {
    p.areaPx2 = polygonArea(p.points);
    p.perimeterPx = polygonPerimeter(p.points);
    p.areaMm2 = state.reference ? p.areaPx2 * mmPerPx() * mmPerPx() : null;
  }
  if (state.perspective.points.length === 4) {
    warpBtn.disabled = false;
  }
  exportBtn.disabled = state.distances.length === 0 && state.polygons.length === 0;
  renderAll();
}

function mmPerPx() {
  return state.reference ? state.reference.valueMm / state.reference.px : 0;
}

function preferredUnit() {
  return referenceUnitEl.value || 'mm';
}

function preferredAreaUnit() {
  const unit = preferredUnit();
  return unit === 'cm' ? 'cm2' : unit === 'm' ? 'm2' : unit === 'in' ? 'in2' : 'mm2';
}

function polygonArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function polygonPerimeter(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) sum += distance(points[i], points[(i + 1) % points.length]);
  return sum;
}

function polygonCentroid(points) {
  let x = 0, y = 0;
  for (const p of points) { x += p.x; y += p.y; }
  return { x: x / points.length, y: y / points.length };
}

function drawPreviewLabel() {}

function exportCsv() {
  const rows = [['type', 'id', 'value', 'unit', 'pixels']];
  for (const d of state.distances) rows.push(['distance', d.id, state.reference ? fromMm(d.valueMm, preferredUnit()).value.toFixed(3) : d.px.toFixed(3), state.reference ? preferredUnit() : 'px', d.px.toFixed(2)]);
  for (const p of state.polygons) rows.push(['area', p.id, state.reference ? fromMm2(p.areaMm2, preferredAreaUnit()).value.toFixed(3) : p.areaPx2.toFixed(3), state.reference ? preferredAreaUnit() : 'px2', p.areaPx2.toFixed(2)]);
  const csv = rows.map((r) => r.map(csvCell).join(',')).join('\n');
  downloadText(csv, `${baseName(state.imageName)}-measurements.csv`, 'text/csv');
}

function downloadText(text, filename, mime) {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function readAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function loadHtmlImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function csvCell(value) {
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function clampPoint(p) { return { x: clamp(p.x, 0, canvas.width), y: clamp(p.y, 0, canvas.height) }; }
function toImagePoint(event) { const r = canvas.getBoundingClientRect(); return { x: ((event.clientX - r.left) / r.width) * canvas.width, y: ((event.clientY - r.top) / r.height) * canvas.height }; }
function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }
function midPoint(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
function num(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }
function toMm(value, unit) { return unit === 'cm' ? value * 10 : unit === 'm' ? value * 1000 : unit === 'in' ? value * 25.4 : value; }
function fromMm(mm, unit) { return unit === 'cm' ? { value: mm / 10, unit: 'cm' } : unit === 'm' ? { value: mm / 1000, unit: 'm' } : unit === 'in' ? { value: mm / 25.4, unit: 'in' } : { value: mm, unit: 'mm' }; }
function fromMm2(mm2, unit) { return unit === 'cm2' ? { value: mm2 / 100, unit: 'cm²' } : unit === 'm2' ? { value: mm2 / 1e6, unit: 'm²' } : unit === 'in2' ? { value: mm2 / (25.4 * 25.4), unit: 'in²' } : { value: mm2, unit: 'mm²' }; }
function formatDistance(value, unit) { return `${Number(value).toFixed(3).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1')} ${unit}`; }
function setStatus(text) { statusEl.textContent = text; }

function loadManual() { try { return JSON.parse(localStorage.getItem('photomeasure-manual') || '{}'); } catch { return {}; } }
function saveManual(data) { localStorage.setItem('photomeasure-manual', JSON.stringify(data)); }
function syncManualInputs() {
  sensorWidthEl.value = state.manual.sensorWidth || '';
  sensorHeightEl.value = state.manual.sensorHeight || '';
  cameraHeightEl.value = state.manual.cameraHeight || '';
  subjectDistanceEl.value = state.manual.subjectDistance || '';
}

function readAscii(view, offset, length) { let s = ''; for (let i = 0; i < length; i++) s += String.fromCharCode(view.getUint8(offset + i)); return s; }
function parseExif(buffer) {
  const view = new DataView(buffer);
  if (view.getUint16(0, false) !== 0xffd8) return {};
  let offset = 2;
  while (offset < view.byteLength) {
    if (view.getUint8(offset) !== 0xff) break;
    const marker = view.getUint8(offset + 1);
    const length = view.getUint16(offset + 2, false);
    if (marker === 0xe1 && readAscii(view, offset + 4, 6) === 'Exif\0\0') return parseTiff(view, offset + 10);
    offset += 2 + length;
  }
  return {};
}
function parseTiff(view, tiffStart) {
  const little = readAscii(view, tiffStart, 2) === 'II';
  if (view.getUint16(tiffStart + 2, little) !== 42) return {};
  const ifd0 = tiffStart + view.getUint32(tiffStart + 4, little);
  const tags = {};
  const exifPtr = readIfd(view, tiffStart, ifd0, little, tags);
  if (exifPtr) readIfd(view, tiffStart, tiffStart + exifPtr, little, tags);
  return normalizeExif(tags);
}
function readIfd(view, tiffStart, ifdStart, little, tags) {
  const count = view.getUint16(ifdStart, little);
  let exifPtr = 0;
  for (let i = 0; i < count; i++) {
    const entry = ifdStart + 2 + i * 12;
    const tag = view.getUint16(entry, little);
    const type = view.getUint16(entry + 2, little);
    const n = view.getUint32(entry + 4, little);
    const valOff = entry + 8;
    const value = readExifValue(view, tiffStart, type, n, valOff, little);
    tags[tag] = value;
    if (tag === 0x8769) exifPtr = Number(value) || 0;
  }
  return exifPtr;
}
function readExifValue(view, tiffStart, type, count, valueOffset, little) {
  const sizeMap = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
  const size = sizeMap[type] || 1;
  const total = size * count;
  const offset = total <= 4 ? valueOffset : tiffStart + view.getUint32(valueOffset, little);
  const one = (idx) => {
    const o = offset + idx * size;
    switch (type) {
      case 1:
      case 7: return view.getUint8(o);
      case 2: return readAscii(view, o, count).replace(/\0+$/, '');
      case 3: return view.getUint16(o, little);
      case 4: return view.getUint32(o, little);
      case 5: return view.getUint32(o, little) / view.getUint32(o + 4, little);
      case 9: return view.getInt32(o, little);
      case 10: return view.getInt32(o, little) / view.getInt32(o + 4, little);
      default: return null;
    }
  };
  if (count === 1) return one(0);
  if (type === 2) return one(0);
  return Array.from({ length: count }, (_, i) => one(i));
}
function normalizeExif(tags) {
  return {
    make: tags[0x010f] || null,
    model: tags[0x0110] || null,
    lensModel: tags[0xa434] || null,
    orientation: tags[0x0112] || null,
    focalLength: tags[0x920a] ? round1(rational(tags[0x920a])) : null,
    fNumber: tags[0x829d] ? round1(rational(tags[0x829d])) : null,
    focalLength35: tags[0xa405] || null,
  };
}
function rational(v) { return Array.isArray(v) ? rational(v[0]) : typeof v === 'number' ? v : 0; }
function round1(v) { return Math.round(v * 10) / 10; }

function baseName(name) { return (name || 'photomeasure').replace(/\.[^.]+$/, ''); }
function escapeHtml(str) { return String(str).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;'); }

function computeHomography(src, dst) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const X = dst[i].x;
    const Y = dst[i].y;
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); b.push(X);
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); b.push(Y);
  }
  const h = solveLinearSystem(A, b);
  return [...h, 1];
}
function applyHomography(H, x, y) {
  const d = H[6] * x + H[7] * y + H[8];
  return { x: (H[0] * x + H[1] * y + H[2]) / d, y: (H[3] * x + H[4] * y + H[5]) / d };
}
function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const div = M[col][col] || 1e-12;
    for (let c = col; c <= n; c++) M[col][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  return M.map((r) => r[n]);
}
function sampleBilinear(imageData, x, y) {
  const { width, height, data } = imageData;
  if (x < 0 || y < 0 || x >= width - 1 || y >= height - 1) return [0, 0, 0, 0];
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = x0 + 1, y1 = y0 + 1;
  const dx = x - x0, dy = y - y0;
  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;
  const out = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    const v = data[i00 + c] * (1 - dx) * (1 - dy) + data[i10 + c] * dx * (1 - dy) + data[i01 + c] * (1 - dx) * dy + data[i11 + c] * dx * dy;
    out[c] = v;
  }
  return out;
}
