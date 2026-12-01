# Magnitude et Inkling au-delà de 6 144 tokens

## Verdict

**Non, pas avec l’état actuel du code de Magnitude ni avec le GGUF Inkling présent sur cette machine.** Le dépôt demandé existe bien et son nom est correct, mais Magnitude est un moteur d’inférence distinct de llama.cpp. À la révision examinée, il ne possède aucune famille de modèle enregistrée pour l’architecture GGUF `inkling2_loop`. Sa documentation indique aussi que les poids `IQ1_M`, précisément ceux du fichier local, ne sont pas encore pris en charge. Le blocage logiciel intervient donc avant toute question de taille de contexte ou de VRAM.

Même avec une prise en charge future d’Inkling, il serait injustifié de conclure que la répartition VRAM/RAM/SSD de Magnitude permettrait ici une grande fenêtre : aucune mesure Inkling n’est disponible, la GTX 1050 Ti n’a que 4 GiB de VRAM et son chemin Vulkan sans fp16 est explicitement encore non qualifié par Magnitude. Le contexte natif du modèle est bien de **1 048 576 tokens** ; les **6 144 tokens** actuels sont une limite de configuration d’exécution, et **8 192 tokens** est déjà un échec mesuré avec llama.cpp/Vulkan sur ce GPU.

Périmètre : inspection en lecture seule des sources, de l’en-tête GGUF, des scripts, des journaux existants et des ressources. Aucun modèle n’a été lancé, Magnitude n’a pas été installé et aucune configuration n’a été changée.

## 1. Le dépôt existe : pas de faute de nom

