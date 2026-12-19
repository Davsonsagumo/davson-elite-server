
const SESSION_HOURS = 12;
const PBKDF2_ITERATIONS = 150000;

function json(data, status = 200, extra = {}) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", ...extra }
  });
}

function randomToken() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

async function sha256(value) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return base64url(new Uint8Array(hash));
}

async function passwordHash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256"
  }, key, 256);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${base64url(salt)}$${base64url(new Uint8Array(bits))}`;
}

async function verifyPassword(password, stored) {
  try {
    const [algorithm, iterations, saltText, hashText] = stored.split("$");
    if (algorithm !== "pbkdf2") return false;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({
      name: "PBKDF2", salt: fromBase64url(saltText),
      iterations: Number(iterations), hash: "SHA-256"
    }, key, 256);
    return base64url(new Uint8Array(bits)) === hashText;
  } catch {
    return false;
  }
}

function getCookie(request, name) {
  const cookie = request.headers.get("Cookie") || "";
  const item = cookie.split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return item ? item.substring(name.length + 1) : null;
}

function isSameOrigin(request, url) {
  const origin = request.headers.get("Origin");
  return !origin || origin === url.origin;
}

async function authenticate(request, env) {
  const token = getCookie(request, "davson_admin_session");
  if (!token || !env.DB) return null;
  const tokenHash = await sha256(token);
  return await env.DB.prepare(`
    SELECT admin_id FROM admin_sessions
    WHERE token_hash = ? AND expires_at > ? LIMIT 1
  `).bind(tokenHash, new Date().toISOString()).first();
}

function tanzaniaDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Dar_es_Salaam",
    year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date());
}

async function generateDailyArticle(env) {
  if (!env.DB || !env.AI) throw new Error("D1 au AI haijaunganishwa.");

  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS ai_article_runs (
      run_date TEXT PRIMARY KEY,
      article_id INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `).run();

  const today = tanzaniaDate();
  const previous = await env.DB.prepare(
    "SELECT run_date FROM ai_article_runs WHERE run_date = ? LIMIT 1"
  ).bind(today).first();

  if (previous) return;

  const topics = [
    "Vidokezo vya VPN na matumizi salama ya intaneti",
    "eSIM: matumizi, faida na mambo ya kuzingatia",
    "Teknolojia ya simu za Android na usalama",
    "Mitandao ya 4G na 5G",
    "APN na matatizo ya data ya simu",
    "Usalama wa WhatsApp na akaunti za mtandaoni",
    "VPS na cloud computing",
    "Akili bandia (AI) katika maisha ya kila siku",
    "Namna ya kupunguza matumizi ya data",
    "Kutatua matatizo ya muunganisho wa intaneti"
  ];

  const dayNumber = Math.floor(Date.now() / 86400000);
  const topic = topics[dayNumber % topics.length];

  const prompt = `Andika makala mpya kwa tovuti ya DAVSON ELITE SERVER.
Mada: ${topic}
Lugha: Kiswahili rahisi na fasaha.
Iwe na kichwa, muhtasari na maudhui yenye utangulizi, vichwa vidogo na hitimisho.
Usibuni habari, bei au madai yasiyothibitishwa.
Usitumie HTML wala code fences.
Jibu JSON halali pekee yenye keys title, summary, content.
Makala iwe na manufaa na takribani maneno 450 hadi 700.`;

  const result = await env.AI.run("@cf/meta/llama-3.1-8b-instruct-fast", {
    messages: [
      { role: "system", content: "Wewe ni mwandishi wa teknolojia wa DAVSON ELITE SERVER. Rudisha JSON halali pekee." },
      { role: "user", content: prompt }
    ]
  });

  let raw = String(result.response || "").trim();
  raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const first = raw.indexOf("{");
  const last = raw.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("Jibu la AI halisomeki.");

  const article = JSON.parse(raw.slice(first, last + 1));
  const title = String(article.title || "").trim().slice(0, 250);
  const summary = String(article.summary || "").trim().slice(0, 1000);
  const content = String(article.content || "").trim();
  if (!title || !content) throw new Error("Makala haijakamilika.");

  const inserted = await env.DB.prepare(`
    INSERT INTO articles
    (title, slug, summary, content, language, status, reviewed)
    VALUES (?, ?, ?, ?, 'sw', 'draft', 0)
  `).bind(title, crypto.randomUUID(), summary, content).run();

  await env.DB.prepare(`
    INSERT INTO ai_article_runs (run_date, article_id) VALUES (?, ?)
  `).bind(today, inserted.meta?.last_row_id || null).run();

  console.log("Makala ya AI imehifadhiwa kama draft:", today);
}

