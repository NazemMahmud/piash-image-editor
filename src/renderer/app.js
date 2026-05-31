const { ipcRenderer } = require('electron');

// === Layer ===
class Layer {
  constructor(w, h, name) {
    this.name = name;
    this.visible = true;
    this.canvas = document.createElement('canvas');
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx = this.canvas.getContext('2d');
  }
  resize(newW, newH, ox, oy) {
    const t = document.createElement('canvas');
    t.width = this.canvas.width; t.height = this.canvas.height;
    t.getContext('2d').drawImage(this.canvas, 0, 0);
    this.canvas.width = newW; this.canvas.height = newH;
    this.ctx.drawImage(t, ox, oy);
  }
  clear() { this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); }
}

// === Main App ===
class PaintApp {
  constructor() {
    this.displayCanvas = document.getElementById('paint-canvas');
    this.displayCtx = this.displayCanvas.getContext('2d');
    this.gridCanvas = document.getElementById('grid-canvas');
    this.gridCtx = this.gridCanvas.getContext('2d');
    this.canvasWrapper = document.getElementById('canvas-wrapper');
    this.canvasContainer = document.getElementById('canvas-container');

    this.canvasWidth = 800;
    this.canvasHeight = 600;
    this.zoom = 1;
    this.currentTool = 'select';
    this.currentFilePath = null;

    // Layers
    this.layers = [];
    this.activeLayerIndex = 0;

    // History
    this.history = [];
    this.historyIndex = -1;
    this.maxHistory = 50;

    // Selection
    this.selection = null;
    this.selectionActive = false;
    this.isDragging = false;
    this.isSelecting = false;
    this.dragStart = { x: 0, y: 0 };
    this.selectionStart = { x: 0, y: 0 };
    this.lassoPoints = [];
    this.isLassoing = false;
    this.floatingSelection = null;

    // Drawing
    this.isDrawing = false;
    this.drawStart = { x: 0, y: 0 };
    this.lastPoint = null;

    // Tool settings
    this.brushSize = 5;
    this.brushOpacity = 1;
    this.strokeColor = '#000000';
    this.fillColor = '#ffffff';
    this.shapeStrokeWidth = 2;
    this.shapeFill = false;
    this.fillTolerance = 32;

    // Text settings
    this.textFont = 'Arial';
    this.textSize = 24;
    this.textBold = false;
    this.textItalic = false;
    this.activeTextInput = null;

    // View state
    this.showGrid = false;
    this.gridSize = 20;
    this.showRulers = false;
    this.showTransparency = false;
    this.theme = 'dark';

    // Pan
    this.isPanning = false;
    this.panStart = { x: 0, y: 0 };
    this.scrollStart = { x: 0, y: 0 };
    this._spaceDown = false;

    this.init();
  }

  get activeLayer() { return this.layers[this.activeLayerIndex]; }

  async init() {
    this.setCanvasSize(this.canvasWidth, this.canvasHeight);
    const bg = new Layer(this.canvasWidth, this.canvasHeight, 'Background');
    bg.ctx.fillStyle = '#ffffff';
    bg.ctx.fillRect(0, 0, this.canvasWidth, this.canvasHeight);
    this.layers.push(bg);
    this.compositeAndDisplay();
    this.saveState();
    this.renderLayerPanel();

    await this.loadFonts();
    this.bindTools();
    this.bindCanvasEvents();
    this.bindIPC();
    this.bindDialogs();
    this.bindKeyboard();
    this.bindOptionsBar();
    this.bindColorPicker();
    this.bindLayerPanel();
    this.bindViewToggles();
    this.bindExportDialog();
    this.bindBatchResize();
    this.bindCanvasResizeHandles();
    this.bindDragDrop();
    this.updateInfo();
  }

  // === Canvas ===

  setCanvasSize(w, h) {
    this.canvasWidth = w;
    this.canvasHeight = h;
    this.displayCanvas.width = w;
    this.displayCanvas.height = h;
    this.gridCanvas.width = w;
    this.gridCanvas.height = h;
    this.applyZoom();
    this.updateInfo();
  }

  applyZoom() {
    const w = Math.round(this.canvasWidth * this.zoom);
    const h = Math.round(this.canvasHeight * this.zoom);
    this.displayCanvas.style.width = w + 'px';
    this.displayCanvas.style.height = h + 'px';
    this.gridCanvas.style.width = w + 'px';
    this.gridCanvas.style.height = h + 'px';
    this.canvasWrapper.style.width = w + 'px';
    this.canvasWrapper.style.height = h + 'px';
    this.updateInfo();
    if (this.showGrid) this.drawGrid();
    if (this.showRulers) this.drawRulers();
  }

  updateInfo() {
    document.getElementById('canvas-info').textContent = `${this.canvasWidth} x ${this.canvasHeight}`;
    const zi = document.getElementById('zoom-input');
    if (zi && document.activeElement !== zi) zi.value = Math.round(this.zoom * 100);
  }

  compositeAndDisplay() {
    this.displayCtx.clearRect(0, 0, this.canvasWidth, this.canvasHeight);
    if (!this.showTransparency) {
      this.displayCtx.fillStyle = '#ffffff';
      this.displayCtx.fillRect(0, 0, this.canvasWidth, this.canvasHeight);
    }
    for (const layer of this.layers) {
      if (layer.visible) this.displayCtx.drawImage(layer.canvas, 0, 0);
    }
  }

  // === History ===

  saveState() {
    if (this.historyIndex < this.history.length - 1) {
      this.history = this.history.slice(0, this.historyIndex + 1);
    }
    const snap = {
      width: this.canvasWidth, height: this.canvasHeight,
      layers: this.layers.map(l => ({
        name: l.name, visible: l.visible,
        data: l.ctx.getImageData(0, 0, this.canvasWidth, this.canvasHeight),
      })),
      activeLayerIndex: this.activeLayerIndex,
    };
    this.history.push(snap);
    if (this.history.length > this.maxHistory) this.history.shift();
    else this.historyIndex++;
  }

  undo() { if (this.historyIndex > 0) { this.historyIndex--; this.restoreState(this.history[this.historyIndex]); } }
  redo() { if (this.historyIndex < this.history.length - 1) { this.historyIndex++; this.restoreState(this.history[this.historyIndex]); } }

  restoreState(s) {
    this.setCanvasSize(s.width, s.height);
    this.layers = s.layers.map(d => {
      const l = new Layer(s.width, s.height, d.name);
      l.visible = d.visible;
      l.ctx.putImageData(d.data, 0, 0);
      return l;
    });
    this.activeLayerIndex = Math.min(s.activeLayerIndex, this.layers.length - 1);
    this.compositeAndDisplay();
    this.clearSelection();
    this.renderLayerPanel();
  }

  // === Tools ===

  bindTools() {
    const map = {
      'tool-select':'select','tool-rect-select':'rect-select','tool-lasso':'lasso',
      'tool-brush':'brush','tool-eraser':'eraser','tool-fill':'fill','tool-eyedropper':'eyedropper',
      'tool-line':'line','tool-rect':'rect','tool-ellipse':'ellipse','tool-arrow':'arrow',
      'tool-text':'text',
    };
    Object.entries(map).forEach(([id, t]) => document.getElementById(id).addEventListener('click', () => this.setTool(t)));

    document.getElementById('btn-open').addEventListener('click', () => ipcRenderer.send('open-file'));
    document.getElementById('btn-crop').addEventListener('click', () => this.cropToSelection());
    document.getElementById('btn-resize').addEventListener('click', () => this.showResizeDialog());
    document.getElementById('btn-flip-h').addEventListener('click', () => this.flipSelection('horizontal'));
    document.getElementById('btn-flip-v').addEventListener('click', () => this.flipSelection('vertical'));
    document.getElementById('btn-rotate-cw').addEventListener('click', () => this.rotateSelection(90));
    document.getElementById('btn-rotate-ccw').addEventListener('click', () => this.rotateSelection(-90));
    document.getElementById('btn-paste-image').addEventListener('click', () => this.pasteFromClipboard());
  }

