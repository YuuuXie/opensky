const { createHash } = require("node:crypto");
const { mkdirSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { dirname, join } = require("node:path");
const { tool, validate, LocalCommands } = require("./commands");
const { ready, transcribe } = require("./local-services");
const { instructions } = require("./realtime");
const { Speech, noTranscript } = require("./speech");

function runtimeEnvironment() {
  const allowed = new Set(
    [
      "APPDATA",
      "COMSPEC",
      "HOMEDRIVE",
      "HOMEPATH",
      "HOME",
      "LANG",
      "LOCALAPPDATA",
      "PATH",
      "PATHEXT",
      "SYSTEMDRIVE",
      "SYSTEMROOT",
      "TEMP",
      "TMP",
      "USERPROFILE",
      "WINDIR",
    ].map((name) => name.toUpperCase()),
  );
  const env = {};
  for (const [name, value] of Object.entries(process.env))
    if (value !== undefined && allowed.has(name.toUpperCase()))
      env[name] = value;
  env.COPILOT_TELEMETRY_DISABLED = "true";
  return env;
}

function defaultCopilotHome() {
  if (process.env.OPENSKY_COPILOT_HOME) return process.env.OPENSKY_COPILOT_HOME;
  if (process.platform === "win32")
    return join(
      process.env.APPDATA ||
        join(process.env.USERPROFILE || tmpdir(), "AppData", "Roaming"),
      "Opensky",
      "copilot",
    );
  return join(
    process.env.XDG_CONFIG_HOME ||
      join(process.env.HOME || tmpdir(), ".config"),
    "opensky",
    "copilot",
  );
}

function imageData(url) {
  const match =
    typeof url === "string" &&
    /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
  if (!match || match[2].length % 4) return null;
  const mimeType = "image/" + match[1];
  return {
    data: match[2],
    mimeType,
    hash: createHash("sha256").update(url).digest("hex"),
  };
}

function runtimePath(platform = process.platform, arch = process.arch) {
  const target =
    platform === "linux"
      ? `${platform}-${arch}`
      : platform === "darwin" || platform === "win32"
        ? `${platform}-${arch}`
        : "";
  if (!target) return;
  try {
    const root = dirname(
      require.resolve(`@microsoft/copilot-sdk-${target}/package.json`),
    );
    const file = join(
      root,
      "prebuilds",
      target,
      platform === "win32" ? "copilot-runtime.exe" : "copilot-runtime",
    );
    return file.includes(".asar" + require("node:path").sep)
      ? file.replace(
          ".asar" + require("node:path").sep,
          ".asar.unpacked" + require("node:path").sep,
        )
      : file;
  } catch {
    return;
  }
}

function navigation(step) {
  return (
    step?.action === "scroll" ||
    step?.action === "open" ||
    (step?.action === "press" &&
      /^(?:primary\+[0-9tfl=-]|ctrl\+(?:shift\+)?tab|pageup|pagedown|left|right|up|down)$/.test(
        step.text,
      ))
  );
}

class Runtime {
  constructor(baseDirectory) {
    const {
      CopilotClient,
      RuntimeConnection,
      ToolSet,
    } = require("@microsoft/copilot-sdk");
    this.defineTool = require("@microsoft/copilot-sdk").defineTool;
    this.baseDirectory = baseDirectory;
    mkdirSync(baseDirectory, { recursive: true });
    this.client = new CopilotClient({
      mode: "empty",
      runtime: RuntimeConnection.forSpawnedStdio({
        baseDirectory,
        path: runtimePath(),
        env: runtimeEnvironment(),
        workingDirectory: baseDirectory,
      }),
    });
    this.toolSet = new ToolSet().addCustom(tool.name);
  }

  async start() {
    await this.client.start();
  }

  auth() {
    return this.client.getAuthStatus();
  }

  async login(openExternal) {
    const session = await this.client.createSession({
      clientName: "opensky-sign-in",
      workingDirectory: this.baseDirectory,
      tools: { availableTools: [] },
      enableConfigDiscovery: false,
      instructions: { skipCustomInstructions: true },
      state: {
        infiniteSessions: { enabled: false },
        skipEmbeddingRetrieval: true,
        enableCrossSessionStore: false,
      },
      github: { telemetryEnabled: false },
      execution: { maxToolTurns: 0 },
    });
    try {
      let started = await session.rpc.accounts.login.begin({
        kind: "gitHub",
        method: "web",
        mode: "selectAccount",
      });
      let step = started.step;
      while (step.kind !== "completed" && step.kind !== "error") {
        if (step.kind === "open-url") {
          const url = new URL(step.url);
          if (url.protocol !== "https:" || url.hostname !== "github.com")
            throw Error("Unexpected GitHub sign-in location.");
          await openExternal(url.href);
        }
        if (step.kind === "device-code")
          throw Error("Use the browser sign-in to connect GitHub Copilot.");
        step = await session.rpc.accounts.login.advance({
          flowId: started.flowId,
        });
      }
      if (step.kind === "error") throw Error(step.message);
      if (step.result.status !== "completed")
        throw Error("GitHub Copilot sign-in did not finish.");
    } finally {
      await this.removeSession(session);
    }
  }

  async models() {
    const models = await this.client.listModels();
    return models
      .filter(
        (model) =>
          model.capabilities?.supports?.vision === true &&
          model.capabilities?.supports?.toolCalls === true,
      )
      .map((model) => ({ id: model.id, name: model.name }));
  }

  async createSession(options, handler) {
    return this.client.createSession({
      ...options,
      tools: {
        availableTools: this.toolSet,
        definitions: [
          this.defineTool(tool.name, {
            description: tool.description,
            parameters: tool.parameters,
            handler,
            skipPermission: true,
            defer: "never",
          }),
        ],
      },
    });
  }

  async close(session) {
    const errors = [];
    try {
      await this.removeSession(session);
    } catch (error) {
      errors.push(error);
    }
    try {
      errors.push(...(await bounded(this.client.stop(), 5000)));
    } catch (error) {
      errors.push(error);
      await this.client
        .forceStop()
        .catch((forceError) => errors.push(forceError));
    }
    if (errors.length)
      throw new AggregateError(errors, "Copilot cleanup failed.");
  }

  async removeSession(session) {
    if (!session) return;
    const id = session.sessionId;
    const errors = [];
    for (const step of [
      () => session.abort(),
      () => session.disconnect(),
      () => this.client.deleteSession(id),
    ])
      await bounded(step(), 3000).catch((error) => errors.push(error));
    if (errors.length)
      throw new AggregateError(errors, "Could not delete Copilot session.");
  }
}

async function copilotModels(
  baseDirectory,
  login,
  openExternal,
  Transport = Runtime,
  signal,
) {
  const runtime = new Transport(baseDirectory);
  let timer;
  const cancelled = () =>
    new Promise((_, reject) => {
      if (!signal) return;
      if (signal.aborted)
        return reject(
          Object.assign(Error("Cancelled"), { name: "AbortError" }),
        );
      signal.addEventListener(
        "abort",
        () => reject(Object.assign(Error("Cancelled"), { name: "AbortError" })),
        { once: true },
      );
    });
  try {
    const work = async () => {
      await runtime.start();
      if (login) await runtime.login(openExternal);
      if (!(await runtime.auth()).isAuthenticated) return [];
      return await runtime.models();
    };
    return await Promise.race(signal ? [work(), cancelled()] : [work()]);
  } finally {
    clearTimeout(timer);
    await runtime.close().catch(() => {});
  }
}

function bounded(value, milliseconds) {
  let timer;
  return Promise.race([
    Promise.resolve(value),
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(Error("Copilot cleanup timed out.")),
        milliseconds,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

class Copilot {
  constructor(_, callbacks, Transport = Runtime) {
    Object.assign(this, callbacks);
    this.generation = 0;
    this.rate = 16000;
    this.rounds = 0;
    this.runtime = new Transport(this.copilotHome || defaultCopilotHome());
    this.speech = new Speech(
      () => {
        this.interrupt();
        this.status("Listening…");
      },
      (url, pending) => {
        const generation = this.generation;
        this.ask(null, url, pending).catch((error) => {
          if (generation === this.generation) this.fail(error.message);
        });
      },
      this.prepare,
      this.rate,
    );
    this.shortcuts = this.shortcuts || new LocalCommands();
    this.request = this.request || fetch;
    this.speech.useLocalTranscription(
      (audio, signal) =>
        transcribe(audio, this.request, signal, this.language, this.tr),
      this.partial && ((text) => this.partial(text)),
    );
    this.ready = this.start();
    this.ready.catch((error) => this.fail(error.message));
  }

  async start() {
    await this.runtime.start();
    const auth = await this.runtime.auth();
    if (!auth.isAuthenticated)
      throw Error("Sign in with GitHub Copilot in Opensky Settings first.");
    const models = await this.runtime.models();
    const model = this.model
      ? models.find((item) => item.id === this.model)
      : models[0];
    if (!model)
      throw Error("Choose a GitHub Copilot model that can see and use tools.");
    this.selected?.(model.id);
    this.session = await this.runtime.createSession(
      {
        model: model.id,
        clientName: "opensky",
        workingDirectory: tmpdir(),
        systemMessage: {
          mode: "replace",
          content:
            instructions +
            " Only use the desktop function. Do not ask for, use, search for or mention files, shell commands, repositories, other tools or agents." +
            (this.preferences ? "\nUser preferences: " + this.preferences : ""),
        },
        enableConfigDiscovery: false,
        execution: { maxToolTurns: 20 },
        state: {
          infiniteSessions: { enabled: false },
          skipEmbeddingRetrieval: true,
          embeddingCacheStorage: "in-memory",
          enableCrossSessionStore: false,
        },
        github: { telemetryEnabled: false },
        filesystem: { trackFileChanges: false },
        git: {
          enableHostGitOperations: false,
          coauthorEnabled: false,
        },
        instructions: {
          skipCustomInstructions: true,
          onDemandDiscovery: false,
        },
        hooks: { enableHostHooks: false },
        mcp: { disabledServers: [] },
        plugins: { directories: [] },
        events: {
          streaming: true,
          includeSubAgentStreamingEvents: false,
          onEvent: (event) => this.receive(event),
        },
        permissions: {
          onRequest: () => ({ kind: "reject" }),
        },
      },
      (args, invocation) => this.desktop(args, invocation),
    );
  }

  async desktop(args, invocation) {
    const active = this.current;
    if (
      this.closed ||
      !active ||
      active.pending ||
      ++this.rounds > 20 ||
      invocation?.signal?.aborted
    )
      throw Error("Paused · Duplicate, late or unsupported tool request.");
    let steps;
    try {
      steps = validate(args?.steps);
    } catch {
      throw Error("Invalid desktop actions from GitHub Copilot.");
    }
    active.pending = true;
    let result;
    try {
      result = await this.act(steps);
      if (this.current !== active || this.closed)
        throw Error("Paused · The request stopped.");
      this.arm();
      const image = imageData(await this.frame());
      if (this.current !== active || this.closed)
        throw Error("Paused · The request stopped.");
      if (!image) throw Error("Expected a PNG or JPEG screenshot.");
      const unchanged = image.hash === active.lastFrame;
      active.lastFrame = image.hash;
      const text = [result || "Executed"]
        .concat(unchanged ? ["Fresh screenshot is unchanged."] : [])
        .join("\n");
      return {
        textResultForLlm: text,
        resultType: "success",
        skipLargeOutputProcessing: true,
        ...(unchanged
          ? {}
          : {
              binaryResultsForLlm: [
                {
                  type: "image",
                  data: image.data,
                  mimeType: image.mimeType,
                  description: "Current desktop screenshot after the action",
                },
              ],
            }),
      };
    } catch (error) {
      if (this.current === active) {
        this.generation++;
        this.current = null;
        this.cancel();
        this.session?.abort().catch(() => {});
        this.error?.(error.message);
      }
      return {
        textResultForLlm: "Action stopped. The request will not continue.",
        resultType: "failure",
        error: error.message,
        skipLargeOutputProcessing: true,
      };
    } finally {
      if (this.current === active) active.pending = false;
    }
  }

  receive(event) {
    const active = this.current;
    if (!active || this.closed) return;
    if (
      event.type === "assistant.message_delta" &&
      !event.agentId &&
      typeof event.data?.deltaContent === "string"
    )
      this.status((active.reply += event.data.deltaContent));
    if (event.type === "session.error")
      this.fail(event.data?.message || "GitHub Copilot request failed.");
  }

  async voiceReady() {
    await this.ready;
    return ready("whisper", this.request);
  }

  audio(bytes) {
    if (!this.closed) this.speech.push(bytes);
  }

  async ask(text, audio, pending) {
    if (this.closed) return;
    const generation = this.generation;
    const aborting = this.aborting;
    const controller = pending?.controller ?? new AbortController();
    if (audio) this.voiceTurn = controller;
    await this.ready;
    await aborting;
    if (this.closed || generation !== this.generation) return;
    this.arm();
    if (audio) {
      this.status("Transcribing locally…");
      text = await this.speech.transcript(audio, controller.signal, pending);
      if (this.closed || generation !== this.generation) return;
      this.voiceTurn = null;
      if (!text) return noTranscript(this);
      this.partial?.(text);
      const workflow = this.workflow?.(text);
      if (workflow) {
        const result = await workflow;
        if (!this.closed && generation === this.generation) this.done(result);
        return;
      }
      const step = this.shortcuts.match(text, this.language);
      const numbered = this.numbers?.(text);
      if (numbered) {
        const result = await numbered;
        if (!this.closed && generation === this.generation) this.done(result);
        return;
      }
      if (navigation(step)) {
        const result = await this.act(validate([step]), true);
        if (this.closed || generation !== this.generation) return;
        this.shortcuts.completed(step);
        return this.done(result || "Done · " + text);
      }
      if (this.point && (await this.point(text))) {
        if (!this.closed && generation === this.generation) this.done("Marked");
        return;
      }
      if (this.closed || generation !== this.generation) return;
    }
    this.status("Looking…");
    const url = await this.frame();
    const image = imageData(url);
    if (this.closed || generation !== this.generation) return;
    if (!image) throw Error("Expected a PNG or JPEG screenshot.");
    this.current = { pending: false, reply: "", lastFrame: image.hash };
    this.rounds = 0;
    this.status("Thinking…");
    const hint = this.observe && (await this.observe(url));
    if (this.closed || generation !== this.generation) return;
    const response = await this.session.sendAndWait(
      {
        prompt: [text, hint].filter(Boolean).join("\n"),
        attachments: [
          {
            type: "blob",
            data: image.data,
            mimeType: image.mimeType,
            displayName: "desktop.png",
          },
        ],
        maxToolTurns: 20,
      },
      120000,
    );
    if (this.closed || generation !== this.generation) return;
    this.current = null;
    this.done(response?.data?.content || "Done");
  }

  interrupt() {
    this.generation++;
    this.voiceTurn?.abort();
    this.voiceTurn = null;
    this.speech.reset();
    this.aborting = Promise.resolve(this.session?.abort()).catch(() => {});
    this.current = null;
    this.cancel();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.generation++;
    this.voiceTurn?.abort();
    this.voiceTurn = null;
    this.speech.reset();
    this.current = null;
    return this.runtime.close(this.session);
  }
  fail(message) {
    if (this.closed) return;
    this.close().catch(() => {});
    this.error?.(message);
  }
}

module.exports = {
  Copilot,
  Runtime,
  copilotModels,
  defaultCopilotHome,
  imageData,
  runtimePath,
  runtimeEnvironment,
};
