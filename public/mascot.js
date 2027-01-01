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

  const dogSvg = '<svg viewBox="0 0 84 62" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<ellipse cx="42" cy="58" rx="26" ry="3" fill="rgba(0,0,0,.25)"/>' +
    '<g class="dog-body">' +
    '<path d="M18 34 Q18 22 34 20 L52 20 Q68 20 70 30 L72 36 Q72 46 58 48 L30 48 Q16 48 16 38 Z" fill="#d4a574"/>' +
    '<path d="M52 20 Q60 14 66 18 Q72 22 70 30" fill="#d4a574"/>' +
    '<ellipse cx="64" cy="24" rx="9" ry="8" fill="#d4a574"/>' +
    '<path d="M68 26 Q76 24 78 30 Q78 36 72 36 L66 34" fill="#e8c99a"/>' +
    '<circle cx="62" cy="22" r="2" fill="#2a2a2a"/>' +
    '<circle cx="62.6" cy="21.4" r="0.7" fill="#fff"/>' +
    '<circle cx="76" cy="30" r="2.2" fill="#2a2a2a"/>' +
    '<path d="M56 18 Q54 10 58 8 Q62 8 62 14" fill="#a67c52"/>' +
    '<path d="M16 34 Q8 26 10 18 Q14 20 16 28" fill="#a67c52"/>' +
    '<path class="tail" d="M16 30 Q6 22 8 12 Q12 14 14 22" fill="none" stroke="#a67c52" stroke-width="5" stroke-linecap="round"/>' +
    '<g class="leg leg1"><rect x="22" y="46" width="6" height="12" rx="3" fill="#a67c52"/></g>' +
    '<g class="leg leg2"><rect x="30" y="46" width="6" height="12" rx="3" fill="#a67c52"/></g>' +
    '<g class="leg leg3"><rect x="50" y="46" width="6" height="12" rx="3" fill="#a67c52"/></g>' +
    '<g class="leg leg4"><rect x="58" y="46" width="6" height="12" rx="3" fill="#a67c52"/></g>' +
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
