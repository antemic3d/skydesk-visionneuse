// Module du projet SKYDESK (chargé par le moteur « visionneuse-3d » via config.module).
// Ajoute à l'interface du moteur :
//   - la couleur des tiroirs et présentoirs (palette de config.skydesk.couleurs ; null = couleur d'origine) ;
//   - l'ouverture des tiroirs listés dans config.skydesk.tiroirs (bouton, ou clic sur un tiroir) ;
//   - la vue éclatée du bureau : trajets en phases sans collision (config.skydesk.eclate), sinon décalages « explode » du GLB ;
//   - les ambiances : HDRI propres au projet (config.skydesk.ambiances, par id de variante ; chemins relatifs à ce module) ;
//   - une ombre portée au sol.
// API iframe (postMessage) : { type:'couleur', id } · { type:'tiroirs', valeur } · { type:'eclate', valeur } ;
//   émet { source:'visionneuse', type:'skydesk', couleur, tiroirs, eclate }.

import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const ICONES = {
  tiroir: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="1.5"/><path d="M3.5 12h17M10 8.5h4M10 15.5h4"/></svg>',
  eclate: '<svg viewBox="0 0 24 24"><path d="M12 3v5M12 16v5M3 12h5M16 12h5"/><path d="M9.5 9.5 6 6M14.5 9.5 18 6M9.5 14.5 6 18M14.5 14.5 18 18"/><circle cx="12" cy="12" r="1.6"/></svg>',
  rassembler: '<svg viewBox="0 0 24 24"><path d="M12 3v5M12 16v5M3 12h5M16 12h5"/><path d="M9 6v3H6M15 6v3h3M9 18v-3H6M15 18v-3h3"/></svg>',
};

