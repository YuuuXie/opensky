const { contextBridge, ipcRenderer: ipc } = require("electron");
contextBridge.exposeInMainWorld("sky", {
  on: (fn) => {
    ipc.on("setup", (_, name, data) => fn(name, data));
  },
  send: (name, ...args) => {
    if (
      [
        "step",
        "close",
        "minimize",
        "coach",
        "guide",
        "height",
        "drag",
        "reveal",
        "later",
      ].includes(name)
    )
      ipc.send("setup:" + name, ...args);
  },
  invoke: (name, ...args) => {
    if (
      [
        "settings",
        "set",
        "connect",
        "account",
        "copilotAccount",
        "connector",
        "onDevice",
        "permissions",
        "inspectServer",
        "getKey",
        "startAtLogin",
        "setup",
      ].includes(name)
    )
      return ipc.invoke(name, ...args);
  },
});
