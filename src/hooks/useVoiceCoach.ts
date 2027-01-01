// ─── Coach vocal — ce qu'il dit, et quand ──────────────────────────────────
//
// ARCHITECTURE, ET POURQUOI ELLE EST COMME ÇA : ce hook n'est branché sur
// aucun bouton. Il OBSERVE le store et parle quand l'état change. Concrètement,
// il ne sait pas si la série a été validée par un appui, par une secousse
// (hooks/useShakeToValidate.ts) ou par un saut d'exercice — il voit juste que
// `currentSetIndex` a bougé, et il annonce la suite.
//
// L'alternative aurait été d'appeler `speak()` depuis SessionScreen à chaque
// endroit qui fait avancer la séance. Ça voulait dire une dizaine de points
// d'appel à tenir synchronisés, et une annonce oubliée à chaque fois qu'on
// ajoute un chemin (skipSet, addSet, switchToExercise, adaptation en cours de
// séance...). En observant l'état, tous ces chemins sont couverts par
// construction, et SessionScreen n'a pas une ligne à changer.
//
// CONSÉQUENCE À CONNAÎTRE : on parle APRÈS le changement d'état, donc on ne
// peut rien annoncer avant qu'il ait eu lieu. C'est sans importance ici — tout
// ce qu'on dit commente ce qui vient de se passer ou ce qui arrive ensuite.

import { useEffect, useRef } from 'react';
import { useWorkoutStore } from '../store/workoutStore';
import { getWorkout } from '../data/workouts';
import { getLastExerciseSets, getLastSetsByName } from '../utils/training';
import { formatWeightForDisplay, isWarmupSet, isWorkingSet } from '../utils/weight';
import {
  installVoicePrimer, isVoiceSupported, sayDuration, sayExerciseName,
  sayReps, sayWeight, speak, stopVoice,
} from '../utils/voiceCoach';
import { remarkOnSet } from '../utils/voiceRemarks';

/** Jalons du repos, en secondes restantes. Au-delà de 45 s de repos seulement :
 *  sur un repos court, annoncer « 30 secondes » juste après « repos 40
 *  secondes » revient à parler pour ne rien dire. */
const REST_MARKS = [30, 10];

