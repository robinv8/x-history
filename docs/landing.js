const posts = [
  {
    name: "Mina Park",
    handle: "@mina",
    type: 1,
    en: "A weekend guide to Tokyo’s tiny bookshops.",
    zh: "周末逛东京，探访几家小书店。",
  },
  {
    name: "Leo Chen",
    handle: "@leoc",
    type: 2,
    en: "How I digitize my film photos at home.",
    zh: "我是怎么在家扫描胶片照片的。",
  },
  {
    name: "Noah Bell",
    handle: "@noah",
    type: 3,
    en: "My favorite coffee spots in Tokyo, mapped.",
    zh: "我常去的东京咖啡馆，都标在这张地图上了。",
  },
];
// Illustrative pairs from the extension's offline bilingual search tests.
const samples = [
  {
    zh: "如何零成本获取第一批客户",
    en: "How I got my first 100 customers without spending money on advertising",
    translation: "我没花广告费，就找到了首批 100 位客户。",
  },
  {
    en: "how to photograph stars at night",
    zh: "我用慢快门拍摄了夜空中的银河和星轨",
    translation: "I used a slow shutter speed to capture the Milky Way and star trails.",
    reverse: true,
  },
  {
    zh: "电动汽车快速充电",
    en: "The new electric car battery charges in twenty minutes",
    translation: "这款新型电动汽车电池只需二十分钟就能充满。",
  },
];
const examples = [...document.querySelectorAll(".examples button")];
const aiMode = document.getElementById("aiMode");
const keywordMode = document.getElementById("keywordMode");
const input = document.querySelector("input[type=search]");
const filters = [...document.querySelectorAll(".filters button")];
const copy = document.querySelectorAll("[data-zh]");
for (const element of copy) element.dataset.en = element.textContent;
let lang = "en";
try {
  if (localStorage.getItem("xhLandingLang") === "zh") lang = "zh";
} catch {}
let selected = 0;

function showSample(index) {
  const sample = samples[index];
  const from = sample.reverse ? "en" : "zh";
  const to = sample.reverse ? "zh" : "en";
  examples.forEach((button, i) => button.setAttribute("aria-pressed", i === index));
  const languages = lang === "zh"
    ? { en: "英文", zh: "中文" } : { en: "English", zh: "Chinese" };
  document.getElementById("direction").textContent = languages[from] + " → " + languages[to];
  for (const [id, language, text] of [
    ["sampleQuery", from, sample[from]],
    ["samplePost", to, sample[to]],
    ["sampleTranslation", from, sample.translation],
  ]) {
    const node = document.getElementById(id);
    node.lang = language;
    node.textContent = text;
  }
}

function setMode(ai) {
  aiMode.setAttribute("aria-pressed", ai);
  keywordMode.setAttribute("aria-pressed", !ai);
  document.getElementById("aiDemo").hidden = !ai;
  document.getElementById("aiIntro").hidden = !ai;
  document.getElementById("keywordDemo").hidden = ai;
  document.getElementById("keywordIntro").hidden = ai;
}
for (const trigger of [aiMode, ...document.querySelectorAll(".ai-link, .try")]) {
  trigger.addEventListener("click", () => setMode(true));
}
keywordMode.addEventListener("click", () => setMode(false));
examples.forEach((button, i) => button.addEventListener("click", () => showSample(i)));

const mascot = document.querySelector(".mascot object");
const motion = document.querySelector(".motion");
function updateMotion() {
  const svg = mascot.contentDocument?.documentElement;
  motion.hidden = svg?.localName !== "svg";
  if (motion.hidden) return;
  const paused = motion.classList.contains("paused");
  svg.classList.toggle("paused", paused);
  const label = lang === "zh"
    ? (paused ? "播放小猫动画" : "暂停小猫动画")
    : (paused ? "Play cat animation" : "Pause cat animation");
  motion.setAttribute("aria-label", label);
}
mascot.addEventListener("load", updateMotion);
motion.addEventListener("click", () => {
  motion.classList.toggle("paused");
  updateMotion();
});

function search() {
  const query = input.value.trim().toLowerCase();
  const results = posts.filter(
    (post) =>
      (!selected || post.type === selected) &&
      [post.name, post.handle, post[lang]].some((text) =>
        text.toLowerCase().includes(query),
      ),
  );
  const list = document.querySelector(".panel ul");
  list.replaceChildren();
  for (const post of results) {
    const row = document.createElement("li");
    for (const [tag, text] of [
      ["b", post.name],
      ["span", " " + post.handle],
      ["span", filters[post.type].textContent],
      ["p", post[lang]],
    ]) {
      const element = document.createElement(tag);
      element.textContent = text;
      row.append(element);
    }
    list.append(row);
  }
  document.querySelector(".empty").hidden = results.length > 0;
}

function translate() {
  const zh = lang === "zh";
  document.documentElement.lang = zh ? "zh-CN" : "en";
  updateMotion();
  for (const element of copy) element.textContent = element.dataset[lang];
  showSample(zh ? 0 : 1);
  input.placeholder = zh
    ? "搜索关键词或 @用户名"
    : "Search by keyword or @handle";
  input.setAttribute(
    "aria-label",
    zh ? "搜索示例帖子" : "Search example posts",
  );
  search();
}

filters.forEach((button, index) =>
  button.addEventListener("click", () => {
    selected = index;
    filters.forEach((item) =>
      item.setAttribute("aria-pressed", item === button),
    );
    search();
  }),
);
input.addEventListener("input", search);
document.getElementById("langToggle").addEventListener("click", () => {
  lang = lang === "en" ? "zh" : "en";
  translate();
  try {
    localStorage.setItem("xhLandingLang", lang);
  } catch {}
});
if (window.XH_STORE_URL) {
  for (const link of document.querySelectorAll(".install"))
    link.href = window.XH_STORE_URL;
}
translate();
