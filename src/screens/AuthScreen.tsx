import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useScreenClass } from '../hooks/useScreenClass';

interface AuthScreenProps {
  onBack: () => void;
  // Ouvert depuis le lien « mot de passe oublié » : on arrive directement sur
  // le choix du nouveau mot de passe (voir App.tsx).
  initialMode?: Mode;
}

type Mode = 'login' | 'signup' | 'forgot' | 'reset';

/** Supabase répond en anglais : on traduit d'après le code de l'erreur. */
const authErrorFr = (error: { code?: string; status?: number; name?: string }): string => {
  switch (error.code) {
    case 'invalid_credentials': return 'Email ou mot de passe incorrect.';
    case 'email_not_confirmed': return "Confirme d'abord ton adresse avec le lien reçu par email.";
    case 'user_already_exists':
    case 'email_exists': return 'Un compte existe déjà avec cet email.';
    case 'weak_password': return 'Mot de passe trop faible : choisis-en un plus long ou moins courant.';
    case 'same_password': return "Choisis un mot de passe différent de l'ancien.";
    case 'email_address_invalid':
    case 'validation_failed': return "Cette adresse email n'est pas valide.";
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit': return "Trop d'essais, attends quelques minutes.";
    case 'signup_disabled': return 'La création de compte est fermée pour le moment.';
    case 'session_not_found':
    case 'session_expired':
    case 'otp_expired': return "Ce lien n'est plus valable, redemande-en un.";
  }
  if (error.name === 'AuthSessionMissingError') return "Ce lien n'est plus valable, redemande-en un.";
  if (error.name === 'AuthRetryableFetchError') return 'Pas de connexion. Vérifie ton réseau et réessaie.';
  if (error.status === 429) return "Trop d'essais, attends quelques minutes.";
  return "Ça n'a pas marché. Réessaie dans un instant.";
};

