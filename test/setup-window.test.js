const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const Module = require("node:module");

// Only the window events matter here, so Electron itself isn't needed.
const load = Module._load;
Module._load = function (name, ...rest) {
  return name === "electron" ? {} : load.call(this, name, ...rest);
};
const { Setup, steps, whenDrawn } = require("../app/setup-window");
Module._load = load;

test("Copilot is an accepted setup step", () => {
  assert(steps.includes("copilot"));
});

test("leaving Copilot setup cancels sign-in once", () => {
  let cancelled = 0;
  const setup = Object.assign(Object.create(Setup.prototype), {
    step: "copilot",
    cancelCopilot: () => cancelled++,
    remember() {},
  });
  setup.moved("ai");
  setup.moved("chatgpt");
  assert.equal(cancelled, 1);
});

test("closing Copilot setup cancels sign-in once", () => {
  let cancelled = 0;
  const setup = Object.assign(Object.create(Setup.prototype), {
    step: "copilot",
    cancelCopilot: () => cancelled++,
    endCoach() {},
    endHelper() {},
    window: { isDestroyed: () => false, destroy() {} },
  });
  setup.close();
  setup.close();
  assert.equal(cancelled, 1);
});

function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const win = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isDestroyed: () => false,
  });
  const state = { win, shown: 0 };
  whenDrawn(win, () => state.shown++);
  state.drawn = () => win.emit("ready-to-show");
  state.loaded = () => win.webContents.emit("did-finish-load");
  state.later = () => t.mock.timers.tick(5000);
  return state;
}

for (const [name, order] of [
  ["drawn before it loads", ["drawn", "loaded", "later"]],
  ["loaded before it is drawn", ["loaded", "drawn", "later"]],
  ["never drawn", ["loaded", "later"]],
  ["drawn after the fallback", ["loaded", "later", "drawn"]],
])
  test("a setup window " + name + " shows exactly once", (t) => {
    const state = fixture(t);
    for (const step of order) state[step]();
    assert.equal(state.shown, 1);
    assert.equal(state.win.webContents.listenerCount("did-finish-load"), 0);
  });

test("a setup window closed before the fallback stays closed", (t) => {
  const state = fixture(t);
  state.loaded();
  state.win.emit("closed");
  state.later();
  assert.equal(state.shown, 0);
});