export const useVoiceCoach = (): void => {
  const enabled = useWorkoutStore((s) => s.voiceCoachEnabled);
  const rate = useWorkoutStore((s) => s.voiceRate);
  const verbosity = useWorkoutStore((s) => s.voiceVerbosity);
  const session = useWorkoutStore((s) => s.session);
  const timer = useWorkoutStore((s) => s.timer);
  const unit = useWorkoutStore((s) => s.weightUnit);
  const history = useWorkoutStore((s) => s.history);

  const natural = useWorkoutStore((s) => s.voiceNatural);
  const smart = useWorkoutStore((s) => s.voiceSmart);

  const full = verbosity === 'complet';
  const say = (text: string, urgent = false) => speak(text, { rate, urgent, natural });

  // Ce qu'on a déjà annoncé, pour ne pas répéter à chaque re-render. React
  // re-rend pour des tas de raisons (un champ de saisie, une bascule d'accent) ;
  // sans ces repères, la moindre frappe relancerait la phrase.
  const lastDayId = useRef<string | null>(null);
  const lastExIdx = useRef<number | null>(null);
  const lastSetIdx = useRef<number | null>(null);
  const lastRestEnd = useRef<number | null>(null);
  const marksSaid = useRef<Set<number>>(new Set());

  useEffect(() => { installVoicePrimer(); }, []);

  // Extinction : on coupe la phrase en cours plutôt que de la laisser finir.
  // Quelqu'un qui éteint le coach au milieu d'une séance veut le silence tout
  // de suite, pas dans quatre secondes.
  useEffect(() => {
    if (!enabled) {
      stopVoice();
      lastDayId.current = null;
      lastExIdx.current = null;
      lastSetIdx.current = null;
      lastRestEnd.current = null;
      marksSaid.current.clear();
    }
  }, [enabled]);

  // ── Séance : début, exercice, série, fin ────────────────────────────────
  useEffect(() => {
    if (!enabled || !isVoiceSupported()) return;

    // Fin de séance (ou abandon) : on remet les compteurs à zéro pour que la
    // prochaine séance soit annoncée depuis le début. Une séance finie reste dans
    // le store : sans le test `isComplete`, elle était réannoncée à chaque ouverture.
    if (!session || session.isComplete) {
      if (lastDayId.current !== null) {
        lastDayId.current = null;
        lastExIdx.current = null;
        lastSetIdx.current = null;
      }
      return;
    }

    const workout = getWorkout(session.dayId);
    if (!workout) return;
    const exercises = workout.exercises ?? [];

    // ── Début de séance ──
    const firstAnnounce = lastDayId.current !== session.dayId;
    if (firstAnnounce) {
      lastDayId.current = session.dayId;
      lastExIdx.current = null;
      lastSetIdx.current = null;
      // Séance déjà entamée (appli rechargée, coach activé en route) : pas de « C'est parti ».
      const underway = Object.values(session.exerciseProgress).some((sets) => sets.some((s) => s.completed));
      // En « moins bavard », rien ici : l'annonce du premier exercice suffit.
      if (!underway && full) {
        const count = exercises.length > 0 ? ` ${exercises.length} exercice${exercises.length > 1 ? 's' : ''}.` : '';
        say(`${sayExerciseName(workout.name)}.${count} C'est parti.`, true);
      }
    }

    const exIdx = session.currentExerciseIndex;
    const setIdx = session.currentSetIndex;
    const ex = exercises[exIdx];
    if (!ex) return;

    const exChanged = lastExIdx.current !== exIdx;
    const setChanged = lastSetIdx.current !== setIdx;
    if (!exChanged && !setChanged) return;

    const prevExIdx = lastExIdx.current;
    const prevSetIdx = lastSetIdx.current;
    lastExIdx.current = exIdx;
    lastSetIdx.current = setIdx;

    const parts: string[] = [];

    // La série qu'on vient de quitter : commentée seulement si elle a été faite.
    if (smart && full && prevExIdx !== null && prevSetIdx !== null) {
      const prev = exercises[prevExIdx];
      const prevSets = prev ? session.exerciseProgress[prev.id] : undefined;
      if (prev && prevSets && !session.exerciseNameOverrides?.[prev.id]) {
        const remark = remarkOnSet(history, prev.id, prevSets, prevSetIdx, unit);
        if (remark) parts.push(remark);
      }
    }
    const done = session.exerciseProgress[ex.id] ?? [];
    // Les échauffements ne comptent pas : « série 2 sur 4 » parle des séries de travail.
    const total = done.filter((s) => !isWarmupSet(s)).length || ex.sets;
    const warmup = !!done[setIdx] && isWarmupSet(done[setIdx]);
    const rank = done.slice(0, setIdx).filter((s) => !isWarmupSet(s)).length;

    // Machine occupée : l'exercice a pu être remplacé, c'est ce nom-là qu'il faut dire.
    const replacement = session.exerciseNameOverrides?.[ex.id];

    // ── Nouvel exercice ──
    // Le nombre de séries est annoncé dans les DEUX modes, pas seulement en
    // « complet » : savoir combien il en reste est exactement ce qu'on ne peut
    // pas deviner sans regarder l'écran. C'est le cœur de la fonctionnalité,
    // pas du confort.
    if (exChanged) {
      parts.push(sayExerciseName(replacement ?? ex.name));
      const reps = sayReps(ex.targetReps);
      const series = `${total} série${total > 1 ? 's' : ''}`;
      // « 3 séries de au maximum » ne se dit pas, ni « 3 séries de libre ».
      const sep = /^(au|le) /.test(reps) ? ', ' : ' de ';
      parts.push(full && reps && ex.targetReps !== 'libre' ? `${series}${sep}${reps}` : series);
    }

    // ── Série à venir ──
    if (warmup) parts.push('Échauffement');
    else if (smart && full && total > 1 && rank === total - 1) parts.push('Dernière série');
    else parts.push(exChanged && rank === 0 ? 'Première série' : `Série ${rank + 1} sur ${total}`);

    // ── Charge ──
    // Par ordre de fiabilité décroissante. La série 1 est le cas qui compte :
    // c'est le moment où on charge la barre, donc le moment où on a le plus
    // besoin du chiffre — et c'est précisément là qu'il n'y a rien à reprendre
    // dans la séance en cours. On va donc le chercher dans l'historique.
    //
    // On ne dit JAMAIS un poids inventé : si aucune des sources n'a de
    // valeur, on se tait. Annoncer une charge fausse à quelqu'un qui ne
    // regarde pas son écran est la seule faute vraiment grave ici.
    const spokenUnit = unit === 'kg' ? 'kilos' : 'livres';
    // Exercice remplacé : la « dernière fois » est celle du remplaçant, retrouvée par
    // son nom. Celle de l'exercice prévu ne vaut rien pour un autre mouvement.
    const lastTime = replacement
      ? getLastSetsByName(history, replacement)
      : getLastExerciseSets(history, ex.id);
    // Les poids sont stockés en kg : en mode livres, il faut les convertir avant
    // de les annoncer (60 kg se disait « 60 livres »).
    const sayStored = (kg: string) => sayWeight(formatWeightForDisplay(kg, unit), spokenUnit);

    let weight = '';
    let source = '';
    const before = done.slice(0, setIdx).reverse();
    if (warmup) {
      // Pas de conseil pour un échauffement : seulement la charge déjà notée dessus,
      // et rien si l'exercice est remplacé (elle peut venir de l'exercice prévu).
      if (!replacement && done[setIdx].weight) weight = sayStored(done[setIdx].weight);
    } else if (replacement) {
      // Programme et champ prérempli peuvent être ceux de l'exercice d'origine : seuls
      // comptent ce qui a été fait aujourd'hui, puis la dernière fois du remplaçant.
      const today = before.find(isWorkingSet)?.weight;
      const past = lastTime?.[rank]?.weight || lastTime?.[0]?.weight;
      if (today) weight = sayStored(today);
      else if (past) {
        weight = sayStored(past);
        source = 'comme la dernière fois';
      }
    } else if (done[setIdx]?.weight) {
      weight = sayStored(done[setIdx].weight);
    } else if (before.find((s) => !isWarmupSet(s))?.weight) {
      weight = sayStored(before.find((s) => !isWarmupSet(s))!.weight);
    } else if (lastTime?.[rank]?.weight || lastTime?.[0]?.weight) {
      weight = sayStored(lastTime[rank]?.weight || lastTime[0].weight);
      source = 'comme la dernière fois';
    } else if (ex.defaultWeight) {
      weight = sayStored(ex.defaultWeight);
      source = 'au programme';
    }

    if (weight) parts.push(full && source ? `${weight}, ${source}` : weight);

    // La première annonce s'ajoute à la file : en coupant, elle avalait « C'est parti ».
    say(`${parts.join('. ')}.`, exChanged && !firstAnnounce);
  }, [enabled, full, rate, natural, smart, unit, history, session]);

  // ── Repos : annonce, jalons, reprise ────────────────────────────────────
  useEffect(() => {
    if (!enabled || !isVoiceSupported()) return;

    const end = timer.endTimestamp;

    // Repos terminé ou sauté : on ne dit RIEN.
    //
    // Une première version annonçait « Reprise. » ici. Deux problèmes, vus en
    // test : la phrase arrivait APRÈS « Série 2 sur 3 » (les deux effets
    // partent du même changement d'état, et celui de la séance est déclaré en
    // premier), et surtout elle était inutile — l'annonce de la série suivante
    // dit déjà que le repos est fini. À la salle, une phrase de moins vaut
    // mieux qu'une phrase juste.
    if (!timer.isRunning || !end) {
      if (lastRestEnd.current !== null) {
        lastRestEnd.current = null;
        marksSaid.current.clear();
      }
      return;
    }

    // ── Nouveau repos ──
    if (lastRestEnd.current !== end) {
      lastRestEnd.current = end;
      marksSaid.current.clear();
      const left = Math.round((end - Date.now()) / 1000);
      if (left > 0 && full) say(`Repos. ${sayDuration(left)}.`);
    }

    if (timer.isPaused) return;

    // ── Jalons ──
    // Un intervalle propre à ce hook plutôt qu'un branchement sur
    // useRestTimer : ce dernier est monté par l'écran de séance, et le coach
    // vocal doit continuer de parler même si on est parti sur un autre onglet.
    const id = setInterval(() => {
      const left = Math.round((end - Date.now()) / 1000);
      const total = timer.totalSeconds;

      for (const mark of REST_MARKS) {
        // « Moins bavard » : seul le signal des 10 secondes reste.
        if (!full && mark !== 10) continue;
        if (total > 45 && left === mark && !marksSaid.current.has(mark)) {
          marksSaid.current.add(mark);
          say(`${mark} secondes.`, true);
        }
      }
    }, 500);

    return () => clearInterval(id);
  }, [enabled, full, rate, natural, timer.isRunning, timer.endTimestamp, timer.isPaused, timer.totalSeconds]);
};
