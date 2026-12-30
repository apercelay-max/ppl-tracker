import React, { useEffect, useMemo, useRef, useState } from 'react';
import { IconArrowLeft, IconCheck, IconSparkles } from '../components/Icons';
import { GlassIcon } from '../components/GlassIcon';
import { useWorkoutStore } from '../store/workoutStore';
import { getWorkout } from '../data/workouts';
import { getProgram } from '../data/programs';
import { buildCoachDigest } from '../utils/coachDigest';
import { lastEditOf } from '../utils/dailyBrief';
import {
  buildCatalogIndex, buildCoachProgram, buildProgramView, isCoachProgram, validateNewProgram,
  validateProposal,
} from '../utils/coachPatch';
import type { CoachAiPriority, CoachAiResponse } from '../utils/coachDigest';
import { getCoachBrief } from '../utils/coach';
import { formatWithUnit } from '../utils/weight';
import { AVERTISSEMENTS, REGLES_SOURCEES, SOURCES, sourceById } from '../data/referentiels';
import {
  MAX_QUESTION_CHARS, commitChat, maskApiKey, programStampOf, readStoredApiKey, requestCoachAi, resetChat,
  sendChatMessage, useCoachSession, writeCachedBrief, writeStoredApiKey,
} from '../utils/coachAi';
import type { CachedBrief, ChatNewProgram, ChatProposal } from '../utils/coachAi';
import { useScreenClass } from '../hooks/useScreenClass';
import { WordReveal } from '../components/WordReveal';

interface CoachScreenProps { onBack: () => void; }

// Couleur de la pastille de priorité. Le rouge est réservé à « haute » : s'il
// servait aussi au reste, il ne voudrait plus rien dire.
const PRIORITY_COLOR: Record<CoachAiPriority, string> = {
  haute: '#ef4444',
  moyenne: '#f59e0b',
  basse: 'var(--text-dim)',
};

// Texte déposé dans le champ par le raccourci : il n'envoie pas tout seul,
// l'utilisateur peut le compléter avant d'appuyer sur Envoyer.
const SUGGEST_PROMPT =
  'Regarde mon programme et mes stats : est-ce qu\'il y a quelque chose à changer ? Propose-le-moi.';

// Le nombre de séances est dans le texte : sans indication, le coach part sur
// 3 ou 4 et autant que ce soit un choix visible, modifiable avant d'envoyer.
const NEW_PROGRAM_PROMPT =
  'Construis-moi un nouveau programme complet de 4 séances par semaine, à partir de mes stats.';