const adminHTML = `<!DOCTYPE html>
<html lang="sw">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DAVSON ELITE ADMIN</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#071b20;color:#fff;font-family:Arial,sans-serif}
header{background:#092a30;padding:20px;border-bottom:2px solid #d6a52b}
h1{color:#f2c14e;margin:0;font-size:23px}
main{max-width:900px;margin:25px auto;padding:15px}
.panel{background:#10343a;padding:20px;border-radius:13px;margin-bottom:20px}
h2{color:#f2c14e}
input,textarea,select{width:100%;padding:13px;margin:8px 0 15px;border:1px solid #527078;border-radius:7px;background:#071b20;color:white;font-size:16px}
textarea{min-height:180px;resize:vertical}
button{background:#d6a52b;color:#071b20;border:0;border-radius:7px;padding:13px 20px;font-weight:bold;font-size:15px;cursor:pointer;margin:4px}
button.secondary{background:#31545b;color:white}
button.danger{background:#9e3434;color:white}
small,.muted{color:#b8c8c8}
.article{border-bottom:1px solid #527078;padding:13px 0}
.hidden{display:none}
</style>
</head>
<body>
<header>
<h1>👑 DAVSON ELITE ADMIN</h1>
<small>ONE TEAM, ONE GOAL</small>
</header>
<main>
<section id="login" class="panel">
<h2>Admin Login</h2>
<form id="loginForm">
<label>Username</label>
<input id="username" autocomplete="username" required>
<label>Password</label>
<input id="password" type="password" autocomplete="current-password" required>
<button type="submit">LOGIN</button>
</form>
<div id="loginMessage"></div>
</section>

<section id="dashboard" class="hidden">
<div class="panel">
<h2>Dashboard</h2>
<p>Karibu kwenye DAVSON ELITE SERVER.</p>
<button class="secondary" onclick="loadArticles()">Refresh Articles</button>
<button class="danger" onclick="logout()">Logout</button>
</div>

<div class="panel">
<h2>Andika Makala Mpya</h2>
<form id="articleForm">
<label>Kichwa cha habari</label>
<input id="title" maxlength="250" required>
<label>Lugha</label>
<select id="language">
<option value="sw">Kiswahili</option>
<option value="en">English</option>
</select>
<label>Maudhui ya makala</label>
<textarea id="content" maxlength="30000" required></textarea>
<button type="submit">HIFADHI KAMA DRAFT</button>
</form>
<div id="articleMessage"></div>
</div>

<div class="panel">
<h2>Makala Zilizohifadhiwa</h2>
<div id="articles">Inapakia...</div>
</div>
</section>
</main>

<script>
const $ = id => document.getElementById(id);

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    credentials: "same-origin"
  });

  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Hitilafu imetokea.");
  return data;
}

function showDashboard(visible) {
  $("login").classList.toggle("hidden", visible);
  $("dashboard").classList.toggle("hidden", !visible);
}

async function checkLogin() {
  try {
    const result = await api("/api/admin/me");
    showDashboard(result.authenticated);
    if (result.authenticated) loadArticles();
  } catch {
    showDashboard(false);
  }
}

$("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  $("loginMessage").textContent = "Inaingia...";

  try {
    await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({
        username: $("username").value,
        password: $("password").value
      })
    });

    $("password").value = "";
    $("loginMessage").textContent = "";
    showDashboard(true);
    loadArticles();
  } catch (error) {
    $("loginMessage").textContent = error.message;
  }
});

$("articleForm").addEventListener("submit", async event => {
  event.preventDefault();
  $("articleMessage").textContent = "Inahifadhi...";

  try {
    await api("/api/articles", {
      method: "POST",
      body: JSON.stringify({
        title: $("title").value,
        content: $("content").value,
        language: $("language").value
      })
    });

    $("articleForm").reset();
    $("articleMessage").textContent = "Makala imehifadhiwa kama draft!";
    loadArticles();
  } catch (error) {
    $("articleMessage").textContent = error.message;
  }
});

async function loadArticles() {
  $("articles").textContent = "Inapakia...";
  try {
    const result = await api("/api/articles");
    $("articles").replaceChildren();

    if (!result.articles.length) {
      $("articles").textContent = "Hakuna makala bado.";
      return;
    }

    result.articles.forEach(article => {
      const item = document.createElement("div");
      item.className = "article";

      const title = document.createElement("strong");
      title.textContent = article.title;

      const info = document.createElement("p");
      info.className = "muted";
      info.textContent = "Lugha: " + article.language +
        " | Hali: " + article.status +
        " | ID: " + article.id;

      item.append(title, info);
      $("articles").append(item);
    });
  } catch (error) {
    $("articles").textContent = error.message;
  }
}

async function logout() {
  try {
    await api("/api/admin/logout", {method:"POST", body:"{}"});
  } finally {
    showDashboard(false);
  }
}

checkLogin();
</script>
</body>
</html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/api/health") {
      return json({
        status: "online",
        name: "DAVSON ELITE AI",
        database: Boolean(env.DB),
        ai: Boolean(env.AI),
        version: "3.1"
      });
    }

    if (path === "/admin" || path === "/admin/") {
      return new Response(adminHTML, {
        headers: {
          "Content-Type": "text/html; charset=UTF-8",
          "Cache-Control": "no-store"
        }
      });
    }

    if (path.startsWith("/api/admin/") || path === "/api/articles") {
      if (!env.DB) return json({error:"Database haijaunganishwa."},503);
    }

    if (path === "/api/admin/login" && request.method === "POST") {
      if (!isSameOrigin(request, url)) {
        return json({error:"Origin haijaruhusiwa."},403);
      }

      try {
        const body = await request.json();
        const username = String(body.username || "");
        const password = String(body.password || "");

        if (!env.ADMIN_USERNAME || !env.ADMIN_PASSWORD) {
          return json({error:"Admin secrets hazijawekwa."},503);
        }

        if (username !== env.ADMIN_USERNAME || password !== env.ADMIN_PASSWORD) {
          return json({error:"Username au password si sahihi."},401);
        }

        let admin = await env.DB.prepare(`
          SELECT id, username, password_hash
          FROM admin_users WHERE username = ? LIMIT 1
        `).bind(username).first();

        if (!admin) {
          const storedHash = await passwordHash(password);
          await env.DB.prepare(`
            INSERT INTO admin_users (username, password_hash)
            VALUES (?, ?)
          `).bind(username, storedHash).run();

          admin = await env.DB.prepare(`
            SELECT id, username, password_hash
            FROM admin_users WHERE username = ? LIMIT 1
          `).bind(username).first();
        }

        if (!admin || !(await verifyPassword(password, admin.password_hash))) {
          return json({error:"Admin credentials hazilingani na akaunti iliyopo."},401);
        }

        const token = randomToken();
        const tokenHash = await sha256(token);
        const expires = new Date(Date.now() + SESSION_HOURS * 3600000).toISOString();

        await env.DB.prepare(`
          DELETE FROM admin_sessions WHERE expires_at <= ?
        `).bind(new Date().toISOString()).run();

        await env.DB.prepare(`
          INSERT INTO admin_sessions (admin_id, token_hash, expires_at)
          VALUES (?, ?, ?)
        `).bind(admin.id, tokenHash, expires).run();

        return json({success:true},200,{
          "Set-Cookie":
            "davson_admin_session=" + token +
            "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200"
        });
      } catch (error) {
        console.error("ADMIN_LOGIN_EXCEPTION:", error);
        return json({error:"Login imeshindikana. Hakiki database na secrets."},500);
      }
    }

    if (path === "/api/admin/me" && request.method === "GET") {
      const session = await authenticate(request, env);
      return json({authenticated:Boolean(session)});
    }

    if (path === "/api/admin/logout" && request.method === "POST") {
      if (!isSameOrigin(request, url)) {
        return json({error:"Origin haijaruhusiwa."},403);
      }

      const token = getCookie(request, "davson_admin_session");
      if (token) {
        await env.DB.prepare(`
          DELETE FROM admin_sessions WHERE token_hash = ?
        `).bind(await sha256(token)).run();
      }

      return json({success:true},200,{
        "Set-Cookie":
          "davson_admin_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0"
      });
    }

    if (path === "/api/articles") {
      const session = await authenticate(request, env);
      if (!session) return json({error:"Tafadhali ingia kama admin."},401);

      if (request.method === "GET") {
        try {
          const result = await env.DB.prepare(`
            SELECT id, title, slug, language, status, reviewed, created_at
            FROM articles ORDER BY id DESC LIMIT 50
          `).all();

          return json({success:true, articles:result.results});
        } catch (error) {
          console.error("ARTICLES_READ_EXCEPTION:", error);
          return json({error:"Imeshindikana kusoma makala."},500);
        }
      }

      if (request.method === "POST") {
        if (!isSameOrigin(request, url)) {
          return json({error:"Origin haijaruhusiwa."},403);
        }

        try {
          const body = await request.json();
          const title = String(body.title || "").trim();
          const content = String(body.content || "").trim();
          const language = body.language === "en" ? "en" : "sw";

          if (!title || !content) {
            return json({error:"Title na content vinahitajika."},400);
          }

          if (title.length > 250 || content.length > 30000) {
            return json({error:"Makala ni ndefu sana."},400);
          }

          const slug = crypto.randomUUID();

          const result = await env.DB.prepare(`
            INSERT INTO articles
            (title, slug, content, language, status, reviewed)
            VALUES (?, ?, ?, ?, 'draft', 0)
          `).bind(title, slug, content, language).run();

          return json({
            success:true,
            message:"Makala imehifadhiwa kama draft.",
            id:result.meta.last_row_id
          });
        } catch (error) {
          console.error("ARTICLES_SAVE_EXCEPTION:", error);
          return json({error:"Imeshindikana kuhifadhi makala."},500);
        }
      }

      return json({error:"Method haijaruhusiwa."},405);
    }

    if (path === "/api/chat" && request.method === "POST") {
      try {
        const body = await request.json();
        const message = String(body.message || "").trim();

        if (!message || message.length > 2000) {
          return json({error:"Tuma ujumbe usiozidi herufi 2000."},400);
        }

        if (!env.AI) return json({error:"AI haijaunganishwa."},503);

        const result = await env.AI.run(
          "@cf/meta/llama-3.1-8b-instruct-fast",
          {
            messages: [
              {
                role:"system",
                content:"You are DAVSON ELITE AI, the official assistant of DAVSON ELITE SERVER. Answer in Kiswahili or English according to the user's language. Help with technology, VPN, VPS, eSIM, news and general knowledge. Be accurate, polite and concise. Never invent news or prices."
              },
              {role:"user",content:message}
            ]
          }
        );

        return json({
          success:true,
          reply:result.response || "Samahani, jaribu tena."
        });
      } catch (error) {
        console.error("CHAT_EXCEPTION:", error);
        return json({error:"Huduma ya AI haipatikani kwa sasa."},500);
      }
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(
      generateDailyArticle(env).catch(error => {
        console.error("DAILY_AI_ARTICLE_FAILED:", error);
      })
    );
  }
};
