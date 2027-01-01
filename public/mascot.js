(() => {
  'use strict';

  const DOG = 56;
  const BONE = 34;
  const MAX_BONES = 3;

  const bones = [];
  let dogX = 24;
  let dogY = window.innerHeight - DOG - 24;
  let moving = false;

  const dogSvg = '<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<ellipse cx="30" cy="44" rx="18" ry="12" fill="#c9a47a"/>' +
    '<circle cx="30" cy="22" r="13" fill="#c9a47a"/>' +
    '<ellipse cx="19" cy="12" rx="5" ry="8" fill="#a8845a" transform="rotate(-25 19 12)"/>' +
    '<ellipse cx="41" cy="12" rx="5" ry="8" fill="#a8845a" transform="rotate(25 41 12)"/>' +
    '<circle cx="25" cy="20" r="2" fill="#222"/>' +
    '<circle cx="35" cy="20" r="2" fill="#222"/>' +
    '<ellipse cx="30" cy="26" rx="3" ry="2" fill="#222"/>' +
    '<path d="M27 30 q3 3 6 0" stroke="#222" stroke-width="1.5" fill="none" stroke-linecap="round"/>' +
    '<rect x="16" y="50" width="6" height="8" rx="2" fill="#a8845a"/>' +
    '<rect x="26" y="52" width="6" height="8" rx="2" fill="#a8845a"/>' +
    '<rect x="36" y="50" width="6" height="8" rx="2" fill="#a8845a"/>' +
    '<rect x="44" y="48" width="6" height="8" rx="2" fill="#a8845a"/>' +
    '<path class="tail" d="M48 40 q10 -6 8 -16" stroke="#a8845a" stroke-width="4" fill="none" stroke-linecap="round"/>' +
    '</svg>';

  const boneSvg = '<svg viewBox="0 0 34 34" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<path d="M9 12 a4 4 0 1 0 0 6 l4 0 l0 4 a4 4 0 1 0 6 0 l4 0 l0 -4 a4 4 0 1 0 0 -6 l-4 0 l0 -4 a4 4 0 1 0 -6 0 l0 4 z" fill="#f2e6c9" stroke="#c9b88a" stroke-width="1.2"/>' +
    '</svg>';

  function createDog() {
    const d = document.createElement('div');
    d.className = 'mascot-dog';
    d.innerHTML = dogSvg;
    document.body.appendChild(d);
    applyDogPos(false);
    return d;
  }

  function applyDogPos(animate) {
    const d = document.querySelector('.mascot-dog');
    if (!d) return;
    if (!animate) d.style.transition = 'none';
    d.style.left = dogX + 'px';
    d.style.top = dogY + 'px';
    if (!animate) {
      void d.offsetWidth;
      d.style.transition = '';
    }
  }

  function moveDogTo(cx, cy) {
    return new Promise((resolve) => {
      const d = document.querySelector('.mascot-dog');
      if (!d) { resolve(); return; }
      moving = true;
      const targetX = Math.max(4, Math.min(window.innerWidth - DOG - 4, cx - DOG / 2));
      const targetY = Math.max(4, Math.min(window.innerHeight - DOG - 4, cy - DOG / 2));
      if (targetX < dogX) d.classList.add('flip');
      else if (targetX > dogX) d.classList.remove('flip');
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        moving = false;
        resolve();
      };
      const onEnd = (e) => {
        if (e.target !== d) return;
        d.removeEventListener('transitionend', onEnd);
        finish();
      };
      d.addEventListener('transitionend', onEnd);
      setTimeout(finish, 900);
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

  function spawnBone() {
    if (bones.length >= MAX_BONES) return;
    const b = document.createElement('div');
    b.className = 'mascot-bone';
    const x = 60 + Math.random() * Math.max(40, window.innerWidth - 120);
    const y = 80 + Math.random() * Math.max(40, window.innerHeight - 160);
    b.style.left = x + 'px';
    b.style.top = y + 'px';
    b.innerHTML = boneSvg;
    const cx = x + BONE / 2;
    const cy = y + BONE / 2;
    b.addEventListener('click', async () => {
      if (moving || b.classList.contains('eaten')) return;
      b.classList.add('eaten');
      await moveDogTo(cx, cy);
      b.classList.add('gone');
      setTimeout(() => {
        b.remove();
        const i = bones.findIndex((o) => o.el === b);
        if (i >= 0) bones.splice(i, 1);
      }, 220);
      showYum(cx, cy);
    });
    document.body.appendChild(b);
    bones.push({ el: b, x, y });
  }

  function wander() {
    if (moving) return;
    const x = DOG / 2 + 20 + Math.random() * Math.max(40, window.innerWidth - DOG - 40);
    const y = DOG / 2 + 20 + Math.random() * Math.max(40, window.innerHeight - DOG - 40);
    moveDogTo(x, y);
  }

  function scheduleSpawn() {
    const delay = 7000 + Math.random() * 5000;
    setTimeout(() => {
      spawnBone();
      scheduleSpawn();
    }, delay);
  }

  function scheduleWander() {
    const delay = 4000 + Math.random() * 4000;
    setTimeout(() => {
      wander();
      scheduleWander();
    }, delay);
  }

  function init() {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    createDog();
    spawnBone();
    scheduleSpawn();
    scheduleWander();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
