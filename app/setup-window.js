const {
  app,
  BrowserWindow,
  ipcMain,
  nativeImage,
  screen,
  shell,
} = require("electron");
const path = require("node:path");
const { Speech } = require("./speech");

const mac = process.platform === "darwin";
const size = { width: 720, height: 596 };
const steps = [
  "welcome",
  "mic",
  "voice",
  "ai",
  "chatgpt",
  "copilot",
  "local",
  "key",
  "server",
  "access",
  "shortcut",
  "practice",
  "ready",
];

// A hidden window can miss its first-paint event on a busy computer. Setup
// would then wait for a window nobody can see, so show it soon after it loads.
function whenDrawn(win, show) {
  let timer;
  const { webContents } = win;
  const loaded = () => {
    timer = setTimeout(once, 1000);
  };
  const cancel = () => {
    clearTimeout(timer);
    win.off("ready-to-show", once);
    win.off("closed", cancel);
    webContents.off("did-finish-load", loaded);
  };
  function once() {
    cancel();
    if (!win.isDestroyed()) show();
  }
  win.once("ready-to-show", once);
  win.once("closed", cancel);
  webContents.once("did-finish-load", loaded);
}

// First-run setup, and the place where an AI is connected later. Owns three
// windows: setup itself, the tile that is dragged into System Settings, and
// the panel that guides the practice tasks on the real desktop.
class Setup {
  constructor(deps) {
    Object.assign(this, deps);
    this.step = "welcome";
    const on = (name, fn) =>
      ipcMain.on("setup:" + name, (event, ...args) => {
        if (this.owns(event)) fn(...args, event);
      });
    on("step", (step) => this.moved(step));
    on("close", () => this.window?.close());
    on("minimize", () => this.window?.minimize());
    on("coach", (action) => this.send("coach", action));
    on("guide", (card) => this.guide(card));
    on("height", (height) => this.fitCoach(height));
    on("drag", (event) => this.drag(event));
    on("reveal", () => shell.showItemInFolder(this.bundle()));
    on("later", () => this.endHelper());
  }
  // Only these windows may use the setup channels, never a frame inside them.
  owns(event) {
    return [this.window, this.helper, this.coach].some(
      (win) =>
        win &&
        !win.isDestroyed() &&
        event.sender === win.webContents &&
        event.senderFrame === win.webContents.mainFrame,
    );
  }
  send(name, data) {
    for (const win of [this.window, this.helper, this.coach])
      if (win && !win.isDestroyed()) win.webContents.send("setup", name, data);
  }
  create(file, options) {
    const win = new BrowserWindow({
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      hasShadow: mac,
      show: false,
      title: "Opensky",
      webPreferences: {
        preload: path.join(__dirname, "setup-preload.js"),
        sandbox: true,
        contextIsolation: true,
      },
      ...options,
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    win.loadFile(path.join(__dirname, file + ".html"));
    return win;
  }
  get active() {
    return !!this.window && !this.window.isDestroyed();
  }
  open(step) {
    const wanted = steps.includes(step) ? step : undefined;
    if (this.active) {
      if (wanted) this.window.webContents.send("setup", "go", wanted);
      this.returnToWindow();
      return;
    }
    this.start = wanted;
    const { workArea } = screen.getPrimaryDisplay();
    // On a small screen it shrinks, to 80% at most.
    const scale = Math.max(
      0.8,
      Math.min(
        1,
        workArea.width / (size.width + 32),
        workArea.height / (size.height + 32),
      ),
    );
    const width = Math.round(size.width * scale);
    const height = Math.round(size.height * scale);
    const win = (this.window = this.create("setup", {
      width,
      height,
      x: Math.round(workArea.x + (workArea.width - width) / 2),
      // A little below the middle leaves room for the bar above it.
      y: Math.round(
        workArea.y + Math.max(0, (workArea.height - height) * 0.55),
      ),
    }));
    win.webContents.on("did-finish-load", () =>
      win.webContents.setZoomFactor(scale),
    );
    whenDrawn(win, () => {
      if (win.isDestroyed()) return;
      win.show();
      this.opened?.();
    });
    win.on("closed", () => {
      if (this.step === "copilot") {
        this.step = "";
        this.cancelCopilot?.();
      }
      this.window = null;
      this.stopTrial();
      this.endHelper();
      this.endCoach();
      this.closed?.();
    });
  }
  begin() {
    return { step: this.start, sizes: size };
  }
  returnToWindow() {
    this.endHelper();
    if (!this.active) return;
    if (this.window.isMinimized()) this.window.restore();
    this.window.show();
    this.window.focus();
  }
  moved(step) {
    if (!steps.includes(step)) return;
    const before = this.step;
    this.step = step;
    if (before === "copilot" && step !== "copilot") this.cancelCopilot?.();
    if (before === "voice" && step !== "voice") this.stopTrial();
    if (before === "practice" && step !== "practice") this.endCoach();
    if (step === "practice") this.startCoach();
    this.remember?.(step);
  }

  /* Trying the voice. The same speech server and microphone as later, but
     nothing reaches an AI and no words are acted on outside this window. */
  startTrial() {
    this.stopTrial();
    const turn = { controller: new AbortController() };
    const speech = new Speech(
      () => {},
      async (audio, pending) => {
        try {
          const text = await speech.transcript(
            audio,
            turn.controller.signal,
            pending,
          );
          if (this.trial === speech) this.heard(text);
        } catch {
          if (this.trial === speech) this.send("heard", { failed: true });
        }
      },
      null,
      16000,
    );
    speech.useLocalTranscription((audio, signal) =>
      this.transcribe(audio, signal),
    );
    speech.turn = turn;
    this.trial = speech;
  }
  heard(text) {
    this.send("heard", { text, scroll: !!text && this.isScroll(text) });
  }
  // The microphone couldn't be used. Setup says so and offers a way on.
  failedTrial(reason = "") {
    this.stopTrial();
    this.send("heard", { failed: true, reason });
  }
  audio(bytes) {
    this.trial?.push(bytes);
  }
  stopTrial() {
    const { trial } = this;
    if (!trial) return;
    this.trial = null;
    trial.turn.controller.abort();
    trial.reset();
    this.stopListening();
  }

  /* Dragging Opensky into a list in System Settings. macOS decides. Opensky
     only watches whether the permission changed. */
  bundle() {
    const program = app.getPath("exe");
    const at = program.indexOf(".app/");
    return at < 0 ? program : program.slice(0, at + 4);
  }
  async showHelper(kind) {
    this.endHelper(false);
    this.kind = kind;
    const { workArea } = screen.getPrimaryDisplay();
    const width = 500;
    const height = 112;
    const helper = (this.helper = this.create("helper", {
      width,
      height,
      x: Math.round(workArea.x + (workArea.width - width) / 2),
      y: workArea.y + workArea.height - height - 28,
      alwaysOnTop: true,
      skipTaskbar: true,
      // System Settings keeps the focus while the tile is dragged.
      ...(mac ? { type: "panel" } : {}),
    }));
    helper.setAlwaysOnTop(true, "floating");
    helper.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    whenDrawn(helper, () => {
      if (!helper.isDestroyed()) helper.showInactive();
    });
    if (this.active) this.window.hide();
    clearInterval(this.watch);
    this.watch = setInterval(() => {
      const state = this.permissions();
      this.send("access", state);
      if ((kind === "ctl" ? state.input : state.screen) === "ready")
        this.granted(kind);
    }, 500);
  }
  granted(kind) {
    this.endHelper();
    this.send("granted", kind);
  }
  endHelper(back = true) {
    clearInterval(this.watch);
    this.watch = null;
    const helper = this.helper;
    this.helper = null;
    if (!helper) return;
    if (!helper.isDestroyed()) helper.destroy();
    if (back && this.active) {
      this.window.show();
      this.window.focus();
    }
  }
  drag(event) {
    if (event.sender !== this.helper?.webContents) return;
    const icon = nativeImage
      .createFromPath(path.join(__dirname, "../assets/icon.png"))
      .resize({ width: 74, height: 74 });
    event.sender.startDrag({ file: this.bundle(), icon });
  }

  /* Practice happens on the real desktop, with the real bar. */
  startCoach() {
    if (this.coach && !this.coach.isDestroyed()) return;
    const { workArea } = screen.getPrimaryDisplay();
    const width = Math.min(660, workArea.width - 140);
    this.coach = this.create("coach", {
      width,
      height: 158,
      x: Math.round(workArea.x + (workArea.width - width) / 2),
      y: workArea.y + workArea.height - 158 - 22,
      alwaysOnTop: true,
      skipTaskbar: true,
      ...(mac ? { type: "panel" } : {}),
    });
    const coach = this.coach;
    coach.setAlwaysOnTop(true, "floating");
    whenDrawn(coach, () => {
      if (coach.isDestroyed()) return;
      coach.showInactive();
      if (this.active) this.window.hide();
      this.showBar();
    });
  }
  guide(card) {
    this.card = card;
    if (this.coach && !this.coach.isDestroyed())
      this.coach.webContents.send("setup", "guide", card);
  }
  fitCoach(height) {
    if (!this.coach || this.coach.isDestroyed() || !Number.isFinite(height))
      return;
    const bounds = this.coach.getBounds();
    const { workArea } = screen.getDisplayMatching(bounds);
    const next = Math.max(120, Math.min(320, Math.ceil(height)));
    this.coach.setBounds({
      ...bounds,
      height: next,
      y: workArea.y + workArea.height - next - 22,
    });
    if (mac) this.coach.invalidateShadow();
  }
  endCoach() {
    const coach = this.coach;
    this.coach = null;
    if (coach && !coach.isDestroyed()) coach.destroy();
    if (coach && this.active) this.returnToWindow();
  }
  // The shortcut was pressed while setup waits for exactly that.
  pressed() {
    if (!this.active || this.step !== "shortcut") return false;
    this.send("pressed");
    return true;
  }
  ended(kind) {
    if (this.step === "practice" && this.active) this.send("ended", kind);
  }
  close() {
    if (this.step === "copilot") {
      this.step = "";
      this.cancelCopilot?.();
    }
    this.endCoach();
    this.endHelper(false);
    if (this.active) this.window.destroy();
  }
}
module.exports = { Setup, steps, whenDrawn };
