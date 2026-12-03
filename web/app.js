const $ = (id) => document.getElementById(id),
  dialog = $("modal"),
  content = $("content");
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
let state = {},
  cfg,
  version,
  page = 0,
  draft,
  base,
  offset = {},
  busy = false,
  mode = "",
  timer,
  touchX,
  touchY,
  lastEpoch;
function toast(s) {
  $("toast").textContent = s;
  clearTimeout(timer);
  timer = setTimeout(() => ($("toast").textContent = ""), 2600);
}
async function api(path, data) {
  const r = await fetch(
    "/" + path,
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
  );
  const v = await r.json();
  if (!r.ok) throw Error(v.error || "操作未完成，请刷新后重试");
  return v;
}
function modal(html, type) {
  leaveDock();
  hideMenu();
  dialog.removeAttribute("aria-label");
  mode = type;
  content.innerHTML = html;
  dialog.className = type;
  if(type === "login") button(content,"取消",closeModal);
  if (!dialog.open) dialog.showModal();
}
function closeModal() {
  hideMenu();
  dialog.close();
  mode = "";
  draft = null;
}
dialog.oncancel = (e) => {
  if (state.locked) e.preventDefault();
  else closeModal();
};
function auth() {
  modal('<h2>管理员登录</h2><form><label>管理员密码<input autofocus required type="password" autocomplete="current-password"></label><p role="alert"></p><button>进入设置</button></form>', "login");
  content.querySelector("form").onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api("login", {secret: content.querySelector("input").value});
      closeModal();
      await sync();
      if (state.admin) manage();
    } catch (err) {
      content.querySelector("p").textContent = err.message;
    }
  };
}

function showLockScreen() {
  if (!$("lockScreen").hidden) return;
  if (dialog.open) closeModal();
  content.replaceChildren();
  api("wallpaper-setting").then(({wallpaper}) => {
    if (state.locked) paintWallpaper($("lockScreen"), wallpaper);
  }).catch(() => {
    if (state.locked) $("lockScreen").style.backgroundImage = 'url("/lock-wallpaper?v='+state.version+'")';
  });
  $("lockScreen").hidden = false;
  $("sharedPin").value = "";
  $("pinMessage").textContent = "";
  clock();
  concealPin();
}
function concealPin() {
  $("unlockForm").hidden = true;
  $("sharedPin").value = "";
  $("pinMessage").textContent = "";
  $("lockScreen").focus({preventScroll:true});
}
function paintPin() {
  const count = $("sharedPin").value.length;
  const dots = $("pinDots");
  dots.replaceChildren();
  for (let i = 0; i < (state.pinLength || Math.max(4,count)); i++) {
    const dot = document.createElement("i");
    if (i < count) dot.className = "filled";
    dots.append(dot);
  }
}
function revealPin(firstDigit = "") {
  $("unlockForm").hidden = false;
  $("sharedPin").maxLength = state.pinLength || 12;
  $("sharedPin").value = firstDigit;
  paintPin();
  $("sharedPin").focus({preventScroll:true});
}
$("lockScreen").onclick = () => {
  if ($("unlockForm").hidden) revealPin();
};
document.addEventListener("keydown", event => {
  if ($("lockScreen").hidden || event.isComposing) return;
  if ($("unlockForm").hidden) {
    if (event.key === "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    revealPin(/^\p{Nd}$/u.test(event.key) ? event.key : "");
  } else if (event.key === "Escape") {
    event.preventDefault();
    concealPin();
  }
},true);
$("sharedPin").oninput = () => {
  const field = $("sharedPin");
  field.value = field.value.replace(/[^\p{N}]/gu,"");
  $("pinMessage").textContent = "";
  paintPin();
  if (state.pinLength && field.value.length === state.pinLength)
    $("unlockForm").requestSubmit();
};
$("unlockForm").onsubmit = async (event) => {
  event.preventDefault();
  const submit = event.currentTarget.querySelector("button");
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    await api("unlock", {secret: $("sharedPin").value});
    await sync();
  } catch (err) {
    $("pinMessage").textContent = err.message;
    $("sharedPin").value = "";
    paintPin();
    if (!$("unlockForm").hidden && !$("lockScreen").hidden) $("sharedPin").focus();
  } finally {
    submit.disabled = false;
  }
};
async function sync() {
  if (busy) return;
  busy = true;
  try {
    const s = await api("state");
    state = s;
    if (s.locked) {
      cfg = null;
      version = null;
      $("grid").replaceChildren();
      if (dock.childElementCount) {
        dock.replaceChildren();
        measureDock();
      }
      $("pages").replaceChildren();
      $("title").textContent = "";
      hideMenu();
      showLockScreen();
    } else {
      const fromLockScreen = !$("lockScreen").hidden;
      if (fromLockScreen) {
        $("lockScreen").hidden = true;
        $("sharedPin").value = "";
      }
      if (
        (mode === "manage" && (!s.admin || lastEpoch !== s.epoch))
      )
        closeModal();
      if (!cfg || version !== s.version) {
        const d = await api("desktop");
        cfg = d.config;
        version = d.version;
        render();
      }
      if (fromLockScreen) $("dockLock")?.focus();
    }
    lastEpoch = s.epoch;
  } catch (e) {
    toast(e.message);
  } finally {
    busy = false;
  }
}