const formatWhen = (ts: number): string => {
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return "à l'instant";
  if (mins < 60) return `il y a ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'hier' : `il y a ${days} j`;
};

export const CoachScreen: React.FC<CoachScreenProps> = ({ onBack }) => {
const screenClass = useScreenClass();
  const history = useWorkoutStore((s) => s.history);
  const trainingProfile = useWorkoutStore((s) => s.trainingProfile);
  const bodyWeightHistory = useWorkoutStore((s) => s.bodyWeightHistory);
  const weeklySessionGoal = useWorkoutStore((s) => s.weeklySessionGoal);
  const activeProgramId = useWorkoutStore((s) => s.activeProgramId);
  const weightUnit = useWorkoutStore((s) => s.weightUnit);
  const customPrograms = useWorkoutStore((s) => s.customPrograms);
  const archivedPrograms = useWorkoutStore((s) => s.archivedPrograms);
  const upsertCustomProgram = useWorkoutStore((s) => s.upsertCustomProgram);
  const setActiveProgram = useWorkoutStore((s) => s.setActiveProgram);

  const [apiKey, setApiKey] = useState<string>(readStoredApiKey);
  const [keyDraft, setKeyDraft] = useState('');
  const [keyOpen, setKeyOpen] = useState(false);
  // La conversation et les attentes vivent hors de l'écran (voir coachAi.ts).
  const {
    brief: cached, briefLoading: loading, briefError, needsKey, question, chat, asking, chatError, failedQuestion,
  } = useCoachSession();
  const setQuestion = (value: string) => useCoachSession.setState({ question: value });
  // Nombre de messages déjà là à l'ouverture : seules les réponses ARRIVÉES ensuite
  // s'écrivent mot à mot, l'historique s'affiche d'un bloc.
  const initialMessageCount = useRef(chat.messages.length);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  // Conversation vidée : les réponses suivantes redeviennent « neuves ».
  if (chat.messages.length === 0) initialMessageCount.current = 0;
  // Annonce aux lecteurs d'écran : la seule dernière réponse, en un bloc (pas mot à mot).
  const lastMessage = chat.messages[chat.messages.length - 1];
  const announcement = lastMessage?.role === 'coach' && chat.messages.length > initialMessageCount.current
    ? `Le coach : ${lastMessage.text}${lastMessage.proposition || lastMessage.nouveauProgramme ? ' Une proposition est à lire.' : ''}`
    : '';
  const clearConversation = () => {
    if (window.confirm('Effacer toute la conversation ? Les propositions en attente seront perdues.')) resetChat();
  };
  // Fin de la liste des messages : on y descend à chaque nouveau message,
  // sinon la réponse arrive hors de l'écran sur un téléphone.
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  // Le champ garde le focus après l'envoi : sur téléphone, ça évite que le
  // clavier se referme entre deux messages d'une même conversation.
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);

  // Le digest est recalculé seulement quand les données changent — c'est du
  // pur calcul local, mais sur 10 semaines d'historique ça ne sert à rien de
  // le refaire à chaque frappe dans le champ de question.
  const digest = useMemo(() => buildCoachDigest({
    history,
    resolveWorkout: getWorkout,
    profile: trainingProfile,
    bodyWeightHistory,
    programName: getProgram(activeProgramId, customPrograms).name,
    weeklySessionGoal,
  }), [history, trainingProfile, bodyWeightHistory, activeProgramId, customPrograms, weeklySessionGoal]);

  // Programme actif : c'est sur LUI que les propositions sont validées puis
  // appliquées, jamais sur une copie figée au montage de l'écran.
  const activeProgram = useMemo(
    () => getProgram(activeProgramId, customPrograms),
    [activeProgramId, customPrograms]
  );
  const programView = useMemo(() => buildProgramView(activeProgram), [activeProgram]);
  // Liste figée : le catalogue ne change pas à l'exécution.
  const catalogIndex = useMemo(() => buildCatalogIndex(), []);

  // Repère de secours : le coach local, celui qui tourne sans réseau. Il
  // reste affiché sous le bilan IA — c'est lui qui parle pendant la séance.
  const localBrief = useMemo(
    () => getCoachBrief(history, getWorkout, (kg) => formatWithUnit(kg, weightUnit)),
    [history, weightUnit]
  );

  // Questions rapides tirées des données : un plateau s'il y en a un, la régularité si l'objectif
  // n'est pas tenu, puis des valeurs sûres. Quatre au plus : davantage, ce serait un menu, pas un raccourci.
  const quickQuestions = useMemo(() => {
    const qs: string[] = [];
    const plateau = digest.plateaus[0];
    if (plateau) {
      const name = plateau.name.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
      qs.push(`Pourquoi mon « ${name} » stagne depuis ${plateau.weeksStuck} semaines ?`);
    }
    qs.push('Que dois-je faire à ma prochaine séance ?');
    if (digest.consistency.weeklyGoal && digest.consistency.weeksBelowGoal > 0) {
      qs.push('Comment tenir mon objectif de séances par semaine ?');
    }
    qs.push('Est-ce que je travaille bien tous mes muscles ?');
    qs.push('Comment mieux récupérer entre les séances ?');
    return qs.slice(0, 4);
  }, [digest]);

  const staleBrief = cached === null ? null
    : cached.sessions !== history.length ? 'nouvelle séance depuis, le bilan est à refaire'
    : lastEditOf(history) > cached.at ? 'une séance a été corrigée depuis, le bilan est à refaire'
    : null;

  /** Range l'erreur d'une réponse à côté de ce qui l'a provoquée. */
  const handleResponse = (response: CoachAiResponse, where: 'briefError' | 'chatError'): boolean => {
    if (response.ok) { useCoachSession.setState({ [where]: null, needsKey: false }); return true; }
    useCoachSession.setState({
      [where]: response.message,
      needsKey: response.code === 'CLE_MANQUANTE' || response.code === 'CLE_INVALIDE',
    });
    return false;
  };

  useEffect(() => { if (needsKey) setKeyOpen(true); }, [needsKey]);

  const generate = async () => {
    if (useCoachSession.getState().briefLoading) return;
    useCoachSession.setState({ briefLoading: true, briefError: null });
    try {
      const response = await requestCoachAi({ mode: 'brief', digest, apiKey: apiKey || undefined });
      if (handleResponse(response, 'briefError') && response.ok && response.mode === 'brief') {
        const fresh: CachedBrief = {
          brief: response.brief,
          at: Date.now(),
          model: response.model,
          sessions: history.length,
        };
        useCoachSession.setState({ brief: fresh });
        writeCachedBrief(fresh);
      }
    } catch {
      useCoachSession.setState({ briefError: 'Le bilan n’a pas pu être généré. Réessaie dans un instant.' });
    } finally {
      useCoachSession.setState({ briefLoading: false });
    }
  };

  // `override` : une question rapide (les pastilles sous la conversation) part tout de suite, sans
  // passer par le champ de texte, qu'on laisse tel quel s'il contenait un brouillon.
  const ask = async (override?: string) => {
    const state = useCoachSession.getState();
    const clean = (override ?? state.question).trim();
    if (!clean || state.asking) return;

    // Le message part à l'écran tout de suite : attendre la réponse pour
    // l'afficher donnerait l'impression que le bouton n'a rien fait.
    const mineAt = Date.now();
    const epoch = state.epoch;
    const stale = () => useCoachSession.getState().epoch !== epoch;
    // L'échange gardé par Google ne connaît que le programme de son premier tour.
    const programStamp = programStampOf(programView);
    const previousInteractionId = state.chat.programStamp === programStamp ? state.chat.interactionId : undefined;
    // Les derniers messages AVANT cette question : Groq, qui ne garde aucun historique, en a besoin
    // pour suivre la conversation (Google, lui, la garde de son côté).
    const history = state.chat.messages.slice(-6).map((m) => ({ role: m.role, text: m.text }));
    commitChat((prev) => ({
      ...prev,
      messages: [...prev.messages, { role: 'moi', text: clean, at: mineAt }],
    }));
    if (override === undefined) {
      setQuestion('');
      chatInputRef.current?.focus();
    }
    useCoachSession.setState({ asking: true, chatError: null, failedQuestion: null });

    // Échec : la question restée sans réponse repart dans le champ, au lieu
    // de rester seule dans la conversation (et d'être retapée en double).
    const giveBack = () => {
      commitChat((prev) => ({
        ...prev,
        messages: prev.messages.filter((m) => !(m.role === 'moi' && m.at === mineAt && m.text === clean)),
      }));
      useCoachSession.setState((s) => ({ question: s.question || clean, failedQuestion: clean }));
    };

    try {
      const response = await sendChatMessage({
        digest,
        question: clean,
        previousInteractionId,
        history,
        apiKey: apiKey || undefined,
        program: programView,
        catalog: catalogIndex,
      });

      // Conversation effacée pendant l'attente : la réponse n'a plus de question.
      if (stale()) return;

      if (handleResponse(response, 'chatError') && response.ok && response.mode === 'chat') {
        // La proposition du modèle est confrontée au programme RÉEL avant
        // d'être affichée : identifiants, limites ado, séance qui se viderait.
        // Ce qui s'affiche ensuite est donc vrai par construction, même si le
        // modèle a raconté n'importe quoi.
        let proposition: ChatProposal | undefined;
        if (response.proposition) {
          const validated = validateProposal(activeProgram, response.proposition);
          if (validated.changes.length > 0 || validated.rejets.length > 0) {
            proposition = {
              titre: response.proposition.titre,
              raison: response.proposition.raison,
              changes: validated.changes,
              ops: validated.ops,
              rejets: validated.rejets,
              statut: 'en-attente',
            };
          }
        }
        // Programme complet : le contrôle décisif est le volume de la semaine,
        // fait par validateNewProgram. S'il ne passe pas, on garde quand même
        // l'objet pour AFFICHER les raisons du refus au lieu de rien dire.
        let nouveauProgramme: ChatNewProgram | undefined;
        if (response.nouveauProgramme) {
          const checked = validateNewProgram(response.nouveauProgramme);
          nouveauProgramme = {
            nom: response.nouveauProgramme.nom,
            raison: response.nouveauProgramme.raison,
            apercu: checked.apercu,
            volume: checked.volume,
            rejets: checked.rejets,
            statut: 'en-attente',
            program: checked.program ?? undefined,
          };
        }

        commitChat((prev) => ({
          messages: [
            ...prev.messages,
            { role: 'coach', text: response.reponse, at: Date.now(), proposition, nouveauProgramme },
          ],
          interactionId: response.interactionId,
          programStamp,
        }));
      } else {
        giveBack();
      }
    } catch {
      if (stale()) return;
      useCoachSession.setState({ chatError: 'Le message n’a pas pu partir. Réessaie dans un instant.' });
      giveBack();
    } finally {
      // Après « Effacer », resetChat a déjà remis `asking` à zéro (et une autre
      // question a pu partir depuis).
      if (!stale()) useCoachSession.setState({ asking: false });
    }
  };

  /** Marque une proposition comme traitée : elle reste visible dans la
   *  conversation, mais ne redemande plus de décision. */
  const settleProposal = (index: number, statut: ChatProposal['statut']) => {
    commitChat((prev) => ({
      ...prev,
      messages: prev.messages.map((message, i) =>
        i === index && message.proposition
          ? { ...message, proposition: { ...message.proposition, statut } }
          : message
      ),
    }));
  };

  const settleProgram = (index: number, statut: ChatNewProgram['statut']) => {
    commitChat((prev) => ({
      ...prev,
      messages: prev.messages.map((message, i) =>
        i === index && message.nouveauProgramme
          ? { ...message, nouveauProgramme: { ...message.nouveauProgramme, statut, program: undefined } }
          : message
      ),
    }));
  };

  const applyProgram = (index: number) => {
    const proposed = useCoachSession.getState().chat.messages[index]?.nouveauProgramme?.program;
    if (!proposed) return;
    // Nouveau programme : il s'ajoute à la liste, il ne remplace rien.
    upsertCustomProgram(proposed);
    setActiveProgram(proposed.id);
    settleProgram(index, 'appliquee');
  };

  const applyProposal = (index: number) => {
    const proposition = useCoachSession.getState().chat.messages[index]?.proposition;
    if (!proposition || proposition.ops.length === 0) return;

    // Le programme actif a pu changer depuis la proposition (autre programme
    // choisi, autre proposition appliquée entre-temps) : on revalide les
    // opérations contre le programme d'AUJOURD'HUI, sinon elles tomberaient sur
    // un exercice qui n'est plus le bon ou qui n'existe plus.
    const current = validateProposal(activeProgram, {
      titre: proposition.titre, raison: proposition.raison, ops: proposition.ops,
    });
    if (current.ops.length === 0) {
      useCoachSession.setState({
        chatError: 'Ton programme a changé depuis cette proposition : elle ne s’applique plus. Redemande au coach.',
        failedQuestion: null,
      });
      settleProposal(index, 'refusee');
      return;
    }

    // Un programme intégré n'est pas modifiable (il vit dans le code) : on
    // fabrique un programme personnalisé dérivé, à l'id stable, et l'original
    // reste dans la liste pour pouvoir y revenir.
    // Les programmes supprimés mais gardés pour l'historique comptent aussi : reprendre leur id
    // ferait relire les anciennes séances avec les nouveaux exercices.
    const takenIds = [...customPrograms, ...archivedPrograms].map((p) => p.id);
    const updated = buildCoachProgram(activeProgram, current.ops, takenIds);
    upsertCustomProgram(updated);
    if (activeProgramId !== updated.id) setActiveProgram(updated.id);
    settleProposal(index, 'appliquee');
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [chat.messages.length, asking]);

  // L'erreur doit être vue : la conversation peut faire plusieurs écrans.
  const chatErrorRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    chatErrorRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [chatError]);

  const retry = () => {
    // Le champ peut avoir reçu un autre texte depuis : on renvoie bien la question ratée.
    if (failedQuestion === null) return;
    if (question.trim() === failedQuestion) void ask();
    else void ask(failedQuestion);
  };

  const saveKey = () => {
    const clean = keyDraft.trim();
    writeStoredApiKey(clean);
    setApiKey(clean);
    setKeyDraft('');
    useCoachSession.setState({ needsKey: false, briefError: null, chatError: null });
  };

  const clearKey = () => {
    writeStoredApiKey('');
    setApiKey('');
    setKeyDraft('');
  };

  const seancesEnvoyees = history.length > 1 ? `tes ${history.length} séances enregistrées`
    : history.length === 1 ? 'ta séance enregistrée' : 'tes séances enregistrées';

  return (
    <div className={`${screenClass} coach-screen`} style={container}>
      <div style={scroll}>

        <div style={headerRow}>
          <button onClick={onBack} className="glass-icon" style={backBtn} aria-label="Retour"><IconArrowLeft size={17} /></button>
          <GlassIcon size={38} accent><IconSparkles size={19} /></GlassIcon>
          <div>
            <h1 style={title}>Coach</h1>
            <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>
              Un vrai bilan de tes stats, écrit par l’IA (Groq ou Gemini)
            </p>
          </div>
        </div>

        {/* ── Bilan ────────────────────────────────────────────────────── */}
        <p style={sectionLabel}>BILAN</p>

        {cached ? (
          <div style={card}>
            <p style={{ color: 'var(--text-primary)', fontSize: 14, lineHeight: 1.5, fontWeight: 600 }}>
              {cached.brief.resume}
            </p>

            {cached.brief.points.map((point, i) => (
              <div key={i} style={pointRow}>
                <span style={{ ...priorityDot, background: PRIORITY_COLOR[point.priorite] }} aria-hidden="true" />
                <div style={{ flex: 1 }}>
                  <p style={{ color: 'var(--text-primary)', fontSize: 13, fontWeight: 700 }}>{point.titre}</p>
                  <p style={{ color: 'var(--text-muted)', fontSize: 12.5, lineHeight: 1.45, marginTop: 3 }}>{point.constat}</p>
                  <p style={{ color: 'var(--text-primary)', fontSize: 12.5, lineHeight: 1.45, marginTop: 5 }}>
                    → {point.action}
                  </p>
                </div>
              </div>
            ))}

            <p style={{ color: 'var(--text-muted)', fontSize: 12.5, lineHeight: 1.45, marginTop: 12, fontStyle: 'italic' }}>
              {cached.brief.encouragement}
            </p>

            <p style={metaLine}>
              {formatWhen(cached.at)} · {cached.model}
              {staleBrief && ` · ${staleBrief}`}
            </p>
          </div>
        ) : (
          <div style={card}>
            <p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: 1.5 }}>
              Aucun bilan pour l'instant. L'appli envoie un résumé chiffré de {seancesEnvoyees} (jamais
              ton historique complet) et l’IA le commente.
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={generate}
          disabled={loading || history.length === 0}
          style={{ ...primaryBtn, opacity: loading || history.length === 0 ? 0.55 : 1 }}
        >
          {loading ? 'Analyse en cours…' : cached ? 'Actualiser le bilan' : 'Générer le bilan'}
        </button>

        {history.length === 0 && (
          <p style={hintLine}>Enregistre au moins une séance : sans données, il n'y a rien à analyser.</p>
        )}

        {briefError && (
          <div style={errorCard} role="alert">
            <p style={{ color: 'var(--text-primary)', fontSize: 12.5, lineHeight: 1.45 }}>{briefError}</p>
          </div>
        )}

        {/* ── Conversation ─────────────────────────────────────────────── */}
        <div style={chatHeaderRow}>
          <p style={{ ...sectionLabel, margin: 0 }}>PARLER AU COACH</p>
          {chat.messages.length > 0 && (
            <button type="button" onClick={clearConversation} style={{ ...linkBtn, padding: '0 8px' }}>Effacer</button>
          )}
        </div>

        <div style={card}>
          <p aria-live="polite" style={srOnly}>{announcement}</p>
          {chat.messages.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: 12.5, lineHeight: 1.5 }}>
              Pose-lui ce que tu veux : il a tes stats sous les yeux, et il se souvient de ce qui
              a été dit avant dans la conversation.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {chat.messages.map((message, i) => (
                <React.Fragment key={i}>
                  <div style={message.role === 'moi' ? bubbleMineWrap : bubbleCoachWrap}>
                    <div style={message.role === 'moi' ? bubbleMine : bubbleCoach}>
                      {message.role === 'moi' ? message.text : <WordReveal text={message.text} animate={i >= initialMessageCount.current} />}
                    </div>
                  </div>

                  {message.nouveauProgramme && (
                    <div style={proposalCard}>
                      <p style={proposalTitle}>{message.nouveauProgramme.nom}</p>
                      {message.nouveauProgramme.raison !== '' && (
                        <p style={proposalReason}>{message.nouveauProgramme.raison}</p>
                      )}

                      {message.nouveauProgramme.apercu.map((jour, j) => (
                        <div key={j} style={changeRow}>
                          <span style={changeDay}>
                            {jour.jour}{jour.duree ? ` · ${jour.duree}` : ''}
                          </span>
                          {jour.focus && (
                            <span style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>{jour.focus}</span>
                          )}
                          {jour.exercices.map((ligne) => (
                            <span key={ligne} style={{ color: 'var(--text-muted)', fontSize: 12, lineHeight: 1.45 }}>
                              {ligne}
                            </span>
                          ))}
                        </div>
                      ))}

                      {message.nouveauProgramme.volume.length > 0 && (
                        <div style={rejectBlock}>
                          <span style={changeDay}>Séries par semaine</span>
                          <p style={{ color: 'var(--text-muted)', fontSize: 12, lineHeight: 1.45 }}>
                            {message.nouveauProgramme.volume
                              .map((v) => `${v.groupe.toLowerCase()} ${v.series}${v.depasse ? ' (au-dessus du plafond)' : ''}`)
                              .join(' · ')}
                          </p>
                        </div>
                      )}

                      {message.nouveauProgramme.rejets.length > 0 && (
                        <div style={rejectBlock}>
                          {message.nouveauProgramme.rejets.map((rejet, r) => (
                            <p key={r} style={{ color: 'var(--text-muted)', fontSize: 11.5, lineHeight: 1.4 }}>
                              {message.nouveauProgramme?.program ? 'Ajusté : ' : 'Refusé : '}{rejet}
                            </p>
                          ))}
                        </div>
                      )}

                      {message.nouveauProgramme.statut === 'en-attente' && message.nouveauProgramme.program ? (
                        <>
                          <p style={{ color: 'var(--text-muted)', fontSize: 11.5, lineHeight: 1.4, marginTop: 10 }}>
                            Ce programme s'ajoutera à ta liste et deviendra le programme actif. Aucun de tes
                            programmes actuels n'est modifié ni supprimé.
                          </p>
                          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                            <button type="button" onClick={() => applyProgram(i)} style={applyBtn}>
                              Utiliser ce programme
                            </button>
                            <button type="button" onClick={() => settleProgram(i, 'refusee')} style={refuseBtn}>
                              Refuser
                            </button>
                          </div>
                        </>
                      ) : (
                        <p style={{ color: 'var(--text-muted)', fontSize: 11.5, marginTop: 10 }}>
                          {message.nouveauProgramme.statut === 'appliquee' ? 'Programme ajouté et activé.'
                            : message.nouveauProgramme.statut === 'refusee' ? 'Refusé, rien n’a changé.'
                            : 'Ce programme ne respecte pas les repères, il n’est pas applicable.'}
                        </p>
                      )}
                    </div>
                  )}

                  {message.proposition && (
                    <div style={proposalCard}>
                      <p style={proposalTitle}>{message.proposition.titre}</p>
                      {message.proposition.raison !== '' && (
                        <p style={proposalReason}>{message.proposition.raison}</p>
                      )}

                      {message.proposition.changes.map((change, c) => (
                        <div key={c} style={changeRow}>
                          <span style={changeDay}>{change.jour}</span>
                          <span style={{ color: 'var(--text-primary)', fontSize: 12.5, fontWeight: 600 }}>
                            {change.exercice}
                          </span>
                          <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                            {change.champ}
                            {change.avant !== undefined && change.apres !== undefined
                              ? ` : ${change.avant} → ${change.apres}`
                              : change.apres !== undefined ? ` ${change.apres}` : ''}
                          </span>
                        </div>
                      ))}

                      {message.proposition.rejets.length > 0 && (
                        <div style={rejectBlock}>
                          {message.proposition.rejets.map((rejet, r) => (
                            <p key={r} style={{ color: 'var(--text-muted)', fontSize: 11.5, lineHeight: 1.4 }}>
                              Pas appliqué : {rejet}
                            </p>
                          ))}
                        </div>
                      )}

                      {message.proposition.statut === 'en-attente' && message.proposition.ops.length > 0 ? (
                        <>
                          {!isCoachProgram(activeProgramId) && (
                            <p style={{ color: 'var(--text-muted)', fontSize: 11.5, lineHeight: 1.4, marginTop: 10 }}>
                              « {activeProgram.name} » restera dans ta liste de programmes, intact. Le cycle
                              repartira à la première séance.
                            </p>
                          )}
                          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                            <button type="button" onClick={() => applyProposal(i)} style={applyBtn}>
                              Appliquer
                            </button>
                            <button type="button" onClick={() => settleProposal(i, 'refusee')} style={refuseBtn}>
                              Refuser
                            </button>
                          </div>
                        </>
                      ) : (
                        <p style={{ color: 'var(--text-muted)', fontSize: 11.5, marginTop: 10 }}>
                          {message.proposition.statut === 'appliquee' ? 'Appliqué à ton programme.'
                            : message.proposition.statut === 'refusee' ? 'Refusé, rien n’a changé.'
                            : 'Rien d’applicable là-dedans.'}
                        </p>
                      )}
                    </div>
                  )}
                </React.Fragment>
              ))}
              {asking && (
                <div style={bubbleCoachWrap}>
                  <div style={{ ...bubbleCoach, color: 'var(--text-muted)' }} role="status" aria-label="Le coach réfléchit">
                    <span className="think-dots" aria-hidden="true"><i /><i /><i /></span>
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
          )}

          {/* Questions rapides, tirées de TES données : un tap et la question part (avec Groq la réponse
              arrive en une ou deux secondes). */}
          {history.length > 0 && (
            <div style={chipRow} role="group" aria-label="Questions rapides">
              {quickQuestions.map((q) => (
                <button key={q} type="button" onClick={() => { void ask(q); }} disabled={asking} style={{ ...chipBtn, opacity: asking ? 0.5 : 1 }}>
                  {q}
                </button>
              ))}
            </div>
          )}

          {chatError && (
            <div ref={chatErrorRef} style={errorCard} role="alert">
              <p style={{ color: 'var(--text-primary)', fontSize: 12.5, lineHeight: 1.45 }}>{chatError}</p>
              {failedQuestion !== null && (
                <button type="button" onClick={retry} disabled={asking} style={linkBtn}>Réessayer</button>
              )}
            </div>
          )}

          <textarea
            ref={chatInputRef}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Pourquoi mon développé couché stagne ?"
            aria-label="Ta question au coach"
            maxLength={MAX_QUESTION_CHARS}
            rows={2}
            style={{ ...textareaStyle, marginTop: chat.messages.length === 0 ? 12 : 14 }}
          />
          {question.length >= 400 && (
            <p style={{ ...hintLine, textAlign: 'right', margin: '4px 2px 0' }}>
              {question.length} / {MAX_QUESTION_CHARS} caractères
            </p>
          )}
          <button
            type="button"
            onClick={() => { void ask(); }}
            disabled={asking || !question.trim()}
            style={{ ...primaryBtn, marginTop: 8, opacity: asking || !question.trim() ? 0.55 : 1 }}
          >
            {asking ? 'Le coach réfléchit…' : 'Envoyer'}
          </button>

          <button
            type="button"
            onClick={() => { setQuestion(SUGGEST_PROMPT); chatInputRef.current?.focus(); }}
            disabled={asking}
            style={suggestBtn}
          >
            Propose-moi des changements sur mon programme
          </button>

          <button
            type="button"
            onClick={() => { setQuestion(NEW_PROGRAM_PROMPT); chatInputRef.current?.focus(); }}
            disabled={asking}
            style={suggestBtn}
          >
            Construis-moi un programme complet
          </button>
        </div>

        {/* ── Coach local ──────────────────────────────────────────────── */}
        {localBrief && (
          <>
            <p style={sectionLabel}>COACH LOCAL (SANS RÉSEAU)</p>
            <div style={card}>
              <p style={{ color: 'var(--text-muted)', fontSize: 12.5, lineHeight: 1.45 }}>{localBrief.recap}</p>
              <p style={{ color: 'var(--text-primary)', fontSize: 13, lineHeight: 1.45, marginTop: 6 }}>{localBrief.focus}</p>
              <p style={{ color: 'var(--text-primary)', fontSize: 13, lineHeight: 1.45, marginTop: 4 }}>→ {localBrief.action}</p>
              <p style={metaLine}>
                Calculé sur ton téléphone, sans réseau — c'est lui qui te conseille pendant la séance.
              </p>
            </div>
          </>
        )}

        {/* ── Sources ──────────────────────────────────────────────────── */}
        {/* Les conseils du coach viennent de recommandations officielles, et
            l'appli doit pouvoir le montrer : sans ça, « le plafond est de 14
            séries » n'est qu'une phrase de plus sur un écran. */}
        <p style={sectionLabel}>D'OÙ VIENNENT CES CONSEILS</p>
        <div style={card}>
          <p style={{ color: 'var(--text-muted)', fontSize: 12.5, lineHeight: 1.5 }}>
            Les seuils du coach ne sont pas inventés : ils viennent de la HAS, de l'OMS, de l'ANSES et du
            consensus international de la NSCA sur la musculation chez le jeune.
          </p>
          <button type="button" onClick={() => setSourcesOpen(!sourcesOpen)} style={linkBtn}>
            {sourcesOpen ? 'Masquer les sources' : 'Voir les sources et ce qu’elles disent'}
          </button>

          {sourcesOpen && (
            <>
              {AVERTISSEMENTS.map((avert) => {
                const source = sourceById(avert.sourceId);
                return (
                  <div key={avert.titre} style={avertBlock}>
                    <p style={{ color: 'var(--text-primary)', fontSize: 12.5, fontWeight: 700 }}>{avert.titre}</p>
                    <p style={{ color: 'var(--text-muted)', fontSize: 12, lineHeight: 1.45, marginTop: 3 }}>
                      {avert.texte}
                    </p>
                    {source && (
                      <a href={source.url} target="_blank" rel="noreferrer" style={sourceLink}>
                        {source.organisme} — {source.date}
                      </a>
                    )}
                  </div>
                );
              })}

              <p style={{ ...sectionLabel, marginTop: 16 }}>RÈGLE PAR RÈGLE</p>
              {REGLES_SOURCEES.map((regle) => (
                <div key={regle.regle} style={regleRow}>
                  <p style={{ color: 'var(--text-primary)', fontSize: 12.5, lineHeight: 1.4 }}>{regle.regle}</p>
                  <p style={{ color: 'var(--text-muted)', fontSize: 11, marginTop: 2 }}>
                    {regle.sourceIds.map((id) => sourceById(id)?.organisme.split(' (')[0]).filter(Boolean).join(' · ')}
                  </p>
                </div>
              ))}

              <p style={{ ...sectionLabel, marginTop: 16 }}>LES DOCUMENTS</p>
              {SOURCES.map((source) => (
                <div key={source.id} style={regleRow}>
                  <a href={source.url} target="_blank" rel="noreferrer" style={sourceTitleLink}>
                    {source.titre}
                  </a>
                  <p style={{ color: 'var(--text-muted)', fontSize: 11, marginTop: 2 }}>
                    {source.organisme} · {source.date}
                    {source.reference ? ` · ${source.reference}` : ''}
                    {source.acces === 'payant' ? ' · article payant' : ''}
                  </p>
                  <p style={{ color: 'var(--text-muted)', fontSize: 12, lineHeight: 1.4, marginTop: 3 }}>{source.dit}</p>
                </div>
              ))}
            </>
          )}
        </div>

        {/* ── Réglage avancé : la clé d'API ────────────────────────────── */}
        {/* Replié : l'appli a déjà sa clé, et créer la sienne chez un fournisseur
            est l'affaire d'un adulte. S'ouvre tout seul si une clé manque. */}
        <div style={{ ...card, marginTop: 18, border: needsKey ? '1px solid var(--brand-1)' : card.border }}>
          <button type="button" onClick={() => setKeyOpen(!keyOpen)} aria-expanded={keyOpen} style={keyRow}>
            <span style={{ color: 'var(--text-primary)', fontSize: 13, fontWeight: 600, textAlign: 'left' }}>
              Réglage avancé (adulte responsable)
            </span>
            <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>{keyOpen ? 'Masquer' : 'Afficher'}</span>
          </button>

          {keyOpen && (
            <>
              <p style={{ color: 'var(--text-muted)', fontSize: 12.5, lineHeight: 1.45, margin: '8px 0 10px' }}>
                Facultatif : l'appli fournit déjà une clé par défaut. Un adulte peut coller ici une clé{' '}
                <strong style={{ color: 'var(--text-primary)' }}>Groq</strong> (elle commence par gsk_, créée sur{' '}
                <strong style={{ color: 'var(--text-primary)' }}>console.groq.com/keys</strong> : c'est la plus rapide) ou une clé{' '}
                <strong style={{ color: 'var(--text-primary)' }}>Gemini</strong> (aistudio.google.com/apikey).
                Elle reste sur ce téléphone, n'est envoyée qu'à la fonction du site au moment d'une demande au coach,
                et c'est alors elle qui est utilisée.
              </p>
              {apiKey && (
                <p style={{ color: 'var(--text-primary)', fontSize: 12.5, marginBottom: 8 }}>
                  Clé enregistrée · {maskApiKey(apiKey)}
                </p>
              )}
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  type="password"
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                  placeholder={apiKey ? 'Nouvelle clé' : 'gsk_… ou AIza…'}
                  aria-label="Clé d’API"
                  autoComplete="off"
                  spellCheck={false}
                  style={inputStyle}
                />
                <button
                  type="button"
                  onClick={saveKey}
                  disabled={!keyDraft.trim()}
                  style={{ ...iconBtn, opacity: keyDraft.trim() ? 1 : 0.4 }}
                  aria-label="Enregistrer la clé"
                >
                  <IconCheck size={15} />
                </button>
              </div>
              {apiKey && (
                <button type="button" onClick={clearKey} style={linkBtn}>Supprimer la clé enregistrée</button>
              )}
            </>
          )}
        </div>

      </div>
    </div>
  );
};

const srOnly: React.CSSProperties = {
  position: 'absolute', width: 1, height: 1, margin: -1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap',
};
const container: React.CSSProperties = { height: '100dvh', overflowY: 'auto' };
const scroll: React.CSSProperties = { maxWidth: 480, margin: '0 auto', padding: '0 16px 112px' };
const headerRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 14,
  paddingTop: 'max(24px, env(safe-area-inset-top))', paddingBottom: 18,
  borderBottom: '1px solid var(--border-subtle)', marginBottom: 18,
};
const backBtn: React.CSSProperties = {
  width: 44, height: 44, borderRadius: 12, background: 'var(--bg-elevated)',
  border: '1px solid var(--border)', color: 'var(--text-primary)', fontSize: 18, flexShrink: 0,
};
const title: React.CSSProperties = { color: 'var(--text-primary)', fontSize: 20, fontWeight: 800 };
const sectionLabel: React.CSSProperties = {
  color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5,
  margin: '18px 0 10px',
};
const card: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 14, padding: 14,
  border: '1px solid var(--border-mid)', marginBottom: 8,
};
const pointRow: React.CSSProperties = {
  display: 'flex', gap: 10, alignItems: 'flex-start',
  marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border-subtle)',
};
const priorityDot: React.CSSProperties = {
  width: 8, height: 8, borderRadius: 4, flexShrink: 0, marginTop: 5,
};
const metaLine: React.CSSProperties = {
  color: 'var(--text-muted)', fontSize: 11, marginTop: 12,
};
const hintLine: React.CSSProperties = {
  color: 'var(--text-muted)', fontSize: 11.5, lineHeight: 1.45, margin: '8px 2px 0',
};
const errorCard: React.CSSProperties = {
  background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
  borderRadius: 14, padding: '12px 14px', marginTop: 10,
};
const primaryBtn: React.CSSProperties = {
  width: '100%', marginTop: 6, minHeight: 44,
  background: 'linear-gradient(135deg, var(--brand-1), var(--brand-2))',
  borderRadius: 10, padding: '11px 14px', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer',
};
const inputStyle: React.CSSProperties = {
  flex: 1, background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
  borderRadius: 10, padding: '10px 12px', color: 'var(--text-primary)', fontSize: 14, fontFamily: 'inherit',
};
const textareaStyle: React.CSSProperties = {
  width: '100%', background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
  borderRadius: 10, padding: '10px 12px', color: 'var(--text-primary)', fontSize: 14,
  fontFamily: 'inherit', resize: 'vertical',
};
const iconBtn: React.CSSProperties = {
  width: 44, height: 44, borderRadius: 10, flexShrink: 0,
  background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
  color: 'var(--text-primary)', cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
};
const linkBtn: React.CSSProperties = {
  background: 'transparent', border: 'none', padding: '10px 0 0', minHeight: 44,
  color: 'var(--text-muted)', fontSize: 12, cursor: 'pointer', textDecoration: 'underline',
};
const chatHeaderRow: React.CSSProperties = {
  display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
  gap: 10, margin: '18px 0 10px',
};
const bubbleMineWrap: React.CSSProperties = { display: 'flex', justifyContent: 'flex-end' };
const bubbleCoachWrap: React.CSSProperties = { display: 'flex', justifyContent: 'flex-start' };
const bubbleBase: React.CSSProperties = {
  maxWidth: '85%', borderRadius: 14, padding: '9px 12px',
  fontSize: 13, lineHeight: 1.45, whiteSpace: 'pre-wrap',
};
const bubbleMine: React.CSSProperties = {
  ...bubbleBase,
  background: 'linear-gradient(135deg, var(--brand-1), var(--brand-2))',
  color: '#fff', borderBottomRightRadius: 5,
};
const bubbleCoach: React.CSSProperties = {
  ...bubbleBase,
  background: 'var(--bg-elevated)', border: '1px solid var(--border)',
  color: 'var(--text-primary)', borderBottomLeftRadius: 5,
};
const proposalCard: React.CSSProperties = {
  background: 'var(--bg-surface)', border: '1px solid var(--brand-1)',
  borderRadius: 14, padding: '12px 13px', marginTop: 2,
};
const proposalTitle: React.CSSProperties = {
  color: 'var(--text-primary)', fontSize: 13, fontWeight: 800,
};
const proposalReason: React.CSSProperties = {
  color: 'var(--text-muted)', fontSize: 12.5, lineHeight: 1.45, marginTop: 4,
};
const changeRow: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 1,
  marginTop: 10, paddingTop: 9, borderTop: '1px solid var(--border-subtle)',
};
const changeDay: React.CSSProperties = {
  color: 'var(--text-muted)', fontSize: 10, fontWeight: 700, letterSpacing: 1,
  textTransform: 'uppercase',
};
const rejectBlock: React.CSSProperties = {
  marginTop: 10, paddingTop: 9, borderTop: '1px solid var(--border-subtle)',
  display: 'flex', flexDirection: 'column', gap: 3,
};
const applyBtn: React.CSSProperties = {
  flex: 1, minHeight: 44, background: 'linear-gradient(135deg, var(--brand-1), var(--brand-2))',
  borderRadius: 10, padding: '10px 12px', color: '#fff',
  fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
};
const refuseBtn: React.CSSProperties = {
  flex: 1, minHeight: 44, background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
  borderRadius: 10, padding: '10px 12px', color: 'var(--text-muted)',
  fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
};
const chipRow: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 };
const chipBtn: React.CSSProperties = {
  background: 'rgba(var(--brand-1-rgb), 0.10)', border: '1px solid rgba(var(--brand-1-rgb), 0.35)', borderRadius: 999,
  minHeight: 44, padding: '8px 13px', color: 'var(--text-primary)', fontSize: 12.5, lineHeight: 1.25, cursor: 'pointer', textAlign: 'left',
};
const suggestBtn: React.CSSProperties = {
  width: '100%', marginTop: 8, minHeight: 44, background: 'transparent',
  border: '1px solid var(--border-strong)', borderRadius: 10, padding: '9px 12px',
  color: 'var(--text-muted)', fontSize: 12, cursor: 'pointer',
};
const avertBlock: React.CSSProperties = {
  marginTop: 12, paddingTop: 11, borderTop: '1px solid var(--border-subtle)',
};
const regleRow: React.CSSProperties = {
  marginTop: 10, paddingTop: 9, borderTop: '1px solid var(--border-subtle)',
};
const sourceLink: React.CSSProperties = {
  display: 'inline-block', marginTop: 5,
  color: 'var(--brand-1)', fontSize: 11.5, fontWeight: 600, textDecoration: 'none',
};
const sourceTitleLink: React.CSSProperties = {
  color: 'var(--text-primary)', fontSize: 12.5, fontWeight: 700,
  textDecoration: 'underline', lineHeight: 1.4,
};
const keyRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
  width: '100%', minHeight: 44, background: 'transparent', border: 'none', padding: 0, cursor: 'pointer',
};
