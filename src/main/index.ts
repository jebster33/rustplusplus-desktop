import { app, BrowserWindow, ipcMain, Menu, Tray, nativeImage } from 'electron'
import path from 'node:path'
import { store } from './store'
import { AppController } from './app'

const isDev = !app.isPackaged

let win: BrowserWindow | null = null
let tray: Tray | null = null
let controller: AppController | null = null
let quitting = false

// A second launch should surface the running instance, not start a rival one
// that fights over the Rust+ connection and duplicates every notification.
if (!app.requestSingleInstanceLock()) {
  app.exit(0)
}

/**
 * Icons live outside the asar (electron-builder `extraResources`) so both the
 * tray and the window can load them by path in dev and when packaged.
 */
function assetPath(file: string) {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'assets', file)
    : path.join(app.getAppPath(), 'resources', file)
}

function trayIcon() {
  const image = nativeImage.createFromPath(assetPath('tray.png'))
  return image.isEmpty() ? nativeImage.createEmpty() : image
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1040,
    minHeight: 680,
    show: false,
    frame: false,
    backgroundColor: '#0e0d0c',
    titleBarStyle: 'hidden',
    icon: assetPath('icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  win.on('ready-to-show', () => {
    if (!store().settings.startMinimized) win?.show()
  })

  win.on('close', (event) => {
    if (!quitting && store().settings.minimizeToTray) {
      event.preventDefault()
      win?.hide()
    }
  })

  win.on('closed', () => {
    win = null
  })

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  return win
}

function createTray() {
  tray = new Tray(trayIcon())
  tray.setToolTip('Rust++')
  const menu = Menu.buildFromTemplate([
    { label: 'Open Rust++', click: () => controller?.focus() },
    { type: 'separator' },
    {
      label: 'Mute all sounds',
      type: 'checkbox',
      checked: store().settings.masterMute,
      click: (item) => controller?.updateSettings({ masterMute: item.checked })
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        quitting = true
        app.quit()
      }
    }
  ])
  tray.setContextMenu(menu)
  tray.on('double-click', () => controller?.focus())
}

function registerIpc(ctrl: AppController) {
  const handle = (channel: string, fn: (...args: any[]) => any) =>
    ipcMain.handle(channel, (_e, ...args) => fn(...args))

  handle('app:getState', () => ctrl.state())
  handle('app:startPairing', () => ctrl.startPairing())
  handle('app:clearCredentials', () => ctrl.clearCredentials())
  handle('app:importCredentials', (json: string) => ctrl.importCredentials(json))
  handle('app:exportCredentials', () => ctrl.exportCredentials())

  handle('app:selectServer', (id: string) => ctrl.selectServer(id))
  handle('app:removeServer', (id: string) => ctrl.removeServer(id))
  handle('app:renameServer', (id: string, name: string) =>
    ctrl.renameServer(id, name)
  )
  handle('app:reconnect', () => ctrl.reconnect())
  handle('app:addServerManually', (input: any) => ctrl.addServerManually(input))

  handle('app:setSwitch', (id: string, value: boolean) =>
    ctrl.setSwitch(id, value)
  )
  handle('app:refreshDevice', (id: string) => ctrl.refreshDevice(id))
  handle('app:removeDevice', (id: string) => ctrl.removeDevice(id))
  handle('app:updateDevice', (id: string, patch: any) =>
    ctrl.updateDevice(id, patch)
  )

  handle('app:sendTeamMessage', (message: string) =>
    ctrl.sendTeamMessage(message)
  )
  handle('app:promoteToLeader', (steamId: string) =>
    ctrl.promoteToLeader(steamId)
  )

  handle('app:updateSettings', (patch: any) => ctrl.updateSettings(patch))
  handle('app:setAlertRule', (kind: any, patch: any) =>
    ctrl.setAlertRule(kind, patch)
  )
  handle('app:bulkSetAlerts', (kinds: any, patch: any) =>
    ctrl.bulkSetAlerts(kinds, patch)
  )
  handle('app:resetAlerts', () => ctrl.resetAlerts())

  handle('app:markEventsRead', () => ctrl.markEventsRead())
  handle('app:clearEvents', () => ctrl.clearEvents())
  handle('app:testNotification', (kind: any) => ctrl.testNotification(kind))

  ipcMain.on('window:minimize', () => win?.minimize())
  ipcMain.on('window:maximize', () => {
    if (!win) return
    win.isMaximized() ? win.unmaximize() : win.maximize()
  })
  ipcMain.on('window:close', () => win?.close())
  ipcMain.on('app:openExternal', (_e, url: string) => ctrl.openExternal(url))
}

app.on('second-instance', () => controller?.focus())

app.whenReady().then(() => {
  // Must match `build.appId` — Windows keys toast notifications off this.
  app.setAppUserModelId('com.rustpp.desktop')

  controller = new AppController()
  registerIpc(controller)

  const window = createWindow()
  controller.attach(window)
  createTray()

  if (store().settings.launchOnStartup) {
    app.setLoginItemSettings({ openAtLogin: true, openAsHidden: true })
  }

  controller.start()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      const w = createWindow()
      controller?.attach(w)
    } else {
      controller?.focus()
    }
  })
})

app.on('before-quit', () => {
  quitting = true
  controller?.shutdown()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