export const AuthScreen: React.FC<AuthScreenProps> = ({ onBack, initialMode }) => {
const screenClass = useScreenClass();
  const [mode, setMode] = useState<Mode>(initialMode ?? 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  // Adresse à qui renvoyer l'email de confirmation (`null` : pas de bouton).
  const [resendTo, setResendTo] = useState<string | null>(null);
  // Nouveau mot de passe enregistré : il ne reste qu'à continuer.
  const [resetDone, setResetDone] = useState(false);

  const switchMode = (next: Mode) => {
    setMode(next);
    setErrorMsg(null);
    setInfoMsg(null);
    setResendTo(null);
  };

  const handleResend = async () => {
    if (!supabase || !resendTo) return;
    setLoading(true);
    setErrorMsg(null);
    setInfoMsg(null);
    const { error } = await supabase.auth.resend({ type: 'signup', email: resendTo });
    setLoading(false);
    if (error) setErrorMsg(authErrorFr(error));
    else setInfoMsg('Email de confirmation renvoyé. Regarde aussi dans tes spams.');
  };

  // Supabase redirige vers cette page avec un lien de récupération après
  // clic sur l'email de "mot de passe oublié" ; il émet alors un événement
  // PASSWORD_RECOVERY (session valide mais mot de passe pas encore changé).
  useEffect(() => {
    if (!supabase) return;
    const { data: subscription } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setErrorMsg(null);
        setInfoMsg(null);
        setResetDone(false);
        setMode('reset');
      }
    });
    return () => subscription.subscription.unsubscribe();
  }, []);

  const handleSubmit = async () => {
    if (!supabase) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setResendTo(null);

    if (mode === 'forgot') {
      if (!email) { setErrorMsg('Email requis.'); return; }
      setLoading(true);
      try {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin,
        });
        if (error) { setErrorMsg(authErrorFr(error)); return; }
        setInfoMsg('Email envoyé (si ce compte existe). Vérifie ta boîte de réception et clique sur le lien pour choisir un nouveau mot de passe.');
      } catch (e) {
        setErrorMsg("Une erreur inattendue s'est produite. Réessaie.");
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === 'reset') {
      if (password.length < 6) {
        setErrorMsg('Le mot de passe doit faire au moins 6 caractères.');
        return;
      }
      setLoading(true);
      try {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) { setErrorMsg(authErrorFr(error)); return; }
        setResetDone(true);
      } catch (e) {
        setErrorMsg("Une erreur inattendue s'est produite. Réessaie.");
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!email || !password) {
      setErrorMsg('Email et mot de passe requis.');
      return;
    }
    if (password.length < 6) {
      setErrorMsg('Le mot de passe doit faire au moins 6 caractères.');
      return;
    }
    setLoading(true);
    try {
      if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email, password });
        if (error) { setErrorMsg(authErrorFr(error)); return; }
        if (data.session) {
          // Confirmation email désactivée sur ce projet Supabase → connecté
          // tout de suite. useAuth() détecte le changement ; rien d'autre ne
          // nous fait quitter cet écran, donc on revient aux Réglages.
          onBack();
        } else if (data.user?.identities?.length === 0) {
          // Adresse déjà inscrite : Supabase ne le dit pas et n'envoie aucun email.
          setMode('login');
          setResendTo(email);
          setInfoMsg('Cet email a peut-être déjà un compte : connecte-toi, ou utilise « Mot de passe oublié ».');
        } else {
          setResendTo(email);
          setInfoMsg("Compte créé. Vérifie tes emails pour confirmer ton adresse avant de pouvoir te connecter.");
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
          if (error.code === 'email_not_confirmed') setResendTo(email);
          setErrorMsg(authErrorFr(error));
          return;
        }
        onBack(); // connecté : sans ça l'écran restait figé, sans aucun retour
      }
    } catch (e) {
      setErrorMsg("Une erreur inattendue s'est produite. Réessaie.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={screenClass} style={container}>
      <div style={scroll}>
        <div style={headerRow}>
          <button onClick={onBack} className="glass-icon" style={backBtn} aria-label="Retour">←</button>
          <div>
            <h1 style={title}>Compte</h1>
            <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>
              Pour synchroniser tes données entre appareils
            </p>
          </div>
        </div>

        {(mode === 'login' || mode === 'signup') && (
          <div style={segmentRow}>
            <button
              type="button"
              onClick={() => switchMode('login')}
              aria-pressed={mode === 'login'}
              style={{
                ...segmentBtn,
                background: mode === 'login' ? 'var(--brand-1)' : 'var(--bg-elevated)',
                color: mode === 'login' ? '#fff' : 'var(--text-muted)',
              }}
            >
              Se connecter
            </button>
            <button
              type="button"
              onClick={() => switchMode('signup')}
              aria-pressed={mode === 'signup'}
              style={{
                ...segmentBtn,
                background: mode === 'signup' ? 'var(--brand-1)' : 'var(--bg-elevated)',
                color: mode === 'signup' ? '#fff' : 'var(--text-muted)',
              }}
            >
              Créer un compte
            </button>
          </div>
        )}

        {/* Un formulaire : « Entrée » ou « OK » du clavier valide, et le trousseau reconnaît les champs. */}
        {resetDone ? (
          <div style={card}>
            <p role="status" style={{ ...infoText, marginTop: 0 }}>Mot de passe mis à jour, tu es connecté.</p>
            <button type="button" onClick={onBack} style={submitBtn}>Continuer</button>
          </div>
        ) : (
        <form style={card} noValidate onSubmit={(e) => { e.preventDefault(); if (!loading) void handleSubmit(); }}>
          {mode !== 'reset' && (
            <>
              <label htmlFor="auth-email" style={fieldLabel}>Email</label>
              <input
                id="auth-email"
                type="email"
                name="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="toi@exemple.com"
                style={inputStyle}
                autoCapitalize="none"
                autoCorrect="off"
              />
            </>
          )}

          {mode !== 'forgot' && (
            <>
              <label htmlFor="auth-password" style={{ ...fieldLabel, marginTop: 14 }}>
                {mode === 'reset' ? 'Nouveau mot de passe' : 'Mot de passe'}
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  name="password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Au moins 6 caractères"
                  style={{ ...inputStyle, flex: 1, minWidth: 0 }}
                  autoCapitalize="none"
                  autoCorrect="off"
                />
                <button type="button" onClick={() => setShowPassword(!showPassword)} style={showBtn} aria-pressed={showPassword}>
                  {showPassword ? 'Masquer' : 'Afficher'}
                </button>
              </div>
            </>
          )}

          {mode === 'login' && (
            <button type="button" onClick={() => switchMode('forgot')} style={forgotLink}>
              Mot de passe oublié ?
            </button>
          )}

          {errorMsg && <p role="alert" style={errorText}>{errorMsg}</p>}
          {infoMsg && <p role="status" style={infoText}>{infoMsg}</p>}
          {resendTo && (
            <button type="button" onClick={handleResend} disabled={loading} style={backLink}>
              Renvoyer l'email de confirmation
            </button>
          )}

          <button
            type="submit"
            disabled={loading}
            style={{ ...submitBtn, opacity: loading ? 0.6 : 1 }}
          >
            {loading ? '...' : mode === 'signup' ? 'Créer mon compte'
              : mode === 'forgot' ? 'Envoyer le lien'
              : mode === 'reset' ? 'Mettre à jour le mot de passe'
              : 'Se connecter'}
          </button>

          {mode === 'forgot' && (
            <button type="button" onClick={() => switchMode('login')} style={backLink}>
              ← Retour à la connexion
            </button>
          )}
        </form>
        )}

        <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 16, lineHeight: '16px', textAlign: 'center' }}>
          Le compte sert uniquement à synchroniser tes séances/réglages entre appareils.
          Tout continue de fonctionner sans compte, en local sur ce téléphone.
        </p>
      </div>
    </div>
  );
};

