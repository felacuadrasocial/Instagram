import { GoogleGenAI } from "@google/genai";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Método no permitido" });
  }

  try {
    const { username } = req.body || {};
    const cleanUsername = String(username || "")
      .trim()
      .replace(/^@+/, "")
      .replace(/https?:\/\/(www\.)?instagram\.com\//i, "")
      .replace(/\/.*$/, "")
      .trim();

    if (!cleanUsername) {
      return res.status(400).json({ error: "Ingresá un usuario de Instagram válido." });
    }

    const APIFY_TOKEN = process.env.APIFY_TOKEN;
    const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

    if (!APIFY_TOKEN || !GEMINI_API_KEY) {
      return res.status(500).json({
        error: "Faltan configurar las variables APIFY_TOKEN o GEMINI_API_KEY en Vercel."
      });
    }

    // 1. Extraer perfil público y últimos posts con Apify (síncrono)
    const apifyUrl = `https://api.apify.com/v2/acts/apify~instagram-profile-scraper/run-sync-get-dataset-items?token=${APIFY_TOKEN}&timeout=55`;

    const apifyResponse = await fetch(apifyUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        usernames: [cleanUsername],
        resultsLimit: 1
      })
    });

    if (!apifyResponse.ok) {
      throw new Error("No se pudo conectar con el lector de perfiles en este momento.");
    }

    const items = await apifyResponse.json();
    const profile = items && items[0];

    if (!profile || profile.error || (!profile.username && !profile.fullName)) {
      return res.status(404).json({
        error: `No pudimos leer @${cleanUsername}. Verificá que esté bien escrito y que la cuenta sea pública.`
      });
    }

    if (profile.private) {
      return res.status(400).json({
        error: `La cuenta @${cleanUsername} es privada. Pasala a pública un momento para poder analizarla.`
      });
    }

    // Preparar resumen limpio del perfil y últimos 6 posts
    const latestPosts = Array.isArray(profile.latestPosts)
      ? profile.latestPosts.slice(0, 6).map((p, idx) => ({
          numero: idx + 1,
          tipo: p.type || "Post",
          caption: (p.caption || "").slice(0, 500),
          likes: p.likesCount || 0,
          comentarios: p.commentsCount || 0
        }))
      : [];

    const profileSummary = {
      usuario: profile.username || cleanUsername,
      nombre: profile.fullName || "",
      bio: profile.biography || "(Sin biografía)",
      enlaceExterno: profile.externalUrl || "(Sin enlace)",
      categoria: profile.businessCategoryName || "",
      seguidores: profile.followersCount || 0,
      postsTotales: profile.postsCount || 0,
      ultimosPosts: latestPosts
    };

    // 2. Analizar con Gemini bajo la mirada y voz de Fe Lacuadra
    const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

    const prompt = `
Sos Fe Lacuadra, Lic. en Comunicación Social, directora creativa y consultora de marca (founder de FeLa & Co. y creadora de "La Firma The Method").

Tu filosofía de marca:
- No creamos solo contenido suelto para "cumplir con el algoritmo": construimos una CASA CREATIVA (un mundo propio al que la gente quiere pertenecer, como su serie favorita, con atmósfera, estética, palabras propias y criterio).
- Las ventas en orgánico de servicios high ticket nacen de articular 3 pilares: INFLUENCIA (criterio, postura, confianza real sin depender de audiencias masivas), FIRMA (identidad propia e inconfundible para que te elijan por tu sello y no por precio) y SERVICIOS HIGH TICKET (propuestas de alto valor con camino de compra limpio y margen para vivir con agenda libre).
- Tu tono es terrenal, elegante, directo, femenino, sin sermones ni pose de profesora. Evitás clichés vacíos como "arquitectura de marca", "ruido digital", "alta gama" o "aura". Hablás desde el deseo de tener un negocio rentable, calmado y con libertad de agenda.

Analizá este perfil real de Instagram:
${JSON.stringify(profileSummary, null, 2)}

Devolvé ÚNICAMENTE un JSON válido (sin markdown ni texto extra afuera del JSON) con esta estructura exacta:
{
  "nombreMostrado": "Nombre o @usuario",
  "resumenPerfil": "1 oración corta y aguda describiendo qué proyecta hoy su perfil al entrar.",
  "diagnostico": {
    "loQueYaFunciona": "2 a 3 oraciones concretas sobre qué tiene valor hoy en su bio, mirada o posts.",
    "loQueFrenaVentas": "3 a 4 oraciones directas y terrenales sobre qué está frenando sus ventas high ticket en orgánico hoy (ej. bio genérica, falta de postura/firma, posts que explican de más sin invitar a un mundo, ausencia de camino claro de compra).",
    "movimientoInmediato": "1 acción puntual y concreta que puede aplicar HOY mismo en 15 minutos en su bio o su próximo post."
  },
  "guionReel": {
    "titulo": "Título atractivo de la idea de Reel de prueba (7 a 12 segundos)",
    "escena": "Indicaciones simples de qué grabar en pantalla (lifestyle, movimiento natural, sin actuación).",
    "textoEnPantalla": [
      "0-3 seg: Gancho que frena el scroll",
      "3-8 seg: Giro de perspectiva con firma y deseo",
      "8-12 seg: Cierre con invitación clara"
    ],
    "caption": "Caption listo para copiar y pegar con llamada a la acción."
  },
  "guionCarrusel": {
    "titulo": "Título de la idea de Carrusel",
    "slides": [
      "Slide 1 (Portada): ...",
      "Slide 2: ...",
      "Slide 3: ...",
      "Slide 4: ...",
      "Slide 5: ...",
      "Slide 6 (Cierre / CTA): ..."
    ],
    "caption": "Caption listo para copiar y pegar."
  }
}
`;

    const geminiResponse = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        temperature: 0.75
      }
    });

    const rawText = geminiResponse.text || "{}";
    const parsed = JSON.parse(rawText);

    return res.status(200).json({
      profile: {
        username: profileSummary.usuario,
        fullName: profileSummary.nombre,
        followers: profileSummary.seguidores,
        bio: profileSummary.bio
      },
      analysis: parsed
    });
  } catch (err) {
    console.error("Error en /api/analizar:", err);
    return res.status(500).json({
      error: err.message || "Ocurrió un error al analizar el perfil. Probá de nuevo en unos segundos."
    });
  }
}
