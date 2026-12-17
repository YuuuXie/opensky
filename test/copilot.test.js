const test = require("node:test");
const assert = require("node:assert/strict");
const {
  Copilot,
  copilotModels,
  imageData,
  runtimeEnvironment,
} = require("../app/copilot");

const first =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=";
const second =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2w==";

function fakeRuntime(t) {
  return class FakeRuntime {
    static latest;

    constructor(home) {
      this.home = home;
      this.closed = false;
      FakeRuntime.latest = this;
    }

    async start() {
      this.started = true;
    }

    async auth() {
      return { isAuthenticated: true };
    }

    async models() {
      return [{ id: "copilot-vision", name: "Copilot Vision" }];
    }

    async createSession(options, handler) {
      this.options = options;
      this.handler = handler;
      this.session = {
        sessionId: "synthetic-session",
        aborted: false,
        async abort() {
          this.aborted = true;
        },
        async disconnect() {
          this.disconnected = true;
        },
        async sendAndWait(message) {
          this.message = message;
          this.toolResult = await handler(
            {
              steps: [
                {
                  action: "scroll",
                  dy: 120,
                  effect: "none",
                },
              ],
            },
            { toolCallId: "synthetic-call" },
          );
          return { data: { content: "The page moved." } };
        },
      };
      return this.session;
    }

    async close(session) {
      this.closed = true;
      this.closedSession = session;
    }
  };
}

function callbacks() {
  return {
    copilotHome: "synthetic-home",
    model: "copilot-vision",
    preferences: "Be careful.",
    language: "en",
    arm() {},
    cancel() {},
    status() {},
    fail(error) {
      throw Error(error);
    },
    frame: async () => first,
    observe: async () => "Synthetic control hint",
    act: async (steps) => {
      callbacks.latestSteps = steps;
      return "Scrolled down";
    },
    done() {},
  };
}

test("Copilot sends a screenshot and receives only reviewed desktop tools", async () => {
  const Transport = fakeRuntime();
  let image = 0;
  const options = callbacks();
  options.frame = async () => [first, second][image++];
  const answers = [];
  options.done = (answer) => answers.push(answer);
  const bot = new Copilot(null, options, Transport);
  await bot.ready;

  await bot.ask("Scroll down");

  const runtime = Transport.latest;
  assert.equal(runtime.options.model, "copilot-vision");
  assert.equal(runtime.options.systemMessage.mode, "replace");
  assert.equal(runtime.options.git.enableHostGitOperations, false);
  assert.equal(runtime.options.state.enableCrossSessionStore, false);
  assert.equal(runtime.options.execution.maxToolTurns, 20);
  assert.deepEqual(callbacks.latestSteps, [
    { action: "scroll", dy: 120, effect: "none" },
  ]);
  assert.equal(runtime.session.message.prompt.includes("Scroll down"), true);
  assert.equal(
    runtime.session.message.prompt.includes("Synthetic control hint"),
    true,
  );
  assert.equal(runtime.session.message.attachments[0].type, "blob");
  assert.equal(
    runtime.session.message.attachments[0].data,
    imageData(first).data,
  );
  assert.equal(runtime.session.toolResult.resultType, "success");
  assert.equal(runtime.session.toolResult.binaryResultsForLlm[0].type, "image");
  assert.equal(
    runtime.session.toolResult.binaryResultsForLlm[0].data,
    imageData(second).data,
  );
  assert.deepEqual(answers, ["The page moved."]);
  bot.close();
});

