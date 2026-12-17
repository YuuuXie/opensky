// First-run setup. Every screen says one thing and offers one main button.
// Every “no” and every failure has a way back.
const $ = (id) => document.getElementById(id);
const view = $("view");
const scene = new Sky($("sky"));
$("close").append(draw("close"));

let prefs,
  step = "welcome",
  // Opened from Settings to connect another AI, then closed again.
  single = false,
  // What stopped the current screen, if something did.
  trouble = "",
  asked = false,
  token = 0,
  task = 0,
  taskDone = false,
  download,
  wave;
const mac = () => prefs.platform === "darwin";
const here = () =>
  tr(
    mac()
      ? "this Mac"
      : prefs.platform === "win32"
        ? "this PC"
        : "this computer",
  );
const heights = {
  welcome: 0,
  mic: 0.12,
  voice: 0.12,
  ai: 0.24,
  chatgpt: 0.24,
  copilot: 0.24,
  local: 0.24,
  key: 0.24,
  server: 0.24,
  access: 0.36,
  shortcut: 0.47,
  practice: 0.56,
  ready: 1,
};
const path = () => [
  "welcome",
  "mic",
  "ai",
  ...(prefs.platform === "win32" ? [] : ["access"]),
  "shortcut",
  "practice",
  "ready",
];
const place = {
  voice: "mic",
  chatgpt: "ai",
  copilot: "ai",
  local: "ai",
  key: "ai",
  server: "ai",
};
const at = (name) => path().indexOf(place[name] || name);

function rail() {
  const last = path().length - 1;
  const now = at(step) / last;
  const ticks = [];
  for (let i = 0; i <= last * 4; i++) {
    const part = i / (last * 4);
    const classes = [i % 4 ? "" : "tall", part <= now ? "done" : ""];
    ticks.push(
      h("i", {
        class: classes.join(" ").trim() || null,
        style: `top:${(1 - part) * 368}px`,
      }),
    );
  }
  const before = $("needle")?.style.top || "368px";
  const needle = h("i", { id: "needle", style: "top:" + before });
  $("rail").replaceChildren(...ticks, needle);
  needle.getBoundingClientRect();
  needle.style.top = (1 - now) * 368 - 0.7 + "px";
}
const announce = (text) => ($("live").textContent = text);
function copy(title, text, top) {
  const order = tr("Step {now} of {total}", {
    now: at(step) + 1,
    total: path().length,
  });
  announce(title + ". " + text + (single ? "" : " " + order));
  return h(
    ".copy" + (top ? ".top" : ""),
    null,
    h("h1.in.d1", { tabindex: "-1" }, title),
    h("p.sub.in.d2", { id: "sub" }, text),
  );
}
const link = (text, onclick) => h("button.link", { onclick }, text);
const primary = (text, onclick, props) =>
  btn("pri", text, onclick, { id: "next", ...props });
const foot = (...right) =>
  h(
    ".foot.in.d3",
    null,
    !(step === "welcome" || (single && step === start)) &&
      round("back", tr("Back"), "back", goBack),
    h("span.gap"),
    ...right,
  );
