# Agents Doubles

Jeu de mots en deux équipes, en français ou en arabe, pour 4 à 16 joueurs, chacun sur son téléphone.
Chaque chef voit la couleur des 25 mots et donne un indice d'un seul mot avec un nombre ; ses agents
touchent les mots qu'ils pensent être les leurs. Le mot assassin fait perdre la partie sur-le-champ.

Projet personnel, gratuit et non commercial, sans lien avec un éditeur de jeux.

## Lancer en local

```
npm install
npm start        # http://localhost:3000
npm test
```

## Architecture

- `src/game/engine.js` : règles pures (grille, indices, révélations, victoire) — testées sans réseau.
- `src/game/words.js` : listes de mots français et arabes (arabe standard).
- `src/rooms/roomService.js` : salles, équipes, chefs, scores ; `viewFor` ne montre la clé qu'aux chefs.
- `src/transport/` : événements Socket.io et validation des entrées.
- `public/` : client sans build (HTML, CSS, JS) ; `i18n.js` contient tous les textes FR/AR, l'interface passe en RTL en arabe.
- `public/analytics.js` : mesure d'audience Google Analytics, chargée seulement après accord du visiteur.

Logs JSON structurés, `/healthz` pour vérifier qu'aucune partie n'est en cours avant un redéploiement.

## Déploiement

Render (offre gratuite) via `render.yaml`. Pousser sur GitHub ne redéploie pas : « Manual Deploy → Deploy latest commit ».