  setTool(tool) {
    this.commitText();
    this.currentTool = tool;
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
    const btnMap = {
      'select':'tool-select','rect-select':'tool-rect-select','lasso':'tool-lasso',
      'brush':'tool-brush','eraser':'tool-eraser','fill':'tool-fill','eyedropper':'tool-eyedropper',
      'line':'tool-line','rect':'tool-rect','ellipse':'tool-ellipse','arrow':'tool-arrow',
      'text':'tool-text',
    };
    if (btnMap[tool]) document.getElementById(btnMap[tool]).classList.add('active');

    const isDraw = ['brush','eraser'].includes(tool);
    const isShape = ['line','rect','ellipse','arrow'].includes(tool);
    document.getElementById('brush-options').style.display = isDraw ? 'flex' : 'none';
    document.getElementById('shape-options').style.display = isShape ? 'flex' : 'none';
    document.getElementById('text-options').style.display = tool === 'text' ? 'flex' : 'none';
    document.getElementById('fill-options').style.display = tool === 'fill' ? 'flex' : 'none';

    if (tool === 'select') this.displayCanvas.style.cursor = 'default';
    else if (tool === 'eyedropper') this.displayCanvas.style.cursor = 'crosshair';
    else this.displayCanvas.style.cursor = 'crosshair';
  }

  // === Options Bar ===

  bindOptionsBar() {
    const bSize = document.getElementById('brush-size');
    const bSizeV = document.getElementById('brush-size-val');
    const bOp = document.getElementById('brush-opacity');
    const bOpV = document.getElementById('brush-opacity-val');
    const sSW = document.getElementById('shape-stroke-width');
    const sSWV = document.getElementById('shape-stroke-val');
    const sFill = document.getElementById('shape-fill-check');
    const fTol = document.getElementById('fill-tolerance');
    const fTolV = document.getElementById('fill-tolerance-val');

    bSize.addEventListener('input', () => { this.brushSize = +bSize.value; bSizeV.textContent = this.brushSize; });
    bOp.addEventListener('input', () => { this.brushOpacity = +bOp.value / 100; bOpV.textContent = bOp.value + '%'; });
    sSW.addEventListener('input', () => { this.shapeStrokeWidth = +sSW.value; sSWV.textContent = this.shapeStrokeWidth; });
    sFill.addEventListener('change', () => { this.shapeFill = sFill.checked; });
    fTol.addEventListener('input', () => { this.fillTolerance = +fTol.value; fTolV.textContent = this.fillTolerance; });

    // Text options
    const tSize = document.getElementById('text-size');
    tSize.addEventListener('input', () => { this.textSize = +tSize.value; });
    document.getElementById('text-bold').addEventListener('click', (e) => {
      this.textBold = !this.textBold;
      e.currentTarget.classList.toggle('active', this.textBold);
    });
    document.getElementById('text-italic').addEventListener('click', (e) => {
      this.textItalic = !this.textItalic;
      e.currentTarget.classList.toggle('active', this.textItalic);
    });
    document.getElementById('text-font').addEventListener('change', (e) => { this.textFont = e.target.value; });
  }

  // === Color ===

  bindColorPicker() {
    const sEl = document.getElementById('stroke-color');
    const fEl = document.getElementById('fill-color');
    sEl.addEventListener('input', () => { this.strokeColor = sEl.value; });
    fEl.addEventListener('input', () => { this.fillColor = fEl.value; });
    document.querySelectorAll('.swatch').forEach(sw => {
      sw.addEventListener('click', () => { this.strokeColor = sw.dataset.color; sEl.value = sw.dataset.color; });
      sw.addEventListener('contextmenu', (e) => { e.preventDefault(); this.fillColor = sw.dataset.color; fEl.value = sw.dataset.color; });
    });
  }

  // === Fonts ===

  async loadFonts() {
    const fonts = await ipcRenderer.invoke('get-system-fonts');
    const sel = document.getElementById('text-font');
    fonts.forEach(f => {
      const opt = document.createElement('option');
      opt.value = f; opt.textContent = f;
      opt.style.fontFamily = f;
      sel.appendChild(opt);
    });
    this.textFont = fonts[0] || 'Arial';
  }

  // === Canvas Events ===

  bindCanvasEvents() {
    this.displayCanvas.addEventListener('mousedown', e => this.onMouseDown(e));
    this.displayCanvas.addEventListener('mousemove', e => this.onMouseMove(e));
    this.displayCanvas.addEventListener('mouseup', e => this.onMouseUp(e));
    this.displayCanvas.addEventListener('mouseleave', e => { if (this.isDrawing || this.isSelecting || this.isLassoing) this.onMouseUp(e); });

    this.canvasContainer.addEventListener('wheel', (e) => {
      if (e.metaKey || e.ctrlKey) { e.preventDefault(); e.deltaY < 0 ? this.zoomIn() : this.zoomOut(); }
    }, { passive: false });

    // Middle-click pan
    this.canvasContainer.addEventListener('mousedown', e => {
      if (e.button === 1) { e.preventDefault(); this.startPan(e); }
    });
    window.addEventListener('mousemove', e => { if (this.isPanning) this.doPan(e); });
    window.addEventListener('mouseup', () => { if (this.isPanning) this.endPan(); });
  }

  startPan(e) {
    this.isPanning = true;
    this.panStart = { x: e.clientX, y: e.clientY };
    this.scrollStart = { x: this.canvasContainer.scrollLeft, y: this.canvasContainer.scrollTop };
    this.canvasContainer.style.cursor = 'grabbing';
  }
  doPan(e) {
    this.canvasContainer.scrollLeft = this.scrollStart.x - (e.clientX - this.panStart.x);
    this.canvasContainer.scrollTop = this.scrollStart.y - (e.clientY - this.panStart.y);
  }
  endPan() { this.isPanning = false; this.canvasContainer.style.cursor = ''; }

  getCanvasPos(e) {
    const r = this.displayCanvas.getBoundingClientRect();
    return { x: Math.round((e.clientX - r.left) / this.zoom), y: Math.round((e.clientY - r.top) / this.zoom) };
  }

  onMouseDown(e) {
    if (e.button !== 0) return;
    const pos = this.getCanvasPos(e);

    if (this._spaceDown) { this.startPan(e); return; }

    const tool = this.currentTool;

    // If there's a floating selection, handle drag/commit regardless of tool
    if (this.floatingSelection) {
      if (this.isInsideFloating(pos)) {
        this.isDragging = true;
        this.dragStart = { x: pos.x - this.floatingSelection.x, y: pos.y - this.floatingSelection.y };
        return;
      } else {
        this.commitFloating();
      }
    }

    // If there's an active selection and user clicks inside it, lift it as floating
    if (this.selectionActive && this.selection && (tool === 'select' || tool === 'rect-select' || tool === 'lasso')) {
      if (pos.x >= this.selection.x && pos.x <= this.selection.x + this.selection.width &&
          pos.y >= this.selection.y && pos.y <= this.selection.y + this.selection.height) {
        this.createFloatingFromSelection(true);
        this.isDragging = true;
        this.dragStart = { x: pos.x - this.floatingSelection.x, y: pos.y - this.floatingSelection.y };
        return;
      }
    }

    if (tool === 'select') {
      this.clearSelection();
    } else if (tool === 'rect-select') {
      this.isSelecting = true; this.selectionStart = pos;
      this.selection = { x: pos.x, y: pos.y, width: 0, height: 0 };
    } else if (tool === 'lasso') {
      this.isLassoing = true; this.lassoPoints = [pos];
    } else if (tool === 'brush' || tool === 'eraser') {
      this.isDrawing = true; this.lastPoint = pos; this.drawBrushStroke(pos, pos);
    } else if (['line','rect','ellipse','arrow'].includes(tool)) {
      this.isDrawing = true; this.drawStart = pos;
    } else if (tool === 'fill') {
      this.floodFill(pos.x, pos.y);
    } else if (tool === 'eyedropper') {
      this.pickColor(pos.x, pos.y);
    } else if (tool === 'text') {
      this.startText(pos);
    }
  }