// Nodes for one screen. A canvas left on the last one must stop drawing.
function show(...nodes) {
  wave?.stop();
  wave = null;
  view.replaceChildren(...nodes.filter(Boolean));
}
const line = (state, title, detail, right) => {
  const node = h(
    ".ln",
    null,
    h("span.st" + (state ? "." + state : "")),
    words(title, detail),
    h("span.r", null, right),
  );
  node.state = (next, text) => {
    node.firstChild.className = "st" + (next ? " " + next : "");
    if (text !== undefined) node.lastChild.textContent = text;
  };
  return node;
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let start;
function go(next, problem = "") {
  token++;
  trouble = problem;
  step = next;
  if (next !== "voice") asked = false;
  scene.climb(heights[next]);
  $("win").classList.toggle("bright", next === "ready");
  rail();
  sky.send("step", next);
  screens[next]();
  // Keyboard and screen reader start at the heading, then the main button.
  (view.querySelector("input") || view.querySelector("h1"))?.focus();
}
function after() {
  if (single) return sky.send("close");
  const list = path();
  go(list[at(step) + 1]);
}
function goBack() {
  if (place[step]) return go(trouble && step !== "voice" ? step : place[step]);
  go(path()[at(step) - 1]);
}
// The keys as they are printed, and as people say them.
const signs = { "⌃": "control", "⌥": "option", "⌘": "command", "⇧": "shift" };
const spelled = (keys) =>
  keys
    .map((key) => (signs[key] || key).replace(/^./, (c) => c.toUpperCase()))
    .join(" + ");
const say = (text) => "“" + text + "”";
const spokenLanguage = () => {
  const wanted = prefs.language === "auto" ? prefs.locale : prefs.language;
  const base = (id) => id.split("-")[0];
  return (
    prefs.languages.find((l) => l.id === wanted) ||
    prefs.languages.find((l) => base(l.id) === base(wanted))
  );
};
const scrollPhrase = () =>
  spokenLanguage()?.id === "en"
    ? "Scroll down"
    : spokenLanguage()?.examples?.[0] || "Scroll down";
const spoken = () => prefs.voice;

const screens = {
  welcome() {
    const text = h("span");
    const mark = h("i.st");
    const canvas = h("canvas");
    const stop = h("i.rnd.stop", { "aria-hidden": "true" }, draw("stop"));
    const bar = h(
      ".sample.surface",
      { "aria-hidden": "true" },
      h("img", { src: "../assets/icon.svg", alt: "" }),
      text,
      canvas,
      mark,
      stop,
    );
    show(
      h(".stage.in", null, bar),
      copy(
        tr("Your computer, by voice"),
        tr(
          "Say what you want, or type it. Opensky sees your screen and does the clicking.",
        ),
      ),
      foot(primary(tr("Set up Opensky"), after)),
    );
    demo(text, canvas, mark, stop);
  },
  mic() {
    if (prefs.platform === "linux" && !prefs.packagedVoice) {
      show(
        h(".stage.in", null, h(".micbig.no", null, draw("mic"))),
        copy(
          tr("Voice needs one more step"),
          tr(
            "The built-in voice isn’t in the Linux app yet. You can add it with a short guide, or type for now.",
          ),
        ),
        foot(
          link(tr("Open the guide"), () => sky.invoke("getKey", "voiceGuide")),
          primary(tr("Type for now"), withoutVoice),
        ),
      );
      return;
    }
    const off =
      trouble === "mic" ||
      (mac() && ["settings", "restricted"].includes(prefs.permissions.mic));
    const act = off ? micSettings : askMicrophone;
    const button = h(
      "button.micbig" + (off ? ".no" : ""),
      { "aria-label": tr("Turn on microphone"), onclick: act },
      draw("mic"),
    );
    show(
      h(".stage.in", null, button),
      off
        ? copy(
            tr("The microphone is off"),
            tr(
              mac()
                ? "Wrong button? Easy to fix. macOS only asks once, so the switch is now in System Settings. Opensky takes you straight to it."
                : "Windows keeps the switch in Settings. Opensky takes you straight to it.",
            ),
          )
        : copy(
            tr("Let Opensky hear you"),
            tr(
              mac()
                ? "Press the button, then choose Allow when your Mac asks. Your speech turns into text right on this Mac."
                : "Press the button and start talking. Your speech turns into text right on this computer.",
            ),
          ),
      foot(
        link(tr(off ? "Type instead" : "Continue without voice"), withoutVoice),
        primary(
          tr(off ? "Open Microphone Settings" : "Turn on microphone"),
          act,
        ),
      ),
    );
    if (off) watchMicrophone();
  },
  voice() {
    const roll = h(
      "div",
      null,
      ...examples.map(([title, text, picture]) => {
        const drawing = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "svg",
        );
        drawing.setAttribute("viewBox", "0 0 118 72");
        drawing.setAttribute("aria-hidden", "true");
        drawing.innerHTML = picture;
        return h(
          ".say",
          null,
          drawing,
          h("div", null, h("b", null, tr(title)), h("p", null, tr(text))),
        );
      }),
    );
    roll.id = "roll";
    show(
      h(
        ".stage.paper.in",
        null,
        h("h2", null, tr("Things you can say")),
        h(".roll", null, roll),
      ),
      copy(
        tr("Say {phrase}", { phrase: say(scrollPhrase()) }),
        tr("Go ahead. It’s listening."),
      ),
      foot(link(tr("Skip"), after)),
    );
    const mine = token;
    sky.invoke("setup", "listen").catch((error) => voiceTrouble(error, mine));
    setTimeout(() => {
      if (mine === token && !$("next"))
        $("sub").textContent = tr(
          "Nothing yet. Check that the right microphone is selected, or skip this.",
        );
    }, 8000);
  },
  ai() {
    const way = (kind, icon, title, text, next, badge) =>
      h(
        "button.way" + (kind ? "." + kind : ""),
        { onclick: () => go(next) },
        badge && h("em", null, badge),
        draw(icon),
        h("span", null, h("strong", null, title), h("small", null, text)),
      );
    show(
      copy(
        tr("Choose your AI"),
        tr(
          "It reads your screen and works out the steps. You can switch any time.",
        ),
        true,
      ),
      h(
        ".ways.in.d2",
        null,
        way(
          "big",
          "chat",
          tr("Use ChatGPT"),
          tr(
            "Sign in with the account you have. Requests count toward your plan.",
          ),
          "chatgpt",
          tr("Best for most people"),
        ),
        way(
          "",
          "chat",
          "GitHub Copilot",
          tr(
            "Sign in with the account you have. Requests count toward your plan.",
          ),
          "copilot",
        ),
        way(
          "",
          "here",
          tr("Keep it on {computer}", { computer: here() }),
          tr("Private and free. One 1.9 GB download."),
          "local",
        ),
        way(
          "",
          "key",
          tr("Use an API key"),
          tr("OpenAI, Google, OpenRouter, Vercel and more."),
          "key",
        ),
        way(
          "",
          "server",
          tr("Connect your own server"),
          tr("On your network or online, if it’s OpenAI compatible."),
          "server",
        ),
      ),
      foot(
        prefs.configured
          ? primary(
              tr("Keep {service}", {
                service: tr(serviceName(prefs.provider)),
              }),
              after,
            )
          : link(tr("Decide later"), after),
      ),
    );
  },
  async chatgpt() {
    if (trouble) {
      show(
        copy(
          tr("ChatGPT isn’t connected yet"),
          tr("Nothing has changed. You can try again or choose another way."),
          true,
        ),
        h(".card.in.d2", null, line("no", tr("Sign in"), tr(trouble))),
        foot(
          link(tr("Choose another way"), () => go("ai")),
          primary(tr("Try again"), () => go("chatgpt")),
        ),
      );
      return;
    }
    const add = line(
      "go",
      tr("Add the ChatGPT connector"),
      tr("A small helper from OpenAI"),
    );
    const sign = line("", tr("Sign in"), tr("Opens in your browser"));
    const pick = line(
      "",
      tr("Pick the best model on your plan"),
      tr("Needs to see the screen and answer quickly"),
    );
    const bar = h("i");
    const progress = h(".prog", { hidden: true }, bar);
    const next = primary(tr("Continue"), after, { disabled: true });
    show(
      copy(
        tr("Connecting ChatGPT"),
        tr("Opensky handles each of these for you."),
        true,
      ),
      h(".card.in.d2", null, add, progress, sign, pick),
      foot(next),
    );
    const mine = token;
    const current = () => mine === token;
    onConnector = ({ done, total }) => {
      if (!current()) return;
      progress.hidden = false;
      bar.style.width = (100 * done) / total + "%";
      add.lastChild.textContent = tr("{done} of {total} MB", {
        done: Math.round(done / 1e6),
        total: Math.round(total / 1e6),
      });
    };
    try {
      await sky.invoke("connector");
      if (!current()) return;
      progress.hidden = true;
      add.state("ok", tr("Added"));
      sign.state("go", tr("Waiting for you"));
      const models = await sky.invoke("account", true);
      if (!current()) return;
      sign.state("ok", tr("Signed in"));
      pick.state("go");
      const best =
        chatModels
          .map((m) => models.find((x) => x.id === m.id))
          .find(Boolean) || models[0];
      if (!best)
        throw Error("Your plan has no model that can see the screen yet.");
      prefs = await sky.invoke("connect", {
        connection: "chatgpt",
        model: best.id,
      });
      if (!current()) return;
      pick.state("ok", modelName(best.id));
      view.querySelector("h1").textContent = tr("ChatGPT is connected");
      $("sub").textContent = tr(
        "Opensky picked {model}. You can change it in Settings.",
        { model: modelName(best.id) },
      );
      next.disabled = false;
      next.focus();
    } catch (error) {
      if (current()) go("chatgpt", reason(error));
    }
  },
  async copilot() {
    if (trouble) {
      show(
        copy(
          tr("Choose your AI"),
          tr("Nothing has changed. You can try again or choose another way."),
          true,
        ),
        h(".card.in.d2", null, line("no", tr("Sign in"), tr(trouble))),
        foot(
          link(tr("Choose another way"), () => go("ai")),
          primary(tr("Try again"), () => go("copilot")),
        ),
      );
      return;
    }
    const sign = line("go", tr("Sign in"), tr("Opens in your browser"));
    const pick = line(
      "",
      tr("Pick the best model on your plan"),
      tr("Needs to see the screen and answer quickly"),
    );
    const next = primary(tr("Continue"), after, { disabled: true });
    show(
      copy(
        tr("Connecting to {service}", { service: "GitHub Copilot" }),
        tr("Opensky handles each of these for you."),
        true,
      ),
      h(".card.in.d2", null, sign, pick),
      foot(next),
    );
    const mine = token;
    try {
      const models = await sky.invoke("copilotAccount", true);
      if (mine !== token) return;
      sign.state("ok", tr("Signed in"));
      pick.state("go");
      const best = models[0];
      if (!best)
        throw Error("Your plan has no model that can see the screen yet.");
      prefs = await sky.invoke("connect", {
        connection: "copilot",
        model: best.id,
      });
      if (mine !== token) return;
      pick.state("ok", modelName(best.id));
      view.querySelector("h1").textContent = tr("GitHub Copilot is connected");
      $("sub").textContent = tr(
        "Opensky picked {model}. You can change it in Settings.",
        { model: modelName(best.id) },
      );
      next.disabled = false;
      next.focus();
    } catch (error) {
      if (mine === token) go("copilot", reason(error));
    }
  },
  async local() {
    const memory = line("", tr("Enough memory"), " ");
    const storage = line("", tr("Enough storage"), " ");
    const model = line(
      "",
      "Qwen3-VL 2B",
      tr(
        "Good at questions and simple steps. ChatGPT does better at longer tasks.",
      ),
      "1.9 GB",
    );
    const bar = h("i");
    const next = primary(tr("Download"), null, { disabled: true });
    show(
      copy(
        tr("Private on {computer}", { computer: here() }),
        tr("Your screen and voice stay here. Works offline once downloaded."),
        true,
      ),
      h(".card.in.d2", null, memory, storage, model, h(".prog", null, bar)),
      foot(next),
    );
    const mine = token;
    const gb = (bytes) => (bytes / 1e9).toFixed(1);
    const update = (state) => {
      if (mine !== token) return;
      const { memory: ram, storage: free, needs } = state;
      memory.querySelector("small").textContent = tr("Needs {size} GB", {
        size: needs.memory,
      });
      memory.state(ram >= needs.memory ? "ok" : "no", Math.round(ram) + " GB");
      const room = state.have ? true : free >= needs.storage;
      storage.querySelector("small").textContent = room
        ? tr("Needs {size} GB free", { size: needs.storage })
        : tr("Free {size} GB, then check again", {
            size: Math.ceil((needs.storage - free) * 10) / 10,
          });
      storage.state(
        room ? "ok" : "no",
        tr("{size} GB free", { size: Math.floor(free) }),
      );
      bar.style.width = (100 * state.done) / (state.total || 1) + "%";
      next.disabled = false;
      const amount = tr("{done} of {total} GB", {
        done: gb(state.done),
        total: gb(state.total),
      });
      if (state.state === "ready") {
        model.state("ok", tr("Ready"));
        bar.style.width = "100%";
        next.textContent = tr("Continue");
        next.onclick = async () => {
          next.disabled = true;
          await use();
          after();
        };
      } else if (state.state === "getting") {
        model.state("go", amount);
        next.textContent = tr("Continue while it downloads");
        next.onclick = async () => {
          await use();
          after();
        };
      } else if (state.state === "checking") {
        model.state("go", tr("Checking"));
        next.textContent = tr("Continue while it downloads");
      } else {
        const stopped = ["stopped", "failed", "changed"].includes(state.state);
        model.state(
          stopped ? "no" : "",
          stopped ? amount : gb(state.total) + " GB",
        );
        if (stopped)
          $("sub").textContent = tr(
            "The download stopped. What’s here is kept. Check your internet connection, then carry on.",
          );
        next.textContent = tr(
          !room ? "Check again" : stopped ? "Resume" : "Download",
        );
        if (!state.supported) {
          $("sub").textContent = tr(
            "This needs the Opensky app for macOS or Windows. Connect Ollama or another server instead.",
          );
          next.textContent = tr("Choose another way");
          next.onclick = () => go("ai");
        } else if (ram < needs.memory) {
          $("sub").textContent = tr(
            "This model needs more memory than {computer} has. ChatGPT or an API key works well here.",
            { computer: here() },
          );
          next.textContent = tr("Choose another way");
          next.onclick = () => go("ai");
        } else
          next.onclick = () =>
            sky.invoke("onDevice", room ? "download" : "check").then(update);
      }
    };
    const use = async () => {
      prefs = await sky.invoke("connect", {
        connection: "here",
        model: "qwen3-vl-2b",
      });
    };
    download = update;
    update(await sky.invoke("onDevice", "check"));
  },
  key() {
    let service,
      choice,
      mine = token;
    const field = h("input.field", {
      type: "text",
      "aria-label": tr("API key"),
      placeholder: tr("Paste a key"),
      autocomplete: "off",
      spellcheck: "false",
    });
    const tag = h("span.tag");
    const note = h("div");
    const below = h("div");
    const next = primary(
      tr("Continue"),
      async () => {
        next.disabled = true;
        next.textContent = tr("Checking…");
        try {
          prefs = await sky.invoke("connect", {
            connection: choice.connection,
            model: choice.id,
            key: field.value.trim(),
          });
          field.value = "";
          if (mine === token) after();
        } catch (error) {
          if (mine !== token) return;
          tag.replaceChildren(h("i.st.no"), tr("Not accepted"));
          note.replaceChildren(
            h("p.tip.warn", { role: "alert" }, tr(reason(error))),
          );
          next.textContent = tr("Try again");
          next.disabled = false;
        }
      },
      { disabled: true },
    );
    function pick(found) {
      service = found;
      tag.replaceChildren(h("i.st.ok"), service.name);
      privacy();
      choice = service.models[0];
      below.replaceChildren(
        choices(
          tr("Model"),
          service.models.map((m, i) => ({
            value: m.connection + " " + m.id,
            title: m.name,
            detail: tr(m.detail),
            badge: !i && service.models.length > 1 && tr("Suggested"),
          })),
          choice.connection + " " + choice.id,
          (value) => {
            choice = service.models.find(
              (m) => m.connection + " " + m.id === value,
            );
          },
        ),
      );
      next.disabled = false;
    }
    function privacy() {
      note.replaceChildren(
        safe(
          service?.name === "Google"
            ? tr(
                "Encrypted on {computer}. Only ever sent to Google. On its free plan, Google may use what you send to improve its products.",
                { computer: here() },
              )
            : service
              ? tr(
                  "Encrypted on {computer}. Only ever sent to {service}, never to Opensky.",
                  { computer: here(), service: service.name },
                )
              : tr(
                  "Encrypted on {computer}. Only ever sent to the service it belongs to.",
                  { computer: here() },
                ),
        ),
      );
    }
    function read() {
      const value = field.value.trim();
      // Keys stay hidden once something is there.
      field.type = value ? "password" : "text";
      service = choice = null;
      tag.replaceChildren();
      next.disabled = true;
      next.textContent = tr("Continue");
      privacy();
      const known = recognize(value);
      if (known.service)
        return pick(services.find((s) => s.name === known.service));
      if (known.ask)
        return below.replaceChildren(
          h(
            ".from",
            null,
            tr("A few services use keys like this. Which one is yours from?"),
            h(
              ".chips",
              null,
              ...known.ask.map((name) =>
                h(
                  "button",
                  {
                    onclick: () => pick(services.find((s) => s.name === name)),
                  },
                  name,
                ),
              ),
            ),
          ),
        );
      below.replaceChildren(
        h(
          ".from",
          null,
          known.unknown
            ? tr("Opensky doesn’t recognize this key. It works with keys from")
            : tr("Works with keys from these. Choose one to get a key."),
          h(
            ".chips",
            null,
            ...services.map((s) =>
              h(
                "button",
                { onclick: () => sky.invoke("getKey", s.keyPage) },
                s.name,
              ),
            ),
          ),
        ),
      );
    }
    field.oninput = read;
    field.onkeydown = (event) => {
      if (event.key === "Enter" && !next.disabled) next.click();
    };
    show(
      copy(
        tr("Paste your API key"),
        tr(
          "Opensky works out who it’s from and suggests a model. You’ll find more in Settings.",
        ),
        true,
      ),
      h(".card.in.d2", null, h(".keyw", null, field, tag), note, below),
      foot(next),
    );
    read();
  },
  server() {
    const mine = token;
    const address = h("input.field", {
      "aria-label": tr("Server address"),
      placeholder: "http://192.168.1.20:11434/v1",
      autocomplete: "off",
      spellcheck: "false",
    });
    const key = h("input.field.short", {
      type: "password",
      "aria-label": tr("Key, only if your server needs one"),
      placeholder: tr("Key, only if your server needs one"),
      autocomplete: "off",
    });
    const tag = h("span.tag");
    const note = h("div");
    const below = h("div");
    const next = primary(tr("Connect"), connect, { disabled: true });
    let chosen;
    function read() {
      chosen = null;
      const value = address.value.trim();
      const local = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i;
      const open = /^http:/i.test(value) && !local.test(value);
      tag.replaceChildren();
      below.replaceChildren();
      key.hidden = false;
      next.disabled = !/^https?:\/\/[^/\s]+/i.test(value);
      next.textContent = tr("Connect");
      next.onclick = connect;
      note.replaceChildren(
        safe(
          open
            ? tr(
                "This address isn’t encrypted. Fine at home, but others on a shared network could see what’s sent.",
              )
            : tr(
                "Your screen and requests go only to this address. Voice stays on {computer}.",
                { computer: here() },
              ),
          open,
        ),
      );
    }
    async function connect() {
      next.disabled = true;
      tag.replaceChildren(h("i.st.go"), tr("Testing"));
      below.replaceChildren();
      const tested = address.value.trim();
      try {
        const { models, root } = await sky.invoke(
          "inspectServer",
          tested,
          key.value,
        );
        if (mine !== token || tested !== address.value.trim()) return;
        const usable = models.filter((m) => m.sees !== false);
        if (!usable.length)
          throw Error(
            "None of its models can see pictures. Load one that can.",
          );
        tag.replaceChildren(h("i.st.ok"), tr("Connected"));
        key.hidden = true;
        chosen = usable[0].id;
        below.replaceChildren(
          choices(
            tr("Model"),
            models.slice(0, 40).map((m, i) => ({
              value: m.id,
              title: m.id,
              detail: tr(
                m.sees
                  ? "Can see your screen. Passed a quick test."
                  : m.sees === false
                    ? "Can’t see pictures, so it can’t help on screen."
                    : "Not tested yet.",
              ),
              badge: !i && m.sees && tr("Suggested"),
              disabled: m.sees === false,
            })),
            chosen,
            (id) => {
              chosen = id;
            },
          ),
        );
        next.textContent = tr("Continue");
        next.onclick = async () => {
          next.disabled = true;
          try {
            prefs = await sky.invoke("connect", {
              connection: "custom",
              model: chosen,
              key: key.value,
              address: root,
            });
            key.value = "";
            if (mine === token) after();
          } catch (error) {
            problem(error);
          }
        };
      } catch (error) {
        if (mine === token && tested === address.value.trim()) problem(error);
        return;
      }
      next.disabled = false;
    }
    function problem(error) {
      const text = reason(error);
      const silent = text === tr("No answer from this address.");
      tag.replaceChildren(
        h("i.st.no"),
        tr(silent ? "No answer" : "Not connected"),
      );
      below.replaceChildren(
        h(
          ".from",
          { role: "alert" },
          silent
            ? tr(
                "Nothing answered there. Check that the server is on, allows connections from other computers, and is on the same network.",
              )
            : tr(text),
        ),
      );
      next.disabled = false;
      next.textContent = tr("Try again");
      next.onclick = connect;
    }
    address.oninput = read;
    for (const field of [address, key])
      field.onkeydown = (event) => {
        if (event.key === "Enter" && !next.disabled) next.click();
      };
    show(
      copy(
        tr("Connect your own server"),
        tr(
          "Anything that speaks the OpenAI API works, like Ollama, LM Studio or vLLM.",
        ),
        true,
      ),
      h(".card.in.d2", null, h(".keyw", null, address, tag), key, note, below),
      foot(next),
    );
    if (prefs.customBaseUrl) address.value = prefs.customBaseUrl;
    read();
  },
  access() {
    const { input, screen } = prefs.permissions;
    const fine = (state) =>
      state === "ready" || (!mac() && state === "test" && asked);
    const all = fine(input) && fine(screen);
    const row = (kind, title, text, state, off) => {
      if (fine(state)) return line("ok", title, text, tr("On"));
      const skipped = trouble === "later" || state === "help";
      return h(
        "button.ln",
        { onclick: () => openAccess(kind) },
        h("span.st" + (skipped ? ".no" : "")),
        words(title, skipped ? off : text),
        h("span.r", null, h("span.btn.sec.sm", null, tr("Turn on"))),
      );
    };
    const heading = all
      ? [
          "You’re in control",
          "Say or press Stop at any time to end what Opensky is doing.",
        ]
      : trouble === "later"
        ? [
            "Some access is still off",
            "You can turn it on now, or carry on and do it later.",
          ]
        : [
            "Let Opensky help on screen",
            mac()
              ? "macOS asks you to allow two things. Drag Opensky into each list and you’re done."
              : "Your desktop asks once. Pick a screen, turn on remote interaction, then press Share.",
          ];
    show(
      copy(tr(heading[0]), tr(heading[1]), true),
      h(
        ".card.large.in.d2",
        null,
        row(
          "ctl",
          tr("Click and type"),
          tr("Only when you ask for something"),
          input,
          tr("Off. Opensky can explain and point, but can’t click."),
        ),
        row(
          "scr",
          tr("See your screen"),
          tr("To find the right button, and to check its work"),
          screen,
          tr("Off. Opensky can’t find things on your screen."),
        ),
      ),
      all
        ? foot(primary(tr("Continue"), after))
        : trouble === "later"
          ? foot(btn("sec", tr("Continue for now"), after))
          : foot(
              link(tr("Not now"), () => go("access", "later")),
              primary(
                tr(mac() ? "Open System Settings" : "Choose a screen"),
                () => openAccess(fine(input) ? "scr" : "ctl"),
              ),
            ),
    );
  },
  shortcut() {
    const keys = prefs.shortcutKeys;
    if (!keys.length) {
      show(
        copy(
          tr("Open it from the tray"),
          tr(
            "Other apps already use the usual shortcuts. You can choose your own keys in Settings.",
          ),
        ),
        foot(primary(tr("Continue"), after)),
      );
      return;
    }
    const caps = keys.map((key) => {
      const [sign, name] = signs[key] ? [key, signs[key]] : ["", key];
      return h(
        "button.kc" + (key === "Space" ? ".wide" : ""),
        { onclick: pressed },
        h("span", null, sign || " "),
        mac() ? name.toLowerCase() : name,
      );
    });
    show(
      h(".keys.in", null, ...caps),
      copy(
        tr("Call it from anywhere"),
        tr("Press {keys} together.", { keys: spelled(keys) }),
      ),
      foot(link(tr("Skip"), after)),
    );
  },
  practice() {
    show(
      copy(tr("Try it for real"), tr("Follow the panel on your desktop.")),
      foot(primary(tr("Continue"), () => go("ready"))),
    );
    task = 0;
    coach(false);
  },
  ready() {
    const { input, screen, mic } = prefs.permissions;
    const seen =
      prefs.platform !== "darwin" || (input === "ready" && screen === "ready");
    const hears =
      prefs.voice && !["settings", "restricted", "allow"].includes(mic);
    const on = (text) => h("span", null, h("i.st.ok"), text);
    const off = (text, next) =>
      h(
        "button",
        { onclick: () => go(next) },
        h("i.st.no"),
        text,
        " ",
        h("u", null, tr("Turn on")),
      );
    const live = prefs.hears === "ai" && prefs.configured;
    const service = tr(serviceName(prefs.provider));
    const toggle = h(
      "button.tog",
      { role: "switch", "aria-checked": String(prefs.startAtLogin) },
      h("span.sw"),
      tr("Open at login"),
    );
    toggle.onclick = async () => {
      const next = toggle.getAttribute("aria-checked") !== "true";
      toggle.setAttribute("aria-checked", String(next));
      try {
        prefs = await sky.invoke("startAtLogin", next);
      } catch {
        toggle.setAttribute("aria-checked", String(!next));
      }
    };
    const keys = prefs.shortcutKeys;
    show(
      h("img.logo", { src: "../assets/icon.svg", alt: "" }),
      h(
        ".sum.in.d3",
        null,
        hears
          ? on(
              live
                ? tr("Voice through {service}", { service })
                : tr("Voice on {computer}", { computer: here() }),
            )
          : off(tr("Voice is off."), "mic"),
        prefs.configured ? on(service) : off(tr("No AI yet."), "ai"),
        prefs.platform !== "win32" &&
          (seen
            ? on(tr("Screen access"))
            : off(tr("Screen access is off."), "access")),
        keys.length > 0 && on(keys.join(mac() ? " " : " + ")),
      ),
      copy(
        tr("Opensky is ready"),
        keys.length
          ? tr(
              mac()
                ? "Press {keys} whenever you need it. It’s also in your menu bar and Dock."
                : "Press {keys} whenever you need it. It’s also in your tray and taskbar.",
              { keys: spelled(keys) },
            )
          : tr("Open it from the tray whenever you need it."),
      ),
      foot(
        prefs.startAtLoginAvailable && toggle,
        primary(tr("Start using Opensky"), () => sky.invoke("setup", "finish")),
      ),
    );
  },
};