export async function demarrer(api) {
  const { THREE, stage, scene, renderer, camera, controls, canvas, config, parNom, allerVue, relatif } = api;
  const C = config.skydesk ?? {};
  const DUREE_ECLATE = +C.dureeEclate || 2.2;
  const DECALAGE = 0.6;   // part de la durée consacrée au décalage entre pièces (délais du GLB)

  // -------------------------------------------------------------------------
  // Pièces mobiles : tiroirs retenus (glissière) et toutes les pièces d'éclaté
  // -------------------------------------------------------------------------
  const tiroirsRetenus = new Set(C.tiroirs ?? []);
  // Éclaté : trajets en phases (config.skydesk.eclate.trajets, positions cumulées dans le repère de la scène),
  // sinon décalage en ligne droite posé dans le GLB (extras « explode »)
  const TRAJETS = C.eclate?.trajets ?? {};
  const PHASES = Math.max(1, +C.eclate?.phases || Math.max(1, ...Object.values(TRAJETS).map((t) => t.length)));
  const versLocal = (node, v) => {   // vecteur monde → repère du parent (rotation et échelle)
    const q = node.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    const s = node.parent.getWorldScale(new THREE.Vector3());
    return new THREE.Vector3().fromArray(v).applyQuaternion(q).divide(s);
  };
  // pièces posées sur un meuble mais rattachées au bureau dans le GLB : elles suivent le meuble qui les porte
  scene.updateMatrixWorld(true);
  for (const [nom, porteur] of Object.entries(C.rattacher ?? {})) {
    const o = parNom.get(nom), p = parNom.get(porteur);
    if (o && p) p.attach(o); else console.warn(`[skydesk] rattacher : « ${nom} » ou « ${porteur} » absent du GLB`);
  }
  const rigs = [];
  scene.updateMatrixWorld(true);
  for (const [nom, node] of parNom) {
    const ud = node.userData ?? {};
    const glisse = ud.movable && tiroirsRetenus.has(nom);
    const trajet = TRAJETS[nom];
    if (!glisse && !ud.explode && !trajet) continue;
    const r = { nom, node, base: node.position.clone(), axe: null, dist: 0, offset: null, chemin: null, delai: 0, ouv: 0, cible: 0 };
    if (glisse) {
      r.axe = new THREE.Vector3().fromArray(ud.movable.axis).applyQuaternion(node.quaternion).normalize();
      r.dist = ud.movable.distance;
    }
    if (trajet?.length) r.chemin = trajet.map((v) => versLocal(node, v));
    else if (ud.explode) { r.offset = versLocal(node, ud.explode.offset); r.delai = ud.explode.delay ?? 0; }
    rigs.push(r);
  }
  for (const n of tiroirsRetenus) if (!rigs.some((r) => r.nom === n && r.axe)) console.warn(`[skydesk] tiroir « ${n} » absent ou sans glissière`);
  for (const n of Object.keys(TRAJETS)) if (!parNom.has(n)) console.warn(`[skydesk] trajet d'éclaté : objet « ${n} » absent du GLB`);
  const tiroirs = rigs.filter((r) => r.axe);
  const eclate = { v: 0, cible: 0 };
  const progression = (r) => ease(clamp01(eclate.v * (1 + DECALAGE) - r.delai * DECALAGE));
  const zero = new THREE.Vector3(), tmp = new THREE.Vector3();
  function surChemin(r) {   // position sur le trajet : une phase après l'autre, adoucie au départ et à l'arrivée de chacune
    const x = eclate.v * PHASES, k = Math.min(Math.floor(x), PHASES - 1), f = ease(clamp01(x - k));
    const pt = (i) => (i < 0 ? zero : r.chemin[Math.min(i, r.chemin.length - 1)]);
    return tmp.lerpVectors(pt(k - 1), pt(k), f);
  }
  function poser(r) {
    r.node.position.copy(r.base);
    if (r.axe) r.node.position.addScaledVector(r.axe, r.dist * r.ouv);
    if (r.chemin) r.node.position.add(surChemin(r));
    else if (r.offset) r.node.position.addScaledVector(r.offset, progression(r));
  }

  // emprises (pièces visibles, hors capteur d'ombre) : produit assemblé et produit éclaté
  function emprise() {
    scene.updateMatrixWorld(true);
    const b = new THREE.Box3();
    stage.root.traverse((o) => {
      if (!o.isMesh || o.userData.__catcher || o.material?.isShadowMaterial) return;
      for (let p = o; p; p = p.parent) if (!p.visible) return;
      b.expandByObject(o);
    });
    return b;
  }
  const boite = emprise();
  eclate.v = 1; rigs.forEach(poser);
  const boiteEclatee = emprise().union(boite);
  eclate.v = 0; rigs.forEach(poser);
  scene.updateMatrixWorld(true);

  // Ombres : par défaut, seul le soleil de l'ambiance (rendu.lumieres, réglable dans l'éditeur) projette l'ombre ;
  // les lumières du GLB éclairent sans ombre (ombresGlb: true pour les rétablir)
  if (C.ombresGlb !== true) for (const e of stage.lights?.values?.() ?? []) if (e.light) e.light.castShadow = false;

  // -------------------------------------------------------------------------
  // Ombre au sol (le moteur coupe l'ombre de contact : sol transparent qui reçoit les ombres)
  // -------------------------------------------------------------------------
  if (C.ombreSol !== false) {
    const t = boiteEclatee.getSize(new THREE.Vector3());
    const sol = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(t.x, t.z) * 4, Math.max(t.x, t.z) * 4),
      new THREE.ShadowMaterial({ opacity: +C.opaciteOmbre || 0.45, depthWrite: false }));
    sol.rotation.x = -Math.PI / 2;
    sol.position.set((boite.min.x + boite.max.x) / 2, boite.min.y + 0.001, (boite.min.z + boite.max.z) / 2);
    sol.receiveShadow = true;
    sol.name = '__sol_ombre';
    scene.add(sol);
    renderer.shadowMap.enabled = true;
    stage.root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  }

  // -------------------------------------------------------------------------
  // Couleurs : matériaux du groupe clonés par pièce ; null = couleur d'origine
  // -------------------------------------------------------------------------
  const groupe = C.groupeCouleur ?? 'tiroirs';
  const nomsMat = new Set(stage.gltf.scene.userData?.viewer?.configurator?.colorGroups?.find((g) => g.id === groupe)?.materials
    ?? C.materiaux ?? ['texture meuble noir']);
  const clones = [];
  for (const [, node] of parNom) {
    if (node.userData?.colorZone?.group !== groupe) continue;
    const vus = new Map();
    node.traverse((o) => {
      if (!o.isMesh) return;
      const liste = [].concat(o.material).map((m) => {
        if (!nomsMat.has(m.name)) return m;
        if (!vus.has(m)) { const c = m.clone(); c.userData.origine = m.color.clone(); vus.set(m, c); clones.push(c); }
        return vus.get(m);
      });
      o.material = Array.isArray(o.material) ? liste : liste[0];
    });
  }
  const couleurs = C.couleurs ?? [{ id: 'noir', nom: 'Noir', couleur: null }];
  const anims = [];
  let couleurCourante = couleurs[0]?.id;
  function choisirCouleur(id, immediat = false) {
    const c = couleurs.find((x) => x.id === id);
    if (!c) return;
    couleurCourante = id;
    for (const m of clones) {
      const vers = c.couleur ? new THREE.Color(c.couleur) : m.userData.origine.clone();
      const i = anims.findIndex((a) => a.m === m);
      if (i >= 0) anims.splice(i, 1);
      if (immediat) m.color.copy(vers); else anims.push({ m, de: m.color.clone(), vers, t: 0 });
    }
    majInterface();
  }

  // -------------------------------------------------------------------------
  // Ambiances : HDRI du projet, appliquée après celle du moteur (événement visionneuse:rendu)
  // -------------------------------------------------------------------------
  const pmrem = new THREE.PMREMGenerator(renderer);
  const cacheHdri = new Map();
  async function hdri(fichier) {
    if (!cacheHdri.has(fichier)) {
      cacheHdri.set(fichier, new HDRLoader().setDataType(THREE.HalfFloatType).loadAsync(new URL(fichier, import.meta.url).href).then((t) => {
        t.mapping = THREE.EquirectangularReflectionMapping;
        const env = pmrem.fromEquirectangular(t).texture;
        t.dispose();
        return env;
      }));
    }
    return cacheHdri.get(fichier);
  }
  async function appliquerAmbiance(id) {
    const a = C.ambiances?.[id];
    if (!a) return;
    // fond de page propre à l'ambiance (dégradé CSS) ; sinon celui du thème
    const fond = document.querySelector('.scene');
    if (a.fond) fond.style.background = a.fond; else fond.style.removeProperty('background');
    // HDRI du projet seulement si l'ambiance garde l'environnement « studio » du moteur :
    // une autre HDRI choisie dans l'éditeur (#reglages) reste celle du moteur
    const nomMoteur = config.variantes?.find((v) => v.id === id)?.rendu?.hdri?.nom ?? 'studio';
    if (!a.hdri || nomMoteur !== 'studio') return;
    try { scene.environment = await hdri(a.hdri); } catch (e) { console.warn('[skydesk] HDRI', a.hdri, e); }
  }
  window.addEventListener('visionneuse:rendu', (e) => appliquerAmbiance(e.detail?.ambiance));
  await appliquerAmbiance(config.varianteCourante);

  // -------------------------------------------------------------------------
  // Interface : panneau « Personnaliser »
  // -------------------------------------------------------------------------
  const panneau = document.createElement('section');
  panneau.className = 'sky-panneau verre';
  panneau.setAttribute('aria-label', 'Personnaliser le bureau');
  panneau.innerHTML = `
    <h3>Personnaliser</h3>
    <div class="sky-ligne"><span class="sky-libelle"></span><span class="sky-nom-couleur"></span></div>
    <div class="sky-pastilles" role="radiogroup"></div>
    <div class="sky-actions">
      <button class="sky-bouton" data-action="tiroirs" aria-pressed="false">${ICONES.tiroir}<span>Ouvrir les tiroirs</span></button>
      <button class="sky-bouton sky-principal" data-action="eclate" aria-pressed="false">${ICONES.eclate}<span>Vue éclatée</span></button>
    </div>`;
  panneau.querySelector('.sky-libelle').textContent = C.libelleCouleur ?? 'Couleur';
  const boitePastilles = panneau.querySelector('.sky-pastilles');
  for (const c of couleurs) {
    const b = document.createElement('button');
    b.className = 'sky-pastille';
    b.setAttribute('role', 'radio');
    b.dataset.id = c.id;
    b.title = c.nom;
    b.setAttribute('aria-label', c.nom);
    b.style.setProperty('--teinte', c.apercu ?? c.couleur ?? '#111');
    b.addEventListener('click', () => { choisirCouleur(c.id); emettre(); });
    boitePastilles.append(b);
  }
  document.querySelector('.scene').append(panneau);
  if (!tiroirs.length) panneau.querySelector('[data-action="tiroirs"]').hidden = true;
  if (!rigs.some((r) => r.offset || r.chemin)) panneau.querySelector('[data-action="eclate"]').hidden = true;
  const btnTiroirs = panneau.querySelector('[data-action="tiroirs"]');
  const btnEclate = panneau.querySelector('[data-action="eclate"]');
  btnTiroirs.addEventListener('click', () => { ouvrirTiroirs(!tiroirsOuverts()); emettre(); });
  btnEclate.addEventListener('click', () => { basculerEclate(eclate.cible < 0.5); emettre(); });

  const tiroirsOuverts = () => tiroirs.some((r) => r.cible > 0.5);
  function majInterface() {
    const c = couleurs.find((x) => x.id === couleurCourante);
    panneau.querySelector('.sky-nom-couleur').textContent = c?.nom ?? '';
    for (const b of boitePastilles.children) b.setAttribute('aria-checked', String(b.dataset.id === couleurCourante));
    const ouv = tiroirsOuverts();
    btnTiroirs.setAttribute('aria-pressed', String(ouv));
    btnTiroirs.querySelector('span').textContent = ouv ? 'Fermer les tiroirs' : 'Ouvrir les tiroirs';
    const ecl = eclate.cible > 0.5;
    btnEclate.setAttribute('aria-pressed', String(ecl));
    btnEclate.querySelector('span').textContent = ecl ? 'Rassembler' : 'Vue éclatée';
    btnEclate.querySelector('svg').outerHTML = ecl ? ICONES.rassembler : ICONES.eclate;
  }

  // -------------------------------------------------------------------------
  // Tiroirs et éclaté
  // -------------------------------------------------------------------------
  function ouvrirTiroirs(oui) {
    // de haut en bas, avec un léger décalage
    [...tiroirs].sort((a, b) => b.node.getWorldPosition(new THREE.Vector3()).y - a.node.getWorldPosition(new THREE.Vector3()).y)
      .forEach((r, i) => setTimeout(() => { r.cible = oui ? 1 : 0; majInterface(); }, oui ? i * 90 : 0));
    majInterface();
  }

  let vueAvantEclate = null;
  function vueEclatee() {
    const sphere = boiteEclatee.getBoundingSphere(new THREE.Sphere());
    const camEcl = parNom.get(C.cameraEclate ?? 'CAM_Eclate');
    let dir;
    if (camEcl) dir = camEcl.getWorldDirection(new THREE.Vector3()).negate();   // une caméra regarde vers −Z
    else dir = camera.position.clone().sub(controls.target).normalize();
    dir.y = Math.max(dir.y, 0.2);
    dir.normalize();
    const demi = THREE.MathUtils.degToRad(camera.fov / 2);
    const horiz = Math.atan(Math.tan(demi) * Math.max(camera.aspect, 0.4));
    const dist = sphere.radius / Math.sin(Math.min(demi, horiz)) * (+C.margeEclate || 0.95);
    return { position: sphere.center.clone().addScaledVector(dir, dist).toArray(), cible: sphere.center.toArray(), brute: true };
  }
  function basculerEclate(oui, voler = true) {
    if (oui === eclate.cible > 0.5) return;
    if (oui) {
      ouvrirTiroirs(false);
      vueAvantEclate = { position: camera.position.toArray(), cible: controls.target.toArray(), brute: true };
      eclate.cible = 1;
      if (voler) allerVue(vueEclatee(), false, false, 'vue', DUREE_ECLATE, true);
    } else {
      eclate.cible = 0;
      if (voler && vueAvantEclate) allerVue(vueAvantEclate, false, false, 'vue', DUREE_ECLATE * 0.9, true);
      vueAvantEclate = null;
    }
    document.body.classList.toggle('sky-eclate', oui);
    majInterface();
  }

  // clic sur un tiroir retenu : ouvre ou ferme celui-ci (un glissé de la caméra n'est pas un clic)
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const maillagesTiroirs = new Map();
  for (const r of tiroirs) r.node.traverse((o) => { if (o.isMesh) maillagesTiroirs.set(o, r); });
  function tiroirSous(e) {
    const b = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects([...stage.root.children], true).find((x) => x.object.visible);
    if (!h) return null;
    for (let o = h.object; o; o = o.parent) if (maillagesTiroirs.has(o)) return maillagesTiroirs.get(o);
    return null;
  }
  let appui = null;
  canvas.addEventListener('pointerdown', (e) => { appui = { x: e.clientX, y: e.clientY }; });
  canvas.addEventListener('pointerup', (e) => {
    if (!appui || Math.hypot(e.clientX - appui.x, e.clientY - appui.y) > 6) return;
    appui = null;
    const r = tiroirSous(e);
    if (!r) return;
    r.cible = r.cible > 0.5 ? 0 : 1;
    majInterface();
    emettre();
  });
  let survol = 0;
  canvas.addEventListener('pointermove', (e) => {
    if (e.buttons || performance.now() - survol < 60) return;
    survol = performance.now();
    canvas.style.cursor = tiroirSous(e) ? 'pointer' : '';
  });

  // Réinitialiser (bouton du moteur) : tiroirs fermés, produit rassemblé, couleur d'origine
  document.querySelector('#reinit')?.addEventListener('click', () => {
    ouvrirTiroirs(false);
    basculerEclate(false, false);
    choisirCouleur(couleurs[0].id);
    emettre();
  });

  // -------------------------------------------------------------------------
  // Boucle
  // -------------------------------------------------------------------------
  api.surImage((dt) => {
    let bouge = false;
    if (eclate.v !== eclate.cible) {
      const pas = dt / DUREE_ECLATE;
      eclate.v = eclate.v < eclate.cible ? Math.min(eclate.v + pas, eclate.cible) : Math.max(eclate.v - pas, eclate.cible);
      bouge = true;
    }
    for (const r of tiroirs) {
      if (r.ouv === r.cible) continue;
      const pas = dt / 0.55;
      r.ouv = r.ouv < r.cible ? Math.min(r.ouv + pas, r.cible) : Math.max(r.ouv - pas, r.cible);
      bouge = true;
    }
    if (bouge) for (const r of rigs) {
      if (r.axe) { const o = r.ouv; r.ouv = ease(o); poser(r); r.ouv = o; } else poser(r);
    }
    for (let i = anims.length - 1; i >= 0; i--) {
      const a = anims[i];
      a.t = Math.min(1, a.t + dt / 0.45);
      a.m.color.lerpColors(a.de, a.vers, ease(a.t));
      if (a.t >= 1) anims.splice(i, 1);
    }
  });

  // -------------------------------------------------------------------------
  // API iframe
  // -------------------------------------------------------------------------
  function emettre() {
    if (window.parent === window) return;
    window.parent.postMessage({ source: 'visionneuse', type: 'skydesk', couleur: couleurCourante, tiroirs: tiroirsOuverts(), eclate: eclate.cible > 0.5 }, '*');
  }
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || window.parent === window) return;
    const m = e.data;
    if (!m || typeof m !== 'object') return;
    if (m.type === 'couleur') choisirCouleur(m.id);
    else if (m.type === 'tiroirs') ouvrirTiroirs(!!m.valeur);
    else if (m.type === 'eclate') basculerEclate(!!m.valeur);
    else return;
    emettre();
  });

  choisirCouleur(couleurs[0].id, true);
  window.skydesk = { choisirCouleur, ouvrirTiroirs, basculerEclate, eclate, tiroirs, rigs, boite, boiteEclatee, poser };
}
