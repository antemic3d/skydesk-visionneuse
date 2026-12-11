# SKYDESK — Sky Desk : visionneuse 3D

Visionneuse 3D web (three.js r186) du bureau modulaire Sky Desk, à intégrer en iframe.
Interface du moteur « visionneuse-3d » d'ANTEMIC (celle du tunnel RFID CIPAM), réduite aux fonctions utiles,
aux couleurs de la charte Sky Desk (or sur obsidienne, Cinzel et Inter).

Le visiteur peut :
- choisir la couleur des tiroirs et présentoirs : noir (couleur d'origine), vert orque, rouge sang, blanc ;
- ouvrir ou fermer 3 tiroirs (bouton, ou clic sur un de ces tiroirs) ;
- afficher la vue éclatée du bureau, puis le rassembler ;
- changer d'ambiance (Studio, Atelier, Donjon), de point de vue, réinitialiser, passer en plein écran.

| Dossier | Contenu |
| --- | --- |
| `visionneuse/` | Moteur (ANTEMIC), copie identique à celle du dépôt CIPAM : à poser tel quel sur le serveur |
| `projets/skydesk/` | Projet : `skydesk.glb`, `skydesk.json`, `theme.css`, module `skydesk.js`, `fonts/`, `hdri/` |
| `docs/` | Référence de la configuration du moteur (`CONFIGURATION.md`, schéma JSON) |

## Adresse de la visionneuse

`<site>/visionneuse/?projet=../projets/skydesk/skydesk.json`

Ajouter `&embed=1` pour masquer le titre (page hôte qui l'affiche déjà). Exemple complet : `exemple-iframe.html`.

```html
<iframe src="https://<site>/visionneuse/?projet=../projets/skydesk/skydesk.json&embed=1"
        title="Visionneuse 3D Sky Desk" allow="fullscreen" loading="lazy"
        style="width:100%;aspect-ratio:16/9;border:0;border-radius:16px"></iframe>
```

## Réglages (`projets/skydesk/skydesk.json`, bloc `skydesk`)

| Champ | Rôle |
| --- | --- |
| `tiroirs` | Noms Blender des tiroirs qui s'ouvrent (3 : `TIR_BG1`, `TIR_BG2`, `TIR_BG3`, colonne gauche du plan de travail). Les 14 tiroirs du GLB sont utilisables. |
| `couleurs` | Palette : `id`, `nom`, `couleur` (hex appliqué au matériau ; `null` = couleur d'origine), `apercu` (teinte de la pastille) |
| `groupeCouleur`, `libelleCouleur` | Groupe de couleur du GLB (`tiroirs` : matériau « texture meuble noir » des tiroirs et présentoirs) et son libellé |
| `cameraEclate`, `dureeEclate`, `margeEclate` | Direction de la vue éclatée (caméra Blender `CAM_Eclate`), durée (s), recul (1 = au plus près) |
| `ombreSol`, `opaciteOmbre` | Ombre portée au sol |
| `ambiances.<id>` | HDRI (`hdri`) et fond de page CSS (`fond`) de chaque ambiance ; `id` = celui de `variantes` |

Après modification de `skydesk.js` ou `theme.css`, augmenter `"version"` dans le JSON (sinon un navigateur peut garder l'ancien fichier en cache).

## API iframe (postMessage)

Messages reçus : `{ type: 'couleur', id: 'vert' }`, `{ type: 'tiroirs', valeur: true }`, `{ type: 'eclate', valeur: true }`
(et ceux du moteur). Message émis à chaque changement : `{ source: 'visionneuse', type: 'skydesk', couleur, tiroirs, eclate }`.

## Tester en local

```
python -m http.server 8000
```
puis ouvrir http://localhost:8000.

## Licences

three.js r186 (MIT), polices Cinzel, Inter et Geist (SIL OFL), HDRI des ambiances générées pour le projet.
Moteur et module : ANTEMIC. Modèle et marque : Sky Desk, pour démonstration.