async function lockDesktop() {
  if (!state.enabled) return toast("请管理员先在安全设置中设置 PIN");
  await api("lock", {});
  await sync();
}
function openSettings() {
  state.admin ? manage() : auth();
}
const glyphPaths = {
  launcher: '<rect x="4" y="4" width="16" height="3" rx="1.5"/><g fill="currentColor" stroke="none"><rect x="4" y="10" width="7" height="5" rx="1.4"/><rect x="13" y="10" width="7" height="5" rx="1.4"/><rect x="4" y="17" width="7" height="4" rx="1.4"/><rect x="13" y="17" width="7" height="4" rx="1.4"/></g>',
  settings: '<path d="m10 3 4 0 .6 2.5 2 .9 2.3-1.1 2 3.4-2 1.7.1 2.6 1.9 1.6-2 3.5-2.4-.9-2 .9-.5 2.4h-4l-.6-2.4-2-.9-2.3.9-2-3.5L5 13l.1-2.6-2-1.7 2-3.4 2.3 1.1 2-.9Z"/><circle cx="12" cy="12" r="3.3"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  pages: '<rect x="7" y="3" width="13" height="16" rx="2"/><path d="M4 7v12a3 3 0 0 0 3 3"/>',
  dock: '<rect x="2" y="9" width="20" height="10" rx="3"/><path d="M7 13v2m5-2v2m5-2v2"/>',
  wallpaper: '<rect x="2" y="4" width="20" height="16" rx="3"/><circle cx="8" cy="9" r="1.5"/><path d="m3 18 5-5 4 3 4-6 5 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-14 5h3m3 0h3"/>',
  search: '<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/>',
  folder: '<path d="M3 7V5h7l2 3h9v12H3Z"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>'
};
function glyph(name) {
  return '<svg class="system-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+glyphPaths[name]+'</svg>';
}
function iconContent(item) {
  if (item.icon) return '<img loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="'+esc(item.name[0])+'" src="'+esc(item.icon)+'">';
  if (/^(qbt|qbittorrent)$/i.test(item.name.trim())) return glyph("download");
  return '<svg viewBox="0 0 40 40" aria-hidden="true"><text x="20" y="21" text-anchor="middle" dominant-baseline="middle" fill="currentColor" font-size="22">'+esc(Array.from(item.name)[0])+'</text></svg>';
}
function iconColorAttribute(item) {
  return /^#[0-9a-f]{6}$/i.test(item.iconColor || "") ? ' data-color="'+item.iconColor+'"' : "";
}
function link(i) {
  const hue = Array.from(i.name).reduce((hash,c) => (hash*31 + c.codePointAt(0)) >>> 0, 0) % 360;
  return (
    '<a class="service" data-id="' +
    esc(i.id) +
    '" href="' +
    esc(i.url) +
    '"><span class="icon app-icon" style="--hue:' + hue + (i.iconColor && iconColorAttribute(i) ? ";--icon-color:"+i.iconColor : "") + '"' + iconColorAttribute(i) + '>' +
    iconContent(i) +
    "</span>" +
    esc(i.name) +
    "</a>"
  );
}
const defaultDockMaxZoom = 1.7;
const dockTools = [
  ["启动器", "launcher", openLauncher],
  ["桌面设置", "settings", openSettings],
  ["锁定所有设备", "lock", lockDesktop]
];
function drawSystemIcon(container, asset, url) {
  container.innerHTML = glyph(asset);
  if (!url) return;
  const image = new Image();
  image.alt = "";
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  image.onload = () => {
    if (image.parentNode === container) container.firstElementChild.remove();
  };
  image.onerror = () => image.remove();
  container.append(image);
  image.src = url;
}
const appCategories = ["Developer Tools","工具","效率与财务","娱乐","社交","创意","信息与阅读","其他"];
function serviceCategory(item) {
  return item.category?.trim() || "其他";
}
function openLauncher() {
  if (!cfg || state.locked) return;
  const services = cfg.items.filter(item => item.type === "service");
  const categories = [...new Set(services.map(serviceCategory))];
  let category = "";
  modal('<div class="launcher-head"><svg aria-hidden="true" viewBox="0 0 32 32"><path d="m12 4 3 5m5-5L7 27m10-15 9 15M3 22h16m5 0h5"/></svg><input id="appSearch" type="search" autocomplete="off" placeholder="应用程序" aria-label="搜索所有应用"><button id="launcherMore" aria-label="启动器选项" aria-expanded="false">•••</button><div id="launcherOptions" hidden><button id="allApps">显示全部应用</button><button id="closeLauncher">关闭启动器</button></div></div><div class="launcher-categories" id="appCategories" aria-label="应用分类"></div><div class="launcher-grid" id="apps"></div>', "launcher");
  dialog.setAttribute("aria-label","应用程序");
  const search = $("appSearch"), apps = $("apps");
  function filterApps() {
    const query = search.value.trim().toLocaleLowerCase();
    const matches = services.filter(item => (!category || serviceCategory(item) === category) && item.name.toLocaleLowerCase().includes(query));
    apps.innerHTML = matches.map(item => {
      const node=document.createElement("template");
      node.innerHTML=link(item);
      const anchor=node.content.firstElementChild;
      anchor.lastChild.remove();
      const label=document.createElement("span");
      label.className="app-caption";
      label.textContent=item.name;
      anchor.title=item.name;
      anchor.append(label);
      return anchor.outerHTML;
    }).join("") || "<p>"+(services.length?"没有匹配的应用":"还没有添加服务")+"</p>";
    apps.scrollTop=0;
    for (const tab of $("appCategories").children) tab.setAttribute("aria-pressed", String(tab.dataset.category === category));
  }
  const categoryTabs = $("appCategories");
  categoryTabs.hidden = categories.length === 0;
  if (categories.length) {
    for (const name of ["", ...categories]) {
      button(categoryTabs, name || "全部", () => {
        category = name;
        filterApps();
      });
      categoryTabs.lastElementChild.dataset.category = name;
    }
  }
  function options(open){
    $("launcherOptions").hidden=!open;
    $("launcherMore").setAttribute("aria-expanded",String(open));
  }
  $("launcherMore").onclick=()=>options($("launcherOptions").hidden);
  $("allApps").onclick=()=>{category="";search.value="";options(false);filterApps();search.focus()};
  $("closeLauncher").onclick = closeModal;
  search.oninput = filterApps;
  search.onkeydown = event => {
    if (event.key === "Enter" && !event.isComposing) apps.querySelector("a")?.click();
  };
  filterApps();
  search.focus();
}
function renderDock() {
  dock.parentElement.style.setProperty("--dock-max-zoom", cfg.dockMaxZoom ?? defaultDockMaxZoom);
  dock.replaceChildren();
  function systemIcon([label, asset, action]) {
    const key = document.createElement("button");
    key.className = "dock-item dock-system";
    key.setAttribute("aria-label", label);
    if (asset === "lock") key.id = "dockLock";
    if (asset === "launcher") key.setAttribute("aria-keyshortcuts", "Control+Space");
    key.innerHTML = '<span class="icon system-'+asset+'"></span>';
    drawSystemIcon(key.firstElementChild, asset, cfg.systemIcons?.[asset]);
    key.onclick = action;
    dock.append(key);
  }
  systemIcon(dockTools[0]);
  for (const id of cfg.dock) {
    const item = cfg.items.find(entry => entry.id === id);
    if (!item) continue;
    dock.insertAdjacentHTML("beforeend", link(item));
    const entry = dock.lastElementChild;
    entry.lastChild.remove();
    entry.setAttribute("aria-label", item.name);
    entry.classList.add("dock-item");
  }
  dock.insertAdjacentHTML("beforeend", '<span class="dock-rule" aria-hidden="true"></span>');
  dockTools.slice(1).forEach(systemIcon);
  measureDock();
}

const dockMotion = matchMedia("(any-hover: hover) and (any-pointer: fine) and (prefers-reduced-motion: no-preference)");
const dock = $("dock");
let dockSlots = [], dockSpan = 0, dockFrame = 0, dockPoint = null, lastDockFrame = 0;

// Keep the same place in a scrollable Dock while its content grows.
// In particular, an icon at the right scroll limit must stay on screen.
let scrollFraction = null, lastScrollLeft = 0;
function currentDockScrollFraction() {
  const range = dock.scrollWidth - dock.clientWidth;
  return range > 0 ? dock.scrollLeft / range : 0.5;
}