  onMouseMove(e) {
    const pos = this.getCanvasPos(e);
    if (this.isPanning) return;

    if (this.isDragging && this.floatingSelection) {
      this.floatingSelection.x = pos.x - this.dragStart.x;
      this.floatingSelection.y = pos.y - this.dragStart.y;
      this.compositeAndDisplay(); this.drawFloatingOverlay();
    } else if (this.isSelecting) {
      const x = Math.min(this.selectionStart.x, pos.x), y = Math.min(this.selectionStart.y, pos.y);
      this.selection = { x, y, width: Math.abs(pos.x - this.selectionStart.x), height: Math.abs(pos.y - this.selectionStart.y) };
      this.compositeAndDisplay(); this.drawSelectionOverlay();
    } else if (this.isLassoing) {
      this.lassoPoints.push(pos); this.compositeAndDisplay(); this.drawLassoOverlay();
    } else if (this.isDrawing && (this.currentTool === 'brush' || this.currentTool === 'eraser')) {
      this.drawBrushStroke(this.lastPoint, pos); this.lastPoint = pos;
    } else if (this.isDrawing && ['line','rect','ellipse','arrow'].includes(this.currentTool)) {
      this.drawShapePreview(pos);
    }

    // Show move cursor when hovering over floating selection or active selection
    if (this.floatingSelection) {
      this.displayCanvas.style.cursor = this.isInsideFloating(pos) ? 'move' : (this.currentTool === 'select' ? 'default' : 'crosshair');
    } else if (this.selectionActive && this.selection) {
      const inside = pos.x >= this.selection.x && pos.x <= this.selection.x + this.selection.width &&
                     pos.y >= this.selection.y && pos.y <= this.selection.y + this.selection.height;
      if (inside) this.displayCanvas.style.cursor = 'move';
      else this.displayCanvas.style.cursor = this.currentTool === 'select' ? 'default' : 'crosshair';
    }
  }

  onMouseUp(e) {
    if (this.isPanning && !this._spaceDown) { this.endPan(); return; }
    const pos = this.getCanvasPos(e);

    if (this.isDragging) { this.isDragging = false; }
    else if (this.isSelecting) {
      this.isSelecting = false;
      if (this.selection && this.selection.width > 2 && this.selection.height > 2) this.selectionActive = true;
      else this.clearSelection();
    } else if (this.isLassoing) {
      this.isLassoing = false;
      if (this.lassoPoints.length > 5) this.finalizeLasso();
      else { this.lassoPoints = []; this.clearSelection(); }
    } else if (this.isDrawing && (this.currentTool === 'brush' || this.currentTool === 'eraser')) {
      this.isDrawing = false; this.lastPoint = null; this.compositeAndDisplay(); this.saveState();
    } else if (this.isDrawing && ['line','rect','ellipse','arrow'].includes(this.currentTool)) {
      this.isDrawing = false; this.commitShape(pos);
    }
  }

  // === Drawing: Brush/Eraser ===

  drawBrushStroke(from, to) {
    const ctx = this.activeLayer.ctx;
    ctx.save();
    ctx.globalAlpha = this.brushOpacity;
    ctx.lineWidth = this.brushSize;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (this.currentTool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
    } else {
      ctx.strokeStyle = this.strokeColor;
    }
    ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke();
    ctx.restore();
    this.compositeAndDisplay();
  }

  // === Drawing: Shapes ===

  drawShapePreview(pos) {
    this.compositeAndDisplay();
    const ctx = this.displayCtx;
    this._drawShape(ctx, this.drawStart, pos);
  }

  commitShape(pos) {
    const ctx = this.activeLayer.ctx;
    this._drawShape(ctx, this.drawStart, pos);
    this.compositeAndDisplay(); this.saveState();
  }

  _drawShape(ctx, s, e) {
    ctx.save();
    ctx.strokeStyle = this.strokeColor;
    ctx.lineWidth = this.shapeStrokeWidth;
    ctx.globalAlpha = this.brushOpacity;
    if (this.shapeFill) ctx.fillStyle = this.fillColor;

    if (this.currentTool === 'line') {
      ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(e.x, e.y); ctx.stroke();
    } else if (this.currentTool === 'arrow') {
      this._drawArrow(ctx, s.x, s.y, e.x, e.y);
    } else if (this.currentTool === 'rect') {
      const x = Math.min(s.x, e.x), y = Math.min(s.y, e.y), w = Math.abs(e.x-s.x), h = Math.abs(e.y-s.y);
      if (this.shapeFill) ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
    } else if (this.currentTool === 'ellipse') {
      const cx = (s.x+e.x)/2, cy = (s.y+e.y)/2, rx = Math.abs(e.x-s.x)/2, ry = Math.abs(e.y-s.y)/2;
      ctx.beginPath(); ctx.ellipse(cx, cy, Math.max(1,rx), Math.max(1,ry), 0, 0, Math.PI*2);
      if (this.shapeFill) ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  _drawArrow(ctx, sx, sy, ex, ey) {
    const hl = 14, angle = Math.atan2(ey-sy, ex-sx);
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - hl*Math.cos(angle-Math.PI/6), ey - hl*Math.sin(angle-Math.PI/6));
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - hl*Math.cos(angle+Math.PI/6), ey - hl*Math.sin(angle+Math.PI/6));
    ctx.stroke();
  }

  // === Flood Fill ===

  floodFill(startX, startY) {
    // Read from composited display so fill matches what user sees
    const composited = this.displayCtx.getImageData(0, 0, this.canvasWidth, this.canvasHeight);
    const cData = composited.data;
    const ctx = this.activeLayer.ctx;
    const imgData = ctx.getImageData(0, 0, this.canvasWidth, this.canvasHeight);
    const data = imgData.data;
    const w = this.canvasWidth, h = this.canvasHeight;

    const idx = (startY * w + startX) * 4;
    const targetR = cData[idx], targetG = cData[idx+1], targetB = cData[idx+2], targetA = cData[idx+3];

    // Parse fill color
    const fc = this.strokeColor;
    const fillR = parseInt(fc.slice(1,3),16), fillG = parseInt(fc.slice(3,5),16), fillB = parseInt(fc.slice(5,7),16);

    if (targetR === fillR && targetG === fillG && targetB === fillB && targetA === 255) return;

    const tol = this.fillTolerance;
    const matches = (i) => {
      return Math.abs(cData[i]-targetR) <= tol &&
             Math.abs(cData[i+1]-targetG) <= tol &&
             Math.abs(cData[i+2]-targetB) <= tol &&
             Math.abs(cData[i+3]-targetA) <= tol;
    };

    const stack = [[startX, startY]];
    const visited = new Uint8Array(w * h);

    while (stack.length > 0) {
      const [cx, cy] = stack.pop();
      let pi = cy * w + cx;
      if (cx < 0 || cx >= w || cy < 0 || cy >= h) continue;
      if (visited[pi]) continue;
      const i = pi * 4;
      if (!matches(i)) continue;

      visited[pi] = 1;
      data[i] = fillR; data[i+1] = fillG; data[i+2] = fillB; data[i+3] = 255;

      stack.push([cx+1, cy], [cx-1, cy], [cx, cy+1], [cx, cy-1]);
    }

    ctx.putImageData(imgData, 0, 0);
    this.compositeAndDisplay();
    this.saveState();
  }

  // === Eyedropper ===

  pickColor(x, y) {
    const pixel = this.displayCtx.getImageData(x, y, 1, 1).data;
    const hex = '#' + [pixel[0], pixel[1], pixel[2]].map(v => v.toString(16).padStart(2,'0')).join('');
    this.strokeColor = hex;
    document.getElementById('stroke-color').value = hex;
  }

  // === Text Tool ===

  startText(pos) {
    this.commitText();
    const input = document.createElement('textarea');
    input.style.cssText = `
      position:absolute; z-index:100;
      left:${pos.x * this.zoom}px; top:${pos.y * this.zoom}px;
      font-family:'${this.textFont}'; font-size:${this.textSize * this.zoom}px;
      color:${this.strokeColor}; background:rgba(255,255,255,0.1);
      border:1px dashed #0078d4; outline:none; padding:2px 4px;
      min-width:60px; min-height:${this.textSize * this.zoom + 8}px;
      resize:both; overflow:hidden; white-space:pre-wrap;
      font-weight:${this.textBold ? 'bold' : 'normal'};
      font-style:${this.textItalic ? 'italic' : 'normal'};
      line-height:1.2;
    `;
    input.dataset.canvasX = pos.x;
    input.dataset.canvasY = pos.y;
    this.canvasWrapper.appendChild(input);
    input.focus();
    this.activeTextInput = input;
  }

