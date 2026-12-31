// ─── /api/voice — la voix naturelle (ElevenLabs), côté serveur ─────────────
//
// Même raison d'être que api/coach.ts : la clé ne doit JAMAIS partir dans le
// navigateur. Elle se règle dans Vercel (`ELEVENLABS_API_KEY`, sans préfixe
// VITE_), par l'adulte responsable du compte. `ELEVENLABS_VOICE_ID` permet de
// changer de voix sans toucher au code.
//
// Tant que la clé n'est pas là, la fonction répond 503 et l'appli garde la voix
// du téléphone.

interface ApiRequest {
  method?: string;
  body?: unknown;
  headers: Record<string, string | string[] | undefined>;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
  send: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

const env = (key: string): string | undefined =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[key];

/** Voix fournie d'office par ElevenLabs. */
const DEFAULT_VOICE = 'JBFqnCBsd6RMkjVDRZzb';
/** Modèle rapide et multilingue : une annonce en retard ne sert à rien. */
const MODEL = 'eleven_flash_v2_5';
/** Une annonce de séance est courte. La limite protège le quota du compte. */
const MAX_CHARS = 250;

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'POST uniquement' });
    return;
  }

  // Frein contre un autre site qui viendrait dépenser le quota depuis un
  // navigateur. Ce n'est pas une authentification : un script peut mentir.
  const { origin, host } = req.headers;
  if (typeof origin === 'string' && typeof host === 'string' && !origin.endsWith(`//${host}`)) {
    res.status(403).json({ error: 'origine refusée' });
    return;
  }

  const key = env('ELEVENLABS_API_KEY');
  if (!key) {
    res.status(503).json({ error: 'voix naturelle non configurée' });
    return;
  }

  const raw = (req.body as { text?: unknown } | undefined)?.text;
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text || text.length > MAX_CHARS) {
    res.status(400).json({ error: 'texte vide ou trop long' });
    return;
  }

  try {
    const voice = encodeURIComponent(env('ELEVENLABS_VOICE_ID') || DEFAULT_VOICE);
    const upstream = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_64`,
      {
        method: 'POST',
        headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, model_id: MODEL, language_code: 'fr' }),
      },
    );
    if (!upstream.ok) {
      res.status(502).json({ error: `ElevenLabs a répondu ${upstream.status}` });
      return;
    }
    const audio = await upstream.arrayBuffer();
    res.setHeader('Content-Type', 'audio/mpeg');
    // `Buffer` existe côté Node, mais ses types ne sont pas installés ici.
    const { Buffer } = globalThis as unknown as { Buffer: { from: (a: ArrayBuffer) => unknown } };
    res.status(200).send(Buffer.from(audio));
  } catch {
    res.status(502).json({ error: 'ElevenLabs injoignable' });
  }
}
