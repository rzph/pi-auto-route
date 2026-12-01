# Un modèle local avec 16k ou 32k de contexte sur cette machine

Recherche effectuée le **25 novembre 2026**, en lecture seule. Aucun modèle n’a été téléchargé ou lancé, rien n’a été installé, et aucune configuration n’a été modifiée. Les seules écritures sont ce rapport.

## Verdict et recommandation

**Le meilleur candidat est Qwen3.5-4B en GGUF `Q4_K_M`, avec le `llama-server` Vulkan déjà installé, en commençant à 16 384 tokens de contexte et un cache KV `q8_0`.**

- **Fichier exact :** `Qwen3.5-4B-Q4_K_M.gguf`
- **Source primaire :** [`ggml-org/Qwen3.5-4B-GGUF`](https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF), le dépôt de l’organisation llama.cpp, converti depuis [`Qwen/Qwen3.5-4B`](https://huggingface.co/Qwen/Qwen3.5-4B). Le [journal de conversion](https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF/blob/8d43d974efc48399cb58957ad49c8b26bf5a109c/convert.log#L1664-L1711) confirme l’architecture `qwen35`, les 32 couches, le contexte 262 144 et le template d’outils ; le [`.src_sha`](https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF/blob/8d43d974efc48399cb58957ad49c8b26bf5a109c/.src_sha) pointe vers la révision Qwen `851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a`.
- **Taille :** **3 032 091 584 octets**, soit 3,032 Go décimaux ou **2 891,63 Mio / 2,824 Gio**, relevée dans l’[API Hugging Face avec `blobs=true`](https://huggingface.co/api/models/ggml-org/Qwen3.5-4B-GGUF?blobs=true).
- **Contexte de départ :** **16 384 tokens**, une seule séquence, sans projecteur multimodal ni tête MTP.
- **Pourquoi ce modèle :** seules **8 de ses 32 couches** utilisent l’attention pleine ; les 24 autres sont des Gated DeltaNet. Son KV est donc **4,5 fois plus petit** que celui de Qwen3-4B/8B à contexte égal. Il est post-entraîné pour les outils et le code, sous **Apache 2.0**, et le build local b12674 contient bien l’implémentation `qwen35`.
- **16k est crédible mais pas encore mesuré ; 32k est un second essai**, probablement avec un déchargement partiel des poids en RAM. Les buffers Vulkan, le pilote Pascal et la vitesse réelle restent les inconnues décisives.

**Alternative si Qwen3.5 est trop lent :** `LFM3-1.7B-QAD-Q4_0.gguf` du dépôt officiel [`LiquidAI/LFM3-1.7B-GGUF`](https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF), à **32 768 tokens**. Il est beaucoup plus petit et entraîné pour Pi et les outils, mais Liquid **le déconseille pour le coding agentique et le raisonnement complexe** : c’est un repli de vitesse pour les appels d’outils simples, pas un équivalent qualitatif.

**Alternative de compatibilité si `qwen35` échoue sous Vulkan :** `Qwen3-4B-Q4_K_M.gguf` du dépôt officiel [`Qwen/Qwen3-4B-GGUF`](https://huggingface.co/Qwen/Qwen3-4B-GGUF), à **16 384 tokens**, avec déchargement partiel automatique. Son architecture `qwen3` est plus ancienne et simple, mais son KV beaucoup plus grand le rend moins attractif.

## 1. État réel de la machine

Relevés locaux avec `lscpu`, `free -b`, `swapon`, `nvidia-smi`, `vulkaninfo --summary`, `df`, `stat`, `find` et `llama-server --version` :

| Ressource | Relevé |
|---|---|
| CPU | Intel Core **i5-8300H**, 2,30 GHz, AVX2 ; **4 cœurs physiques / 8 threads logiques**, et non 4 threads au total |
| RAM | 16 592 330 752 octets = **15,453 Gio** ; **6,257 Gio disponibles** à l’instant du relevé |
| Swap | zram, **15,452 Gio**, presque entièrement libre |
| GPU | NVIDIA GeForce **GTX 1050 Ti**, Pascal, compute capability 6.1 |
| VRAM | **4 096 Mio** ; **4 024 Mio libres** pendant le relevé, aucun serveur LLM actif |
| Vulkan | NVIDIA = **GPU1**, Intel UHD 630 = GPU0 ; pilote NVIDIA 580.196.07, Vulkan 1.4 |
| SSD `/data` | **587,776 Gio libres** |
| llama.cpp | `/data/llm/llama.cpp/llama-b12674`, build **12674**, commit [`fd24ee26ade8e39a1722aac1b08976fec29f5e17`](https://github.com/ggml-org/llama.cpp/commit/fd24ee26ade8e39a1722aac1b08976fec29f5e17), Vulkan |
| GGUF présents | uniquement `/data/llm/inkling/Inkling-2-Mini-AD-IQ1_M.gguf`, **7 263 669 856 octets / 6,765 Gio** |
| État Inkling | journal `/data/llm/inkling/server.log` : `n_slots = 1`, `n_ctx_slot = 6144` ; aucun serveur en cours pendant cette recherche |

Les quantités « disponibles » de RAM et VRAM sont un instantané. L’affichage, le navigateur, Pi et les autres processus peuvent réduire la marge au moment du test. Les calculs ci-dessous ne transforment pas la RAM libre et la VRAM en une mémoire unique : le mmap, le page cache, les copies GPU et le déchargement partiel ont des empreintes différentes.

## 2. Comparaison des modèles

### Propriétés officielles

| Modèle | Architecture et contexte natif | Outils | Licence | Appréciation pour cette machine |
|---|---|---|---|---|
| **Qwen3.5-4B** | Dense, multimodal ; 32 couches texte : **24 linéaires + 8 attention pleine** ; **262 144** | Oui, section « Agentic Usage » et template XML | **Apache 2.0** | **Meilleur compromis** : 4B, KV réduit, code et outils |
| **Qwen3-4B** | Dense texte, 36 couches GQA pleines ; **32 768** nativement, 131 072 avec YaRN | Oui, section « Agentic Use » | **Apache 2.0** | Utilisable à 16k avec déchargement prudent ; à 32k, seul le KV q4_0 reste nominalement sous 4 Gio avec les poids, mais la marge est trop faible pour le recommander |
| **Qwen3-8B** | Dense texte, 36 couches GQA pleines, 8,2 Md paramètres ; **32 768**, 131 072 avec YaRN | Oui | **Apache 2.0** | Poids Q4 déjà supérieurs à la VRAM ; déchargement et lenteur probables |
| **LFM3-1.7B** | 24 couches : 13 convolutions, 5 attention glissante, 6 globales ; **262 144** | Oui, entraîné notamment pour **Pi** | **LFM Open License 1.0**, pas Apache | Excellent repli de vitesse ; déconseillé par l’éditeur pour coding agentique/raisonnement complexe |

Sources primaires :

- [fiche Qwen3.5-4B](https://huggingface.co/Qwen/Qwen3.5-4B/blob/851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a/README.md) et [configuration](https://huggingface.co/Qwen/Qwen3.5-4B/blob/851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a/config.json) ; la disposition `8 × (3 DeltaNet + 1 attention)` y est explicite. Qwen recommande néanmoins 128k pour préserver au mieux le raisonnement long : 16k/32k sont natifs, mais pas son optimum qualitatif.
- [fiche Qwen3-4B](https://huggingface.co/Qwen/Qwen3-4B/blob/1cfa9a7208912126459214e8b04321603b3df60c/README.md), [configuration](https://huggingface.co/Qwen/Qwen3-4B/blob/1cfa9a7208912126459214e8b04321603b3df60c/config.json) ; [fiche Qwen3-8B](https://huggingface.co/Qwen/Qwen3-8B/blob/b968826d9c46dd6066d109eabc6255188de91218/README.md), [configuration](https://huggingface.co/Qwen/Qwen3-8B/blob/b968826d9c46dd6066d109eabc6255188de91218/config.json). Le `max_position_embeddings=40960` de Qwen3 comprend la réserve de sortie ; la fenêtre conversationnelle native annoncée est bien 32 768, donc 32k ne demande pas YaRN.
- [fiche LFM3-1.7B, lignes 47–101](https://huggingface.co/LiquidAI/LFM3-1.7B/blob/main/README.md#model-details), [configuration](https://huggingface.co/LiquidAI/LFM3-1.7B/blob/main/config.json), [licence](https://huggingface.co/LiquidAI/LFM3-1.7B/blob/main/LICENSE).

### GGUF effectivement téléchargeables et tailles

Les tailles ci-dessous sont des octets relevés par l’API Hugging Face, puis convertis en Mio/Gio (`1 Mio = 2^20` octets).

| Modèle et dépôt primaire | Quantifications principales disponibles |
|---|---|
| **Qwen3.5-4B**, [`ggml-org/Qwen3.5-4B-GGUF`](https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF/tree/8d43d974efc48399cb58957ad49c8b26bf5a109c) | `Q4_K_M` **2 891,63 Mio** ; `Q8_0` 4 274,75 Mio ; `BF16` 8 034,13 Mio. Projecteurs `mmproj` et fichiers MTP séparés, inutiles ici |
| **Qwen3-4B**, [`Qwen/Qwen3-4B-GGUF`](https://huggingface.co/Qwen/Qwen3-4B-GGUF/tree/bc640142c66e1fdd12af0bd68f40445458f3869b) | `Q4_K_M` **2 381,59 Mio** ; `Q5_0` 2 692,90 ; `Q5_K_M` 2 755,65 ; `Q6_K` 3 153,10 ; `Q8_0` 4 082,11 Mio |
| **Qwen3-8B**, [`Qwen/Qwen3-8B-GGUF`](https://huggingface.co/Qwen/Qwen3-8B-GGUF/tree/7c41481f57cb95916b40956ab2f0b139b296d974) | `Q4_K_M` **4 794,87 Mio** ; `Q5_0` 5 455,74 ; `Q5_K_M` 5 580,06 ; `Q6_K` 6 414,32 ; `Q8_0` 8 306,04 Mio |
| **LFM3-1.7B**, [`LiquidAI/LFM3-1.7B-GGUF`](https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/tree/cd0c74c575b5c416f3011b5b4c298077f26ca8c2) | `QAD-Q4_0` **1 000,99 Mio** ; `Q4_K_M` 1 048,60 ; `Q5_K_M` 1 200,50 ; `Q6_K` 1 361,37 ; `Q8_0` 1 760,77 ; `BF16/F16` 3 306,05 Mio ; NVFP4 existe mais vise Blackwell, pas Pascal |

API de tailles : [Qwen3.5-4B](https://huggingface.co/api/models/ggml-org/Qwen3.5-4B-GGUF?blobs=true), [Qwen3-4B](https://huggingface.co/api/models/Qwen/Qwen3-4B-GGUF?blobs=true), [Qwen3-8B](https://huggingface.co/api/models/Qwen/Qwen3-8B-GGUF?blobs=true), [LFM3-1.7B](https://huggingface.co/api/models/LiquidAI/LFM3-1.7B-GGUF?blobs=true).

Le dépôt `Qwen/Qwen3.5-4B-GGUF` n’est pas public dans l’état consulté. **La source primaire retenue est donc `ggml-org`, pas Qwen ni une conversion communautaire.** Le Q8_0 de Qwen3.5 dépasse déjà 4 Gio avant le KV : le Q4_K_M est le seul choix officiel llama.cpp raisonnable pour un essai majoritairement GPU.

## 3. Calcul prudent des caches et de la mémoire

### Formule KV

Pour une séquence et les couches à attention pleine :

```text
KV = tokens × couches_attention × têtes_KV × dimension_tête
     × 2 (K et V) × octets_par_élément
```

- K et V sont **F16 par défaut** dans `llama-server`, modifiables par `-ctk` et `-ctv` : [documentation serveur, lignes 71–72](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/tools/server/README.md#L71-L72).
- F16 = 2 octets/élément.
- `q8_0` = 32 valeurs int8 + un delta F16, donc **34 octets pour 32 éléments** : [`block_q8_0`](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/ggml/src/ggml-common.h#L252-L256).
- `q4_0` = 16 octets de nibbles + un delta F16, donc **18 octets pour 32 éléments** : [`block_q4_0`](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/ggml/src/ggml-common.h#L196-L199).
- Pour Qwen3.5, le KV ne concerne que **8 couches × 4 têtes × 256**. Pour Qwen3-4B/8B : **36 × 8 × 128**.

### KV seul, en Mio

| Modèle | F16 16k | F16 32k | `q8_0` 16k | `q8_0` 32k | `q4_0` 16k | `q4_0` 32k |
|---|---:|---:|---:|---:|---:|---:|
| **Qwen3.5-4B** | **512** | **1 024** | **272** | **544** | 144 | 288 |
| **Qwen3-4B** | 2 304 | 4 608 | 1 224 | 2 448 | 648 | 1 296 |
| **Qwen3-8B** | 2 304 | 4 608 | 1 224 | 2 448 | 648 | 1 296 |

Ces valeurs sont les données brutes du KV : alignements, buffers de calcul, séquences supplémentaires et états récurrents ne sont pas inclus.

### Poids Q4_K_M + KV, en Mio

| Modèle | F16 16k | F16 32k | `q8_0` 16k | `q8_0` 32k |
|---|---:|---:|---:|---:|
| **Qwen3.5-4B** | **3 403,63** | **3 915,63** | **3 163,63** | **3 435,63** |
| **Qwen3-4B** | 4 685,59 | 6 989,59 | 3 605,59 | 4 829,59 |
| **Qwen3-8B** | 7 098,87 | 9 402,87 | 6 018,87 | 7 242,87 |

Conséquences directes :

- **Qwen3-4B à 16k F16 ne tient pas entièrement en VRAM.** À 16k q8, il ne reste que 490,41 Mio avant tout buffer : il faut partir sur `--fit` et un déchargement partiel, pas promettre un full GPU. À 32k, même q8 dépasse la VRAM.
- **Qwen3-8B dépasse la VRAM avec les seuls poids Q4_K_M.** Les 15 Gio de RAM permettent d’envisager un essai CPU/partiel, mais pas d’en attendre une bonne vitesse sur un i5-8300H.
- `q4_0` réduit encore le KV, mais llama.cpp avertit que les quantifications KV extrêmes, notamment `-ctk q4_0`, peuvent **dégrader fortement le tool calling** : [avertissement officiel, lignes 333–334](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/docs/function-calling.md#L333-L334). Il n’est donc pas retenu pour le réglage principal.

### État récurrent de Qwen3.5 : à ajouter au KV

Le KV seul ne suffit pas pour Qwen3.5. Le code alloue R et S en **F32** pour les couches récurrentes : [`llama-model.cpp`, lignes 3503–3510](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/src/llama-model.cpp#L3503-L3510). Les dimensions sont définies dans [`llama-hparams.cpp`, lignes 236–273](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/src/llama-hparams.cpp#L236-L273).

Avec les valeurs du GGUF (`conv_kernel=4`, `inner_size=4096`, `group_count=16`, `state_size=128`) et 24 couches :

```text
R par couche = (4 - 1) × (4096 + 2 × 16 × 128) = 24 576 éléments
S par couche = 128 × 4096 = 524 288 éléments
24 × (24 576 + 524 288) × 4 octets
= 52 690 944 octets = 50,25 Mio
```

C’est le calcul pour **une cellule, sans snapshot de rollback** (`n_rs_seq=0` par défaut) ; l’allocation est visible dans [`llama-memory-recurrent.cpp`, lignes 102–108](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/src/llama-memory-recurrent.cpp#L102-L108). Il faut vérifier le journal réel, car les allocations annexes ne sont pas couvertes par ce calcul.

### Sous-total Qwen3.5 Q4_K_M + KV + état R/S, une séquence

| Contexte | Type KV | Sous-total | Marge brute sous 4 096 Mio |
|---:|---|---:|---:|
| 16 384 | F16 | 3 453,88 Mio | 642,12 Mio |
| **16 384** | **`q8_0`** | **3 213,88 Mio** | **882,12 Mio** |
| 32 768 | F16 | 3 965,88 Mio | 130,12 Mio |
| **32 768** | **`q8_0`** | **3 485,88 Mio** | **610,12 Mio** |

**Cette marge n’est pas de la mémoire libre garantie.** Elle doit encore absorber le buffer de calcul Vulkan, les allocations hôte/device, le pilote et l’affichage. À 32k F16, le full GPU est à écarter ; à 32k q8, `--fit` devra vraisemblablement réduire le nombre de couches en VRAM. Le SSD ne rend pas ces allocations gratuites.

### Alternative LFM3 à 32k

La configuration LFM3 donne 6 couches globales × 4 têtes KV × 128, et 5 couches glissantes de fenêtre 256. Avec le comportement par défaut `--swa-full false` ([option serveur](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/tools/server/README.md)) :

```text
KV global F16 à 32k = 6 × 4 × 128 × 2 × 2 × 32768 = 384 Mio
KV glissant F16     = 5 × 4 × 128 × 2 × 2 × 256   = 2,5 Mio
Poids QAD-Q4_0 + KV = 1 000,99 + 386,5 = 1 387,49 Mio
```

Même en ajoutant les états de convolution et les buffers, l’enveloppe est très inférieure à celle de Qwen. Ce calcul dépend bien du cache SWA limité ; `--swa-full` changerait le calcul. Liquid publie des mesures à 32k sous llama.cpp/Vulkan sur d’autres GPU ([protocole officiel](https://huggingface.co/LiquidAI/LFM3-1.7B/blob/main/README.md#edge-inference)), mais **aucune vitesse n’est extrapolée ici vers Pascal**.

## 4. Support des outils et du build local

### Qwen3.5 et Qwen3

- Qwen documente l’usage agentique et les appels d’outils pour [Qwen3.5-4B](https://huggingface.co/Qwen/Qwen3.5-4B/blob/851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a/README.md#agentic-usage), [Qwen3-4B](https://huggingface.co/Qwen/Qwen3-4B/blob/1cfa9a7208912126459214e8b04321603b3df60c/README.md#agentic-use) et Qwen3-8B.
- Le template officiel [`Qwen3.5-4B.jinja`](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/models/templates/Qwen3.5-4B.jinja) sérialise `tools`, `tool_calls` et les réponses `tool`.
- Le parser llama.cpp reconnaît explicitement ce format pour **Qwen3.5** : [`common/chat.cpp`, lignes 1466–1473](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/common/chat.cpp#L1466-L1473) et [`common/parsers/qwen3-coder.cpp`, lignes 87–179](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/common/parsers/qwen3-coder.cpp#L87-L179).
- `llama-server` expose le function calling OpenAI avec `--jinja` : [documentation officielle](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/docs/function-calling.md#L1-L25).
- Le code `qwen35` du build exact est disponible dans [`src/models/qwen35.cpp`](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/src/models/qwen35.cpp). L’inspection locale de `libllama.so` retrouve `llama_model_qwen35`, `qwen35`, `GATED_DELTA_NET` et les sources de chemin `/src/models/qwen35.cpp`. La [matrice Vulkan](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/docs/ops/Vulkan.csv) marque `GATED_DELTA_NET` comme pris en charge et contient un cas FlashAttention `hsk=hsv=256`, `kv=16384`. C’est un bon signal logiciel, **pas une certification de la GTX 1050 Ti**.

### LFM3

- La [fiche GGUF officielle](https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/blob/cd0c74c575b5c416f3011b5b4c298077f26ca8c2/README.md#use-with-llamacpp) exige **b11960 ou plus récent** ; b12674 satisfait cette borne et contient localement `llama_model_lfm3`.
- Le [format d’appel d’outils](https://huggingface.co/LiquidAI/LFM3-1.7B/blob/main/README.md) est le même XML `<tool_call><function=...><parameter=...>` que celui géré par le parser spécialisé. Cela reste à vérifier avec les quatre outils réels de Pi.

## 5. Commande indicative recommandée

Le chemin de modèle ci-dessous est **proposé**, pas un fichier déjà présent. URL directe du fichier officiel : [`Qwen3.5-4B-Q4_K_M.gguf`](https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF/resolve/8d43d974efc48399cb58957ad49c8b26bf5a109c/Qwen3.5-4B-Q4_K_M.gguf).

```bash
export LD_LIBRARY_PATH=/data/llm/llama.cpp/llama-b12674
export GGML_VK_VISIBLE_DEVICES=1

/data/llm/llama.cpp/llama-b12674/llama-server \
  -m /data/llm/qwen/Qwen3.5-4B-Q4_K_M.gguf \
  --host 127.0.0.1 --port 8080 \
  --jinja -np 1 \
  -c 16384 \
  -ngl auto --fit on --fit-target 512 \
  -b 512 -ub 256 \
  -ctk q8_0 -ctv q8_0 \
  -t 4 \
  --temp 0.6 --top-p 0.95 --top-k 20 --min-p 0
```

Raisons des réglages :

- `-np 1` évite de multiplier KV et états par séquence.
- `-ngl auto --fit on --fit-target 512` laisse llama.cpp réduire le déchargement GPU pour conserver une marge de 512 Mio ; les options sont documentées dans le [README serveur, lignes 85–91](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/tools/server/README.md#L85-L91). **Le contexte demandé doit être vérifié dans le journal, pas présumé.**
- `-b 512 -ub 256` réduit le pic de préremplissage par rapport aux défauts 2048/512, au prix possible d’un prompt plus lent.
- `-t 4` part des quatre cœurs physiques ; il faut comparer avec `-t 8`, car le meilleur réglage dépend de la part CPU effective. La [documentation performance](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/docs/development/token_generation_performance_tips.md) recommande justement de mesurer plutôt que sursaturer le CPU.
- L’échantillonnage correspond au réglage Qwen pour le **coding précis en thinking mode** : température 0,6, top-p 0,95, top-k 20. Pour du non-thinking, `--reasoning off` transmet `enable_thinking=false` ([argument officiel](https://github.com/ggml-org/llama.cpp/blob/fd24ee26ade8e39a1722aac1b08976fec29f5e17/common/arg.cpp#L3752-L3763)) ; Qwen recommande alors 0,7 / 0,8 / 20 selon la tâche.
- Ne pas ajouter `mmproj` ni MTP au premier essai : ils consommeraient respectivement environ 350–645 Mio et 416 Mio supplémentaires selon les variantes officielles. Le besoin Pi est texte + outils.

**Essai 32k :** reprendre exactement la même commande avec `-c 32768`, puis, seulement si le buffer empêche le chargement, essayer `-b 256 -ub 128`. Conserver `q8_0` au premier essai. Ne pas forcer `-ngl all` : le but est de laisser `--fit` placer une partie des poids en RAM si nécessaire.

### Commande de l’alternative rapide LFM3

Fichier exact : [`LFM3-1.7B-QAD-Q4_0.gguf`](https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/resolve/cd0c74c575b5c416f3011b5b4c298077f26ca8c2/LFM3-1.7B-QAD-Q4_0.gguf), **1 049 615 680 octets**.

```bash
export LD_LIBRARY_PATH=/data/llm/llama.cpp/llama-b12674
export GGML_VK_VISIBLE_DEVICES=1

/data/llm/llama.cpp/llama-b12674/llama-server \
  -m /data/llm/lfm3/LFM3-1.7B-QAD-Q4_0.gguf \
  --host 127.0.0.1 --port 8080 \
  --jinja -np 1 -c 32768 \
  -ngl auto --fit on --fit-target 512 \
  -b 512 -ub 256 -ctk f16 -ctv f16 -t 4 \
  --temp 0.1 --top-k 50 --repeat-penalty 1.1
```

Ce réglage reprend l’échantillonnage officiel LFM3. Le QAD-Q4_0 est un checkpoint entraîné pour récupérer la perte de quantification, [explication de l’éditeur](https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/blob/cd0c74c575b5c416f3011b5b4c298077f26ca8c2/README.md#qad-q4_0-gguf).

## 6. Intégration à Pi : limites à aligner lors de l’essai

Aucun fichier Pi n’a été changé. Pour un essai ultérieur :

1. Exposer `http://127.0.0.1:8080/v1` en `openai-completions`, avec `input: ["text"]`, coût zéro et `reasoning: true` pour Qwen3.5.
2. Faire correspondre `contextWindow` à `-c` (**16 384**, puis 32 768 seulement si le test réussit) et commencer avec `maxTokens` autour de **2 048–4 096** selon le thinking. Le `-c` couvre **entrée + sortie**, pas seulement le prompt.
3. Conserver `--jinja` et vérifier de vrais `tool_calls`, pas seulement une réponse conversationnelle. Tester `read`, `bash`, `edit`, `write`, puis un résultat d’outil long et un second appel.
4. Adapter les plafonds du routeur et de compaction au nouveau modèle. Les valeurs Inkling actuelles — `maxTokens: 1300`, garde 4 500, `reserveTokens: 1600`, `keepRecentTokens: 1500` — sont conçues pour 6 144 et ne doivent pas être copiées aveuglément. La réserve Pi de 4 096 tokens mentionnée dans le README local reste importante à 16k : avec le loadout complet d’environ 8,5k tokens, l’historique disponible reste limité ; **32k est donc la cible réellement confortable pour Pi**, si la mémoire et la vitesse suivent.
5. Ne pas faire passer Qwen3.5 pour un simple remplacement de nom de fichier Inkling : architecture, reasoning, outils et paramètres d’échantillonnage diffèrent.

## 7. Autres options écartées

- **Qwen3.5-9B** est meilleur sur plusieurs benchmarks officiels, mais ses poids BF16 représentent environ 19,3 Go et aucun GGUF public `Qwen`/`ggml-org` n’a été trouvé lors de la recherche. Même en Q4 communautaire, il doublerait environ les octets lus par token et imposerait davantage de déchargement : ce n’est pas le meilleur choix concret pour cette machine.
- **Qwen3-4B-Instruct-2507** offre un contexte natif 262 144 et de meilleurs résultats que l’ancien Qwen3-4B, mais conserve exactement les mêmes 36 couches, 8 têtes KV et head_dim 128 ([config officielle](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507/blob/main/config.json)). Aucun dépôt GGUF officiel Qwen/ggml-org public n’a été trouvé : il n’apporte donc aucun avantage mémoire ici.
- **Gemma 4 12B QAT Q4_0** est publié directement par Google dans [`google/gemma-4-12B-it-qat-q4_0-gguf`](https://huggingface.co/google/gemma-4-12B-it-qat-q4_0-gguf), avec outils et contexte 256k, mais le seul fichier texte fait **6 975 879 296 octets / 6,497 Gio** ([API](https://huggingface.co/api/models/google/gemma-4-12B-it-qat-q4_0-gguf?blobs=true)). C’est une option qualité à tester sur CPU/partiel si Qwen3.5 déçoit, pas une meilleure réponse à la contrainte de vitesse/VRAM.
- **Qwen3-8B** reste un possible essai qualité en RAM, mais le rapport poids/vitesse est défavorable par rapport à Qwen3.5-4B. Ce n’est pas l’alternative recommandée.

## 8. Magnitude en solution secondaire

Magnitude progresse sur Qwen3.5, contrairement à Inkling :

- sa famille [`qwen35`](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/inference/engine/families/qwen35/src/lib.rs) reconnaît `qwen35` et `qwen35moe` ;
- son [catalogue officiel](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/inference/catalog/models.json) marque Qwen3.5-4B `supported`.

Il n’est néanmoins **pas recommandé ici** :

1. CUDA exige Ampere ou plus récent, donc pas Pascal ; la [matrice de compatibilité](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/inference/docs/compatibility.md#L26-L31) confirme ce plancher.
2. La même documentation classe les chemins Vulkan sans fp16, dont **NVIDIA Pascal/Maxwell**, comme validés hors ligne mais **pas encore exécutés sur ces appareils** ([lignes 382–386](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/inference/docs/compatibility.md#L382-L386)).
3. Le streaming VRAM/RAM/SSD mis en avant concerne surtout les **experts MoE** ; Qwen3.5-4B est dense. Il ne faut pas supposer que Magnitude lui donnera un avantage de placement par rapport au déchargement de couches déjà disponible dans llama.cpp.
4. Aucune empreinte ni mesure Qwen3.5-4B sur GTX 1050 Ti n’est fournie. Une installation et un `models show` réel seraient nécessaires avant tout verdict de faisabilité.

**Ordre rationnel : llama.cpp/Vulkan d’abord ; Magnitude seulement comme expérience secondaire.**

## 9. Ce qui reste impérativement à tester

1. **Téléchargement et intégrité du GGUF** : taille exacte, puis chargement du `Q4_K_M` par le binaire b12674. Aucun test de ce fichier n’a été fait pendant la recherche.
2. **Chargement 16k sans erreur Vulkan** : vérifier dans les logs `qwen35`, `n_ctx_slot = 16384`, le nombre réel de couches déchargées, la taille du KV, le buffer R/S attendu autour de 50,25 Mio, les buffers de calcul et l’absence de `ErrorOutOfDeviceMemory`.
3. **Empreinte réelle** : relever `nvidia-smi` et la RSS pendant chargement, préremplissage long et génération. Le sous-total théorique n’est pas une mesure.
4. **Premier prompt réellement supérieur à 6 144 tokens**, puis un prompt proche de 12–14k, avec sortie non vide et absence de NaN/erreur DeltaNet.
5. **Outils Pi de bout en bout** : appel `read`, résultat long, `bash`, `edit`/`write`, plusieurs tours, historique avec `reasoning_content`, et aucun XML brut laissé dans `content`.
6. **Qualité du KV q8_0** sur code et appels d’outils ; comparer F16 seulement si la marge le permet. Éviter q4_0 pour le KV sauf test de qualité explicite.
7. **32k** : chargement, prompt de 20–30k, quantité de couches restées en RAM, swap, latence du préremplissage et génération. Le simple démarrage du serveur ne suffit pas.
8. **Vitesse** : tokens/s en prompt et génération à 16k et 32k ; comparer `-t 4` et `-t 8`, puis différents niveaux de `-ngl` si le déchargement partiel devient le goulot. Aucune valeur de tokens/s n’est avancée sans mesure locale.
9. **Qualité du modèle** : petit scénario de modification de dépôt en français et en anglais, pas uniquement « bonjour ». Si Qwen3.5 est trop lent, mesurer LFM3 sur les mêmes appels simples tout en gardant à l’esprit sa limite éditoriale pour le coding.
10. **Pi** : aligner `contextWindow`, `maxTokens`, garde du routeur et compaction seulement après avoir mesuré la fenêtre réellement servie. Vérifier que le loadout complet et les résultats d’outils ne déclenchent ni 400 `exceed_context_size_error` ni compaction en boucle.

## Sources et révisions principales

- **Qwen3.5-4B** : modèle Qwen révision [`851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a`](https://huggingface.co/Qwen/Qwen3.5-4B/tree/851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a), GGUF ggml-org révision [`8d43d974efc48399cb58957ad49c8b26bf5a109c`](https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF/tree/8d43d974efc48399cb58957ad49c8b26bf5a109c).
- **Qwen3-4B / 8B** : fiches et configurations liées ci-dessus ; GGUF Qwen révisions [`bc640142c66e1fdd12af0bd68f40445458f3869b`](https://huggingface.co/Qwen/Qwen3-4B-GGUF/tree/bc640142c66e1fdd12af0bd68f40445458f3869b) et [`7c41481f57cb95916b40956ab2f0b139b296d974`](https://huggingface.co/Qwen/Qwen3-8B-GGUF/tree/7c41481f57cb95916b40956ab2f0b139b296d974).
- **LFM3** : fiche et configuration officielles LiquidAI ; GGUF révision [`cd0c74c575b5c416f3011b5b4c298077f26ca8c2`](https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/tree/cd0c74c575b5c416f3011b5b4c298077f26ca8c2).
- **llama.cpp** : révision du binaire local [`fd24ee26ade8e39a1722aac1b08976fec29f5e17`](https://github.com/ggml-org/llama.cpp/commit/fd24ee26ade8e39a1722aac1b08976fec29f5e17), documentation, code modèle, mémoire, parsers et options liés dans les sections correspondantes.
- **Magnitude** : révision [`c400fe3d66f45b9b20383f2027c51c6714893134`](https://github.com/magnitudedev/magnitude/commit/c400fe3d66f45b9b20383f2027c51c6714893134).
- **Local** : scripts et journaux `/data/llm`, relevés matériels du 25 novembre 2026. Aucun benchmark nouveau n’a été exécuté.
