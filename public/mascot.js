(async () => {
  'use strict';

  const DOG_W = 120;
  const DOG_H = 120;
  const BONE_W = 72;
  const BONE_H = 72;
  const MAX_BONES = 1;
  const WANDER_SPEED = 38;
  const RUN_SPEED = 85;
  const DOG_MODEL_URL = '/models/shiba.glb';
  const BONE_MODEL_URL = '/models/bone.glb';

  const bones = [];
  let dogX = 24;
  let dogY = Math.max(24, window.innerHeight - DOG_H - 24);
  let moving = false;
  let targetBone = null;
  let facing = 1;
  let facingTarget = 1;

  let container, renderer, scene, camera, dogModel, dogPivot, THREE, GLTFLoader, mixer, currentAction;
  let actions = {};
  let currentName = '';
  let behavior = null; // null | 'sitting' | 'standing' | 'sniff' | 'wag' | 'look' | 'jump'
  let behaviorTimer = 0;
  let idleDelay = 2.5;
  let jumpT = 0;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  async function loadThree() {
    try {
      const T = await import('https://esm.sh/three@0.160.0');
      const mod = await import('https://esm.sh/three@0.160.0/examples/jsm/loaders/GLTFLoader.js');
      return { THREE: T, GLTFLoader: mod.GLTFLoader };
    } catch (e) {
      const T = await import('https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js');
      const mod = await import('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/GLTFLoader.js');
      return { THREE: T, GLTFLoader: mod.GLTFLoader };
    }
  }

  function makeContainer(cls, w, h, x, y) {
    const c = document.createElement('div');
    c.className = cls;
    c.style.width = w + 'px';
    c.style.height = h + 'px';
    c.style.left = x + 'px';
    c.style.top = y + 'px';
    document.body.appendChild(c);
    return c;
  }

  async function initDog() {
    container = makeContainer('mascot-dog3d', DOG_W, DOG_H, dogX, dogY);

    const T = THREE;
    scene = new T.Scene();
    camera = new T.PerspectiveCamera(35, DOG_W / DOG_H, 0.1, 100);
    camera.position.set(0, 0.75, 2.8);
    camera.lookAt(0, 0.35, 0);

    const amb = new T.AmbientLight(0xffffff, 1.1);
    scene.add(amb);
    const key = new T.DirectionalLight(0xffffff, 1.6);
    key.position.set(2, 4, 3);
    scene.add(key);
    const fill = new T.DirectionalLight(0xffeedd, 0.7);
    fill.position.set(-3, 2, 2);
    scene.add(fill);
    const rim = new T.DirectionalLight(0xffffff, 0.5);
    rim.position.set(-2, 3, -2);
    scene.add(rim);

    renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(DOG_W, DOG_H);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = T.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const loader = new GLTFLoader();
    const res = await fetch(DOG_MODEL_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = await res.arrayBuffer();
    const gltf = await new Promise((resolve, reject) => {
      loader.parse(buf, '', resolve, reject);
    });

    dogModel = gltf.scene;
    const box = new T.Box3().setFromObject(dogModel);
    const size = new T.Vector3();
    const center = new T.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z);
    const scale = 0.42 / maxDim;
    dogModel.scale.setScalar(scale);
    const box2 = new T.Box3().setFromObject(dogModel);
    const center2 = new T.Vector3();
    const size2 = new T.Vector3();
    box2.getSize(size2);
    box2.getCenter(center2);
    dogModel.position.x -= center2.x;
    dogModel.position.z -= center2.z;
    dogModel.position.y -= box2.min.y;

    dogPivot = new T.Group();
    dogPivot.add(dogModel);
    dogPivot.rotation.y = Math.PI / 2;
    scene.add(dogPivot);

    mixer = new T.AnimationMixer(dogModel);
    (gltf.animations || []).forEach((clip) => {
      actions[clip.name] = mixer.clipAction(clip);
    });
    mixer.addEventListener('finished', (e) => {
      if (e.action !== currentAction || moving) return;
      if (behavior === 'sitting' && currentName === 'SitDown') {
        playClip('SitIdle', 0.15);
        return;
      }
      if (behavior === 'standing' && currentName === 'StandUp') {
        behavior = null;
        idleDelay = 1.2 + Math.random() * 2.5;
        playClip('Idle', 0.2);
        return;
      }
      if ((behavior === 'sniff' || behavior === 'wag' || behavior === 'look') && currentName !== 'Idle') {
        behavior = null;
        idleDelay = 1.2 + Math.random() * 2.5;
        playClip('Idle', 0.2);
      }
    });
    playClip(actions['Idle'] ? 'Idle' : Object.keys(actions)[0], 0);

    const shadowGeo = new T.CircleGeometry(0.3, 32);
    const shadowMat = new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22 });
    const shadow = new T.Mesh(shadowGeo, shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.001;
    scene.add(shadow);

    animate();
  }

  function playClip(name, fade, once) {
    const next = actions[name];
    if (!next) return;
    if (fade === undefined) fade = 0.2;
    if (currentAction === next && !once) return;
    next.reset();
    if (once) {
      next.setLoop(THREE.LoopOnce, 1);
      next.clampWhenFinished = true;
    } else {
      next.setLoop(THREE.LoopRepeat, Infinity);
      next.clampWhenFinished = false;
    }
    if (currentAction && currentAction !== next) currentAction.fadeOut(fade);
    next.fadeIn(fade).play();
    currentAction = next;
    currentName = name;
  }

  function startBehavior() {
    const r = Math.random();
    if (actions['SitDown'] && actions['SitIdle'] && actions['StandUp'] && r < 0.34) {
      behavior = 'sitting';
      behaviorTimer = 3 + Math.random() * 4;
      playClip('SitDown', 0.15, true);
    } else if (actions['Sniff'] && r < 0.54) {
      behavior = 'sniff';
      playClip('Sniff', 0.15, true);
    } else if (actions['TailWag'] && r < 0.72) {
      behavior = 'wag';
      playClip('TailWag', 0.12, true);
    } else if (actions['LookAround'] && r < 0.86) {
      behavior = 'look';
      playClip('LookAround', 0.15, true);
    } else {
      behavior = 'jump';
      jumpT = 0;
    }
    idleDelay = 0;
  }

  function updateBehavior(dt) {
    if (behavior === 'jump') {
      jumpT += dt;
      const hopDur = 0.32;
      const total = hopDur * 2;
      if (jumpT >= total) {
        jumpT = 0;
        behavior = null;
        idleDelay = 1.2 + Math.random() * 2.5;
        if (dogPivot) dogPivot.position.y = 0;
        return;
      }
      const phase = (jumpT % hopDur) / hopDur;
      if (dogPivot) dogPivot.position.y = Math.sin(Math.PI * phase) * 0.11;
      return;
    }
    if (behavior === 'sitting') {
      behaviorTimer -= dt;
      if (behaviorTimer <= 0 && currentName === 'SitIdle') {
        behavior = 'standing';
        playClip('StandUp', 0.15, true);
      }
    }
  }

  let lastT = 0;
  function animate(t) {
    requestAnimationFrame(animate);
    if (!renderer || !scene || !camera) return;
    const now = (t || 0) * 0.001;
    const dt = Math.min(0.05, lastT ? now - lastT : 0.016);
    lastT = now;

    facing += (facingTarget - facing) * Math.min(1, dt * 8);

    if (dogPivot) {
      let angle = Math.PI / 2 + (1 - (facing + 1) / 2) * Math.PI;
      dogPivot.rotation.y = angle;
    }
    if (mixer) {
      if (moving) {
        if (behavior) {
          behavior = null;
          jumpT = 0;
          if (dogPivot) dogPivot.position.y = 0;
        }
        playClip(targetBone ? 'Run' : 'Walk', 0.2);
      } else if (!behavior) {
        idleDelay -= dt;
        if (idleDelay <= 0) startBehavior();
        else if (currentName !== 'Idle') playClip('Idle', 0.25);
      } else {
        updateBehavior(dt);
      }
      mixer.update(dt);
    }

    renderer.render(scene, camera);
  }

  // ---------- 3D Kemik ----------
  function createBone3D(x, y) {
    const c = makeContainer('mascot-bone3d', BONE_W, BONE_H, x, y);
    const T = THREE;
    const bscene = new T.Scene();
    const bcamera = new T.PerspectiveCamera(35, BONE_W / BONE_H, 0.1, 100);
    bcamera.position.set(0, 0.2, 1.6);
    bcamera.lookAt(0, 0, 0);
    const amb = new T.AmbientLight(0xffffff, 1.3);
    bscene.add(amb);
    const key = new T.DirectionalLight(0xffffff, 1.5);
    key.position.set(2, 3, 2);
    bscene.add(key);
    const fill = new T.DirectionalLight(0xfff2dd, 0.8);
    fill.position.set(-2, 1, 2);
    bscene.add(fill);
    const renderer2 = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer2.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer2.setSize(BONE_W, BONE_H);
    renderer2.setClearColor(0x000000, 0);
    renderer2.outputColorSpace = T.SRGBColorSpace;
    c.appendChild(renderer2.domElement);

    const pivot = new T.Group();
    bscene.add(pivot);

    let raf = 0;
    let disposed = false;

    (async () => {
      try {
        const loader = new GLTFLoader();
        const res = await fetch(BONE_MODEL_URL, { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const buf = await res.arrayBuffer();
        const gltf = await new Promise((resolve, reject) => {
          loader.parse(buf, '', resolve, reject);
        });
        const model = gltf.scene;
        const box = new T.Box3().setFromObject(model);
        const size = new T.Vector3();
        const center = new T.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const scale = 0.7 / maxDim;
        model.scale.setScalar(scale);
        const box2 = new T.Box3().setFromObject(model);
        const center2 = new T.Vector3();
        box2.getCenter(center2);
        model.position.sub(center2);
        pivot.add(model);
        pivot.rotation.x = 0.35;
        pivot.rotation.y = 0.8;
      } catch (e) {
      }
    })();

    function loop() {
      if (disposed) return;
      raf = requestAnimationFrame(loop);
      renderer2.render(bscene, bcamera);
    }
    loop();

    return {
      container: c,
      dispose() {
        disposed = true;
        cancelAnimationFrame(raf);
        try { renderer2.dispose(); } catch (e) {}
        if (c.parentNode) c.remove();
      },
    };
  }

  function showYum(cx, cy) {
    const y = document.createElement('div');
    y.className = 'mascot-yum';
    y.textContent = 'Yum!';
    y.style.left = (cx - 18) + 'px';
    y.style.top = (cy - 28) + 'px';
    document.body.appendChild(y);
    setTimeout(() => y.remove(), 950);
  }

  function removeBone(b) {
    const i = bones.indexOf(b);
    if (i >= 0) bones.splice(i, 1);
    if (b.handle) b.handle.dispose();
    if (targetBone === b) targetBone = null;
  }

  let boneMode = 0; // 0: random, 1: on ad
  let pendingAdBone = false;
  function spawnBone(opts) {
    if (bones.length >= MAX_BONES) return;
    // Determine desired mode from boneMode unless forced by opts.
    const forceOnAd = !!(opts && opts.onAd);
    const forceRandom = !!(opts && opts.onRandom);
    let preferAd;
    if (forceOnAd) preferAd = true;
    else if (forceRandom) preferAd = false;
    else preferAd = (boneMode % 4) === 3; // 3 random, then 1 on ad

    let x, y;
    const ad = document.querySelector('.chat-ad');
    if (preferAd && ad) {
      const r = ad.getBoundingClientRect();
      if (r.width > 20 && r.height > 20) {
        x = clamp(r.left + r.width / 2 - BONE_W / 2 + (Math.random() * 40 - 20), 8, window.innerWidth - BONE_W - 8);
        y = clamp(r.top + 10 + (Math.random() * Math.max(10, r.height - BONE_H - 20)), 8, window.innerHeight - BONE_H - 8);
      }
    }
    if (x === undefined || y === undefined) {
      if (preferAd && !ad) {
        // Reklam henüz yoksa biraz bekle, sonra yine dene.
        pendingAdBone = true;
        setTimeout(() => {
          if (!pendingAdBone) return;
          if (bones.length >= MAX_BONES) return;
          const ad2 = document.querySelector('.chat-ad');
          if (ad2) {
            pendingAdBone = false;
            spawnBone({ onAd: true, _retry: true, _force: true });
          }
        }, 1800);
        return;
      }
      const margin = 90;
      x = margin + Math.random() * Math.max(40, window.innerWidth - margin * 2 - BONE_W);
      y = margin + Math.random() * Math.max(40, window.innerHeight - margin * 2 - BONE_H);
    }
    const handle = createBone3D(x, y);
    const cx = x + BONE_W / 2;
    const cy = y + BONE_H / 2;

    const onAd = !!(preferAd && ad && x !== undefined);
    const bone = { handle, x, y, onAd };
    handle.container.addEventListener('click', async () => {
      if (handle.container.classList.contains('eaten') || targetBone) return;
      // Reklamın üzerindeyse reklam tıklamasını da tetikle.
      if (bone.onAd) {
        try {
          const adEl = document.querySelector('.chat-ad');
          if (adEl) {
            const link = adEl.querySelector('a[href]');
            if (link) {
              link.click();
            } else {
              const r = adEl.getBoundingClientRect();
              const elUnder = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)
                .find((el) => adEl.contains(el) && !handle.container.contains(el));
              if (elUnder) elUnder.click();
            }
          }
        } catch (e) {}
      }
      handle.container.classList.add('eaten');
      targetBone = bone;
      await moveDogTo(cx, cy + 20, RUN_SPEED);
      if (targetBone !== bone) return;
      handle.container.classList.add('gone');
      setTimeout(() => removeBone(bone), 220);
      showYum(cx, cy);
      behavior = 'jump';
      jumpT = 0;
      playClip('Idle', 0.15);
      try { if (typeof window.ruffsAddBonePoint === 'function') window.ruffsAddBonePoint(); } catch (e) {}
    });

    bones.push(bone);
    boneMode += 1;
    pendingAdBone = false;
  }

  function moveDogTo(cx, cy, speed) {
    return new Promise((resolve) => {
      if (!container) { resolve(); return; }
      const targetX = clamp(cx - DOG_W / 2, 4, window.innerWidth - DOG_W - 4);
      const targetY = clamp(cy - DOG_H / 2, 4, window.innerHeight - DOG_H - 4);
      const dx = targetX - dogX;
      const dy = targetY - dogY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 3) { resolve(); return; }

      moving = true;
      if (dx < -2) facingTarget = -1;
      else if (dx > 2) facingTarget = 1;

      const duration = Math.max(0.6, dist / speed);
      container.style.transition = 'left ' + duration + 's linear, top ' + duration + 's linear';

      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        moving = false;
        resolve();
      };
      const onEnd = (e) => {
        if (e.target !== container || e.propertyName !== 'left') return;
        container.removeEventListener('transitionend', onEnd);
        finish();
      };
      container.addEventListener('transitionend', onEnd);
      setTimeout(finish, duration * 1000 + 120);

      dogX = targetX;
      dogY = targetY;
      container.style.left = targetX + 'px';
      container.style.top = targetY + 'px';
    });
  }

  async function wanderLoop() {
    while (true) {
      const delay = 3500 + Math.random() * 3500;
      await new Promise((r) => setTimeout(r, delay));
      if (moving || targetBone) continue;
      const x = 60 + Math.random() * Math.max(60, window.innerWidth - 160);
      const y = 80 + Math.random() * Math.max(60, window.innerHeight - 180);
      await moveDogTo(x, y, WANDER_SPEED);
    }
  }

  async function init() {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const loaded = await loadThree();
    THREE = loaded.THREE;
    GLTFLoader = loaded.GLTFLoader;
    await initDog();
    window.ruffsSpawnBone = (opts) => {
      // If a bone is already on screen, do nothing; mode stays for next attempt.
      if (bones.length >= MAX_BONES) return;
      spawnBone(opts || {});
    };

    wanderLoop();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