const container: React.CSSProperties = { height: '100dvh', overflowY: 'auto' };
const scroll: React.CSSProperties = { maxWidth: 480, margin: '0 auto', padding: '0 16px 40px' };
const headerRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 14,
  paddingTop: 'max(24px, env(safe-area-inset-top))', paddingBottom: 18,
  borderBottom: '1px solid var(--border-subtle)', marginBottom: 20,
};
const backBtn: React.CSSProperties = {
  width: 38, height: 38, borderRadius: 12, background: 'var(--bg-elevated)',
  border: '1px solid var(--border)', color: 'var(--text-primary)', fontSize: 18, flexShrink: 0,
};
const title: React.CSSProperties = { color: 'var(--text-primary)', fontSize: 20, fontWeight: 800 };
const segmentRow: React.CSSProperties = { display: 'flex', gap: 8, marginBottom: 16 };
const segmentBtn: React.CSSProperties = {
  flex: 1, padding: '12px 4px', borderRadius: 14, cursor: 'pointer',
  fontSize: 13, fontWeight: 700, border: '1px solid var(--border-strong)',
  transition: 'background 0.2s, color 0.2s',
};
const card: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 16, padding: 18,
  border: '1px solid var(--border-mid)',
};
const fieldLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 11, fontWeight: 700, display: 'block', marginBottom: 6 };
const inputStyle: React.CSSProperties = {
  width: '100%', background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
  borderRadius: 10, padding: '10px 12px', color: 'var(--text-primary)', fontSize: 16, // moins de 16 px : iOS zoome à la saisie
  fontFamily: 'inherit',
};
const forgotLink: React.CSSProperties = {
  display: 'block', marginTop: 4, minHeight: 40, fontSize: 12, color: 'var(--text-muted)',
  textAlign: 'right', textDecoration: 'underline', width: '100%',
};
const backLink: React.CSSProperties = {
  display: 'block', marginTop: 8, minHeight: 40, fontSize: 12, color: 'var(--text-muted)',
  textAlign: 'center', textDecoration: 'underline', width: '100%',
};
const showBtn: React.CSSProperties = {
  flexShrink: 0, minWidth: 40, padding: '0 10px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer',
  background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', color: 'var(--text-muted)',
};
const errorText: React.CSSProperties = { color: '#e03030', fontSize: 12, marginTop: 12, lineHeight: '16px' };
const infoText: React.CSSProperties = { color: '#4CAF50', fontSize: 12, marginTop: 12, lineHeight: '16px' };
const submitBtn: React.CSSProperties = {
  width: '100%', marginTop: 18, padding: '13px 0', borderRadius: 12,
  background: 'var(--brand-1)', color: '#fff', fontSize: 14, fontWeight: 800, cursor: 'pointer',
};
