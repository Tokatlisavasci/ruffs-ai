(async () => {
  'use strict';

  const DOG_W = 180;
  const DOG_H = 180;
  const BONE_W = 44;
  const BONE_H = 28;
  const MAX_BONES = 1;
  const WANDER_SPEED = 38;
  const RUN_SPEED = 85;
  const MODEL_URL = 'https://cdn.3dassets.dev/assets/28137/v1/model.glb';

  const bones = [];
  let dogX = 24;
  let dogY = Math.max(24, window.innerHeight - DOG_H - 24);
  let moving = false;
  let targetBone = null;
  let facing = 1;
  let facingTarget = 1;
  let walkPhase = 0;
  let walkStrength = 0;

  let container, renderer, scene, camera, dogModel, THREE;
  let mixer = null;
  let actions = {};
  let currentAction = null;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function makeContainer() {
    container = document.createElement('div');
    container.className = 'mascot-dog3d';
    container.style.width = DOG_W + 'px';
    container.style.height = DOG_H + 'px';
    container.style.left = dogX + 'px';
    container.style.top = dogY + 'px';
    document.body.appendChild(container);
    return container;
  }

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

  const MODEL_URLS = [
    '/models/dog.glb',
  ];

  async function initThree() {
    const { THREE: T, GLTFLoader } = await loadThree();
    THREE = T;

    scene = new THREE.Scene();

    camera = new THREE.PerspectiveCamera(35, DOG_W / DOG_H, 0.1, 100);
    camera.position.set(0, 0.75, 2.8);
    camera.lookAt(0, 0.35, 0);

    const amb = new THREE.AmbientLight(0xffffff, 1.1);
    scene.add(amb);
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(2, 4, 3);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xffeedd, 0.7);
    fill.position.set(-3, 2, 2);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 0.5);
    rim.position.set(-2, 3, -2);
    scene.add(rim);

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(DOG_W, DOG_H);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const loader = new GLTFLoader();
    let gltf = null;
    let lastErr = null;
    for (const url of MODEL_URLS) {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const buf = await res.arrayBuffer();
        gltf = await new Promise((resolve, reject) => {
          loader.parse(buf, '', resolve, reject);
        });
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!gltf) throw (lastErr || new Error('no model'));

    dogModel = gltf.scene;

    const box = new THREE.Box3().setFromObject(dogModel);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z);
    const scale = 0.42 / maxDim;
    dogModel.scale.setScalar(scale);

    box.setFromObject(dogModel);
    box.getSize(size);
    box.getCenter(center);
    dogModel.position.x -= center.x;
    dogModel.position.z -= center.z;
    dogModel.position.y -= box.min.y;

    dogModel.rotation.y = Math.PI / 2;

    scene.add(dogModel);

    // Animasyonlar (Walk / Idle / Run)
    mixer = new THREE.AnimationMixer(dogModel);
    (gltf.animations || []).forEach((clip) => {
      actions[clip.name] = mixer.clipAction(clip);
    });
    const idle = actions['Idle'] || actions['Walk'] || Object.values(actions)[0];
    if (idle) { idle.play(); currentAction = idle; }

    const shadowGeo = new THREE.CircleGeometry(0.3, 32);
    const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22 });
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.001;
    scene.add(shadow);

    animate();
  }

  let lastT = 0;
  function animate(t) {
    requestAnimationFrame(animate);
    if (!renderer || !scene || !camera) return;
    const now = (t || 0) * 0.001;
    const dt = Math.min(0.05, lastT ? now - lastT : 0.016);
    lastT = now;

    const targetFace = facingTarget;
    facing += (targetFace - facing) * Math.min(1, dt * 8);

    const targetStrength = moving ? 1 : 0;
    walkStrength += (targetStrength - walkStrength) * Math.min(1, dt * 6);
    if (walkStrength > 0.01) {
      walkPhase += dt * (moving && targetBone ? 10 : 7);
    }

    // Animasyon gecisi
    if (mixer) {
      let desired = 'Idle';
      if (moving) desired = targetBone ? 'Run' : 'Walk';
      if (!actions[desired]) desired = Object.keys(actions)[0];
      if (desired && actions[desired] && actions[desired] !== currentAction) {
        const next = actions[desired];
        if (currentAction) currentAction.fadeOut(0.2);
        next.reset().fadeIn(0.2).play();
        currentAction = next;
      }
      mixer.update(dt);
    }

    if (dogModel) {
      const angle = Math.PI / 2 + (1 - (facing + 1) / 2) * Math.PI;
      dogModel.rotation.y = angle;
      const box = new THREE.Box3().setFromObject(dogModel);
      dogModel.position.y -= box.min.y;
    }

    renderer.render(scene, camera);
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
    if (b.el && b.el.parentNode) b.el.remove();
    if (targetBone === b) targetBone = null;
  }

  function spawnBone() {
    if (bones.length >= MAX_BONES) return;
    const b = document.createElement('div');
    b.className = 'mascot-bone';
    const margin = 80;
    const x = margin + Math.random() * Math.max(40, window.innerWidth - margin * 2 - BONE_W);
    const y = margin + Math.random() * Math.max(40, window.innerHeight - margin * 2 - BONE_H);
    b.style.left = x + 'px';
    b.style.top = y + 'px';
    b.innerHTML = '<svg viewBox="0 0 48 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<path d="M9 7c-2.5-2.5-7 1.5-4.5 4.5C2 14.5 6.5 18.5 9 16h30c2.5 2.5 7-1.5 4.5-4.5 2.5-3-2-7-4.5-4.5z" fill="#f6edd6" stroke="#d8c89a" stroke-width="1.3" stroke-linejoin="round"/>' +
      '</svg>';

    const bone = { el: b, x: x, y: y };
    const cx = x + BONE_W / 2;
    const cy = y + BONE_H / 2;

    b.addEventListener('click', async () => {
      if (b.classList.contains('eaten') || targetBone) return;
      b.classList.add('eaten');
      targetBone = bone;
      await moveDogTo(cx, cy + 20, RUN_SPEED);
      if (targetBone !== bone) return;
      b.classList.add('gone');
      setTimeout(() => removeBone(bone), 220);
      showYum(cx, cy);
      setTimeout(spawnBone, 2500 + Math.random() * 2000);
    });

    document.body.appendChild(b);
    bones.push(bone);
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
    makeContainer();
    try {
      await initThree();
    } catch (err) {
      console.warn('Mascot 3D could not load:', err);
      if (container) {
        container.innerHTML = '<svg viewBox="0 0 84 62" style="width:100%;height:100%" xmlns="http://www.w3.org/2000/svg"><g><ellipse cx="42" cy="58" rx="26" ry="3" fill="rgba(0,0,0,.25)"/><path d="M18 34 Q18 22 34 20 L52 20 Q68 20 70 30 L72 36 Q72 46 58 48 L30 48 Q16 48 16 38 Z" fill="#d4a574"/><ellipse cx="64" cy="24" rx="9" ry="8" fill="#d4a574"/><circle cx="62" cy="22" r="2" fill="#2a2a2a"/><circle cx="76" cy="30" r="2.2" fill="#2a2a2a"/></g></svg>';
      }
    }
    spawnBone();
    wanderLoop();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