test("Copilot cancels late tool work and rejects overlapping calls", async () => {
  const Transport = fakeRuntime();
  const options = callbacks();
  let acted = 0;
  let release;
  options.act = () => {
    acted++;
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  const bot = new Copilot(null, options, Transport);
  await bot.ready;
  bot.current = { pending: false, reply: "", lastFrame: imageData(first).hash };

  const firstTool = bot.desktop(
    { steps: [{ action: "wait", seconds: 1, effect: "none" }] },
    {},
  );
  await assert.rejects(
    bot.desktop(
      { steps: [{ action: "wait", seconds: 1, effect: "none" }] },
      {},
    ),
    /Duplicate/,
  );
  bot.interrupt();
  release("Done");
  const stopped = await firstTool;
  assert.equal(stopped.resultType, "failure");
  assert.match(stopped.error, /request stopped/);
  assert.equal(acted, 1);
  assert.equal(Transport.latest.session.aborted, true);
  bot.close();
});

test("an action failure stops the turn before a retry can run", async () => {
  const Transport = fakeRuntime();
  const options = callbacks();
  let actions = 0;
  const errors = [];
  options.act = async () => {
    actions++;
    throw Error("Paused · You took control");
  };
  options.error = (message) => errors.push(message);
  const bot = new Copilot(null, options, Transport);
  await bot.ready;
  bot.current = { pending: false, reply: "", lastFrame: imageData(first).hash };

  const result = await bot.desktop(
    { steps: [{ action: "click", x: 20, y: 30, effect: "none" }] },
    {},
  );
  assert.equal(result.resultType, "failure");
  assert.equal(bot.current, null);
  assert.deepEqual(errors, ["Paused · You took control"]);
  await assert.rejects(
    bot.desktop(
      { steps: [{ action: "click", x: 30, y: 40, effect: "none" }] },
      {},
    ),
    /late|unsupported/,
  );
  assert.equal(actions, 1);
  bot.close();
});

test("a replacement turn waits for the old turn to abort", async () => {
  const Transport = fakeRuntime();
  const options = callbacks();
  let frames = 0;
  let sends = 0;
  options.frame = async () => {
    frames++;
    return first;
  };
  const bot = new Copilot(null, options, Transport);
  await bot.ready;
  let releaseAbort;
  Transport.latest.session.abort = () =>
    new Promise((resolve) => {
      releaseAbort = resolve;
    });
  Transport.latest.session.sendAndWait = async () => {
    sends++;
    return { data: { content: "Done" } };
  };

  bot.interrupt();
  const next = bot.ask("Try again");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(frames, 0);
  assert.equal(sends, 0);
  releaseAbort();
  await next;
  assert.equal(frames, 1);
  assert.equal(sends, 1);
  bot.close();
});

test("Copilot model discovery can stop before sign-in", async () => {
  class LoggedOut {
    async start() {}
    async auth() {
      return { isAuthenticated: false };
    }
    async close() {
      this.closed = true;
    }
  }
  const models = await copilotModels(
    "synthetic-home",
    false,
    () => {},
    LoggedOut,
  );
  assert.deepEqual(models, []);
});

test("explicit Copilot sign-in always offers account selection", async () => {
  class Authenticated {
    async start() {}
    async auth() {
      return { isAuthenticated: true };
    }
    async login() {
      this.selected = true;
    }
    async models() {
      return [{ id: "copilot-vision" }];
    }
    async close() {}
  }
  let selected = false;
  class Transport extends Authenticated {
    async login() {
      selected = true;
    }
  }
  const models = await copilotModels(
    "synthetic-home",
    true,
    () => {},
    Transport,
  );
  assert.equal(selected, true);
  assert.deepEqual(models, [{ id: "copilot-vision" }]);
});

test("only valid inline desktop images become Copilot attachments", () => {
  assert.equal(imageData(first).mimeType, "image/png");
  assert.equal(imageData("https://example.com/screen.png"), null);
  assert.equal(imageData("data:image/png;base64,not+valid="), null);
  assert.equal(imageData("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), null);
});

test("the Copilot runtime inherits only non-secret operating-system state", () => {
  const previous = {
    GH_TOKEN: process.env.GH_TOKEN,
    GITHUB_TOKEN: process.env.GITHUB_TOKEN,
    OPENSKY_CUSTOM_API_KEY: process.env.OPENSKY_CUSTOM_API_KEY,
    PATH: process.env.PATH,
    TEMP: process.env.TEMP,
  };
  process.env.GH_TOKEN = "synthetic-gh-token";
  process.env.GITHUB_TOKEN = "synthetic-github-token";
  process.env.OPENSKY_CUSTOM_API_KEY = "synthetic-provider-key";
  process.env.PATH = "synthetic-path";
  process.env.TEMP = "synthetic-temp";
  try {
    const env = runtimeEnvironment();
    assert.equal(env.PATH, "synthetic-path");
    assert.equal(env.TEMP, "synthetic-temp");
    assert.equal(env.COPILOT_TELEMETRY_DISABLED, "true");
    assert.equal(env.GH_TOKEN, undefined);
    assert.equal(env.GITHUB_TOKEN, undefined);
    assert.equal(env.OPENSKY_CUSTOM_API_KEY, undefined);
  } finally {
    for (const [name, value] of Object.entries(previous))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  }
});

test("all packages leave Copilot's native runtime outside the Electron archive", () => {
  const build = require("../package.json").build;
  const runtime = "node_modules/@microsoft/copilot-sdk-*/**/*";
  assert(build.asarUnpack.includes(runtime));
  assert(
    build.linux.asarUnpack.includes(runtime),
    "Linux's overrides must retain the common Copilot rule.",
  );
});
