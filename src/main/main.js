const { app, BrowserWindow, Menu, dialog, ipcMain, clipboard, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const heicConvert = require('heic-convert');

app.commandLine.appendSwitch('use-mock-keychain');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 650,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 12, y: 12 },
  });

  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));

  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'New', accelerator: 'CmdOrCtrl+N', click: () => mainWindow.webContents.send('new-canvas') },
        { label: 'Open', accelerator: 'CmdOrCtrl+O', click: () => openFile() },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => mainWindow.webContents.send('save-file') },
        { label: 'Save As...', accelerator: 'CmdOrCtrl+Shift+S', click: () => saveFileAs() },
        { label: 'Export...', accelerator: 'CmdOrCtrl+E', click: () => mainWindow.webContents.send('export-dialog') },
        { type: 'separator' },
        { label: 'Batch Resize...', click: () => mainWindow.webContents.send('batch-resize-dialog') },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => mainWindow.webContents.send('undo') },
        { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', click: () => mainWindow.webContents.send('redo') },
        { type: 'separator' },
        { label: 'Cut', accelerator: 'CmdOrCtrl+X', click: () => mainWindow.webContents.send('cut') },
        { label: 'Copy', accelerator: 'CmdOrCtrl+C', click: () => mainWindow.webContents.send('copy') },
        { label: 'Paste', accelerator: 'CmdOrCtrl+V', click: () => mainWindow.webContents.send('paste') },
        { type: 'separator' },
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: () => mainWindow.webContents.send('select-all') },
        { label: 'Deselect', accelerator: 'CmdOrCtrl+D', click: () => mainWindow.webContents.send('deselect') },
      ],
    },
    {
      label: 'Image',
      submenu: [
        { label: 'Crop to Selection', click: () => mainWindow.webContents.send('crop') },
        { label: 'Resize Canvas...', click: () => mainWindow.webContents.send('resize-canvas-dialog') },
        { type: 'separator' },
        { label: 'Flip Horizontal', click: () => mainWindow.webContents.send('flip-horizontal') },
        { label: 'Flip Vertical', click: () => mainWindow.webContents.send('flip-vertical') },
        { label: 'Rotate 90 CW', click: () => mainWindow.webContents.send('rotate-cw') },
        { label: 'Rotate 90 CCW', click: () => mainWindow.webContents.send('rotate-ccw') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => mainWindow.webContents.send('zoom-in') },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => mainWindow.webContents.send('zoom-out') },
        { label: 'Reset Zoom', accelerator: 'CmdOrCtrl+0', click: () => mainWindow.webContents.send('zoom-reset') },
        { type: 'separator' },
        { label: 'Toggle Grid', accelerator: 'CmdOrCtrl+G', click: () => mainWindow.webContents.send('toggle-grid') },
        { label: 'Toggle Rulers', accelerator: 'CmdOrCtrl+R', click: () => mainWindow.webContents.send('toggle-rulers') },
        { label: 'Toggle Transparency', click: () => mainWindow.webContents.send('toggle-transparency') },
        { type: 'separator' },
        { label: 'Toggle Theme', click: () => mainWindow.webContents.send('toggle-theme') },
        { type: 'separator' },
        { role: 'toggleDevTools' },
      ],
    },
  ];

  if (process.platform === 'darwin') {
    template.unshift({
      label: app.getName(),
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    });
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function openFile() {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp', 'heic', 'heif'] },
    ],
  });
  if (!result.canceled && result.filePaths.length > 0) {
    const filePath = result.filePaths[0];
    const data = fs.readFileSync(filePath);
    const ext = path.extname(filePath).slice(1).toLowerCase();
    let base64;
    if (ext === 'heic' || ext === 'heif') {
      const outputBuffer = await heicConvert({ buffer: data, format: 'PNG' });
      base64 = `data:image/png;base64,${Buffer.from(outputBuffer).toString('base64')}`;
    } else {
      const mimeType = ext === 'jpg' ? 'jpeg' : ext;
      base64 = `data:image/${mimeType};base64,${data.toString('base64')}`;
    }
    mainWindow.webContents.send('file-opened', { path: filePath, data: base64 });
  }
}

async function saveFileAs() {
  const result = await dialog.showSaveDialog(mainWindow, {
    filters: [
      { name: 'PNG', extensions: ['png'] },
      { name: 'JPEG', extensions: ['jpg'] },
      { name: 'BMP', extensions: ['bmp'] },
      { name: 'WebP', extensions: ['webp'] },
    ],
  });
  if (!result.canceled) {
    mainWindow.webContents.send('save-file-as', result.filePath);
  }
}

