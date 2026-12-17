import { all, animate, motion } from './shared.js';
import './hero.js';
import './film.js';
import './skills.js';
import './context.js';
import './settings.js';
document.body.classList.add('js');
if (motion() && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver(
    (entries) =>
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          animate(
            entry.target.classList.contains('mix')
              ? '.mix'
              : entry.target.classList.contains('theatre')
                ? '.theatre'
                : '.workbench',
            [
              { transform: 'translateY(26px)', opacity: 0.68 },
              { transform: 'translateY(0)', opacity: 1 },
            ],
          );
          observer.unobserve(entry.target);
        }
      }),
    { threshold: 0.12 },
  );
  all('.mix,.workbench,.theatre').forEach((el) => observer.observe(el));
}
