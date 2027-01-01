// Nouveautés affichées au démarrage (voir components/WhatsNewSheet.tsx).
//
// Pour annoncer une nouveauté : ajouter une entrée EN TÊTE de la liste, avec
// un `id` jamais utilisé. L'écran s'ouvre une seule fois par appareil pour
// toutes les entrées arrivées depuis la dernière visite ; un tout nouvel
// utilisateur (quiz de démarrage pas encore fait) ne voit rien.

export interface ChangelogEntry {
  /** Identifiant unique et stable, ex. « 2026-09-26 ». */
  id: string;
  title: string;
  items: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    id: '2026-12-29-seance-historique',
    title: 'Ta séance et ton historique, en plus complet',
    items: [
      'Séance : touche le nom d’un exercice pour ouvrir sa fiche, avec ta note personnelle, ton historique et « Comment faire ? ».',
      'Touche le numéro d’une série pour la passer en échauffement (É), et indique si tu veux ce qu’il te restait en réserve.',
      'Tu peux retirer une série, ou ajouter un exercice pour la séance du jour depuis l’onglet Programme.',
      'Historique : « Modifier » corrige une séance passée, et le calendrier montre un point par séance.',
      'Exercices : record, courbe et dernières séances, y compris pour un exercice de remplacement.',
      'Les échauffements ne comptent plus dans les records ni dans le nombre de séries.',
      'Quand toutes les séances du programme sont faites, l’accueil te propose de repartir sur un nouveau cycle.',
    ],
  },
  {
    id: '2026-12-27-corrections-ecrans',
    title: 'Des écrans plus clairs et plus fiables',
    items: [
      'Séance : ta saisie est gardée quand tu changes d’onglet, et régler la charge ne lance plus le repos (il part quand tu valides la série).',
      'Le bouton retour du téléphone revient à l’écran précédent, et un écran qui plante propose de réessayer.',
      'Le réglage en livres est suivi sur l’accueil, dans Stats, Exercices, Objectifs, Profil et Historique.',
      'Textes plus lisibles, boutons plus faciles à toucher et bons affichages sur petit écran et iPad.',
      'Réglages : import de sauvegardes plus sûr et nouveau réglage « Garder l’écran allumé ».',
    ],
  },
  {
    id: '2026-12-27-corrections-moteur',
    title: 'Plein de bugs corrigés',
    items: [
      'Tes données sont mieux protégées : une sauvegarde abîmée est réparée, et un appareil resté ouvert n’écrase plus le cloud.',
      'Récupération, volume, records et conseils de charge sont plus justes, y compris avec un programme importé.',
      'L’import (CSV, texte, JSON) lit mieux les dates, les poids et les noms d’exercices.',
      'Cardio : distance et allure plus fiables, et l’écran reste allumé pendant une sortie si tu as activé ce réglage.',
      'Coach : ses propositions respectent mieux les limites, et une erreur se corrige avec « Réessayer ».',
    ],
  },
  {
    id: '2026-12-31-coach-gemini-38',
    title: 'Le coach change de modèle',
    items: ['Il répond maintenant avec Gemini 3.8 Flash, un modèle plus récent.'],
  },
  {
    id: '2026-12-31-coach-vocal-malin',
    title: 'Un coach vocal plus malin',
    items: [
      'Il signale tes records et tes progrès par rapport à la dernière fois.',
      'Deux façons de parler : « Normal » ou « Moins bavard » (seulement le nécessaire).',
      'Nouvelle option « Voix naturelle » dans Réglages → Coach vocal.',
    ],
  },
  {
    id: '2026-12-31-coach-deux-onglets',
    title: 'Le coach fait peau neuve',
    items: [
      'Deux onglets : « Bilan » pour l’essentiel, « Discussion » pour lui parler.',
      'Une nouvelle animation pendant qu’il réfléchit, et un bouton « Arrêter ».',
      'La clé, les sources et le coach sans réseau sont derrière le bouton des réglages, en haut à droite.',
    ],
  },
  {
    id: '2026-12-30-seance-libre',
    title: 'La séance libre',
    items: [
      'Sur l’accueil, touche « Séance libre » : choisis ton temps de repos, puis ajoute tes exercices au fur et à mesure.',
      'Cherche dans le catalogue ou tape le nom de ton exercice. La séance se termine quand tu le décides.',
    ],
  },
  {
    id: '2026-12-23-barre-balayage',
    title: 'La barre de séance se range d’un geste',
    items: [
      'La barre du haut disparaît maintenant au bout d’1 seconde sans toucher l’écran, et revient quand tu le touches.',
      'Balaye-la vers le haut : elle reste rangée, même si tu touches l’écran.',
      'Pour la ressortir, balaye vers le bas tout en haut de l’écran.',
    ],
  },
  {
    id: '2026-12-19-barre-pixels',
    title: 'Plus de place pour tes séries',
    items: [
      'Pendant la séance, la barre du haut se change en pixels et disparaît quand tu ne touches pas l’écran.',
      'Touche l’écran n’importe où : elle revient aussitôt.',
    ],
  },
  {
    id: '2026-12-19-annuler-repos',
    title: 'Série validée par erreur ? Annule le repos',
    items: [
      'Pendant le repos, le bouton « Annuler le repos » arrête le minuteur et rouvre la série que tu viens de valider : tu peux la refaire ou corriger le poids et les reps.',
      'Ça marche aussi après la toute dernière série, depuis l’écran « Retour au calme ».',
    ],
  },
  {
    id: '2026-11-30-serie-seances',
    title: 'Ta série de séances, en haut de l’accueil',
    items: [
      'À côté de la date, une flamme compte tes séances d’affilée. Touche-la pour voir le détail : tes 7 derniers jours, tes gels et ton record.',
      'Les jours de repos ne cassent rien : jusqu’à 2 jours d’affilée sans séance, la série tient. Au-delà, chaque jour coûte un gel ; sans gel, elle repart à 0.',
      'Tu gagnes un gel chaque semaine (du lundi au dimanche) où tu atteins ton objectif de séances, 2 au maximum en réserve.',
      'Dans Profil, la carte « Ta série » : cacher la flamme, choisir 1 à 3 jours de repos permis, ou mettre ta série en pause pendant des vacances ou une blessure.',
      'Ta série est calculée à partir de ton historique : elle tient déjà compte de tes séances passées.',
    ],
  },
  {
    id: '2026-11-22-accueil-coach-ia',
    title: 'Un accueil plus clair, un coach IA plus rapide',
    items: [
      '« Bonjour » avec ton prénom est bien plus gros, avec une grosse flèche qui ouvre ton résumé du jour écrit par l’IA.',
      'Ce que tu viens chercher passe en premier : ta séance du jour avec les charges conseillées et le bouton pour la commencer, puis la nouvelle carte « Coach IA » avec le conseil du jour. Les anneaux et la récupération viennent juste après.',
      'Le coach IA sait maintenant parler avec Groq, très rapide (la réponse arrive en une ou deux secondes), et bascule tout seul sur Gemini quand l’un des deux est saturé. Dans Coach → Clé d’API, tu peux coller une clé Groq (gsk_…) ou Gemini.',
      'Dans Coach, de nouvelles questions rapides, tirées de tes données (par exemple l’exercice qui stagne), partent d’un seul tap.',
    ],
  },
  {
    id: '2026-11-21-cinq-onglets',
    title: 'Une barre plus simple : 5 onglets',
    items: [
      'La barre du bas passe de 12 onglets à 5, rangés selon ce que tu veux faire : Accueil (ta séance du jour, le cardio), Séances (ton historique, tes exercices), Progrès (stats, objectifs, poids), Coach (le coach IA, le catalogue) et Profil (ton résumé, les réglages).',
      'Chaque onglet s’ouvre sur ce que tu veux voir en premier (ta séance du jour, ton historique, tes stats…). Touche l’onglet déjà ouvert pour voir la liste de ses rubriques. Réglages est dans Profil.',
      'La barre « Sommaire » (en haut) suit la même organisation : les 5 onglets tiennent sur une seule ligne, et la flèche de l’onglet ouvert tourne vers le bas pour déplier ses rubriques.',
      'Le mode « Tableur » est retiré. Tes séances restent dans l’Historique, et tu peux toujours exporter ton historique en CSV depuis les Réglages.',
    ],
  },
  {
    id: '2026-12-07-demarrage-barre',
    title: 'Un nouvel écran de démarrage',
    items: [
      'Au lancement, les disques se chargent sur la barre, puis une carte te rappelle ta dernière séance, un record battu, ta note ou un conseil. Touche-la pour voir le détail.',
      'Pressé ? Touche le bas de l’écran pour passer directement à l’accueil.',
    ],
  },
  {
    id: '2026-12-07-animations-reduites',
    title: 'Photos de progression, et une appli plus rapide',
    items: [
      'Nouveau dans l’écran Poids : tes photos de progression, avec une comparaison avant/après côte à côte. Elles restent sur ton téléphone, sans synchro ni envoi.',
      'L’appli s’ouvre plus vite : les écrans secondaires ne se chargent que quand tu en as besoin (et restent disponibles sans réseau).',
      'Nouveau réglage « Animations réduites » dans Réglages → Apparence → Effets, pour une appli plus calme.',
      'Plusieurs corrections : la carte binôme ne disparaît plus avec la carte Semaine, le compteur de la semaine colle aux pastilles, et « Raccourcir la séance » ne coupe plus un superset en deux.',
    ],
  },
  {
    id: '2026-11-20-barre-du-haut',
    title: 'Une barre d’onglets en haut',
    items: [
      'Nouveau choix dans Réglages → Barre de menus → Position : garder la capsule en bas, ou passer à une barre fine en haut de l’écran.',
      'Deux présentations : « Ruban » (touche « Onglets : » et la liste défile sur une ligne) ou « Sommaire » (un panneau qui descend, en deux colonnes). Une icône au trait fin par onglet, écriture très légère.',
    ],
  },
  {
    id: '2026-11-20-defilement-3d',
    title: 'Un défilement en profondeur',
    items: [
      'Sur l’accueil, la carte qui arrive tout en bas de l’écran s’éloigne vers le fond, puis se redresse à plat en remontant. Elle reste collée à la carte du dessus.',
      'Deux styles au choix dans Réglages → Style de l’interface : « Recul » (la carte rapetisse et pâlit en s’éloignant) et « Balançoire » (le haut avance pendant que le bas s’enfonce). Tu peux aussi le désactiver.',
    ],
  },
  {
    id: '2026-11-15-accueil-ipad',
    title: 'Un accueil pensé pour l’iPad',
    items: [
      'Sur iPad, la séance du jour passe en grand avec son programme : tu vois les exercices, les séries et les répétitions avant même de commencer.',
      'À côté, tes anneaux de la semaine et la récupération muscle par muscle ; en dessous, toutes tes autres cartes sur plusieurs colonnes.',
      'En paysage comme en portrait, et dans les cinq styles (Nouveau, Points, Sport, Épuré, Classique). Sur téléphone, rien ne change.',
    ],
  },
  {
    id: '2026-11-14-strict-v5-3',
    title: 'Programme Strict V5.3 : prise de masse',
    items: [
      'Le programme Strict passe en V5.3, Phase 3 : un cycle de 6 semaines (5 de progression + 1 de décharge) du 3 novembre au 14 décembre. Le compteur de semaines repart de 1 et se recale sur la date du jour.',
      'Les jambes reviennent : échauffement du genou, puis fessiers et mollets en priorité, avec un travail du quadriceps en douceur à charge fixe.',
      'Le dos change d’exercices : tractions prise large en tête, et un tirage vertical barre large (en version 12-15 au Pull A, en version lourde au Pull B).',
      'Les curls passent en supination stricte (3 séries), le curl inversé est mis de côté, et la barre droite en pronation remplace la corde au face pull et à l’extension triceps. Tes anciennes séances restent dans l’historique.',
    ],
  },
  {
    id: '2026-11-09-anneaux',
    title: 'Ta semaine en anneaux',
    items: [
      'Sur l’accueil, trois anneaux résument ta semaine : tes séances, ta récupération et ta charge. Ils se remplissent au démarrage, et toucher la carte rejoue l’animation.',
      'L’anneau de charge est plein quand ta semaine est bien dosée par rapport à d’habitude, et il se vide si tu en fais trop peu ou beaucoup trop.',
    ],
  },
  {
    id: '2026-11-09-points',
    title: 'Nouveau style : Points',
    items: [
      'Un cinquième style, identique aux autres pour la présentation, où les titres, les gros chiffres et la barre du bas sont dessinés en petits points lumineux.',
      'Dans Réglages, choisis la densité (minimaliste ou ultra complet), la taille des points et leur animation. Les points du texte restent posés pendant la séance pour ne jamais gêner la lecture.',
      'Le repos devient un anneau de points qui s’allument, les barres de progression sont en points et les icônes de la barre du bas gardent seulement leur contour.',
    ],
  },
  {
    id: '2026-10-26-mouvement-3',
    title: 'Séance plus vivante',
    items: [
      'Le titre de la séance glisse de l’accueil vers l’écran d’aperçu quand tu la touches.',
      'Le chrono de la séance se retourne comme un tableau de gare, et le bilan de fin de séance se pose chiffre après chiffre.',
      'Quand tu valides par secousse, le bord de l’écran s’éclaire et le téléphone vibre à l’écran. Un exercice terminé se tasse d’un cran, le questionnaire de départ et la jauge de charge bougent aussi.',
    ],
  },
  {
    id: '2026-10-26-mouvement-2',
    title: 'Encore plus de vie',
    items: [
      'Repos : les 3 dernières secondes pulsent en rouge, puis « GO » claque avec une onde.',
      'Nouveau record : la médaille tourne sur elle-même, avec un reflet et des étincelles.',
      'Les courbes se dessinent, les barres montent, le calendrier s’allume en vague et la pesée a son cadran.',
      'Sous le poids d’une barre, les disques se chargent comme en vrai. Supprimer une pesée ou une séance de cardio se fait en douceur, et le coach écrit sa réponse mot à mot.',
    ],
  },
  {
    id: '2026-10-26-mouvement',
    title: 'Une appli qui bouge mieux',
    items: [
      'Les boutons réagissent au toucher : ils s’enfoncent légèrement quand tu appuies dessus.',
      'Les écrans, les listes et les fenêtres apparaissent en douceur, avec le même rythme partout.',
      'Chaque style a son caractère : Sport pro est plus sec, Épuré plus calme. Rien ne bouge si tu as réglé « réduire les animations » sur ton téléphone.',
    ],
  },
  {
    id: '2026-10-26',
    title: 'Séance sur iPad : nouveaux gestes',
    items: [
      'Les stats s’ouvrent en glissant vers le bas depuis tout en haut de l’écran, la liste des exercices en glissant vers le haut depuis tout en bas. Au milieu, le glissement vertical fait seulement défiler la carte.',
      'Nouveau : glisse depuis le coin haut-gauche vers le milieu pour ouvrir une barre latérale avec toutes les stats de la séance. Touche à côté, « Fermer » ou glisse-la vers la gauche pour la refermer.',
      'La vue iPad ne bascule plus vers l’ancienne liste en pleine séance, même si l’iPad zoome ou si le clavier apparaît.',
    ],
  },
  {
    id: '2026-10-25',
    title: 'Séance sur iPad',
    items: [
      'Sur iPad en paysage, la série en cours est au centre, avec l’exercice précédent et le suivant en cartes inclinées derrière.',
      'Glisse à gauche ou à droite pour changer d’exercice, vers le bas pour les stats, vers le haut pour voir tous les exercices.',
      'La barre du bas disparaît : durée et poids soulevé sont sous la carte « précédent », pause et stop sous la carte « suivant ».',
    ],
  },
  {
    id: '2026-10-12',
    title: 'Mode Tableur',
    items: [
      'Nouveau : « Tableur », dans le menu Plus. Tes séances en grille façon Excel, une colonne par séance faite.',
      'Elle se remplit toute seule : termine une séance et elle apparaît, série par série.',
      'Export Excel (.xlsx) de la grille, un onglet par séance.',
    ],
  },
  {
    id: '2026-10-08',
    title: 'Programme Strict V4.3',
    items: [
      'Le programme passe en V4.3 : la sèche court jusqu’au 21/10, avec les semaines 12 et 13.',
      'Deltoïde latéral en tête : élévations latérales ajoutées au Pull A, 5 séries au Push A, poulie basse au Push B.',
      'Push B : élévations frontales et pompes prise large retirées, triceps en prise pronation.',
      'Progression à un cran à la fois : la charge ne monte que si toutes les séries atteignent leurs reps.',
    ],
  },
  {
    id: '2026-09-26',
    title: 'Coach, statut et sauvegardes',
    items: [
      'Statut d’entraînement façon Garmin dans le Dashboard : statut, charge aiguë, aptitude.',
      'Importe ton historique depuis Strong, Hevy ou Fitbod, et exporte-le en CSV.',
      'Copies de secours locales automatiques et rappel d’export.',
      'Le coach IA bascule tout seul sur un autre modèle quand Google est saturé.',
    ],
  },
  {
    id: '2026-09-24',
    title: 'Accueil et coach',
    items: [
      'Accueil : série de semaines, récap « Cette semaine » et invitation à former un binôme.',
      'Dès la 1re séance, le coach te dit quoi faire « La prochaine fois ».',
      'Série active : les reps sont préremplies avec ta dernière fois.',
    ],
  },
];