function measureDock() {
  scrollFraction = null;
  cancelAnimationFrame(dockFrame);
  dockFrame = lastDockFrame = 0;
  dockPoint = null;
  $("dockTip").hidden = true;
  const items = Array.from(dock.querySelectorAll(".dock-item"));
  for (const item of items) item.style.removeProperty("--zoom");
  const origin = items[0]?.getBoundingClientRect().left || 0;
  dockSlots = items.map(item => {
    const {left, width} = item.getBoundingClientRect();
    return {item, start: left - origin, width, zoom: 1};
  });
  const last = dockSlots.at(-1);
  dockSpan = last ? last.start + last.width : 0;
}

function showDockTip(item) {
  const tip = $("dockTip");
  tip.hidden = !item;
  if (!item) return;
  const label = item.getAttribute("aria-label");
  if (tip.textContent !== label) tip.textContent = label;
  const rect = item.getBoundingClientRect();
  const half = tip.offsetWidth / 2;
  tip.style.left = Math.min(innerWidth-half-6, Math.max(half+6,rect.left+rect.width/2))+"px";
  tip.style.bottom = innerHeight - rect.top + 8 + "px";
}

// Each slot is measured at rest. The cosine reaches zero with a flat
// tangent, so entering or leaving an icon's influence radius has no step.
function dockGain(slot, focus, strength) {
  const distance = Math.abs(slot.start + slot.width / 2 - focus);
  const radius = slot.width * 2.75;
  if (distance >= radius) return 0;
  return strength * 0.5 * (1 + Math.cos(Math.PI * distance / radius));
}

