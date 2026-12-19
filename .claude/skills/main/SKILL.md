---
name: fonctionnalite-main
description: Ajoute une fonctionnalité à PPL Tracker puis la vérifie, la commite et la pousse directement sur main (donc en production via Vercel), sans redemander. Ne se lance que si l'utilisateur tape /fonctionnalite-main suivi de sa demande.
disable-model-invocation: true
argument-hint: <la fonctionnalité à ajouter>
---

# Ajouter une fonctionnalité et la publier sur main

Taper `/fonctionnalite-main …` est l'accord de l'utilisateur pour commiter et pousser **directement sur `main`**
à la fin, sans repasser par une branche, une PR ni une question « je pousse ? » (voir `CLAUDE.md` : pousser sur
`main` est permis quand l'utilisateur le demande). Cet accord vaut pour la fonctionnalité demandée dans ce
message, pas pour la suite de la conversation.

`main` est publié en production par Vercel dans la minute : ce qui part est sur le téléphone de tout le monde.
C'est pour ça que les vérifications ci-dessous ne sont pas optionnelles : sans PR, plus personne ne relit avant
la mise en ligne.

## 1. Partir d'un `main` à jour

```bash
git status --short          # doit être vide
git switch main && git pull origin main
```

Si des modifications non commitées traînent ou si le `pull` échoue (conflit), s'arrêter et expliquer : ce
n'est pas à cette commande de trancher le travail de quelqu'un d'autre.

## 2. Comprendre la demande

Si la demande peut se lire de deux façons (ex. « annuler le repos » : bouton d'annulation ou mode sans
minuteur ?), poser la question avant de coder, avec des choix concrets. Mieux vaut une question qu'une
fonctionnalité fausse publiée en production.

## 3. Coder en respectant `CLAUDE.md`

Relire `CLAUDE.md` et suivre ses règles, en particulier :
- tout nouveau champ persisté est traité dans la fonction `merge` de `src/store/workoutStore.ts` ;
- ne renommer ni réutiliser aucun identifiant d'exercice ou de séance, aucun champ déjà stocké ;
- textes et commentaires en français, commentaires qui expliquent le *pourquoi* ;
- nouveauté visible : entrée **en tête** de `CHANGELOG` (`src/data/changelog.ts`) avec un `id` jamais utilisé
  (ex. `AAAA-MM-JJ-mot-cle`).

## 4. Vérifier avant de publier

1. `npx tsc --noEmit` : pas plus d'erreurs qu'avant la modification.
2. `npm run build` : doit réussir.
3. Lancer l'appli (`npm run dev`) et essayer la fonctionnalité pour de vrai, dans un navigateur si possible
   (Playwright). Dans le `localStorage`, `ppl-intro-seen=1`, `ppl-news-seen=<id du CHANGELOG>` et
   `ppl-tracker-store={"state":{"hasCompletedOnboarding":true},"version":0}` évitent l'accueil et le quiz.
   Tester aussi le cas limite évident (dernière série, liste vide, rechargement…). Arrêter ensuite le serveur
   lancé.

Si `npm install` échoue sur `cdn.sheetjs.com` (réseau bloqué), installer pour la vérification sans `xlsx` du
CDN puis `npm install --no-save xlsx@0.18.5`, et remettre `package.json` tel quel (`git checkout package.json`).

**Si une vérification échoue et qu'on ne sait pas la corriger, ne rien pousser** : expliquer ce qui bloque.
Un build cassé sur `main` casse l'appli de tout le monde.

## 5. Commiter et pousser sur `main`

- Vérifier l'identité git (`git config user.name` et `user.email` non vides, adresse « noreply »), sinon Vercel
  bloque le déploiement.
- Ne commiter que les fichiers de la fonctionnalité (jamais `.env*`, ni `package.json` modifié pour l'étape 4).
- Un message de commit en français qui dit ce que l'utilisateur gagne.

```bash
git push origin main
```

Si le push est refusé parce que `main` a bougé : `git pull --no-rebase origin main`, refaire l'étape 4, puis
repousser. Jamais de `--force` sur `main`.

## 6. Vérifier la mise en ligne

Avec `gh` disponible : `gh api repos/<propriétaire>/<dépôt>/commits/<sha>/status --jq .state` jusqu'à
`success` ou `failure` (quelques minutes au plus). `failure` = le déploiement a échoué : le dire tout de suite
et proposer la correction.

## 7. Compte rendu

En français simple, pour quelqu'un qui n'est pas développeur : ce qui a été ajouté, où le trouver dans
l'appli, ce qui a été testé, le résultat du déploiement, et ce qui reste éventuellement à surveiller.

## Quand s'arrêter et demander quand même

Même avec cette commande, demander avant : une migration Supabase ou une fonction Edge à déployer, une clé
ou un secret, une suppression ou un renommage de données déjà enregistrées chez les utilisateurs. Ces actions
sont réservées à l'adulte responsable des comptes (voir `CLAUDE.md`).
