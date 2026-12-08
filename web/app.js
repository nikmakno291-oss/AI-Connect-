const $ = (id) => document.getElementById(id);
let username = localStorage.getItem("aic_username") || "";
let busy = false;

function showView(view) {
  ["chat", "dashboard", "devices"].forEach((name) => {
    $(name + "View").classList.toggle("hidden", name !== view);
    document.querySelector('[data-view="' + name + '"]').classList.toggle("active", name === view);
  });
  $("pageTitle").textContent = view === "chat" ? "Рабочее пространство" : view === "dashboard" ? "Обзор системы" : "Устройства";
  if (view === "dashboard") refreshStatus();
  if (view === "devices") refreshDevices();
}

function setLoggedIn(name) {
  username = name;
  localStorage.setItem("aic_username", name);
  $("userLabel").textContent = name;
  $("userAvatar").textContent = name.slice(0, 1).toUpperCase();
  $("loginView").classList.add("hidden");
  $("chatView").classList.remove("hidden");
  loadHistory();
}

function addMessage(role, content) {
  $("welcome").classList.add("hidden");
  $("messages").classList.remove("hidden");
  const row = document.createElement("div");
  row.className = "message " + role;
  const avatar = document.createElement("div");
  avatar.className = "message-avatar";
  avatar.textContent = role === "user" ? username.slice(0, 1).toUpperCase() : "A";
  const body = document.createElement("div");
  body.className = "message-body";
  const label = document.createElement("div");
  label.className = "message-role";
  label.textContent = role === "user" ? username : "AI Connect";
  const text = document.createElement("div");
  text.className = "message-text";
  text.textContent = content;
  body.append(label, text);
  row.append(avatar, body);
  $("messages").append(row);
  $("messages").scrollTop = $("messages").scrollHeight;
}

async function loadHistory() {
  if (!username) return;
  try {
    const response = await fetch("/api/history/" + encodeURIComponent(username));
    const data = await response.json();
    $("messages").innerHTML = "";
    if (data.messages.length) {
      $("welcome").classList.add("hidden");
      $("messages").classList.remove("hidden");
      data.messages.forEach((item) => addMessage(item.role === "user" ? "user" : "assistant", item.content));
    } else {
      $("welcome").classList.remove("hidden");
      $("messages").classList.add("hidden");
    }
  } catch { setConnection(false); }
}

function setConnection(online) {
  $("connectionDot").style.background = online ? "#4bc99b" : "#e07878";
  $("connectionText").textContent = online ? "Сервер подключён" : "Нет соединения";
}

async function refreshStatus() {
  try {
    const response = await fetch("/api/status");
    if (!response.ok) throw new Error("status");
    const data = await response.json();
    setConnection(true);
    $("cpuValue").textContent = data.cpu_percent + "%";
    $("cpuBar").style.width = data.cpu_percent + "%";
    $("ramValue").textContent = data.ram_percent + "%";
    $("ramBar").style.width = data.ram_percent + "%";
    $("ramDetail").textContent = data.ram_used_gb + " из " + data.ram_total_gb + " ГБ";
    $("diskValue").textContent = data.disk_percent + "%";
    $("diskBar").style.width = data.disk_percent + "%";
    $("modelValue").textContent = data.ollama_online ? "Подключена" : "Не найдена";
    $("modelDot").style.background = data.ollama_online ? "#4bc99b" : "#e2a75a";
    $("modelDetail").textContent = data.ollama_online ? data.models.length + " моделей доступно" : "Ожидание Ollama";
    $("modelName").textContent = "Выбрана: " + data.selected_model;
    $("usersValue").textContent = data.users;
    $("messagesValue").textContent = data.messages;
    $("modeValue").textContent = data.chat_mode === "shared" ? "Общий сервер" : data.chat_mode;
    $("updatedValue").textContent = new Date(data.time).toLocaleTimeString();
  } catch { setConnection(false); }
}

async function refreshDevices() {
  try {
    const response = await fetch("/api/devices");
    const data = await response.json();
    $("deviceCount").textContent = data.devices.length + " УСТРОЙСТВО";
    $("deviceList").innerHTML = "";
    data.devices.forEach((device) => {
      const row = document.createElement("div");
      row.className = "device-row";
      const icon = document.createElement("div");
      icon.className = "device-icon";
      icon.textContent = "▣";
      const info = document.createElement("div");
      info.className = "device-info";
      const title = document.createElement("b");
      title.textContent = device.name;
      const detail = document.createElement("small");
      detail.textContent = "Главный компьютер · CPU " + device.cpu_percent + "% · RAM " + device.ram_percent + "%";
      info.append(title, detail);
      const online = document.createElement("span");
      online.className = "device-online";
      online.textContent = "● В СЕТИ";
      row.append(icon, info, online);
      $("deviceList").append(row);
    });
  } catch { setConnection(false); }
}

$("loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = $("username").value.trim();
  try {
    const response = await fetch("/api/login", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({username:name})});
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Не удалось войти.");
    $("loginError").textContent = "";
    setLoggedIn(data.username);
  } catch (error) { $("loginError").textContent = error.message; }
});

$("logout").addEventListener("click", () => {
  localStorage.removeItem("aic_username");
  username = "";
  $("userLabel").textContent = "Гость";
  $("userAvatar").textContent = "?";
  $("chatView").classList.add("hidden");
  $("loginView").classList.remove("hidden");
});
$("chatForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("messageInput");
  const message = input.value.trim();
  if (!username || !message || busy) return;
  busy = true;
  $("sendButton")?.setAttribute("disabled", "true");
  addMessage("user", message);
  input.value = "";
  const waiting = document.createElement("div");
  waiting.className = "message";
  waiting.id = "waitingMessage";
  waiting.innerHTML = '<div class="message-avatar">A</div><div class="message-body"><div class="message-role">AI Connect</div><div class="message-text">Формирую ответ…</div></div>';
  $("messages").append(waiting);
  try {
    const response = await fetch("/api/chat", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({username,message})});
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Ошибка запроса.");
    waiting.remove();
    addMessage("assistant", data.answer);
  } catch (error) {
    waiting.remove();
    addMessage("assistant", "Не удалось отправить запрос: " + error.message);
  } finally {
    busy = false;
    $("sendButton").removeAttribute("disabled");
    $("messages").scrollTop = $("messages").scrollHeight;
  }
});
$("messageInput").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); $("chatForm").requestSubmit(); }
});
$("messageInput").addEventListener("input", (event) => {
  event.target.style.height = "auto";
  event.target.style.height = Math.min(event.target.scrollHeight, 160) + "px";
});
document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => showView(button.dataset.view)));
document.querySelectorAll("[data-prompt]").forEach((button) => button.addEventListener("click", () => {
  $("messageInput").value = button.dataset.prompt;
  $("messageInput").focus();
}));
$("newChat").addEventListener("click", () => {
  $("messages").innerHTML = "";
  $("messages").classList.add("hidden");
  $("welcome").classList.remove("hidden");
});
$("refreshStatus").addEventListener("click", refreshStatus);

if (username) setLoggedIn(username);
else { $("loginView").classList.remove("hidden"); $("chatView").classList.add("hidden"); }
refreshStatus();
setInterval(refreshStatus, 5000);