/* The three requests on the first screen. They stop when it is left. */
async function demo(text, canvas, mark, stop) {
  const mine = token;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  wave = new Wave(canvas);
  const ridge = wave;
  const set = (state) => {
    canvas.hidden = state !== "talk";
    mark.hidden = state === "talk";
    stop.hidden = state !== "work";
    mark.className = "st " + (state === "done" ? "ok" : "go");
    if (state === "talk") ridge.start();
    else ridge.stop();
  };
  const list = [
    ["Put my screenshots in a folder", "Moved 9 screenshots"],
    ["Where did I go over budget?", "Groceries and eating out"],
    ["Turn on dark mode", "Dark mode is on"],
  ];
  for (let i = 0; ; i++) {
    const [ask, answer] = list[i % list.length].map((s) => tr(s));
    set("talk");
    const parts = ask.includes(" ") ? ask.split(" ") : [...ask];
    const glue = ask.includes(" ") ? " " : "";
    for (let n = 1; n <= parts.length; n++) {
      if (mine !== token) return;
      text.textContent = still ? ask : parts.slice(0, n).join(glue);
      ridge.set(0.35 + 0.5 * Math.abs(Math.sin(n * 2.1)));
      if (!still) await pause(glue ? 190 : 80);
    }
    for (const [state, words, ms] of [
      ["talk", ask, 400],
      ["work", ask, 1400],
      ["done", answer, 1800],
    ]) {
      if (mine !== token) return;
      ridge.set(0.1);
      set(state);
      text.textContent = words;
      await pause(ms);
    }
  }
}