function drawDock(now) {
  dockFrame = 0;
  if (!dockSlots.length || !dockSlots[0].item.isConnected) return;
  let focus = 0, strength = 0;
  if (dockPoint && dockMotion.matches) {
    const rect = dock.getBoundingClientRect();
    const style = getComputedStyle(dock);
    const maxSpan = parseFloat(style.maxWidth) - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const center = rect.left + rect.width / 2;
    const above = Math.max(0, rect.bottom - parseFloat(style.paddingBottom) - dockSlots[0].width - dockPoint.y);
    strength = ((cfg?.dockMaxZoom ?? defaultDockMaxZoom) - 1) * Math.exp(-Math.pow(above / 44, 2));

    // Invert the expanded row's coordinates. This keeps peak magnification
    // under the pointer even near the ends, where expansion is asymmetric.
    let low = -dockSlots[0].width * 3, high = dockSpan - low;
    for (let pass = 0; pass < 14; pass++) {
      focus = (low + high) / 2;
      let totalExtra = 0, extraBefore = 0;
      for (const slot of dockSlots) {
        const gain = dockGain(slot, focus, strength);
        totalExtra += slot.width * gain;
        extraBefore += Math.max(0, Math.min(slot.width, focus - slot.start)) * gain;
      }
      const span = dockSpan + totalExtra;
      const left = center - Math.min(maxSpan, span) / 2 - scrollFraction * Math.max(0, span - maxSpan);
      if (left + focus + extraBefore < dockPoint.x) low = focus;
      else high = focus;
    }
  }

  const elapsed = lastDockFrame ? now - lastDockFrame : 16;
  lastDockFrame = now;
  const blend = 1 - Math.exp(-elapsed / 38);
  let moving = false;
  for (const slot of dockSlots) {
    const target = 1 + dockGain(slot, focus, strength);
    if (Math.abs(slot.zoom - target) < 0.0003) slot.zoom = target;
    else {
      slot.zoom += (target - slot.zoom) * blend;
      moving = true;
    }
    slot.item.style.setProperty("--zoom", slot.zoom);
  }
  if (scrollFraction !== null) {
    const range = dock.scrollWidth - dock.clientWidth;
    dock.scrollLeft = scrollFraction * range;
    lastScrollLeft = dock.scrollLeft;
  }
  if (dockPoint) showDockTip(document.elementFromPoint(dockPoint.x, dockPoint.y)?.closest(".dock-item"));
  if (moving) dockFrame = requestAnimationFrame(drawDock);
  else {
    lastDockFrame = 0;
    if (!dockPoint) scrollFraction = null;
  }
}
function scheduleDock() {
  if (!dockFrame) dockFrame = requestAnimationFrame(drawDock);
}
function leaveDock() {
  dockPoint = null;
  showDockTip(null);
  scheduleDock();
}
dock.onpointermove = event => {
  if (event.pointerType === "touch") return;
  if (!dockMotion.matches) return showDockTip(event.target.closest(".dock-item"));
  if (scrollFraction === null) scrollFraction = currentDockScrollFraction();
  dockPoint = {x:event.clientX, y:event.clientY};
  scheduleDock();
};
dock.onpointerleave = dock.onpointercancel = leaveDock;
dock.onfocusin = event => showDockTip(event.target.closest(".dock-item"));
dock.onfocusout = () => showDockTip(null);
dock.onscroll = () => {
  if (Math.abs(dock.scrollLeft - lastScrollLeft) < 0.5) return;
  lastScrollLeft = dock.scrollLeft;
  if (scrollFraction !== null) scrollFraction = currentDockScrollFraction();
  if (dockPoint) scheduleDock();
  else showDockTip(null);
};
window.addEventListener("blur", leaveDock);
window.addEventListener("resize", measureDock);
dockMotion.addEventListener("change", measureDock);
function clock() {
  const d = new Date();
  if (!$("lockScreen").hidden) {
    $("lockTime").textContent = d.toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit",hour12:false});
    $("lockDate").textContent = d.toLocaleDateString("zh-CN",{month:"long",day:"numeric",weekday:"long"});
  }
  document
    .querySelectorAll(".clock strong")
    .forEach(
      (n) =>
        (n.textContent = d.toLocaleTimeString("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: cfg?.hour12,
        })),
    );
  document.querySelectorAll(".dial").forEach(el => {
    el.style.setProperty("--hour", ((d.getHours()%12)*30+d.getMinutes()/2)+"deg");
    el.style.setProperty("--minute", (d.getMinutes()*6)+"deg");
  });
  $("today").textContent = d.toLocaleDateString("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "long",
  });
}
function calendar(i) {
  const n = new Date(),
    d = new Date(n.getFullYear(), n.getMonth() + (offset[i.id] || 0), 1),
    m = d.getMonth();
  let cells =
    "日一二三四五六"
      .split("")
      .map((x) => "<b>" + x + "</b>")
      .join("") + "<i></i>".repeat(d.getDay());
  while (d.getMonth() === m) {
    cells +=
      '<span class="' +
      (d.toDateString() === n.toDateString() ? "now" : "") +
      '">' +
      d.getDate() +
      "</span>";
    d.setDate(d.getDate() + 1);
  }
  return (
    '<div class="widget calendar"><div class="month"><button aria-label="上个月" data-month="-1">‹</button><b>' +
    differMonth(n, offset[i.id]) +
    '</b><button aria-label="下个月" data-month="1">›</button></div><div class="days">' +
    cells +
    "</div></div>"
  );
}
function differMonth(d, n) {
  return new Date(
    d.getFullYear(),
    d.getMonth() + (n || 0),
    1,
  ).toLocaleDateString("zh-CN", { year: "numeric", month: "long" });
}
function hideMenu() {
  if ($("menu").open) $("menu").close();
}
// Native modal dialogs are in the viewport top layer, including over frosted folders.
$("menu").addEventListener("click", event => {
  if (event.target !== $("menu")) return;
  const r = $("menu").getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) hideMenu();
});
function folderTile(folder) {
  const children = cfg.items.filter(i => i.parent === folder.id);
  const preview = children.slice(0,9).map(i => '<span'+iconColorAttribute(i)+(iconColorAttribute(i)?' style="--icon-color:'+i.iconColor+'"':'')+'>'+iconContent(i)+'</span>').join("");
  return '<button class="folder-tile"><span class="folder-cover" aria-hidden="true">'+preview+'</span>'+esc(folder.name)+'</button>';
}
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
function openFolder(folder, tile) {
  const origin = tile.getBoundingClientRect();
  const items = cfg.items.filter(i => i.parent === folder.id);
  modal('<header><h2>'+esc(folder.name)+'</h2></header>'+
    (items.length ? '<div class="folder-grid">'+items.map(link).join("")+'</div>' : '<p>文件夹为空</p>'),"folder");
  dialog.setAttribute("aria-label", folder.name);
  if (!reducedMotion.matches) {
    const rect = dialog.getBoundingClientRect();
    const dx = (origin.left + origin.width/2 - rect.left - rect.width/2) * 0.45;
    const dy = (origin.top + origin.height/2 - rect.top - rect.height/2) * 0.45;
    dialog.animate([
      {transform:"translate("+dx+"px,"+dy+"px) scale(.58)", opacity:0},
      {transform:"none", opacity:1}
    ], {duration:260,easing:"cubic-bezier(.2,.8,.2,1)"});
  }
}
dialog.addEventListener("click", event => {
  if ((mode !== "folder" && mode !== "launcher") || event.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)
    closeModal();
});
function render() {
  if((mode === "folder" || mode === "launcher")) closeModal();
  page = Math.min(page, cfg.pages.length - 1);
  paintWallpaper(document.body, cfg.wallpaper);
  $("title").textContent = cfg.pages[page];
  const grid = $("grid");
  grid.replaceChildren();
  for (const i of cfg.items.filter((x) => x.page === page && !x.parent)) {
    let html =
      i.type === "folder" ? folderTile(i) : i.type === "service"
        ? link(i)
        : i.type === "clock"
          ?  '<div class="widget clock"><div class="dial" aria-hidden="true"><i></i><b></b></div><div class="readout"><small>本地时间</small><strong></strong></div></div>'
          : i.type === "calendar"
            ? calendar(i)
            : '<form class="widget search" action="https://www.google.com/search" method="get"><span class="magnifier" aria-hidden="true"></span><input type="search" name="q" enterkeyhint="search" placeholder="使用 Google 搜索" aria-label="使用 Google 搜索" required></form>';
    grid.insertAdjacentHTML("beforeend", html);
    const n = grid.lastElementChild;
    if(i.type === "folder") n.onclick = () => openFolder(i,n);
    n.querySelectorAll("[data-month]").forEach(
      (b) =>
        (b.onclick = () => {
          offset[i.id] = (offset[i.id] || 0) + Number(b.dataset.month);
          render();
        }),
    );
    if (i.type === "search") {
      const input = n.elements.q;
      n.onsubmit = event => {
        input.value = input.value.trim();
        if (!input.value) event.preventDefault();
      };
    }
  }
  renderDock();
  $("pages").hidden = cfg.pages.length < 2;
  $("pages").innerHTML = [
    "‹",
    ...cfg.pages.map((_, i) => (i === page ? "●" : "○")),
    "›",
  ]
    .map(
      (v, i) =>
        '<button aria-label="' +
        (i === 0
          ? "上一页"
          : i > cfg.pages.length
            ? "下一页"
            : "第 " + i + " 页") +
        '">' +
        v +
        "</button>",
    )
    .join("");
  Array.from($("pages").children).forEach(
    (b, i) =>
      (b.onclick = () =>
        go(i === 0 ? page - 1 : i > cfg.pages.length ? page + 1 : i - 1)),
  );
  clock();
}
function go(p) {
  if (!cfg || dialog.open || p === page || p < 0 || p >= cfg.pages.length) return;
  const direction = Math.sign(p-page);
  const grid = $("grid");
  const ghost = document.querySelector(".page-ghost");
  ghost?.remove();
  grid.getAnimations().forEach(animation => animation.cancel());
  let previous;
  if (!reducedMotion.matches) {
    previous = document.createElement("div");
    previous.className = "page-ghost";
    previous.inert = true;
    previous.style.gridTemplateColumns = getComputedStyle(grid).gridTemplateColumns;
    previous.style.gap = getComputedStyle(grid).gap;
    previous.append(...Array.from(grid.children));
    grid.before(previous);
  }
  page = p;
  render();
  if (previous) {
    const distance = direction * Math.min(240,grid.clientWidth * .55);
    const timing = {duration:280,easing:"cubic-bezier(.22,.7,.22,1)"};
    previous.animate([{opacity:1,transform:"none"},{opacity:0,transform:"translateX("+(-distance)+"px)"}],timing).onfinish = () => previous.remove();
    grid.animate([{opacity:0,transform:"translateX("+distance+"px)"},{opacity:1,transform:"none"}],timing);
  }
}

let wheelDistance = 0, wheelUsed = false, lastWheel = -Infinity;
document.addEventListener("wheel", event => {
  if (!cfg || cfg.pages.length < 2 || dialog.open || $("menu").open || state.locked || event.ctrlKey ||
      event.target.closest("#dock,#menu,input,textarea,select")) return;
  const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
  const delta = horizontal ? event.deltaX : event.deltaY;
  if (!delta) return;
  const now = performance.now();
  if (now - lastWheel > 170) { wheelDistance = 0; wheelUsed = false; }
  lastWheel = now;
  if (wheelUsed) { event.preventDefault(); return; }
  const doc = document.scrollingElement;
  if (!horizontal && (delta < 0 ? doc.scrollTop > 1 : doc.scrollTop + doc.clientHeight < doc.scrollHeight - 1)) return;
  const next = page + Math.sign(delta);
  if (next < 0 || next >= cfg.pages.length) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
  wheelDistance += delta * unit;
  if (Math.abs(wheelDistance) >= 26) {
    wheelUsed = true;
    go(page + Math.sign(wheelDistance));
  }
}, {passive:false});
document.onkeydown = (e) => {
  if (cfg && !state.locked && (!dialog.open || mode === "launcher")
      && e.code === "Space" && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (e.repeat) return;
    if (mode === "launcher" && dialog.open) $("appSearch").focus();
    else openLauncher();
    return;
  }
  if (dialog.open || $("menu").open || e.target.tagName === "INPUT") return;
  if (e.key === "ArrowLeft") go(page - 1);
  if (e.key === "ArrowRight") go(page + 1);
  if (e.key === "Escape") hideMenu();
};
let hold,
  held = false;