L’API GitHub répond pour [`magnitudedev/magnitude`](https://api.github.com/repos/magnitudedev/magnitude) : dépôt public, branche `main`, langage principal Rust, propriétaire `magnitudedev` de type `Organization`. Le compte propriétaire se présente comme **Magnitude** ([API du propriétaire](https://api.github.com/users/magnitudedev)). Cela établit le propriétaire du dépôt, pas une personne physique ou un propriétaire juridique.

Le [README officiel](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/README.md#L21) décrit son rôle ainsi :

> “Magnitude is an open source inference engine that spreads models across your GPU, RAM, and SSD…”

Il vise les GGUF de familles prises en charge, expose une API compatible OpenAI et peut se connecter à Pi. Pour les MoE, il répartit les experts entre VRAM, RAM et SSD et tente leur préchargement ([README, FAQ](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/README.md#L63-L81)).

**Conclusion de cette section :** ce n’est ni un dépôt inexistant ni une faute de nom ; c’est bien un logiciel d’inférence local.

## 2. Magnitude n’est pas le backend llama.cpp actuel

Les deux moteurs sont distincts :

- le script local lance l’exécutable `llama-server` avec le backend **Vulkan** (`inkling/scripts/start-inkling-server.sh:2,39-50`) ;
- Magnitude possède son moteur et ses propres backends CPU, Metal, CUDA et Vulkan, regroupés sous Seismic ([`inference/README.md`](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/inference/README.md)) ;
- Magnitude réutilise un sous-ensemble adapté de llama.cpp pour le rendu des templates et l’analyse des sorties, pas comme moteur de calcul principal ([`templates/native/README.md`](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/inference/engine/templates/native/README.md#L3-L10)) ;
- son adaptateur `llama-server` sert aux benchmarks comparatifs et exige un binaire externe ([`adapters/llama_cpp.py`](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/inference/evaluation/bench/src/magnitude_bench/adapters/llama_cpp.py#L1-L5)).

Il ne faut donc ni appeler Magnitude « backend llama.cpp », ni supposer que la prise en charge d’Inkling par llama.cpp implique celle de Magnitude.

## 3. Blocage logiciel : ce GGUF n’est pas exécutable par Magnitude

### Architecture absente

L’en-tête du fichier local contient :

```text
general.architecture = inkling2_loop
general.name = Inkling-2-Mini
inkling2_loop.context_length = 1048576
```

Le registre officiel des familles cibles de Magnitude ne contient que Qwen35, Qwen4Exp, Llama, Nemotron-H, LFM2, Gemma4, Muse/Glimmer, DeepSeek41 et GLM5Next : aucune famille Inkling ([`families/registry/src/lib.rs`](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/inference/engine/families/registry/src/lib.rs)). Si aucune famille ne reconnaît l’architecture, le moteur renvoie une erreur `Architecture` ([`engine/src/families.rs`](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/inference/engine/src/families.rs)). Le catalogue officiel examiné ne contient pas non plus « Inkling ».

### Quantification également bloquante

Le fichier est `Inkling-2-Mini-AD-IQ1_M.gguf`. La documentation des modèles personnalisés précise que Magnitude n’exécute que les GGUF dont la famille possède des kernels et donne explicitement comme motif de refus :

> “Uses IQ1_M weights, which Magnitude doesn't support yet”

Source : [`cli/src/agent-docs/topics/custom-models.md`](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/cli/src/agent-docs/topics/custom-models.md). Savoir lire le conteneur GGUF ou l’identifiant `IQ1_M` ne signifie pas savoir exécuter ses poids : le code distingue explicitement description du format et prise en charge numérique ([`inference/ggml/src/lib.rs`](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/inference/ggml/src/lib.rs#L1-L16)).

**Conséquence :** changer un paramètre de contexte dans Magnitude ne peut pas résoudre ces deux incompatibilités. Il faudrait d’abord une version du moteur qui prenne en charge `inkling2_loop` **et** la quantification choisie, ou un autre GGUF compatible ; aucune de ces possibilités n’est disponible dans les sources examinées.

## 4. Le contexte maximal du modèle n’est pas le contexte alloué

La [fiche officielle Thinking Machines](https://huggingface.co/thinkingmachines/Inkling-2-Mini/blob/main/README.md) annonce : « Inkling 2 Mini supports a context window of up to 1M tokens. » L’en-tête local confirme exactement `1 048 576`. Il contient aussi `attention.sliding_window = 1024`, qui concerne l’attention glissante et **ne ramène pas** le contexte total à 1 024 tokens.

Dans llama.cpp, `-c`/`--ctx-size` fixe la taille de contexte demandée à l’exécution ; `0` demande la valeur du modèle ([documentation serveur à la révision `beb9d493`](https://github.com/ggml-org/llama.cpp/blob/beb9d49339ee29af52428577103b27a4d6f46d7d/tools/server/README.md#L50)). Le code affecte cette option à `n_ctx` ([`common/arg.cpp`](https://github.com/ggml-org/llama.cpp/blob/beb9d49339ee29af52428577103b27a4d6f46d7d/common/arg.cpp#L1621-L1631)), tandis que `n_ctx_train` est lu depuis `context_length` du GGUF ([`llama-model.cpp`](https://github.com/ggml-org/llama.cpp/blob/beb9d49339ee29af52428577103b27a4d6f46d7d/src/llama-model.cpp#L1578-L1585)). Si `n_ctx` vaut zéro, llama.cpp utilise `n_ctx_train` ([`llama-context.cpp`](https://github.com/ggml-org/llama.cpp/blob/beb9d49339ee29af52428577103b27a4d6f46d7d/src/llama-context.cpp#L220-L230)).

Il faut donc distinguer :

| Niveau | Valeur actuelle | Signification |
|---|---:|---|
| Contexte déclaré par Inkling | 1 048 576 | Capacité native du modèle, pas promesse de faisabilité locale |
| `llama-server -c` | 6 144 | Allocation effective demandée au serveur |
| `contextWindow` Pi | 6 144 | Capacité annoncée au harness |
| `maxTokens` Pi | 1 300 | Budget de sortie maximal configuré |
| Garde du routeur | 4 500 | Plafond de requête avant marge et sortie, pas contexte du modèle |

Le script réellement visé par l’extension, `/data/llm/scripts/start-inkling-server.sh`, est identique à celui du dépôt. Le journal existant `/data/llm/inkling/server.log` confirme un chargement antérieur avec `n_slots = 1, n_ctx_slot = 6144`.

## 5. VRAM et RAM : ce qui est mesuré, et ce qui ne l’est pas

### Machine inspectée

| Ressource | Observation |
|---|---|
| GPU | NVIDIA GeForce GTX 1050 Ti |
| VRAM | 4 096 MiB au total ; 4 024 MiB libres pendant l’inspection, serveur arrêté |
| API actuelle | Vulkan ; le GPU est l’indice Vulkan 1, l’Intel UHD 630 l’indice 0 |
| RAM | 15 GiB au total ; environ 6,2 GiB disponibles au moment du relevé |
| Swap | 15 GiB, presque entièrement libre |
| GGUF | 7 263 669 856 octets, environ 6,765 GiB |
| Espace sur `/data` | environ 588 GiB libres |

Sources locales : `nvidia-smi`, `vulkaninfo --summary`, `free -h`, `df -h` et `stat` du GGUF. Les valeurs « libres/disponibles » sont un instantané, pas une capacité garantie.

### Mesure llama.cpp existante

`inkling/README.md:35-37` consigne :

- `-c 6144` : **3 992 MiB utilisés**, donc seulement environ 104 MiB sous la capacité physique ;
- `-c 8192` : **4,5 Go de buffer de calcul Vulkan**, puis `ErrorOutOfDeviceMemory` sur 4 Go.

Ces chiffres ne sont pas une estimation de la seule mémoire KV. Le poids du modèle, le cache KV, les buffers de calcul et les autres allocations sont distincts. La documentation llama.cpp permet de choisir les types K/V (`-ctk`, `-ctv`, `f16` par défaut) et précise que `--fit` ajuste les paramètres non fixés pour tenir en mémoire ([documentation serveur](https://github.com/ggml-org/llama.cpp/blob/beb9d49339ee29af52428577103b27a4d6f46d7d/tools/server/README.md)). Aucune nouvelle mesure à 7 168, 8 192 ou davantage n’a été effectuée ici : **le plus petit contexte supérieur à 6 144 qui pourrait tenir n’est donc pas déterminé**.

### Ce que Magnitude changerait — et ne changerait pas

Son architecture peut déplacer une partie des experts MoE hors VRAM et utiliser le SSD. Mais son README exige encore que la VRAM contienne au moins les experts actifs, et la documentation ne fournit aucune empreinte Inkling sur laquelle chiffrer 8 192 tokens ou plus. Le streaming des poids ne rend pas gratuits le cache KV, les états d’attention ou les buffers de calcul.

Il existe en outre une réserve matérielle propre à Magnitude : CUDA exige au minimum Ampere (compute capability 8.0), ce qui exclut cette Pascal GTX 1050 Ti ; Vulkan couvre NVIDIA Maxwell et plus récent, mais la [matrice de compatibilité](https://github.com/magnitudedev/magnitude/blob/c400fe3d66f45b9b20383f2027c51c6714893134/inference/docs/compatibility.md) classe les chemins pour appareils sans fp16, dont NVIDIA Pascal, parmi les validations hors ligne **pas encore exécutées sur le matériel**. La compatibilité théorique Vulkan n’équivaut donc pas à une qualification de cette machine.

## 6. Faisabilité pratique et prochaines vérifications éventuelles

1. **Avec le Magnitude examiné : non.** L’architecture et la quantification sont refusées avant l’allocation d’un contexte.
2. **Avec le llama.cpp déjà installé : Inkling fonctionne à 6 144, mais au-delà la marge VRAM est presque nulle.** Le seul point mesuré à 8 192 échoue. Rien ne démontre qu’une valeur intermédiaire fonctionne.
3. **Le contexte de 1 M n’est pas un objectif réaliste pour cette configuration.** Il décrit le modèle, non la mémoire disponible ni le réglage Pi.
4. **Une future version compatible de Magnitude devrait être testée, pas présumée.** Les vérifications minimales seraient : reconnaissance effective de `inkling2_loop`, prise en charge du quant, contexte réellement servi, allocations VRAM/RAM et génération réussie au-delà de 6 144. Le README indique que `models show` rapporte précisément le verdict `Fits`, `Too large` ou `Unsupported`, le contexte servi et le placement mémoire.
5. **Côté Pi, une hausse du backend ne suffirait pas.** Il faudrait alors aligner `contextWindow`, `maxTokens`, `INKLING_MAX_REQUEST_TOKENS` et les bornes de compaction ; ce sont des plafonds logiciels séparés. Aucun de ces fichiers n’a été modifié pour cette recherche.

### Sources et révisions

- Magnitude, révision [`c400fe3d66f45b9b20383f2027c51c6714893134`](https://github.com/magnitudedev/magnitude/commit/c400fe3d66f45b9b20383f2027c51c6714893134) : README, registre des familles, documentation des modèles personnalisés et compatibilité liés ci-dessus.
- llama.cpp, révision [`beb9d49339ee29af52428577103b27a4d6f46d7d`](https://github.com/ggml-org/llama.cpp/commit/beb9d49339ee29af52428577103b27a4d6f46d7d) : documentation et code `n_ctx`/`n_ctx_train` liés ci-dessus.
- Inkling, [fiche officielle Hugging Face](https://huggingface.co/thinkingmachines/Inkling-2-Mini) et en-tête du GGUF local.
- État local : binaire llama.cpp build **12674**, commit **`fd24ee26a`** ; scripts, configuration et journaux aux chemins cités.