/* Voice */
async function withoutVoice() {
  prefs = await sky.invoke("set", "voice", false);
  go("ai");
}
async function askMicrophone() {
  if (!prefs.voice) prefs = await sky.invoke("set", "voice", true);
  prefs.permissions = await sky.invoke("permissions", "askMic");
  if (mac() && prefs.permissions.mic !== "ready") return go("mic", "mic");
  go("voice");
}
async function micSettings() {
  if (!prefs.voice) prefs = await sky.invoke("set", "voice", true);
  await sky.invoke("permissions", "mic");
  if (!mac()) go("voice");
}
// macOS doesn't tell apps about the switch, so look for it.
async function watchMicrophone() {
  const mine = token;
  while (mine === token) {
    await pause(800);
    prefs = await sky.invoke("settings");
    if (mine === token && mac() && prefs.permissions.mic === "ready")
      return go("voice");
  }
}
function voiceTrouble(error, mine) {
  if (mine !== token) return;
  if (/microphone/i.test(reason(error))) return go("mic", "mic");
  $("sub").textContent = tr(
    "Voice couldn’t start. You can skip this and type, then try again later.",
  );
}
function heard({ text, scroll, failed, reason }) {
  if (step !== "voice") return;
  if (failed) return voiceTrouble(Error(reason || ""), token);
  if (!text) return;
  if (!scroll) {
    if (!$("next"))
      $("sub").textContent = tr("Heard {words}. Now try {phrase}.", {
        words: say(text),
        phrase: say(scrollPhrase()),
      });
    return;
  }
  const roll = $("roll");
  const room = roll.parentElement.clientHeight;
  const far = Math.max(0, roll.scrollHeight - room);
  roll.style.transform = `translateY(${-Math.min(far, 294)}px)`;
  view.querySelector("h1").textContent = tr("It heard you");
  $("sub").textContent = tr(
    "That happened on {computer}. The sound was never saved or sent.",
    { computer: here() },
  );
  announce(tr("It heard you"));
  if (!$("next"))
    view.querySelector(".foot").lastChild.replaceWith(
      primary(tr("Continue"), () => {
        sky.invoke("setup", "quiet");
        after();
      }),
    );
}