document.addEventListener(
  "touchstart",
  (e) => {
    touchX = e.touches[0].clientX;
    touchY = e.touches[0].clientY;
    held = false;
    const a = e.target.closest(".service");
    if (a)
      hold = setTimeout(() => {
        held = true;
        menu(a, touchX, touchY);
      }, 550);
  },
  { passive: true },
);
document.addEventListener("touchmove", () => clearTimeout(hold), {
  passive: true,
});
document.addEventListener("touchcancel", () => clearTimeout(hold));
document.addEventListener("touchend", (e) => {
  clearTimeout(hold);
  const dx = e.changedTouches[0].clientX - touchX;
  if (
    !e.target.closest("#dock") &&
    !held &&
    !dialog.open && !$("menu").open &&
    Math.abs(dx) > 60 &&
    Math.abs(dx) > Math.abs(e.changedTouches[0].clientY - touchY)
  )
    go(page - Math.sign(dx));
});
document.addEventListener(
  "click",
  (e) => {
    if (held && e.target.closest(".service")) {
      e.preventDefault();
      held = false;
      return;
    }
    if (!e.target.closest("#menu")) hideMenu();
  },
  true,
);
document.oncontextmenu = (e) => {
  const a = e.target.closest(".service");
  if (a) {
    e.preventDefault();
    menu(a, e.clientX, e.clientY);
  }
};
function menu(a, x, y) {
  const m = $("menu"),
    id = a.dataset.id;
  hideMenu();
  m.replaceChildren();
  const add = (s, fn) => {
    const b = document.createElement("button");
    b.textContent = s;
    b.onclick = () => {
      hideMenu();
      fn();
    };
    m.append(b);
  };
  add("打开", () => location.assign(a.href));
  add("在新标签页打开", () => window.open(a.href, "_blank", "noopener"));
  add("复制服务地址", async () => {
    try {
      await navigator.clipboard.writeText(a.href);
      toast("地址已复制");
    } catch {
      prompt("复制服务地址", a.href);
    }
  });
  if (state.admin) {
    add("编辑服务 / 调整位置", () => {
      manage();
      edit(id);
    });
    add(cfg.dock.includes(id) ? "移出 Dock" : "加入 Dock", () => {
      manage();
      toggleDock(id);
      panel();
    });
  }
  m.showModal();
  m.style.left = Math.max(0, Math.min(x, innerWidth - m.offsetWidth)) + "px";
  m.style.top = Math.max(0, Math.min(y, innerHeight - m.offsetHeight)) + "px";
}
const names = {
  clock: "时钟",
  calendar: "日历",
  search: "搜索框",
  service: "服务图标",
  folder: "文件夹",
};
let security = {};
function manage() {
  if (!cfg || !state.admin) return;
  draft = structuredClone(cfg);
  settingsSection = 0;
  base = version;
  security = {};
  panel();
}
function button(parent, label, fn) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.onclick = fn;
  parent.append(b);
}
function toggleDock(id) {
  draft.dock = draft.dock.includes(id)
    ? draft.dock.filter((x) => x !== id)
    : [...draft.dock, id];
}
function validImageURL(value) {
  try {
    const url = new URL(value);
    return /^https?:\/\//i.test(value) && !url.username && !url.password && !/[\s\\"<>]/.test(value);
  } catch { return false; }
}
let iconCatalog;
async function findServiceIcon(name, address) {
  if (!iconCatalog) iconCatalog = await api("icon-catalog.json");
  let host = "";
  try { host = new URL(address).hostname; } catch { /* A name alone can match. */ }
  const compact = value => value.toLowerCase().replace(/[^a-z0-9]/g,"");
  const aliases = {qbt:"qbittorrent",ha:"homeassistant"};
  const candidates = [name,...host.split(".").filter(part=>part!=="www" && part.length>2)];
  let slug;
  for (const candidate of candidates) {
    const key = compact(candidate);
    if (key) slug = iconCatalog.names.find(entry=>compact(entry)===(aliases[key]||key));
    if (slug) break;
  }
  if (!slug) throw Error("图标库未匹配到此服务，可以填写图片外链");
  const resource = "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons@"+iconCatalog.revision+"/png/"+encodeURIComponent(slug)+".png";
  return resource;
}

function loadWallpapers() {
  const gallery = $("wallpaperGallery");
  for (const img of gallery.querySelectorAll("img")) wallpaperThumbnails.unobserve(img);
  gallery.replaceChildren();
  for (const {name,url} of draft.wallpapers) {
    const card = document.createElement("div");
    button(card, name, () => selectWallpaper(url));
    const tile = card.firstElementChild;
    tile.dataset.wallpaper = url;
    const img = new Image();
    img.loading = "lazy";
    img.alt = "";
    img.dataset.src = url;
    wallpaperThumbnails.observe(img);
    tile.prepend(img);
    button(card, "移除", () => {
      draft.wallpapers = draft.wallpapers.filter(w => w.url !== url);
      if (draft.wallpaper === url) draft.wallpaper = draft.wallpapers[0]?.url || defaultWall;
      loadWallpapers();
    });
    card.lastElementChild.setAttribute("aria-label", "移除壁纸 " + name);
    gallery.append(card);
  }
  selectWallpaper(draft.wallpaper);
}
const defaultWall = "#34495e";
function paintWallpaper(element, value) {
  const color = /^#[0-9a-f]{6}$/i.test(value);
  element.style.backgroundColor = color ? value : defaultWall;
  if (color) {
    releaseWallpaper(element);
    element.style.backgroundImage = "none";
  } else {
    bindWallpaper(element, value, src => {
      element.style.backgroundImage = "url(" + JSON.stringify(src) + ")";
    });
  }
}
function selectWallpaper(src) {
  draft.wallpaper = src;
  paintWallpaper($("preview"),src);
  if (src.startsWith("#")) $("wallColor").value = src;
  for (const tile of $("wallpaperGallery").querySelectorAll("[data-wallpaper]"))
    tile.setAttribute("aria-pressed",String(tile.dataset.wallpaper===src));
}
let settingsSection = 0;
const sections = ["桌面布局", "页面管理", "常用 Dock", "壁纸", "安全与时间"];
const settingsIcons = ["launcher","pages","dock","wallpaper","clock"];
const iconColors = [["白色","#ffffff"],["石墨","#303640"],["蓝色","#3d73df"],["青色","#218a8b"],["绿色","#40845e"],["紫色","#795ad0"],["橙色","#d47642"],["玫红","#b64d70"]];


