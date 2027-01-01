(() => {
  'use strict';

  const DOG = 56;
  const BONE_W = 44;
  const BONE_H = 28;
  const MAX_BONES = 1;
  const WANDER_SPEED = 35; // px/s
  const RUN_SPEED = 80; // px/s

  const bones = [];
  let dogX = 24;
  let dogY = Math.max(24, window.innerHeight - DOG - 24);
  let moving = false;
  let targetBone = null;

  const dogSvg = '<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<g class="dog-body">' +
    '<ellipse cx="30" cy="44" rx="18" ry="12" fill="#c9a47a"/>' +
    '<circle cx="30" cy="22" r="13" fill="#c9a47a"/>' +
    '<ellipse cx="19" cy="12" rx="5" ry="8" fill="#a8845a" transform="rotate(-25 19 12)"/>' +
    '<ellipse cx="41" cy="12" rx="5" ry="8" fill="#a8845a" transform="rotate(25 41 12)"/>' +
    '<circle cx="25" cy="20" r="2" fill="#222"/>' +
    '<circle cx="35" cy="20" r="2" fill="#222"/>' +
    '<ellipse cx="30" cy="26" rx="3" ry="2" fill="#222"/>' +
    '<path d="M27 30 q3 3 6 0" stroke="#222" stroke-width="1.5" fill="none" stroke-linecap="round"/>' +
    '<g class="leg leg1"><rect x="16" y="50" width="6" height="10" rx="2" fill="#a8845a"/></g>' +
    '<g class="leg leg2"><rect x="26" y="52" width="6" height="10" rx="2" fill="#a8845a"/></g>' +
    '<g class="leg leg3"><rect x="36" y="50" width="6" height="10" rx="2" fill="#a8845a"/></g>' +
    '<g class="leg leg4"><rect x="44" y="48" width="6" height="10" rx="2" fill="#a8845a"/></g>' +
    '<path class="tail" d="M48 40 q10 -6 8 -16" stroke="#a8845a" stroke-width="4" fill="none" stroke-linecap="round"/>' +
    '</g>' +
    '</svg>';

  const boneSvg = '<svg viewBox="0 0 48 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<path d="M9 7c-2.5-2.5-7 1.5-4.5 4.5C2 14.5 6.5 18.5 9 16h30c2.5 2.5 7-1.5 4.5-4.5 2.5-3-2-7-4.5-4.5z" fill="#f6edd6" stroke="#d8c89a" stroke-width="1.3" stroke-linejoin="round"/>' +
    '</svg>';

  function getDog() {
    return document.querySelector('.mascot-dog');
  }

  function createDog() {
    const d = document.createElement('div');
    d.className = 'mascot-dog';
    d.innerHTML = dogSvg;
    document.body.appendChild(d);
    applyDogPos();
    return d;
  }

  function applyDogPos() {
    const d = getDog();
    if (!d) return;
    d.style.transition = 'none';
    d.style.left = dogX + 'px';
    d.style.top = dogY + 'px';
    void d.offsetWidth;
    d.style.transition = '';
  }

  function moveDogTo(cx, cy, speed) {
    return new Promise((resolve) => {
      const d = getDog();
      if (!d) { resolve(); return; }
      const targetX = Math.max(4, Math.min(window.innerWidth - DOG - 4, cx - DOG / 2));
      const targetY = Math.max(4, Math.min(window.innerHeight - DOG - 4, cy - DOG / 2));
      const dx = targetX - dogX;
      const dy = targetY - dogY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 2) { resolve(); return; }

      moving = true;
      if (dx < -2) d.classList.add('flip');
      else if (dx > 2) d.classList.remove('flip');
      d.classList.add('walking');

      const duration = Math.max(0.6, dist / speed);
      d.style.transition = 'left ' + duration + 's linear, top ' + duration + 's linear';

      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        moving = false;
        d.classList.remove('walking');
        resolve();
      };
      const onEnd = (e) => {
        if (e.target !== d || e.propertyName !== 'left') return;
        d.removeEventListener('transitionend', onEnd);
        finish();
      };
      d.addEventListener('transitionend', onEnd);
      setTimeout(finish, duration * 1000 + 120);

      dogX = targetX;
      dogY = targetY;
      d.style.left = targetX + 'px';
      d.style.top = targetY + 'px';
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
    const margin = 70;
    const x = margin + Math.random() * Math.max(40, window.innerWidth - margin * 2 - BONE_W);
    const y = margin + Math.random() * Math.max(40, window.innerHeight - margin * 2 - BONE_H);
    b.style.left = x + 'px';
    b.style.top = y + 'px';
    b.innerHTML = boneSvg;

    const bone = { el: b, x: x, y: y };
    const cx = x + BONE_W / 2;
    const cy = y + BONE_H / 2;

    b.addEventListener('click', async () => {
      if (b.classList.contains('eaten') || targetBone) return;
      b.classList.add('eaten');
      targetBone = bone;
      await moveDogTo(cx, cy, RUN_SPEED);
      if (targetBone !== bone) return;
      b.classList.add('gone');
      setTimeout(() => removeBone(bone), 220);
      showYum(cx, cy);
      // bir süre sonra yeni kemik çıksın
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
      const x = 40 + Math.random() * Math.max(60, window.innerWidth - 100);
      const y = 60 + Math.random() * Math.max(60, window.innerHeight - 120);
      await moveDogTo(x, y, WANDER_SPEED);
    }
  }

  function init() {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    createDog();
    spawnBone();
    wanderLoop();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
