# Test local Qwen3.5-4B contre Inkling 2 Mini

Test effectué le 25 novembre 2026 sur la GTX 1050 Ti 4 Go, i5-8300H et llama.cpp b12674/Vulkan. Fichier testé : `Qwen3.5-4B-Q4_K_M.gguf`, 3 032 091 584 octets, téléchargé depuis `ggml-org/Qwen3.5-4B-GGUF`.

## Résultats mesurés

| Test | Qwen3.5-4B Q4_K_M | Inkling 2 Mini IQ1_M |
|---|---|---|
| Chargement | 16 384 et **32 768 tokens** | 6 144 tokens ; 8 192 échoue |
| VRAM à 32k | **3 552 MiB** | 3 992 MiB à 6 144 |
| Génération | environ **20 tokens/s** | environ **3–4 tokens/s** |
| Appel `read` | chemin et JSON corrects | outil appelé, JSON du chemin malformé |
| Réponse après résultat `read` | `QUEN-16384-OK` | `QUEN-16384-OK` |
| Récupération à 9 504 tokens | `VIOLET-7319`, correct | impossible, hors fenêtre |
| Récupération à 27 574 tokens | `ORANGE-32K-8472`, correct | impossible, hors fenêtre |
| Petit test Python, non-thinking | incorrect : `set` sur éléments non hachables | correct |
| Petit test Python, thinking | raisonnement correct mais réponse tronquée à 2 200 tokens | correct en 958 tokens / 292,6 s |

Le long test 32k a pris **318,65 s**, principalement pour le préremplissage de 27 574 tokens. Une grande fenêtre ne signifie donc pas une requête longue instantanée.

Le thinking de Qwen boucle ou se prolonge excessivement sur les petites consignes françaises testées. La configuration retenue le désactive (`--reasoning off` et `enable_thinking: false`). Qwen non-thinking reste moins fiable qu'Inkling sur le petit test de code ; il n'est pas universellement meilleur.

## Décision

Qwen remplace Inkling pour le routage local et les outils de base : il apporte une fenêtre réelle de 32k, des appels d'outils mieux formés et une génération nettement plus rapide. Le GGUF Inkling et les sauvegardes de configuration sont conservés pour retour arrière.

Validation de bout en bout avec le binaire pi :

```text
pi --provider qwen-local --model qwen3.5-4b-q4_k_m --tools read ...
→ VALIDATION_PI_QWEN_32768
```

Le serveur lancé par le script installé rapporte `n_ctx_slot = 32768`. Le modèle actif est `qwen-local/qwen3.5-4b-q4_k_m`, avec `maxTokens: 4096`, KV `q8_0` et non-thinking. Le plafond du routeur est porté à 24 000 tokens et l'override de compaction à `reserveTokens: 6000`, `keepRecentTokens: 12000`.

## Sauvegardes pour retour arrière

- `~/.pi/agent/models.json.before-qwen`
- `~/.pi/agent/settings.json.before-qwen`
- `/data/llm/scripts/start-inkling-server.sh.before-qwen`
- `/data/llm/inkling/Inkling-2-Mini-AD-IQ1_M.gguf`