function moveItem(item, targetPage, before, parent = "") {
  if (before === item) return;
  const rest = draft.items.filter(other => other !== item);
  item.page = targetPage;
  if(parent) item.parent=parent; else delete item.parent;
  if(item.type==="folder") rest.filter(i=>i.parent===item.id).forEach(child=>child.page=targetPage);
  rest.splice(before ? rest.indexOf(before) : rest.length, 0, item);
  draft.items = rest;
  drawItems();
}

function bindGrip(handle, row, item) {
  handle.onpointerdown = event => {
    if (event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const pane = $("settingsPane");
    let target, marker, frame, y = event.clientY, x = event.clientX;
    row.classList.add("moving");
    function locate(){
      const group = document.elementFromPoint(x,y)?.closest(".item-group");
      marker?.classList.remove("drop-before","drop-last");
      target = null;
      if (!group || (group.dataset.folder && item.type!=="service")) return;
      const next = [...group.querySelectorAll(":scope > .item-row")].find(el => {
        const rect = el.getBoundingClientRect();
        return el !== row && y < rect.top + rect.height / 2;
      });
      marker = next || group;
      marker.classList.add(next ? "drop-before" : "drop-last");
      target = {parent:group.dataset.folder, page:Number(group.dataset.page), before:next && draft.items.find(i=>i.id===next.dataset.id)};
    }
    function scroll(){
      const rect = pane.getBoundingClientRect();
      if(y>rect.bottom-35) pane.scrollTop+=8;
      if(y<rect.top+35) pane.scrollTop-=8;
      locate();
      frame=requestAnimationFrame(scroll);
    }
    frame=requestAnimationFrame(scroll);
    handle.onpointermove = e => {x=e.clientX;y=e.clientY;locate()};
    function stop(commit){
      cancelAnimationFrame(frame);
      marker?.classList.remove("drop-before","drop-last");
      row.classList.remove("moving");
      handle.onpointermove=handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=null;
      if(commit && target && draft) moveItem(item,target.page,target.before,target.parent);
    }
    handle.onpointerup = e => {x=e.clientX;y=e.clientY;locate();stop(true)};
    handle.onpointercancel = handle.onlostpointercapture = () => stop(false);
  };
}
function drawItems(){
  const list=$("items");list.replaceChildren();
  function groupList(name,index,container,parent=""){
    const group=document.createElement("section");
    group.className="item-group";group.dataset.page=index;
    group.dataset.folder=parent;
    const peers=draft.items.filter(item=>item.page===index && (item.parent||"")===parent);
    group.innerHTML='<h4>'+esc(name)+'<small>'+peers.length+' 项</small></h4>';
    container.append(group);
    if(!peers.length) group.insertAdjacentHTML("beforeend",'<div class="empty-group">可将项目拖到这里</div>');
    peers.forEach((item,k)=>{
      const row=document.createElement("div");
      row.className="item-row";row.dataset.id=item.id;
      const title=item.name||names[item.type];
      row.innerHTML='<span class="grip" title="拖动调整位置" aria-hidden="true">⠿</span><span class="item-symbol"></span><div class="item-label"><b>'+esc(title)+'</b><small>'+esc(item.type==="service"?item.url:item.type==="folder"?"文件夹":"桌面组件")+'</small></div>';
      const symbol=row.querySelector(".item-symbol");
      symbol.innerHTML=item.type === "service" ? iconContent(item) : glyph(item.type);
      button(row,"↑",()=>moveItem(item,index,peers[k-1],parent));
      const up=row.lastElementChild;up.disabled=k===0;up.ariaLabel="上移"+title;
      button(row,"↓",()=>moveItem(item,index,peers[k+2],parent));
      const down=row.lastElementChild;down.disabled=k===peers.length-1;down.ariaLabel="下移"+title;
      button(row,"编辑",()=>edit(item.id));
      bindGrip(row.firstElementChild,row,item);
      group.append(row);
      if(item.type==="folder") groupList("文件夹内容",index,group,item.id);
    });
  }
  draft.pages.forEach((name,index)=>groupList(name,index,list));
}

function panel() {
  const panels = [
    '<p class="hint">拖动手柄调整顺序，或将服务拖入文件夹。</p><div id="items"></div>',
    '<div id="pageList"></div>',
    '<p class="hint">启动器快捷键：Ctrl + 空格</p><div class="dock-zoom-setting"><label for="dockMaxZoom">最大放大倍率</label><output id="dockZoomValue" for="dockMaxZoom"></output><input id="dockMaxZoom" type="range" min="1" max="3" step="0.1"></div><h4>系统图标</h4><div id="systemIconList"></div><h4>常用服务</h4><div id="dockList"></div>',
    '<div id="preview" role="img" aria-label="壁纸预览"></div><label>纯色壁纸<input id="wallColor" type="color" value="#34495e"></label><button id="useColor">使用纯色</button><label>壁纸名称<input id="wallName"></label><label>图片外链<input id="wallUrl" type="url" placeholder="https://…"></label><button id="addWall">添加并选用</button><button id="resetWall">恢复默认</button><h4>内置壁纸</h4><div id="wallpaperGallery"></div>',
    '<label><input type="checkbox" id="changePin"> 更换共享 PIN</label><label id="pinField" hidden>新 PIN（4 至 12 位数字）<input id="pin" type="password" inputmode="numeric" autocomplete="new-password" maxlength="12" disabled></label><label><input type="checkbox" id="disablePin"> 关闭 PIN 锁屏</label><label><input type="checkbox" id="changePassword"> 更换管理员密码</label><label id="passwordField" hidden>新管理员密码（至少 8 位）<input id="pw" type="password" autocomplete="new-password" disabled></label><label><input type="checkbox" id="hour"> 使用 12 小时制</label><button id="logout">退出管理</button>'
  ];
  modal('<div class="settings-shell"><aside><h2>门户设置</h2><div id="categories"></div></aside><div id="settingsPane">'+panels.map((html,k)=>'<section class="settings-section"><div class="section-heading"><h3>'+sections[k]+'</h3>'+(k===0?'<div><button id="newFolder">新建文件夹</button><button id="newItem">＋ 添加项目</button></div>':'')+'</div>'+html+'</section>').join('')+'</div><div class="settings-actions"><span id="msg" role="alert"></span><button id="cancel">取消</button><button id="save">保存设置</button></div></div>',"manage");
  function selectSection(k){
    settingsSection=k;
    [...$("categories").children].forEach((el,j)=>el.setAttribute("aria-pressed",j===k));
    content.querySelectorAll(".settings-section").forEach((el,j)=>el.hidden=j!==k);
    $("settingsPane").scrollTop=0;
    if(k===3) loadWallpapers();
  }
  sections.forEach((label,k)=>{
    button($("categories"),label,()=>selectSection(k));
    const tab=$("categories").lastElementChild;
    tab.insertAdjacentHTML("afterbegin",'<span class="settings-glyph" aria-hidden="true">'+glyph(settingsIcons[k])+'</span>');
  });
  selectSection(settingsSection);
  $("newFolder").onclick=()=>edit(undefined,"folder");
  $("newItem").onclick=()=>edit();
  drawItems();
  draft.pages.forEach((p, index) => {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = "<span>" + esc(p) + "</span>";
    $("pageList").append(row);
    button(row, "改名", () => {
      const s = prompt("页面名称", p)?.trim();
      if (s) {
        draft.pages[index] = s;
        panel();
      }
    });
    if (index)
      button(row, "前移", () => {
        [draft.pages[index - 1], draft.pages[index]] = [
          p,
          draft.pages[index - 1],
        ];
        draft.items.forEach((i) => {
          if (i.page === index) i.page--;
          else if (i.page === index - 1) i.page++;
        });
        panel();
      });
    if (draft.pages.length > 1)
      button(row, "删除", () => {
        const s = prompt("删除此页，将项目移至第几页？", index ? "1" : "2");
        if (!s) return;
        const dest = Number(s) - 1;
        if (!Number.isInteger(dest) || dest === index || !draft.pages[dest])
          return alert("请选择其他有效页面");
        draft.items.forEach((i) => {
          if (i.page === index) i.page = dest;
          if (i.page > index) i.page--;
        });
        draft.pages.splice(index, 1);
        panel();
      });
  });
  button($("pageList"), "＋ 添加页面", () => {
    const s = prompt("页面名称")?.trim();
    if (s) {
      draft.pages.push(s);
      panel();
    }
  });
  const zoomControl = $("dockMaxZoom");
  const showZoom = () => {
    $("dockZoomValue").textContent = Number(zoomControl.value).toFixed(1) + "×";
  };
  zoomControl.value = draft.dockMaxZoom ?? defaultDockMaxZoom;
  zoomControl.oninput = () => {
    draft.dockMaxZoom = zoomControl.valueAsNumber;
    showZoom();
  };
  showZoom();
  draft.systemIcons ??= {};
  for (const [label, asset] of dockTools) {
    const row = document.createElement("div");
    row.className = "system-icon-row";
    row.innerHTML = '<span class="icon" aria-hidden="true"></span><label>'+label+'<input type="url" placeholder="图片外链 · https://…" aria-label="'+label+'图标外链"></label>';
    const sample = row.firstElementChild, input = row.querySelector("input");
    input.value = draft.systemIcons[asset] || "";
    const preview = () => drawSystemIcon(sample, asset, validImageURL(input.value.trim()) ? input.value.trim() : "");
    input.oninput = () => {
      const url = input.value.trim();
      if (url) draft.systemIcons[asset] = url;
      else delete draft.systemIcons[asset];
    };
    input.onchange = preview;
    button(row, "恢复默认", () => {
      input.value = "";
      delete draft.systemIcons[asset];
      preview();
    });
    $("systemIconList").append(row);
    preview();
  }
  draft.dock.forEach((id, index) => {
    const i = draft.items.find((x) => x.id === id);
    button($("dockList"), i.name + " ↑", () => {
      if (index) {
        draft.dock.splice(index, 1);
        draft.dock.splice(index - 1, 0, id);
        panel();

      }
    });
  });
  if (!draft.dock.length)
    $("dockList").textContent = "编辑服务图标时可加入 Dock。";
  $("addWall").onclick = () => {
    const name = $("wallName").value.trim(), url = $("wallUrl").value.trim();
    if (!name || !validImageURL(url)) return toast("请填写壁纸名称和完整的 HTTP(S) 图片地址");
    if (draft.wallpapers.some(w => w.url === url)) return toast("这个地址已在壁纸库中");
    draft.wallpapers.push({name,url});
    draft.wallpaper = url;
    $("wallName").value = $("wallUrl").value = "";
    loadWallpapers();
  };
  $("wallColor").oninput = () => selectWallpaper($("wallColor").value);
  $("useColor").onclick = () => selectWallpaper($("wallColor").value);
  $("resetWall").onclick = () => selectWallpaper(defaultWall);
  $("hour").checked = draft.hour12;
  $("hour").onchange = (e) => (draft.hour12 = e.target.checked);
  function showSecurityFields() {
    $("changePin").checked = security.pin !== undefined && security.pin !== "";
    $("disablePin").checked = security.pin === "";
    $("changePassword").checked = security.password !== undefined;
    $("pin").disabled = $("pinField").hidden = !$("changePin").checked;
    $("pw").disabled = $("passwordField").hidden = !$("changePassword").checked;
    $("pin").value = security.pin || "";
    $("pw").value = security.password || "";
  }
  showSecurityFields();
  $("changePin").onchange = event => {
    if (event.target.checked) security.pin = null;
    else delete security.pin;
    showSecurityFields();
  };
  $("disablePin").onchange = event => {
    if (event.target.checked) security.pin = "";
    else delete security.pin;
    showSecurityFields();
  };
  $("changePassword").onchange = event => {
    if (event.target.checked) security.password = null;
    else delete security.password;
    showSecurityFields();
  };
  $("pin").oninput = event => {
    if ($("changePin").checked) security.pin = event.target.value || null;
  };
  $("pw").oninput = event => {
    if ($("changePassword").checked) security.password = event.target.value || null;
  };
  $("save").onclick = async () => {
    try {
      if (Object.values(draft.systemIcons).some(url => !validImageURL(url)))
        throw Error("请在「常用 Dock」填写完整的 HTTP(S) 图标地址");
      if ($("changePin").checked && !/^[0-9]{4,12}$/.test(security.pin || "")) {
        selectSection(4);
        $("pin").focus();
        throw Error("共享 PIN 必须为 4 至 12 位数字");
      }
      if ($("changePassword").checked && Array.from(security.password || "").length < 8) {
        selectSection(4);
        $("pw").focus();
        throw Error("管理员密码至少需要 8 位");
      }
      await api("save", { version: base, config: draft, ...security });
      closeModal();
      await sync();
      toast("设置已保存");
    } catch (e) {
      $("msg").textContent = e.message;
    }
  };
  $("cancel").onclick = closeModal;
  $("logout").onclick = async () => {
    await api("logout", {});
    closeModal();
    await sync();
  };
}
function edit(id, initialType="service") {
  const old = draft.items.find((x) => x.id === id),
    i = old || { type: initialType, page: page };
  modal(
    '<div class="editor-heading"><button id="backToLayout" type="button">‹ 桌面布局</button><h2>' +
      (old ? "编辑项目" : "添加项目") +
      '</h2></div><form class="project-form"><div class="editor-card"><label>类型<select id="kind">' +
      Object.entries(names)
        .map(([k, v]) => '<option value="' + k + '">' + v + "</option>")
        .join("") +
      '</select></label><label id="nameLabel">名称<input id="name"></label><div id="fields"><label>启动器分类<select id="appCategory"></select></label><label>访问地址<input id="url" placeholder="http://nas.local:5000"></label><label>图标外链<input type="url" id="icon" placeholder="https://…"></label><div class="icon-lookup"><button id="lookupIcon" type="button">自动获取图标</button><small id="lookupStatus" role="status"></small></div><div class="icon-appearance"><div id="iconSample" class="icon app-icon" role="img" aria-label="图标预览"></div><fieldset><legend>图标底色</legend><div id="iconSwatches"></div><label class="custom-color">自定义颜色<input id="customIconColor" type="color" value="#3d73df"></label></fieldset></div><label><input type="checkbox" style="width:auto" id="favorite"> 加入 Dock</label></div></div><div class="editor-card editor-position"><label>页面<select id="pg">' +
      draft.pages
        .map((p, k) => '<option value="' + k + '">' + esc(p) + "</option>")
        .join("") +
      '</select></label><label id="parentLabel">所在文件夹<select id="parent"></select></label><label>排列位置<input type="number" min="1" required id="pos"></label></div><p id="err" role="alert"></p><div class="editor-actions"><button>确定</button></div></form>',
    "manage",
  );
  const iconField=$("icon");
  iconField.value=i.icon || "";
  let pendingIcon=null;
  const form=content.querySelector("form"), lookup=$("lookupIcon"), sample=$("iconSample"), status=$("lookupStatus");
  let color=i.iconColor || "";
  const nameField=$("name"), custom=$("customIconColor");
  function previewIcon() {
    sample.innerHTML=iconContent({name:nameField.value.trim() || i.name || "应用",icon:validImageURL(iconField.value.trim()) ? iconField.value.trim() : ""});
    sample.toggleAttribute("data-color",Boolean(color));
    sample.style.setProperty("--icon-color",color);
    for(const swatch of $("iconSwatches").children)
      swatch.setAttribute("aria-pressed",String(swatch.dataset.color===color));
  }
  for(const [label,value] of [["自动",""], ...iconColors]){
    button($("iconSwatches"),value ? "" : label,()=>{
      color=value;
      if(color) custom.value=color;
      previewIcon();
    });
    const swatch=$("iconSwatches").lastElementChild;
    swatch.dataset.color=value;
    swatch.setAttribute("aria-label",label);
    swatch.title=label;
    if(value) swatch.style.background=value;
  }
  if(color) custom.value=color;
  custom.oninput=()=>{color=custom.value;previewIcon()};
  nameField.oninput=previewIcon;
  iconField.onchange=previewIcon;
  async function lookupIcon() {
    const name=$("name").value.trim(), address=$("url").value.trim();
    const previousIcon=iconField.value;
    lookup.disabled=true;
    status.textContent="正在匹配…";
    try {
      const src=await findServiceIcon(name,address);
      if(!form.isConnected || name!==$("name").value.trim() || address!==$("url").value.trim()) return;
      if (iconField.value !== previousIcon) return;
      iconField.value=src;
      previewIcon();
      status.textContent="已获取，保存设置后生效";
    } catch(err){ status.textContent=err.message; }
    finally {lookup.disabled=false;pendingIcon=null;}
  }
  lookup.onclick=()=>{pendingIcon=lookupIcon();};
  $("kind").value = i.type;
  $("kind").disabled = !!old;
  function locations(){
    const service=$("kind").value==="service";
    $("nameLabel").hidden=!service && $("kind").value!=="folder";
    $("fields").hidden=!service;
    $("parentLabel").hidden=!service;
    const folders=draft.items.filter(f=>f.type==="folder" && f.page===Number($("pg").value));
    $("parent").innerHTML='<option value="">页面顶层</option>'+folders.map(f=>'<option value="'+esc(f.id)+'">'+esc(f.name)+'</option>').join("");
  }
  $("kind").onchange=$("pg").onchange=locations;
  $("name").value = i.name || "";
  previewIcon();
  const categories = new Set([...appCategories, ...draft.items.filter(item => item.type === "service").map(serviceCategory)]);
  $("appCategory").replaceChildren(...Array.from(categories, name => new Option(name, name)));
  $("appCategory").value = serviceCategory(i);
  $("url").value = i.url || "";
  $("favorite").checked = draft.dock.includes(id);
  $("pg").value = i.page;
  locations();
  $("parent").value=i.parent||"";
  const peers = draft.items.filter((x) => x.page === i.page && x.parent===i.parent);
  $("pos").value = old ? peers.indexOf(old) + 1 : peers.length + 1;
  $("backToLayout").onclick=panel;
  if (old)
    button(form.querySelector(".editor-actions"), "删除项目", () => {
      if (confirm(old.type==="folder"?"解散文件夹？里面的服务将移回本页桌面。":"删除此项目及其桌面和 Dock 入口？")) {
        if(old.type==="folder") draft.items.filter(x=>x.parent===id).forEach(x=>delete x.parent);
        draft.items = draft.items.filter((x) => x !== old);
        draft.dock = draft.dock.filter((x) => x !== id);
        panel();
      }
    });
  content.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const item = {
        id:
          id ||
          Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"),
        type: $("kind").value,
        page: Number($("pg").value),
      };
      if(item.type==="folder"){
        item.name=$("name").value.trim();
        if(!item.name) throw Error("请输入文件夹名称");
        if(old) draft.items.filter(x=>x.parent===id).forEach(x=>x.page=item.page);
      }
      if (item.type === "service") {
        if($("parent").value) item.parent=$("parent").value;
        item.name = $("name").value.trim();
        item.category=$("appCategory").value;
        item.url = $("url").value.trim();
        if (
          !item.name ||
          !["http:", "https:"].includes(new URL(item.url).protocol)
        )
          throw Error("请填写名称和完整的 HTTP 或 HTTPS 地址");
        if(!iconField.value.trim() && !old && !pendingIcon) pendingIcon=lookupIcon();
        if(pendingIcon) await pendingIcon;
        if(!form.isConnected || !draft) return;
        item.icon=iconField.value.trim();
        if(item.icon && !validImageURL(item.icon)) throw Error("请填写完整的 HTTP(S) 图标地址");
        if(color) item.iconColor=color;
        if ($("favorite").checked !== draft.dock.includes(item.id))
          toggleDock(item.id);
      }
      const rest = draft.items.filter((x) => x !== old),
        group = rest.filter((x) => x.page === item.page && x.parent===item.parent);
      group.splice(Number($("pos").value) - 1, 0, item);
      draft.items = [...rest.filter((x) => x.page !== item.page || x.parent!==item.parent), ...group];
      panel();
    } catch (err) {
      $("err").textContent = err.message;
    }
  };
}
sync();
setInterval(clock, 1000);
