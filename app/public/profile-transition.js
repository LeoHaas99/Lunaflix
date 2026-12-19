// The modal keeps the library inert until the selected portrait reaches Home.
export function startProfileTransition(dialog, button) {
  if (!button.animate || !matchMedia('(prefers-reduced-motion: no-preference)').matches) return null;
  const source = button.querySelector('.avatar-tile');
  const origin = source.getBoundingClientRect();
  const stage = document.createElement('div'), shade = document.createElement('div');
  stage.className = 'profile-transition';
  stage.setAttribute('aria-hidden','true');
  const portrait = source.cloneNode(true);
  stage.append(shade,portrait);
  dialog.append(stage);
  const center = portrait.getBoundingClientRect();
  function fit(rect) {
    const x = rect.left + rect.width/2 - (center.left + center.width/2);
    const y = rect.top + rect.height/2 - (center.top + center.height/2);
    return `translate(${x}px,${y}px) scale(${rect.width/center.width})`;
  }
  source.style.visibility = 'hidden';
  const arrive = portrait.animate([{transform:fit(origin)},{transform:'none'}],{
    duration:390,easing:'cubic-bezier(.38,0,.16,1)'
  });
  shade.animate([{opacity:0},{opacity:1}],{duration:185,easing:'ease-out'});
  return {
    async reveal() {
      // Load artwork in parallel with the first move, but don't hold Home
      // behind a slow or unavailable backdrop.
      const images = document.querySelectorAll('#featureImage:not([hidden]),#featurePoster:not([hidden]),#chipAvatar img');
      const decoded = Promise.allSettled([...images].map(image=>image.decode()));
      const artworkReady = Promise.race([decoded,new Promise(resolve=>setTimeout(resolve,420))]);
      await Promise.allSettled([arrive.finished,artworkReady]);
      const target = document.querySelector('#chipAvatar .avatar-tile')?.getBoundingClientRect();
      dialog.classList.add('revealing-home');
      const duration = 460, easing = 'cubic-bezier(.48,0,.22,1)';
      const visible = target?.width && target.left >= 0 && target.right <= innerWidth &&
        target.top >= 0 && target.bottom <= innerHeight;
      const end = visible ? {transform:fit(target)} : {transform:'scale(.8)',opacity:0};
      portrait.animate([{transform:'none'},end],{duration,easing,fill:'forwards'});
      document.querySelector('main .library').animate([{transform:'translateY(1.2em)'},{transform:'none'}],{
        duration,easing:'cubic-bezier(.22,.7,.2,1)'
      });
      const fade = shade.animate([{opacity:1},{opacity:0}],{duration,easing,fill:'forwards'});
      // A canceled animation should still let the prepared Home screen open.
      await fade.finished.catch(()=>{});
    },
    remove() {
      dialog.classList.remove('revealing-home');
      source.style.visibility = '';
      stage.remove();
    }
  };
}
