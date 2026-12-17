import {
  one,
  all,
  set,
  motion,
  animate,
  mark,
  choose,
  followTheme,
  demos,
  actions,
  reveal as revealLabel,
} from './shared.js';
const folio = one('.folio'),
  opener = one('.deck>button'),
  reveal = one('.reveal button');
let scene = 0;
for (let b of [opener, reveal]) b.setAttribute('aria-expanded', 'false');
let theme;
function fillLeaves() {
  const pick = [0, 1, 4].filter((i) => i !== scene);
  all('.paper').forEach((paper, index) => {
    const i = pick[index];
    paper.dataset.scene = String(i);
    paper.querySelector('img').src = demos[i].shots[theme].leaf;
    paper.setAttribute('aria-label', actions.show + demos[i].shortLabel + actions.suffix);
  });
}
all('.paper').forEach((paper) => {
  paper.tabIndex = 0;
  paper.setAttribute('role', 'button');
  const go = () => {
    const s = Number(paper.dataset.scene);
    if (!Number.isInteger(s) || folio.dataset.open === 'true') return;
    paper.classList.add('lift');
    setTimeout(
      () => {
        all('.choices button')[s].click();
        paper.classList.remove('lift');
      },
      motion() ? 220 : 0,
    );
  };
  paper.addEventListener('click', go);
  paper.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      go();
    }
  });
});
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('.copyDraft');
  if (!btn) return;
  try {
    await navigator.clipboard.writeText(btn.closest('div').nextElementSibling.innerText);
    btn.textContent = actions.copied;
  } catch {
    btn.textContent = actions.copyError;
  }
});
const reader = one('dialog.reader');
one('.expand button').onclick = () => {
  one('.reader .transcript').innerHTML = demos[scene].answer;
  set('.reader .promptText', demos[scene].prompt);
  reader.showModal();
  reader.scrollTop = 0;
};
one('.reader button').onclick = () => reader.close();
function fillAnswer(i) {
  const who = demos[i].provider;
  one('.summary .query').previousElementSibling.textContent = who;
  one('#readerHeading').textContent = 'Margin · ' + who;
  one('.summary .transcript').innerHTML = demos[i].answer;
  const ask = document.createElement('p');
  ask.className = 'ask';
  ask.textContent = demos[i].prompt;
  one('.summary .transcript').prepend(ask);
  set(
    '.query',
    demos[i].prompt.startsWith('/')
      ? demos[i].prompt.split(' ')[0]
      : all('.choices button')[i].innerText.trim(),
  );
  one('.summary .scroll').scrollTop = 0;
}
function toggle(open) {
  folio.dataset.open = String(open);
  const label = open ? actions.hide : revealLabel;
  set('.reveal button span:last-child', label);
  opener.setAttribute('aria-label', label);
  for (let b of [opener, reveal]) b.setAttribute('aria-expanded', String(open));
  one('.summary').hidden = !open && !folio.classList.contains('lost');
  if (open) {
    animate('.summary');
    if (document.activeElement === opener) reveal.focus({ preventScroll: true });
  }
  if (open && matchMedia('(max-width:850px)').matches)
    one('.summary').scrollIntoView({ behavior: motion() ? 'smooth' : 'instant', block: 'center' });
}
function checkPhoto() {
  let img = all('.screen img')[scene],
    lost = img.complete && !img.naturalWidth;
  folio.classList.toggle('lost', lost);
  one('.missing').hidden = !lost;
  opener.disabled = reveal.disabled = lost;
  one('.summary').hidden = !lost && folio.dataset.open != 'true';
}
const tabs = choose('.choices', (i) => {
  folio.classList.add('touched');
  scene = i;
  folio.dataset.scene = String(i);
  mark(tabs, i);
  fillLeaves();
  set('.badge strong', demos[i].title);
  set('.badge .micro', demos[i].subtitle);
  fillAnswer(i);
  all('.situations p').forEach((p, k) => p.setAttribute('aria-hidden', String(i !== k)));
  animate('.situations');
  toggle(false);
  checkPhoto();
  animate('.badge');
});
all('.screen img').forEach((img) => {
  img.onload = img.onerror = checkPhoto;
});
mark(tabs, 0);
fillAnswer(0);
checkPhoto();
opener.onclick = reveal.onclick = () => {
  folio.classList.add('touched');
  toggle(folio.dataset.open !== 'true');
};
followTheme((value) => {
  theme = value;
  all('.screen img').forEach((image, i) => (image.src = demos[i].shots[theme].hero));
  fillLeaves();
  checkPhoto();
});
