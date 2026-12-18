
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return Response.json({
        status: "online",
        name: "DAVSON ELITE AI",
        version: "1.0"
      });
    }

    if (url.pathname === "/api/chat" && request.method === "POST") {
      try {
        const body = await request.json();
        const message = String(body.message || "").trim();

        if (!message || message.length > 2000) {
          return Response.json(
            { error: "Tuma ujumbe wenye herufi zisizozidi 2000." },
            { status: 400 }
          );
        }

        if (!env.AI) {
          return Response.json(
            { error: "AI haijaunganishwa bado." },
            { status: 503 }
          );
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

        return Response.json({
          success: true,
          reply: result.response || "Samahani, jaribu tena."
        });
      } catch (error) {
        return Response.json(
          { error: "Huduma ya AI haipatikani kwa sasa." },
          { status: 500 }
        );
      }
    }

    return env.ASSETS.fetch(request);
  }
};
