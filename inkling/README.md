# Routeur local Qwen (add-on optionnel)

Ce répertoire conserve ses noms historiques `inkling-*` et `INKLING_*`, mais le
modèle livré par défaut est maintenant **Qwen3.5-4B Q4_K_M**, servi par
llama.cpp/Vulkan avec **32 768 tokens de contexte**. L'extension route les
petites questions et les lectures simples vers ce serveur local, puis rend la
session au modèle précédent. Elle reste volontairement hors de `pi.extensions`
pour ne rien faire sur une machine sans serveur local.

## Configuration mesurée

Machine de référence : GTX 1050 Ti 4 Go, i5-8300H, 15 Go de RAM, llama.cpp
b12674/Vulkan.

- GGUF : [`Qwen3.5-4B-Q4_K_M.gguf`](https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF),
  3,03 Go ;
- contexte réellement servi : **32 768 tokens** ;
- VRAM à 32k : environ **3 552 MiB** ;
- génération : environ **20 tokens/s** ;
- cache KV : `q8_0` ;
- thinking désactivé : il se prolongeait excessivement dans les tests ;
- une requête de 27 574 tokens a réussi, mais son préremplissage a pris 319 s.

Les résultats détaillés et les limites de qualité sont dans
[`qwen3.5-benchmark.md`](qwen3.5-benchmark.md). Qwen n'est pas meilleur sur
chaque tâche : Inkling a mieux réussi le petit test Python comparatif. Le choix
retenu privilégie le contexte, la vitesse et les appels d'outils.

## Installation

1. Télécharger le modèle :

   ```bash
   mkdir -p /data/llm/qwen
   curl -L --continue-at - \
     -o /data/llm/qwen/Qwen3.5-4B-Q4_K_M.gguf \
     https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF/resolve/main/Qwen3.5-4B-Q4_K_M.gguf
   ```

2. Copier `scripts/start-inkling-server.sh` et
   `scripts/stop-inkling-server.sh` dans `/data/llm/scripts/`, ou définir
   `INKLING_START_SCRIPT` et `INKLING_STOP_SCRIPT`.
3. Ajouter le provider de [`models.json.example`](models.json.example) à
   `~/.pi/agent/models.json` : `qwen-local/qwen3.5-4b-q4_k_m`, avec
   `contextWindow: 32768` et `maxTokens: 4096`.
4. Copier `inkling-auto-router.ts` dans `~/.pi/agent/extensions/`, puis `/reload`.
5. Option recommandée dans `settings.json` :

   ```json
   {
     "compaction": {
       "modelOverrides": {
         "qwen-local/qwen3.5-4b-q4_k_m": {
           "reserveTokens": 6000,
           "keepRecentTokens": 12000
         }
       }
     }
   }
   ```

`/local:start` démarre le serveur, `/local:stop` l'arrête et `/local:status`
affiche son état. Ce sont trois commandes pi distinctes, sans argument. Les chemins, le port et le contexte restent configurables
avec les variables `INKLING_*` documentées dans les scripts.

Le démarrage est **explicitement manuel** (`AUTO_START = false` dans
l'extension) : une requête simple ne lance jamais le serveur en arrière-plan,
et une session restaurée sur le modèle local ne le relance pas non plus. Une
sélection manuelle du modèle dans `/model` attend le serveur, elle, par dessin.
Repasser `AUTO_START` à `true` rétablit le préchauffage automatique.

Attention : le `reasoning` doit rester désactivé des **deux** côtés —
`--reasoning off` dans le script *et* `reasoning: false` /
`enable_thinking: false` dans `models.json`. Un `models.json` qui réactive
`enable_thinking` alors que le serveur est en non-thinking reproduit exactement
la boucle de raisonnement et les réponses tronquées mesurées dans le benchmark.

## Routage et outils

Pendant un tour local, le loadout est réduit aux quatre outils intégrés `read`,
`bash`, `edit`, `write`, et le bloc `<available_skills>` est vidé. Le modèle et
les outils précédents sont restaurés à la fin du tour, y compris après un
changement manuel de modèle.

`isSimplePrompt()` accepte les petites questions et les lectures courtes comme
« lis le fichier README.md ». Les demandes d'écriture, d'édition, de build et
les tâches de code restent sur le modèle cloud : le routage automatique ne fait
pas de ce petit modèle un agent de développement complet.

Avant le routage, `contextFitsInkling()` estime le prompt local, l'historique et
la nouvelle demande. Le plafond par défaut est
`INKLING_MAX_REQUEST_TOKENS=24000`, sous la fenêtre de 32 768 tokens afin de
laisser la sortie et une marge tokenizer. Pendant un tour local, le hook
`context` supprime les messages les plus anciens si un résultat d'outil dépasse
le budget ; une tranche ne commence jamais sur un `toolResult` orphelin.

## Retour à Inkling

Le GGUF Inkling n'est pas supprimé. Les sauvegardes de la machine de référence
sont :

- `~/.pi/agent/models.json.before-qwen` ;
- `~/.pi/agent/settings.json.before-qwen` ;
- `/data/llm/scripts/start-inkling-server.sh.before-qwen`.

Pour un autre déploiement, il suffit de remettre l'ancien provider et les anciens
scripts, puis de restaurer les valeurs `INKLING_PROVIDER`,
`INKLING_MODEL_ID` et `INKLING_MAX_REQUEST_TOKENS=4500` si nécessaire.

## Recherches associées

- [`qwen3.5-benchmark.md`](qwen3.5-benchmark.md) : mesures et décision ;
- [`modele-contexte-recherche.md`](modele-contexte-recherche.md) : comparaison
  des modèles et calculs mémoire ;
- [`magnitude-context-research.md`](magnitude-context-research.md) : pourquoi
  Magnitude ne peut pas exécuter l'ancien GGUF Inkling.