/* Access */
async function openAccess(kind) {
  asked = true;
  try {
    prefs.permissions = await sky.invoke(
      "permissions",
      kind === "ctl" ? "input" : "screen",
    );
    if (mac()) await sky.invoke("setup", "helper", kind);
    else go("access");
  } catch {
    go("access", "later");
  }
}

/* Shortcut */
async function pressed() {
  if (step !== "shortcut" || $("next")) return;
  const keys = [...view.querySelectorAll(".kc")];
  for (const key of keys) key.classList.add("down");
  sky.invoke("setup", "showBar");
  await pause(220);
  for (const key of keys) key.classList.remove("down");
  if (step !== "shortcut" || $("next")) return;
  view.querySelector("h1").textContent = tr("There it is");
  $("sub").textContent = tr(
    "Same keys to hide it. You can pick a different shortcut in Settings.",
  );
  announce(tr("There it is"));
  const next = primary(tr("Continue"), after);
  view.querySelector(".foot").lastChild.replaceWith(next);
}

/* Practice */
const tasks = [
  {
    ask: "Turn on dark mode",
    text: "This one happens on your real computer, and it’s easy to undo.",
    done: ["Done", "Ask to switch it back whenever you like."],
  },
  {
    ask: "How do I make text bigger?",
    text: "Ask how, and it shows you where to click.",
    done: ["There it is", "Click it yourself, or ask Opensky to do it."],
  },
  {
    ask: "Put my screenshots in a folder",
    text: "Before it moves, sends or buys anything, it checks with you.",
    done: [
      "That’s all it takes",
      "Opensky always asks before a step like that.",
    ],
  },
];
function coach(done) {
  taskDone = done;
  const current = tasks[task];
  const phrase = say(tr(current.ask));
  sky.send("guide", {
    title: done
      ? tr(current.done[0])
      : tr(spoken() ? "Say {phrase}" : "Type {phrase}", { phrase }),
    text: tr(done ? current.done[1] : current.text),
    at: task,
    done,
    next: tr("Continue"),
    skip: tr("Skip"),
    back: tr("Back"),
  });
}
function coachButton(action) {
  if (step !== "practice") return;
  if (action === "back") {
    if (taskDone) return coach(false);
    if (!task) return go("shortcut");
    task--;
    return coach(false);
  }
  if (++task >= tasks.length) return go("ready");
  coach(false);
}

