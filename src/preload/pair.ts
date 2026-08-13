import { contextBridge, ipcRenderer } from 'electron'

/**
 * The Rust+ login page detects the official mobile client by the presence of
 * `window.ReactNativeWebView` and posts the Steam auth payload to it. Exposing
 * the same shape lets the pairing window capture that payload without the
 * `--disable-web-security` Chrome hack the CLI tools rely on.
 */
contextBridge.exposeInMainWorld('ReactNativeWebView', {
  postMessage: (message: string) => {
    ipcRenderer.send('rustplus:steam-auth', message)
  }
})