ipcMain.handle('save-image', async (event, { filePath, dataUrl }) => {
  const base64Data = dataUrl.replace(/^data:image\/\w+;base64,/, '');
  fs.writeFileSync(filePath, Buffer.from(base64Data, 'base64'));
  return true;
});

ipcMain.on('open-file', () => openFile());

ipcMain.on('trigger-save-as', async (event, ext) => {
  const filters = [];
  if (ext === 'jpg') filters.push({ name: 'JPEG', extensions: ['jpg'] });
  else if (ext === 'webp') filters.push({ name: 'WebP', extensions: ['webp'] });
  else filters.push({ name: 'PNG', extensions: ['png'] });
  const result = await dialog.showSaveDialog(mainWindow, { filters });
  if (!result.canceled) {
    mainWindow.webContents.send('save-file-as', result.filePath);
  }
});

ipcMain.handle('get-clipboard-image', async () => {
  // Try image data first
  const image = clipboard.readImage();
  if (!image.isEmpty()) return image.toDataURL();

  // Try file paths (Finder copy)
  if (process.platform === 'darwin') {
    const filePaths = clipboard.readBuffer('NSFilenamesPboardType');
    if (filePaths && filePaths.length > 0) {
      try {
        const plist = filePaths.toString('utf8');
        const match = plist.match(/<string>(.*?)<\/string>/);
        if (match) {
          const fp = match[1];
          const ext = path.extname(fp).slice(1).toLowerCase();
          const imgExts = ['png','jpg','jpeg','bmp','webp','heic','heif','gif','tiff','tif'];
          if (imgExts.includes(ext)) {
            const data = fs.readFileSync(fp);
            if (ext === 'heic' || ext === 'heif') {
              const converted = await heicConvert({ buffer: data, format: 'PNG' });
              return `data:image/png;base64,${Buffer.from(converted).toString('base64')}`;
            }
            const mime = ext === 'jpg' ? 'jpeg' : ext;
            return `data:image/${mime};base64,${data.toString('base64')}`;
          }
        }
      } catch (e) { /* ignore parse errors */ }
    }
  }
  return null;
});

ipcMain.handle('get-system-fonts', async () => {
  // Return common fonts available on macOS
  return [
    'Arial', 'Helvetica', 'Helvetica Neue', 'Times New Roman', 'Georgia',
    'Courier New', 'Verdana', 'Trebuchet MS', 'Impact', 'Comic Sans MS',
    'Futura', 'Avenir', 'Avenir Next', 'Gill Sans', 'Optima',
    'Palatino', 'Baskerville', 'Didot', 'American Typewriter',
    'Menlo', 'Monaco', 'SF Pro', 'SF Mono', 'Noteworthy', 'Marker Felt',
    'Chalkboard SE', 'Copperplate', 'Papyrus', 'Brush Script MT',
  ];
});

ipcMain.handle('batch-resize-open', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp', 'heic', 'heif'] },
    ],
  });
  if (!result.canceled) return result.filePaths;
  return [];
});

ipcMain.handle('batch-resize-save-dir', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'createDirectory'],
  });
  if (!result.canceled) return result.filePaths[0];
  return null;
});

ipcMain.handle('batch-resize-process', async (event, { files, width, height, outputDir, format, quality }) => {
  const sharp = require('sharp');
  const results = [];
  for (const file of files) {
    try {
      const ext = path.extname(file).slice(1).toLowerCase();
      let input;
      if (ext === 'heic' || ext === 'heif') {
        const data = fs.readFileSync(file);
        const converted = await heicConvert({ buffer: data, format: 'PNG' });
        input = Buffer.from(converted);
      } else {
        input = file;
      }
      const baseName = path.basename(file, path.extname(file));
      const outExt = format || 'png';
      const outPath = path.join(outputDir, `${baseName}_resized.${outExt}`);
      let pipeline = sharp(input).resize(width || null, height || null, { fit: 'inside' });
      if (outExt === 'jpg' || outExt === 'jpeg') pipeline = pipeline.jpeg({ quality: quality || 85 });
      else if (outExt === 'webp') pipeline = pipeline.webp({ quality: quality || 85 });
      else if (outExt === 'png') pipeline = pipeline.png();
      await pipeline.toFile(outPath);
      results.push({ file, success: true, output: outPath });
    } catch (err) {
      results.push({ file, success: false, error: err.message });
    }
  }
  return results;
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
