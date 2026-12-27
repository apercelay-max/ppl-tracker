import { createClient } from '@supabase/supabase-js';

// Les identifiants Supabase (URL + clé publique "anon") ne sont jamais
// écrits en dur ici : ils viennent des variables d'environnement Vercel
// (Project Settings → Environment Variables), configurées directement par
// l'adulte responsable du compte Supabase — jamais transmises via le
// chat. Tant qu'elles ne sont pas définies, l'appli fonctionne normalement
// mais sans la partie "Compte" (voir isSupabaseConfigured, utilisé dans
// SettingsScreen.tsx pour afficher un message honnête à la place).
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl as string, supabaseAnonKey as string)
  : null;

// Date de la dernière déconnexion demandée dans l'appli, pour la distinguer d'une
// session qui tombe toute seule. Dans localStorage : les autres onglets la voient.
const SIGN_OUT_KEY = 'ppl-tracker-signout-at';

if (supabase) {
  const signOut = supabase.auth.signOut.bind(supabase.auth);
  supabase.auth.signOut = (options) => {
    try { localStorage.setItem(SIGN_OUT_KEY, String(Date.now())); } catch { /* stockage indisponible */ }
    return signOut(options);
  };
}

export const signedOutOnPurpose = (): boolean => {
  try { return Date.now() - Number(localStorage.getItem(SIGN_OUT_KEY)) < 60_000; } catch { return false; }
};