let onConnector = () => {};
sky.on((name, data) => {
  if (name === "prefs") prefs = data;
  else if (name === "go") {
    single = !!prefs?.onboarded && !["welcome", "mic"].includes(data);
    start = data === "ai" ? "ai" : data;
    go(data);
  } else if (name === "heard") heard(data);
  else if (name === "pressed") pressed();
  else if (name === "connector") onConnector(data);
  else if (name === "onDevice" && step === "local") download?.(data);
  else if (name === "coach") coachButton(data);
  else if (name === "ended" && step === "practice") {
    if (["done", "reply"].includes(data) && !taskDone) coach(true);
  } else if (name === "granted" && step === "access") {
    sky.invoke("settings").then((next) => {
      prefs = next;
      const { input, screen } = prefs.permissions;
      go("access");
      // The second list follows by itself.
      if (data === "ctl" && input === "ready" && screen !== "ready")
        openAccess("scr");
    });
  }
});
$("close").onclick = () => sky.send("close");
document.onkeydown = (event) => {
  if (event.isComposing) return;
  if (event.key === "Enter" && event.target === view.querySelector("h1"))
    $("next")?.click();
};
// System Settings may have changed something while this window was away.
window.addEventListener("focus", async () => {
  if (!prefs) return;
  const before = JSON.stringify(prefs.permissions);
  prefs = await sky.invoke("settings");
  if (step === "access" && JSON.stringify(prefs.permissions) !== before)
    go("access", trouble);
});
Promise.all([sky.invoke("settings"), sky.invoke("setup", "begin")]).then(
  ([saved, wanted]) => {
    prefs = saved;
    setPlatform(prefs.platform);
    setUiLanguage(prefs.locale);
    single =
      prefs.onboarded &&
      !!wanted.step &&
      !["welcome", "mic"].includes(wanted.step);
    start = wanted.step;
    const first = wanted.step || "welcome";
    go(screens[first] ? first : "welcome");
  },
);
