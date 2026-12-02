# Routeur pour modèle local (add-on optionnel)

L'extension route les petites questions et les lectures simples vers **un
serveur llama.cpp local**, puis rend la session au modèle précédent — mais
uniquement quand le modèle sélectionné est le modèle virtuel d'auto-route
(`auto/auto`). Un modèle choisi à la main dans `/model` est toujours respecté :
le routeur local ne s'en mêle jamais. Aucun nom de modèle ni de provider n'est
imposé : la configuration livrée (Qwen3.5-4B à
32k) est un exemple mesuré, pas une contrainte. Elle reste volontairement hors
de `pi.extensions` pour ne rien faire sur une machine sans serveur local.

## Configuration de référence (mesurée)

Machine : GTX 1050 Ti 4 Go, i5-8300H, 15 Go de RAM, llama.cpp b12674/Vulkan.

- GGUF : [`Qwen3.5-4B-Q4_K_M.gguf`](https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF),
  3,03 Go ;
- contexte servi : **32 768 tokens** ;
- VRAM à 32k : environ **3 552 MiB** ;
- génération : environ **20 tokens/s** ;
- cache KV : `q8_0` ;
- thinking désactivé : il se prolongeait excessivement dans les tests ;
- une requête de 27 574 tokens a réussi, mais son préremplissage a pris 319 s.

Les résultats détaillés et les limites de qualité sont dans
[`qwen3.5-benchmark.md`](qwen3.5-benchmark.md). Qwen n'est pas meilleur sur
chaque tâche : l'ancien Inkling a mieux réussi le petit test Python comparatif.
Le choix retenu privilégie le contexte, la vitesse et les appels d'outils — un
autre modèle peut être meilleur sur ton usage.

## Installation

1. Choisir un GGUF compatible avec ton build llama.cpp et le télécharger. Pour
   reproduire la configuration mesurée :

   ```bash
   mkdir -p /data/llm/qwen
   curl -L --continue-at - \
     -o /data/llm/qwen/Qwen3.5-4B-Q4_K_M.gguf \
     https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF/resolve/main/Qwen3.5-4B-Q4_K_M.gguf
   ```

2. Copier `scripts/start-local-server.sh` et `scripts/stop-local-server.sh`
   dans `/data/llm/scripts/`, ou définir `LOCAL_START_SCRIPT` et
   `LOCAL_STOP_SCRIPT`.
3. Ajouter un provider pointant sur ton serveur dans
   `~/.pi/agent/models.json` — voir [`models.json.example`](models.json.example)
   pour l'exemple Qwen (`contextWindow: 32768`, `maxTokens: 4096`). Le plafond
   `LOCAL_MAX_REQUEST_TOKENS` doit rester sous la fenêtre déclarée.
4. Copier `local-model-router.ts` dans `~/.pi/agent/extensions/`, puis `/reload`.
5. Si le provider n'est pas `qwen-local/qwen3.5-4b-q4_k_m`, définir :

   ```sh
   export LOCAL_PROVIDER=mon-local
   export LOCAL_MODEL_ID=mon-modele-q4
   export LOCAL_MAX_REQUEST_TOKENS=24000   # à adapter à ta fenêtre réelle
   ```

   Option recommandée dans `settings.json` (à adapter à ta fenêtre) :

   ```json
   {
     "compaction": {
       "modelOverrides": {
         "mon-local/mon-modele-q4": { "reserveTokens": 6000, "keepRecentTokens": 12000 }
       }
     }
   }
   ```

`/local:start` démarre le serveur, `/local:stop` l'arrête et `/local:status`
affiche son état. Les chemins, le port et le contexte sont configurables avec
les variables `LOCAL_*` documentées dans les scripts. **Les anciennes variables
`INKLING_*` restent acceptées comme alias** si tu as une installation
précédente : `LOCAL_*` gagne quand les deux sont définies.

Le démarrage est **explicitement manuel** (`AUTO_START = false` dans
l'extension) : une requête simple ne lance jamais le serveur en arrière-plan,
et une session restaurée sur le modèle local ne le relance pas non plus. Une
sélection manuelle du modèle dans `/model` attend le serveur, elle, par dessin.
Repasser `AUTO_START` à `true` rétablit le préchauffage automatique.

Attention : le `reasoning` doit être cohérent des **deux** côtés — le flag du
script et `reasoning` / `enable_thinking` dans `models.json`. Un `models.json`
qui réactive `enable_thinking` alors que le serveur tourne en non-thinking
reproduit la boucle de raisonnement et les réponses tronquées mesurées dans le
benchmark.

## Routage et outils

Pendant un tour local, le loadout est réduit aux quatre outils intégrés `read`,
`bash`, `edit`, `write`, et le bloc `<available_skills>` est vidé. Le modèle et
les outils précédents sont restaurés à la fin du tour, y compris après un
changement manuel de modèle. Si ton modèle local a une fenêtre plus grande, tu
peux élargir `BASE_TOOLS` dans l'extension.

`isSimplePrompt()` accepte les petites questions et les lectures courtes comme
« lis le fichier README.md ». Les demandes d'écriture, d'édition, de build et
les tâches de code restent sur le modèle cloud : le routage automatique ne fait
pas de ce petit modèle un agent de développement complet.

Avant le routage, `contextFitsLocal()` estime le prompt local, l'historique et
la nouvelle demande. Le plafond par défaut est `LOCAL_MAX_REQUEST_TOKENS=24000`,
sous la fenêtre de 32 768 tokens afin de laisser la sortie et une marge
tokenizer. Pendant un tour local, le hook `context` supprime les messages les
plus anciens si un résultat d'outil dépasse le budget ; une tranche ne commence
jamais sur un `toolResult` orphelin.

## Migration depuis l'ancien add-on

Les fichiers `inkling/`, `inkling-auto-router.ts` et `start-inkling-server.sh`
n'existent plus. Renomme-les selon le tableau :

| ancien | nouveau |
|---|---|
| `inkling/` | `local-model/` |
| `inkling-auto-router.ts` | `local-model-router.ts` |
| `start-inkling-server.sh` | `start-local-server.sh` |
| `stop-inkling-server.sh` | `stop-local-server.sh` |
| `/inkling` | `/local:start`, `/local:stop`, `/local:status` |
| `INKLING_*` | `LOCAL_*` (les anciens noms marchent encore) |

Les sauvegardes de la machine de référence restent en place pour retour
arrière : `~/.pi/agent/models.json.before-qwen`,
`~/.pi/agent/settings.json.before-qwen`,
`/data/llm/scripts/start-inkling-server.sh.before-qwen`, et le GGUF Inkling
d'origine.

## Recherches associées

- [`qwen3.5-benchmark.md`](qwen3.5-benchmark.md) : mesures et décision ;
- [`modele-contexte-recherche.md`](modele-contexte-recherche.md) : comparaison
  des modèles et calculs mémoire ;
- [`magnitude-context-research.md`](magnitude-context-research.md) : pourquoi
  Magnitude ne peut pas exécuter l'ancien GGUF Inkling.