  commitText() {
    if (!this.activeTextInput) return;
    const input = this.activeTextInput;
    const text = input.value;
    if (text.trim()) {
      const x = parseFloat(input.dataset.canvasX);
      const y = parseFloat(input.dataset.canvasY);
      const ctx = this.activeLayer.ctx;
      ctx.save();
      const style = `${this.textItalic ? 'italic ' : ''}${this.textBold ? 'bold ' : ''}${this.textSize}px '${this.textFont}'`;
      ctx.font = style;
      ctx.fillStyle = this.strokeColor;
      ctx.textBaseline = 'top';
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        ctx.fillText(line, x, y + i * this.textSize * 1.2);
      });
      ctx.restore();
      this.compositeAndDisplay();
      this.saveState();
    }
    input.remove();
    this.activeTextInput = null;
  }

  // === Selection ===

  drawSelectionOverlay() {
    if (!this.selection) return;
    const ctx = this.displayCtx;
    ctx.save(); ctx.strokeStyle = '#0078d4'; ctx.lineWidth = 1; ctx.setLineDash([4,4]);
    ctx.strokeRect(this.selection.x+0.5, this.selection.y+0.5, this.selection.width, this.selection.height);
    ctx.restore();
  }

  drawLassoOverlay() {
    if (this.lassoPoints.length < 2) return;
    const ctx = this.displayCtx;
    ctx.save(); ctx.strokeStyle = '#0078d4'; ctx.lineWidth = 1; ctx.setLineDash([4,4]);
    ctx.beginPath(); ctx.moveTo(this.lassoPoints[0].x, this.lassoPoints[0].y);
    for (let i = 1; i < this.lassoPoints.length; i++) ctx.lineTo(this.lassoPoints[i].x, this.lassoPoints[i].y);
    ctx.stroke(); ctx.restore();
  }

  drawFloatingOverlay() {
    if (!this.floatingSelection) return;
    const f = this.floatingSelection;
    this.displayCtx.drawImage(f.img, f.x, f.y, f.width, f.height);
    this.displayCtx.save(); this.displayCtx.strokeStyle = '#0078d4'; this.displayCtx.lineWidth = 1;
    this.displayCtx.setLineDash([4,4]);
    this.displayCtx.strokeRect(f.x+0.5, f.y+0.5, f.width, f.height);
    this.displayCtx.restore();
  }

  finalizeLasso() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of this.lassoPoints) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
    minX = Math.max(0, Math.floor(minX)); minY = Math.max(0, Math.floor(minY));
    maxX = Math.min(this.canvasWidth, Math.ceil(maxX)); maxY = Math.min(this.canvasHeight, Math.ceil(maxY));
    this.selection = { x: minX, y: minY, width: maxX-minX, height: maxY-minY,
      lassoPoints: this.lassoPoints.map(p => ({ x: p.x-minX, y: p.y-minY })) };
    this.selectionActive = true;
    this.compositeAndDisplay(); this.drawSelectionOverlay();
  }

  clearSelection() { this.selection = null; this.selectionActive = false; this.lassoPoints = []; this.compositeAndDisplay(); }

  isInsideFloating(pos) {
    if (!this.floatingSelection) return false;
    const f = this.floatingSelection;
    return pos.x >= f.x && pos.x <= f.x+f.width && pos.y >= f.y && pos.y <= f.y+f.height;
  }

  // === Cut/Copy/Paste ===

  cutSelection() { if (!this.selectionActive || !this.selection) return; this.copySelectionToClipboard(); this.createFloatingFromSelection(true); }
  copySelection() { if (!this.selectionActive || !this.selection) return; this.copySelectionToClipboard(); }

  copySelectionToClipboard() {
    if (!this.selection) return;
    const { x, y, width, height } = this.selection;
    const t = document.createElement('canvas'); t.width = width; t.height = height;
    const tCtx = t.getContext('2d');
    if (this.selection.lassoPoints) {
      tCtx.beginPath(); const pts = this.selection.lassoPoints;
      tCtx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) tCtx.lineTo(pts[i].x, pts[i].y);
      tCtx.closePath(); tCtx.clip();
    }
    for (const layer of this.layers) { if (layer.visible) tCtx.drawImage(layer.canvas, x, y, width, height, 0, 0, width, height); }
    this._clipboardData = t.toDataURL(); this._clipboardSize = { width, height };
  }

  createFloatingFromSelection(clearOrig) {
    if (!this.selection) return;
    const { x, y, width, height } = this.selection;
    const t = document.createElement('canvas'); t.width = width; t.height = height;
    const tCtx = t.getContext('2d');
    if (this.selection.lassoPoints) {
      tCtx.beginPath(); const pts = this.selection.lassoPoints;
      tCtx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) tCtx.lineTo(pts[i].x, pts[i].y);
      tCtx.closePath(); tCtx.clip();
    }
    tCtx.drawImage(this.activeLayer.canvas, x, y, width, height, 0, 0, width, height);

    if (clearOrig) {
      const ctx = this.activeLayer.ctx;
      ctx.save();
      if (this.selection.lassoPoints) {
        ctx.beginPath(); const pts = this.selection.lassoPoints;
        ctx.moveTo(pts[0].x+x, pts[0].y+y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x+x, pts[i].y+y);
        ctx.closePath(); ctx.clip();
      }
      ctx.clearRect(x, y, width, height);
      if (this.activeLayerIndex === 0) { ctx.fillStyle = '#ffffff'; ctx.fillRect(x, y, width, height); }
      ctx.restore(); this.saveState();
    }

    const img = new Image(); img.src = t.toDataURL();
    this.floatingSelection = { img, x, y, width, height };
    this.selection = null; this.selectionActive = false;
    this.setTool('select'); this.compositeAndDisplay(); this.drawFloatingOverlay();
  }

  commitFloating() {
    if (!this.floatingSelection) return;
    const f = this.floatingSelection;
    this.activeLayer.ctx.drawImage(f.img, f.x, f.y, f.width, f.height);
    this.floatingSelection = null; this.compositeAndDisplay(); this.saveState();
  }

  pasteInternal() {
    if (!this._clipboardData) return;
    const img = new Image();
    img.onload = () => { this._pasteAsFloating(img); };
    img.src = this._clipboardData;
  }

  async pasteFromClipboard() {
    const dataUrl = await ipcRenderer.invoke('get-clipboard-image');
    if (dataUrl) {
      const img = new Image();
      img.onload = () => {
        this._pasteAsFloating(img);
      };
      img.src = dataUrl;
    } else this.pasteInternal();
  }

  _pasteAsFloating(img) {
    // Commit any existing floating first (bakes it into the layer)
    this.commitFloating();
    // Scale down if image is larger than canvas, but never resize canvas
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (w > this.canvasWidth || h > this.canvasHeight) {
      const scale = Math.min(this.canvasWidth / w, this.canvasHeight / h);
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }
    // Offset successive pastes
    const ox = this._lastPasteX !== undefined ? this._lastPasteX + 20 : 0;
    const oy = this._lastPasteY !== undefined ? this._lastPasteY + 20 : 0;
    const px = Math.min(ox, Math.max(0, this.canvasWidth - w));
    const py = Math.min(oy, Math.max(0, this.canvasHeight - h));
    this._lastPasteX = px; this._lastPasteY = py;
    this.floatingSelection = { img, x: px, y: py, width: w, height: h };
    this.setTool('select');
    this.compositeAndDisplay();
    this.drawFloatingOverlay();
  }

  // === Crop ===

  cropToSelection() {
    if (!this.selectionActive || !this.selection) return;
    this.commitFloating();
    const { x, y, width, height } = this.selection;
    for (const l of this.layers) {
      const d = l.ctx.getImageData(x, y, width, height);
      l.canvas.width = width; l.canvas.height = height;
      l.ctx.putImageData(d, 0, 0);
    }
    this.setCanvasSize(width, height); this.compositeAndDisplay(); this.clearSelection(); this.saveState();
  }

  // === Flip/Rotate ===

  flipSelection(dir) {
    if (this.floatingSelection) this.flipFloating(dir);
    else if (this.selectionActive && this.selection) { this.createFloatingFromSelection(true); setTimeout(() => this.flipFloating(dir), 50); }
    else this.flipCanvas(dir);
  }

  flipFloating(dir) {
    if (!this.floatingSelection) return;
    const f = this.floatingSelection;
    const t = document.createElement('canvas'); t.width = f.width; t.height = f.height;
    const tCtx = t.getContext('2d');
    if (dir === 'horizontal') { tCtx.translate(f.width, 0); tCtx.scale(-1, 1); }
    else { tCtx.translate(0, f.height); tCtx.scale(1, -1); }
    tCtx.drawImage(f.img, 0, 0);
    const ni = new Image(); ni.onload = () => { this.floatingSelection.img = ni; this.compositeAndDisplay(); this.drawFloatingOverlay(); };
    ni.src = t.toDataURL();
  }

  flipCanvas(dir) {
    for (const l of this.layers) {
      const t = document.createElement('canvas'); t.width = this.canvasWidth; t.height = this.canvasHeight;
      t.getContext('2d').drawImage(l.canvas, 0, 0);
      l.ctx.save(); l.ctx.clearRect(0, 0, this.canvasWidth, this.canvasHeight);
      if (dir === 'horizontal') { l.ctx.translate(this.canvasWidth, 0); l.ctx.scale(-1, 1); }
      else { l.ctx.translate(0, this.canvasHeight); l.ctx.scale(1, -1); }
      l.ctx.drawImage(t, 0, 0); l.ctx.restore();
    }
    this.compositeAndDisplay(); this.saveState();
  }

  rotateSelection(deg) {
    if (this.floatingSelection) this.rotateFloating(deg);
    else if (this.selectionActive && this.selection) { this.createFloatingFromSelection(true); setTimeout(() => this.rotateFloating(deg), 50); }
    else this.rotateCanvas(deg);
  }

  rotateFloating(deg) {
    if (!this.floatingSelection) return;
    const f = this.floatingSelection, rad = deg*Math.PI/180, is90 = Math.abs(deg)===90;
    const nW = is90 ? f.height : f.width, nH = is90 ? f.width : f.height;
    const t = document.createElement('canvas'); t.width = nW; t.height = nH;
    const tCtx = t.getContext('2d');
    tCtx.translate(nW/2, nH/2); tCtx.rotate(rad); tCtx.drawImage(f.img, -f.width/2, -f.height/2);
    const ni = new Image(); ni.onload = () => {
      this.floatingSelection.img = ni; this.floatingSelection.width = nW; this.floatingSelection.height = nH;
      this.compositeAndDisplay(); this.drawFloatingOverlay();
    }; ni.src = t.toDataURL();
  }

  rotateCanvas(deg) {
    const rad = deg*Math.PI/180, is90 = Math.abs(deg)===90;
    const oW = this.canvasWidth, oH = this.canvasHeight;
    const nW = is90 ? oH : oW, nH = is90 ? oW : oH;
    for (const l of this.layers) {
      const t = document.createElement('canvas'); t.width = oW; t.height = oH;
      t.getContext('2d').drawImage(l.canvas, 0, 0);
      l.canvas.width = nW; l.canvas.height = nH;
      l.ctx.save(); l.ctx.translate(nW/2, nH/2); l.ctx.rotate(rad); l.ctx.drawImage(t, -oW/2, -oH/2); l.ctx.restore();
    }
    this.setCanvasSize(nW, nH); this.compositeAndDisplay(); this.saveState();
  }

  // === Resize Canvas ===

  showResizeDialog() {
    document.getElementById('resize-width').value = this.canvasWidth;
    document.getElementById('resize-height').value = this.canvasHeight;
    document.getElementById('resize-dialog').style.display = 'flex';
  }

  resizeCanvas(newW, newH, anchor) {
    this.commitFloating();
    const oW = this.canvasWidth, oH = this.canvasHeight;
    let ox = 0, oy = 0;
    const [vA, hA] = anchor.split('-');
    if (hA === 'center') ox = Math.round((newW-oW)/2); else if (hA === 'right') ox = newW-oW;
    if (vA === 'middle') oy = Math.round((newH-oH)/2); else if (vA === 'bottom') oy = newH-oH;
    for (const l of this.layers) l.resize(newW, newH, ox, oy);
    this.setCanvasSize(newW, newH);
    const bg = this.layers[0];
    bg.ctx.save(); bg.ctx.globalCompositeOperation = 'destination-over';
    bg.ctx.fillStyle = '#ffffff'; bg.ctx.fillRect(0, 0, newW, newH); bg.ctx.restore();
    this.compositeAndDisplay(); this.saveState();
  }

  // === Resize Selection ===

  showSelectionResizeDialog() {
    if (!this.floatingSelection && !(this.selectionActive && this.selection)) return;
    let w, h;
    if (this.floatingSelection) { w = this.floatingSelection.width; h = this.floatingSelection.height; }
    else { w = this.selection.width; h = this.selection.height; }
    document.getElementById('sel-resize-width').value = w;
    document.getElementById('sel-resize-height').value = h;
    document.getElementById('sel-resize-mode').value = 'pixel';
    this._selResizeOrigW = w; this._selResizeOrigH = h;
    document.getElementById('selection-resize-dialog').style.display = 'flex';
  }

  resizeSelectionApply(nW, nH) {
    if (!this.floatingSelection && this.selectionActive) this.createFloatingFromSelection(true);
    if (!this.floatingSelection) return;
    const f = this.floatingSelection;
    const t = document.createElement('canvas'); t.width = nW; t.height = nH;
    t.getContext('2d').drawImage(f.img, 0, 0, nW, nH);
    const ni = new Image(); ni.onload = () => {
      this.floatingSelection.img = ni; this.floatingSelection.width = nW; this.floatingSelection.height = nH;
      this.compositeAndDisplay(); this.drawFloatingOverlay();
    }; ni.src = t.toDataURL();
  }

  // === Zoom ===

  zoomIn() { this.zoom = Math.min(this.zoom * 1.25, 10); this.applyZoom(); }
  zoomOut() { this.zoom = Math.max(this.zoom / 1.25, 0.1); this.applyZoom(); }
  zoomReset() { this.zoom = 1; this.applyZoom(); }

  // === Grid & Rulers ===

  bindViewToggles() {
    document.getElementById('btn-grid').addEventListener('click', () => this.toggleGrid());
    document.getElementById('btn-rulers').addEventListener('click', () => this.toggleRulers());
    document.getElementById('btn-transparency').addEventListener('click', () => this.toggleTransparency());
    document.getElementById('btn-theme').addEventListener('click', () => this.toggleTheme());

    document.getElementById('btn-zoom-in').addEventListener('click', () => this.zoomIn());
    document.getElementById('btn-zoom-out').addEventListener('click', () => this.zoomOut());
    document.getElementById('btn-zoom-reset').addEventListener('click', () => this.zoomReset());

    const zoomInput = document.getElementById('zoom-input');
    zoomInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const val = Math.max(10, Math.min(1000, parseInt(zoomInput.value) || 100));
        this.zoom = val / 100;
        this.applyZoom();
        zoomInput.blur();
      }
    });
    zoomInput.addEventListener('blur', () => {
      zoomInput.value = Math.round(this.zoom * 100);
    });
  }

  toggleGrid() {
    this.showGrid = !this.showGrid;
    document.getElementById('btn-grid').classList.toggle('toggled', this.showGrid);
    this.gridCanvas.style.display = this.showGrid ? 'block' : 'none';
    if (this.showGrid) this.drawGrid();
    else this.gridCtx.clearRect(0, 0, this.canvasWidth, this.canvasHeight);
  }

  drawGrid() {
    const ctx = this.gridCtx;
    ctx.clearRect(0, 0, this.canvasWidth, this.canvasHeight);
    ctx.save();
    ctx.strokeStyle = 'rgba(128,128,128,0.3)';
    ctx.lineWidth = 0.5;
    for (let x = this.gridSize; x < this.canvasWidth; x += this.gridSize) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, this.canvasHeight); ctx.stroke();
    }
    for (let y = this.gridSize; y < this.canvasHeight; y += this.gridSize) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.canvasWidth, y); ctx.stroke();
    }
    ctx.restore();
  }

  toggleRulers() {
    this.showRulers = !this.showRulers;
    document.getElementById('btn-rulers').classList.toggle('toggled', this.showRulers);
    const disp = this.showRulers ? 'block' : 'none';
    document.getElementById('ruler-corner').style.display = disp;
    document.getElementById('ruler-h').style.display = disp;
    document.getElementById('ruler-v').style.display = disp;
    this.canvasContainer.classList.toggle('no-rulers', !this.showRulers);
    if (this.showRulers) this.drawRulers();
  }

  drawRulers() {
    const rh = document.getElementById('ruler-h');
    const rv = document.getElementById('ruler-v');
    const containerRect = this.canvasContainer.getBoundingClientRect();

    // Horizontal ruler
    rh.width = containerRect.width; rh.height = 24;
    const hCtx = rh.getContext('2d');
    hCtx.fillStyle = getComputedStyle(document.body).getPropertyValue('--ruler-bg');
    hCtx.fillRect(0, 0, rh.width, 24);
    hCtx.fillStyle = getComputedStyle(document.body).getPropertyValue('--ruler-text');
    hCtx.font = '9px sans-serif';
    hCtx.strokeStyle = getComputedStyle(document.body).getPropertyValue('--ruler-line');
    const step = this.zoom >= 2 ? 10 : this.zoom >= 0.5 ? 50 : 100;
    for (let px = 0; px < this.canvasWidth; px += step) {
      const sx = px * this.zoom;
      hCtx.beginPath(); hCtx.moveTo(sx, 18); hCtx.lineTo(sx, 24); hCtx.stroke();
      if (px % (step * 2) === 0) hCtx.fillText(px.toString(), sx + 2, 14);
    }

    // Vertical ruler
    rv.width = 24; rv.height = containerRect.height;
    const vCtx = rv.getContext('2d');
    vCtx.fillStyle = getComputedStyle(document.body).getPropertyValue('--ruler-bg');
    vCtx.fillRect(0, 0, 24, rv.height);
    vCtx.fillStyle = getComputedStyle(document.body).getPropertyValue('--ruler-text');
    vCtx.font = '9px sans-serif';
    vCtx.strokeStyle = getComputedStyle(document.body).getPropertyValue('--ruler-line');
    for (let py = 0; py < this.canvasHeight; py += step) {
      const sy = py * this.zoom;
      vCtx.beginPath(); vCtx.moveTo(18, sy); vCtx.lineTo(24, sy); vCtx.stroke();
      if (py % (step * 2) === 0) {
        vCtx.save(); vCtx.translate(10, sy + 2); vCtx.rotate(-Math.PI/2);
        vCtx.fillText(py.toString(), 0, 0); vCtx.restore();
      }
    }
  }

  toggleTransparency() {
    this.showTransparency = !this.showTransparency;
    document.getElementById('btn-transparency').classList.toggle('toggled', this.showTransparency);
    this.canvasWrapper.classList.toggle('transparent-bg', this.showTransparency);
    this.compositeAndDisplay();
  }

  toggleTheme() {
    this.theme = this.theme === 'dark' ? 'light' : 'dark';
    document.body.className = `theme-${this.theme}`;
    if (this.showRulers) this.drawRulers();
  }

  // === Layer Panel ===

  bindLayerPanel() {
    document.getElementById('btn-add-layer').addEventListener('click', () => this.addLayer());
    document.getElementById('btn-del-layer').addEventListener('click', () => this.deleteLayer());
    document.getElementById('btn-merge-layers').addEventListener('click', () => this.mergeDown());
    document.getElementById('btn-flatten').addEventListener('click', () => this.flattenAll());
    document.getElementById('btn-layer-up').addEventListener('click', () => this.moveLayerUp());
    document.getElementById('btn-layer-down').addEventListener('click', () => this.moveLayerDown());
  }

  renderLayerPanel() {
    const list = document.getElementById('layer-list');
    list.innerHTML = '';
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const layer = this.layers[i];
      const el = document.createElement('div');
      el.className = 'layer-item' + (i === this.activeLayerIndex ? ' active' : '');
      el.innerHTML = `<input type="checkbox" class="layer-visibility" ${layer.visible ? 'checked' : ''} title="Toggle Visibility"><span class="layer-name">${layer.name}</span>`;
      el.addEventListener('click', e => { if (!e.target.classList.contains('layer-visibility')) { this.activeLayerIndex = i; this.renderLayerPanel(); } });
      el.querySelector('.layer-visibility').addEventListener('change', e => { layer.visible = e.target.checked; this.compositeAndDisplay(); });
      el.querySelector('.layer-name').addEventListener('dblclick', e => {
        const n = e.target; const inp = document.createElement('input');
        inp.type = 'text'; inp.value = layer.name;
        inp.style.cssText = 'background:var(--input-bg);border:1px solid var(--input-border);color:var(--text);font-size:11px;width:75px;padding:1px 3px;border-radius:2px;';
        n.replaceWith(inp); inp.focus(); inp.select();
        const done = () => { layer.name = inp.value || layer.name; this.renderLayerPanel(); };
        inp.addEventListener('blur', done); inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') done(); });
      });
      list.appendChild(el);
    }
  }

  addLayer() {
    this.layers.push(new Layer(this.canvasWidth, this.canvasHeight, `Layer ${this.layers.length + 1}`));
    this.activeLayerIndex = this.layers.length - 1;
    this.renderLayerPanel(); this.saveState();
  }

  deleteLayer() {
    if (this.layers.length <= 1) return;
    this.layers.splice(this.activeLayerIndex, 1);
    this.activeLayerIndex = Math.min(this.activeLayerIndex, this.layers.length - 1);
    this.compositeAndDisplay(); this.renderLayerPanel(); this.saveState();
  }

  moveLayerUp() {
    if (this.activeLayerIndex >= this.layers.length - 1) return;
    const i = this.activeLayerIndex;
    [this.layers[i], this.layers[i+1]] = [this.layers[i+1], this.layers[i]];
    this.activeLayerIndex = i + 1;
    this.compositeAndDisplay(); this.renderLayerPanel(); this.saveState();
  }

  moveLayerDown() {
    if (this.activeLayerIndex <= 0) return;
    const i = this.activeLayerIndex;
    [this.layers[i], this.layers[i-1]] = [this.layers[i-1], this.layers[i]];
    this.activeLayerIndex = i - 1;
    this.compositeAndDisplay(); this.renderLayerPanel(); this.saveState();
  }

  mergeDown() {
    if (this.activeLayerIndex <= 0) return;
    const upper = this.layers[this.activeLayerIndex];
    this.layers[this.activeLayerIndex - 1].ctx.drawImage(upper.canvas, 0, 0);
    this.layers.splice(this.activeLayerIndex, 1);
    this.activeLayerIndex--;
    this.compositeAndDisplay(); this.renderLayerPanel(); this.saveState();
  }

  flattenAll() {
    const flat = new Layer(this.canvasWidth, this.canvasHeight, 'Background');
    flat.ctx.fillStyle = '#ffffff';
    flat.ctx.fillRect(0, 0, this.canvasWidth, this.canvasHeight);
    for (const l of this.layers) { if (l.visible) flat.ctx.drawImage(l.canvas, 0, 0); }
    this.layers = [flat]; this.activeLayerIndex = 0;
    this.compositeAndDisplay(); this.renderLayerPanel(); this.saveState();
  }

  // === File Ops ===

  openImage(dataUrl, forceReplace) {
    const img = new Image();
    img.onload = () => {
      // If canvas already has content (not blank), paste as floating instead
      if (!forceReplace && this.historyIndex > 0) {
        this._pasteAsFloating(img);
        return;
      }
      this.setCanvasSize(img.naturalWidth, img.naturalHeight);
      const bg = new Layer(img.naturalWidth, img.naturalHeight, 'Background');
      bg.ctx.drawImage(img, 0, 0);
      this.layers = [bg]; this.activeLayerIndex = 0;
      this.history = []; this.historyIndex = -1;
      this.compositeAndDisplay(); this.saveState(); this.renderLayerPanel();
    };
    img.src = dataUrl;
  }

  async saveImage(filePath) {
    this.commitFloating(); this.commitText();
    const ext = filePath.split('.').pop().toLowerCase();
    let mime = 'image/png';
    if (ext === 'jpg' || ext === 'jpeg') mime = 'image/jpeg';
    else if (ext === 'webp') mime = 'image/webp';

    const sc = document.createElement('canvas');
    sc.width = this.canvasWidth; sc.height = this.canvasHeight;
    const sCtx = sc.getContext('2d');
    if (mime === 'image/jpeg') { sCtx.fillStyle = '#ffffff'; sCtx.fillRect(0, 0, this.canvasWidth, this.canvasHeight); }
    for (const l of this.layers) { if (l.visible) sCtx.drawImage(l.canvas, 0, 0); }
    await ipcRenderer.invoke('save-image', { filePath, dataUrl: sc.toDataURL(mime, 0.95) });
    this.currentFilePath = filePath;
  }

  newCanvas() {
    this.commitFloating(); this.commitText();
    this.setCanvasSize(800, 600);
    const bg = new Layer(800, 600, 'Background');
    bg.ctx.fillStyle = '#ffffff'; bg.ctx.fillRect(0, 0, 800, 600);
    this.layers = [bg]; this.activeLayerIndex = 0;
    this.history = []; this.historyIndex = -1;
    this.compositeAndDisplay(); this.saveState(); this.clearSelection(); this.currentFilePath = null; this.renderLayerPanel();
  }

  // === Export ===

  bindExportDialog() {
    const dlg = document.getElementById('export-dialog');
    const fmt = document.getElementById('export-format');
    const qual = document.getElementById('export-quality');
    const qualV = document.getElementById('export-quality-val');
    const qualRow = document.getElementById('export-quality-row');

    fmt.addEventListener('change', () => {
      qualRow.style.display = fmt.value === 'png' ? 'none' : 'flex';
    });
    qual.addEventListener('input', () => { qualV.textContent = qual.value + '%'; });

    document.getElementById('export-cancel').addEventListener('click', () => { dlg.style.display = 'none'; });
    document.getElementById('export-apply').addEventListener('click', async () => {
      const format = fmt.value;
      const quality = +qual.value / 100;
      const scale = +document.getElementById('export-scale').value;

      const sc = document.createElement('canvas');
      sc.width = Math.round(this.canvasWidth * scale);
      sc.height = Math.round(this.canvasHeight * scale);
      const sCtx = sc.getContext('2d');
      sCtx.scale(scale, scale);
      if (format === 'jpg') { sCtx.fillStyle = '#ffffff'; sCtx.fillRect(0, 0, this.canvasWidth, this.canvasHeight); }
      for (const l of this.layers) { if (l.visible) sCtx.drawImage(l.canvas, 0, 0); }

      let mime = 'image/png';
      let ext = 'png';
      if (format === 'jpg') { mime = 'image/jpeg'; ext = 'jpg'; }
      else if (format === 'webp') { mime = 'image/webp'; ext = 'webp'; }

      const dataUrl = sc.toDataURL(mime, quality);
      // Trigger save dialog via main process
      const { dialog: d } = require('electron').remote || {};
      // Use IPC to save
      ipcRenderer.once('save-file-as', (e, fp) => { this.saveImage(fp); });
      // For export, directly ask main for save path
      const blob = await (await fetch(dataUrl)).blob();
      const buffer = Buffer.from(await blob.arrayBuffer());
      const filePath = await this._askSavePath(ext);
      if (filePath) {
        await ipcRenderer.invoke('save-image', { filePath, dataUrl });
      }
      dlg.style.display = 'none';
    });
  }

  async _askSavePath(ext) {
    // We'll trigger save-file-as from main
    return new Promise(resolve => {
      ipcRenderer.once('save-file-as', (e, fp) => resolve(fp));
      ipcRenderer.send('trigger-save-as', ext);
    });
  }

  // === Batch Resize ===

  bindBatchResize() {
    const dlg = document.getElementById('batch-resize-dialog');
    let files = [];
    let outputDir = null;

    const bQual = document.getElementById('batch-quality');
    const bQualV = document.getElementById('batch-quality-val');
    bQual.addEventListener('input', () => { bQualV.textContent = bQual.value + '%'; });

    document.getElementById('batch-select-files').addEventListener('click', async () => {
      files = await ipcRenderer.invoke('batch-resize-open');
      document.getElementById('batch-file-count').textContent = `${files.length} files`;
    });

    document.getElementById('batch-select-dir').addEventListener('click', async () => {
      outputDir = await ipcRenderer.invoke('batch-resize-save-dir');
      document.getElementById('batch-dir-path').textContent = outputDir ? outputDir.split('/').pop() : '-';
    });

    document.getElementById('batch-cancel').addEventListener('click', () => { dlg.style.display = 'none'; });
    document.getElementById('batch-apply').addEventListener('click', async () => {
      if (!files.length || !outputDir) return;
      const prog = document.getElementById('batch-progress');
      prog.style.display = 'block';
      document.getElementById('batch-status').textContent = 'Processing...';

      const results = await ipcRenderer.invoke('batch-resize-process', {
        files,
        width: +document.getElementById('batch-width').value || null,
        height: +document.getElementById('batch-height').value || null,
        outputDir,
        format: document.getElementById('batch-format').value,
        quality: +bQual.value,
      });

      const ok = results.filter(r => r.success).length;
      document.getElementById('batch-status').textContent = `Done: ${ok}/${results.length} succeeded`;
      document.getElementById('batch-progress-bar').value = 100;
    });
  }

  // === IPC ===

  bindIPC() {
    ipcRenderer.on('file-opened', (e, { path, data }) => { this.currentFilePath = path; this.openImage(data, false); });
    ipcRenderer.on('save-file', () => { if (this.currentFilePath) this.saveImage(this.currentFilePath); });
    ipcRenderer.on('save-file-as', (e, fp) => { this.saveImage(fp); });
    ipcRenderer.on('new-canvas', () => this.newCanvas());
    ipcRenderer.on('undo', () => this.undo());
    ipcRenderer.on('redo', () => this.redo());
    ipcRenderer.on('cut', () => this.cutSelection());
    ipcRenderer.on('copy', () => this.copySelection());
    ipcRenderer.on('paste', () => this.pasteFromClipboard());
    ipcRenderer.on('select-all', () => {
      this.selection = { x:0, y:0, width: this.canvasWidth, height: this.canvasHeight };
      this.selectionActive = true; this.compositeAndDisplay(); this.drawSelectionOverlay();
    });
    ipcRenderer.on('deselect', () => { this.commitFloating(); this.clearSelection(); });
    ipcRenderer.on('crop', () => this.cropToSelection());
    ipcRenderer.on('resize-canvas-dialog', () => this.showResizeDialog());
    ipcRenderer.on('flip-horizontal', () => this.flipSelection('horizontal'));
    ipcRenderer.on('flip-vertical', () => this.flipSelection('vertical'));
    ipcRenderer.on('rotate-cw', () => this.rotateSelection(90));
    ipcRenderer.on('rotate-ccw', () => this.rotateSelection(-90));
    ipcRenderer.on('zoom-in', () => this.zoomIn());
    ipcRenderer.on('zoom-out', () => this.zoomOut());
    ipcRenderer.on('zoom-reset', () => this.zoomReset());
    ipcRenderer.on('toggle-grid', () => this.toggleGrid());
    ipcRenderer.on('toggle-rulers', () => this.toggleRulers());
    ipcRenderer.on('toggle-transparency', () => this.toggleTransparency());
    ipcRenderer.on('toggle-theme', () => this.toggleTheme());
    ipcRenderer.on('export-dialog', () => { document.getElementById('export-dialog').style.display = 'flex'; });
    ipcRenderer.on('batch-resize-dialog', () => { document.getElementById('batch-resize-dialog').style.display = 'flex'; });
  }

  // === Dialogs ===

  bindDialogs() {
    // Resize canvas
    const rDlg = document.getElementById('resize-dialog');
    const rW = document.getElementById('resize-width');
    const rH = document.getElementById('resize-height');
    const rLock = document.getElementById('resize-lock-ratio');
    let ar = this.canvasWidth / this.canvasHeight;

    rW.addEventListener('input', () => { if (rLock.checked) rH.value = Math.round(+rW.value / ar); });
    rH.addEventListener('input', () => { if (rLock.checked) rW.value = Math.round(+rH.value * ar); });

    document.querySelectorAll('.anchor-btn').forEach(b => {
      b.addEventListener('click', () => { document.querySelectorAll('.anchor-btn').forEach(x => x.classList.remove('active')); b.classList.add('active'); });
    });
    document.getElementById('resize-cancel').addEventListener('click', () => { rDlg.style.display = 'none'; });
    document.getElementById('resize-apply').addEventListener('click', () => {
      const nW = +rW.value, nH = +rH.value;
      const anchor = document.querySelector('.anchor-btn.active')?.dataset.anchor || 'middle-center';
      if (nW > 0 && nH > 0) this.resizeCanvas(nW, nH, anchor);
      rDlg.style.display = 'none';
      ar = this.canvasWidth / this.canvasHeight;
    });

    // Selection resize
    const sDlg = document.getElementById('selection-resize-dialog');
    const sMode = document.getElementById('sel-resize-mode');
    const sW = document.getElementById('sel-resize-width');
    const sH = document.getElementById('sel-resize-height');
    const sLock = document.getElementById('sel-resize-lock');

    sMode.addEventListener('change', () => {
      if (sMode.value === 'ratio') {
        document.getElementById('sel-resize-w-label').textContent = 'Width (%):';
        document.getElementById('sel-resize-h-label').textContent = 'Height (%):';
        sW.value = 100; sH.value = 100;
      } else {
        document.getElementById('sel-resize-w-label').textContent = 'Width (px):';
        document.getElementById('sel-resize-h-label').textContent = 'Height (px):';
        sW.value = this._selResizeOrigW; sH.value = this._selResizeOrigH;
      }
    });
    sW.addEventListener('input', () => { if (sLock.checked) { sH.value = sMode.value === 'ratio' ? sW.value : Math.round(+sW.value / (this._selResizeOrigW/this._selResizeOrigH)); } });
    sH.addEventListener('input', () => { if (sLock.checked) { sW.value = sMode.value === 'ratio' ? sH.value : Math.round(+sH.value * (this._selResizeOrigW/this._selResizeOrigH)); } });
    document.getElementById('sel-resize-cancel').addEventListener('click', () => { sDlg.style.display = 'none'; });
    document.getElementById('sel-resize-apply').addEventListener('click', () => {
      let nW = +sW.value, nH = +sH.value;
      if (sMode.value === 'ratio') { nW = Math.round(this._selResizeOrigW * nW / 100); nH = Math.round(this._selResizeOrigH * nH / 100); }
      if (nW > 0 && nH > 0) this.resizeSelectionApply(nW, nH);
      sDlg.style.display = 'none';
    });
  }

  // === Keyboard ===

  bindKeyboard() {
    this._spaceDown = false;
    document.addEventListener('keydown', e => {
      if (document.querySelector('.dialog-overlay[style*="flex"]')) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;

      if (e.code === 'Space') { this._spaceDown = true; this.displayCanvas.style.cursor = 'grab'; return; }

      if (!e.metaKey && !e.ctrlKey) {
        switch (e.key) {
          case 'v': case 'V': this.setTool('select'); break;
          case 'm': case 'M': this.setTool('rect-select'); break;
          case 'l': case 'L': this.setTool('lasso'); break;
          case 'b': case 'B': this.setTool('brush'); break;
          case 'e': case 'E': this.setTool('eraser'); break;
          case 'g': case 'G': this.setTool('fill'); break;
          case 'i': case 'I': this.setTool('eyedropper'); break;
          case 'u': case 'U': this.setTool('rect'); break;
          case 'o': case 'O': this.setTool('ellipse'); break;
          case 'a': case 'A': this.setTool('arrow'); break;
          case 't': case 'T': this.setTool('text'); break;
          case '/': this.setTool('line'); break;
        }
      }

      if (e.key === 'Escape') { this.commitText(); this.commitFloating(); this.clearSelection(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (this.selectionActive && this.selection) {
          const ctx = this.activeLayer.ctx;
          if (this.activeLayerIndex === 0) { ctx.fillStyle = '#ffffff'; ctx.fillRect(this.selection.x, this.selection.y, this.selection.width, this.selection.height); }
          else ctx.clearRect(this.selection.x, this.selection.y, this.selection.width, this.selection.height);
          this.compositeAndDisplay(); this.saveState(); this.clearSelection();
        } else if (this.floatingSelection) { this.floatingSelection = null; this.compositeAndDisplay(); }
      }
    });

    document.addEventListener('keyup', e => {
      if (e.code === 'Space') { this._spaceDown = false; this.displayCanvas.style.cursor = ''; }
    });

    this.displayCanvas.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (this.floatingSelection || (this.selectionActive && this.selection)) this.showSelectionResizeDialog();
    });
  }

  // === Canvas Drag-Resize Handles ===

  bindCanvasResizeHandles() {
    const handleR = document.getElementById('resize-handle-right');
    const handleB = document.getElementById('resize-handle-bottom');
    const handleC = document.getElementById('resize-handle-corner');
    let resizing = null;
    let startX, startY, startW, startH;

    const onDown = (type) => (e) => {
      e.preventDefault();
      e.stopPropagation();
      resizing = type;
      startX = e.clientX; startY = e.clientY;
      startW = this.canvasWidth; startH = this.canvasHeight;
      document.body.style.cursor =
        type === 'right' ? 'ew-resize' : type === 'bottom' ? 'ns-resize' : 'nwse-resize';
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    };

    const onMove = (e) => {
      if (!resizing) return;
      const dx = Math.round((e.clientX - startX) / this.zoom);
      const dy = Math.round((e.clientY - startY) / this.zoom);
      let newW = startW, newH = startH;
      if (resizing === 'right' || resizing === 'corner') newW = Math.max(1, startW + dx);
      if (resizing === 'bottom' || resizing === 'corner') newH = Math.max(1, startH + dy);
      // Live preview: just update visual size
      this.canvasWrapper.style.width = Math.round(newW * this.zoom) + 'px';
      this.canvasWrapper.style.height = Math.round(newH * this.zoom) + 'px';
    };

    const onUp = (e) => {
      if (!resizing) return;
      const dx = Math.round((e.clientX - startX) / this.zoom);
      const dy = Math.round((e.clientY - startY) / this.zoom);
      let newW = startW, newH = startH;
      if (resizing === 'right' || resizing === 'corner') newW = Math.max(1, startW + dx);
      if (resizing === 'bottom' || resizing === 'corner') newH = Math.max(1, startH + dy);
      resizing = null;
      document.body.style.cursor = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (newW !== startW || newH !== startH) {
        this.resizeCanvas(newW, newH, 'top-left');
      }
    };

    handleR.addEventListener('mousedown', onDown('right'));
    handleB.addEventListener('mousedown', onDown('bottom'));
    handleC.addEventListener('mousedown', onDown('corner'));
  }

  // === Drag & Drop Files ===

  bindDragDrop() {
    const container = this.canvasContainer;
    container.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); });
    container.addEventListener('drop', (e) => {
      e.preventDefault(); e.stopPropagation();
      const files = e.dataTransfer.files;
      if (files.length > 0) {
        const file = files[0];
        if (file.type.startsWith('image/')) {
          const reader = new FileReader();
          reader.onload = (ev) => {
            const img = new Image();
            img.onload = () => { this._pasteAsFloating(img); };
            img.src = ev.target.result;
          };
          reader.readAsDataURL(file);
        }
      }
    });
  }
}

const app = new PaintApp();
