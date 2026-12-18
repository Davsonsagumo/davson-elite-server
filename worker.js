
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: cors });
    }

    const json = (data, status = 200) =>
      Response.json(data, { status, headers: cors });

    if (url.pathname === "/api/health") {
      return json({
        status: "online",
        name: "DAVSON ELITE AI",
        database: Boolean(env.DB),
        version: "2.0"
      });
    }

    // Save an article as draft
    if (url.pathname === "/api/articles" && request.method === "POST") {
      try {
        const body = await request.json();

        const title = String(body.title || "").trim();
        const content = String(body.content || "").trim();
        const language = body.language === "en" ? "en" : "sw";

        if (!title || !content) {
          return json({ error: "Title na content vinahitajika." }, 400);
        }

        if (title.length > 250 || content.length > 30000) {
          return json({ error: "Makala ni ndefu sana." }, 400);
        }

        const slug = crypto.randomUUID();

        const result = await env.DB.prepare(`
          INSERT INTO articles
          (title, slug, content, language, status, reviewed)
          VALUES (?, ?, ?, ?, 'draft', 0)
        `).bind(title, slug, content, language).run();

        return json({
          success: true,
          message: "Makala imehifadhiwa kama draft.",
          id: result.meta.last_row_id
        });
      } catch (error) {
        return json({ error: "Imeshindikana kuhifadhi makala." }, 500);
      }
    }

    // List saved articles
    if (url.pathname === "/api/articles" && request.method === "GET") {
      try {
        const result = await env.DB.prepare(`
          SELECT id, title, slug, language, status, reviewed, created_at
          FROM articles
          ORDER BY id DESC
          LIMIT 50
        `).all();

        return json({ success: true, articles: result.results });
      } catch (error) {
        return json({ error: "Imeshindikana kusoma makala." }, 500);
      }
    }

    // AI chat
    if (url.pathname === "/api/chat" && request.method === "POST") {
      try {
        const body = await request.json();
        const message = String(body.message || "").trim();

        if (!message || message.length > 2000) {
          return json({ error: "Tuma ujumbe usiozidi herufi 2000." }, 400);
        }

        if (!env.AI) {
          return json({ error: "AI haijaunganishwa." }, 503);
        }

        const result = await env.AI.run(
          "@cf/meta/llama-3.1-8b-instruct-fast",
          {
            messages: [
              {
                role: "system",
                content: "You are DAVSON ELITE AI, the official assistant of DAVSON ELITE SERVER. Answer in Kiswahili or English according to the user's language. Help with technology, VPN, VPS, eSIM, news and general knowledge. Be accurate, polite and concise. Never invent news or prices."
              },
              {
                role: "user",
                content: message
              }
            ]
          }
        );

        return json({
          success: true,
          reply: result.response || "Samahani, jaribu tena."
        });
      } catch (error) {
        return json({
          error: "Huduma ya AI haipatikani kwa sasa."
        }, 500);
      }
    }

    return env.ASSETS.fetch(request);
  }
};
